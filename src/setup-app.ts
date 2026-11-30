import {
  type INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import {
  ApiErrorResponseDto,
  ValidationErrorDetailDto,
} from './common/dto/api-error-response.dto.js';
import { PaginationMetaDto } from './common/dto/paginated-response.dto.js';
import { PaginationQueryDto } from './common/dto/pagination-query.dto.js';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { validationExceptionFactory } from './common/pipes/validation-exception.factory.js';

export interface ConfigureAppOptions {
  nodeEnv?: string;
}

export function configureApp(
  app: INestApplication,
  options: ConfigureAppOptions = {},
): void {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';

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
      .setDescription(
        'Standardized REST API contracts: URI-versioned routes (/api/v1), global DTO validation, unknown-field rejection, bounded pagination, and uniform error responses.',
      )
      .setVersion('1.0')
      .addBearerAuth()
      .build();

    const documentFactory = () => {
      const document = SwaggerModule.createDocument(app, swaggerConfig, {
        extraModels: [
          ApiErrorResponseDto,
          ValidationErrorDetailDto,
          PaginationQueryDto,
          PaginationMetaDto,
        ],
      });
      document.paths['/api/docs-json'] = {
        get: {
          tags: ['System'],
          summary: 'OpenAPI 3.0 JSON document (development only)',
          responses: {
            '200': { description: 'OpenAPI specification JSON' },
          },
        },
      };
      return document;
    };

    SwaggerModule.setup('api/docs', app, documentFactory, {
      jsonDocumentUrl: 'api/docs-json',
    });
  }
}
