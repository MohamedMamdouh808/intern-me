import 'reflect-metadata';
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  type INestApplication,
  NotFoundException,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Test, type TestingModule } from '@nestjs/testing';
import { IsString, Length } from 'class-validator';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  ApiPaginatedOkResponse,
  ApiStandardErrorResponses,
} from '../src/common/decorators/api-standard-responses.decorator.js';
import { IsOptionalNonNullable } from '../src/common/decorators/is-optional-non-nullable.decorator.js';
import { createPaginatedResponse } from '../src/common/dto/paginated-response.dto.js';
import { PaginationQueryDto } from '../src/common/dto/pagination-query.dto.js';
import { configureApp } from '../src/setup-app.js';

class CreateSampleMedicineDto {
  @ApiProperty({ example: 'Paracetamol 500mg' })
  @IsString()
  @Length(2, 80)
  name: string;

  @ApiPropertyOptional({ example: 'Store below 25C' })
  @IsOptionalNonNullable()
  @IsString()
  notes?: string;
}

class SampleMedicineResponseDto {
  @ApiProperty({ example: 'med_01' })
  id: string;

  @ApiProperty({ example: 'Paracetamol 500mg' })
  name: string;
}

@ApiTags('Contract Verification')
@Controller('contract-test')
class ContractTestController {
  @Post('items')
  @ApiOperation({ summary: 'Validate DTO body and whitelist unknown fields' })
  @ApiStandardErrorResponses([400, 401, 403, 409])
  createItem(@Body() dto: CreateSampleMedicineDto): SampleMedicineResponseDto {
    return { id: 'med_01', name: dto.name };
  }

  @Get('items')
  @ApiOperation({ summary: 'List paginated items' })
  @ApiPaginatedOkResponse(SampleMedicineResponseDto)
  @ApiStandardErrorResponses([400, 401, 403])
  listItems(@Query() query: PaginationQueryDto) {
    return createPaginatedResponse(
      [{ id: 'med_01', name: 'Paracetamol 500mg' }],
      1,
      query,
    );
  }

  @Get('errors/401')
  throw401(): never {
    throw new UnauthorizedException('Authentication required');
  }

  @Get('errors/403')
  throw403(): never {
    throw new ForbiddenException('Insufficient permissions');
  }

  @Get('errors/404')
  throw404(): never {
    throw new NotFoundException('Medicine not found');
  }

  @Get('errors/409')
  throw409(): never {
    throw new ConflictException('Idempotency key conflict');
  }

  @Get('errors/500')
  throw500(): never {
    throw new Error('Unexpected database failure');
  }
}

describe('REST API Contracts (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ContractTestController],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app, { nodeEnv: 'development' });
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('serves versioned GET /api/v1/health with X-Request-Id and rejects unversioned route', async () => {
    const okRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);

    expect(okRes.headers['x-request-id']).toBeDefined();
    expect(okRes.body).toMatchObject({ status: 'ok', version: 'v1' });

    const notFoundRes = await request(app.getHttpServer())
      .get('/api/health')
      .expect(404);

    expect(notFoundRes.body).toMatchObject({
      statusCode: 404,
      error: 'NOT_FOUND',
      path: '/api/health',
    });
  }); // <-- add this closing line right here!

  it('validates DTOs and rejects unknown fields or null optional fields with 400', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/contract-test/items')
      .send({ name: 'Paracetamol 500mg' })
      .expect(201);

    const invalidDto = await request(app.getHttpServer())
      .post('/api/v1/contract-test/items')
      .send({ name: 'A' })
      .expect(400);

    expect(invalidDto.body).toMatchObject({
      statusCode: 400,
      error: 'BAD_REQUEST',
      message: 'Request validation failed',
    });
    expect(invalidDto.body.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'name' })]),
    );

    const unknownField = await request(app.getHttpServer())
      .post('/api/v1/contract-test/items')
      .send({ name: 'Paracetamol 500mg', role: 'admin' })
      .expect(400);

    expect(unknownField.body.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'role' })]),
    );

    await request(app.getHttpServer())
      .post('/api/v1/contract-test/items')
      .send({ name: 'Paracetamol 500mg', notes: null })
      .expect(400);
  });

  it('applies pagination defaults and rejects invalid pagination limits consistently', async () => {
    const defaultPage = await request(app.getHttpServer())
      .get('/api/v1/contract-test/items')
      .expect(200);

    expect(defaultPage.body.meta).toEqual({
      page: 1,
      limit: 20,
      totalItems: 1,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    });

    for (const badQuery of [
      'limit=101',
      'limit=0',
      'page=0',
      'page=-2',
      'limit=abc',
      'unknownParam=1',
    ]) {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/contract-test/items?${badQuery}`)
        .expect(400);

      expect(res.body).toMatchObject({
        statusCode: 400,
        error: 'BAD_REQUEST',
        message: 'Request validation failed',
      });
    }
  });

  it('returns consistent error payloads for 401, 403, 404, 409, and 500', async () => {
    const cases = [
      {
        path: '/api/v1/contract-test/errors/401',
        code: 401,
        error: 'UNAUTHORIZED',
      },
      {
        path: '/api/v1/contract-test/errors/403',
        code: 403,
        error: 'FORBIDDEN',
      },
      {
        path: '/api/v1/contract-test/errors/404',
        code: 404,
        error: 'NOT_FOUND',
      },
      {
        path: '/api/v1/contract-test/errors/409',
        code: 409,
        error: 'CONFLICT',
      },
      {
        path: '/api/v1/contract-test/errors/500',
        code: 500,
        error: 'INTERNAL_SERVER_ERROR',
      },
    ];

    for (const item of cases) {
      const res = await request(app.getHttpServer())
        .get(item.path)
        .expect(item.code);

      expect(res.body).toMatchObject({
        statusCode: item.code,
        error: item.error,
        path: item.path,
      });
      expect(typeof res.body.timestamp).toBe('string');
      expect(typeof res.body.requestId).toBe('string');
    }
  });

  it('exposes Swagger in development and disables it in production', async () => {
    await request(app.getHttpServer()).get('/api/docs').expect(200);
    const specRes = await request(app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);

    expect(specRes.body.paths['/api/v1/health']).toBeDefined();
    expect(specRes.body.components.schemas.ApiErrorResponseDto).toBeDefined();

    // Verify production disables Swagger
    const prodModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const prodApp = prodModule.createNestApplication();
    configureApp(prodApp, { nodeEnv: 'production' });
    await prodApp.init();

    await request(prodApp.getHttpServer()).get('/api/docs').expect(404);
    await request(prodApp.getHttpServer()).get('/api/docs-json').expect(404);
    await prodApp.close();
  });
});
