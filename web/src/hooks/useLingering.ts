import { useEffect, useState } from 'react';

/**
 * The value, and for `ms` after it became null still the last one, so what
 * shows it can play its way out before it is removed. A new value meanwhile
 * takes over at once.
 */
export function useLingering<T>(value: T | null, ms: number): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);

  useEffect(() => {
    if (value !== null) return;
    const timer = window.setTimeout(() => setLast(null), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);

  return value ?? last;
}
