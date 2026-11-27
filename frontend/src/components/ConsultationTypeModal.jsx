import { useEffect, useState } from 'react';
import { Modal } from './UI/Modal';
import { Button } from './UI/Button';
import { pregnancyService } from '../services/pregnancyService';

const CONSULTATION_TYPES = [
  { value: 'normal', label: 'Normal Consultation', description: 'General check-up — not pregnancy related' },
  { value: 'prenatal', label: 'Prenatal Consultation', description: 'Pregnancy check-up (buntis)' },
  { value: 'postnatal', label: 'Postnatal Consultation', description: 'Check-up after giving birth' }
];

const TRIMESTER_OPTIONS = [
  { value: '1', label: '1st Trimester', hint: 'weeks 1–13' },
  { value: '2', label: '2nd Trimester', hint: 'weeks 14–27' },
  { value: '3', label: '3rd Trimester', hint: 'weeks 28+' }
];

export function ConsultationTypeModal({ open, patient, loading, onClose, onSelect, defaultType }) {
  const [type, setType] = useState(defaultType || 'normal');
  const [trimester, setTrimester] = useState(null);
  const [suggested, setSuggested] = useState(null);

  // Reset to the requested defaults each time the modal opens.
  useEffect(() => {
    if (open) {
      setType(defaultType || 'normal');
      setTrimester(null);
      setSuggested(null);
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
  return (
    <Modal open={open} onClose={onClose} title="Add to queue" size="sm">
      <p className="text-sm text-ink-600 mb-3">
        Consultation type for <strong>{patient?.first_name} {patient?.last_name}</strong>:
      </p>
      <div className="space-y-2">
        {CONSULTATION_TYPES.map((t) => (
          <label
            key={t.value}
            className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
              type === t.value
                ? 'border-primary-400 bg-primary-50/50'
                : 'border-ink-200 hover:border-primary-300'
            }`}
          >
            <input
              type="radio"
              name="consultation_type"
              value={t.value}
              checked={type === t.value}
              onChange={() => setType(t.value)}
              className="w-4 h-4 mt-0.5 accent-primary-600"
            />
            <span>
              <span className="block text-sm font-medium text-ink-900">{t.label}</span>
              <span className="block text-xs text-ink-500">{t.description}</span>
            </span>
          </label>
        ))}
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
                <span className="block text-[10px] font-normal text-ink-400">{t.hint}</span>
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
        <Button onClick={() => onSelect(type === 'prenatal' ? { type, trimester } : type)} loading={loading}>Add to queue</Button>
      </div>
    </Modal>
  );
}
