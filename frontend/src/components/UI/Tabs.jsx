import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Tab bar with a gliding indicator — the active marker slides to the tapped
 * tab instead of snapping (transitions.dev "tabs sliding").
 *
 * variant="underline" — hairline bar under the active tab (default)
 * variant="pill"     — filled pill behind the active tab
 */
export function Tabs({ tabs, active, onChange, variant = 'underline', className = '', ariaLabel }) {
  const wrapRef = useRef(null);
  const btnRefs = useRef({});
  const [pos, setPos] = useState(null); // { left, width }

  const measure = () => {
    const el = btnRefs.current[active];
    if (!el) return;
    setPos({ left: el.offsetLeft, width: el.offsetWidth });
    // Keep the active tab inside the scrollable tab bar — on narrow screens
    // the selected tab can sit outside the visible area and look "gone".
    const wrap = wrapRef.current;
    if (wrap) {
      const left = el.offsetLeft;
      const right = left + el.offsetWidth;
      if (left < wrap.scrollLeft) wrap.scrollLeft = left;
      else if (right > wrap.scrollLeft + wrap.clientWidth) wrap.scrollLeft = right - wrap.clientWidth;
    }
  };

  // Re-measure when the active tab or the tab set changes, and on resize.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(measure, [active, tabs.map((t) => t.key || t).join('|')]);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(measure);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isPill = variant === 'pill';
  return (
    <div
      ref={wrapRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`relative flex gap-1 overflow-x-auto ${isPill ? '' : 'border-b border-ink-100'} ${className}`}
    >
      {isPill && pos && (
        <span
          aria-hidden="true"
          className="absolute top-0 bottom-0 rounded-lg bg-primary-600 transition-all duration-300"
          style={{
            left: pos.left,
            width: pos.width,
            transitionTimingFunction: 'cubic-bezier(0.34, 1.4, 0.64, 1)'
          }}
        />
      )}
      {tabs.map((t) => {
        const key = typeof t === 'string' ? t : t.key;
        const label = typeof t === 'string' ? t : t.label;
        const isActive = active === key;
        return (
          <button
            key={key}
            ref={(el) => { btnRefs.current[key] = el; }}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(key)}
            className={`relative z-10 whitespace-nowrap font-medium transition-colors duration-200 ${
              isPill
                ? `px-3 py-1.5 rounded-lg text-sm ${isActive ? 'text-white' : 'text-ink-600 hover:text-ink-900'}`
                : `px-4 py-2.5 text-sm border-b-2 ${isActive ? 'border-transparent text-primary-700' : 'border-transparent text-ink-500 hover:text-ink-800'}`
            }`}
          >
            {label}
          </button>
        );
      })}
      {!isPill && pos && (
        <span
          aria-hidden="true"
          className="absolute bottom-0 h-0.5 rounded-full bg-primary-500 pointer-events-none transition-all duration-300"
          style={{
            left: pos.left + 12,
            width: Math.max(pos.width - 24, 8),
            transitionTimingFunction: 'cubic-bezier(0.34, 1.4, 0.64, 1)'
          }}
        />
      )}
    </div>
  );
}
