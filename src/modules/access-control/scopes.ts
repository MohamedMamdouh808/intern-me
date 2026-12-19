import type { Prisma } from '../../generated/prisma/client.js';
import { ForbiddenException } from '@nestjs/common';
import {
  branchScopeFor,
  type AccessContext,
  type RoleName,
} from './access-context.js';
import { PERMISSIONS } from './permissions.js';

/**
 * Prisma `where` fragments that confine a query to what the caller may see.
 * Combine with the caller's filters using AND, never by spreading, so a client
 * filter can narrow the result but never widen it:
 *
 *   where: { AND: [orderScope(ctx), { status }] }
 *
 * Every scope contains the caller's own records (customer-owned rows), so the
 * OR list is never empty. A chain admin gets `{}` (no restriction).
 */
export function orderScope(ctx: AccessContext): Prisma.CustomerOrderWhereInput {
  if (!ctx.userActive) return { id: { in: [] } };
  const staff = branchScopeFor(ctx, PERMISSIONS.orderViewStaff);
  if (staff.kind === 'all') return {};

  const clauses: Prisma.CustomerOrderWhereInput[] = [
    { customerId: ctx.userId },
  ];
  if (staff.branchIds.length > 0) {
    clauses.push({ branchId: { in: [...staff.branchIds] } });
  }
  const driver = branchScopeFor(ctx, ['delivery_driver']);
  if (driver.kind === 'branches' && driver.branchIds.length > 0) {
    clauses.push({
      branchId: { in: [...driver.branchIds] },
      delivery: { is: { driverId: ctx.userId } },
    });
  }
  return { OR: clauses };
}

export function prescriptionScope(
  ctx: AccessContext,
): Prisma.PrescriptionWhereInput {
  if (!ctx.userActive) return { id: { in: [] } };
  const staff = branchScopeFor(ctx, PERMISSIONS.prescriptionViewStaff);
  if (staff.kind === 'all') return {};

  const clauses: Prisma.PrescriptionWhereInput[] = [
    { customerId: ctx.userId },
  ];
  if (staff.branchIds.length > 0) {
    clauses.push({ branchId: { in: [...staff.branchIds] } });
  }
  // A staff member who uploaded a walk-in/counter prescription (customerId null)
  // retains access only while they still hold an upload role at that branch.
  const uploader = branchScopeFor(ctx, PERMISSIONS.prescriptionUploadStaff);
  if (uploader.kind === 'branches' && uploader.branchIds.length > 0) {
    clauses.push({
      uploadedBy: ctx.userId,
      customerId: null,
      branchId: { in: [...uploader.branchIds] },
    });
  }
  return { OR: clauses };
}

export function deliveryScope(ctx: AccessContext): Prisma.DeliveryWhereInput {
  if (!ctx.userActive) return { id: { in: [] } };
  const staff = branchScopeFor(ctx, PERMISSIONS.deliveryViewStaff);
  if (staff.kind === 'all') return {};

  const clauses: Prisma.DeliveryWhereInput[] = [
    { order: { is: { customerId: ctx.userId } } },
  ];
  if (staff.branchIds.length > 0) {
    clauses.push({ order: { is: { branchId: { in: [...staff.branchIds] } } } });
  }
  const driver = branchScopeFor(ctx, ['delivery_driver']);
  if (driver.kind === 'branches' && driver.branchIds.length > 0) {
    clauses.push({
      driverId: ctx.userId,
      order: { is: { branchId: { in: [...driver.branchIds] } } },
    });
  }
  return { OR: clauses };
}

/**
 * Validates a branch id a client asked to filter by. Returns the branch to
 * filter on, or undefined when no filter was requested. Asking for a branch
 * outside the caller's scope is a 403, so changing the id never widens access.
 */
export function requireBranchInScope(
  ctx: AccessContext,
  roles: readonly RoleName[],
  requestedBranchId: string | undefined,
): string | undefined {
  if (requestedBranchId === undefined) return undefined;
  const scope = branchScopeFor(ctx, roles);
  if (scope.kind === 'all' || scope.branchIds.includes(requestedBranchId)) {
    return requestedBranchId;
  }
  throw new ForbiddenException('You do not have access to this branch');
}
