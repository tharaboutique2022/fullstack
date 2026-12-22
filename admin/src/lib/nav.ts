import type { StaffRole } from '@ecomm/shared';

const ALL: StaffRole[] = ['owner', 'manager', 'staff'];
const MANAGE: StaffRole[] = ['owner', 'manager'];
const OWNER: StaffRole[] = ['owner'];

/** Sidebar entries and the roles that may open each page. */
export const NAV: Array<{ to: string; label: string; roles: StaffRole[] }> = [
  { to: '/', label: 'Dashboard', roles: MANAGE },
  { to: '/product-categories', label: 'Product categories', roles: MANAGE },
  { to: '/products', label: 'Products', roles: MANAGE },
  { to: '/services', label: 'Services', roles: MANAGE },
  { to: '/orders', label: 'Orders', roles: ALL },
  { to: '/inventory', label: 'Inventory', roles: ALL },
  { to: '/reviews', label: 'Reviews', roles: MANAGE },
  { to: '/returns', label: 'Returns', roles: MANAGE },
  { to: '/bookings', label: 'Bookings', roles: ALL },
  { to: '/bookings/today', label: "Today's bookings", roles: ALL },
  { to: '/customers', label: 'Customers', roles: MANAGE },
  { to: '/coupons', label: 'Coupons', roles: MANAGE },
  { to: '/banners', label: 'Banners', roles: MANAGE },
  { to: '/broadcast', label: 'Broadcast', roles: MANAGE },
  { to: '/payment-issues', label: 'Payment issues', roles: MANAGE },
  { to: '/content-settings', label: 'Content & Settings', roles: MANAGE },
  { to: '/staff', label: 'Staff', roles: OWNER },
  { to: '/activity-log', label: 'Activity log', roles: OWNER },
];
