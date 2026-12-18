import { useCallback, useEffect, useRef, useState } from 'react';
import { buttonVariants, buttonSizes } from './Button';

const HOLD_MS = 900;

/**
 * Press-and-hold confirm button (transitions.dev "hold to confirm").
 * A fill sweeps across while pressed; releasing early rewinds and cancels.
 * Keyboard: hold Space or Enter. `onConfirm` fires once, on completion.
 */
export function HoldButton({
  onConfirm,
  children,
  variant = 'danger',
  size = 'md',
  duration = HOLD_MS,
  disabled = false,
  className = '',
  ...rest
}) {
  const [holding, setHolding] = useState(false);
  const [done, setDone] = useState(false);
  const timer = useRef(null);
  const fillRef = useRef(null);

  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
    if (fillRef.current) {
      fillRef.current.style.transitionDuration = '160ms';
      fillRef.current.style.transform = 'scaleX(0)';
    }
  }, []);

  const start = useCallback(() => {
    if (disabled || done || timer.current) return;
    setHolding(true);
    if (fillRef.current) {
      fillRef.current.style.transitionDuration = `${duration}ms`;
      fillRef.current.style.transitionTimingFunction = 'linear';
      // Force reflow so the transform transition runs from 0.
      fillRef.current.getBoundingClientRect();
      fillRef.current.style.transform = 'scaleX(1)';
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      setHolding(false);
      setDone(true);
      onConfirm?.();
      setTimeout(() => setDone(false), 600);
    }, duration);
  }, [disabled, done, duration, onConfirm]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={(e) => { if (e.pointerType === 'mouse' && e.button !== 0) return; start(); }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); start(); } }}
      onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') cancel(); }}
      onBlur={cancel}
      className={`btn-base relative overflow-hidden ${buttonVariants[variant]} ${buttonSizes[size]} ${done ? 'opacity-90' : ''} ${className}`}
      {...rest}
    >
      <span
        ref={fillRef}
        aria-hidden="true"
        className="absolute inset-0 bg-white/25 origin-left"
        style={{ transform: 'scaleX(0)' }}
      />
      <span className={`relative z-10 inline-flex items-center gap-2 ${holding ? 'opacity-80' : ''}`}>
        {children}
        <span className="text-[11px] font-bold uppercase tracking-wider opacity-70">
          {done ? 'Done' : 'Hold'}
        </span>
      </span>
    </button>
  );
}
