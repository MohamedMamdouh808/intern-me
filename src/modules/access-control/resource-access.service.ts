import { Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import type { OrderStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../Database/prisma.service.js';
import type { AuthUser } from '../auth/auth.service.js';
import { AccessContextService } from './access-context.service.js';
import { PERMISSIONS } from './permissions.js';
import { DeliveryPolicy } from './policies/delivery.policy.js';
import { OrderPolicy } from './policies/order.policy.js';
import { PrescriptionPolicy } from './policies/prescription.policy.js';
import {
  deliveryScope,
  orderScope,
  prescriptionScope,
  requireBranchInScope,
} from './scopes.js';

/**
 * The entry point for "load this record for this caller".
 *
 * Domain services call these instead of `prisma.x.findUnique({ where: { id } })`.
 * A record outside the caller's scope is reported as 404, exactly like a record
 * that does not exist, so changing an id reveals nothing. A record the caller
 * can see but may not act on is 403 (via the policies).
 */
@Injectable()
export class ResourceAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessContextService,
    private readonly authorization: AuthorizationService,
  ) {}

  // ---- orders -----------------------------------------------------------

  async getOrder(user: AuthUser, id: string) {
    const ctx = await this.access.forUser(user);
    const order = await this.prisma.customerOrder.findFirst({
      where: { AND: [{ id }, orderScope(ctx)] },
      include: { delivery: { select: { id: true, driverId: true } } },
    });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  async listOrders(
    user: AuthUser,
    query: {
      branchId?: string;
      status?: OrderStatus;
      skip?: number;
      take?: number;
    } = {},
  ) {
    const ctx = await this.access.forUser(user);
    const branchId = requireBranchInScope(
      ctx,
      PERMISSIONS.orderViewStaff,
      query.branchId,
    );
    const where = {
      AND: [
        orderScope(ctx),
        ...(branchId ? [{ branchId }] : []),
        ...(query.status ? [{ status: query.status }] : []),
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.customerOrder.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip ?? 0,
        take: Math.min(query.take ?? 20, 100),
      }),
      this.prisma.customerOrder.count({ where }),
    ]);
    return { items, total };
  }

  /** Approve / reject: coarse role check, then scoped load, then record check. */
  async getOrderForReview(user: AuthUser, id: string) {
    await this.authorization.authorize(OrderPolicy, 'reviewAny', user);
    const order = await this.getOrder(user, id);
    await this.authorization.authorize(OrderPolicy, 'review', user, {
      customerId: order.customerId,
      branchId: order.branchId,
      driverId: order.delivery?.driverId ?? null,
    });
    return order;
  }

  // ---- prescriptions ----------------------------------------------------

  async getPrescription(user: AuthUser, id: string) {
    const ctx = await this.access.forUser(user);
    const prescription = await this.prisma.prescription.findFirst({
      where: { AND: [{ id }, prescriptionScope(ctx)] },
    });
    if (!prescription) throw new NotFoundException('Prescription not found');
    return prescription;
  }

  /** Approve / reject. A cashier is refused (403) before any record is read. */
  async getPrescriptionForReview(user: AuthUser, id: string) {
    await this.authorization.authorize(PrescriptionPolicy, 'reviewAny', user);
    const prescription = await this.getPrescription(user, id);
    await this.authorization.authorize(
      PrescriptionPolicy,
      'review',
      user,
      prescription,
    );
    return prescription;
  }

  // ---- deliveries -------------------------------------------------------

  async getDelivery(user: AuthUser, id: string) {
    const ctx = await this.access.forUser(user);
    const delivery = await this.prisma.delivery.findFirst({
      where: { AND: [{ id }, deliveryScope(ctx)] },
      include: { order: { select: { branchId: true, customerId: true } } },
    });
    if (!delivery) throw new NotFoundException('Delivery not found');
    return delivery;
  }

  /** Start / complete / fail: only the assigned driver. */
  async getDeliveryForDriver(user: AuthUser, id: string) {
    await this.authorization.authorize(DeliveryPolicy, 'driverAny', user);
    const delivery = await this.getDelivery(user, id);
    await this.authorization.authorize(DeliveryPolicy, 'operate', user, {
      branchId: delivery.order.branchId,
      customerId: delivery.order.customerId,
      driverId: delivery.driverId,
    });
    return delivery;
  }
}
