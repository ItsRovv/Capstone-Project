// labelLg shows a fuller label on lg+ screens while `label` stays short for
// narrow ones — keeps dense form grids readable at every width.
function LabelText({ label, labelLg }) {
  if (!labelLg) return label;
  return (
    <>
      <span className="hidden lg:inline">{labelLg}</span>
      <span className="lg:hidden">{label}</span>
    </>
  );
}

export function Input({ label, labelLg, error, hint, className = '', id, ...rest }) {
  const inputId = id || `in-${label?.replace(/\s+/g, '-').toLowerCase()}`;
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={inputId} className="block text-sm font-medium text-ink-700">
          <LabelText label={label} labelLg={labelLg} />
        </label>
      )}
      <input
        id={inputId}
        className={`input-base ${error ? 'border-red-400 focus:border-red-400 focus:ring-red-200' : ''} ${className}`}
        {...rest}
      />
      {error && <p className="text-xs text-red-600">{error}</p>}
      {!error && hint && <p className="text-xs text-ink-500">{hint}</p>}
    </div>
  );
}

export function Textarea({ label, labelLg, error, hint, className = '', id, rows = 4, ...rest }) {
  const inputId = id || `ta-${label?.replace(/\s+/g, '-').toLowerCase()}`;
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={inputId} className="block text-sm font-medium text-ink-700">
          <LabelText label={label} labelLg={labelLg} />
        </label>
      )}
      <textarea
        id={inputId}
        rows={rows}
        className={`input-base resize-y ${error ? 'border-red-400 focus:border-red-400 focus:ring-red-200' : ''} ${className}`}
        {...rest}
      />
      {error && <p className="text-xs text-red-600">{error}</p>}
      {!error && hint && <p className="text-xs text-ink-500">{hint}</p>}
    </div>
  );
}

export function Select({ label, labelLg, error, hint, children, className = '', id, ...rest }) {
  const inputId = id || `sel-${label?.replace(/\s+/g, '-').toLowerCase()}`;
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={inputId} className="block text-sm font-medium text-ink-700">
          <LabelText label={label} labelLg={labelLg} />
        </label>
      )}
      <select
        id={inputId}
        className={`input-base pr-9 ${error ? 'border-red-400 focus:border-red-400 focus:ring-red-200' : ''} ${className}`}
        {...rest}
      >
        {children}
      </select>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {!error && hint && <p className="text-xs text-ink-500">{hint}</p>}
    </div>
  );
}
