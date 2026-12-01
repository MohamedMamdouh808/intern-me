import { ValidationPipe, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import {
  ApiErrorResponseDto,
  ValidationErrorDetailDto,
} from './common/dto/api-error-response.dto.js';
import { PaginationMetaDto } from './common/dto/paginated-response.dto.js';
import { PaginationQueryDto } from './common/dto/pagination-query.dto.js';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { validationExceptionFactory } from './common/pipes/validation-exception.factory.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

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

  if (process.env.NODE_ENV !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('DevOra Pharmacy API')
      .setDescription(
        'Standardized REST API contracts: URI-versioned routes (/api/v1), global DTO validation, unknown-field rejection, bounded pagination, and uniform error responses.',
      )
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

  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
