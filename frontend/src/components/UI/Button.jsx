import { useEffect, useRef, useState } from 'react';
import { Spinner } from './Spinner';
import { Icon } from '../Icon';

export const buttonVariants = {
  primary:
    'bg-primary-700 text-white hover:bg-primary-800 active:bg-primary-900 focus-visible:ring-primary-300',
  secondary:
    'bg-white text-ink-800 border border-ink-300 hover:bg-ink-50 hover:border-ink-400 active:bg-ink-100 focus-visible:ring-ink-200',
  ghost:
    'text-ink-700 hover:bg-ink-100 active:bg-ink-200 focus-visible:ring-ink-200',
  danger:
    'bg-red-600 text-white hover:bg-red-700 active:bg-red-800 focus-visible:ring-red-300'
};

export const buttonSizes = {
  sm: 'px-3 py-1.5 text-sm',
  md: 'px-4 py-2.5 text-sm',
  lg: 'px-5 py-3 text-base'
};

const variants = buttonVariants;
const sizes = buttonSizes;

// Button → progress morph: while `loading` the label collapses and the button
// shrinks to a spinner disc; pass `success` briefly after a completed action
// and it springs open into a drawn check before the caller resets it.
export function Button({
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  success = false,
  disabled = false,
  type = 'button',
  className = '',
  ...rest
}) {
  const done = success && !loading;
  return (
    <button
      type={type}
      disabled={disabled || loading || done}
      className={`btn-base ${variants[variant]} ${sizes[size]} ${done ? 'btn-success' : ''} ${className}`}
      {...rest}
    >
      {loading ? (
        <span className="btn-morph" key="loading"><Spinner size="sm" className="text-current" /></span>
      ) : done ? (
        <span className="btn-morph inline-flex items-center gap-2" key="done">
          <Icon.Check width={16} height={16} strokeWidth={2.5} className="animate-scale-in" /> Saved
        </span>
      ) : (
        <span className="btn-morph" key="idle">{children}</span>
      )}
    </button>
  );
}

// Convenience: run an async action and flash the success state for `ms`.
export function useButtonSuccess(ms = 1400) {
  const [success, setSuccess] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const flash = () => {
    setSuccess(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSuccess(false), ms);
  };
  return [success, flash];
}
