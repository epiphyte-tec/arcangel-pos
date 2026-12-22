import { CurrentUser, Roles, type AuthenticatedUser } from '@arcangel/auth';
import { ApiProblemResponse } from '@arcangel/problem-details';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpStatus,
  Patch,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { TenantResponseDto } from './dto/tenant.response';
import { UpdateTenantRequestDto } from './dto/update-tenant.request';
import { EmptyTenantUpdateError } from './tenant.errors';
import type { TenantRow } from './tenant.repository';
import { TenantService } from './tenant.service';

// @Roles('owner') en la CLASE y no en cada método: un endpoint nuevo en este
// controller nace restringido al dueño. Si estuviera por método, olvidarlo en
// uno nuevo lo abriría a los vendedores sin que nada avisara. Abrir uno a más
// roles exige escribirlo explícitamente en ese método (el del método reemplaza
// al de la clase).
// Sin @Public(): el JwtAuthGuard global exige el access token.
@ApiTags('tenant')
@ApiBearerAuth()
@ApiProblemResponse(HttpStatus.UNAUTHORIZED, 'Token ausente o inválido.')
@ApiProblemResponse(HttpStatus.FORBIDDEN, 'Solo el dueño de la tienda puede usar este recurso.')
@Roles('owner')
@Controller({ path: 'tenant', version: '1' })
export class TenantController {
  constructor(private readonly tenantService: TenantService) {}

  /**
   * La tienda del token. No hay id en la ruta: el tenant sale SIEMPRE del JWT
   * (ADR-0002), así que no hay forma de pedir la tienda de otro.
   */
  @Get()
  @ApiOkResponse({ type: TenantResponseDto })
  async getTenant(@CurrentUser() user: AuthenticatedUser): Promise<TenantResponseDto> {
    const tenant = await this.tenantService.getTenant(user.tenantId);
    return this.toResponse(tenant);
  }

  /** Edita nombre y/o zona horaria; 200 con la tienda como quedó. */
  @Patch()
  @ApiOkResponse({ type: TenantResponseDto })
  @ApiProblemResponse(
    HttpStatus.BAD_REQUEST,
    'Cuerpo inválido, campo no editable (currency, slug, status) o ningún campo para modificar.',
  )
  async updateTenant(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateTenantRequestDto,
  ): Promise<TenantResponseDto> {
    try {
      // Campo por campo y no el DTO completo: el service recibe exactamente lo
      // editable, aunque el DTO gane propiedades en el futuro.
      const tenant = await this.tenantService.updateTenant(user.tenantId, {
        name: dto.name,
        timezone: dto.timezone,
      });
      return this.toResponse(tenant);
    } catch (error) {
      if (error instanceof EmptyTenantUpdateError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  /**
   * Allow-list explícita: status no se expone, y si la fila gana columnas,
   * no llegan al cliente por accidente.
   */
  private toResponse(tenant: TenantRow): TenantResponseDto {
    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      timezone: tenant.timezone,
      currency: tenant.currency,
    };
  }
}
