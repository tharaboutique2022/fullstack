import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import type { StaffRole } from '@ecomm/shared';
import { NAV } from '@/lib/nav';
import { useMe, useLogout } from '@/hooks/useAuth';
import { QueryState } from '@/components/QueryState';
import { hasSession } from '@/lib/authStorage';

const navLinkClass = ({ isActive }: { isActive: boolean }) => (isActive ? 'active' : undefined);

export function ProtectedLayout() {
  const signedIn = hasSession();
  const meQuery = useMe(signedIn);
  const logout = useLogout();
  const { pathname } = useLocation();
  const role = meQuery.data?.role;
  const page = NAV.find((item) => item.to === pathname);
  const blocked = Boolean(role && role !== 'user' && page && !page.roles.includes(role));

  if (!signedIn) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <h1>Beauty Admin</h1>
        <nav>
          {NAV.filter((item) => role && item.roles.includes(role as StaffRole)).map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === '/' || item.to === '/bookings'} className={navLinkClass}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <button className="btn btn-secondary" style={{ marginTop: 24 }} onClick={logout}>
          Logout
        </button>
      </aside>
      <main className="main">
        <QueryState
          isLoading={meQuery.isPending && !meQuery.data}
          isError={meQuery.isError}
          error={meQuery.error}
        >
          {role === 'user' ? (
            <div className="error-box">This account has no access to the admin panel.</div>
          ) : blocked ? (
            <Navigate to={role === 'staff' ? '/orders' : '/'} replace />
          ) : (
            <Outlet />
          )}
        </QueryState>
      </main>
    </div>
  );
}
