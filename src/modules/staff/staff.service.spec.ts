import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../Database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { StaffRoleEnum, StaffStatus } from '../../generated/prisma/enums.js';
import { ActiveStaffGuard } from './active-staff.guard.js';
import { StaffService } from './staff.service.js';
import type { ListStaffQueryDto } from './staff.validation.js';

function createMockPrisma() {
  const models = {
    user: { findUnique: vi.fn() },
    staffRole: { findFirst: vi.fn() },
    staff: {
      create: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    $executeRaw: vi.fn().mockResolvedValue(0),
  };
  return {
    ...models,
    $transaction: <T>(run: (tx: typeof models) => Promise<T>) => run(models),
  };
}

describe('StaffService', () => {
  let service: StaffService;
  let prisma: ReturnType<typeof createMockPrisma>;

  beforeEach(() => {
    prisma = createMockPrisma();
    service = new StaffService(prisma as unknown as PrismaService);
  });

  // --- create ---

  it('creates staff linked 1-to-1 to an existing user', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1' });
    prisma.staff.create.mockResolvedValue({
      id: 'staff-1',
      userId: 'user-1',
      employeeCode: 'EMP-001',
      status: StaffStatus.active,
    });

    const result = await service.create({
      userId: 'user-1',
      employeeCode: 'EMP-001',
      hiredAt: '2026-12-01',
    });

    expect(result.employeeCode).toBe('EMP-001');
    expect(prisma.staff.create).toHaveBeenCalledOnce();
  });

  it('throws NotFoundException when user does not exist', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      service.create({ userId: 'missing-user', employeeCode: 'EMP-001' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('blocks duplicate employee codes with ConflictException', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-2' });
    prisma.staff.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: { target: ['employee_code'] },
      }),
    );

    await expect(
      service.create({ userId: 'user-2', employeeCode: 'EMP-001' }),
    ).rejects.toThrow(new ConflictException('Employee code already exists'));
  });

  it('blocks linking a user who already has a staff record', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1' });
    prisma.staff.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: { target: ['user_id'] },
      }),
    );

    await expect(
      service.create({ userId: 'user-1', employeeCode: 'EMP-002' }),
    ).rejects.toThrow(
      new ConflictException('User is already linked to a staff record'),
    );
  });

  // --- findAll & findOne ---

  it('lists staff with pagination', async () => {
    prisma.staff.findMany.mockResolvedValue([{ id: 'staff-1' }]);
    prisma.staff.count.mockResolvedValue(1);

    const result = await service.findAll({
      page: 1,
      limit: 20,
      skip: 0,
    } as ListStaffQueryDto);

    expect(result.data).toHaveLength(1);
    expect(result.meta.totalItems).toBe(1);
  });

  it('throws NotFoundException when staff member is not found', async () => {
    prisma.staff.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing-staff')).rejects.toThrow(
      NotFoundException,
    );
  });

  // --- update ---

  it('updates employeeCode for non-terminated staff', async () => {
    prisma.staff.updateMany.mockResolvedValue({ count: 1 });
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      employeeCode: 'EMP-009',
    });

    const result = await service.update('staff-1', { employeeCode: 'EMP-009' });

    expect(result.employeeCode).toBe('EMP-009');
    expect(prisma.staff.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'staff-1', status: { not: StaffStatus.terminated } },
      }),
    );
  });

  it('blocks updating a terminated staff member', async () => {
    prisma.staff.updateMany.mockResolvedValue({ count: 0 });
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      status: StaffStatus.terminated,
    });

    await expect(
      service.update('staff-1', { employeeCode: 'EMP-999' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('blocks duplicate employeeCode on update with ConflictException', async () => {
    prisma.staff.updateMany.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: { target: ['employee_code'] },
      }),
    );

    await expect(
      service.update('staff-1', { employeeCode: 'EMP-001' }),
    ).rejects.toThrow(ConflictException);
  });

  // --- suspend ---

  it('suspends active staff', async () => {
    prisma.staff.updateMany.mockResolvedValue({ count: 1 });
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      status: StaffStatus.suspended,
    });

    const result = await service.suspend('staff-1');

    expect(result.status).toBe(StaffStatus.suspended);
    expect(prisma.staff.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'staff-1',
        status: { notIn: [StaffStatus.terminated, StaffStatus.suspended] },
      },
      data: { status: StaffStatus.suspended },
    });
  });

  it('blocks suspending a terminated staff member', async () => {
    prisma.staff.updateMany.mockResolvedValue({ count: 0 });
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      status: StaffStatus.terminated,
    });

    await expect(service.suspend('staff-1')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('blocks suspending an already suspended staff member', async () => {
    prisma.staff.updateMany.mockResolvedValue({ count: 0 });
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      status: StaffStatus.suspended,
    });

    await expect(service.suspend('staff-1')).rejects.toThrow(
      BadRequestException,
    );
  });

  // --- activate ---

  it('activates a suspended staff member', async () => {
    prisma.staff.updateMany.mockResolvedValue({ count: 1 });
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      status: StaffStatus.active,
    });

    const result = await service.activate('staff-1');

    expect(result.status).toBe(StaffStatus.active);
    expect(prisma.staff.updateMany).toHaveBeenCalledWith({
      where: { id: 'staff-1', status: StaffStatus.suspended },
      data: { status: StaffStatus.active },
    });
  });

  it('blocks activating a staff member who is not suspended', async () => {
    prisma.staff.updateMany.mockResolvedValue({ count: 0 });
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      status: StaffStatus.terminated,
    });

    await expect(service.activate('staff-1')).rejects.toThrow(
      BadRequestException,
    );
  });

  // --- terminate ---

  it('terminates staff and sets terminatedAt without deleting history', async () => {
    prisma.staff.updateMany.mockResolvedValue({ count: 1 });
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      status: StaffStatus.terminated,
      terminatedAt: new Date('2026-12-10T00:00:00.000Z'),
    });

    const result = await service.terminate('staff-1', '2026-12-10');

    expect(result.status).toBe(StaffStatus.terminated);
    expect(result.terminatedAt).toBeInstanceOf(Date);
    expect(prisma.staff.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'staff-1',
        status: { not: StaffStatus.terminated },
        hiredAt: { lte: new Date('2026-12-10T00:00:00.000Z') },
      },
      data: {
        status: StaffStatus.terminated,
        terminatedAt: new Date('2026-12-10T00:00:00.000Z'),
      },
    });
  });

  it('blocks terminating an already terminated staff member', async () => {
    prisma.staff.updateMany.mockResolvedValue({ count: 0 });
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      status: StaffStatus.terminated,
      hiredAt: new Date('2026-01-01T00:00:00.000Z'),
    });

    await expect(service.terminate('staff-1')).rejects.toThrow(
      new BadRequestException('Staff member is already terminated'),
    );
  });

  it('blocks termination date before hiredAt', async () => {
    prisma.staff.updateMany.mockResolvedValue({ count: 0 });
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      status: StaffStatus.active,
      hiredAt: new Date('2026-12-10T00:00:00.000Z'),
    });

    await expect(service.terminate('staff-1', '2026-12-01')).rejects.toThrow(
      new BadRequestException('Termination date cannot be before hired date'),
    );
  });

  it('blocks future termination dates', async () => {
    await expect(service.terminate('staff-1', '2099-01-01')).rejects.toThrow(
      new BadRequestException('Termination date cannot be in the future'),
    );
    expect(prisma.staff.updateMany).not.toHaveBeenCalled();
  });
});

describe('ActiveStaffGuard', () => {
  let guard: ActiveStaffGuard;
  let prisma: ReturnType<typeof createMockPrisma>;

  function mockContext(userId?: string): ExecutionContext {
    const req = { user: userId ? { id: userId } : undefined };
    return {
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
  }

  beforeEach(() => {
    prisma = createMockPrisma();
    guard = new ActiveStaffGuard(
      prisma as unknown as PrismaService,
      new Reflector(),
    );
  });

  it('allows active admin staff', async () => {
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      userId: 'user-1',
      employeeCode: 'EMP-001',
      status: StaffStatus.active,
      staffRoles: [{ role: StaffRoleEnum.admin, branchId: null }],
    });

    await expect(guard.canActivate(mockContext('user-1'))).resolves.toBe(true);
  });

  it('blocks unauthenticated requests', async () => {
    await expect(guard.canActivate(mockContext())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('blocks customer accounts (users without a staff record)', async () => {
    prisma.staff.findUnique.mockResolvedValue(null);

    await expect(guard.canActivate(mockContext('customer-1'))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('blocks suspended staff from privileged operations', async () => {
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      userId: 'user-1',
      status: StaffStatus.suspended,
      staffRoles: [{ role: StaffRoleEnum.admin, branchId: null }],
    });

    await expect(guard.canActivate(mockContext('user-1'))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('blocks terminated staff from privileged operations', async () => {
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-1',
      userId: 'user-1',
      status: StaffStatus.terminated,
      staffRoles: [{ role: StaffRoleEnum.admin, branchId: null }],
    });

    await expect(guard.canActivate(mockContext('user-1'))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('blocks non-admin staff', async () => {
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-2',
      userId: 'user-2',
      status: StaffStatus.active,
      staffRoles: [{ role: StaffRoleEnum.cashier, branchId: null }],
    });

    await expect(guard.canActivate(mockContext('user-2'))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('blocks branch-scoped admin staff (branchId !== null)', async () => {
    prisma.staff.findUnique.mockResolvedValue({
      id: 'staff-3',
      userId: 'user-3',
      status: StaffStatus.active,
      staffRoles: [{ role: StaffRoleEnum.admin, branchId: 'branch-1' }],
    });

    await expect(guard.canActivate(mockContext('user-3'))).rejects.toThrow(
      ForbiddenException,
    );
  });
});
