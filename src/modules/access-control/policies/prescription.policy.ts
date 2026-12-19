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

  /** Uploader (while active upload staff at branch for counter uploads), customer, or reviewing staff of its branch. */
  async view(
    user: AuthUser | null,
    prescription: PrescriptionRef,
  ): Promise<boolean> {
    if (!user) return false;
    const ctx = await this.access.forUser(user);
    if (!ctx.userActive) return false;
    if (prescription.customerId === user.id) return true;
    if (
      hasRoleAtBranch(
        ctx,
        prescription.branchId,
        PERMISSIONS.prescriptionViewStaff,
      )
    ) {
      return true;
    }
    return (
      prescription.customerId === null &&
      prescription.uploadedBy === user.id &&
      hasRoleAtBranch(
        ctx,
        prescription.branchId,
        PERMISSIONS.prescriptionUploadStaff,
      )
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
