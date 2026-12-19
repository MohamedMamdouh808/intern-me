import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

@ValidatorConstraint({ name: 'validPhone', async: false })
class ValidPhoneConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string') return false;

    const valueWithoutFormatting = value.trim();
    if (!/^[+0-9().\s-]+$/.test(valueWithoutFormatting)) return false;

    const normalizedPhone = normalizePhone(valueWithoutFormatting);
    return /^01\d{9}$/.test(normalizedPhone) || /^\+201\d{9}$/.test(normalizedPhone);
  }

  defaultMessage(): string {
    return 'phone format is invalid';
  }
}

export class RegisterDto {
  @IsString()
  @IsNotEmpty()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(/\S/, { message: 'fullName must not be blank' })
  @Length(2, 150)
  fullName: string;

  @IsString()
  @IsNotEmpty()
  @Validate(ValidPhoneConstraint)
  @Length(7, 30)
  phone: string;

  @IsString()
  @Length(8, 128)
  password: string;
}

export class LoginDto {
  @IsString()
  @IsNotEmpty()
  @Validate(ValidPhoneConstraint)
  @Length(7, 30)
  phone: string;

  @IsString()
  @Length(1, 128)
  password: string;
}

export class RefreshTokenDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  refreshToken?: string;
}

export function normalizePhone(phone: string): string {
  const normalizedPhone = phone.trim().replace(/[\s().-]/g, '');

  if (normalizedPhone.startsWith('00')) {
    return `+${normalizedPhone.slice(2)}`;
  }

  if (normalizedPhone.startsWith('+')) {
    return `+${normalizedPhone.slice(1).replace(/\D/g, '')}`;
  }

  return normalizedPhone.replace(/\D/g, '');
}
