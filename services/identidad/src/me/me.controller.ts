import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Ip,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/access-token.verifier';
import {
  AccountLockedError,
  InvalidAccessTokenError,
  InvalidCurrentPasswordError,
  SamePasswordError,
} from '../auth/auth.errors';
import { CurrentUser } from '../auth/current-user.decorator';
import { PasswordChangeService } from '../auth/password-change.service';
import { UserAgent } from '../auth/user-agent.decorator';
import { ChangePasswordRequestDto } from './dto/change-password.request';
import { MeResponseDto } from './dto/me.response';
import { MeService } from './me.service';

// Sin @Public(): el JwtAuthGuard global exige el access token.
@ApiTags('me')
@ApiBearerAuth()
@Controller({ path: 'me', version: '1' })
export class MeController {
  constructor(
    private readonly meService: MeService,
    private readonly passwordChangeService: PasswordChangeService,
  ) {}

  @Get()
  @ApiOkResponse({ type: MeResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Token ausente o inválido, o usuario deshabilitado.',
  })
  async getMe(@CurrentUser() user: AuthenticatedUser): Promise<MeResponseDto> {
    try {
      const me = await this.meService.getMe(user);

      // Allow-list explícita: status, por ejemplo, no se expone.
      return {
        user: {
          id: me.id,
          email: me.email,
          displayName: me.display_name,
          role: me.role,
        },
        tenant: {
          id: me.tenant_id,
          name: me.name,
          timezone: me.timezone,
          currency: me.currency,
        },
      };
    } catch (error) {
      if (error instanceof InvalidAccessTokenError) {
        // Mismo mensaje que el guard: el cliente no distingue el motivo.
        throw new UnauthorizedException('Token de acceso inválido o ausente.');
      }
      throw error;
    }
  }

  /** Cambia la contraseña y cierra las demás sesiones; conserva la actual. */
  @Post('password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Contraseña cambiada.' })
  @ApiBadRequestResponse({
    description:
      'Cuerpo inválido, contraseña actual incorrecta o contraseña nueva igual a la actual.',
  })
  @ApiUnauthorizedResponse({
    description: 'Token ausente o inválido, o usuario deshabilitado.',
  })
  @ApiResponse({
    status: HttpStatus.LOCKED,
    description: 'Cuenta bloqueada temporalmente; incluye lockedUntil (ISO 8601).',
  })
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordRequestDto,
    @Ip() ip: string,
    @UserAgent() userAgent: string | null,
  ): Promise<void> {
    try {
      await this.passwordChangeService.changePassword({
        user,
        currentPassword: dto.currentPassword,
        newPassword: dto.newPassword,
        ipAddress: ip || null,
        userAgent,
      });
    } catch (error) {
      // 400 y no 401: el token es válido; lo que falló es un dato del cuerpo.
      // Un 401 haría que el cliente creyera que su sesión expiró.
      if (
        error instanceof InvalidCurrentPasswordError ||
        error instanceof SamePasswordError
      ) {
        throw new BadRequestException(error.message);
      }
      if (error instanceof AccountLockedError) {
        throw new HttpException(
          {
            statusCode: HttpStatus.LOCKED,
            message: 'Cuenta bloqueada temporalmente por intentos fallidos.',
            lockedUntil: error.lockedUntil.toISOString(),
          },
          HttpStatus.LOCKED,
        );
      }
      if (error instanceof InvalidAccessTokenError) {
        throw new UnauthorizedException('Token de acceso inválido o ausente.');
      }
      throw error;
    }
  }
}
