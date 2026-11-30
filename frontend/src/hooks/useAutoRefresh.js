import { useEffect, useRef } from 'react';

/**
 * Calls `fn(silent=true)` every `intervalMs` while the page is visible.
 * `silent` lets callers skip loading spinners and error toasts so the UI
 * updates in place like a normal website. Polling pauses when the tab is
 * hidden and resumes (with an immediate refresh) when it becomes visible.
 */
export function useAutoRefresh(fn, intervalMs = 10000) {
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    const tick = () => {
      if (!document.hidden) fnRef.current(true);
    };
    const timer = setInterval(tick, intervalMs);
    const onVisible = () => {
      if (!document.hidden) fnRef.current(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intervalMs]);
}
