import { Policy } from '@nestjs/authorization';
import type { AuthUser } from '../../auth/auth.service.js';
import { AccessContextService } from '../access-context.service.js';
import { hasRole, hasRoleAtBranch } from '../access-context.js';
import { PERMISSIONS } from '../permissions.js';

export interface DeliveryRef {
  branchId: string;
  /** customer_orders.customer_id of the delivery's order. */
  customerId: string;
  driverId: string | null;
}

@Policy()
export class DeliveryPolicy {
  constructor(private readonly access: AccessContextService) {}

  /** Route-level check: the caller works as a driver somewhere. */
  async driverAny(user: AuthUser | null): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    return hasRole(ctx, 'delivery_driver');
  }

  /** The order's customer, the assigned driver, or branch staff. */
  async view(user: AuthUser | null, delivery: DeliveryRef): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    if (!ctx.userActive) return false;
    if (delivery.customerId === user.id) return true;
    if (
      hasRoleAtBranch(ctx, delivery.branchId, PERMISSIONS.deliveryViewStaff)
    ) {
      return true;
    }
    return (
      delivery.driverId === user.id &&
      hasRoleAtBranch(ctx, delivery.branchId, ['delivery_driver'])
    );
  }

  /** Start, complete or fail a delivery: only the assigned driver, with an active driver role there. */
  async operate(
    user: AuthUser | null,
    delivery: DeliveryRef,
  ): Promise<boolean> {
    if (!user) return false;
    if (delivery.driverId !== user.id) return false;
    const ctx = await this.access.forUser(user);
    return hasRoleAtBranch(ctx, delivery.branchId, ['delivery_driver']);
  }

  async assign(user: AuthUser | null, delivery: DeliveryRef): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    return hasRoleAtBranch(ctx, delivery.branchId, PERMISSIONS.deliveryAssign);
  }
}
