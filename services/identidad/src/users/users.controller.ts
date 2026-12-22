import { CurrentUser, Roles, type AuthenticatedUser } from '@arcangel/auth';
import { ApiProblemResponse, ProblemException } from '@arcangel/problem-details';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Ip,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserAgent } from '../auth/user-agent.decorator';
import { CreateUserRequestDto } from './dto/create-user.request';
import { ListUsersQuery } from './dto/list-users.query';
import { UpdateUserRequestDto } from './dto/update-user.request';
import {
  CreateUserResponseDto,
  ResetPasswordResponseDto,
  UserListResponseDto,
  UserResponseDto,
} from './dto/user.response';
import {
  ActorNotActiveOwnerError,
  CannotModifySelfError,
  EmailUnavailableError,
  EmptyUserUpdateError,
  UserNotFoundError,
} from './users.errors';
import type { UserRow } from './users.repository';
import { UsersService } from './users.service';

// @Roles('owner') en la CLASE: un endpoint nuevo en este controller nace
// restringido al dueño; olvidarlo en un método lo abriría a los vendedores.
// Sin @Public(): el JwtAuthGuard global exige el access token.
@ApiTags('users')
@ApiBearerAuth()
@ApiProblemResponse(HttpStatus.UNAUTHORIZED, 'Token ausente o inválido.')
@ApiProblemResponse(HttpStatus.FORBIDDEN, 'Solo un dueño activo puede administrar usuarios.')
@Roles('owner')
@Controller({ path: 'users', version: '1' })
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  /** Usuarios de la tienda del token, paginados. */
  @Get()
  @ApiOkResponse({ type: UserListResponseDto })
  @ApiProblemResponse(HttpStatus.BAD_REQUEST, 'Parámetros de consulta inválidos.')
  async listUsers(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListUsersQuery,
  ): Promise<UserListResponseDto> {
    // El tenant sale SIEMPRE del token (ADR-0002), nunca de la query.
    const page = await this.usersService.listUsers(user.tenantId, {
      limit: query.limit,
      offset: query.offset,
      status: query.status,
    });
    return {
      items: page.items.map((item) => this.toResponse(item)),
      total: page.total,
      limit: page.limit,
      offset: page.offset,
    };
  }

  /** Un usuario de la tienda del token. */
  @Get(':id')
  @ApiOkResponse({ type: UserResponseDto })
  @ApiProblemResponse(HttpStatus.BAD_REQUEST, 'El id no es un UUID.')
  @ApiProblemResponse(HttpStatus.NOT_FOUND, 'No existe en esta tienda.')
  async getUser(
    @CurrentUser() user: AuthenticatedUser,
    // ParseUUIDPipe: un id mal formado responde 400 antes de llegar a la base
    // (Postgres respondería 22P02 → 500).
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<UserResponseDto> {
    try {
      return this.toResponse(await this.usersService.getUser(user.tenantId, id));
    } catch (error) {
      throw this.toHttpError(error);
    }
  }

  /**
   * Alta de un usuario con contraseña temporal. 201: crea un recurso.
   * La contraseña solo aparece en esta respuesta.
   */
  @Post()
  // La respuesta lleva una contraseña en claro: ni el navegador, ni un proxy,
  // ni una caché intermedia deben guardarla.
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ type: CreateUserResponseDto })
  @ApiProblemResponse(
    HttpStatus.BAD_REQUEST,
    'Cuerpo inválido o campo no permitido (password, tenantId).',
  )
  @ApiProblemResponse(HttpStatus.CONFLICT, 'El correo ya está registrado.')
  async createUser(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateUserRequestDto,
    @Ip() ip: string,
    @UserAgent() userAgent: string | null,
  ): Promise<CreateUserResponseDto> {
    try {
      const result = await this.usersService.createUser({
        actor,
        email: dto.email,
        displayName: dto.displayName,
        role: dto.role,
        ipAddress: ip || null,
        userAgent,
      });
      return {
        user: this.toResponse(result.user),
        temporaryPassword: result.temporaryPassword,
      };
    } catch (error) {
      throw this.toHttpError(error);
    }
  }

  /**
   * Edición de un usuario: nombre, rol o estado. status 'disabled' es una
   * baja lógica que cierra todas sus sesiones. 200 con el usuario resultante.
   */
  @Patch(':id')
  @ApiOkResponse({ type: UserResponseDto })
  @ApiProblemResponse(
    HttpStatus.BAD_REQUEST,
    'El id no es un UUID, el cuerpo es inválido o no trae ningún campo.',
  )
  @ApiProblemResponse(HttpStatus.NOT_FOUND, 'No existe en esta tienda.')
  @ApiProblemResponse(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'No puedes cambiar tu propio rol ni tu estado.',
  )
  async updateUser(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserRequestDto,
    @Ip() ip: string,
    @UserAgent() userAgent: string | null,
  ): Promise<UserResponseDto> {
    try {
      const user = await this.usersService.updateUser({
        actor,
        userId: id,
        // Campo por campo, no el DTO: si el DTO gana una propiedad, no llega
        // al service (ni a la base) sin que alguien lo decida aquí.
        changes: {
          displayName: dto.displayName,
          role: dto.role,
          status: dto.status,
        },
        ipAddress: ip || null,
        userAgent,
      });
      return this.toResponse(user);
    } catch (error) {
      throw this.toHttpError(error);
    }
  }

  /**
   * Cierra todas las sesiones del usuario (p. ej. un teléfono perdido). No
   * cambia su contraseña ni su estado. Se permite sobre uno mismo.
   * 204: es idempotente y no hay nada que regresar (aunque no tuviera
   * sesiones vivas, el resultado es el mismo: ninguna queda abierta).
   */
  @Post(':id/revoke-sessions')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Sesiones cerradas (o no había ninguna).' })
  @ApiProblemResponse(HttpStatus.BAD_REQUEST, 'El id no es un UUID.')
  @ApiProblemResponse(HttpStatus.NOT_FOUND, 'No existe en esta tienda.')
  async revokeSessions(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
    @UserAgent() userAgent: string | null,
  ): Promise<void> {
    try {
      await this.usersService.revokeSessions({
        actor,
        userId: id,
        ipAddress: ip || null,
        userAgent,
      });
    } catch (error) {
      throw this.toHttpError(error);
    }
  }

  /**
   * Restablece la contraseña: genera una temporal, desbloquea la cuenta y
   * cierra todas sus sesiones. La contraseña solo aparece en esta respuesta.
   * 200 y no 201: no crea un recurso con URL propia.
   */
  @Post(':id/reset-password')
  @HttpCode(HttpStatus.OK)
  // La respuesta lleva una contraseña en claro: ni el navegador, ni un proxy,
  // ni una caché intermedia deben guardarla.
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ResetPasswordResponseDto })
  @ApiProblemResponse(HttpStatus.BAD_REQUEST, 'El id no es un UUID.')
  @ApiProblemResponse(HttpStatus.NOT_FOUND, 'No existe en esta tienda.')
  @ApiProblemResponse(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Tu propia contraseña se cambia con POST /v1/me/password.',
  )
  async resetPassword(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
    @UserAgent() userAgent: string | null,
  ): Promise<ResetPasswordResponseDto> {
    try {
      const temporaryPassword = await this.usersService.resetPassword({
        actor,
        userId: id,
        ipAddress: ip || null,
        userAgent,
      });
      return { temporaryPassword };
    } catch (error) {
      throw this.toHttpError(error);
    }
  }

  /**
   * Traduce los errores de dominio de UsersService a HTTP. Regresa la
   * excepción (no la lanza) para que el método la lance con `throw`: así
   * TypeScript sabe que el catch termina ahí. Un error desconocido se regresa
   * tal cual, y el filtro de Problem Details lo responde como 500.
   */
  private toHttpError(error: unknown): unknown {
    if (error instanceof UserNotFoundError) {
      return new NotFoundException(error.message);
    }
    if (error instanceof EmptyUserUpdateError) {
      return new BadRequestException(error.message);
    }
    if (error instanceof EmailUnavailableError) {
      return new ProblemException({
        status: HttpStatus.CONFLICT,
        type: 'email-unavailable',
        title: 'Correo no disponible',
        detail: error.message,
      });
    }
    if (error instanceof ActorNotActiveOwnerError) {
      // El token dice owner, pero la base dice que ya no lo es.
      return new ForbiddenException(error.message);
    }
    if (error instanceof CannotModifySelfError) {
      // 422 y no 403: tiene permiso para editar usuarios; lo que no se puede
      // es ESTA operación sobre sí mismo. Es una regla de negocio, no de
      // autorización.
      return new ProblemException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        type: 'cannot-modify-self',
        title: 'Operación no permitida sobre uno mismo',
        detail: error.message,
      });
    }
    return error;
  }

  /**
   * Allow-list explícita: nunca password_hash ni contadores de intentos, y si
   * la fila gana columnas, no llegan al cliente por accidente.
   */
  private toResponse(user: UserRow): UserResponseDto {
    return {
      id: user.id,
      email: user.email,
      displayName: user.display_name,
      role: user.role,
      status: user.status,
      lastLoginAt: user.last_login_at?.toISOString() ?? null,
      createdAt: user.created_at.toISOString(),
    };
  }
}
