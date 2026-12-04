import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/**
 * User-Agent de la petición, o null. Es un decorador propio y no
 * @Headers('user-agent') porque Swagger documentaría este último como un
 * encabezado obligatorio de la API, y no lo es: lo manda solo el cliente HTTP.
 * El recorte a 300 caracteres lo hace el service.
 */
export const UserAgent = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | null =>
    ctx.switchToHttp().getRequest<Request>().get('user-agent') ?? null,
);
