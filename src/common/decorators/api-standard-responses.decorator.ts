import { applyDecorators, type Type } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../dto/api-error-response.dto.js';
import { PaginationMetaDto } from '../dto/paginated-response.dto.js';

export type StandardErrorStatus = 400 | 401 | 403 | 404 | 409 | 500;

export function ApiBadRequestErrorResponse(
  description = 'Invalid DTO payload, invalid pagination parameters, or unknown fields',
) {
  return ApiBadRequestResponse({
    description,
    type: ApiErrorResponseDto,
    example: {
      statusCode: 400,
      error: 'BAD_REQUEST',
      message: 'Request validation failed',
      details: [
        {
          field: 'limit',
          constraints: ['limit must not be greater than 100'],
        },
      ],
      path: '/api/v1/items',
      timestamp: '2026-11-30T17:00:00.000Z',
      requestId: '550e8400-e29b-41d4-a716-446655440000',
    },
  });
}

export function ApiUnauthorizedErrorResponse(
  description = 'Missing, invalid, or expired authentication token',
) {
  return ApiUnauthorizedResponse({
    description,
    type: ApiErrorResponseDto,
    example: {
      statusCode: 401,
      error: 'UNAUTHORIZED',
      message: 'Authentication required',
      path: '/api/v1/items',
      timestamp: '2026-11-30T17:00:00.000Z',
      requestId: '550e8400-e29b-41d4-a716-446655440000',
    },
  });
}

export function ApiForbiddenErrorResponse(
  description = 'Authenticated user does not have permission for this action',
) {
  return ApiForbiddenResponse({
    description,
    type: ApiErrorResponseDto,
    example: {
      statusCode: 403,
      error: 'FORBIDDEN',
      message: 'Insufficient permissions for this pharmacy branch',
      path: '/api/v1/items',
      timestamp: '2026-11-30T17:00:00.000Z',
      requestId: '550e8400-e29b-41d4-a716-446655440000',
    },
  });
}

export function ApiNotFoundErrorResponse(
  description = 'Requested resource was not found',
) {
  return ApiNotFoundResponse({
    description,
    type: ApiErrorResponseDto,
    example: {
      statusCode: 404,
      error: 'NOT_FOUND',
      message: 'Resource not found',
      path: '/api/v1/items/9999',
      timestamp: '2026-11-30T17:00:00.000Z',
      requestId: '550e8400-e29b-41d4-a716-446655440000',
    },
  });
}

export function ApiConflictErrorResponse(
  description = 'Duplicate resource or idempotency key conflict',
) {
  return ApiConflictResponse({
    description,
    type: ApiErrorResponseDto,
    example: {
      statusCode: 409,
      error: 'CONFLICT',
      message: 'Idempotency key already used with a different request payload',
      path: '/api/v1/orders',
      timestamp: '2026-11-30T17:00:00.000Z',
      requestId: '550e8400-e29b-41d4-a716-446655440000',
    },
  });
}

export function ApiInternalErrorResponse(
  description = 'Unexpected internal server error',
) {
  return ApiInternalServerErrorResponse({
    description,
    type: ApiErrorResponseDto,
    example: {
      statusCode: 500,
      error: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
      path: '/api/v1/items',
      timestamp: '2026-11-30T17:00:00.000Z',
      requestId: '550e8400-e29b-41d4-a716-446655440000',
    },
  });
}

export function ApiStandardErrorResponses(statuses: StandardErrorStatus[]) {
  const decoratorsByStatus = {
    400: ApiBadRequestErrorResponse(),
    401: ApiUnauthorizedErrorResponse(),
    403: ApiForbiddenErrorResponse(),
    404: ApiNotFoundErrorResponse(),
    409: ApiConflictErrorResponse(),
    500: ApiInternalErrorResponse(),
  };

  const uniqueStatuses = Array.from(
    new Set<StandardErrorStatus>([...statuses, 500]),
  );

  return applyDecorators(
    ...uniqueStatuses.map((status) => decoratorsByStatus[status]),
  );
}

export function ApiPaginatedOkResponse<TModel extends Type<unknown>>(
  model: TModel,
  description = 'Paginated list response',
) {
  return applyDecorators(
    ApiExtraModels(PaginationMetaDto, model),
    ApiOkResponse({
      description,
      schema: {
        type: 'object',
        required: ['data', 'meta'],
        properties: {
          data: {
            type: 'array',
            items: { $ref: getSchemaPath(model) },
          },
          meta: {
            $ref: getSchemaPath(PaginationMetaDto),
          },
        },
      },
    }),
  );
}
