import { Controller, Get } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service.js';
import {PrismaService} from './Database/prisma.service.js'
import { ApiStandardErrorResponses } from './common/decorators/api-standard-responses.decorator.js';
import { HealthResponseDto } from './health-response.dto.js';

@ApiTags('System')
@Public()
@Controller('health')
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly prisma: PrismaService
  ) {}

  @Get()
  @ApiOperation({ summary: 'Check API service health and contract version' })
  @ApiOkResponse({
    description: 'Service is healthy',
    type: HealthResponseDto,
  })
  @ApiStandardErrorResponses([500])
  getHealth(): HealthResponseDto {
    return this.appService.getHealth();
  }

  @Get('db-test')
    async testDatabase() {
    await this.prisma.$queryRaw`SELECT 1`;

    return {
      message: 'Database connected successfully',
    };
  }

}
