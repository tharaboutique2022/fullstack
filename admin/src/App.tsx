import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedLayout } from '@/layouts/ProtectedLayout';
import { LoginPage } from '@/pages/LoginPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { ProductCategoriesPage } from '@/pages/ProductCategoriesPage';
import { ProductsPage } from '@/pages/ProductsPage';
import { ServicesPage } from '@/pages/ServicesPage';
import { OrdersPage } from '@/pages/OrdersPage';
import { ReturnsPage } from '@/pages/ReturnsPage';
import { ReviewsPage } from '@/pages/ReviewsPage';
import { BookingsPage } from '@/pages/BookingsPage';
import { TodayBookingsPage } from '@/pages/TodayBookingsPage';
import { CustomersPage } from '@/pages/CustomersPage';
import { CouponsPage } from '@/pages/CouponsPage';
import { PaymentIssuesPage } from '@/pages/PaymentIssuesPage';
import { ContentSettingsPage } from '@/pages/ContentSettingsPage';
import { SentryTestPage } from '@/pages/SentryTestPage';
import { StaffPage } from '@/pages/StaffPage';
import { ActivityLogPage } from '@/pages/ActivityLogPage';
import { InventoryPage } from '@/pages/InventoryPage';
import { BannersPage } from '@/pages/BannersPage';
import { BroadcastPage } from '@/pages/BroadcastPage';
import { appEnv } from '@/lib/sentry';

export function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<ProtectedLayout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/product-categories" element={<ProductCategoriesPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/services" element={<ServicesPage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/returns" element={<ReturnsPage />} />
          <Route path="/reviews" element={<ReviewsPage />} />
          <Route path="/bookings" element={<BookingsPage />} />
          <Route path="/bookings/today" element={<TodayBookingsPage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/coupons" element={<CouponsPage />} />
          <Route path="/payment-issues" element={<PaymentIssuesPage />} />
          <Route path="/content-settings" element={<ContentSettingsPage />} />
          <Route path="/staff" element={<StaffPage />} />
          <Route path="/activity-log" element={<ActivityLogPage />} />
          <Route path="/inventory" element={<InventoryPage />} />
          <Route path="/banners" element={<BannersPage />} />
          <Route path="/broadcast" element={<BroadcastPage />} />
          {appEnv !== 'production' && <Route path="/sentry-test" element={<SentryTestPage />} />}
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
