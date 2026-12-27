import { productionProblems } from './production-check';

const good = {
  NODE_ENV: 'production',
  JWT_SECRET: 'a'.repeat(40),
  REFRESH_SALT: 'b'.repeat(40),
  PLAN_SERVICE_KEY: 'c'.repeat(40),
  DATABASE_PASSWORD: 'propia',
  CORS_ORIGIN: 'https://app.ejemplo.do',
};

describe('productionProblems', () => {
  it('accepts a server with its own secrets', () => {
    expect(productionProblems(good)).toEqual([]);
  });

  it.each([
    ['JWT_SECRET', 'your-super-secret-jwt-key-change-in-production'],
    ['JWT_SECRET', 'corto'],
    ['REFRESH_SALT', undefined],
    ['PLAN_SERVICE_KEY', 'electridom-development-key-development'],
    ['DATABASE_PASSWORD', 'electridom'],
    ['CORS_ORIGIN', '*'],
  ])('refuses %s = %s', (name, value) => {
    const problems = productionProblems({ ...good, [name]: value });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(name);
  });

  it('asks for nothing while developing', () => {
    expect(productionProblems({ NODE_ENV: 'development' })).toEqual([]);
  });
});
