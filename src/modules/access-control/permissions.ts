import type { RoleName } from './access-context.js';

/**
 * The single place that says which role may do what. Change a rule here and
 * every policy, scoped query and test follows.
 */
export const PERMISSIONS = {
  /** Read online orders of a branch. */
  orderViewStaff: ['admin', 'branch_manager', 'pharmacist', 'warehouse_keeper'],
  /** Approve / reject an online order. */
  orderReview: ['admin', 'branch_manager', 'pharmacist'],
  /** Cancel an order on behalf of a customer. */
  orderCancelStaff: ['admin', 'branch_manager'],
  /** Read prescriptions of a branch. */
  prescriptionViewStaff: ['admin', 'branch_manager', 'pharmacist'],
  /** Approve / reject a prescription. Cashiers are deliberately absent. */
  prescriptionReview: ['admin', 'pharmacist'],
  /** Upload a prescription image for a counter sale. */
  prescriptionUploadStaff: ['admin', 'branch_manager', 'pharmacist', 'cashier'],
  /** Read deliveries of a branch. */
  deliveryViewStaff: ['admin', 'branch_manager', 'warehouse_keeper'],
  /** Assign a driver to a delivery. */
  deliveryAssign: ['admin', 'branch_manager'],
  /** Any staff role at a branch (branch-level read access). */
  branchMember: [
    'admin',
    'branch_manager',
    'pharmacist',
    'cashier',
    'warehouse_keeper',
    'purchasing_officer',
    'delivery_driver',
  ],
} as const satisfies Record<string, readonly RoleName[]>;
