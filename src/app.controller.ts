import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service.js';
import {PrismaService} from './Database/prisma.service.js'
@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly prisma: PrismaService
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('db-test')
    async testDatabase() {
    await this.prisma.$queryRaw`SELECT 1`;

    return {
      message: 'Database connected successfully',
    };
  }

}
