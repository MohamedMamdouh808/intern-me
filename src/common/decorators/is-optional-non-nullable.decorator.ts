import { ValidateIf, type ValidationOptions } from 'class-validator';

export function IsOptionalNonNullable(
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return ValidateIf((_, value) => value !== undefined, validationOptions);
}
