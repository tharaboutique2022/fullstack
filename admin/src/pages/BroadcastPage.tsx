import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BROADCAST_DAILY_LIMIT, BROADCAST_SEGMENTS, formatInstantInTimeZone, type BroadcastSegment } from '@ecomm/shared';
import { broadcastsApi } from '@/api/broadcasts';
import { getErrorMessage } from '@/lib/apiClient';
import { QueryState } from '@/components/QueryState';
import { Pagination } from '@/components/Pagination';

const SEGMENT_LABEL: Record<BroadcastSegment, string> = {
  all: 'All customers who allow offers',
  ordered_30d: 'Ordered in the last 30 days',
  no_order: 'Have not ordered yet',
  booked: 'Booked a service',
};

export function BroadcastPage() {
  const client = useQueryClient();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [segment, setSegment] = useState<BroadcastSegment>('all');
  const [alsoInApp, setAlsoInApp] = useState(true);
  const [page, setPage] = useState(1);

  const history = useQuery({
    queryKey: ['broadcasts', page],
    queryFn: () => broadcastsApi.list(page),
    // Keep refreshing while something is still being sent.
    refetchInterval: (q) => (q.state.data?.items.some((b) => b.status === 'sending') ? 3000 : false),
  });
  const preview = useQuery({ queryKey: ['broadcastPreview', segment], queryFn: () => broadcastsApi.preview(segment) });
  const test = useMutation({ mutationFn: () => broadcastsApi.test({ title, body }) });
  const send = useMutation({
    mutationFn: () => broadcastsApi.send({ title, body, segment, alsoInApp }),
    onSuccess: () => {
      setTitle('');
      setBody('');
      void client.invalidateQueries({ queryKey: ['broadcasts'] });
    },
  });

  const ready = title.trim() && body.trim();
  const recipients = preview.data?.recipients;

  function confirmSend() {
    const text = `Send "${title}" to ${recipients ?? 'all'} customer(s)? This cannot be undone.`;
    if (window.confirm(text)) send.mutate();
  }

  return (
    <>
      <div className="topbar">
        <div>
          <h2>Broadcast</h2>
          <p className="muted">
            Offers go only to customers who switched on offers in the app. At most {BROADCAST_DAILY_LIMIT} per day. Send a test to your own phone first.
          </p>
        </div>
      </div>

      <div className="card section-card">
        {send.error ? <div className="error-box">{getErrorMessage(send.error)}</div> : null}
        {test.error ? <div className="error-box">{getErrorMessage(test.error)}</div> : null}
        {send.isSuccess ? <div className="success-box">Broadcast started.</div> : null}
        {test.isSuccess ? (
          <div className="success-box">
            {test.data.devices ? `Test sent to ${test.data.devices} of your device(s).` : 'You have no phone registered for notifications, so nothing arrived.'}
          </div>
        ) : null}
        <label className="form-field">Title ({title.length}/65)
          <input maxLength={65} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="form-field">Message ({body.length}/178)
          <textarea rows={3} maxLength={178} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        <label className="form-field">Who gets it
          <select value={segment} onChange={(e) => setSegment(e.target.value as BroadcastSegment)}>
            {BROADCAST_SEGMENTS.map((s) => <option key={s} value={s}>{SEGMENT_LABEL[s]}</option>)}
          </select>
        </label>
        <p className="muted">{preview.isPending ? 'Counting…' : `${recipients ?? 0} customer(s) will receive this.`}</p>
        <label>
          <input type="checkbox" checked={alsoInApp} onChange={(e) => setAlsoInApp(e.target.checked)} /> Also show in the app notification list
        </label>
        <div className="card" style={{ margin: '12px 0' }}>
          <div className="muted">Preview</div>
          <strong>{title || 'Title'}</strong>
          <div>{body || 'Message'}</div>
        </div>
        <div className="toolbar">
          <button type="button" className="btn btn-secondary" disabled={!ready || test.isPending} onClick={() => test.mutate()}>
            {test.isPending ? 'Sending…' : 'Send test to me'}
          </button>
          <button type="button" className="btn btn-primary" disabled={!ready || send.isPending || !recipients} onClick={confirmSend}>
            {send.isPending ? 'Starting…' : 'Send to customers'}
          </button>
        </div>
      </div>

      <QueryState isLoading={history.isPending} isError={history.isError} error={history.error}
        isEmpty={!history.data?.items.length} emptyMessage="No broadcasts sent yet.">
        <div className="card section-card">
          <h3>History</h3>
          <table>
            <thead><tr><th>Sent</th><th>Message</th><th>Who</th><th>Status</th><th>Customers</th><th>Devices</th><th>In-app</th></tr></thead>
            <tbody>
              {history.data?.items.map((b) => (
                <tr key={b.id}>
                  <td>{formatInstantInTimeZone(b.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td><strong>{b.title}</strong><div className="muted">{b.body}</div></td>
                  <td>{SEGMENT_LABEL[b.segment]}</td>
                  <td>{b.status}{b.error ? ` (${b.error})` : ''}</td>
                  <td>{b.processedCount} / {b.recipientCount}</td>
                  <td>{b.deviceCount}</td>
                  <td>{b.inAppCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} totalPages={history.data?.pagination.totalPages ?? 1} onPage={setPage} />
        </div>
      </QueryState>
    </>
  );
}
