import { useEffect, useState } from 'react';

// Warns staff when API requests are failing (server asleep/unreachable) so the
// data on screen isn't mistaken for fresh — pages keep polling and recover on
// their own once the server answers again.
export function ApiStatusBanner() {
  const [down, setDown] = useState(false);
  const [lastOk, setLastOk] = useState(null);

  useEffect(() => {
    const onStatus = (e) => {
      setDown(!e.detail.ok);
      if (e.detail.ok) setLastOk(e.detail.at);
    };
    window.addEventListener('lc:api-status', onStatus);
    return () => window.removeEventListener('lc:api-status', onStatus);
  }, []);

  if (!down) return null;

  const lastOkLabel = lastOk
    ? new Date(lastOk).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    : null;

  return (
    <div className="flex-shrink-0 bg-amber-500 text-white text-center text-sm py-2 px-4 font-medium print:hidden">
      ⚠ Can&apos;t reach the server — the data on screen may be outdated
      {lastOkLabel ? ` (last updated ${lastOkLabel})` : ''}. Retrying automatically…
    </div>
  );
}
