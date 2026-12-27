import './config/pg-types';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { seconds, ThrottlerModule } from '@nestjs/throttler';
import {
  envConfig,
  jwtConfig,
  databaseConfig,
  securityConfig,
  rateLimitConfig,
  swaggerConfig,
  metricsConfig,
  loggerConfig,
} from './config/env.config';
import { validate } from './config/env.validation';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { UsersModule } from './modules/users/users.module';
import { AuthModule } from './modules/auth/auth.module';
import { HealthModule } from './modules/health/health.module';
import { InstallationTypesModule } from './modules/installation-types/installation-types.module';
import { EnvironmentTypesModule } from './modules/environment-types/environment-types.module';
import { ArtifactTypesModule } from './modules/artifact-types/artifact-types.module';
import { EnvironmentModule } from './modules/environments/environment.module';
import { LoadsModule } from './modules/loads/loads.module';
import { DwellingModule } from './modules/dwelling/dwelling.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { RulesAdminModule } from './modules/rules-admin/rules-admin.module';
import { JwksModule } from './modules/jwks/jwks.module';
import { LlmModule } from './modules/llm/llm.module';
import { CommonModule } from './common/common.module';
import { NormativesModule } from './modules/normatives/normatives.module';
import { SessionGuard } from './common/guards/session.guard';
import { APP_INTERCEPTOR, APP_FILTER, APP_GUARD } from '@nestjs/core';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { ErrorInterceptor } from './common/interceptors/error.interceptor';
import { TraceIdInterceptor } from './common/interceptors/trace-id.interceptor';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { ThrottlerGuard } from '@nestjs/throttler';
import { MetricsModule } from './modules/metrics/metrics.module';
import { MetricsInterceptor } from './common/interceptors/metrics.interceptor';
import { PINO_REDACT } from './common/utils/redact';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { PlansGatewayModule } from './modules/plans-gateway/plans-gateway.module';
import { LoggerModule } from 'nestjs-pino';
import { AppLoggerService } from './common/services/logger.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        envConfig,
        jwtConfig,
        databaseConfig,
        securityConfig,
        rateLimitConfig,
        swaggerConfig,
        metricsConfig,
        loggerConfig,
      ],
      validate,
    }),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            ttl: seconds(config.getOrThrow<number>('rateLimit.ttl')),
            limit: config.getOrThrow<number>('rateLimit.limit'),
          },
        ],
        errorMessage:
          'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
      }),
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get('database.host'),
        port: configService.get('database.port'),
        username: configService.get('database.username'),
        password: configService.get('database.password'),
        database: configService.get('database.database'),
        entities: [__dirname + '/**/*.entity{.ts,.js}'],
        // The schema only changes through migrations, applied when the server starts
        synchronize: false,
        migrations: [__dirname + '/database/migrations/*{.ts,.js}'],
        migrationsRun: true,
        logging: configService.get('env.nodeEnv') === 'development',
      }),
    }),
    UsersModule,
    AuthModule,
    HealthModule,
    InstallationTypesModule,
    EnvironmentTypesModule,
    ArtifactTypesModule,
    DwellingModule,
    EnvironmentModule,
    LoadsModule,
    ProjectsModule,
    RulesAdminModule,
    JwksModule,
    LlmModule,
    CommonModule,
    NormativesModule,
    MetricsModule,
    PlansGatewayModule,
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      providers: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const loggerConfig = configService.get('logger');
        if (!loggerConfig || !loggerConfig.pino) {
          return {
            pinoHttp: {
              redact: PINO_REDACT,
              level: 'info',
              transport:
                process.env.NODE_ENV === 'development'
                  ? {
                      target: 'pino-pretty',
                      options: {
                        colorize: true,
                        levelFirst: true,
                        translateTime: 'SYS:standard',
                        ignore: 'pid,hostname',
                      },
                    }
                  : undefined,
            },
          };
        }
        return {
          pinoHttp: {
            redact: PINO_REDACT,
            level: loggerConfig.pino.level,
            transport: loggerConfig.pino.transport,
            formatters: loggerConfig.pino.formatters,
            serializers: loggerConfig.pino.serializers,
            // Configuración de archivos si está habilitado
            ...(loggerConfig.pino.file &&
              loggerConfig.pino.file.enabled && {
                streams: [
                  {
                    stream: require('pino').destination(
                      loggerConfig.pino.file.path,
                    ),
                  },
                  { stream: process.stdout },
                ],
              }),
          },
        };
      },
    }),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    AppLoggerService,
    {
      provide: APP_INTERCEPTOR,
      useClass: TransformInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ErrorInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: TraceIdInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: MetricsInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: LoggingInterceptor,
    },
    {
      provide: APP_FILTER,
      useClass: HttpExceptionFilter,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: SessionGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('{*path}');
  }
}
