import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { addDaysToDateOnly, todayDateOnly } from '@ecomm/shared';
import { analyticsApi, type Grouping } from '@/api/analytics';
import { QueryState } from '@/components/QueryState';
import { RevenueChart } from '@/components/RevenueChart';

const rupees = (value: number) => `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function Delta({ now, before }: { now: number; before: number }) {
  if (!before) return <div className="muted">{now ? 'Nothing in the previous period' : 'No change'}</div>;
  const percent = Math.round(((now - before) / Math.abs(before)) * 100);
  return <div className="muted">{percent >= 0 ? '▲' : '▼'} {Math.abs(percent)}% vs previous period</div>;
}

function TopList({ title, head, rows }: { title: string; head: string[]; rows: Array<Array<string | number>> }) {
  return (
    <div className="card section-card">
      <h3>{title}</h3>
      {rows.length ? (
        <table>
          <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">Nothing in this period.</p>
      )}
    </div>
  );
}

export function DashboardPage() {
  const [to, setTo] = useState(todayDateOnly());
  const [from, setFrom] = useState(addDaysToDateOnly(todayDateOnly(), -29));
  const [group, setGroup] = useState<Grouping>('day');
  const query = useQuery({
    queryKey: ['analytics', from, to, group],
    queryFn: () => analyticsApi.get({ from, to, group }),
    enabled: Boolean(from && to),
    placeholderData: keepPreviousData,
  });
  const data = query.data;

  return (
    <>
      <div className="topbar">
        <div>
          <h2>Dashboard</h2>
          <p className="muted">Sales and bookings, in India time.</p>
        </div>
        <div className="toolbar">
          <input className="filter-select" type="date" aria-label="From" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          <input className="filter-select" type="date" aria-label="To" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          <select className="filter-select" aria-label="Group by" value={group} onChange={(e) => setGroup(e.target.value as Grouping)}>
            <option value="day">Daily</option>
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </select>
        </div>
      </div>

      <QueryState isLoading={query.isPending} isError={query.isError} error={query.error}>
        {data ? (
          <>
            <div className="grid">
              {([
                ['Revenue (after refunds)', rupees(data.summary.revenue), data.summary.revenue, data.previousSummary.revenue],
                ['Paid orders', data.summary.paidOrders, data.summary.paidOrders, data.previousSummary.paidOrders],
                ['Average order value', rupees(data.summary.averageOrderValue), data.summary.averageOrderValue, data.previousSummary.averageOrderValue],
                ['New customers', data.summary.newCustomers, data.summary.newCustomers, data.previousSummary.newCustomers],
                ['Refunded', rupees(data.summary.refunds), data.summary.refunds, data.previousSummary.refunds],
              ] as const).map(([label, shown, now, before]) => (
                <div className="card" key={label}>
                  <div className="muted">{label}</div>
                  <div className="stat">{shown}</div>
                  <Delta now={now} before={before} />
                </div>
              ))}
              <div className="card">
                <div className="muted">Bookings / no-show rate</div>
                <div className="stat">{data.bookings.total} / {data.bookings.noShowRate}%</div>
              </div>
              <div className="card">
                <div className="muted">Return rate</div>
                <div className="stat">{data.returns.rate}%</div>
                <div className="muted">{data.returns.returned} of {data.returns.delivered} delivered</div>
              </div>
            </div>

            <div className="card section-card">
              <h3>Revenue</h3>
              <RevenueChart points={data.series} />
              <details>
                <summary>View as table</summary>
                <table>
                  <thead><tr><th>Period</th><th>Revenue</th><th>Orders</th></tr></thead>
                  <tbody>
                    {data.series.map((p) => (
                      <tr key={p.period}><td>{p.period}</td><td>{rupees(p.revenue)}</td><td>{p.orders}</td></tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </div>

            <div className="grid">
              <TopList title="Orders by status" head={['Status', 'Orders']} rows={data.ordersByStatus.map((r) => [r.status, r.count])} />
              <TopList title="Top products" head={['Product', 'Sold', 'Sales']} rows={data.topProducts.map((r) => [r.name, r.quantity, rupees(r.amount)])} />
              <TopList title="Coupons used" head={['Code', 'Uses', 'Discount']} rows={data.coupons.map((r) => [r.code, r.uses, rupees(r.discount)])} />
              <TopList title="Bookings by provider" head={['Provider', 'Bookings']} rows={data.bookings.byProvider.map((r) => [r.name, r.count])} />
              <TopList title="Bookings by service" head={['Service', 'Bookings']} rows={data.bookings.byService.map((r) => [r.name, r.count])} />
            </div>
          </>
        ) : null}
      </QueryState>
    </>
  );
}
