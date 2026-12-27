import { registerAs } from '@nestjs/config';
import { Environment, LogLevel } from './env.validation';

export const envConfig = registerAs('env', () => ({
  nodeEnv: process.env.NODE_ENV || Environment.Development,
  port: parseInt(process.env.PORT || '3000', 10),
  logLevel: process.env.LOG_LEVEL || LogLevel.Info,
}));

export const jwtConfig = registerAs('jwt', () => ({
  secret: process.env.JWT_SECRET,
  expiresIn: process.env.JWT_EXPIRES_IN || '24h',
}));

export const databaseConfig = registerAs('database', () => ({
  host: process.env.DATABASE_HOST || 'localhost',
  port: parseInt(process.env.DATABASE_PORT || '5432', 10),
  username: process.env.DATABASE_USERNAME || 'electridom',
  password: process.env.DATABASE_PASSWORD || 'electridom',
  database: process.env.DATABASE_NAME || 'electridom',
  url: process.env.DATABASE_URL,
}));

export const securityConfig = registerAs('security', () => ({
  apiKey: process.env.API_KEY,
  corsOrigin: process.env.CORS_ORIGIN || '*',
  /** Proxies whose word about the address of the client is taken. */
  trustProxy: process.env.TRUST_PROXY || '',
  sslKeyPath: process.env.SSL_KEY_PATH,
  sslCertPath: process.env.SSL_CERT_PATH,
}));

export const rateLimitConfig = registerAs('rateLimit', () => ({
  ttl: parseInt(process.env.RATE_LIMIT_TTL || '60', 10),
  limit: parseInt(process.env.RATE_LIMIT_LIMIT || '300', 10),
}));

export const swaggerConfig = registerAs('swagger', () => ({
  title: process.env.SWAGGER_TITLE || 'Calculadora Eléctrica RD API',
  description:
    process.env.SWAGGER_DESCRIPTION ||
    'API para cálculos eléctricos según normativas dominicanas',
  version: process.env.SWAGGER_VERSION || '2.0.0',
}));

export const metricsConfig = registerAs('metrics', () => ({
  enabled: process.env.METRICS_ENABLED === 'true',
  token: process.env.METRICS_TOKEN || '',
}));

export const loggerConfig = registerAs('logger', () => ({
  level: process.env.LOG_LEVEL || 'info',
  requestIdHeader: process.env.REQUEST_ID_HEADER || 'X-Request-Id',
}));
