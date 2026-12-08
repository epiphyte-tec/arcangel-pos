import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Exime un endpoint (o un controller completo) del guard global de JWT.
 * Todo lo demás exige un access token válido: si se olvida, falla cerrado.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
