import { Controller, Get, UnauthorizedException } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/access-token.verifier';
import { InvalidAccessTokenError } from '../auth/auth.errors';
import { CurrentUser } from '../auth/current-user.decorator';
import { MeResponseDto } from './dto/me.response';
import { MeService } from './me.service';

// Sin @Public(): el JwtAuthGuard global exige el access token.
@ApiTags('me')
@ApiBearerAuth()
@Controller({ path: 'me', version: '1' })
export class MeController {
  constructor(private readonly meService: MeService) {}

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
}
