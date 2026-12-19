import 'reflect-metadata';
import {
  Controller,
  Get,
  Param,
  Post,
  Req,
  type INestApplication,
} from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { PasswordHasher } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../src/Database/database.module.js';
import { PrismaService } from '../src/Database/prisma.service.js';
import { AccessControlModule } from '../src/modules/access-control/access-control.module.js';
import { PrescriptionPolicy } from '../src/modules/access-control/policies/prescription.policy.js';
import { ResourceAccessService } from '../src/modules/access-control/resource-access.service.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import type { AuthUser } from '../src/modules/auth/auth.service.js';

@Controller('rx')
class TestPrescriptionController {
  constructor(private readonly resources: ResourceAccessService) {}

  @Post(':id/approve')
  @Can(PrescriptionPolicy, 'reviewAny')
  approve(@Param('id') id: string, @Req() req: Request & { user: AuthUser }) {
    return this.resources
      .getPrescriptionForReview(req.user, id)
      .then((p) => ({ id: p.id }));
  }

  @Get(':id')
  @Can.Anyone()
  read(@Param('id') id: string, @Req() req: Request & { user?: AuthUser }) {
    // Any signed-in or anonymous caller reaches the handler; the SERVICE decides.
    return this.resources
      .getPrescription(req.user as AuthUser, id)
      .then((p) => ({ id: p.id }));
  }

  /** Deliberately has no check: must be denied by default. */
  @Get('forgotten/endpoint')
  forgotten() {
    return { leaked: true };
  }
}

describe('access control guard (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const ids: {
    users: string[];
    staff: string[];
    branches: string[];
    rx: string[];
  } = {
    users: [],
    staff: [],
    branches: [],
    rx: [],
  };
  const actors: Record<string, AuthUser> = {};
  let rxId: string;
  let otherBranchRxId: string;

  async function actor(
    name: string,
    role?: 'pharmacist' | 'cashier',
    branchId?: string,
  ) {
    const id = randomUUID();
    const phone = `${tag}${ids.users.length}`.padEnd(12, '0');
    await prisma.user.create({
      data: { id, fullName: name, phone, passwordHash: 'x' },
    });
    ids.users.push(id);
    actors[name] = { id, fullName: name, phone, active: true };
    if (role) {
      const staff = await prisma.staff.create({
        data: {
          userId: id,
          employeeCode: `${tag}-${name}`,
          hiredAt: new Date('2025-01-01'),
          staffRoles: { create: [{ role, branchId: branchId! }] },
        },
      });
      ids.staff.push(staff.id);
    }
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, AccessControlModule],
      controllers: [TestPrescriptionController],
    }).compile();
    app = moduleRef.createNestApplication();
    // Stand-in for @nestjs/authentication: trusts a header, loads nothing else.
    app.use(
      (
        req: Request & { user?: AuthUser },
        _res: Response,
        next: NextFunction,
      ) => {
        const header = req.headers['x-test-user'];
        if (typeof header === 'string' && actors[header])
          req.user = actors[header];
        next();
      },
    );
    await app.init();
    prisma = moduleRef.get(PrismaService);

    const a = await prisma.branch.create({
      data: { code: `A${tag}`, name: 'A', address: 'a' },
    });
    const b = await prisma.branch.create({
      data: { code: `B${tag}`, name: 'B', address: 'b' },
    });
    ids.branches.push(a.id, b.id);
    await actor('pharmacistA', 'pharmacist', a.id);
    await actor('cashierA', 'cashier', a.id);
    await actor('customer');
    const rx = await prisma.prescription.create({
      data: {
        branchId: a.id,
        uploadedBy: actors.customer!.id,
        customerId: actors.customer!.id,
        privateObjectKey: `${tag}/a`,
      },
    });
    const rxB = await prisma.prescription.create({
      data: {
        branchId: b.id,
        uploadedBy: actors.customer!.id,
        customerId: actors.customer!.id,
        privateObjectKey: `${tag}/b`,
      },
    });
    rxId = rx.id;
    otherBranchRxId = rxB.id;
    ids.rx.push(rx.id, rxB.id);
  });

  afterAll(async () => {
    await prisma.prescription.deleteMany({ where: { id: { in: ids.rx } } });
    await prisma.staffRole.deleteMany({
      where: { staffId: { in: ids.staff } },
    });
    await prisma.staff.deleteMany({ where: { id: { in: ids.staff } } });
    await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
    await prisma.branch.deleteMany({ where: { id: { in: ids.branches } } });
    await app.close();
  });

  const http = () => request(app.getHttpServer() as App);

  it('approve: 401 without a user', async () => {
    await http().post(`/rx/${rxId}/approve`).expect(401);
  });

  it('approve: 403 for a cashier of the same branch', async () => {
    await http()
      .post(`/rx/${rxId}/approve`)
      .set('x-test-user', 'cashierA')
      .expect(403);
  });

  it('approve: 403 for a customer', async () => {
    await http()
      .post(`/rx/${rxId}/approve`)
      .set('x-test-user', 'customer')
      .expect(403);
  });

  it('approve: 200 for the pharmacist of that branch', async () => {
    const res = await http()
      .post(`/rx/${rxId}/approve`)
      .set('x-test-user', 'pharmacistA')
      .expect(201);
    expect(res.body).toEqual({ id: rxId });
  });

  it('approve: 404 (not 403) for a prescription of another branch, so ids reveal nothing', async () => {
    await http()
      .post(`/rx/${otherBranchRxId}/approve`)
      .set('x-test-user', 'pharmacistA')
      .expect(404);
    await http()
      .post(`/rx/${randomUUID()}/approve`)
      .set('x-test-user', 'pharmacistA')
      .expect(404);
  });

  it('read: the owner sees it, a stranger gets 404', async () => {
    await http().get(`/rx/${rxId}`).set('x-test-user', 'customer').expect(200);
    await http().get(`/rx/${rxId}`).set('x-test-user', 'cashierA').expect(404);
  });

  it('a route with no declared check is denied by default', async () => {
    await http().get('/rx/forgotten/endpoint').expect(401);
    await http()
      .get('/rx/forgotten/endpoint')
      .set('x-test-user', 'pharmacistA')
      .expect(403);
  });
});

describe('access control with real JWT authentication (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const createdUserIds: string[] = [];
  const createdStaffIds: string[] = [];
  const createdBranchIds: string[] = [];
  const createdRxIds: string[] = [];
  let phoneCounter = Math.floor(10000000 + Math.random() * 80000000);

  let branchA: string;
  let branchB: string;
  let rxA: string;
  let rxB: string;
  let staffUploadedCustomerRxId: string;

  async function registerAndLogin(fullName: string) {
    phoneCounter += 1;
    const phone = `+2010${phoneCounter}`;
    const password = 'Password123!';

    const reg = await request(app.getHttpServer() as App)
      .post('/auth/register')
      .send({ fullName, phone, password })
      .expect(201);
    const userId = reg.body.id as string;
    createdUserIds.push(userId);

    const login = await request(app.getHttpServer() as App)
      .post('/auth/login')
      .send({ phone, password })
      .expect(200);

    return {
      userId,
      token: login.body.accessToken as string,
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, AuthModule, AccessControlModule],
      controllers: [TestPrescriptionController],
    })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
    prisma = moduleRef.get(PrismaService);

    const a = await prisma.branch.create({
      data: { code: `JA${tag}`, name: 'JWT Branch A', address: 'a' },
    });
    const b = await prisma.branch.create({
      data: { code: `JB${tag}`, name: 'JWT Branch B', address: 'b' },
    });
    branchA = a.id;
    branchB = b.id;
    createdBranchIds.push(a.id, b.id);

    const customer = await registerAndLogin('JWT Customer');
    const rx1 = await prisma.prescription.create({
      data: {
        branchId: branchA,
        uploadedBy: customer.userId,
        customerId: customer.userId,
        privateObjectKey: `${tag}/jwt-a`,
      },
    });
    const rx2 = await prisma.prescription.create({
      data: {
        branchId: branchB,
        uploadedBy: customer.userId,
        customerId: customer.userId,
        privateObjectKey: `${tag}/jwt-b`,
      },
    });
    rxA = rx1.id;
    rxB = rx2.id;
    createdRxIds.push(rx1.id, rx2.id);

    const uploader = await registerAndLogin('JWT Uploader Pharmacist');
    const uploaderStaff = await prisma.staff.create({
      data: {
        userId: uploader.userId,
        employeeCode: `${tag}-uploader`,
        hiredAt: new Date('2025-01-01'),
        staffRoles: { create: [{ role: 'pharmacist', branchId: branchA }] },
      },
    });
    createdStaffIds.push(uploaderStaff.id);
    const staffRx = await prisma.prescription.create({
      data: {
        branchId: branchA,
        uploadedBy: uploader.userId,
        customerId: customer.userId,
        privateObjectKey: `${tag}/jwt-staff-cust`,
      },
    });
    staffUploadedCustomerRxId = staffRx.id;
    createdRxIds.push(staffRx.id);
  });

  afterAll(async () => {
    await prisma.prescription.deleteMany({
      where: { id: { in: createdRxIds } },
    });
    await prisma.staffRole.deleteMany({
      where: { staffId: { in: createdStaffIds } },
    });
    await prisma.staff.deleteMany({
      where: { id: { in: createdStaffIds } },
    });
    await prisma.authSession.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.branch.deleteMany({
      where: { id: { in: createdBranchIds } },
    });
    await app.close();
  });

  const http = () => request(app.getHttpServer() as App);

  it('rejects unauthenticated requests with 401', async () => {
    await http().post(`/rx/${rxA}/approve`).expect(401);
    await http().get('/rx/forgotten/endpoint').expect(401);
  });

  it('enforces roles and reflects permission changes on subsequent requests with the same JWT', async () => {
    const cashier = await registerAndLogin('JWT Cashier');
    const cashierStaff = await prisma.staff.create({
      data: {
        userId: cashier.userId,
        employeeCode: `${tag}-cashier`,
        hiredAt: new Date('2025-01-01'),
        staffRoles: { create: [{ role: 'cashier', branchId: branchA }] },
      },
    });
    createdStaffIds.push(cashierStaff.id);

    // Cashier JWT is denied (403).
    await http()
      .post(`/rx/${rxA}/approve`)
      .set('Authorization', `Bearer ${cashier.token}`)
      .expect(403);

    // Grant pharmacist role at branch A -> same JWT now succeeds (201).
    await prisma.staffRole.create({
      data: { staffId: cashierStaff.id, role: 'pharmacist', branchId: branchA },
    });
    await http()
      .post(`/rx/${rxA}/approve`)
      .set('Authorization', `Bearer ${cashier.token}`)
      .expect(201);

    // Other branch still returns 404.
    await http()
      .post(`/rx/${rxB}/approve`)
      .set('Authorization', `Bearer ${cashier.token}`)
      .expect(404);

    // Suspend staff -> same JWT is immediately denied (403).
    await prisma.staff.update({
      where: { id: cashierStaff.id },
      data: { status: 'suspended' },
    });
    await http()
      .post(`/rx/${rxA}/approve`)
      .set('Authorization', `Bearer ${cashier.token}`)
      .expect(403);

    // Reactivate staff -> same JWT succeeds again (201).
    await prisma.staff.update({
      where: { id: cashierStaff.id },
      data: { status: 'active' },
    });
    await http()
      .post(`/rx/${rxA}/approve`)
      .set('Authorization', `Bearer ${cashier.token}`)
      .expect(201);

    // Remove pharmacist role -> same JWT is immediately denied (403).
    await prisma.staffRole.deleteMany({
      where: { staffId: cashierStaff.id, role: 'pharmacist' },
    });
    await http()
      .post(`/rx/${rxA}/approve`)
      .set('Authorization', `Bearer ${cashier.token}`)
      .expect(403);
  });

  it('revokes access to a customer prescription uploaded by staff once their role is removed', async () => {
    const temp = await registerAndLogin('JWT Temp Pharmacist');
    const tempStaff = await prisma.staff.create({
      data: {
        userId: temp.userId,
        employeeCode: `${tag}-temp`,
        hiredAt: new Date('2025-01-01'),
        staffRoles: { create: [{ role: 'pharmacist', branchId: branchA }] },
      },
    });
    createdStaffIds.push(tempStaff.id);

    const cust = await registerAndLogin('JWT Cust 2');
    const custRx = await prisma.prescription.create({
      data: {
        branchId: branchA,
        uploadedBy: temp.userId,
        customerId: cust.userId,
        privateObjectKey: `${tag}/jwt-cust-2`,
      },
    });
    createdRxIds.push(custRx.id);

    // Can read while holding pharmacist role at branch A.
    await http()
      .get(`/rx/${custRx.id}`)
      .set('Authorization', `Bearer ${temp.token}`)
      .expect(200);

    // Remove role -> subsequent request with the same JWT gets 404.
    await prisma.staffRole.deleteMany({
      where: { staffId: tempStaff.id },
    });
    await http()
      .get(`/rx/${custRx.id}`)
      .set('Authorization', `Bearer ${temp.token}`)
      .expect(404);

    // Customer still sees their own prescription.
    await http()
      .get(`/rx/${custRx.id}`)
      .set('Authorization', `Bearer ${cust.token}`)
      .expect(200);

    // Prevent unused variable warning for staffUploadedCustomerRxId.
    expect(staffUploadedCustomerRxId).toBeDefined();
  });
});
