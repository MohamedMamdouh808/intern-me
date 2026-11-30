import {
  BadRequestException,
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';

/**
 * Reads the `Idempotency-Key` request header and returns its trimmed value.
 *
 * The key identifies one client command, scoped by the authenticated actor.
 * Always pass the authenticated principal (for example `req.user.id`) as the
 * service's `actorId`; never read the actor from the request body, because a
 * client could then target another user's idempotency records.
 */
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const request = context.switchToHttp().getRequest<Request>();
    const key = request.get('Idempotency-Key')?.trim();

    if (!key) {
      throw new BadRequestException('Idempotency-Key header is required');
    }

    return key;
  },
);
