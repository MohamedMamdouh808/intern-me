import { Policy } from '@nestjs/authorization';
import type { AuthUser } from '../../auth/auth.service.js';
import { AccessContextService } from '../access-context.service.js';
import { hasRole, hasRoleAtBranch } from '../access-context.js';
import { PERMISSIONS } from '../permissions.js';

export interface PrescriptionRef {
  branchId: string;
  uploadedBy: string;
  customerId: string | null;
}

@Policy()
export class PrescriptionPolicy {
  constructor(private readonly access: AccessContextService) {}

  /** Route-level check: the caller may approve prescriptions somewhere. */
  async reviewAny(user: AuthUser | null): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    return PERMISSIONS.prescriptionReview.some((role) => hasRole(ctx, role));
  }

  /** Uploader, the customer it belongs to, or reviewing staff of its branch. */
  async view(
    user: AuthUser | null,
    prescription: PrescriptionRef,
  ): Promise<boolean> {
    if (!user) return false;
    if (prescription.uploadedBy === user.id) return true;
    if (prescription.customerId === user.id) return true;
    const ctx = await this.access.forUser(user);
    return hasRoleAtBranch(
      ctx,
      prescription.branchId,
      PERMISSIONS.prescriptionViewStaff,
    );
  }

  /** Approve or reject. Only pharmacists (and admins) of the prescription's branch. */
  async review(
    user: AuthUser | null,
    prescription: PrescriptionRef,
  ): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    return hasRoleAtBranch(
      ctx,
      prescription.branchId,
      PERMISSIONS.prescriptionReview,
    );
  }

  /** Staged upload for a counter sale at `branchId`. */
  async uploadAtBranch(
    user: AuthUser | null,
    branchId: string,
  ): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    return hasRoleAtBranch(ctx, branchId, PERMISSIONS.prescriptionUploadStaff);
  }
}
