import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { HttpExceptionFilter } from '../common/filters/http-exception.filter';
import { AppLoggerService } from '../common/services/logger.service';

/**
 * Configuración HTTP de la aplicación: seguridad, prefijo, validación, CORS y errores.
 * La comparten main.ts y los tests E2E, para que estos prueben la aplicación real.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService);
  const corsOrigin = config.get<string>('security.corsOrigin', '*');

  // Behind a proxy every request comes from it: without this, the attempts of one
  // person would block everybody
  const trustProxy = config.get<string>('security.trustProxy');
  if (trustProxy) {
    (app as NestExpressApplication).set('trust proxy', trustProxy);
  }

  // Configurar Helmet para seguridad
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          scriptSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'https:'],
        },
      },
      crossOriginEmbedderPolicy: false, // Necesario para Swagger
    }),
  );

  // Global prefix for all routes
  app.setGlobalPrefix('api');

  // Enable validation
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  // Enable CORS for frontend with improved security and Angular compatibility
  app.enableCors({
    origin: corsOrigin === '*' ? true : corsOrigin,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'x-api-key',
      'x-trace-id',
      'Accept',
      'Origin',
      'X-Requested-With',
      'Cache-Control',
      'Pragma',
    ],
    exposedHeaders: [
      'Content-Disposition',
      'Content-Length',
      'X-Total-Count',
      'X-Page-Count',
    ],
    credentials: true,
    maxAge: 86400, // 24 hours
    preflightContinue: false,
    optionsSuccessStatus: 204,
  });

  // Global exception filter
  app.useGlobalFilters(new HttpExceptionFilter(app.get(AppLoggerService)));
}
