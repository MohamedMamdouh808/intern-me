import { BadRequestException } from '@nestjs/common';
import type { ValidationError } from 'class-validator';
import type { ValidationErrorDetailDto } from '../dto/api-error-response.dto.js';

function flattenValidationErrors(
  errors: ValidationError[],
  parentPath = '',
): ValidationErrorDetailDto[] {
  const details: ValidationErrorDetailDto[] = [];

  for (const err of errors) {
    const fieldPath = parentPath
      ? `${parentPath}.${err.property}`
      : err.property;

    if (err.constraints) {
      details.push({
        field: fieldPath,
        constraints: Object.values(err.constraints),
      });
    }

    if (err.children && err.children.length > 0) {
      details.push(...flattenValidationErrors(err.children, fieldPath));
    }
  }

  return details;
}

export function validationExceptionFactory(
  errors: ValidationError[],
): BadRequestException {
  return new BadRequestException({
    message: 'Request validation failed',
    details: flattenValidationErrors(errors),
  });
}
