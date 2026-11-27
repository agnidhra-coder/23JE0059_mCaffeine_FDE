import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

/**
 * Last line of defence: users never see a stack trace.
 * - Known HTTP errors (401/403/404/409/422...) pass through with their message.
 * - Anything else becomes a generic 500 carrying the request id, and the full
 *   error + stack is logged so it can be found in the host's log viewer.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request & { id?: string }>();
    const res = ctx.getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const payload =
        typeof body === 'string' ? { message: body } : (body as Record<string, unknown>);
      if (status >= 500) {
        this.logger.error(`${req.method} ${req.url} -> ${status} [${req.id}] ${exception.message}`);
      }
      res.status(status).json({ statusCode: status, ...payload, requestId: req.id });
      return;
    }

    const err = exception as Error;
    this.logger.error(
      `${req.method} ${req.url} -> 500 [${req.id}] ${err?.message}`,
      err?.stack,
    );
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: 500,
      message: 'Something went wrong on our side. Please try again; if it keeps happening, share this reference with support.',
      requestId: req.id,
    });
  }
}
