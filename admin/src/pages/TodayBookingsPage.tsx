import { useTodayBookings } from '@/hooks/useOperations';
import { QueryState } from '@/components/QueryState';

export function TodayBookingsPage() {
  const query = useTodayBookings();
  const items = query.data?.items ?? [];

  return (
    <div>
      <div className="topbar">
        <h1>Today&apos;s bookings{query.data ? ` (${query.data.date})` : ''}</h1>
      </div>
      <QueryState
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error}
        isEmpty={!items.length}
        emptyMessage="No bookings today"
      >
        <div className="card">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Provider</th>
                <th>Service</th>
                <th>Customer</th>
                <th>Status</th>
                <th>Payment</th>
              </tr>
            </thead>
            <tbody>
              {items.map((booking) => (
                <tr key={booking.id}>
                  <td>{booking.bookingTime}</td>
                  <td>{booking.provider?.name}</td>
                  <td>{booking.package?.name}</td>
                  <td>{booking.user?.name}</td>
                  <td>{booking.status.replace('_', ' ')}</td>
                  <td>{booking.paymentStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </QueryState>
    </div>
  );
}
