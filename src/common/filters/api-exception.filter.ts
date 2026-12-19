import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import type {
  ApiErrorResponseDto,
  ValidationErrorDetailDto,
} from '../dto/api-error-response.dto.js';
import type { RequestWithId } from '../middleware/request-id.middleware.js';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<RequestWithId>();
    const res = ctx.getResponse<Response>();

    const timestamp = new Date().toISOString();
    const path = (req.originalUrl ?? req.url).split('?')[0];
    const requestId = req.requestId ?? 'unknown';

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const errorCode = HttpStatus[statusCode] ?? 'HTTP_ERROR';

      if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.logger.error(
          `[${requestId}] ${req.method} ${path} -> ${statusCode}: ${exception.message}`,
          exception.stack,
        );

        const serverErrorPayload: ApiErrorResponseDto = {
          statusCode,
          error: errorCode,
          message: 'Internal server error',
          path,
          timestamp,
          requestId,
        };

        res.status(statusCode).json(serverErrorPayload);
        return;
      }

      const rawResponse = exception.getResponse();
      let message = exception.message;
      let details: ValidationErrorDetailDto[] | undefined;

      if (typeof rawResponse === 'string') {
        message = rawResponse;
      } else if (typeof rawResponse === 'object' && rawResponse !== null) {
        const body = rawResponse as {
          message?: string | string[];
          details?: ValidationErrorDetailDto[];
        };
        if (Array.isArray(body.message)) {
          message = body.message.join('; ');
        } else if (typeof body.message === 'string') {
          message = body.message;
        }
        if (Array.isArray(body.details)) {
          details = body.details;
        }
      }

      const payload: ApiErrorResponseDto = {
        statusCode,
        error: errorCode,
        message,
        ...(details ? { details } : {}),
        path,
        timestamp,
        requestId,
      };

      res.status(statusCode).json(payload);
      return;
    }

    const detail =
      exception instanceof Error ? exception.message : String(exception);
    this.logger.error(
      `[${requestId}] ${req.method} ${path} -> 500: ${detail}`,
      exception instanceof Error ? exception.stack : undefined,
    );

    const fallback: ApiErrorResponseDto = {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
      path,
      timestamp,
      requestId,
    };

    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(fallback);
  }
}
