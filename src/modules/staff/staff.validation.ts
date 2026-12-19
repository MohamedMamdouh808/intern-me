import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsString,
  IsUUID,
  Length,
  ValidateIf,
} from 'class-validator';
import { IsOptionalNonNullable } from '../../common/decorators/is-optional-non-nullable.decorator.js';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import { StaffRoleEnum, StaffStatus } from '../../generated/prisma/enums.js';

export class CreateStaffDto {
  @ApiProperty({
    description: 'UUID of the existing user to link 1-to-1 with this staff record',
    format: 'uuid',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsUUID()
  userId: string;

  @ApiProperty({
    description: 'Unique employee code',
    minLength: 1,
    maxLength: 50,
    example: 'EMP-001',
  })
  @IsString()
  @IsNotEmpty()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Length(1, 50)
  employeeCode: string;

  @ApiPropertyOptional({
    description: 'Hire date (ISO 8601 date string). Defaults to today (UTC) if omitted.',
    format: 'date',
    example: '2026-12-01',
  })
  @IsOptionalNonNullable()
  @IsDateString()
  hiredAt?: string;
}

export class UpdateStaffDto {
  @ApiPropertyOptional({
    description: 'Updated unique employee code',
    minLength: 1,
    maxLength: 50,
    example: 'EMP-002',
  })
  @IsOptionalNonNullable()
  @IsString()
  @IsNotEmpty()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Length(1, 50)
  employeeCode?: string;

  @ApiPropertyOptional({
    description: 'Updated hire date (ISO 8601 date string)',
    format: 'date',
    example: '2026-12-01',
  })
  @IsOptionalNonNullable()
  @IsDateString()
  hiredAt?: string;
}

export class ListStaffQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter staff by employment status',
    enum: StaffStatus,
    example: StaffStatus.active,
  })
  @IsOptionalNonNullable()
  @IsEnum(StaffStatus)
  status?: StaffStatus;

  @ApiPropertyOptional({
    description: 'Search by employee code, full name, or phone number',
    minLength: 1,
    maxLength: 50,
    example: 'EMP-001',
  })
  @IsOptionalNonNullable()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Length(1, 50)
  search?: string;
}

export class TerminateStaffDto {
  @ApiPropertyOptional({
    description:
      'Termination date (ISO 8601 date string). Defaults to today (UTC) if omitted; cannot be before hiredAt or in the future.',
    format: 'date',
    example: '2026-12-13',
  })
  @IsOptionalNonNullable()
  @IsDateString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  terminatedAt?: string;
}

export class StaffUserSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Amr Mousa' })
  fullName: string;

  @ApiProperty({ example: '+201015052567' })
  phone: string;

  @ApiProperty({ example: true })
  active: boolean;

  @ApiProperty({ format: 'date-time' })
  createdAt: Date;
}

export class StaffRoleSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  staffId: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  branchId: string | null;

  @ApiProperty({ enum: StaffRoleEnum, example: StaffRoleEnum.admin })
  role: StaffRoleEnum;
}

export class AssignStaffRoleDto {
  @ApiProperty({ enum: StaffRoleEnum, example: StaffRoleEnum.pharmacist })
  @IsEnum(StaffRoleEnum)
  role: StaffRoleEnum;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Branch UUID, or null for a chain-wide admin assignment',
  })
  @ValidateIf(
    (dto: AssignStaffRoleDto) =>
      dto.role !== StaffRoleEnum.admin || dto.branchId !== null,
  )
  @IsUUID(undefined, {
    message: 'branchId must be a UUID unless assigning a chain-wide admin role',
  })
  branchId: string | null;
}

export class StaffResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'EMP-001' })
  employeeCode: string;

  @ApiProperty({ enum: StaffStatus, example: StaffStatus.active })
  status: StaffStatus;

  @ApiProperty({ format: 'date' })
  hiredAt: Date;

  @ApiPropertyOptional({ format: 'date', nullable: true })
  terminatedAt: Date | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: () => StaffUserSummaryDto })
  user: StaffUserSummaryDto;

  @ApiPropertyOptional({ type: () => [StaffRoleSummaryDto] })
  staffRoles?: StaffRoleSummaryDto[];
}
