import { Prisma } from '@prisma/client';
import { addDaysToDateOnly, appointmentStartsAt, parseDateOnly, toDateOnlyString } from '@ecomm/shared';
import { prisma } from '../../config/prisma';

export type Grouping = 'day' | 'week' | 'month';
export interface Range {
  from: string;
  to: string;
}

/** The UTC instant at which an India calendar day begins. */
const istMidnight = (day: string) => appointmentStartsAt(day, '00:00');

/** Columns are `timestamp` holding UTC: compare against a UTC wall-clock literal, whatever the session time zone. */
const utc = (date: Date) => Prisma.sql`${date.toISOString()}::timestamp`;

const within = (column: string, { from, to }: Range) =>
  Prisma.sql`${Prisma.raw(column)} >= ${utc(istMidnight(from))} AND ${Prisma.raw(column)} < ${utc(istMidnight(addDaysToDateOnly(to, 1)))}`;

/** Money received for an order, minus what went back. Full legacy refunds have no refunded_total. */
const NET = Prisma.sql`(CASE WHEN o.payment_status = 'refunded' AND o.refunded_total = 0 THEN 0 ELSE o.total_amount - o.refunded_total END)`;
const PAID = Prisma.sql`o.payment_status IN ('paid', 'refunded')`;
const PAID_AT = 'COALESCE(o.paid_at, o.created_at)';

export const dayCount = ({ from, to }: Range) =>
  Math.round((istMidnight(to).getTime() - istMidnight(from).getTime()) / 86_400_000) + 1;

export function previousRange(range: Range): Range {
  const days = dayCount(range);
  return { from: addDaysToDateOnly(range.from, -days), to: addDaysToDateOnly(range.from, -1) };
}

/** First day of the bucket a date belongs to (weeks start on Monday, like date_trunc). */
function bucketOf(day: string, group: Grouping): string {
  if (group === 'day') return day;
  const { year, month, day: date } = parseDateOnly(day);
  if (group === 'month') return toDateOnlyString({ year, month, day: 1 });
  const weekday = (new Date(Date.UTC(year, month - 1, date)).getUTCDay() + 6) % 7;
  return addDaysToDateOnly(day, -weekday);
}

async function summary(range: Range) {
  const [[money], newCustomers] = await Promise.all([
    prisma.$queryRaw<Array<{ orders: number; revenue: number; refunds: number }>>`
      SELECT COUNT(*)::int AS orders,
             COALESCE(SUM(${NET}), 0)::float8 AS revenue,
             COALESCE(SUM(o.total_amount - ${NET}), 0)::float8 AS refunds
      FROM orders o WHERE ${PAID} AND ${within(PAID_AT, range)}`,
    prisma.user.count({
      where: { role: 'user', createdAt: { gte: istMidnight(range.from), lt: istMidnight(addDaysToDateOnly(range.to, 1)) } },
    }),
  ]);
  return {
    revenue: money.revenue,
    refunds: money.refunds,
    paidOrders: money.orders,
    averageOrderValue: money.orders ? Math.round((money.revenue / money.orders) * 100) / 100 : 0,
    newCustomers,
  };
}

async function revenueSeries(range: Range, group: Grouping) {
  const rows = await prisma.$queryRaw<Array<{ period: string; revenue: number; orders: number }>>`
    SELECT to_char(date_trunc(${group}, (${Prisma.raw(PAID_AT)} AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS period,
           SUM(${NET})::float8 AS revenue, COUNT(*)::int AS orders
    FROM orders o WHERE ${PAID} AND ${within(PAID_AT, range)}
    GROUP BY 1`;
  const found = new Map(rows.map((r) => [r.period, r]));
  const periods = new Set<string>();
  for (let i = 0, days = dayCount(range); i < days; i += 1) periods.add(bucketOf(addDaysToDateOnly(range.from, i), group));
  return [...periods].map((period) => found.get(period) ?? { period, revenue: 0, orders: 0 });
}

export async function getAnalytics(range: Range, group: Grouping) {
  const previous = previousRange(range);
  // Booking dates are plain calendar dates, so they are compared as dates.
  const bookingDates = Prisma.sql`b.booking_date BETWEEN ${range.from}::date AND ${range.to}::date`;

  const [current, before, series, ordersByStatus, topProducts, coupons, byProvider, byService, [rates], [returns]] =
    await Promise.all([
      summary(range),
      summary(previous),
      revenueSeries(range, group),
      prisma.$queryRaw<Array<{ status: string; count: number }>>`
        SELECT o.status::text AS status, COUNT(*)::int AS count FROM orders o
        WHERE ${within('o.created_at', range)} GROUP BY 1 ORDER BY 2 DESC`,
      prisma.$queryRaw<Array<{ name: string; quantity: number; amount: number }>>`
        SELECT MAX(i.product_name) AS name, SUM(i.quantity)::int AS quantity, SUM(i.quantity * i.price_at_order)::float8 AS amount
        FROM order_items i JOIN orders o ON o.id = i.order_id
        WHERE ${PAID} AND o.status <> 'cancelled' AND ${within(PAID_AT, range)}
        GROUP BY i.product_id ORDER BY 2 DESC, 3 DESC LIMIT 10`,
      prisma.$queryRaw<Array<{ code: string; uses: number; discount: number }>>`
        SELECT c.code, COUNT(*)::int AS uses, COALESCE(SUM(o.discount_amount), 0)::float8 AS discount
        FROM coupon_redemptions r JOIN coupons c ON c.id = r.coupon_id JOIN orders o ON o.id = r.order_id
        WHERE ${within('r.created_at', range)} GROUP BY c.code ORDER BY 2 DESC LIMIT 10`,
      prisma.$queryRaw<Array<{ name: string; count: number }>>`
        SELECT p.name, COUNT(*)::int AS count FROM bookings b JOIN service_providers p ON p.id = b.provider_id
        WHERE ${bookingDates} AND b.status <> 'cancelled' GROUP BY p.id, p.name ORDER BY 2 DESC LIMIT 10`,
      prisma.$queryRaw<Array<{ name: string; count: number }>>`
        SELECT s.name || ' (' || p.name || ')' AS name, COUNT(*)::int AS count
        FROM bookings b JOIN service_packages s ON s.id = b.package_id JOIN service_providers p ON p.id = s.provider_id
        WHERE ${bookingDates} AND b.status <> 'cancelled' GROUP BY s.id, s.name, p.name ORDER BY 2 DESC LIMIT 10`,
      prisma.$queryRaw<Array<{ total: number; completed: number; noShow: number }>>`
        SELECT COUNT(*) FILTER (WHERE b.status <> 'cancelled')::int AS total,
               COUNT(*) FILTER (WHERE b.status = 'completed')::int AS completed,
               COUNT(*) FILTER (WHERE b.status = 'no_show')::int AS "noShow"
        FROM bookings b WHERE ${bookingDates}`,
      // Of the orders delivered in the range, how many had a return that was not rejected.
      prisma.$queryRaw<Array<{ delivered: number; returned: number }>>`
        SELECT COUNT(*)::int AS delivered,
               COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM return_requests r WHERE r.order_id = o.id AND r.status <> 'rejected'))::int AS returned
        FROM orders o WHERE o.status = 'delivered' AND ${within('o.delivered_at', range)}`,
    ]);

  const rate = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
  const attended = rates.completed + rates.noShow;

  return {
    range,
    previousRange: previous,
    group,
    summary: current,
    previousSummary: before,
    series,
    ordersByStatus,
    topProducts,
    coupons,
    bookings: { total: rates.total, noShowRate: rate(rates.noShow, attended), byProvider, byService },
    returns: { ...returns, rate: rate(returns.returned, returns.delivered) },
  };
}
