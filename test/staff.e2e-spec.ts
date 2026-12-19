import 'reflect-metadata';
import {
  type INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApiExceptionFilter } from '../src/common/filters/api-exception.filter.js';
import { requestIdMiddleware } from '../src/common/middleware/request-id.middleware.js';
import { validationExceptionFactory } from '../src/common/pipes/validation-exception.factory.js';
import { PrismaService } from '../src/Database/prisma.service.js';
import { StaffRoleEnum, StaffStatus } from '../src/generated/prisma/enums.js';

function configureApp(app: INestApplication): void {
  app.use(requestIdMiddleware);
  app.setGlobalPrefix('api');
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      stopAtFirstError: false,
      exceptionFactory: validationExceptionFactory,
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());
}

describe('Staff Management (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const createdUserIds: string[] = [];
  const createdBranchIds: string[] = [];
  const runPrefix = `E2E-${Date.now().toString().slice(-6)}`;
  let phoneCounter = Math.floor(10000000 + Math.random() * 80000000);
  let codeCounter = 0;

  let chainAdminToken: string;
  let chainAdminStaffId: string;
  let branchAdminToken: string;
  let branchAdminStaffId: string;
  let customerToken: string;
  let suspendedAdminToken: string;
  let suspendedAdminStaffId: string;
  let terminatedAdminToken: string;
  let terminatedAdminStaffId: string;

  function nextPhone(): string {
    phoneCounter += 1;
    return `+2010${phoneCounter}`;
  }

  function nextEmployeeCode(label: string): string {
    codeCounter += 1;
    return `${runPrefix}-${label}-${codeCounter}`;
  }

  async function registerAndLogin(fullName: string) {
    const phone = nextPhone();
    const password = 'Password123!';

    const registerRes = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ fullName, phone, password })
      .expect(201);

    const userId = registerRes.body.id as string;
    createdUserIds.push(userId);

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone, password })
      .expect(200);

    return {
      userId,
      accessToken: loginRes.body.accessToken as string,
    };
  }

  async function seedStaffAccount(options: {
    fullName: string;
    role: StaffRoleEnum;
    branchId: string | null;
    status: StaffStatus;
    terminatedAt?: Date;
  }) {
    const account = await registerAndLogin(options.fullName);

    const staff = await prisma.staff.create({
      data: {
        userId: account.userId,
        employeeCode: nextEmployeeCode('SEED'),
        hiredAt: new Date('2026-01-01T00:00:00.000Z'),
        status: options.status,
        terminatedAt: options.terminatedAt ?? null,
      },
    });

    await prisma.staffRole.create({
      data: {
        staffId: staff.id,
        branchId: options.branchId,
        role: options.role,
      },
    });

    return { ...account, staffId: staff.id };
  }

  async function createActiveStaffViaApi(hiredAt = '2026-12-01') {
    const user = await registerAndLogin('Test Staff Member');
    const employeeCode = nextEmployeeCode('EMP');

    const res = await request(app.getHttpServer())
      .post('/api/v1/staff')
      .set('Authorization', `Bearer ${chainAdminToken}`)
      .send({ userId: user.userId, employeeCode, hiredAt })
      .expect(201);

    return {
      userId: user.userId,
      accessToken: user.accessToken,
      staffId: res.body.id as string,
      employeeCode,
      body: res.body,
    };
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);

    const branch = await prisma.branch.create({
      data: {
        code: `BR-${Date.now().toString().slice(-6)}`,
        name: 'Test Branch',
        address: '123 Test St',
      },
    });
    createdBranchIds.push(branch.id);

    const chainAdmin = await seedStaffAccount({
      fullName: 'Chain Admin',
      role: StaffRoleEnum.admin,
      branchId: null,
      status: StaffStatus.active,
    });
    chainAdminToken = chainAdmin.accessToken;
    chainAdminStaffId = chainAdmin.staffId;

    const branchAdmin = await seedStaffAccount({
      fullName: 'Branch Admin',
      role: StaffRoleEnum.admin,
      branchId: branch.id,
      status: StaffStatus.active,
    });
    branchAdminToken = branchAdmin.accessToken;
    branchAdminStaffId = branchAdmin.staffId;

    customerToken = (await registerAndLogin('Regular Customer')).accessToken;

    const suspendedAdmin = await seedStaffAccount({
      fullName: 'Suspended Admin',
      role: StaffRoleEnum.admin,
      branchId: null,
      status: StaffStatus.suspended,
    });
    suspendedAdminToken = suspendedAdmin.accessToken;
    suspendedAdminStaffId = suspendedAdmin.staffId;

    const terminatedAdmin = await seedStaffAccount({
      fullName: 'Terminated Admin',
      role: StaffRoleEnum.admin,
      branchId: null,
      status: StaffStatus.terminated,
      terminatedAt: new Date('2026-06-01T00:00:00.000Z'),
    });
    terminatedAdminToken = terminatedAdmin.accessToken;
    terminatedAdminStaffId = terminatedAdmin.staffId;
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      const staffRows = await prisma.staff.findMany({
        where: { userId: { in: createdUserIds } },
        select: { id: true },
      });
      const staffIds = staffRows.map((s) => s.id);

      if (staffIds.length > 0) {
        await prisma.staffRole.deleteMany({
          where: { staffId: { in: staffIds } },
        });
        await prisma.staff.deleteMany({
          where: { id: { in: staffIds } },
        });
      }

      await prisma.authSession.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }

    if (createdBranchIds.length > 0) {
      await prisma.branch.deleteMany({
        where: { id: { in: createdBranchIds } },
      });
    }

    await app.close();
  });

  describe('Authentication & Authorization', () => {
    it('returns 401 when no JWT token is provided', async () => {
      await request(app.getHttpServer()).get('/api/v1/staff').expect(401);
    });

    it('returns 403 for a regular customer account', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/staff')
        .set('Authorization', `Bearer ${customerToken}`)
        .expect(403);
    });

    it('returns 403 for a branch-scoped admin', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/staff')
        .set('Authorization', `Bearer ${branchAdminToken}`)
        .expect(403);
    });

    it('returns 403 for suspended and terminated chain admins', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/staff')
        .set('Authorization', `Bearer ${suspendedAdminToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/staff')
        .set('Authorization', `Bearer ${terminatedAdminToken}`)
        .expect(403);
    });

    it('allows an active chain admin to list staff', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/staff')
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .expect(200);

      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.meta).toBeDefined();
    });
  });

  describe('Staff role assignments', () => {
    const rolesUrl = (staffId: string) => `/api/v1/staff/${staffId}/roles`;

    function assign(
      staffId: string,
      role: StaffRoleEnum,
      branchId: string | null,
    ) {
      return request(app.getHttpServer())
        .post(rolesUrl(staffId))
        .auth(chainAdminToken, { type: 'bearer' })
        .send({ role, branchId });
    }

    it('assigns several roles across branches, lists them with pagination, and removes just one', async () => {
      const { staffId, accessToken } = await createActiveStaffViaApi();
      const [firstBranchId] = createdBranchIds;
      const secondBranch = await prisma.branch.create({
        data: {
          code: `${runPrefix}-2`,
          name: 'Second Branch',
          address: '456 Test St',
        },
      });
      createdBranchIds.push(secondBranch.id);

      const duplicates = await Promise.all([
        assign(staffId, StaffRoleEnum.pharmacist, firstBranchId),
        assign(staffId, StaffRoleEnum.pharmacist, firstBranchId),
      ]);
      expect(
        duplicates.map(({ status }) => status).sort((a, b) => a - b),
      ).toEqual([201, 409]);
      await assign(staffId, StaffRoleEnum.cashier, firstBranchId).expect(201);
      await assign(staffId, StaffRoleEnum.pharmacist, secondBranch.id).expect(
        201,
      );

      const list = await request(app.getHttpServer())
        .get(rolesUrl(staffId))
        .auth(chainAdminToken, { type: 'bearer' })
        .query({ page: 1, limit: 2 })
        .expect(200);
      expect(list.body).toMatchObject({
        data: [expect.any(Object), expect.any(Object)],
        meta: { page: 1, limit: 2, totalItems: 3, hasNextPage: true },
      });

      const { id: roleId } = await prisma.staffRole.findFirstOrThrow({
        where: {
          staffId,
          role: StaffRoleEnum.cashier,
          branchId: firstBranchId,
        },
      });
      const removal = await request(app.getHttpServer())
        .delete(`${rolesUrl(staffId)}/${roleId}`)
        .auth(chainAdminToken, { type: 'bearer' })
        .expect(204);
      expect(removal.text).toBe('');
      const remaining = await request(app.getHttpServer())
        .get(rolesUrl(staffId))
        .auth(chainAdminToken, { type: 'bearer' })
        .expect(200);
      expect(remaining.body.data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            staffId,
            role: StaffRoleEnum.pharmacist,
            branchId: firstBranchId,
          }),
          expect.objectContaining({
            staffId,
            role: StaffRoleEnum.pharmacist,
            branchId: secondBranch.id,
          }),
        ]),
      );
      expect(remaining.body.meta).toMatchObject({ totalItems: 2 });

      await request(app.getHttpServer())
        .get(rolesUrl(staffId))
        .auth(accessToken, { type: 'bearer' })
        .expect(403);
    });

    it('assigns a global admin alongside a branch admin and rechecks access after removal', async () => {
      const created = await assign(
        branchAdminStaffId,
        StaffRoleEnum.admin,
        null,
      ).expect(201);
      expect(created.body).toMatchObject({
        staffId: branchAdminStaffId,
        role: StaffRoleEnum.admin,
        branchId: null,
      });
      const duplicate = await assign(
        branchAdminStaffId,
        StaffRoleEnum.admin,
        null,
      ).expect(409);
      expect(duplicate.body).toMatchObject({
        statusCode: 409,
        error: 'CONFLICT',
      });
      await request(app.getHttpServer())
        .get(rolesUrl(branchAdminStaffId))
        .auth(branchAdminToken, { type: 'bearer' })
        .expect(200);

      const globalRole = await prisma.staffRole.findFirstOrThrow({
        where: { staffId: branchAdminStaffId, branchId: null },
      });
      await request(app.getHttpServer())
        .delete(`${rolesUrl(chainAdminStaffId)}/${globalRole.id}`)
        .auth(chainAdminToken, { type: 'bearer' })
        .expect(404);
      await request(app.getHttpServer())
        .delete(`${rolesUrl(branchAdminStaffId)}/${globalRole.id}`)
        .auth(chainAdminToken, { type: 'bearer' })
        .expect(204);
      await request(app.getHttpServer())
        .delete(`${rolesUrl(branchAdminStaffId)}/${globalRole.id}`)
        .auth(chainAdminToken, { type: 'bearer' })
        .expect(404);
      await request(app.getHttpServer())
        .get(rolesUrl(branchAdminStaffId))
        .auth(branchAdminToken, { type: 'bearer' })
        .expect(403);
    });

    it('rejects invalid roles, scopes, IDs, pagination, and unexpected fields', async () => {
      for (const payload of [
        { role: StaffRoleEnum.cashier, branchId: null },
        { role: StaffRoleEnum.admin },
        { role: StaffRoleEnum.admin, branchId: 'invalid' },
        { role: 'invented', branchId: createdBranchIds[0] },
        { role: StaffRoleEnum.admin, branchId: null, staffId: randomUUID() },
      ]) {
        const result = await request(app.getHttpServer())
          .post(rolesUrl(chainAdminStaffId))
          .auth(chainAdminToken, { type: 'bearer' })
          .send(payload)
          .expect(400);
        expect(result.body).toMatchObject({
          error: 'BAD_REQUEST',
          message: 'Request validation failed',
        });
      }
      await request(app.getHttpServer())
        .get(rolesUrl('invalid'))
        .auth(chainAdminToken, { type: 'bearer' })
        .expect(400);
      await request(app.getHttpServer())
        .get(rolesUrl(chainAdminStaffId))
        .query({ limit: 101 })
        .auth(chainAdminToken, { type: 'bearer' })
        .expect(400);
    });

    it('rejects missing staff and branches and assignments to suspended or terminated staff', async () => {
      await assign(
        randomUUID(),
        StaffRoleEnum.cashier,
        createdBranchIds[0],
      ).expect(404);
      await assign(
        chainAdminStaffId,
        StaffRoleEnum.cashier,
        randomUUID(),
      ).expect(404);
      await assign(
        suspendedAdminStaffId,
        StaffRoleEnum.cashier,
        createdBranchIds[0],
      ).expect(400);
      await assign(
        terminatedAdminStaffId,
        StaffRoleEnum.cashier,
        createdBranchIds[0],
      ).expect(400);
      await request(app.getHttpServer())
        .get(rolesUrl(randomUUID()))
        .auth(chainAdminToken, { type: 'bearer' })
        .expect(404);
    });

    it('requires authentication and active global admin status on every role route', async () => {
      const onLeave = await seedStaffAccount({
        fullName: 'On Leave Chain Admin',
        role: StaffRoleEnum.admin,
        branchId: null,
        status: StaffStatus.on_leave,
      });
      for (const { token, status } of [
        { token: undefined, status: 401 },
        { token: customerToken, status: 403 },
        { token: branchAdminToken, status: 403 },
        { token: suspendedAdminToken, status: 403 },
        { token: terminatedAdminToken, status: 403 },
        { token: onLeave.accessToken, status: 403 },
      ]) {
        const server = app.getHttpServer();
        const url = rolesUrl(chainAdminStaffId);
        const requests = [
          request(server).get(url),
          request(server)
            .post(url)
            .send({ role: StaffRoleEnum.admin, branchId: null }),
          request(server).delete(`${url}/${randomUUID()}`),
        ];
        for (const operation of requests) {
          if (token) operation.auth(token, { type: 'bearer' });
          await operation.expect(status);
        }
      }
    });

    it('preserves the last usable admin during removal, suspension, or termination', async () => {
      const assignment = await prisma.staffRole.findFirstOrThrow({
        where: {
          staffId: chainAdminStaffId,
          role: StaffRoleEnum.admin,
          branchId: null,
        },
      });
      const disabled = await seedStaffAccount({
        fullName: 'Disabled Chain Admin',
        role: StaffRoleEnum.admin,
        branchId: null,
        status: StaffStatus.active,
      });
      await prisma.user.update({
        where: { id: disabled.userId },
        data: { active: false },
      });
      await request(app.getHttpServer())
        .get(rolesUrl(chainAdminStaffId))
        .auth(disabled.accessToken, { type: 'bearer' })
        .expect(401);

      await request(app.getHttpServer())
        .delete(`${rolesUrl(chainAdminStaffId)}/${assignment.id}`)
        .auth(chainAdminToken, { type: 'bearer' })
        .expect(409);
      await request(app.getHttpServer())
        .patch(`/api/v1/staff/${chainAdminStaffId}/suspend`)
        .auth(chainAdminToken, { type: 'bearer' })
        .expect(409);
      await request(app.getHttpServer())
        .patch(`/api/v1/staff/${chainAdminStaffId}/terminate`)
        .auth(chainAdminToken, { type: 'bearer' })
        .send({})
        .expect(409);
      await expect(
        prisma.staffRole.findUnique({ where: { id: assignment.id } }),
      ).resolves.not.toBeNull();
    });

    it('allows only one of two concurrent removals when two usable admins remain', async () => {
      const other = await seedStaffAccount({
        fullName: 'Concurrent Chain Admin',
        role: StaffRoleEnum.admin,
        branchId: null,
        status: StaffStatus.active,
      });
      const admins = [
        { staffId: chainAdminStaffId, accessToken: chainAdminToken },
        other,
      ];
      const operations = await Promise.all(
        admins.map(async ({ staffId, accessToken }) => {
          const role = await prisma.staffRole.findFirstOrThrow({
            where: { staffId, branchId: null },
          });
          return request(app.getHttpServer())
            .delete(`${rolesUrl(staffId)}/${role.id}`)
            .auth(accessToken, { type: 'bearer' });
        }),
      );
      expect(
        operations.map(({ status }) => status).sort((a, b) => a - b),
      ).toEqual([204, 409]);

      // Restore the primary fixture for the staff lifecycle tests below.
      const survivor = operations[0].status === 204 ? other : admins[0];
      if (survivor.staffId === other.staffId) {
        await request(app.getHttpServer())
          .post(rolesUrl(chainAdminStaffId))
          .auth(other.accessToken, { type: 'bearer' })
          .send({ role: StaffRoleEnum.admin, branchId: null })
          .expect(201);
        await prisma.staffRole.deleteMany({
          where: { staffId: other.staffId },
        });
      }
    });

    it('enforces scope, both unique indexes, and foreign keys in PostgreSQL', async () => {
      const pool = new Pool({ connectionString: process.env.DATABASE_URL });
      const branchId = createdBranchIds[0];
      const insert = (
        staffId: string,
        branch: string | null,
        role: StaffRoleEnum,
      ) =>
        pool.query(
          'INSERT INTO staff_roles (id, staff_id, branch_id, role) VALUES ($1, $2, $3, $4)',
          [randomUUID(), staffId, branch, role],
        );
      try {
        await expect(
          insert(branchAdminStaffId, branchId, StaffRoleEnum.admin),
        ).rejects.toMatchObject({
          code: '23505',
          constraint: 'staff_roles_staff_id_branch_id_role_key',
        });
        await expect(
          insert(chainAdminStaffId, null, StaffRoleEnum.admin),
        ).rejects.toMatchObject({
          code: '23505',
          constraint: 'staff_roles_global_admin_unique',
        });
        await expect(
          insert(chainAdminStaffId, null, StaffRoleEnum.cashier),
        ).rejects.toMatchObject({
          code: '23514',
          constraint: 'staff_roles_admin_branch_check',
        });
        await expect(
          insert(randomUUID(), branchId, StaffRoleEnum.cashier),
        ).rejects.toMatchObject({
          code: '23503',
          constraint: 'staff_roles_staff_id_fkey',
        });
        await expect(
          insert(chainAdminStaffId, randomUUID(), StaffRoleEnum.cashier),
        ).rejects.toMatchObject({
          code: '23503',
          constraint: 'staff_roles_branch_id_fkey',
        });
        await expect(
          pool.query('DELETE FROM branches WHERE id = $1', [branchId]),
        ).rejects.toMatchObject({
          code: expect.stringMatching(/^(23503|23001)$/),
          constraint: 'staff_roles_branch_id_fkey',
        });
        await expect(
          prisma.staffRole.findFirst({
            where: { staffId: branchAdminStaffId, branchId },
          }),
        ).resolves.not.toBeNull();
      } finally {
        await pool.end();
      }
    });
  });

  describe('Create, Validation & Update', () => {
    it('creates staff linked 1-to-1 to a user and hides passwordHash', async () => {
      const created = await createActiveStaffViaApi('2026-12-01');

      expect(created.body.status).toBe(StaffStatus.active);
      expect(created.body.user.passwordHash).toBeUndefined();
    });

    it('blocks duplicate employee codes with 409 Conflict', async () => {
      const first = await createActiveStaffViaApi();
      const secondUser = await registerAndLogin('Duplicate Code User');

      await request(app.getHttpServer())
        .post('/api/v1/staff')
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .send({
          userId: secondUser.userId,
          employeeCode: first.employeeCode,
        })
        .expect(409);
    });

    it('rejects explicit null on IsOptionalNonNullable fields with 400', async () => {
      const user = await registerAndLogin('Null Check User');
      const created = await createActiveStaffViaApi();

      await request(app.getHttpServer())
        .post('/api/v1/staff')
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .send({
          userId: user.userId,
          employeeCode: nextEmployeeCode('NULL'),
          hiredAt: null,
        })
        .expect(400);

      await request(app.getHttpServer())
        .patch(`/api/v1/staff/${created.staffId}`)
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .send({ employeeCode: null })
        .expect(400);

      await request(app.getHttpServer())
        .patch(`/api/v1/staff/${created.staffId}/terminate`)
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .send({ terminatedAt: null })
        .expect(400);
    });

    it('updates employeeCode for active staff', async () => {
      const created = await createActiveStaffViaApi();
      const newCode = nextEmployeeCode('UPD');

      const res = await request(app.getHttpServer())
        .patch(`/api/v1/staff/${created.staffId}`)
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .send({ employeeCode: newCode })
        .expect(200);

      expect(res.body.employeeCode).toBe(newCode);
    });
  });

  describe('Lifecycle Transitions & Employment Dates', () => {
    it('suspends active staff and reactivates suspended staff', async () => {
      const created = await createActiveStaffViaApi();

      const suspended = await request(app.getHttpServer())
        .patch(`/api/v1/staff/${created.staffId}/suspend`)
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .expect(200);
      expect(suspended.body.status).toBe(StaffStatus.suspended);

      const activated = await request(app.getHttpServer())
        .patch(`/api/v1/staff/${created.staffId}/activate`)
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .expect(200);
      expect(activated.body.status).toBe(StaffStatus.active);
    });

    it('rejects termination dates before hiredAt or in the future', async () => {
      const created = await createActiveStaffViaApi('2026-12-01');

      await request(app.getHttpServer())
        .patch(`/api/v1/staff/${created.staffId}/terminate`)
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .send({ terminatedAt: '2026-11-01' })
        .expect(400);

      await request(app.getHttpServer())
        .patch(`/api/v1/staff/${created.staffId}/terminate`)
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .send({ terminatedAt: '2099-01-01' })
        .expect(400);
    });

    it('terminates staff without deleting history and blocks further updates or activation', async () => {
      const created = await createActiveStaffViaApi('2026-12-01');

      const terminated = await request(app.getHttpServer())
        .patch(`/api/v1/staff/${created.staffId}/terminate`)
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .send({ terminatedAt: '2026-12-10' })
        .expect(200);

      expect(terminated.body.status).toBe(StaffStatus.terminated);
      expect(terminated.body.terminatedAt).toBeTruthy();

      await request(app.getHttpServer())
        .patch(`/api/v1/staff/${created.staffId}`)
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .send({ employeeCode: nextEmployeeCode('NOPE') })
        .expect(400);

      await request(app.getHttpServer())
        .patch(`/api/v1/staff/${created.staffId}/activate`)
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .expect(400);

      const persisted = await prisma.staff.findUnique({
        where: { id: created.staffId },
      });
      expect(persisted?.status).toBe(StaffStatus.terminated);
    });

    it('handles concurrent terminate and activate atomically in PostgreSQL', async () => {
      const created = await createActiveStaffViaApi('2026-12-01');

      await request(app.getHttpServer())
        .patch(`/api/v1/staff/${created.staffId}/suspend`)
        .set('Authorization', `Bearer ${chainAdminToken}`)
        .expect(200);

      const [terminateRes, activateRes] = await Promise.all([
        request(app.getHttpServer())
          .patch(`/api/v1/staff/${created.staffId}/terminate`)
          .set('Authorization', `Bearer ${chainAdminToken}`)
          .send({ terminatedAt: '2026-12-10' }),
        request(app.getHttpServer())
          .patch(`/api/v1/staff/${created.staffId}/activate`)
          .set('Authorization', `Bearer ${chainAdminToken}`),
      ]);

      const statuses = [terminateRes.status, activateRes.status].sort(
        (a, b) => a - b,
      );
      expect(
        (statuses[0] === 200 && statuses[1] === 400) ||
          (statuses[0] === 200 && statuses[1] === 200),
      ).toBe(true);

      const finalStaff = await prisma.staff.findUnique({
        where: { id: created.staffId },
      });
      expect(finalStaff?.status).toBe(StaffStatus.terminated);
    });
  });
});
