import { useEffect, useState } from 'react';
import { Modal } from './UI/Modal';
import { Button } from './UI/Button';
import { Icon } from './Icon';
import { pregnancyService } from '../services/pregnancyService';
import { vitalAlerts } from '../lib/vitals';

const CONSULTATION_TYPES = [
  { value: 'normal', label: 'Normal Consultation', description: 'General check-up — not pregnancy related' },
  { value: 'prenatal', label: 'Prenatal Consultation', description: 'Pregnancy check-up (buntis)' },
  { value: 'postnatal', label: 'Postnatal Consultation', description: 'Check-up after giving birth' }
];

// Per-type accent — same palette as the queue badges (sky/violet/teal) so the
// selected card reads in the type's own color instead of generic green.
const TYPE_TONE = {
  normal: { selected: 'border-sky-400 bg-sky-50/60', radio: 'accent-sky-600' },
  prenatal: { selected: 'border-violet-400 bg-violet-50/60', radio: 'accent-violet-600' },
  postnatal: { selected: 'border-teal-400 bg-teal-50/60', radio: 'accent-teal-600' }
};

const TRIMESTER_OPTIONS = [
  { value: '1', label: '1st Trimester', hint: 'weeks 1–13' },
  { value: '2', label: '2nd Trimester', hint: 'weeks 14–27' },
  { value: '3', label: '3rd Trimester', hint: 'weeks 28+' }
];

const blankVitals = { bp: '', pulse: '', temperature: '', weight_kg: '', height_cm: '' };

export function ConsultationTypeModal({ open, patient, loading, onClose, onSelect, defaultType }) {
  const [step, setStep] = useState(1);
  const [type, setType] = useState(defaultType || 'normal');
  const [trimester, setTrimester] = useState(null);
  const [suggested, setSuggested] = useState(null);
  const [vitals, setVitals] = useState(blankVitals);

  // Reset to the requested defaults each time the modal opens.
  useEffect(() => {
    if (open) {
      setStep(1);
      setType(defaultType || 'normal');
      setTrimester(null);
      setSuggested(null);
      setVitals(blankVitals);
    }
  }, [open, defaultType]);

  // Pre-select the trimester from the patient's active pregnancy (weeks or LMP)
  // so staff don't have to guess it at queue time.
  useEffect(() => {
    if (type !== 'prenatal' || !patient?.id) return undefined;
    let cancelled = false;
    pregnancyService
      .listForPatient(patient.id)
      .then((rows) => {
        if (cancelled) return;
        const active = (rows || []).find(
          (p) => !['delivered', 'discharged', 'completed'].includes(String(p.status || '').toLowerCase())
        );
        if (!active) return;
        let weeks = active.weeks != null && active.weeks !== '' ? Number(active.weeks) : null;
        if ((weeks == null || Number.isNaN(weeks)) && active.lmp) {
          weeks = Math.max(0, Math.floor((Date.now() - new Date(active.lmp)) / (7 * 86400000)));
        }
        if (!Number.isFinite(weeks)) return;
        const tri = weeks < 14 ? '1' : weeks < 28 ? '2' : '3';
        setSuggested(tri);
        setTrimester((t) => t || tri);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [type, patient?.id]);

  const vitalsFilled = Object.values(vitals).some((v) => String(v).trim() !== '');
  const alerts = vitalsFilled
    ? vitalAlerts({ bp: vitals.bp, temperature: vitals.temperature, pulse_rate: vitals.pulse })
    : [];

  function buildPayload(includeVitals) {
    const intakeVitals = includeVitals && vitalsFilled
      ? Object.fromEntries(Object.entries(vitals).map(([k, v]) => [k, String(v).trim()]).filter(([, v]) => v !== ''))
      : null;
    return {
      type,
      trimester: type === 'prenatal' ? trimester : null,
      intakeVitals,
      vitalsFlagged: Boolean(includeVitals && intakeVitals && alerts.length > 0)
    };
  }

  return (
    <Modal open={open} onClose={onClose} title="Add to queue" size="sm">
      {/* Segmented step indicator — functional wayfinding, not decoration */}
      <div className="flex items-center gap-1.5 mb-3" role="img" aria-label={`Step ${step} of 2`}>
        {[1, 2].map((s) => (
          <span
            key={s}
            className={`h-1 rounded-full transition-all duration-300 ${
              s <= step ? 'bg-primary-500 w-8' : 'bg-ink-200 w-4'
            }`}
          />
        ))}
        <span className="ml-1.5 text-[11px] font-medium text-ink-400">
          {step === 1 ? 'Consultation type' : 'Baseline vitals'}
        </span>
      </div>
      <p className="text-sm text-ink-600 mb-3">
        {step === 1 ? (
          <>Consultation type for <strong>{patient?.first_name} {patient?.last_name}</strong>:</>
        ) : (
          <>
            Baseline vitals for <strong>{patient?.first_name} {patient?.last_name}</strong> — optional.
            {type !== 'normal' && (
              <span className="ml-1.5 inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide bg-primary-100 text-primary-700 align-middle">
                {CONSULTATION_TYPES.find((t) => t.value === type)?.label.replace(' Consultation', '')}
                {type === 'prenatal' && trimester ? ` · ${trimester}${trimester === '1' ? 'st' : trimester === '2' ? 'nd' : 'rd'} trimester` : ''}
              </span>
            )}
          </>
        )}
      </p>

      {step === 1 ? (
        <>
          <div className="space-y-2">
            {CONSULTATION_TYPES.map((t) => {
              const tone = TYPE_TONE[t.value];
              return (
              <label
                key={t.value}
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  type === t.value
                    ? tone.selected
                    : 'border-ink-200 hover:border-ink-300'
                }`}
              >
                <input
                  type="radio"
                  name="consultation_type"
                  value={t.value}
                  checked={type === t.value}
                  onChange={() => setType(t.value)}
                  className={`w-4 h-4 mt-0.5 ${tone.radio}`}
                />
                <span>
                  <span className="block text-sm font-medium text-ink-900">{t.label}</span>
                  <span className="block text-xs text-ink-500">{t.description}</span>
                </span>
              </label>
              );
            })}
          </div>
          {type === 'prenatal' && (
            <div className="mt-3">
              <p className="text-xs font-semibold text-ink-600 uppercase tracking-wider mb-1.5">Trimester</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {TRIMESTER_OPTIONS.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() => setTrimester(trimester === t.value ? null : t.value)}
                    className={`rounded-lg border px-2 py-1.5 text-xs text-center transition-colors ${
                      trimester === t.value
                        ? 'border-pink-400 bg-pink-50 text-pink-700 font-semibold'
                        : 'border-ink-200 text-ink-600 hover:border-pink-300'
                    }`}
                  >
                    {t.label}
                    <span className="block text-[11px] font-normal text-ink-400">{t.hint}</span>
                  </button>
                ))}
              </div>
              {suggested && trimester === suggested && (
                <p className="mt-1.5 text-[11px] text-ink-500">Auto-suggested from the patient's pregnancy record — tap again to change.</p>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button onClick={() => setStep(2)}>Continue</Button>
          </div>
        </>
      ) : (
        <>
          <div className="rounded-lg border border-ink-200 px-3 py-3 space-y-2">
            <p className="text-[11px] text-ink-500">
              Taken at the desk? Enter them here — the consult form will be pre-filled.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="block text-[11px] font-medium text-ink-600 mb-1">BP (sys/dia)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={vitals.bp}
                  onChange={(e) => setVitals((v) => ({ ...v, bp: e.target.value }))}
                  placeholder="120/80"
                  className="input-base !py-1.5 !text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-medium text-ink-600 mb-1">Pulse (bpm)</span>
                <input
                  type="number"
                  min="0"
                  value={vitals.pulse}
                  onChange={(e) => setVitals((v) => ({ ...v, pulse: e.target.value }))}
                  placeholder="72"
                  className="input-base !py-1.5 !text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-medium text-ink-600 mb-1">Temp (°C)</span>
                <input
                  type="number"
                  step="0.1"
                  min="30"
                  max="45"
                  value={vitals.temperature}
                  onChange={(e) => setVitals((v) => ({ ...v, temperature: e.target.value }))}
                  placeholder="36.8"
                  className="input-base !py-1.5 !text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-medium text-ink-600 mb-1">Weight (kg)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={vitals.weight_kg}
                  onChange={(e) => setVitals((v) => ({ ...v, weight_kg: e.target.value }))}
                  placeholder="55"
                  className="input-base !py-1.5 !text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-medium text-ink-600 mb-1">Height (cm)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={vitals.height_cm}
                  onChange={(e) => setVitals((v) => ({ ...v, height_cm: e.target.value }))}
                  placeholder="160"
                  className="input-base !py-1.5 !text-sm"
                />
              </label>
            </div>
            {alerts.length > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
                <span className="font-semibold inline-flex items-center gap-1">
                  <Icon.AlertTriangle width={13} height={13} /> Abnormal:
                </span>{' '}
                {alerts.join(' · ')} — the clinician will see this flagged in the queue.
              </div>
            )}
          </div>
          <div className="flex justify-between gap-2 mt-4">
            <Button variant="secondary" onClick={() => setStep(1)} disabled={loading}>Back</Button>
            {vitalsFilled ? (
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => onSelect(buildPayload(false))} disabled={loading}>
                  Queue without vitals
                </Button>
                <Button onClick={() => onSelect(buildPayload(true))} loading={loading}>
                  Add to queue
                </Button>
              </div>
            ) : (
              <Button variant="secondary" onClick={() => onSelect(buildPayload(false))} disabled={loading}>
                Skip vitals
              </Button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
