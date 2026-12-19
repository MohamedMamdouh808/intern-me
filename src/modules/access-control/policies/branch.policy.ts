import { Policy } from '@nestjs/authorization';
import type { AuthUser } from '../../auth/auth.service.js';
import { AccessContextService } from '../access-context.service.js';
import { hasRole, hasRoleAtBranch, isChainAdmin } from '../access-context.js';
import { PERMISSIONS } from '../permissions.js';

@Policy()
export class BranchPolicy {
  constructor(private readonly access: AccessContextService) {}

  /** Chain-wide admin (`role === 'admin'` with `branchId === null`). */
  async chainAdmin(user: AuthUser | null): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    return isChainAdmin(ctx);
  }

  /** Chain admin or branch manager (for route-level guard on GET /branches/:id). */
  async viewAny(user: AuthUser | null): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    return isChainAdmin(ctx) || hasRole(ctx, 'branch_manager');
  }

  /** Any active staff role at the branch (or chain admin). */
  async member(user: AuthUser | null, branchId: string): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    return hasRoleAtBranch(ctx, branchId, PERMISSIONS.branchMember);
  }
}
