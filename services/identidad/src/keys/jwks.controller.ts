import { Controller, Get, Header, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/public.decorator';
import { SigningKeysService, type Jwks } from './signing-keys.service';

/**
 * JWKS público (RFC 7517). Sin /v1: la ruta /.well-known la fija el estándar
 * (RFC 8615) y los clientes la buscan ahí. Público por diseño: solo contiene
 * llaves públicas.
 */
@ApiTags('auth')
@Public()
@Controller({ path: '.well-known', version: VERSION_NEUTRAL })
export class JwksController {
  constructor(private readonly signingKeys: SigningKeysService) {}

  @Get('jwks.json')
  @Header('Cache-Control', 'public, max-age=300')
  @ApiOperation({ summary: 'Llaves públicas para verificar los JWT' })
  @ApiOkResponse({ description: 'JSON Web Key Set con las llaves vigentes' })
  getJwks(): Jwks {
    return this.signingKeys.getJwks();
  }
}
