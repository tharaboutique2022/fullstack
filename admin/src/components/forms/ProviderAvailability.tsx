import { useCallback, useEffect, useState } from 'react';
import type { BlockedDate } from '@ecomm/shared/api.types';
import { getErrorMessage } from '@/lib/apiClient';
import { availabilityApi, type SlotBookings } from '@/api/availability';

/** Blocked dates (calendar) and bookings per slot for one provider. Only for saved providers. */
export function ProviderAvailability({ providerId }: { providerId: string }) {
  const [blocked, setBlocked] = useState<BlockedDate[]>([]);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [viewDate, setViewDate] = useState('');
  const [slots, setSlots] = useState<SlotBookings | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setBlocked(await availabilityApi.blockedDates(providerId));
    } catch (e) {
      setError(getErrorMessage(e));
    }
  }, [providerId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!viewDate) {
      setSlots(null);
      return;
    }
    availabilityApi.slotBookings(providerId, viewDate).then(setSlots, (e) => setError(getErrorMessage(e)));
  }, [providerId, viewDate]);

  async function add() {
    if (!date) return;
    try {
      setError(null);
      await availabilityApi.block(providerId, date, reason.trim());
      setDate('');
      setReason('');
      await load();
    } catch (e) {
      setError(getErrorMessage(e));
    }
  }

  async function remove(id: string) {
    try {
      await availabilityApi.unblock(providerId, id);
      await load();
    } catch (e) {
      setError(getErrorMessage(e));
    }
  }

  return (
    <fieldset className="form-field">
      <legend>Blocked dates</legend>
      {error ? <div className="error-box">{error}</div> : null}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" />
        <button type="button" className="btn" onClick={() => void add()} disabled={!date}>
          Block date
        </button>
      </div>
      <ul>
        {blocked.map((b) => (
          <li key={b.id}>
            {b.date} {b.reason ? `- ${b.reason}` : ''}{' '}
            <button type="button" className="btn" onClick={() => void remove(b.id)}>
              Unblock
            </button>
          </li>
        ))}
        {blocked.length === 0 ? <li className="muted">No upcoming blocked dates.</li> : null}
      </ul>

      <legend>Bookings per slot</legend>
      <input type="date" value={viewDate} onChange={(e) => setViewDate(e.target.value)} />
      {slots ? (
        <ul>
          {slots.slots.map((s) => (
            <li key={s.time}>
              {s.time}: {s.booked}/{slots.capacity}
              {s.bookings.length ? ` (${s.bookings.map((b) => `${b.bookingNumber} ${b.customer}`).join(', ')})` : ''}
            </li>
          ))}
        </ul>
      ) : null}
    </fieldset>
  );
}
