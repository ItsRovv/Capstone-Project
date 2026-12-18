import { useRef } from 'react';

const coarse = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Magnetic wrapper (transitions.dev "magnetic button"): the child leans ~35%
 * toward the pointer while it is within `range` px of centre, and springs back
 * on leave. Disabled on touch pointers and reduced motion.
 */
export function Magnetic({ children, strength = 0.35, range = 90, className = '' }) {
  const ref = useRef(null);
  const inner = useRef(null);

  const onMove = (e) => {
    if (coarse() || reduced() || !inner.current) return;
    const r = ref.current.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > range) {
      inner.current.style.transform = 'translate3d(0,0,0)';
      return;
    }
    // Ease out toward the edge of the range so the pull never feels linear.
    const pull = strength * (1 - dist / range + 0.35);
    inner.current.style.transform = `translate3d(${(dx * pull).toFixed(1)}px, ${(dy * pull).toFixed(1)}px, 0)`;
  };

  const onLeave = () => {
    if (inner.current) inner.current.style.transform = 'translate3d(0,0,0)';
  };

  return (
    <span
      ref={ref}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      className={`inline-flex ${className}`}
    >
      <span
        ref={inner}
        className="inline-flex w-full transition-transform duration-300"
        style={{ transitionTimingFunction: 'cubic-bezier(0.34, 1.56, 0.64, 1)' }}
      >
        {children}
      </span>
    </span>
  );
}
