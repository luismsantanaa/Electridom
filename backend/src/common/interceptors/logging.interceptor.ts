import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { Request, Response } from 'express';
import { AppLoggerService } from '../services/logger.service';
import { redact } from '../utils/redact';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  constructor(private readonly logger: AppLoggerService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const startTime = Date.now();

    const method = request.method;
    const url = request.url;
    const requestId = request['requestId'] || 'unknown';
    const userAgent = request.get('User-Agent') || 'unknown';
    const ip = request.ip || request.connection.remoteAddress || 'unknown';

    // Log del request
    this.logger.logRequest(requestId, method, url, {
      userAgent,
      ip,
      headers: redact(request.headers),
      body: redact(request.body),
    });

    return next.handle().pipe(
      tap({
        next: (data) => {
          const duration = Date.now() - startTime;
          const statusCode = response.statusCode;
          const responseSize = this.getResponseSize(data);

          // Log del response
          this.logger.logResponse(requestId, method, url, statusCode, duration, {
            responseSize: `${responseSize} bytes`,
          });
        },
        error: (error) => {
          const duration = Date.now() - startTime;

          // Log del error
          this.logger.logError(requestId, method, url, error, {
            duration: `${duration}ms`,
            statusCode: error.status || 500,
          });
        },
      }),
    );
  }

  private getResponseSize(data: any): number {
    if (!data) return 0;
    return JSON.stringify(data).length;
  }
}
