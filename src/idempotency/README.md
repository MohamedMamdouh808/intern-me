# Idempotency

Runs a write command at most once per actor/operation/`Idempotency-Key` and replays the stored response on retries.

## Usage

```ts
@Post('orders')
createOrder(
  @IdempotencyKey() key: string,
  @Body() body: CreateOrderDto,
  @Req() req: { user: { id: string } },
) {
  return this.idempotency.execute(
    { actorId: req.user.id, operation: 'create-order', key, payload: body },
    async (tx) => ({ status: 201, body: await this.orders.create(tx, body) }),
  );
}
```

`IdempotencyService` and `@IdempotencyKey()` are exported from
`src/idempotency/index.ts`. The decorator reads the `Idempotency-Key` header
case-insensitively, trims it, and returns 400 when it is missing. Pass the
authenticated user's id as `actorId`; never take it from the request body.

## Rules

- **Always use `tx`.** Every write in `businessOperation` must use the
  provided transaction client. Any service you call must accept `tx` and use
  it instead of its own `PrismaService`, or its write commits outside the key
  record.
- If the caller already has a transaction, pass it as `tx`. The service then
  uses it for all reads and writes and never calls `$transaction`.
- `timeoutMs` overrides the 10s default; `maxWait` is 5s.

## Errors

- `400` — missing or blank actor, operation, or key; key over 255 characters
  or outside `[A-Za-z0-9._:-]`; operation over 100 characters.
- `409` — the key was used with a different payload, or a caller-provided
  transaction hit the unique constraint.
- `500` — a stored record has no response status; should not happen after a
  committed transaction.

An empty body replays as `{ status, body: undefined }`.

## Prisma setup note for BE-02

This module carries the minimal Prisma 7 setup (`PrismaService`,
`@prisma/adapter-pg`, `prisma.config.ts`, one migration). BE-02 owns the final
database configuration: pooling, environment validation, and deployment. Do
not add Docker Compose or pool tuning here.
`PrismaService.forConnectionString()` exists only for integration tests
against `DATABASE_URL_TEST`; application code uses the injected instance.

## Why not `@nestjs/idempotency`?

The key row must commit in the same transaction as the business write. A
separate store or interceptor cannot guarantee that atomicity, so this module
inserts the key and response inside the caller's transaction.
