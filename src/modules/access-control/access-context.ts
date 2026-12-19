import type {
  StaffRoleEnum,
  StaffStatus,
} from '../../generated/prisma/client.js';

export type RoleName = StaffRoleEnum;

/** One row of staff_roles. `branchId === null` means chain-wide (admin only). */
export interface RoleAssignment {
  role: RoleName;
  branchId: string | null;
}

/**
 * Who the caller is, derived server-side from the database on every request.
 * Never built from request bodies, query strings, path params or token claims
 * other than the user id.
 */
export interface AccessContext {
  userId: string;
  /** True only when the user record exists and is active. */
  userActive: boolean;
  /** True only when the user has a staff record, status 'active' and is not terminated. */
  employmentActive: boolean;
  /** Empty unless userActive && employmentActive. */
  assignments: readonly RoleAssignment[];
}

export type BranchScope =
  { kind: 'all' } | { kind: 'branches'; branchIds: readonly string[] };

export function isEmploymentActive(
  staff: { status: StaffStatus; terminatedAt: Date | null } | null,
  now: Date = new Date(),
): boolean {
  if (!staff) return false;
  if (staff.status !== 'active') return false;
  if (staff.terminatedAt && staff.terminatedAt.getTime() <= now.getTime()) {
    return false;
  }
  return true;
}

/** A chain-wide assignment is honoured for admin only, even if the DB check were missing. */
function covers(assignment: RoleAssignment, branchId: string): boolean {
  if (assignment.branchId === null) return assignment.role === 'admin';
  return assignment.branchId === branchId;
}

/** True when the user holds one of `roles` at `branchId` (or is a chain admin). */
export function hasRoleAtBranch(
  ctx: AccessContext,
  branchId: string,
  roles: readonly RoleName[],
): boolean {
  if (!ctx.userActive || !ctx.employmentActive) return false;
  return ctx.assignments.some(
    (a) => roles.includes(a.role) && covers(a, branchId),
  );
}

/** Which branches the user may act in with any of `roles`. */
export function branchScopeFor(
  ctx: AccessContext,
  roles: readonly RoleName[],
): BranchScope {
  const none: BranchScope = { kind: 'branches', branchIds: [] };
  if (!ctx.userActive || !ctx.employmentActive) return none;

  const matching = ctx.assignments.filter((a) => roles.includes(a.role));
  if (matching.some((a) => a.branchId === null && a.role === 'admin')) {
    return { kind: 'all' };
  }
  const ids = [
    ...new Set(
      matching.flatMap((a) => (a.branchId === null ? [] : [a.branchId])),
    ),
  ];
  return { kind: 'branches', branchIds: ids };
}

export function hasRole(ctx: AccessContext, role: RoleName): boolean {
  return (
    ctx.userActive &&
    ctx.employmentActive &&
    ctx.assignments.some((a) => a.role === role)
  );
}

export function isChainAdmin(ctx: AccessContext): boolean {
  return (
    ctx.userActive &&
    ctx.employmentActive &&
    ctx.assignments.some((a) => a.role === 'admin' && a.branchId === null)
  );
}
