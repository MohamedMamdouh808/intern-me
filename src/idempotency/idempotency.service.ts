import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export type IdempotencyResult = {
  status: number;
  body?: Prisma.InputJsonValue | null;
};

export type ExecuteOptions = {
  actorId: string;
  operation: string;
  key: string;
  payload: unknown;
  tx?: Prisma.TransactionClient;
  timeoutMs?: number;
};

function stableStringify(value: unknown): string {
  if (value === null) {
    return 'null';
  }

  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }

  if (typeof value === 'bigint') {
    return JSON.stringify(`${value.toString()}n`);
  }

  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }

  if (typeof value === 'object') {
    const object = value as {
      toJSON?: () => unknown;
      [key: string]: unknown;
    };

    if (typeof object.toJSON === 'function') {
      return stableStringify(object.toJSON());
    }

    const keys = Object.keys(object)
      .filter((key) => object[key] !== undefined)
      .sort();

    return `{${keys
      .map(
        (key) =>
          `${JSON.stringify(key)}:${stableStringify(object[key])}`,
      )
      .join(',')}}`;
  }

  return JSON.stringify(value) ?? 'undefined';
}

function hashPayload(payload: unknown): string {
  return createHash('sha256')
    .update(stableStringify(payload))
    .digest('hex');
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Runs a write command at most once for a given actor/operation/key.
   *
   * ALL writes performed inside `businessOperation` must use the provided
   * `tx`. Any service called from it must accept and use `tx` instead of
   * `this.prisma`, otherwise its write will not share the idempotency
   * transaction.
   *
   * A request blocked behind a concurrent same-key request waits on the
   * unique index lock (bounded by `maxWait` and the transaction `timeout`).
   */
  async execute(
    options: ExecuteOptions,
    businessOperation: (
      tx: Prisma.TransactionClient,
    ) => Promise<IdempotencyResult>,
  ): Promise<IdempotencyResult> {
    const { payload, tx } = options;
    const actorId = options.actorId.trim();
    const operation = options.operation.trim();
    const key = options.key.trim();

    if (!actorId || !operation || !key) {
      throw new BadRequestException(
        'Actor, operation, and idempotency key are required',
      );
    }

    if (operation.length > 100) {
      throw new BadRequestException(
        'Operation must be 100 characters or fewer',
      );
    }

    if (key.length > 255) {
      throw new BadRequestException(
        'Idempotency key must be 255 characters or fewer',
      );
    }

    if (!/^[A-Za-z0-9._:-]+$/.test(key)) {
      throw new BadRequestException(
        'Idempotency key contains invalid characters',
      );
    }

    const requestHash = hashPayload(payload);

    const uniqueWhere = {
      actorId_operation_key: {
        actorId,
        operation,
        key,
      },
    };

    const recordData = {
      actorId,
      operation,
      key,
    };

    if (tx) {
      // The caller owns the transaction; every statement must use it.
      const existing = await tx.idempotencyRecord.findUnique({
        where: uniqueWhere,
      });

      if (existing) {
        return this.replayOrReject(existing, requestHash);
      }

      return this.run(tx, recordData, requestHash, businessOperation);
    }

    // First, check whether this request was already completed.
    const existing = await this.prisma.idempotencyRecord.findUnique({
      where: uniqueWhere,
    });

    if (existing) {
      return this.replayOrReject(existing, requestHash);
    }

    // This flag is set only when creating the idempotency record
    // itself fails with a unique constraint error.
    let idempotencyCreateConflict = false;

    try {
      return await this.prisma.$transaction(
        (transaction) =>
          this.run(
            transaction,
            recordData,
            requestHash,
            businessOperation,
            () => {
              idempotencyCreateConflict = true;
            },
          ),
        {
          maxWait: 5000,
          timeout: options.timeoutMs ?? 10000,
        },
      );
    } catch (error) {
      // Do not mistake a business-operation uniqueness error
      // for an idempotency conflict.
      if (!idempotencyCreateConflict) {
        throw error;
      }

      // Another request using the same actor, operation, and key
      // may have completed first.
      const completed =
        await this.prisma.idempotencyRecord.findUnique({
          where: uniqueWhere,
        });

      if (!completed) {
        throw error;
      }

      return this.replayOrReject(completed, requestHash);
    }
  }

  private async run(
    tx: Prisma.TransactionClient,
    recordData: {
      actorId: string;
      operation: string;
      key: string;
    },
    requestHash: string,
    businessOperation: (
      tx: Prisma.TransactionClient,
    ) => Promise<IdempotencyResult>,
    onUniqueConflict?: () => void,
  ): Promise<IdempotencyResult> {
    let record;

    try {
      record = await tx.idempotencyRecord.create({
        data: {
          ...recordData,
          requestHash,
        },
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }

      if (onUniqueConflict) {
        onUniqueConflict();
        throw error;
      }

      // A caller-provided transaction is aborted by PostgreSQL after an
      // error, so it cannot be re-queried for a completed record.
      throw new ConflictException('Idempotency key is already in use');
    }

    const result = await businessOperation(tx);

    // Store the response in the same transaction as the business write.
    await tx.idempotencyRecord.update({
      where: { id: record.id },
      data: {
        responseStatus: result.status,
        responseBody:
          result.body === undefined || result.body === null
            ? Prisma.JsonNull
            : result.body,
      },
    });

    return result;
  }

  private replayOrReject(
    record: {
      requestHash: string;
      responseStatus: number | null;
      responseBody: Prisma.JsonValue | null;
    },
    requestHash: string,
  ): IdempotencyResult {
    // The same key cannot be reused with a different request.
    if (record.requestHash !== requestHash) {
      throw new ConflictException(
        'Idempotency key was already used with a different request',
      );
    }

    // A completed record only requires a stored status; an empty body is
    // valid (for example a 204 response).
    if (record.responseStatus === null) {
      throw new InternalServerErrorException(
        'Stored idempotency result is incomplete',
      );
    }

    return {
      status: record.responseStatus,
      body:
        record.responseBody === null
          ? undefined
          : (record.responseBody as Prisma.InputJsonValue),
    };
  }
}
