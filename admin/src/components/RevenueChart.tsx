const WIDTH = 720;
const HEIGHT = 240;
const PAD = { top: 12, right: 12, bottom: 24, left: 64 };

const rupees = (value: number) => `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

/** One series, one axis: revenue per period, with a hover tooltip on every point. */
export function RevenueChart({ points }: { points: Array<{ period: string; revenue: number; orders: number }> }) {
  const max = Math.max(1, ...points.map((p) => p.revenue));
  const min = Math.min(0, ...points.map((p) => p.revenue));
  const innerW = WIDTH - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (points.length < 2 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => PAD.top + innerH - ((v - min) / (max - min)) * innerH;
  const hit = innerW / Math.max(1, points.length);
  const labelled = [...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])];

  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="chart" role="img" aria-label="Revenue over time">
      {[min, (min + max) / 2, max].map((tick) => (
        <g key={tick}>
          <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(tick)} y2={y(tick)} className="chart-grid" />
          <text x={PAD.left - 8} y={y(tick) + 4} textAnchor="end" className="chart-label">{rupees(tick)}</text>
        </g>
      ))}
      <polyline className="chart-line" points={points.map((p, i) => `${x(i)},${y(p.revenue)}`).join(' ')} />
      {points.map((p, i) => (
        <g key={p.period} className="chart-point">
          <rect x={x(i) - hit / 2} y={PAD.top} width={hit} height={innerH} fill="transparent" />
          <circle cx={x(i)} cy={y(p.revenue)} r={4} />
          <title>{`${p.period}: ${rupees(p.revenue)} from ${p.orders} orders`}</title>
        </g>
      ))}
      {labelled.map((i) =>
        points[i] ? (
          <text key={i} x={x(i)} y={HEIGHT - 6} className="chart-label"
            textAnchor={points.length < 2 ? 'middle' : i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}>
            {points[i].period}
          </text>
        ) : null
      )}
    </svg>
  );
}
