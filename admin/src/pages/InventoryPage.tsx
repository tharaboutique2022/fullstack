import { type FormEvent, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatInstantInTimeZone } from '@ecomm/shared';
import { inventoryApi, type AdjustReason, type InventoryRow, type StockFilter } from '@/api/inventory';
import { getErrorMessage } from '@/lib/apiClient';
import { ExportButton } from '@/components/ExportButton';
import { QueryState } from '@/components/QueryState';
import { Pagination } from '@/components/Pagination';
import { Modal } from '@/components/Modal';

const REASONS: AdjustReason[] = ['received', 'damaged', 'correction', 'other'];

function History({ row }: { row: InventoryRow }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['stockHistory', row.productId, row.variantId, page],
    queryFn: () => inventoryApi.history(row.productId, row.variantId, page),
  });
  return (
    <QueryState isLoading={query.isPending} isError={query.isError} error={query.error}
      isEmpty={!query.data?.items.length} emptyMessage="No changes recorded yet.">
      <table>
        <thead><tr><th>When</th><th>Change</th><th>After</th><th>Reason</th><th>Note</th></tr></thead>
        <tbody>
          {query.data?.items.map((c) => (
            <tr key={c.id}>
              <td>{formatInstantInTimeZone(c.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}</td>
              <td>{c.change > 0 ? `+${c.change}` : c.change}</td>
              <td>{c.quantityAfter}</td>
              <td>{c.reason}</td>
              <td>{c.note ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pagination page={page} totalPages={query.data?.pagination.totalPages ?? 1} onPage={setPage} />
    </QueryState>
  );
}

export function InventoryPage() {
  const client = useQueryClient();
  const [filter, setFilter] = useState<StockFilter>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [adjusting, setAdjusting] = useState<InventoryRow | null>(null);
  const [viewing, setViewing] = useState<InventoryRow | null>(null);
  const [change, setChange] = useState('');
  const [reason, setReason] = useState<AdjustReason>('received');
  const [note, setNote] = useState('');

  const query = useQuery({
    queryKey: ['inventory', filter, search, page],
    queryFn: () => inventoryApi.list({ filter, search: search.trim(), page }),
    placeholderData: keepPreviousData,
  });
  const adjust = useMutation({
    mutationFn: () =>
      inventoryApi.adjust({
        productId: adjusting!.productId,
        variantId: adjusting!.variantId,
        change: Number(change),
        reason,
        note: note.trim() || undefined,
      }),
    onSuccess: () => {
      setAdjusting(null);
      setChange('');
      setNote('');
      void client.invalidateQueries({ queryKey: ['inventory'] });
      void client.invalidateQueries({ queryKey: ['stockHistory'] });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    adjust.mutate();
  }

  const label = (row: InventoryRow | null) => (row ? `${row.name}${row.variant ? ` (${row.variant})` : ''}` : '');

  return (
    <>
      <div className="topbar">
        <div>
          <h2>Inventory</h2>
          <p className="muted">Stock of every product and variant on sale.</p>
        </div>
        <ExportButton kind="inventory" dates={false} />
        <div className="toolbar">
          <input className="filter-select" type="search" placeholder="Search product…" value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          <select className="filter-select" aria-label="Stock level" value={filter}
            onChange={(e) => { setFilter(e.target.value as StockFilter); setPage(1); }}>
            <option value="all">All</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
          </select>
        </div>
      </div>

      <QueryState isLoading={query.isPending} isError={query.isError} error={query.error}
        isEmpty={!query.data?.items.length} emptyMessage="Nothing matches.">
        <div className="card section-card">
          <table>
            <thead><tr><th>Product</th><th>Variant</th><th>In stock</th><th>Warn at</th><th>Actions</th></tr></thead>
            <tbody>
              {query.data?.items.map((row) => (
                <tr key={row.variantId ?? row.productId}>
                  <td>{row.name}</td>
                  <td>{row.variant ?? '—'}</td>
                  <td>{row.quantity <= 0 ? 'Out of stock' : row.quantity <= row.threshold ? `${row.quantity} (low)` : row.quantity}</td>
                  <td>{row.threshold}</td>
                  <td>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => { adjust.reset(); setAdjusting(row); }}>Adjust</button>{' '}
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setViewing(row)}>History</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} totalPages={query.data?.pagination.totalPages ?? 1} onPage={setPage} />
        </div>
      </QueryState>

      <Modal open={Boolean(adjusting)} title={`Adjust ${label(adjusting)}`} onClose={() => setAdjusting(null)}>
        <form onSubmit={submit}>
          {adjust.error ? <div className="error-box">{getErrorMessage(adjust.error)}</div> : null}
          <label className="form-field">Change (use a minus sign to remove)
            <input required type="number" step="1" value={change} onChange={(e) => setChange(e.target.value)} />
          </label>
          <label className="form-field">Reason
            <select value={reason} onChange={(e) => setReason(e.target.value as AdjustReason)}>
              {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label className="form-field">Note (optional)
            <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button className="btn btn-primary" type="submit" disabled={adjust.isPending || !Number(change)}>
            {adjust.isPending ? 'Saving…' : 'Save'}
          </button>
        </form>
      </Modal>

      <Modal wide open={Boolean(viewing)} title={`History of ${label(viewing)}`} onClose={() => setViewing(null)}>
        {viewing ? <History row={viewing} /> : null}
      </Modal>
    </>
  );
}
