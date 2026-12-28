import { isUniqueViolation } from './pg-errors';

describe('isUniqueViolation', () => {
  it("es true con { code: '23505' } (violación de UNIQUE)", () => {
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
  });

  it('es true aunque traiga más campos, como el constraint de node-postgres', () => {
    expect(isUniqueViolation({ code: '23505', constraint: 'users_email_uq' })).toBe(true);
  });

  it.each<[string, unknown]>([
    ["otro código ('40P01', deadlock)", { code: '40P01' }],
    ['null', null],
    ['undefined', undefined],
    ['un string', '23505'],
  ])('es false con %s', (_label, error) => {
    expect(isUniqueViolation(error)).toBe(false);
  });
});
