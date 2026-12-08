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
import { Test } from '@nestjs/testing';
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
