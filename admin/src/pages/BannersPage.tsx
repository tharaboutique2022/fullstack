import { type FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BANNER_LINK_TYPES, imageUrlFor, type BannerLinkType } from '@ecomm/shared';
import { bannersApi, type AdminBanner, type BannerForm } from '@/api/banners';
import { getErrorMessage } from '@/lib/apiClient';
import { ImageUploader } from '@/components/ImageUploader';
import { QueryState } from '@/components/QueryState';
import { Pagination } from '@/components/Pagination';
import { Modal } from '@/components/Modal';

const PAGE_SIZE = 10;
const empty: BannerForm = { title: '', imageUrl: '', linkType: 'none', linkValue: null, startDate: null, endDate: null, isActive: true };
const LINK_HINT: Record<BannerLinkType, string> = {
  none: '',
  product: 'Product id',
  category: 'Product category id',
  provider: 'Service provider id',
  coupon: 'Coupon code',
};

export function BannersPage() {
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<{ id: string | null; form: BannerForm } | null>(null);
  const query = useQuery({ queryKey: ['banners'], queryFn: bannersApi.list });
  const refresh = () => client.invalidateQueries({ queryKey: ['banners'] });
  const save = useMutation({
    mutationFn: () => bannersApi.save(editing!.id, editing!.form),
    onSuccess: () => {
      setEditing(null);
      void refresh();
    },
  });
  const reorder = useMutation({ mutationFn: bannersApi.reorder, onSuccess: refresh });
  const remove = useMutation({ mutationFn: bannersApi.remove, onSuccess: refresh });

  const all = query.data ?? [];
  const matching = all.filter((b) => b.title.toLowerCase().includes(search.trim().toLowerCase()));
  const totalPages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const shown = matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  function move(banner: AdminBanner, by: -1 | 1) {
    const ids = all.map((b) => b.id);
    const from = ids.indexOf(banner.id);
    const to = from + by;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    reorder.mutate(ids);
  }

  const set = (patch: Partial<BannerForm>) => setEditing((c) => (c ? { ...c, form: { ...c.form, ...patch } } : c));
  const open = (banner: AdminBanner | null) => {
    save.reset();
    if (!banner) return setEditing({ id: null, form: empty });
    const { id, sortOrder: _sortOrder, ...form } = banner;
    setEditing({ id, form });
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }

  return (
    <>
      <div className="topbar">
        <div>
          <h2>Banners</h2>
          <p className="muted">Shown on the app home screen, top first. Dates are India time.</p>
        </div>
        <div className="toolbar">
          <input className="filter-select" type="search" placeholder="Search title…" value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          <button type="button" className="btn btn-primary" onClick={() => open(null)}>Add banner</button>
        </div>
      </div>

      {reorder.error || remove.error ? <div className="error-box">{getErrorMessage(reorder.error ?? remove.error)}</div> : null}

      <QueryState isLoading={query.isPending} isError={query.isError} error={query.error}
        isEmpty={!shown.length} emptyMessage={search ? 'No banners match.' : 'No banners yet.'}>
        <div className="card section-card">
          <table>
            <thead><tr><th>Image</th><th>Title</th><th>Link</th><th>Dates</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {shown.map((banner) => (
                <tr key={banner.id}>
                  <td><img className="banner-thumb" src={imageUrlFor(banner.imageUrl, 'thumb') ?? banner.imageUrl} alt="" /></td>
                  <td>{banner.title}</td>
                  <td>{banner.linkType}</td>
                  <td>{banner.startDate ?? 'now'} – {banner.endDate ?? 'no end'}</td>
                  <td>{banner.isActive ? 'On' : 'Off'}</td>
                  <td>
                    <button type="button" className="btn btn-secondary btn-sm" aria-label="Move up" disabled={reorder.isPending || Boolean(search)} onClick={() => move(banner, -1)}>↑</button>{' '}
                    <button type="button" className="btn btn-secondary btn-sm" aria-label="Move down" disabled={reorder.isPending || Boolean(search)} onClick={() => move(banner, 1)}>↓</button>{' '}
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => open(banner)}>Edit</button>{' '}
                    <button type="button" className="btn btn-danger btn-sm" disabled={remove.isPending}
                      onClick={() => { if (window.confirm(`Remove "${banner.title}"?`)) remove.mutate(banner.id); }}>Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} totalPages={totalPages} onPage={setPage} />
        </div>
      </QueryState>

      <Modal open={Boolean(editing)} title={editing?.id ? 'Edit banner' : 'Add banner'} onClose={() => setEditing(null)}>
        {editing ? (
          <form onSubmit={submit}>
            {save.error ? <div className="error-box">{getErrorMessage(save.error)}</div> : null}
            <label className="form-field">Title
              <input required maxLength={100} value={editing.form.title} onChange={(e) => set({ title: e.target.value })} />
            </label>
            <ImageUploader purpose="banner" label="Banner image (wide, 16:9)" value={editing.form.imageUrl} onChange={(imageUrl) => set({ imageUrl })} />
            <label className="form-field">Opens
              <select value={editing.form.linkType} onChange={(e) => set({ linkType: e.target.value as BannerLinkType, linkValue: null })}>
                {BANNER_LINK_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            {editing.form.linkType !== 'none' ? (
              <label className="form-field">{LINK_HINT[editing.form.linkType]}
                <input required value={editing.form.linkValue ?? ''} onChange={(e) => set({ linkValue: e.target.value })} />
              </label>
            ) : null}
            <label className="form-field">Start date (optional)
              <input type="date" value={editing.form.startDate ?? ''} onChange={(e) => set({ startDate: e.target.value || null })} />
            </label>
            <label className="form-field">End date (optional)
              <input type="date" value={editing.form.endDate ?? ''} onChange={(e) => set({ endDate: e.target.value || null })} />
            </label>
            <label>
              <input type="checkbox" checked={editing.form.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> Show in the app
            </label>
            <div>
              <button className="btn btn-primary" type="submit" disabled={save.isPending || !editing.form.imageUrl}>
                {save.isPending ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </>
  );
}
