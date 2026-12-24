import { ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { AppLoggerService } from '../../services/logger.service';
import { LoggingInterceptor } from '../logging.interceptor';

describe('LoggingInterceptor', () => {
  const logger = {
    logRequest: jest.fn(),
    logResponse: jest.fn(),
    logError: jest.fn(),
  };

  it('never logs credentials, tokens or response bodies', async () => {
    const request = {
      method: 'POST',
      url: '/api/auth/login',
      headers: { authorization: 'Bearer SECRET-1', cookie: 'SECRET-2' },
      body: {
        email: 'user@example.com',
        password: 'SECRET-3',
        refreshToken: 'SECRET-4',
        nested: [{ apiKey: 'SECRET-5' }],
        file: 'x'.repeat(5000),
      },
      get: () => 'jest',
      ip: '127.0.0.1',
    };
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ statusCode: 200 }),
      }),
    } as unknown as ExecutionContext;
    const response = { access_token: 'SECRET-6', pdfBase64: 'SECRET-7' };

    const result = await lastValueFrom(
      new LoggingInterceptor(logger as unknown as AppLoggerService).intercept(
        context,
        { handle: () => of(response) },
      ),
    );

    const logged = JSON.stringify([
      logger.logRequest.mock.calls,
      logger.logResponse.mock.calls,
    ]);
    expect(logged).not.toContain('SECRET');
    expect(logged).toContain('user@example.com');
    expect(logged).toContain(`${JSON.stringify(response).length} bytes`);
    expect(logged.length).toBeLessThan(1500);
    // The client still receives everything
    expect(result).toEqual(response);
    expect(request.body.password).toBe('SECRET-3');
  });
});
