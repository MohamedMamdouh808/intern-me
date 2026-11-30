import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service.js';
import { ApiStandardErrorResponses } from './common/decorators/api-standard-responses.decorator.js';
import { HealthResponseDto } from './health-response.dto.js';

@ApiTags('System')
@Controller('health')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @ApiOperation({ summary: 'Check API service health and contract version' })
  @ApiOkResponse({
    description: 'Service is healthy',
    type: HealthResponseDto,
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  getHealth(): HealthResponseDto {
    return this.appService.getHealth();
  }
}
