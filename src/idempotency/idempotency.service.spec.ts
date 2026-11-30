
import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

    txMock.idempotencyRecord.create.mockResolvedValue({
      id: 'record-1',
    });

    txMock.idempotencyRecord.update.mockResolvedValue({});
  });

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
});
