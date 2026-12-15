import { useState } from 'react';
import { formatInstantInTimeZone } from '@ecomm/shared';
import { QueryState } from '@/components/QueryState';
import { getErrorMessage } from '@/lib/apiClient';
import { useLatestReconciliation, usePaymentIssues, useRunReconciliation } from '@/hooks/useReconciliation';

const fmt = (iso: string) =>
  formatInstantInTimeZone(iso, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export function PaymentIssuesPage() {
  const [status, setStatus] = useState<'open' | 'resolved'>('open');
  const issues = usePaymentIssues(status);
  const latest = useLatestReconciliation();
  const run = useRunReconciliation();

  return (
    <>
      <div className="topbar">
        <div>
          <h2>Payment issues</h2>
          <p className="muted">
            Razorpay payments and refunds of the last 72 hours compared with orders and bookings. Checked daily; the
            owner is e-mailed only when something is flagged.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => run.mutate()} disabled={run.isPending}>
          {run.isPending ? 'Running…' : 'Run now'}
        </button>
      </div>

      {run.isError ? <p className="error-text">{getErrorMessage(run.error)}</p> : null}

      {latest.data ? (
        <p className="muted">
          Last check: {fmt(latest.data.startedAt)} ({latest.data.trigger}) — {latest.data.paymentsChecked} payments,{' '}
          {latest.data.refundsChecked} refunds checked, {latest.data.openIssues} open.
          {latest.data.error ? <strong className="error-text"> The last run failed: {latest.data.error}</strong> : null}
        </p>
      ) : (
        <p className="muted">No check has run yet.</p>
      )}

      <div className="topbar">
        <div>
          <button type="button" className={`btn ${status === 'open' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setStatus('open')}>
            Open
          </button>{' '}
          <button type="button" className={`btn ${status === 'resolved' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setStatus('resolved')}>
            Resolved
          </button>
        </div>
      </div>

      <QueryState
        isLoading={issues.isPending && !issues.data}
        isError={issues.isError}
        error={issues.error}
        isEmpty={!issues.data?.items.length}
        emptyMessage={status === 'open' ? 'No payment issues. Everything matches Razorpay.' : 'No resolved issues yet.'}
      >
        <div className="card section-card">
          <table>
            <thead>
              <tr>
                <th>Problem</th>
                <th>Details</th>
                <th>Amount</th>
                <th>Razorpay payment</th>
                <th>First seen</th>
                <th>{status === 'open' ? 'Last seen' : 'Resolved'}</th>
              </tr>
            </thead>
            <tbody>
              {issues.data?.items.map((issue) => (
                <tr key={issue.id}>
                  <td>
                    <strong>{issue.label}</strong>
                  </td>
                  <td>{issue.detail}</td>
                  <td>{issue.amount !== null ? `₹${issue.amount}` : '—'}</td>
                  <td>{issue.razorpayPaymentId ?? '—'}</td>
                  <td>{fmt(issue.firstSeenAt)}</td>
                  <td>{fmt(status === 'open' ? issue.lastSeenAt : (issue.resolvedAt ?? issue.lastSeenAt))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </QueryState>
    </>
  );
}
