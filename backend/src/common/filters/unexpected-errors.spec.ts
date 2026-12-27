import {
  ArgumentsHost,
  CallHandler,
  ExecutionContext,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { lastValueFrom, throwError } from 'rxjs';
import { ErrorInterceptor } from '../interceptors/error.interceptor';
import { AppLoggerService } from '../services/logger.service';
import { HttpExceptionFilter } from './http-exception.filter';

const secret = 'duplicate key (email)=(ana@ejemplo.do) in table "users"';
const logger = {
  warn: jest.fn(),
  error: jest.fn(),
} as unknown as AppLoggerService;
const request = { url: '/api/x', method: 'POST', ip: '1', get: () => 'test' };

/** What the client receives when a route fails with this error. */
async function answer(error: Error, intercepted: boolean) {
  const json = jest.fn();
  const status = jest.fn(() => ({ json }));
  const http = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ status, headersSent: false }),
    }),
  };
  let reached: unknown = error;
  if (intercepted) {
    const next: CallHandler = { handle: () => throwError(() => error) };
    reached = await lastValueFrom(
      new ErrorInterceptor(logger).intercept(
        http as unknown as ExecutionContext,
        next,
      ),
    ).catch((e: unknown) => e);
  }
  new HttpExceptionFilter(logger).catch(
    reached,
    http as unknown as ArgumentsHost,
  );
  return {
    status: (status.mock.calls as unknown[][])[0][0],
    body: JSON.stringify(json.mock.calls[0][0]),
    detail:
      reached instanceof HttpException
        ? JSON.stringify(reached.getResponse())
        : '',
  };
}

describe('unexpected errors', () => {
  const mode = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = mode;
    jest.clearAllMocks();
  });

  it.each([true, false])(
    'never tell the client what happened inside, in production (interceptor: %s)',
    async (intercepted) => {
      process.env.NODE_ENV = 'production';
      const { status, body, detail } = await answer(
        new Error(secret),
        intercepted,
      );
      expect(status).toBe(500);
      expect(body + detail).not.toContain('ana@ejemplo.do');
      // but the log keeps it
      expect(JSON.stringify((logger.error as jest.Mock).mock.calls)).toContain(
        'ana@ejemplo.do',
      );
    },
  );

  it('tell the developer', async () => {
    process.env.NODE_ENV = 'development';
    const { body } = await answer(new Error(secret), false);
    expect(body).toContain('ana@ejemplo.do');
  });

  it('keep the message of the errors made for the client', async () => {
    process.env.NODE_ENV = 'production';
    const { status, body } = await answer(
      new NotFoundException('El plano no existe'),
      true,
    );
    expect(status).toBe(404);
    expect(body).toContain('El plano no existe');
  });
});
