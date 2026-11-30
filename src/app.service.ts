import { Injectable } from '@nestjs/common';
import type { HealthResponseDto } from './health-response.dto.js';

@Injectable()
export class AppService {
  getHealth(): HealthResponseDto {
    return {
      status: 'ok',
      version: 'v1',
      timestamp: new Date().toISOString(),
    };
  }
}
