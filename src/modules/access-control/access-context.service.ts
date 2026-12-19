import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../Database/prisma.service.js';
import type { AuthUser } from '../auth/auth.service.js';
import {
  isEmploymentActive,
  type AccessContext,
  type RoleAssignment,
} from './access-context.js';

/**
 * Builds the caller's AccessContext from the database (staff status and
 * staff_roles). The only input is the authenticated user id, so nothing the
 * client sends can widen the scope.
 *
 * The result is memoised per request: `request.user` is one object per request,
 * so a WeakMap keyed on it gives "load once per request" with no request-scoped
 * providers and no cross-request caching (a role change applies on the next
 * request).
 */
@Injectable()
export class AccessContextService {
  private readonly perRequest = new WeakMap<object, Promise<AccessContext>>();

  constructor(private readonly prisma: PrismaService) {}

  forUser(user: AuthUser): Promise<AccessContext> {
    if (!user.active) {
      return Promise.resolve({
        userId: user.id,
        userActive: false,
        employmentActive: false,
        assignments: [],
      });
    }
    let pending = this.perRequest.get(user);
    if (!pending) {
      pending = this.load(user.id);
      this.perRequest.set(user, pending);
    }
    return pending;
  }

  /** For jobs and tests that have a user id but no request. Never cached. */
  forUserId(userId: string): Promise<AccessContext> {
    return this.load(userId);
  }

  private async load(userId: string): Promise<AccessContext> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        active: true,
        staff: {
          select: {
            status: true,
            terminatedAt: true,
            staffRoles: {
              select: {
                role: true,
                branchId: true,
                branch: { select: { active: true } },
              },
            },
          },
        },
      },
    });

    if (!user || !user.active) {
      return {
        userId,
        userActive: false,
        employmentActive: false,
        assignments: [],
      };
    }

    const staff = user.staff;
    if (!staff || !isEmploymentActive(staff)) {
      return {
        userId,
        userActive: true,
        employmentActive: false,
        assignments: [],
      };
    }

    const assignments: RoleAssignment[] = staff.staffRoles
      // A deactivated branch grants nothing; chain-wide rows have no branch.
      .filter((row) => row.branchId === null || row.branch?.active === true)
      .map((row) => ({ role: row.role, branchId: row.branchId }));

    return { userId, userActive: true, employmentActive: true, assignments };
  }
}
