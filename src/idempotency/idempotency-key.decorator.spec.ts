import { Controller, Get, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { IdempotencyKey } from './idempotency-key.decorator.js';

@Controller('test-idempotency')
class TestIdempotencyController {
  @Get()
  read(@IdempotencyKey() key: string): { key: string } {
    return { key };
  }
}

describe('IdempotencyKey decorator', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TestIdempotencyController],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 400 when the header is missing', async () => {
    const response = await request(app.getHttpServer())
      .get('/test-idempotency')
      .expect(400);

    expect(response.body.message).toBe(
      'Idempotency-Key header is required',
    );
  });

  it('passes the trimmed header value', async () => {
    const response = await request(app.getHttpServer())
      .get('/test-idempotency')
      .set('Idempotency-Key', '  request-123  ')
      .expect(200);

    expect(response.body).toEqual({ key: 'request-123' });
  });
});
