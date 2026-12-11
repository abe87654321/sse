import { getPermissions, canViewReport, canWriteReport, resolveDataScope } from '../rbac';
import { UserRole } from '@sse/shared';

describe('RBAC', () => {
  it('employee can submit but not approve', () => {
    const p = getPermissions(UserRole.EMPLOYEE);
    expect(p.canSubmit).toBe(true);
    expect(p.canApprove).toBe(false);
  });

  it('dept approver can see own department reports', () => {
    expect(canViewReport(UserRole.DEPT_APPROVER, 'tech', 'tech', 'u1', 'u2')).toBe(true);
  });

  it('dept approver cannot see other department reports', () => {
    expect(canViewReport(UserRole.DEPT_APPROVER, 'tech', 'sales', 'u1', 'u2')).toBe(false);
  });

  it('finance can see all', () => {
    expect(canViewReport(UserRole.FINANCE, 'finance', 'tech', 'u1', 'u2')).toBe(true);
  });

  it('employee can only see own', () => {
    expect(canViewReport(UserRole.EMPLOYEE, 'tech', 'tech', 'same_id', 'same_id')).toBe(true);
    expect(canViewReport(UserRole.EMPLOYEE, 'tech', 'tech', 'u1', 'u2')).toBe(false);
  });

  it('auditor can read every report but never write one', () => {
    expect(canViewReport(UserRole.AUDITOR, 'audit', 'tech', 'u1', 'u2')).toBe(true);
    expect(canWriteReport(UserRole.AUDITOR, 'audit', 'audit')).toBe(false);
  });

  it('auditor has no write permissions', () => {
    const p = getPermissions(UserRole.AUDITOR);
    expect(p.canSubmit).toBe(false);
    expect(p.canApprove).toBe(false);
    expect(p.canFinalize).toBe(false);
    expect(p.canExport).toBe(false);
    expect(p.canManageUsers).toBe(false);
    expect(p.canManageRules).toBe(false);
  });

  it('dept approver without a department cannot match a department-less owner', () => {
    expect(canViewReport(UserRole.DEPT_APPROVER, '', '', 'u1', 'u2')).toBe(false);
  });

  it('employee can still view own report when the principal carries an empty approverDepartments', () => {
    // The API principal loader returns [] (not undefined) for users without
    // approver assignments; the ownership check must not be bypassed by it.
    expect(canViewReport(UserRole.EMPLOYEE, 'tech', 'tech', 'u1', 'u1', [])).toBe(true);
  });

  it('employee cannot view another user report just because approverDepartments is present', () => {
    expect(canViewReport(UserRole.EMPLOYEE, 'tech', 'sales', 'u2', 'u1', [])).toBe(false);
    expect(canViewReport(UserRole.EMPLOYEE, 'tech', 'sales', 'u2', 'u1', ['tech'])).toBe(false);
  });

  it('department approver without assignments can still view own report', () => {
    expect(canViewReport(UserRole.DEPT_APPROVER, 'tech', 'tech', 'u1', 'u1', [])).toBe(true);
  });

  it('department approver without assignments cannot view other department reports', () => {
    expect(canViewReport(UserRole.DEPT_APPROVER, 'tech', 'sales', 'u2', 'u1', [])).toBe(false);
  });

  it('multi-department approver sees the union of assigned departments', () => {
    expect(
      canViewReport(UserRole.DEPT_APPROVER, 'tech', 'sales', 'u1', 'u2', ['sales', 'ops'])
    ).toBe(true);
    expect(
      canViewReport(UserRole.DEPT_APPROVER, 'tech', 'tech', 'u1', 'u2', ['sales'])
    ).toBe(false);
  });

  it('employee cannot view a report with an empty owner id', () => {
    expect(canViewReport(UserRole.EMPLOYEE, 'tech', 'tech', '', '')).toBe(false);
  });

  describe('resolveDataScope', () => {
    it('grants full scope to admin and finance', () => {
      expect(resolveDataScope({ role: UserRole.ADMIN, userId: 'u1', department: 'x' })).toEqual({ kind: 'all' });
      expect(resolveDataScope({ role: UserRole.FINANCE, userId: 'u1' })).toEqual({ kind: 'all' });
    });

    it('grants full read scope to the auditor', () => {
      expect(resolveDataScope({ role: UserRole.AUDITOR, userId: 'u1' })).toEqual({ kind: 'all' });
    });

    it('scopes a department approver to their department', () => {
      expect(resolveDataScope({ role: UserRole.DEPT_APPROVER, userId: 'u1', department: 'tech' }))
        .toEqual({ kind: 'department', department: 'tech' });
    });

    it('fails closed for a department approver without a department', () => {
      expect(resolveDataScope({ role: UserRole.DEPT_APPROVER, userId: 'u1', department: '' }))
        .toEqual({ kind: 'deny' });
    });

    it('scopes a multi-department approver to their assigned departments', () => {
      expect(
        resolveDataScope({
          role: UserRole.DEPT_APPROVER,
          userId: 'u1',
          department: 'tech',
          approverDepartments: ['sales', 'ops'],
        })
      ).toEqual({ kind: 'departments', departments: ['sales', 'ops'] });
    });

    it('fails closed when assignments are supplied but empty', () => {
      expect(
        resolveDataScope({
          role: UserRole.DEPT_APPROVER,
          userId: 'u1',
          department: 'tech',
          approverDepartments: [],
        })
      ).toEqual({ kind: 'deny' });
    });

    it('scopes an employee to themselves', () => {
      expect(resolveDataScope({ role: UserRole.EMPLOYEE, userId: 'u1' }))
        .toEqual({ kind: 'self', userId: 'u1' });
    });

    it('fails closed for unknown or missing roles', () => {
      expect(resolveDataScope({ role: 'employee ', userId: 'u1' })).toEqual({ kind: 'deny' });
      expect(resolveDataScope({ role: 'unknown', userId: 'u1', department: 'tech' })).toEqual({ kind: 'deny' });
      expect(resolveDataScope({ role: '', userId: 'u1' })).toEqual({ kind: 'deny' });
    });
  });

  describe('canWriteReport', () => {
    it('allows admin and finance on any report', () => {
      expect(canWriteReport(UserRole.ADMIN, 'admin', 'owner')).toBe(true);
      expect(canWriteReport(UserRole.FINANCE, 'fin', 'owner')).toBe(true);
    });

    it('allows the owner but not another user', () => {
      expect(canWriteReport(UserRole.EMPLOYEE, 'owner', 'owner')).toBe(true);
      expect(canWriteReport(UserRole.EMPLOYEE, 'other', 'owner')).toBe(false);
    });

    it('does not let a department approver write another user\'s report', () => {
      expect(canWriteReport(UserRole.DEPT_APPROVER, 'approver', 'owner')).toBe(false);
    });
  });
});
