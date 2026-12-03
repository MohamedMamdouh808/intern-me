import { ApiProperty } from '@nestjs/swagger';

export class HealthResponseDto {
  @ApiProperty({ example: 'ok', description: 'Service health status' })
  status: string;

  @ApiProperty({ example: 'v1', description: 'Active API contract version' })
  version: string;

  @ApiProperty({
    example: '2026-11-30T17:00:00.000Z',
    description: 'Server ISO-8601 timestamp',
  })
  timestamp: string;
}
