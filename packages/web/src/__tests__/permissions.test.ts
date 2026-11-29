import { describe, expect, it } from 'vitest'
import {
  ADMIN_ROLES,
  ALL_ROLES,
  APPROVER_ROLES,
  AUDITOR_ROLES,
  READ_ALL_ROLES,
  canAccessRoute,
  navItemsForRole,
  resolveGuard,
  roleLabel,
} from '@/permissions'

const paths = (role?: string) => navItemsForRole(role).map((item) => item.path)

describe('navItemsForRole', () => {
  it('gives employees shared entries including scoped statistics', () => {
    expect(paths('employee')).toEqual([
      '/dashboard',
      '/expenses',
      '/statistics',
      '/ontology',
    ])
  })

  it('adds approvals for dept approvers and finance', () => {
    expect(paths('dept_approver')).toEqual([
      '/dashboard',
      '/expenses',
      '/approvals',
      '/statistics',
      '/ontology',
    ])
    expect(paths('finance')).toEqual([
      '/dashboard',
      '/expenses',
      '/approvals',
      '/statistics',
      '/ontology',
    ])
  })

  it('gives admins every entry', () => {
    expect(paths('admin')).toEqual([
      '/dashboard',
      '/expenses',
      '/approvals',
      '/statistics',
      '/ontology',
      '/audit',
      '/admin',
      '/admin/users',
      '/admin/departments',
      '/admin/mcp-keys',
      '/admin/backups',
      '/admin/messages',
      '/admin/reasoning-rules',
      '/admin/snapshots',
    ])
  })

  it('gives auditors read-only business views plus the audit log', () => {
    expect(paths('auditor')).toEqual([
      '/expenses',
      '/statistics',
      '/ontology',
      '/audit',
    ])
  })

  it('fails closed for unknown or missing roles', () => {
    expect(paths(undefined)).toEqual([])
    expect(paths('ghost')).toEqual([])
  })
})

describe('canAccessRoute', () => {
  it('treats a missing allowed list as unrestricted', () => {
    expect(canAccessRoute('employee', undefined)).toBe(true)
  })

  it('checks role membership', () => {
    expect(canAccessRoute('finance', ['finance', 'admin'])).toBe(true)
    expect(canAccessRoute('employee', ['finance', 'admin'])).toBe(false)
  })

  it('denies an empty role or empty allow-list', () => {
    expect(canAccessRoute(undefined, ['employee'])).toBe(false)
    expect(canAccessRoute('employee', [])).toBe(false)
  })
})

describe('roleLabel', () => {
  it('maps known roles to Chinese labels', () => {
    expect(roleLabel('employee')).toBe('员工')
    expect(roleLabel('dept_approver')).toBe('部门审批人')
    expect(roleLabel('finance')).toBe('财务')
    expect(roleLabel('admin')).toBe('系统管理员')
    expect(roleLabel('auditor')).toBe('审计员')
  })

  it('falls back for unknown or missing roles', () => {
    expect(roleLabel(undefined)).toBe('未知角色')
    expect(roleLabel('ghost')).toBe('ghost')
  })
})

describe('resolveGuard', () => {
  it('redirects anonymous users on protected routes to login', () => {
    expect(resolveGuard({ isLoggedIn: false, meta: {} })).toBe('login')
  })

  it('allows anonymous users onto guest routes', () => {
    expect(
      resolveGuard({ isLoggedIn: false, meta: { guest: true } })
    ).toBe('allow')
  })

  it('sends logged-in users away from guest pages', () => {
    expect(
      resolveGuard({ isLoggedIn: true, role: 'employee', meta: { guest: true } })
    ).toBe('dashboard')
  })

  it('allows employees into the scoped statistics view', () => {
    expect(
      resolveGuard({
        isLoggedIn: true,
        role: 'employee',
        meta: { allowedRoles: ALL_ROLES },
      })
    ).toBe('allow')
  })

  it('allows every known role into scoped statistics', () => {
    for (const role of ALL_ROLES) {
      expect(
        resolveGuard({ isLoggedIn: true, role, meta: { allowedRoles: ALL_ROLES } })
      ).toBe('allow')
    }
  })

  it('lets an auditor read business views and the audit log', () => {
    expect(
      resolveGuard({ isLoggedIn: true, role: 'auditor', meta: { allowedRoles: READ_ALL_ROLES } })
    ).toBe('allow')
    expect(
      resolveGuard({ isLoggedIn: true, role: 'auditor', meta: { allowedRoles: AUDITOR_ROLES } })
    ).toBe('allow')
  })

  it('keeps auditors out of dashboard-only and admin routes', () => {
    expect(
      resolveGuard({ isLoggedIn: true, role: 'auditor', meta: { allowedRoles: ALL_ROLES } })
    ).toBe('forbidden')
    expect(
      resolveGuard({ isLoggedIn: true, role: 'auditor', meta: { allowedRoles: ADMIN_ROLES } })
    ).toBe('forbidden')
  })

  it('fails closed for a ghost role on a restricted route', () => {
    expect(
      resolveGuard({ isLoggedIn: true, role: 'ghost', meta: { allowedRoles: ['admin'] } })
    ).toBe('forbidden')
  })

  it('forbids non-admins from admin routes', () => {
    expect(
      resolveGuard({
        isLoggedIn: true,
        role: 'finance',
        meta: { allowedRoles: ADMIN_ROLES },
      })
    ).toBe('forbidden')
  })

  it('fail-closes unknown roles on restricted routes', () => {
    expect(
      resolveGuard({
        isLoggedIn: true,
        role: undefined,
        meta: { allowedRoles: ['admin'] },
      })
    ).toBe('forbidden')
  })

  it('allows finance into approvals', () => {
    expect(
      resolveGuard({
        isLoggedIn: true,
        role: 'finance',
        meta: { allowedRoles: APPROVER_ROLES },
      })
    ).toBe('allow')
  })

  it('keeps requiresAdmin compatibility', () => {
    expect(
      resolveGuard({ isLoggedIn: true, role: 'finance', meta: { requiresAdmin: true } })
    ).toBe('forbidden')
    expect(
      resolveGuard({ isLoggedIn: true, role: 'admin', meta: { requiresAdmin: true } })
    ).toBe('allow')
  })
})
