import { useEffect, useState } from 'react';

export function Skeleton({ className = '' }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

// A stand-in for a table/list that keeps the page's shape while data loads,
// then hands off to the real content with a short cross-fade.
export function ListSkeleton({ rows = 6, className = '' }) {
  return (
    <div className={`space-y-2 ${className}`} aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 rounded-lg border border-ink-100 bg-white px-4 py-3">
          <Skeleton className="h-8 w-8 rounded-full flex-shrink-0" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-1/4" />
          </div>
          <Skeleton className="h-6 w-16 rounded-md" />
        </div>
      ))}
    </div>
  );
}

// Table-shaped placeholder — header strip plus rows of cell bars.
export function TableSkeleton({ rows = 6, cols = 5, bare = false, className = '' }) {
  const widths = ['w-3/5', 'w-2/5', 'w-1/2', 'w-2/5', 'w-1/3', 'w-1/2'];
  return (
    <div className={`${bare ? '' : 'overflow-hidden rounded-xl border border-ink-100 bg-white'} ${className}`} aria-hidden="true">
      <div className="flex items-center gap-4 border-b border-ink-100 px-4 py-3">
        {Array.from({ length: cols }).map((_, i) => (
          <Skeleton key={i} className={`h-3 ${widths[i % widths.length]} flex-shrink-0`} />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex items-center gap-4 border-b border-ink-50 px-4 py-3.5 last:border-b-0">
          {Array.from({ length: cols }).map((_, c) => (
            <Skeleton
              key={c}
              className={c === 0 ? 'h-7 w-7 rounded-full flex-shrink-0' : `h-3.5 ${widths[(r + c) % widths.length]} flex-shrink-0`}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

// Grid of card placeholders — ward beds, stat tiles, etc.
export function CardGridSkeleton({ count = 6, className = '' }) {
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-3 gap-3 ${className}`} aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="card p-4 space-y-2.5">
          <Skeleton className="h-3 w-1/3" />
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-3 w-4/5" />
        </div>
      ))}
    </div>
  );
}

/**
 * Skeleton → content handoff: the skeleton fades out while the real content
 * fades in, so loading never hard-cuts and the layout never doubles in
 * height. Keep `loading` true only for the initial fetch — silent refreshes
 * should not retrigger it.
 *
 * Phases: 'loading' (skeleton in flow) → 'fading' (content in flow, skeleton
 * absolutely overlaying it while it fades) → 'done' (content only).
 */
export function Swap({ loading, skeleton, children, className = '', contentClassName = 'space-y-4' }) {
  const [phase, setPhase] = useState(loading ? 'loading' : 'done');

  useEffect(() => {
    if (loading) {
      setPhase('loading');
    } else {
      // Content mounts immediately; the skeleton lingers as an overlay while it fades.
      setPhase((p) => (p === 'loading' ? 'fading' : p));
    }
  }, [loading]);

  useEffect(() => {
    if (phase !== 'fading') return undefined;
    const t = setTimeout(() => setPhase('done'), 240);
    return () => clearTimeout(t);
  }, [phase]);

  return (
    <div className={`relative ${className}`}>
      {phase !== 'loading' && <div className={`animate-fade-in ${contentClassName}`}>{children}</div>}
      {phase !== 'done' && (
        <div
          className={
            phase === 'loading'
              ? ''
              : 'absolute inset-0 z-10 overflow-hidden bg-cream transition-opacity duration-200 ease-out opacity-0'
          }
          aria-hidden="true"
        >
          {skeleton}
        </div>
      )}
    </div>
  );
}
