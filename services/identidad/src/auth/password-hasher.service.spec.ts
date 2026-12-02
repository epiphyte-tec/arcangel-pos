import { PasswordHasher } from './password-hasher.service';

describe('PasswordHasher', () => {
  const hasher = new PasswordHasher();
  const password = 'correct horse battery staple';

  it('genera un hash Argon2id con los parámetros de OWASP', async () => {
    const hashed = await hasher.hash(password);

    expect(hashed.startsWith('$argon2id$')).toBe(true);
    expect(hashed).toContain('m=19456,t=2,p=1');
  });

  it('verifica true con la contraseña correcta', async () => {
    const hashed = await hasher.hash(password);

    await expect(hasher.verify(hashed, password)).resolves.toBe(true);
  });

  it('verifica false con una contraseña incorrecta', async () => {
    const hashed = await hasher.hash(password);

    await expect(hasher.verify(hashed, 'otra-contraseña')).resolves.toBe(false);
  });

  it('genera hashes distintos para la misma contraseña (salt aleatorio)', async () => {
    const [a, b] = await Promise.all([hasher.hash(password), hasher.hash(password)]);

    expect(a).not.toBe(b);
    await expect(hasher.verify(a, password)).resolves.toBe(true);
    await expect(hasher.verify(b, password)).resolves.toBe(true);
  });

  it('regresa false (sin lanzar) si el hash está mal formado', async () => {
    await expect(hasher.verify('no-es-un-hash', password)).resolves.toBe(false);
  });
});
