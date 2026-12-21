import type { UserRole } from './api.types';

export type StaffRole = Exclude<UserRole, 'user'>;

export const STAFF_ROLES: StaffRole[] = ['owner', 'manager', 'staff'];

/** A manager may refund up to this many rupees in one action; above it only the owner may. */
export const MANAGER_REFUND_LIMIT = 5000;

export function isStaffRole(role: UserRole | undefined | null): role is StaffRole {
  return Boolean(role) && role !== 'user';
}

/** Why a password is too weak for a staff account, or null when it is strong enough. */
export function staffPasswordProblem(password: string): string | null {
  if (password.length < 12) return 'Staff passwords need at least 12 characters';
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    return 'Staff passwords need an upper-case letter, a lower-case letter, a digit and a symbol';
  }
  return null;
}
