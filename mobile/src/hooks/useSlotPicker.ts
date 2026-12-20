import { useCallback, useMemo } from 'react';
import { addDaysToDateOnly, todayDateOnly } from '@ecomm/shared';
import { useDayAvailability, useMonthAvailability } from '@/hooks/useCatalog';

/** Availability for the booking date strip (14 days) and the slots of the selected date. */
export function useSlotPicker(providerId: string, selectedDate: string, days = 14) {
  const today = todayDateOnly();
  const firstMonth = today.slice(0, 7);
  const lastMonth = addDaysToDateOnly(today, days - 1).slice(0, 7);
  const monthA = useMonthAvailability(providerId, firstMonth);
  const monthB = useMonthAvailability(providerId, lastMonth === firstMonth ? '' : lastMonth);
  const day = useDayAvailability(providerId, selectedDate);

  const availableDates = useMemo(() => {
    if (!monthA.data) return undefined;
    const set = new Set<string>();
    for (const m of [monthA.data, monthB.data]) {
      for (const d of m?.days ?? []) if (d.available > 0) set.add(d.date);
    }
    return set;
  }, [monthA.data, monthB.data]);

  const slots = useMemo(
    () => (day.data?.slots ?? []).filter((s) => s.available).map((s) => s.time),
    [day.data]
  );

  const refresh = useCallback(
    () => Promise.all([monthA.refetch(), monthB.refetch(), day.refetch()]),
    [monthA, monthB, day]
  );

  return { availableDates, slots, refresh, isLoadingSlots: day.isLoading };
}
