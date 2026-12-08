import 'reflect-metadata';
import {
  BadGatewayException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  type INestApplication,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Post,
  Query,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import {
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
  DocumentBuilder,
  SwaggerModule,
} from '@nestjs/swagger';
import { Test, type TestingModule } from '@nestjs/testing';
import { IsString, Length } from 'class-validator';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  ApiPaginatedOkResponse,
  ApiStandardErrorResponses,
} from '../src/common/decorators/api-standard-responses.decorator.js';
import { IsOptionalNonNullable } from '../src/common/decorators/is-optional-non-nullable.decorator.js';
import {
  ApiErrorResponseDto,
  ValidationErrorDetailDto,
} from '../src/common/dto/api-error-response.dto.js';
import {
  createPaginatedResponse,
  PaginationMetaDto,
} from '../src/common/dto/paginated-response.dto.js';
import { PaginationQueryDto } from '../src/common/dto/pagination-query.dto.js';
import { ApiExceptionFilter } from '../src/common/filters/api-exception.filter.js';
import { requestIdMiddleware } from '../src/common/middleware/request-id.middleware.js';
import { validationExceptionFactory } from '../src/common/pipes/validation-exception.factory.js';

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
@Public()
@Controller('contract-test')
class ContractTestController {
  @Post('items')
  @ApiOperation({ summary: 'Validate DTO body and whitelist unknown fields' })
  @ApiStandardErrorResponses([400, 401, 403, 409, 500])
  createItem(@Body() dto: CreateSampleMedicineDto): SampleMedicineResponseDto {
    return { id: 'med_01', name: dto.name };
  }

  @Get('items')
  @ApiOperation({ summary: 'List paginated items' })
  @ApiPaginatedOkResponse(SampleMedicineResponseDto)
  @ApiStandardErrorResponses([400, 401, 403, 500])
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

  @Get('errors/500-http')
  throw500Http(): never {
    throw new InternalServerErrorException(
      'Sensitive DB connection string postgres://admin:secret@10.0.0.5',
    );
  }

  @Get('errors/502')
  throw502(): never {
    throw new BadGatewayException('Upstream provider internal details');
  }
}

function setupTestApp(app: INestApplication, nodeEnv: string): void {
  app.use(requestIdMiddleware);
  app.setGlobalPrefix('api');
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      stopAtFirstError: false,
      exceptionFactory: validationExceptionFactory,
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());

  if (nodeEnv !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('DevOra Pharmacy API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();

    const documentFactory = () =>
      SwaggerModule.createDocument(app, swaggerConfig, {
        extraModels: [
          ApiErrorResponseDto,
          ValidationErrorDetailDto,
          PaginationQueryDto,
          PaginationMetaDto,
        ],
      });

    SwaggerModule.setup('api/docs', app, documentFactory, {
      jsonDocumentUrl: 'api/docs-json',
    });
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
    setupTestApp(app, 'development');
    await app.init();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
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
  });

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

  it('applies pagination defaults, rejects out-of-bounds page/limit, and excludes query params from error path', async () => {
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
      'page=1001',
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
        path: '/api/v1/contract-test/items',
      });
    }
  });

  it('returns consistent error payloads, sanitizes all 5xx messages, and logs requestId', async () => {
    const loggerSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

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
        path: '/api/v1/contract-test/errors/500?token=secret',
        expectedPath: '/api/v1/contract-test/errors/500',
        code: 500,
        error: 'INTERNAL_SERVER_ERROR',
        expectedMessage: 'Internal server error',
      },
      {
        path: '/api/v1/contract-test/errors/500-http',
        code: 500,
        error: 'INTERNAL_SERVER_ERROR',
        expectedMessage: 'Internal server error',
      },
      {
        path: '/api/v1/contract-test/errors/502',
        code: 502,
        error: 'BAD_GATEWAY',
        expectedMessage: 'Internal server error',
      },
    ];

    for (const item of cases) {
      const res = await request(app.getHttpServer())
        .get(item.path)
        .set('x-request-id', 'req-test-123')
        .expect(item.code);

      expect(res.body).toMatchObject({
        statusCode: item.code,
        error: item.error,
        path: item.expectedPath ?? item.path,
        requestId: 'req-test-123',
      });
      if (item.expectedMessage) {
        expect(res.body.message).toBe(item.expectedMessage);
      }
    }

    expect(loggerSpy).toHaveBeenCalledWith(
      expect.stringContaining('[req-test-123]'),
      expect.anything(),
    );
  });

  it('exposes Swagger in development with applicable-only responses and disables it in production', async () => {
    await request(app.getHttpServer()).get('/api/docs').expect(200);
    const specRes = await request(app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);

    const healthResponses = specRes.body.paths['/api/v1/health'].get.responses;
    expect(healthResponses['200']).toBeDefined();
    expect(healthResponses['500']).toBeDefined();
    expect(healthResponses['401']).toBeUndefined();
    expect(healthResponses['409']).toBeUndefined();

    const prodModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const prodApp = prodModule.createNestApplication();
    setupTestApp(prodApp, 'production');
    await prodApp.init();

    await request(prodApp.getHttpServer()).get('/api/docs').expect(404);
    await request(prodApp.getHttpServer()).get('/api/docs-json').expect(404);
    await prodApp.close();
  });
});
