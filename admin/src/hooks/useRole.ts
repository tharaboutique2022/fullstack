import type { UserRole } from '@ecomm/shared/api.types';
import { useMe } from '@/hooks/useAuth';

/** The signed-in role. The server enforces every rule; this only hides what would be refused. */
export function useRole() {
  const role: UserRole | undefined = useMe().data?.role;
  return {
    role,
    isOwner: role === 'owner',
    canManage: role === 'owner' || role === 'manager',
  };
}
