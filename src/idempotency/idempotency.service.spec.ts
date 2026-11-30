
import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { IdempotencyService } from './idempotency.service.js';

describe('IdempotencyService', () => {
  let service: IdempotencyService;

  const prismaMock = {
    idempotencyRecord: {
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  const txMock = {
    idempotencyRecord: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();

    service = new IdempotencyService(
      prismaMock as unknown as PrismaService,
    );

    prismaMock.$transaction.mockImplementation(
      async (callback) => callback(txMock),
    );

    txMock.idempotencyRecord.findUnique.mockResolvedValue(null);

    txMock.idempotencyRecord.create.mockResolvedValue({
      id: 'record-1',
    });

    txMock.idempotencyRecord.update.mockResolvedValue({});
  });

  let hashKeyCounter = 0;

  async function hashOf(payload: unknown): Promise<string> {
    prismaMock.idempotencyRecord.findUnique.mockResolvedValue(null);
    txMock.idempotencyRecord.create.mockClear();

    await service.execute(
      {
        actorId: 'user-1',
        operation: 'hash-test',
        key: `hash-${hashKeyCounter++}`,
        payload,
      },
      vi.fn().mockResolvedValue({ status: 204 }),
    );

    const createCall = txMock.idempotencyRecord.create.mock.calls[0];

    return createCall[0].data.requestHash as string;
  }

  it('executes a new request and stores its result', async () => {
    prismaMock.idempotencyRecord.findUnique.mockResolvedValue(null);

    const businessOperation = vi.fn().mockResolvedValue({
      status: 201,
      body: { message: 'Order created' },
    });

    const result = await service.execute(
      {
        actorId: 'user-1',
        operation: 'create-order',
        key: 'request-123',
        payload: { productId: 'product-1' },
      },
      businessOperation,
    );

    expect(result).toEqual({
      status: 201,
      body: { message: 'Order created' },
    });

    expect(businessOperation).toHaveBeenCalledTimes(1);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(txMock.idempotencyRecord.create).toHaveBeenCalledTimes(1);
    expect(txMock.idempotencyRecord.update).toHaveBeenCalledTimes(1);
  });

  it('returns the stored result when the same request is repeated', async () => {
    const storedRecord = {
      id: 'record-1',
      requestHash: '',
      responseStatus: 201,
      responseBody: { message: 'Order created' },
    };

    prismaMock.idempotencyRecord.findUnique
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(async () => storedRecord);

    txMock.idempotencyRecord.create.mockImplementationOnce(
      async ({ data }) => {
        storedRecord.requestHash = data.requestHash;
        return { id: 'record-1' };
      },
    );

    const businessOperation = vi.fn().mockResolvedValue({
      status: 201,
      body: { message: 'Order created' },
    });

    const options = {
      actorId: 'user-1',
      operation: 'create-order',
      key: 'request-123',
      payload: { productId: 'product-1' },
    };

    const firstResult = await service.execute(
      options,
      businessOperation,
    );

    const secondResult = await service.execute(
      options,
      businessOperation,
    );

    expect(firstResult).toEqual(secondResult);

    expect(secondResult).toEqual({
      status: 201,
      body: { message: 'Order created' },
    });

    expect(businessOperation).toHaveBeenCalledTimes(1);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects reuse of a key with a different payload', async () => {
    prismaMock.idempotencyRecord.findUnique.mockResolvedValue({
      requestHash: 'different-request-hash',
      responseStatus: 201,
      responseBody: { message: 'Order created' },
    });

    await expect(
      service.execute(
        {
          actorId: 'user-1',
          operation: 'create-order',
          key: 'request-123',
          payload: { productId: 'another-product' },
        },
        vi.fn(),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('executes only one business operation for concurrent identical requests', async () => {
    const storedRecord = {
      id: 'record-1',
      requestHash: '',
      responseStatus: 201,
      responseBody: { message: 'Order created' },
    };

    let resolveFirstTransaction!: () => void;

    const firstTransactionCompleted = new Promise<void>((resolve) => {
      resolveFirstTransaction = resolve;
    });

    let createCallCount = 0;
    let transactionCount = 0;

    // Both requests initially find no existing record.
    // The third lookup simulates finding the first request's result.
    prismaMock.idempotencyRecord.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(async () => storedRecord);

    // Simulate the first transaction succeeding and the second
    // transaction receiving a unique-constraint conflict.
    txMock.idempotencyRecord.create.mockImplementation(
      async ({ data }) => {
        createCallCount++;

        if (createCallCount === 1) {
          storedRecord.requestHash = data.requestHash;
          return { id: 'record-1' };
        }

        await firstTransactionCompleted;

        throw { code: 'P2002' };
      },
    );

    // Resolve the waiting second request only after the first
    // transaction has completed.
    prismaMock.$transaction.mockImplementation(
      async (callback) => {
        const result = await callback(txMock);

        transactionCount++;

        if (transactionCount === 1) {
          resolveFirstTransaction();
        }

        return result;
      },
    );

    const businessOperation = vi.fn().mockResolvedValue({
      status: 201,
      body: { message: 'Order created' },
    });

    const options = {
      actorId: 'user-1',
      operation: 'create-order',
      key: 'concurrent-request-123',
      payload: { productId: 'product-1' },
    };

    const [firstResult, secondResult] = await Promise.all([
      service.execute(options, businessOperation),
      service.execute(options, businessOperation),
    ]);

    expect(firstResult).toEqual(secondResult);

    expect(firstResult).toEqual({
      status: 201,
      body: { message: 'Order created' },
    });

    expect(businessOperation).toHaveBeenCalledTimes(1);
    expect(createCallCount).toBe(2);
  });

  it('propagates a unique constraint error from the business operation', async () => {
    prismaMock.idempotencyRecord.findUnique.mockResolvedValue(null);

    const uniqueError = {
      code: 'P2002',
      message: 'Business unique constraint failed',
    };

    const businessOperation = vi.fn().mockRejectedValue(uniqueError);

    await expect(
      service.execute(
        {
          actorId: 'user-1',
          operation: 'create-order',
          key: 'business-error-key',
          payload: { productId: 'product-1' },
        },
        businessOperation,
      ),
    ).rejects.toEqual(uniqueError);

    // Only the initial lookup should happen.
    // The service must not perform a replay lookup for this error.
    expect(prismaMock.idempotencyRecord.findUnique).toHaveBeenCalledTimes(1);

    expect(businessOperation).toHaveBeenCalledTimes(1);
  });

  it('replays a 204 response without a body as undefined', async () => {
    const storedRecord = {
      id: 'record-1',
      requestHash: '',
      responseStatus: 204,
      responseBody: null as Prisma.JsonValue | null,
    };

    prismaMock.idempotencyRecord.findUnique
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(async () => storedRecord);

    txMock.idempotencyRecord.create.mockImplementationOnce(
      async ({ data }) => {
        storedRecord.requestHash = data.requestHash;
        return { id: 'record-1' };
      },
    );

    const businessOperation = vi.fn().mockResolvedValue({
      status: 204,
    });

    const options = {
      actorId: 'user-1',
      operation: 'delete-order',
      key: 'request-204',
      payload: { orderId: 'order-1' },
    };

    const firstResult = await service.execute(options, businessOperation);

    expect(firstResult).toEqual({ status: 204, body: undefined });

    const secondResult = await service.execute(options, businessOperation);

    expect(secondResult).toEqual({ status: 204, body: undefined });
    expect(businessOperation).toHaveBeenCalledTimes(1);
    expect(txMock.idempotencyRecord.update).toHaveBeenCalledWith({
      where: { id: 'record-1' },
      data: {
        responseStatus: 204,
        responseBody: Prisma.JsonNull,
      },
    });
  });

  it('rejects a stored record whose response status is null', async () => {
    const requestHash = createHash('sha256')
      .update(JSON.stringify({ productId: 'product-1' }))
      .digest('hex');

    prismaMock.idempotencyRecord.findUnique.mockResolvedValue({
      requestHash,
      responseStatus: null,
      responseBody: { message: 'Incomplete' },
    });

    await expect(
      service.execute(
        {
          actorId: 'user-1',
          operation: 'create-order',
          key: 'incomplete-key',
          payload: { productId: 'product-1' },
        },
        vi.fn(),
      ),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('uses a caller-provided transaction without opening a new one', async () => {
    const businessOperation = vi.fn().mockResolvedValue({
      status: 201,
      body: { message: 'Order created' },
    });

    const result = await service.execute(
      {
        actorId: 'user-1',
        operation: 'create-order',
        key: 'request-tx',
        payload: { productId: 'product-1' },
        tx: txMock as unknown as Prisma.TransactionClient,
      },
      businessOperation,
    );

    expect(result).toEqual({
      status: 201,
      body: { message: 'Order created' },
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(businessOperation).toHaveBeenCalledWith(txMock);
    expect(txMock.idempotencyRecord.create).toHaveBeenCalledTimes(1);
    expect(txMock.idempotencyRecord.update).toHaveBeenCalledTimes(1);
  });

  it('throws a conflict when the key is already in use inside a caller-provided transaction', async () => {
    txMock.idempotencyRecord.create.mockRejectedValueOnce({
      code: 'P2002',
    });

    await expect(
      service.execute(
        {
          actorId: 'user-1',
          operation: 'create-order',
          key: 'request-tx-conflict',
          payload: { productId: 'product-1' },
          tx: txMock as unknown as Prisma.TransactionClient,
        },
        vi.fn(),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.idempotencyRecord.findUnique).toHaveBeenCalledTimes(1);
  });

  it('passes explicit transaction timeout options', async () => {
    prismaMock.idempotencyRecord.findUnique.mockResolvedValue(null);

    const businessOperation = vi.fn().mockResolvedValue({
      status: 201,
      body: { message: 'Order created' },
    });

    await service.execute(
      {
        actorId: 'user-1',
        operation: 'create-order',
        key: 'request-timeout',
        payload: { productId: 'product-1' },
        timeoutMs: 2500,
      },
      businessOperation,
    );

    expect(prismaMock.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      { maxWait: 5000, timeout: 2500 },
    );
  });

  it('hashes Date values by their ISO string', async () => {
    const date = new Date('2026-01-02T03:04:05.000Z');

    expect(await hashOf({ at: date })).toBe(
      await hashOf({ at: date.toISOString() }),
    );
  });

  it('produces different hashes for different Dates', async () => {
    const first = await hashOf({
      at: new Date('2026-01-01T00:00:00.000Z'),
    });
    const second = await hashOf({
      at: new Date('2026-01-02T00:00:00.000Z'),
    });

    expect(first).not.toBe(second);
  });

  it('hashes bigint values without throwing', async () => {
    expect(await hashOf({ amount: 123n })).toBe(
      await hashOf({ amount: '123n' }),
    );
  });

  it('skips undefined object properties', async () => {
    expect(await hashOf({ a: undefined })).toBe(await hashOf({}));
  });

  it('uses toJSON for objects that define it', async () => {
    const value = { toJSON: () => 'serialized' };

    expect(await hashOf({ value })).toBe(
      await hashOf({ value: 'serialized' }),
    );
  });

  it('does not depend on object key order', async () => {
    expect(await hashOf({ a: 1, b: 2 })).toBe(
      await hashOf({ b: 2, a: 1 }),
    );
  });

  it('trims actorId, operation, and key', async () => {
    prismaMock.idempotencyRecord.findUnique.mockResolvedValue(null);

    await service.execute(
      {
        actorId: '  user-1  ',
        operation: '  create-order  ',
        key: '  request-123  ',
        payload: { productId: 'product-1' },
      },
      vi.fn().mockResolvedValue({ status: 201, body: { ok: true } }),
    );

    expect(prismaMock.idempotencyRecord.findUnique).toHaveBeenCalledWith({
      where: {
        actorId_operation_key: {
          actorId: 'user-1',
          operation: 'create-order',
          key: 'request-123',
        },
      },
    });
    expect(txMock.idempotencyRecord.create).toHaveBeenCalledWith({
      data: {
        actorId: 'user-1',
        operation: 'create-order',
        key: 'request-123',
        requestHash: expect.any(String),
      },
    });
  });

  it.each([
    ['actorId', { actorId: '   ' }],
    ['operation', { operation: '   ' }],
    ['key', { key: '   ' }],
  ])('rejects an empty %s', async (_field, override) => {
    await expect(
      service.execute(
        {
          actorId: 'user-1',
          operation: 'create-order',
          key: 'request-123',
          payload: {},
          ...override,
        },
        vi.fn(),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a key longer than 255 characters', async () => {
    await expect(
      service.execute(
        {
          actorId: 'user-1',
          operation: 'create-order',
          key: 'a'.repeat(256),
          payload: {},
        },
        vi.fn(),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a key with characters outside the allowed set', async () => {
    await expect(
      service.execute(
        {
          actorId: 'user-1',
          operation: 'create-order',
          key: 'request 123',
          payload: {},
        },
        vi.fn(),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an operation longer than 100 characters', async () => {
    await expect(
      service.execute(
        {
          actorId: 'user-1',
          operation: 'a'.repeat(101),
          key: 'request-123',
          payload: {},
        },
        vi.fn(),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
