import { Policy } from '@nestjs/authorization';
import type { AuthUser } from '../../auth/auth.service.js';
import { AccessContextService } from '../access-context.service.js';
import { hasRoleAtBranch, hasRole } from '../access-context.js';
import { PERMISSIONS } from '../permissions.js';

/** The fields of an order a decision needs. Load them from the database, never from the request. */
export interface OrderRef {
  customerId: string;
  branchId: string;
  /** deliveries.driver_id of the order's delivery, if any. */
  driverId?: string | null;
}

@Policy()
export class OrderPolicy {
  constructor(private readonly access: AccessContextService) {}

  /** Route-level check: the caller may review orders somewhere. */
  async reviewAny(user: AuthUser | null): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    return PERMISSIONS.orderReview.some((role) => hasRole(ctx, role));
  }

  /** Owner, staff of the order's branch, or the driver assigned to it. */
  async view(user: AuthUser | null, order: OrderRef): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    if (!ctx.userActive) return false;
    if (order.customerId === user.id) return true;
    if (hasRoleAtBranch(ctx, order.branchId, PERMISSIONS.orderViewStaff)) {
      return true;
    }
    return (
      order.driverId === user.id &&
      hasRoleAtBranch(ctx, order.branchId, ['delivery_driver'])
    );
  }

  /** Approve or reject. */
  async review(user: AuthUser | null, order: OrderRef): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    return hasRoleAtBranch(ctx, order.branchId, PERMISSIONS.orderReview);
  }

  /** The customer who owns the order, or branch management. */
  async cancel(user: AuthUser | null, order: OrderRef): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    if (!ctx.userActive) return false;
    if (order.customerId === user.id) return true;
    return hasRoleAtBranch(ctx, order.branchId, PERMISSIONS.orderCancelStaff);
  }
}
