import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { PrismaService } from '../Database/prisma.service.js';
import { IdempotencyService } from './idempotency.service.js';

describe('IdempotencyService - PostgreSQL integration', () => {
  let prisma: PrismaService;
  let service: IdempotencyService;

  const testActors: string[] = [];

  // idempotency_keys.actor_id is a UUID foreign key to users, so every test
  // needs a real user row.
  async function createActor(): Promise<string> {
    const id = randomUUID();
    await prisma.user.create({
      data: {
        id,
        fullName: 'Idempotency Test Actor',
        phone: `t${id.replaceAll("-", "").slice(0, 20)}`,
        passwordHash: 'not-a-real-hash',
      },
    });
    testActors.push(id);
    return id;
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    service = new IdempotencyService(prisma);
    await prisma.$connect();
  });

  afterEach(async () => {
    if (testActors.length > 0) {
      await prisma.idempotencyKey.deleteMany({
        where: {
          actorId: {
            in: [...testActors],
          },
        },
      });

      await prisma.user.deleteMany({ where: { id: { in: [...testActors] } } });

      testActors.length = 0;
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('creates only one business effect for concurrent identical requests', async () => {
    const actorId = await createActor();

    const options = {
      actorId,
      operation: 'create-test-command',
      key: 'concurrent-key-123',
      payload: {
        productId: 'product-1',
        quantity: 2,
      },
    };

    const businessOperation = async (
      tx: Parameters<Parameters<typeof service.execute>[1]>[0],
    ) => {
      // Simulated business write using the same transaction.
      await tx.idempotencyKey.create({
        data: {
          actorId,
          operation: 'test-business-effect',
          key: 'effect-123',
          requestHash: 'test-effect-hash',
        },
      });

      return {
        status: 201,
        body: {
          message: 'Business effect created',
        },
      };
    };

    const [firstResult, secondResult] = await Promise.all([
      service.execute(options, businessOperation),
      service.execute(options, businessOperation),
    ]);

    expect(firstResult).toEqual(secondResult);

    const businessEffects = await prisma.idempotencyKey.count({
      where: {
        actorId,
        operation: 'test-business-effect',
      },
    });

    const idempotencyKeys = await prisma.idempotencyKey.count({
      where: {
        actorId,
        operation: 'create-test-command',
        key: 'concurrent-key-123',
      },
    });

    expect(businessEffects).toBe(1);
    expect(idempotencyKeys).toBe(1);
  });

  it('rolls back the idempotency record when the business operation fails', async () => {
    const actorId = await createActor();

    const options = {
      actorId,
      operation: 'create-test-command',
      key: 'rollback-key-123',
      payload: {
        productId: 'product-2',
      },
    };

    const businessOperation = async (
      tx: Parameters<Parameters<typeof service.execute>[1]>[0],
    ) => {
      await tx.idempotencyKey.create({
        data: {
          actorId,
          operation: 'test-business-effect',
          key: 'effect-rollback-123',
          requestHash: 'test-effect-hash',
        },
      });

      throw new Error('Simulated business failure');
    };

    await expect(service.execute(options, businessOperation)).rejects.toThrow(
      'Simulated business failure',
    );

    const businessEffects = await prisma.idempotencyKey.count({
      where: {
        actorId,
        operation: 'test-business-effect',
      },
    });

    const idempotencyKeys = await prisma.idempotencyKey.count({
      where: {
        actorId,
        operation: 'create-test-command',
        key: 'rollback-key-123',
      },
    });

    expect(businessEffects).toBe(0);
    expect(idempotencyKeys).toBe(0);
  });

  it('rejects a reused key with a different payload', async () => {
    const actorId = await createActor();

    const options = {
      actorId,
      operation: 'create-test-command',
      key: 'conflict-key-123',
      payload: {
        productId: 'product-3',
        quantity: 1,
      },
    };

    const businessOperation = async (
      tx: Parameters<Parameters<typeof service.execute>[1]>[0],
    ) => {
      await tx.idempotencyKey.create({
        data: {
          actorId,
          operation: 'test-business-effect',
          key: 'effect-conflict-123',
          requestHash: 'test-effect-hash',
        },
      });

      return {
        status: 201,
        body: {
          message: 'Business effect created',
        },
      };
    };

    await service.execute(options, businessOperation);

    await expect(
      service.execute(
        {
          ...options,
          payload: {
            productId: 'product-3',
            quantity: 2,
          },
        },
        businessOperation,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const businessEffects = await prisma.idempotencyKey.count({
      where: {
        actorId,
        operation: 'test-business-effect',
      },
    });

    expect(businessEffects).toBe(1);
  });
});
