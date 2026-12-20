import { parseIntakeVitals, intakeVitalsSummary } from '../lib/vitals';

// Shows the baseline vitals the front desk took at queue time. Rendered inside
// the consult form so the clinician sees today's readings (and any abnormal
// flag) before re-measuring — the patient never has to go through intake twice.
export function IntakeVitalsNote({ raw, flagged, at }) {
  const vitals = parseIntakeVitals(raw);
  if (!vitals) return null;
  const summary = intakeVitalsSummary(vitals);
  const when = at
    ? new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    : null;
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs ${
      flagged
        ? 'border-amber-300 bg-amber-50 text-amber-900'
        : 'border-sky-200 bg-sky-50 text-sky-900'
    }`}>
      <p className="font-semibold">
        Intake vitals{when ? ` — taken at ${when}` : ''}:
      </p>{' '}
      {summary}
      {flagged
        ? ' — abnormal reading flagged at queue time; recheck during this consult.'
        : ' — pre-filled below; update if anything changed.'}
    </div>
  );
}
