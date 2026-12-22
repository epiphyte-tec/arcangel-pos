import { ROLES, type Role } from '@arcangel/auth';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import type { UserStatus } from '../../database/db.types';
import { OptionalNotNull } from '../../validation/optional-not-null.decorator';
import { USER_STATUSES } from './list-users.query';

/**
 * Cuerpo de PATCH /v1/users/{id}. Todos los campos son opcionales, pero
 * ninguno acepta null (@OptionalNotNull, no @IsOptional), y al menos uno debe
 * venir (lo valida UsersService con EmptyUserUpdateError).
 *
 * Sin `email` a propósito: es el identificador de login del usuario y es
 * único en todo el sistema (no solo en la tienda). Cambiarlo aquí dejaría al
 * usuario sin saber con qué entrar, y permitiría al dueño "apropiarse" de un
 * correo para otra cuenta. Tampoco `password` (va por el restablecimiento) ni
 * `tenantId` (sale del token, ADR-0002). Con forbidNonWhitelisted
 * (configure-app.ts), enviarlos responde 400 en lugar de ignorarse.
 */
export class UpdateUserRequestDto {
  @ApiPropertyOptional({ example: 'Vendedora de ejemplo', maxLength: 150 })
  @OptionalNotNull()
  // Mismas reglas que en CreateUserRequestDto. Solo si es string: con otro
  // tipo, @IsString responde 400 en vez de que .trim() truene con un 500.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(150) // igual que varchar(150) en la migración de users
  displayName?: string;

  @ApiPropertyOptional({
    enum: ROLES,
    example: 'seller',
    description: 'No se puede cambiar el propio rol.',
  })
  @OptionalNotNull()
  @IsIn(ROLES)
  role?: Role;

  @ApiPropertyOptional({
    enum: USER_STATUSES,
    example: 'disabled',
    description:
      "'disabled' es una baja lógica: el usuario no se borra (sus ventas y su " +
      'bitácora lo siguen referenciando), ya no puede iniciar sesión y se cierran ' +
      "todas sus sesiones. 'active' lo reactiva; tendrá que iniciar sesión de nuevo. " +
      'No se puede cambiar el propio estado.',
  })
  @OptionalNotNull()
  @IsIn(USER_STATUSES)
  status?: UserStatus;
}
