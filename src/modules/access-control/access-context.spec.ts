import { describe, expect, it } from 'vitest';
import {
  branchScopeFor,
  hasRole,
  hasRoleAtBranch,
  isEmploymentActive,
  type AccessContext,
} from './access-context.js';
import { deliveryScope, orderScope, prescriptionScope } from './scopes.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const ctx = (
  assignments: AccessContext['assignments'],
  employmentActive = true,
  userActive = true,
): AccessContext => ({ userId: 'u1', userActive, employmentActive, assignments });

describe('isEmploymentActive', () => {
  const now = new Date('2026-12-08T00:00:00Z');
  it('requires a staff record', () => {
    expect(isEmploymentActive(null, now)).toBe(false);
  });
  it.each(['on_leave', 'suspended', 'terminated'] as const)(
    'rejects status %s',
    (status) => {
      expect(isEmploymentActive({ status, terminatedAt: null }, now)).toBe(
        false,
      );
    },
  );
  it('rejects a termination date in the past, accepts one in the future', () => {
    expect(
      isEmploymentActive(
        { status: 'active', terminatedAt: new Date('2026-12-01') },
        now,
      ),
    ).toBe(false);
    expect(
      isEmploymentActive(
        { status: 'active', terminatedAt: new Date('2027-01-01') },
        now,
      ),
    ).toBe(true);
  });
});

describe('hasRoleAtBranch', () => {
  it('grants a role only at its own branch', () => {
    const c = ctx([{ role: 'pharmacist', branchId: A }]);
    expect(hasRoleAtBranch(c, A, ['pharmacist'])).toBe(true);
    expect(hasRoleAtBranch(c, B, ['pharmacist'])).toBe(false);
  });
  it('does not mix roles across branches', () => {
    const c = ctx([
      { role: 'pharmacist', branchId: A },
      { role: 'cashier', branchId: B },
    ]);
    expect(hasRoleAtBranch(c, B, ['pharmacist'])).toBe(false);
    expect(hasRoleAtBranch(c, A, ['cashier'])).toBe(false);
  });
  it('lets only an admin hold a chain-wide (null branch) assignment', () => {
    expect(
      hasRoleAtBranch(ctx([{ role: 'admin', branchId: null }]), B, ['admin']),
    ).toBe(true);
    expect(
      hasRoleAtBranch(ctx([{ role: 'pharmacist', branchId: null }]), B, [
        'pharmacist',
      ]),
    ).toBe(false);
  });
  it('grants nothing when employment is not active', () => {
    const c = ctx([{ role: 'admin', branchId: null }], false);
    expect(hasRoleAtBranch(c, A, ['admin'])).toBe(false);
    expect(hasRole(c, 'admin')).toBe(false);
  });
});

describe('branchScopeFor', () => {
  it('is "all" for a chain admin and a de-duplicated list otherwise', () => {
    expect(
      branchScopeFor(ctx([{ role: 'admin', branchId: null }]), ['admin']),
    ).toEqual({
      kind: 'all',
    });
    expect(
      branchScopeFor(
        ctx([
          { role: 'pharmacist', branchId: A },
          { role: 'pharmacist', branchId: A },
          { role: 'cashier', branchId: B },
        ]),
        ['pharmacist'],
      ),
    ).toEqual({ kind: 'branches', branchIds: [A] });
  });
  it('is empty without active employment', () => {
    expect(
      branchScopeFor(ctx([{ role: 'admin', branchId: null }], false), [
        'admin',
      ]),
    ).toEqual({ kind: 'branches', branchIds: [] });
  });
});

describe('scopes', () => {
  it('a customer sees only their own orders', () => {
    expect(orderScope(ctx([], false))).toEqual({ OR: [{ customerId: 'u1' }] });
  });
  it('branch staff see own orders plus their branches', () => {
    expect(orderScope(ctx([{ role: 'pharmacist', branchId: A }]))).toEqual({
      OR: [{ customerId: 'u1' }, { branchId: { in: [A] } }],
    });
  });
  it('a cashier gets no extra order scope', () => {
    expect(orderScope(ctx([{ role: 'cashier', branchId: A }]))).toEqual({
      OR: [{ customerId: 'u1' }],
    });
  });
  it('a chain admin is unrestricted', () => {
    const admin = ctx([{ role: 'admin', branchId: null }]);
    expect(orderScope(admin)).toEqual({});
    expect(prescriptionScope(admin)).toEqual({});
    expect(deliveryScope(admin)).toEqual({});
  });
  it('a driver sees only deliveries assigned to them, inside their branch', () => {
    expect(
      deliveryScope(ctx([{ role: 'delivery_driver', branchId: A }])),
    ).toEqual({
      OR: [
        { order: { is: { customerId: 'u1' } } },
        { driverId: 'u1', order: { is: { branchId: { in: [A] } } } },
      ],
    });
  });

  it('scopes uploaded prescriptions to counter uploads (customerId null) while active at branch', () => {
    expect(
      prescriptionScope(ctx([{ role: 'cashier', branchId: A }])),
    ).toEqual({
      OR: [
        { customerId: 'u1' },
        { uploadedBy: 'u1', customerId: null, branchId: { in: [A] } },
      ],
    });
    expect(prescriptionScope(ctx([], false))).toEqual({
      OR: [{ customerId: 'u1' }],
    });
  });

  it('grants nothing when userActive is false', () => {
    const inactive = ctx([{ role: 'admin', branchId: null }], true, false);
    expect(hasRole(inactive, 'admin')).toBe(false);
    expect(hasRoleAtBranch(inactive, A, ['admin'])).toBe(false);
    expect(orderScope(inactive)).toEqual({ id: { in: [] } });
    expect(prescriptionScope(inactive)).toEqual({ id: { in: [] } });
    expect(deliveryScope(inactive)).toEqual({ id: { in: [] } });
  });
});
