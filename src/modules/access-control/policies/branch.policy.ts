import { Policy } from '@nestjs/authorization';
import type { AuthUser } from '../../auth/auth.service.js';
import { AccessContextService } from '../access-context.service.js';
import { hasRoleAtBranch } from '../access-context.js';
import { PERMISSIONS } from '../permissions.js';

@Policy()
export class BranchPolicy {
  constructor(private readonly access: AccessContextService) {}

  /** Any active staff role at the branch (or chain admin). */
  async member(user: AuthUser | null, branchId: string): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    return hasRoleAtBranch(ctx, branchId, PERMISSIONS.branchMember);
  }
}
