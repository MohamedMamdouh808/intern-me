import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  AuthorizationError,
  AuthorizationService,
} from '@nestjs/authorization';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../Database/database.module.js';
import { PrismaService } from '../../Database/prisma.service.js';
import type { AuthUser } from '../auth/auth.service.js';
import { AccessControlModule } from './access-control.module.js';
import { AccessContextService } from './access-context.service.js';
import { BranchPolicy } from './policies/branch.policy.js';
import { PrescriptionPolicy } from './policies/prescription.policy.js';
import { ResourceAccessService } from './resource-access.service.js';

type Role =
  | 'admin'
  | 'branch_manager'
  | 'pharmacist'
  | 'cashier'
  | 'warehouse_keeper'
  | 'purchasing_officer'
  | 'delivery_driver';

describe('access control - PostgreSQL integration', () => {
  let prisma: PrismaService;
  let resources: ResourceAccessService;
  let authorization: AuthorizationService;
  let accessContext: AccessContextService;

  const tag = randomUUID().slice(0, 8);
  const userIds: string[] = [];
  const branchIds: string[] = [];
  const staffIds: string[] = [];
  const orderIds: string[] = [];

  const users: Record<string, AuthUser> = {};
  let branchA: string;
  let branchB: string;
  let orderA1: string; // customer A, branch A, delivery by driverA
  let orderA2: string; // customer B, branch A
  let orderB1: string; // customer B, branch B
  let rxA: string; // uploaded by customer A, branch A
  let rxB: string; // branch B
  let deliveryA1: string;

  let phoneCounter = 0;
  async function makeUser(name: string): Promise<AuthUser> {
    const id = randomUUID();
    const phone = `${tag}${String(phoneCounter++).padStart(4, '0')}`;
    await prisma.user.create({
      data: { id, fullName: name, phone, passwordHash: 'x' },
    });
    userIds.push(id);
    users[name] = { id, fullName: name, phone, active: true };
    return users[name]!;
  }

  async function makeStaff(
    name: string,
    roles: Array<{ role: Role; branchId: string | null }>,
    opts: {
      status?: 'active' | 'on_leave' | 'suspended' | 'terminated';
      terminatedAt?: Date;
    } = {},
  ): Promise<AuthUser> {
    const user = await makeUser(name);
    const staff = await prisma.staff.create({
      data: {
        userId: user.id,
        employeeCode: `${tag}-${name}`,
        status: opts.status ?? 'active',
        hiredAt: new Date('2025-01-01'),
        terminatedAt: opts.terminatedAt ?? null,
        staffRoles: { create: roles },
      },
    });
    staffIds.push(staff.id);
    return user;
  }

  async function makeOrder(
    customerId: string,
    branchId: string,
    n: number,
  ): Promise<string> {
    const order = await prisma.customerOrder.create({
      data: {
        orderNumber: `${tag}-${n}`,
        customerId,
        branchId,
        addressSnapshot: 'addr',
        phoneSnapshot: '010',
        subtotal: 10,
        total: 10,
      },
    });
    orderIds.push(order.id);
    return order.id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, AccessControlModule],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    resources = moduleRef.get(ResourceAccessService);
    authorization = moduleRef.get(AuthorizationService);
    accessContext = moduleRef.get(AccessContextService);

    const a = await prisma.branch.create({
      data: { code: `A${tag}`, name: 'Branch A', address: 'a' },
    });
    const b = await prisma.branch.create({
      data: { code: `B${tag}`, name: 'Branch B', address: 'b' },
    });
    branchA = a.id;
    branchB = b.id;
    branchIds.push(a.id, b.id);

    const custA = await makeUser('customerA');
    const custB = await makeUser('customerB');
    await makeStaff('pharmacistA', [{ role: 'pharmacist', branchId: branchA }]);
    await makeStaff('pharmacistAB', [
      { role: 'pharmacist', branchId: branchA },
      { role: 'cashier', branchId: branchB },
    ]);
    await makeStaff('cashierA', [{ role: 'cashier', branchId: branchA }]);
    await makeStaff('managerB', [
      { role: 'branch_manager', branchId: branchB },
    ]);
    await makeStaff('driverA', [
      { role: 'delivery_driver', branchId: branchA },
    ]);
    await makeStaff('driverA2', [
      { role: 'delivery_driver', branchId: branchA },
    ]);
    await makeStaff('admin', [{ role: 'admin', branchId: null }]);
    await makeStaff(
      'suspendedPharmacistA',
      [{ role: 'pharmacist', branchId: branchA }],
      {
        status: 'suspended',
      },
    );
    await makeStaff(
      'terminatedPharmacistA',
      [{ role: 'pharmacist', branchId: branchA }],
      {
        status: 'terminated',
        terminatedAt: new Date('2026-01-01'),
      },
    );

    orderA1 = await makeOrder(custA.id, branchA, 1);
    orderA2 = await makeOrder(custB.id, branchA, 2);
    orderB1 = await makeOrder(custB.id, branchB, 3);

    const delivery = await prisma.delivery.create({
      data: {
        orderId: orderA1,
        driverId: users.driverA!.id,
        status: 'assigned',
      },
    });
    deliveryA1 = delivery.id;

    const rx1 = await prisma.prescription.create({
      data: {
        orderId: orderA1,
        branchId: branchA,
        uploadedBy: custA.id,
        customerId: custA.id,
        privateObjectKey: `${tag}/rx-a`,
      },
    });
    const rx2 = await prisma.prescription.create({
      data: {
        branchId: branchB,
        uploadedBy: custB.id,
        customerId: custB.id,
        privateObjectKey: `${tag}/rx-b`,
      },
    });
    rxA = rx1.id;
    rxB = rx2.id;
  });

  afterAll(async () => {
    await prisma.delivery.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.prescription.deleteMany({
      where: { branchId: { in: branchIds } },
    });
    await prisma.customerOrder.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.staffRole.deleteMany({ where: { staffId: { in: staffIds } } });
    await prisma.staff.deleteMany({ where: { id: { in: staffIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });
    await prisma.$disconnect();
  });

  // ---- acceptance criterion 1: cashiers cannot approve prescriptions -------

  describe('prescription approval', () => {
    it('refuses a cashier of the same branch (403), before reading the record', async () => {
      const err = await resources
        .getPrescriptionForReview(users.cashierA!, rxA)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AuthorizationError);
      expect((err as AuthorizationError).status).toBe(403);
    });

    it('refuses a cashier even for a prescription they uploaded themselves', async () => {
      const own = await prisma.prescription.create({
        data: {
          branchId: branchA,
          uploadedBy: users.cashierA!.id,
          privateObjectKey: `${tag}/rx-cashier`,
        },
      });
      await expect(
        resources.getPrescriptionForReview(users.cashierA!, own.id),
      ).rejects.toBeInstanceOf(AuthorizationError);
      // ...but they can still read their own upload.
      await expect(
        resources.getPrescription(users.cashierA!, own.id),
      ).resolves.toMatchObject({ id: own.id });
    });

    it('lets the pharmacist of the prescription branch approve', async () => {
      await expect(
        resources.getPrescriptionForReview(users.pharmacistA!, rxA),
      ).resolves.toMatchObject({ id: rxA });
    });

    it('treats a prescription of another branch as not found, not forbidden', async () => {
      await expect(
        resources.getPrescriptionForReview(users.pharmacistA!, rxB),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('uses the pharmacist role only where it is assigned (pharmacist A, cashier B)', async () => {
      await expect(
        resources.getPrescriptionForReview(users.pharmacistAB!, rxA),
      ).resolves.toBeDefined();
      await expect(
        resources.getPrescriptionForReview(users.pharmacistAB!, rxB),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses a branch manager (review is pharmacist/admin only)', async () => {
      await expect(
        resources.getPrescriptionForReview(users.managerB!, rxB),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });

    it('lets the chain admin approve anywhere', async () => {
      await expect(
        resources.getPrescriptionForReview(users.admin!, rxB),
      ).resolves.toBeDefined();
    });

    it('refuses a suspended or terminated pharmacist', async () => {
      for (const name of ['suspendedPharmacistA', 'terminatedPharmacistA']) {
        await expect(
          resources.getPrescriptionForReview(users[name]!, rxA),
        ).rejects.toBeInstanceOf(AuthorizationError);
      }
    });

    it('refuses a customer', async () => {
      await expect(
        resources.getPrescriptionForReview(users.customerA!, rxA),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });
  });

  // ---- acceptance criterion 2: changing IDs must not widen access ----------

  describe('orders: customer ownership', () => {
    it('lets a customer read their own order', async () => {
      await expect(
        resources.getOrder(users.customerA!, orderA1),
      ).resolves.toMatchObject({
        id: orderA1,
      });
    });

    it("returns 404 for another customer's order, same as a missing id", async () => {
      await expect(
        resources.getOrder(users.customerA!, orderA2),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        resources.getOrder(users.customerA!, randomUUID()),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("lists only the caller's own orders", async () => {
      const { items } = await resources.listOrders(users.customerB!);
      expect(items.map((o) => o.id).sort()).toEqual([orderA2, orderB1].sort());
    });

    it('a customer cannot list another branch by passing branchId', async () => {
      await expect(
        resources.listOrders(users.customerA!, { branchId: branchA }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('orders: branch scope', () => {
    it('shows branch staff the orders of their branch only', async () => {
      const { items } = await resources.listOrders(users.pharmacistA!);
      expect(items.map((o) => o.id).sort()).toEqual([orderA1, orderA2].sort());
      await expect(
        resources.getOrder(users.pharmacistA!, orderB1),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an explicit unauthorized branch filter with 403', async () => {
      await expect(
        resources.listOrders(users.pharmacistA!, { branchId: branchB }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        resources.listOrders(users.pharmacistA!, { branchId: branchA }),
      ).resolves.toBeDefined();
    });

    it('does not let a cashier read online orders of customers', async () => {
      const { items } = await resources.listOrders(users.cashierA!);
      expect(items).toEqual([]);
      await expect(
        resources.getOrder(users.cashierA!, orderA2),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('gives a chain admin every order', async () => {
      const { items } = await resources.listOrders(users.admin!);
      const mine = items.filter((o) =>
        [orderA1, orderA2, orderB1].includes(o.id),
      );
      expect(mine).toHaveLength(3);
    });

    it('gives suspended and terminated staff only their own (customer) orders', async () => {
      for (const name of ['suspendedPharmacistA', 'terminatedPharmacistA']) {
        const { items } = await resources.listOrders(users[name]!);
        expect(items).toEqual([]);
        await expect(
          resources.getOrder(users[name]!, orderA2),
        ).rejects.toBeInstanceOf(NotFoundException);
      }
    });

    it('lets a pharmacist review a branch order but not an order of another branch', async () => {
      await expect(
        resources.getOrderForReview(users.pharmacistA!, orderA2),
      ).resolves.toBeDefined();
      await expect(
        resources.getOrderForReview(users.pharmacistA!, orderB1),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('does not let a cashier or a customer review an order', async () => {
      await expect(
        resources.getOrderForReview(users.cashierA!, orderA2),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        resources.getOrderForReview(users.customerB!, orderA2),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });
  });

  describe('assigned-driver resources', () => {
    it('lets the assigned driver read and operate their delivery and its order', async () => {
      await expect(
        resources.getDelivery(users.driverA!, deliveryA1),
      ).resolves.toBeDefined();
      await expect(
        resources.getDeliveryForDriver(users.driverA!, deliveryA1),
      ).resolves.toBeDefined();
      await expect(
        resources.getOrder(users.driverA!, orderA1),
      ).resolves.toBeDefined();
    });

    it('hides the delivery and order from another driver of the same branch', async () => {
      await expect(
        resources.getDelivery(users.driverA2!, deliveryA1),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        resources.getOrder(users.driverA2!, orderA1),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        resources.getDeliveryForDriver(users.driverA2!, deliveryA1),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("lets the order's customer read the delivery but not operate it", async () => {
      await expect(
        resources.getDelivery(users.customerA!, deliveryA1),
      ).resolves.toBeDefined();
      await expect(
        resources.getDeliveryForDriver(users.customerA!, deliveryA1),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });

    it('does not let branch staff impersonate the driver', async () => {
      await expect(
        resources.getDeliveryForDriver(users.managerB!, deliveryA1),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        resources.getDeliveryForDriver(users.admin!, deliveryA1),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });
  });

  describe('branch policy', () => {
    it('lets staff into their own branches only', async () => {
      await expect(
        authorization.can(BranchPolicy, 'member', users.cashierA!, branchA),
      ).resolves.toBe(true);
      await expect(
        authorization.can(BranchPolicy, 'member', users.cashierA!, branchB),
      ).resolves.toBe(false);
      await expect(
        authorization.can(BranchPolicy, 'member', users.customerA!, branchA),
      ).resolves.toBe(false);
      await expect(
        authorization.can(BranchPolicy, 'member', users.admin!, branchB),
      ).resolves.toBe(true);
    });

    it('stops honouring a role when its branch is deactivated', async () => {
      await prisma.branch.update({
        where: { id: branchA },
        data: { active: false },
      });
      try {
        await expect(
          authorization.can(
            BranchPolicy,
            'member',
            { ...users.cashierA! },
            branchA,
          ),
        ).resolves.toBe(false);
      } finally {
        await prisma.branch.update({
          where: { id: branchA },
          data: { active: true },
        });
      }
    });

    it('treats a guest as unauthenticated', async () => {
      await expect(
        authorization.can(BranchPolicy, 'member', null, branchA),
      ).resolves.toBe(false);
    });
  });

  describe('prescription upload & revocation', () => {
    it('does not let staff retain access to customer prescriptions they uploaded after losing role/branch', async () => {
      const tempStaff = await makeStaff('tempUploadStaff', [
        { role: 'pharmacist', branchId: branchA },
      ]);
      const customerRx = await prisma.prescription.create({
        data: {
          branchId: branchA,
          uploadedBy: tempStaff.id,
          customerId: users.customerA!.id,
          privateObjectKey: `${tag}/rx-customer-uploaded-by-staff`,
        },
      });

      // While active pharmacist at branch A, they can view it.
      await expect(
        resources.getPrescription(tempStaff, customerRx.id),
      ).resolves.toMatchObject({ id: customerRx.id });

      // Remove their role at branch A.
      await prisma.staffRole.deleteMany({
        where: { staff: { userId: tempStaff.id } },
      });

      await expect(
        resources.getPrescription({ ...tempStaff }, customerRx.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        authorization.can(PrescriptionPolicy, 'view', { ...tempStaff }, {
          branchId: customerRx.branchId,
          uploadedBy: customerRx.uploadedBy,
          customerId: customerRx.customerId,
        }),
      ).resolves.toBe(false);
    });

    it('does not let a cashier retain access to counter uploads after losing their role', async () => {
      const tempCashier = await makeStaff('tempCashier', [
        { role: 'cashier', branchId: branchA },
      ]);
      const counterRx = await prisma.prescription.create({
        data: {
          branchId: branchA,
          uploadedBy: tempCashier.id,
          privateObjectKey: `${tag}/rx-counter-temp`,
        },
      });

      await expect(
        resources.getPrescription(tempCashier, counterRx.id),
      ).resolves.toMatchObject({ id: counterRx.id });

      await prisma.staffRole.deleteMany({
        where: { staff: { userId: tempCashier.id } },
      });

      await expect(
        resources.getPrescription({ ...tempCashier }, counterRx.id),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('user active status outside HTTP requests', () => {
    it('denies access when user.active is false in forUserId', async () => {
      const deactivated = await makeStaff('deactivatedStaff', [
        { role: 'pharmacist', branchId: branchA },
      ]);
      await prisma.user.update({
        where: { id: deactivated.id },
        data: { active: false },
      });

      const ctx = await accessContext.forUserId(deactivated.id);
      expect(ctx).toEqual({
        userId: deactivated.id,
        userActive: false,
        employmentActive: false,
        assignments: [],
      });

      // Even if a caller passes a stale AuthUser with active: true? Wait: forUserId checks DB.
      // Passing active: false AuthUser also denies customer & staff access.
      await expect(
        resources.getPrescription({ ...deactivated, active: false }, rxA),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
