import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../../Database/prisma.service.js';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { StaffRoleEnum, StaffStatus } from '../../generated/prisma/enums.js';

interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    fullName: string;
    phone: string;
    active: boolean;
  };
  staff?: {
    id: string;
    userId: string;
    employeeCode: string;
    status: StaffStatus;
    staffRoles: { role: StaffRoleEnum; branchId: string | null }[];
  };
}

@Injectable()
export class ActiveStaffGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const userId = request.user?.id;

    if (!userId) {
      throw new ForbiddenException('Authenticated user is required');
    }

    const staff = await this.prisma.staff.findUnique({
      where: { userId },
      include: {
        staffRoles: {
          select: { role: true, branchId: true },
        },
      },
    });

    if (!staff) {
      throw new ForbiddenException('Staff account is required');
    }

    if (
      staff.status === StaffStatus.suspended ||
      staff.status === StaffStatus.terminated
    ) {
      throw new ForbiddenException(
        'Staff account is not allowed to perform this action',
      );
    }

    const isAdmin = staff.staffRoles.some(
      (r) => r.role === StaffRoleEnum.admin && r.branchId === null,
    );
    if (!isAdmin) {
      throw new ForbiddenException('Admin role is required');
    }

    request.staff = staff;
    return true;
  }
}
