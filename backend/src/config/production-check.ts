const MIN_SECRET_LENGTH = 32;

/** Values written in this repository: anyone can read them. */
const PUBLIC_VALUE = /change|your-|electridom|example|secret-key|test/i;

/**
 * What is missing or known by everyone in a production server. With any of it, someone
 * could sign their own sessions or read the plans of others, so it must not start.
 */
export function productionProblems(env: NodeJS.ProcessEnv): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const problems: string[] = [];
  for (const name of ['JWT_SECRET', 'REFRESH_SALT', 'PLAN_SERVICE_KEY']) {
    const value = env[name] ?? '';
    if (value.length < MIN_SECRET_LENGTH) {
      problems.push(
        `${name} must have ${MIN_SECRET_LENGTH} characters or more`,
      );
    } else if (PUBLIC_VALUE.test(value)) {
      problems.push(`${name} is an example value`);
    }
  }
  if (!env.DATABASE_PASSWORD || env.DATABASE_PASSWORD === 'electridom') {
    problems.push('DATABASE_PASSWORD is missing or is the one of development');
  }
  if (!env.CORS_ORIGIN || env.CORS_ORIGIN === '*') {
    problems.push('CORS_ORIGIN must be the address of the application');
  }
  return problems;
}
