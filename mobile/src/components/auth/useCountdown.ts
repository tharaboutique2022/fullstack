import { useCallback, useEffect, useState } from 'react';

/** Counts down whole seconds (for the "resend code" delay). */
export function useCountdown() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (seconds <= 0) return;
    const id = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [seconds]);
  const start = useCallback((value: number) => setSeconds(value), []);
  return { seconds, start };
}
