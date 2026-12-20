import { Navigate, NavLink, Outlet } from 'react-router-dom';
import { useMe, useLogout } from '@/hooks/useAuth';
import { QueryState } from '@/components/QueryState';
import { hasSession } from '@/lib/authStorage';

const navLinkClass = ({ isActive }: { isActive: boolean }) => (isActive ? 'active' : undefined);

export function ProtectedLayout() {
  const signedIn = hasSession();
  const meQuery = useMe(signedIn);
  const logout = useLogout();

  if (!signedIn) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <h1>Beauty Admin</h1>
        <nav>
          <NavLink to="/" end className={navLinkClass}>
            Dashboard
          </NavLink>
          <NavLink to="/product-categories" className={navLinkClass}>
            Product categories
          </NavLink>
          <NavLink to="/products" className={navLinkClass}>
            Products
          </NavLink>
          <NavLink to="/services" className={navLinkClass}>
            Services
          </NavLink>
          <NavLink to="/orders" className={navLinkClass}>
            Orders
          </NavLink>
          <NavLink to="/reviews" className={navLinkClass}>
            Reviews
          </NavLink>
          <NavLink to="/returns" className={navLinkClass}>
            Returns
          </NavLink>
          <NavLink to="/bookings" className={navLinkClass}>
            Bookings
          </NavLink>
          <NavLink to="/bookings/today" className={navLinkClass}>
            Today&apos;s bookings
          </NavLink>
          <NavLink to="/customers" className={navLinkClass}>
            Customers
          </NavLink>
          <NavLink to="/coupons" className={navLinkClass}>
            Coupons
          </NavLink>
          <NavLink to="/payment-issues" className={navLinkClass}>
            Payment issues
          </NavLink>
          <NavLink to="/content-settings" className={navLinkClass}>
            Content &amp; Settings
          </NavLink>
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
          <Outlet />
        </QueryState>
      </main>
    </div>
  );
}
