import { Input } from './UI/Input';
import { suggestNextVisit } from '../lib/followup';

// Date input for the next visit with a one-tap suggestion based on the
// consultation type and schedule (ANC trimester gaps, postnatal series,
// ~2 weeks for normal). The suggestion is a hint, never forced.
export function NextVisitField({ type, value, onChange, visitDate, trimester, visitNo, label = 'Next Visit' }) {
  const suggestion = suggestNextVisit(type, { visitDate, trimester, visitNo });
  return (
    <div>
      <Input type="date" label={label} value={value} onChange={onChange} />
      {suggestion.date && (
        <button
          type="button"
          onClick={() => onChange({ target: { value: suggestion.date } })}
          className="mt-1 text-xs font-medium text-primary-700 hover:text-primary-800 hover:underline"
          title="Fill in the suggested date — you can still change it"
        >
          Suggested: {suggestion.date} ({suggestion.label}) — tap to use
        </button>
      )}
    </div>
  );
}
