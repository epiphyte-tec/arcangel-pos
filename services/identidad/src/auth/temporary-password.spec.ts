import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ChangePasswordRequestDto } from '../me/dto/change-password.request';
import { generateTemporaryPassword } from './temporary-password';

describe('generateTemporaryPassword', () => {
  it('1. tiene 24 caracteres, todos base64url', () => {
    // 18 bytes → 24 caracteres base64url, sin relleno (=) ni + ni /.
    expect(generateTemporaryPassword()).toMatch(/^[A-Za-z0-9_-]{24}$/);
  });

  it('2. dos llamadas regresan valores distintos', () => {
    // Con 144 bits, una coincidencia es prácticamente imposible: si pasara,
    // el generador no sería aleatorio (p. ej. una semilla fija).
    expect(generateTemporaryPassword()).not.toBe(generateTemporaryPassword());
  });

  it('3. cumple las reglas de ChangePasswordRequestDto para newPassword (mínimo 12)', async () => {
    // Quien recibe la contraseña temporal la cambia con POST /v1/me/password,
    // donde viaja como currentPassword. Pero si alguna vez se acortara por
    // debajo del mínimo de una contraseña nueva, ya no sería aceptable como
    // contraseña: se valida contra el DTO real, no contra un 12 copiado aquí.
    const dto = plainToInstance(ChangePasswordRequestDto, {
      currentPassword: 'contraseña-actual-de-ejemplo',
      newPassword: generateTemporaryPassword(),
    });

    const errors = await validate(dto);

    expect(errors).toEqual([]);
  });
});
