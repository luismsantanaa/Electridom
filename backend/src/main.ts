import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { configureApp } from './config/app.setup';
import { productionProblems } from './config/production-check';

async function bootstrap() {
  const problems = productionProblems(process.env);
  if (problems.length) {
    throw new Error(`Unsafe production settings:\n- ${problems.join('\n- ')}`);
  }

  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  // Obtener configuración validada
  const port = configService.get<number>('env.port', 3000);
  const nodeEnv = configService.get<string>('env.nodeEnv', 'development');
  const logLevel = configService.get<string>('env.logLevel', 'info');
  const swaggerTitle = configService.get<string>(
    'swagger.title',
    'Calculadora Eléctrica RD API',
  );
  const swaggerDescription = configService.get<string>(
    'swagger.description',
    'API para cálculos eléctricos según normativas dominicanas',
  );
  const swaggerVersion = configService.get<string>('swagger.version', '2.0.0');

  configureApp(app);

  // Configuración de Swagger
  const config = new DocumentBuilder()
    .setTitle(swaggerTitle)
    .setDescription(swaggerDescription)
    .setVersion(swaggerVersion)
    .addTag(
      'Cálculos Eléctricos',
      'Cálculos de installations eléctricas residenciales',
    )
    .addTag('projects', 'Gestión de projects eléctricos')
    .addTag('surfaces', 'Medición de environments y surfaces')
    .addTag('potencia', 'Cálculos de potencia demandada')
    .addTag('circuits', 'Distribución de circuits eléctricos')
    .addTag('conductors', 'Selección de conductors y cables')
    .addTag('protecciones', 'Protecciones termomagnéticas')
    .addTag('materiales', 'Lista de materiales y costos')
    .addTag('reportes', 'Generación de reportes PDF/Excel')
    .addTag('utilidades', 'Herramientas y cálculos auxiliares')
    .addTag('users', 'Gestión de users y autenticación')
    .addServer('http://localhost:3000')
    .addServer('https://api.calculadoraelectricrd.com')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  // The documentation tells every route: it stays out of production
  if (nodeEnv !== 'production')
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
        displayRequestDuration: true,
        docExpansion: 'none',
        filter: true,
        showRequestHeaders: true,
        syntaxHighlight: {
          theme: 'arta',
        },
      },
      customCss: `
      .swagger-ui .topbar { display: none; }
      .swagger-ui .info .title { color: #1e3a8a; font-size: 2rem; }
      .swagger-ui .info .description { font-size: 1.1rem; line-height: 1.6; }
      .swagger-ui .scheme-container { background: #f8f9fa; padding: 15px; border-radius: 8px; }
    `,
      customSiteTitle: 'Calculadora Eléctrica RD - API Documentation',
    });

  await app.listen(port);
  console.log(`🚀 Backend server running on http://localhost:${port}`);
  console.log(`📖 Swagger UI available at http://localhost:${port}/api/docs`);
  console.log(`📋 API JSON schema at http://localhost:${port}/api/docs-json`);
  console.log(`⚡ API endpoints at http://localhost:${port}/api`);
  console.log(
    `💾 Database: PostgreSQL (${configService.get('database.database')})`,
  );
  console.log(`🔒 Security: Helmet + Rate Limiting + CORS enabled`);
  console.log(`🌍 Environment: ${nodeEnv.toUpperCase()}`);
  console.log(`📝 Log Level: ${logLevel.toUpperCase()}`);
}
bootstrap().catch((error) => {
  console.error('Error starting application:', error);
  process.exit(1);
});
