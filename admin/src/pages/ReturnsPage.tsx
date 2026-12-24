import { useState } from 'react';
import { RETURN_REASON_LABELS, RETURN_STATUS_LABELS, formatInstantInTimeZone, reasonAllowsShippingRefund } from '@ecomm/shared';
import type { ReturnRequest, ReturnStatus } from '@ecomm/shared';
import { QueryState } from '@/components/QueryState';
import { Pagination } from '@/components/Pagination';
import { getErrorMessage } from '@/lib/apiClient';
import { useReturnAction, useReturns } from '@/hooks/useReturns';

const fmt = (iso: string) => formatInstantInTimeZone(iso, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const STATUSES: ReturnStatus[] = ['requested', 'approved', 'received', 'refunded', 'rejected', 'closed'];

function ReturnCard({ ret }: { ret: ReturnRequest }) {
  const action = useReturnAction();
  const [note, setNote] = useState('');
  const [restock, setRestock] = useState(true);
  const [includeShipping, setIncludeShipping] = useState(false);
  const preview = ret.refundPreview;
  const shippingAvailable = Number(preview?.shippingAvailable ?? 0);
  const canAddShipping = reasonAllowsShippingRefund(ret.reasonType) && shippingAvailable > 0;
  const total = Number(ret.itemsAmount) + (includeShipping && canAddShipping ? shippingAvailable : 0);

  return (
    <div className="card" style={{ marginBottom: 16, padding: 16 }}>
      <div className="topbar">
        <strong>
          Order {ret.orderNumber} — {RETURN_STATUS_LABELS[ret.status]}
        </strong>
        <span className="muted">
          {ret.customer?.name} · {fmt(ret.createdAt)}
        </span>
      </div>
      <p>
        <strong>{RETURN_REASON_LABELS[ret.reasonType]}:</strong> {ret.reason}
      </p>
      <ul>
        {ret.items.map((item) => (
          <li key={item.id}>
            {item.quantity} × {item.productName}
            {item.variantTitle ? ` (${item.variantTitle})` : ''} — ₹{item.refundAmount}
          </li>
        ))}
      </ul>
      {ret.photos.length ? (
        <p>
          {ret.photos.map((url) => (
            <a key={url} href={url} target="_blank" rel="noreferrer">
              <img src={url} alt="Return photo" style={{ height: 72, marginRight: 8, borderRadius: 4 }} />
            </a>
          ))}
        </p>
      ) : null}
      {ret.adminNote ? <p className="muted">Note: {ret.adminNote}</p> : null}
      {ret.status === 'refunded' ? <p>Refunded ₹{ret.refundAmount}{Number(ret.shippingRefund) > 0 ? ` (includes ₹${ret.shippingRefund} shipping and fees)` : ''}.</p> : null}
      {ret.refundError && ret.status === 'received' ? <p className="error-text">Last refund failed: {ret.refundError}</p> : null}
      {action.isError ? <p className="error-text">{getErrorMessage(action.error)}</p> : null}

      {['requested', 'approved', 'received'].includes(ret.status) ? (
        <input
          className="input"
          placeholder={ret.status === 'requested' ? 'Note to the customer (required to reject)' : 'Note (required to close without a refund)'}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      ) : null}

      {ret.status === 'requested' ? (
        <p>
          <button className="btn btn-primary" disabled={action.isPending} onClick={() => action.mutate({ type: 'approve', id: ret.id, note: note || undefined })}>
            Approve
          </button>{' '}
          <button className="btn btn-secondary" disabled={action.isPending || note.trim().length < 3} onClick={() => action.mutate({ type: 'reject', id: ret.id, note })}>
            Reject
          </button>
        </p>
      ) : null}

      {ret.status === 'approved' ? (
        <p>
          <label>
            <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} /> Put the items back in stock
          </label>{' '}
          <button className="btn btn-primary" disabled={action.isPending} onClick={() => action.mutate({ type: 'receive', id: ret.id, restock, note: note || undefined })}>
            Mark received
          </button>{' '}
          <button className="btn btn-secondary" disabled={action.isPending || note.trim().length < 3} onClick={() => action.mutate({ type: 'close', id: ret.id, note })}>
            Close without refund
          </button>
        </p>
      ) : null}

      {ret.status === 'received' ? (
        <p>
          {canAddShipping ? (
            <label>
              <input type="checkbox" checked={includeShipping} onChange={(e) => setIncludeShipping(e.target.checked)} /> Also refund shipping and fees (₹{shippingAvailable.toFixed(2)}){' '}
            </label>
          ) : null}
          <button className="btn btn-primary" disabled={action.isPending} onClick={() => action.mutate({ type: 'refund', id: ret.id, includeShipping: includeShipping && canAddShipping })}>
            {ret.refundError ? 'Retry refund' : 'Refund'} ₹{total.toFixed(2)}
          </button>{' '}
          <button className="btn btn-secondary" disabled={action.isPending || note.trim().length < 3} onClick={() => action.mutate({ type: 'close', id: ret.id, note })}>
            Close without refund
          </button>
        </p>
      ) : null}
    </div>
  );
}

export function ReturnsPage() {
  const [status, setStatus] = useState<ReturnStatus | undefined>('requested');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const returns = useReturns(status, page, search.trim() || undefined);

  return (
    <>
      <div className="topbar">
        <div>
          <h2>Returns</h2>
          <p className="muted">Approve, receive and refund customer returns. Refund amounts are worked out by the server.</p>
        </div>
      </div>
      <p>
        <button className={`btn ${!status ? 'btn-primary' : 'btn-secondary'}`} onClick={() => { setStatus(undefined); setPage(1); }}>
          All
        </button>{' '}
        {STATUSES.map((s) => (
          <button key={s} className={`btn ${status === s ? 'btn-primary' : 'btn-secondary'}`} onClick={() => { setStatus(s); setPage(1); }} style={{ marginRight: 4 }}>
            {RETURN_STATUS_LABELS[s]}
          </button>
        ))}
        <input
          className="filter-select"
          type="search"
          placeholder="Search order number or customer…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
      </p>
      <QueryState isLoading={returns.isPending && !returns.data} isError={returns.isError} error={returns.error} isEmpty={!returns.data?.items.length} emptyMessage="No returns here.">
        {returns.data?.items.map((ret) => <ReturnCard key={ret.id} ret={ret} />)}
        <Pagination
          page={returns.data?.pagination.page ?? page}
          totalPages={returns.data?.pagination.totalPages ?? 1}
          onPage={setPage}
        />
      </QueryState>
    </>
  );
}
