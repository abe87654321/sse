import { UserRole } from '@sse/shared';

export interface Permission {
  canSubmit: boolean;
  canApprove: boolean;
  canFinalize: boolean;
  canExport: boolean;
  canManageUsers: boolean;
  canManageRules: boolean;
}

export const ROLE_PERMISSIONS: Record<UserRole, Permission> = {
  [UserRole.EMPLOYEE]: {
    canSubmit: true,
    canApprove: false,
    canFinalize: false,
    canExport: false,
    canManageUsers: false,
    canManageRules: false,
  },
  [UserRole.DEPT_APPROVER]: {
    canSubmit: true,
    canApprove: true,
    canFinalize: false,
    canExport: false,
    canManageUsers: false,
    canManageRules: false,
  },
  [UserRole.FINANCE]: {
    canSubmit: true,
    canApprove: false,
    canFinalize: true,
    canExport: true,
    canManageUsers: false,
    canManageRules: false,
  },
  [UserRole.ADMIN]: {
    canSubmit: true,
    canApprove: true,
    canFinalize: true,
    canExport: true,
    canManageUsers: true,
    canManageRules: true,
  },
  [UserRole.AUDITOR]: {
    canSubmit: false,
    canApprove: false,
    canFinalize: false,
    canExport: false,
    canManageUsers: false,
    canManageRules: false,
  },
};

export function getPermissions(role: UserRole): Permission {
  return ROLE_PERMISSIONS[role];
}

export function canViewReport(
  viewerRole: UserRole,
  viewerDept: string,
  ownerDept: string,
  ownerId: string,
  viewerId: string,
  viewerDepartments?: string[]
): boolean {
  if (viewerRole === UserRole.ADMIN || viewerRole === UserRole.FINANCE) return true;
  // Auditors are read-only reviewers: they may open any report, but writes and
  // sensitive receipt/invoice details stay gated elsewhere.
  if (viewerRole === UserRole.AUDITOR) return true;
  // When approver assignments are supplied they replace the single home
  // department: the approver sees the union of the departments they approve.
  // Only department approvers use this override; other roles keep their
  // normal rules (an employee with no assignments gets [] from the API
  // principal loader and must still see their own reports).
  if (viewerRole === UserRole.DEPT_APPROVER && viewerDepartments !== undefined) {
    if (ownerId && ownerId === viewerId) return true;
    return !!ownerDept && viewerDepartments.includes(ownerDept);
  }
  // An approver without a department must not match owners that also lack one.
  if (viewerRole === UserRole.DEPT_APPROVER) return !!viewerDept && viewerDept === ownerDept;
  return !!ownerId && ownerId === viewerId;
}

/**
 * Data scope for list/aggregate queries. Unlike ad-hoc role checks, unknown
 * roles fail closed (`deny`) instead of falling through to company-wide data.
 */
export type DataScope =
  | { kind: 'all' }
  | { kind: 'department'; department: string }
  | { kind: 'departments'; departments: string[] }
  | { kind: 'self'; userId: string }
  | { kind: 'deny' };

export function resolveDataScope(viewer: {
  role: string;
  userId: string;
  department?: string;
  approverDepartments?: string[];
}): DataScope {
  switch (viewer.role) {
    case UserRole.ADMIN:
    case UserRole.FINANCE:
    case UserRole.AUDITOR:
      return { kind: 'all' };
    case UserRole.DEPT_APPROVER:
      if (viewer.approverDepartments !== undefined) {
        return viewer.approverDepartments.length > 0
          ? { kind: 'departments', departments: viewer.approverDepartments }
          : { kind: 'deny' };
      }
      return viewer.department
        ? { kind: 'department', department: viewer.department }
        : { kind: 'deny' };
    case UserRole.EMPLOYEE:
      return viewer.userId ? { kind: 'self', userId: viewer.userId } : { kind: 'deny' };
    default:
      return { kind: 'deny' };
  }
}

/**
 * Write access to a report and its attachments. Department approvers are
 * read-only for other people's reports; they may still write their own.
 */
export function canWriteReport(
  viewerRole: UserRole,
  viewerId: string,
  ownerId: string
): boolean {
  if (viewerRole === UserRole.ADMIN || viewerRole === UserRole.FINANCE) return true;
  // Read-only auditor never writes, including their own draft reports.
  if (viewerRole === UserRole.AUDITOR) return false;
  return !!viewerId && viewerId === ownerId;
}
