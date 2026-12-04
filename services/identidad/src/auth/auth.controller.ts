import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Ip,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccountLockedError, InvalidCredentialsError } from './auth.errors';
import { AuthService } from './auth.service';
import { LoginRequestDto } from './dto/login.request';
import { LoginResponseDto } from './dto/login.response';
import { UserAgent } from './user-agent.decorator';

@ApiTags('auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * 200 y no 201: el login no crea un recurso con URL propia que el cliente
   * pueda consultar después; es una acción que regresa un resultado.
   */
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: LoginResponseDto })
  @ApiBadRequestResponse({ description: 'Cuerpo inválido.' })
  @ApiUnauthorizedResponse({
    description: 'Correo o contraseña incorrectos (mismo mensaje en todos los casos).',
  })
  @ApiResponse({
    status: HttpStatus.LOCKED,
    description: 'Cuenta bloqueada temporalmente; incluye lockedUntil (ISO 8601).',
  })
  async login(
    @Body() dto: LoginRequestDto,
    @Ip() ip: string,
   @UserAgent() userAgent: string | null,
  ): Promise<LoginResponseDto> {
    try {
      const result = await this.authService.login({
        email: dto.email,
        password: dto.password,
        // El service distingue "sin valor" con null, no con undefined.
        deviceName: dto.deviceName ?? null,
        ipAddress: ip || null,
        userAgent,
      });

      // Allow-list explícita: si el service llegara a regresar más campos,
      // no se filtran al cliente por accidente.
      return {
        accessToken: result.accessToken,
        expiresIn: result.expiresIn,
        refreshToken: result.refreshToken,
        user: {
          id: result.user.id,
          displayName: result.user.displayName,
          role: result.user.role,
          tenantId: result.user.tenantId,
        },
      };
    } catch (error) {
      if (error instanceof InvalidCredentialsError) {
        throw new UnauthorizedException('Correo o contraseña incorrectos.');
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
      throw error;
    }
  }
}
