import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ValidationErrorDetailDto {
  @ApiProperty({ example: 'limit' })
  field: string;

  @ApiProperty({
    type: [String],
    example: ['limit must not be greater than 100'],
  })
  constraints: string[];
}

export class ApiErrorResponseDto {
  @ApiProperty({ example: 400 })
  statusCode: number;

  @ApiProperty({ example: 'BAD_REQUEST' })
  error: string;

  @ApiProperty({ example: 'Request validation failed' })
  message: string;

  @ApiPropertyOptional({ type: () => [ValidationErrorDetailDto] })
  details?: ValidationErrorDetailDto[];

  @ApiProperty({ example: '/api/v1/items' })
  path: string;

  @ApiProperty({ example: '2026-11-30T17:00:00.000Z' })
  timestamp: string;

  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  requestId: string;
}
