import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../Database/prisma.service.js';
import {
  AssignStaffRoleDto,
  CreateStaffDto,
  ListStaffQueryDto,
  StaffRoleSummaryDto,
  UpdateStaffDto,
} from './staff.validation.js';
import {
  Prisma,
  StaffRoleEnum,
  StaffStatus,
} from '../../generated/prisma/client.js';
import { createPaginatedResponse } from '../../common/dto/paginated-response.dto.js';
import type { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';

const usableChainAdmin: Prisma.StaffRoleWhereInput = {
  role: StaffRoleEnum.admin,
  branchId: null,
  staff: { status: StaffStatus.active, user: { active: true } },
};

const roleSummary = {
  id: true,
  staffId: true,
  role: true,
  branchId: true,
} satisfies Prisma.StaffRoleSelect;

@Injectable()
export class StaffService {
  constructor(private readonly prisma: PrismaService) {}

  private toUtcDateOnly(value: Date | string): Date {
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('Invalid date');
    }
    return new Date(
      Date.UTC(
        parsed.getUTCFullYear(),
        parsed.getUTCMonth(),
        parsed.getUTCDate(),
      ),
    );
  }

  private handleUniqueConstraintError(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const target = (error.meta?.target as string[] | undefined) ?? [];
      const isEmployeeCode =
        target.includes('employee_code') || target.includes('employeeCode');

      throw new ConflictException(
        isEmployeeCode
          ? 'Employee code already exists'
          : 'User is already linked to a staff record',
      );
    }
    throw error;
  }

  async create(dto: CreateStaffDto) {
    const existingUser = await this.prisma.user.findUnique({
      where: { id: dto.userId },
    });

    if (!existingUser) {
      throw new NotFoundException(`User not found by ID : ${dto.userId}`);
    }

    try {
      return await this.prisma.staff.create({
        data: {
          userId: dto.userId,
          employeeCode: dto.employeeCode,
          hiredAt: dto.hiredAt
            ? this.toUtcDateOnly(dto.hiredAt)
            : this.toUtcDateOnly(new Date()),
        },
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              phone: true,
              active: true,
              createdAt: true,
            },
          },
        },
      });
    } catch (error: unknown) {
      this.handleUniqueConstraintError(error);
    }
  }

  async findAll(query: ListStaffQueryDto) {
    const { limit, skip, search, status } = query;
    const where: Prisma.StaffWhereInput = {};
    if (status) {
      where.status = status;
    }

    if (search) {
      where.OR = [
        { employeeCode: { contains: search, mode: 'insensitive' } },
        { user: { fullName: { contains: search, mode: 'insensitive' } } },
        { user: { phone: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.staff.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              phone: true,
              active: true,
              createdAt: true,
            },
          },
        },
      }),
      this.prisma.staff.count({ where }),
    ]);

    return createPaginatedResponse(items, total, query);
  }

  async findOne(id: string) {
    const staff = await this.prisma.staff.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            active: true,
            createdAt: true,
          },
        },
        staffRoles: true,
      },
    });

    if (!staff) {
      throw new NotFoundException(`Staff member not found by ID: ${id}`);
    }

    return staff;
  }

  async assignRole(
    actorUserId: string,
    staffId: string,
    { role, branchId }: AssignStaffRoleDto,
  ): Promise<StaffRoleSummaryDto> {
    try {
      return await this.withStaffRoleWrite(async (tx) => {
        await this.requireActiveChainAdmin(tx, actorUserId);
        const staff = await this.findStaffForRoles(tx, staffId);
        if (
          staff.status === StaffStatus.suspended ||
          staff.status === StaffStatus.terminated
        ) {
          throw new BadRequestException(
            'Cannot assign a role to suspended or terminated staff',
          );
        }
        if (
          branchId !== null &&
          !(await tx.branch.findUnique({
            where: { id: branchId },
            select: { id: true },
          }))
        ) {
          throw new NotFoundException('Branch not found');
        }
        return tx.staffRole.create({
          data: { staffId, branchId, role },
          select: roleSummary,
        });
      });
    } catch (error: unknown) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
          throw new ConflictException('Staff role assignment already exists');
        }
        if (error.code === 'P2003') {
          throw new NotFoundException('Staff member or branch not found');
        }
      }
      throw error;
    }
  }

  async listRoles(
    actorUserId: string,
    staffId: string,
    query: PaginationQueryDto,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.requireActiveChainAdmin(tx, actorUserId);
        await this.findStaffForRoles(tx, staffId);
        const where = { staffId };
        const [roles, total] = await Promise.all([
          tx.staffRole.findMany({
            where,
            select: roleSummary,
            skip: query.skip,
            take: query.limit,
            orderBy: { id: 'asc' },
          }),
          tx.staffRole.count({ where }),
        ]);
        return createPaginatedResponse(roles, total, query);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async removeRole(
    actorUserId: string,
    staffId: string,
    roleId: string,
  ): Promise<void> {
    await this.withStaffRoleWrite(async (tx) => {
      await this.requireActiveChainAdmin(tx, actorUserId);
      const wasUsable = await tx.staffRole.findFirst({
        where: { ...usableChainAdmin, id: roleId, staffId },
        select: { id: true },
      });
      const { count } = await tx.staffRole.deleteMany({
        where: { id: roleId, staffId },
      });
      if (count === 0) {
        throw new NotFoundException('Staff role assignment not found');
      }
      if (wasUsable) {
        await this.ensureUsableChainAdminRemains(tx);
      }
    });
  }

  private async findStaffForRoles(
    tx: Prisma.TransactionClient,
    staffId: string,
  ) {
    const staff = await tx.staff.findUnique({
      where: { id: staffId },
      select: { status: true },
    });
    if (!staff) {
      throw new NotFoundException(`Staff member not found by ID: ${staffId}`);
    }
    return staff;
  }

  private async requireActiveChainAdmin(
    tx: Prisma.TransactionClient,
    userId: string,
  ) {
    const assignment = await tx.staffRole.findFirst({
      where: { AND: [usableChainAdmin, { staff: { userId } }] },
      select: { id: true },
    });
    if (!assignment) {
      throw new ForbiddenException('An active chain admin is required');
    }
  }

  private async ensureUsableChainAdminRemains(tx: Prisma.TransactionClient) {
    const remaining = await tx.staffRole.findFirst({
      where: usableChainAdmin,
      select: { id: true },
    });
    if (!remaining) {
      throw new ConflictException(
        'The last usable chain admin must be retained',
      );
    }
  }

  private withStaffRoleWrite<T>(
    write: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        // Serialize role mutations with staff deactivation. After waiting for the
        // lock, ReadCommitted queries see the previous transaction's changes.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(50417, 8)`;
        return write(tx);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  private deactivateStaff(id: string, update: Prisma.StaffUpdateManyArgs) {
    return this.withStaffRoleWrite(async (tx) => {
      const wasUsable = await tx.staffRole.findFirst({
        where: { ...usableChainAdmin, staffId: id },
        select: { id: true },
      });
      const result = await tx.staff.updateMany(update);
      if (result.count > 0 && wasUsable) {
        await this.ensureUsableChainAdminRemains(tx);
      }
      return result;
    });
  }

  async update(id: string, dto: UpdateStaffDto) {
    const { employeeCode, hiredAt } = dto;
    try {
      const { count } = await this.prisma.staff.updateMany({
        where: { id, status: { not: StaffStatus.terminated } },
        data: {
          employeeCode,
          hiredAt: hiredAt ? this.toUtcDateOnly(hiredAt) : undefined,
        },
      });

      if (count === 0) {
        const existingStaff = await this.prisma.staff.findUnique({
          where: { id },
        });
        if (!existingStaff) {
          throw new NotFoundException(`Staff member not found by ID: ${id}`);
        }
        throw new BadRequestException(
          'Cannot update a terminated staff member',
        );
      }
      return await this.findOne(id);
    } catch (error: unknown) {
      this.handleUniqueConstraintError(error);
    }
  }

  async suspend(id: string) {
    const { count } = await this.deactivateStaff(id, {
      where: {
        id,
        status: { notIn: [StaffStatus.terminated, StaffStatus.suspended] },
      },
      data: {
        status: StaffStatus.suspended,
      },
    });

    if (count === 0) {
      const existingStaff = await this.prisma.staff.findUnique({
        where: { id },
      });
      if (!existingStaff) {
        throw new NotFoundException(`Staff member not found by ID: ${id}`);
      }
      if (existingStaff.status === StaffStatus.terminated) {
        throw new BadRequestException(
          'Cannot suspend a terminated staff member',
        );
      }
      throw new BadRequestException('Staff member is already suspended');
    }

    return this.findOne(id);
  }

  async activate(id: string) {
    const { count } = await this.prisma.staff.updateMany({
      where: {
        id,
        status: StaffStatus.suspended,
      },
      data: {
        status: StaffStatus.active,
      },
    });

    if (count === 0) {
      const existingStaff = await this.prisma.staff.findUnique({
        where: { id },
      });
      if (!existingStaff) {
        throw new NotFoundException(`Staff member not found by ID: ${id}`);
      }
      throw new BadRequestException(
        'Only suspended staff members can be activated',
      );
    }

    return this.findOne(id);
  }

  async terminate(id: string, terminatedAt?: string) {
    const today = this.toUtcDateOnly(new Date());
    const terminationDate = terminatedAt
      ? this.toUtcDateOnly(terminatedAt)
      : today;

    if (terminationDate.getTime() > today.getTime()) {
      throw new BadRequestException('Termination date cannot be in the future');
    }

    const { count } = await this.deactivateStaff(id, {
      where: {
        id,
        status: { not: StaffStatus.terminated },
        hiredAt: { lte: terminationDate },
      },
      data: {
        status: StaffStatus.terminated,
        terminatedAt: terminationDate,
      },
    });

    if (count === 0) {
      const existingStaff = await this.prisma.staff.findUnique({
        where: { id },
      });
      if (!existingStaff) {
        throw new NotFoundException(`Staff member not found by ID: ${id}`);
      }
      if (existingStaff.status === StaffStatus.terminated) {
        throw new BadRequestException('Staff member is already terminated');
      }
      if (
        this.toUtcDateOnly(existingStaff.hiredAt).getTime() >
        terminationDate.getTime()
      ) {
        throw new BadRequestException(
          'Termination date cannot be before hired date',
        );
      }
      throw new BadRequestException('Unable to terminate staff member');
    }

    return this.findOne(id);
  }
}
