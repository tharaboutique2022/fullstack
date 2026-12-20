import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatInstantInTimeZone } from '@ecomm/shared';
import { QueryState } from '@/components/QueryState';
import { getErrorMessage } from '@/lib/apiClient';
import { reviewsApi, type ReviewFilter } from '@/api/reviews';

const fmt = (iso: string) => formatInstantInTimeZone(iso, { day: '2-digit', month: 'short', year: 'numeric' });
const FILTERS: { key: ReviewFilter; label: string }[] = [
  { key: 'reported', label: 'Reported' },
  { key: 'all', label: 'All' },
  { key: 'hidden', label: 'Hidden' },
];

export function ReviewsPage() {
  const [filter, setFilter] = useState<ReviewFilter>('reported');
  const queryClient = useQueryClient();
  const reviews = useQuery({ queryKey: ['admin-reviews', filter], queryFn: () => reviewsApi.list(filter) });
  const toggle = useMutation({
    mutationFn: ({ id, hide }: { id: string; hide: boolean }) => (hide ? reviewsApi.hide(id) : reviewsApi.restore(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-reviews'] }),
  });

  return (
    <>
      <div className="topbar">
        <div>
          <h2>Reviews</h2>
          <p className="muted">Hidden reviews disappear from the app and from product and provider ratings.</p>
        </div>
      </div>
      <p>
        {FILTERS.map((f) => (
          <button key={f.key} className={`btn ${filter === f.key ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setFilter(f.key)} style={{ marginRight: 4 }}>
            {f.label}
          </button>
        ))}
      </p>
      {toggle.isError ? <p className="error-text">{getErrorMessage(toggle.error)}</p> : null}
      <QueryState isLoading={reviews.isPending && !reviews.data} isError={reviews.isError} error={reviews.error} isEmpty={!reviews.data?.items.length} emptyMessage="No reviews here.">
        {reviews.data?.items.map((review) => (
          <div key={review.id} className="card" style={{ marginBottom: 12, padding: 16 }}>
            <div className="topbar">
              <strong>
                {review.targetName} — {'★'.repeat(review.rating)}
                {'☆'.repeat(5 - review.rating)}
              </strong>
              <span className="muted">
                {review.authorName} · {fmt(review.createdAt)}
                {review.status === 'hidden' ? ' · Hidden' : ''}
                {review.reportCount ? ` · ${review.reportCount} report${review.reportCount === 1 ? '' : 's'}` : ''}
              </span>
            </div>
            {review.comment ? <p>{review.comment}</p> : null}
            {review.photos.length ? (
              <p>
                {review.photos.map((url) => (
                  <a key={url} href={url} target="_blank" rel="noreferrer">
                    <img src={url} alt="Review photo" style={{ height: 72, marginRight: 8, borderRadius: 4 }} />
                  </a>
                ))}
              </p>
            ) : null}
            <button className="btn btn-secondary" disabled={toggle.isPending} onClick={() => toggle.mutate({ id: review.id, hide: review.status === 'visible' })}>
              {review.status === 'visible' ? 'Hide' : 'Restore'}
            </button>
          </div>
        ))}
      </QueryState>
    </>
  );
}
