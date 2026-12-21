import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { formatInstantInTimeZone } from '@ecomm/shared';
import { staffApi } from '@/api/staff';
import { QueryState } from '@/components/QueryState';
import { Pagination } from '@/components/Pagination';

export function ActivityLogPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const query = useQuery({
    queryKey: ['audit', page, search],
    queryFn: () => staffApi.auditLog(page, search.trim()),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <div className="topbar">
        <div>
          <h2>Activity log</h2>
          <p className="muted">Every change made in this panel, kept for one year.</p>
        </div>
        <input className="filter-select" type="search" placeholder="Search person, action or id…" value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      </div>
      <QueryState isLoading={query.isPending} isError={query.isError} error={query.error}
        isEmpty={!query.data?.items.length} emptyMessage="Nothing recorded yet.">
        <div className="card section-card">
          <table>
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Item</th><th>IP</th><th>Details</th></tr></thead>
            <tbody>
              {query.data?.items.map((row) => (
                <tr key={row.id}>
                  <td>{formatInstantInTimeZone(row.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td>{row.actorName} <span className="muted">({row.actorRole})</span></td>
                  <td>{row.action}{row.moneyAction ? ' · money' : ''}</td>
                  <td>{row.entityId?.slice(0, 8) ?? '—'}</td>
                  <td>{row.ip ?? '—'}</td>
                  <td>
                    <details>
                      <summary>View</summary>
                      <pre className="audit-summary">{JSON.stringify(row.summary, null, 2)}</pre>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} totalPages={query.data?.pagination.totalPages ?? 1} onPage={setPage} />
        </div>
      </QueryState>
    </>
  );
}
