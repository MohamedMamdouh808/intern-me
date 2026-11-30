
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

type ExecuteOptions = {
  actorId: string;
  operation: string;
  key: string;
  payload: unknown;
};

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }

  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const keys = Object.keys(object).sort();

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

  async execute(
    options: ExecuteOptions,
    businessOperation: (
      tx: Prisma.TransactionClient,
    ) => Promise<IdempotencyResult>,
  ): Promise<IdempotencyResult> {
    const { actorId, operation, payload } = options;
    const key = options.key.trim();

    if (!actorId || !operation || !key) {
      throw new BadRequestException(
        'Actor, operation, and idempotency key are required',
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
      return await this.prisma.$transaction(async (tx) => {
        let record;

        try {
          record = await tx.idempotencyRecord.create({
            data: {
              actorId,
              operation,
              key,
              requestHash,
            },
          });
        } catch (error) {
          if (isUniqueConstraintError(error)) {
            idempotencyCreateConflict = true;
          }

          throw error;
        }

        // All database writes inside this operation must use tx.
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
      });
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
