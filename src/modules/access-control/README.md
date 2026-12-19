# Access control (BE-09)

Every request is checked in four layers. All of them derive scope on the
server; nothing the client sends (body, query, path ids, headers) widens it.

1. **Authenticated user** - `@nestjs/authentication` (global guard) rejects
   missing/invalid tokens and inactive users.
2. **Deny by default** - the global authorization guard refuses any handler
   that has no `@Can(...)`, `@Can.Anyone()` or `@Public()`. A forgotten
   decorator is a 401/403, never an open endpoint.
3. **Role at a branch** - `AccessContextService` loads `staff` (must be
   `active`, not terminated) and `staff_roles` on each request. A role counts
   only at its own branch (and only while that branch is active); a `null`
   branch counts for `admin` only. The rules live in `permissions.ts`.
4. **Record scope and ownership** - services load records through
   `ResourceAccessService` or add `orderScope(ctx)` / `prescriptionScope(ctx)` /
   `deliveryScope(ctx)` to their own queries. A record outside the caller's
   scope is a **404**, identical to a record that does not exist, so changing an
   id reveals nothing. A record the caller can see but may not act on is a
   **403**.

## Protecting a new endpoint

```ts
@Post(':id/approve')
@Can(PrescriptionPolicy, 'reviewAny')          // coarse role check -> 403
approve(@Param('id') id: string, @Req() req) {
  return this.service.approve(req.user, id);
}

// in the service, instead of prisma.prescription.findUnique({ where: { id } }):
const rx = await this.resources.getPrescriptionForReview(user, id);
```

For lists, combine scopes with `AND`, never by spreading client filters:

```ts
where: { AND: [orderScope(ctx), { status }] }
```

Use `requireBranchInScope(ctx, roles, query.branchId)` when a client may filter
by `branchId`; an unauthorized branch is a 403.

## Changing who may do what

Edit `permissions.ts` only. The unit and integration tests in this folder
describe the current matrix (for example: cashiers cannot approve prescriptions
or read online orders; only the assigned driver can operate a delivery).
