import { useState } from 'react';
import { env } from '@/config/env';
import { getToken } from '@/lib/authStorage';
import { buildQuery } from '@/lib/query';
import { useRole } from '@/hooks/useRole';

/** Downloads a CSV from /api/admin/exports/<kind>. Owner only (the server enforces it; the button just hides). */
export function ExportButton({ kind, status, dates = true }: { kind: string; status?: string; dates?: boolean }) {
  const { isOwner } = useRole();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!isOwner) return null;

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`${env.apiBaseUrl}/api/admin/exports/${kind}${buildQuery({ from, to, status })}`, {
        headers: { Authorization: `Bearer ${getToken() ?? ''}` },
      });
      if (!response.ok) throw new Error(response.status === 403 ? 'Only the owner can export data' : 'Export failed. Please try again.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `${kind}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="toolbar">
      {dates ? (
        <>
          <input className="filter-select" type="date" aria-label="Export from" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          <input className="filter-select" type="date" aria-label="Export to" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </>
      ) : null}
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void download()}>
        {busy ? 'Preparing…' : 'Export CSV'}
      </button>
      {error ? <span className="form-error">{error}</span> : null}
    </div>
  );
}
