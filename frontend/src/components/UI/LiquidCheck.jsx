import { useId } from 'react';

/**
 * Checkbox with a liquid fill and a drawn check (transitions.dev "checkbox
 * check" / "liquid" family). The fill rises like liquid, then the stroke
 * draws on. `tone="danger"` for warning-sign rows.
 *
 * Renders a real <input type="checkbox"> for a11y — pair with a <label>.
 */
export function LiquidCheck({ checked, onChange, disabled, tone = 'primary', className = '', id, ...rest }) {
  const autoId = useId();
  const inputId = id || autoId;
  const danger = tone === 'danger';
  const on = danger ? 'bg-red-600 border-red-600' : 'bg-primary-600 border-primary-600';
  const liquid = danger ? 'bg-red-500' : 'bg-primary-500';

  return (
    <span className={`relative inline-flex h-5 w-5 flex-shrink-0 ${className}`}>
      <input
        id={inputId}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange?.(e.target.checked, e)}
        className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        {...rest}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 overflow-hidden rounded-md border-2 transition-colors duration-200 peer-focus-visible:ring-2 peer-focus-visible:ring-primary-400 peer-focus-visible:ring-offset-1 ${
          checked ? on : 'border-ink-300 bg-white group-hover:border-ink-400'
        } ${disabled ? 'opacity-60' : ''}`}
      >
        {/* Liquid fill rises from the bottom */}
        <span
          className={`absolute inset-x-0 top-0 h-full ${liquid} transition-transform duration-500 ease-[cubic-bezier(0.5,0,0.2,1)]`}
          style={{ transform: checked ? 'translateY(0)' : 'translateY(101%)' }}
        />
        {/* Check stroke draws on after the fill lands */}
        <svg
          viewBox="0 0 20 20"
          className="absolute inset-0 h-full w-full"
          fill="none"
        >
          <path
            d="M4.5 10.5l3.5 3.5 7.5-8"
            stroke="white"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="20"
            strokeDashoffset={checked ? 0 : 20}
            style={{ transition: 'stroke-dashoffset 0.28s ease-out 0.18s' }}
          />
        </svg>
      </span>
    </span>
  );
}
