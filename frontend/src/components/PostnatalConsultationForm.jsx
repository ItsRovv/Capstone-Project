import { useEffect, useState } from 'react';
import { useDraftState } from '../hooks/useFormDraft';
import { Input, Select, Textarea } from './UI/Input';
import { Button } from './UI/Button';
import { useToast } from './UI/Toast';
import { useAuth } from '../contexts/AuthContext';
import { pregnancyService } from '../services/pregnancyService';
import { consultationService } from '../services/consultationService';
import { admissionService } from '../services/admissionService';
import { apiError } from '../services/api';
import { patientService } from '../services/patientService';
import { DeliveryLocationField } from './ConsultationForm';
import { vitalAlerts } from '../lib/vitals';
import { ConsultItemsPicker } from './ConsultItemsPicker';
import { NextVisitField } from './NextVisitField';

// Services shown on the paper POSTPARTUM CARE RECORD.
const SUPPLEMENT_SERVICES = [
  { key: 'tetanus', label: 'Tetanus Immunization' },
  { key: 'mms', label: 'MMS' },
  { key: 'iron', label: 'Iron' },
  { key: 'folic_acid', label: 'Folic Acid' },
  { key: 'calcium', label: 'Calcium' }
];
const PLAIN_SERVICES = [
  { key: 'counseling', label: 'Counseling' },
  { key: 'mental_health', label: 'Mental Health' },
  { key: 'family_planning', label: 'Family Planning' },
  { key: 'nutrition_counseling', label: 'Nutrition Counseling' },
  { key: 'lactation_management', label: 'Lactation Management' }
];

const blankVisit = {
  visit_date: new Date().toISOString().slice(0, 10),
  bp: '',
  temperature: '',
  weight_kg: '',
  general_survey: '',
  ob_history: '',
  services: {},
  referred: false,
  referral_reason: '',
  provider_name: '',
  next_visit: ''
};

function blankServices() {
  const s = {};
  SUPPLEMENT_SERVICES.forEach(({ key }) => { s[key] = { given: false, qty: '' }; });
  PLAIN_SERVICES.forEach(({ key }) => { s[key] = false; });
  return s;
}

// Postgres TIME comes back as "HH:MM:SS"; <input type="time"> wants "HH:MM".
const toTimeInput = (v) => (v ? String(v).slice(0, 5) : '');

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function PostnatalConsultationForm({ patientId, initial, submitting, onCancel, onSubmit }) {
  const toast = useToast();
  const { user } = useAuth();
  const providerName = user?.name || '';

  const [loading, setLoading] = useState(true);
  const [patient, setPatient] = useState(null);
  const [pregnancy, setPregnancy] = useState(null);
  const [delivery, setDelivery] = useState(null);
  const [savingScreening, setSavingScreening] = useState(null);
  const [previousVisits, setPreviousVisits] = useState([]);
  const [lastVisit, setLastVisit] = useState(null);
  const draftBase = initial?.id ? `consult:postnatal:edit:${initial.id}` : `consult:postnatal:${patientId || 'new'}`;
  // When editing, the saved visit's postnatal_data seeds the initial value —
  // a stored draft still wins over it inside useDraftState.
  const [visit, setVisit, visitDraft] = useDraftState(
    draftBase && `${draftBase}:visit`,
    (() => {
      const base = { ...blankVisit, services: blankServices(), provider_name: providerName };
      const data = initial?.postnatal_data;
      if (!data) return base;
      const seeded = { ...base, ...Object.fromEntries(Object.keys(blankVisit).map((k) => [k, data[k] ?? base[k]])) };
      seeded.services = { ...blankServices(), ...(data.services || {}) };
      return seeded;
    })()
  );
  const [manualDod, setManualDod, dodDraft] = useDraftState(draftBase && `${draftBase}:manualDod`, '');
  const [times, setTimes, timesDraft] = useDraftState(
    draftBase && `${draftBase}:times`,
    { consult_start: toTimeInput(initial?.consult_start), consult_end: toTimeInput(initial?.consult_end) }
  );
  const [rxItems, setRxItems, rxItemsDraft] = useDraftState(draftBase && `${draftBase}:rxItems`, []);

  // Editing keeps the saved visit number; a visit being edited is not "previous".
  const visitNo = initial?.postnatal_data?.visit_no ?? previousVisits.length + 1;

  useEffect(() => {
    setVisit((v) => (v.provider_name ? v : { ...v, provider_name: providerName }));
  }, [providerName]);

  // Load patient context, latest pregnancy, latest delivery, and prior postnatal visits.
  useEffect(() => {
    let cancelled = false;
    if (!patientId) {
      setLoading(false);
      return;
    }
    Promise.all([
      pregnancyService.listForPatient(patientId).catch(() => []),
      admissionService.latestDelivery(patientId).catch(() => null),
      consultationService.listForPatient(patientId).catch(() => []),
      patientService.get(patientId).catch(() => null)
    ]).then(([pregnancies, latestDelivery, consultations, patientData]) => {
      if (cancelled) return;
      setPregnancy(pregnancies?.[0] || null);
      setDelivery(latestDelivery || null);
      setPatient(patientData || null);
      const postnatal = (consultations || []).filter((c) => c.consultation_type === 'postnatal' && c.id !== initial?.id);
      setPreviousVisits(postnatal);
      const last = postnatal[0];
      if (last?.postnatal_data) {
        const d = last.postnatal_data;
        setLastVisit({ date: last.visit_date || d.visit_date, data: d });
        // OB history is stable context — carry it into empty fields on a fresh
        // form only. Vitals/findings/services are never copied: each postpartum
        // check re-measures them (standard EHR practice).
        if (!initial?.id && d.ob_history) {
          setVisit((v) => (v.ob_history ? v : { ...v, ob_history: d.ob_history }));
        }
      }
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [patientId]);

  const updateVisit = (field) => (e) => setVisit((v) => ({ ...v, [field]: e.target.value }));

  function toggleSupplement(key) {
    setVisit((v) => ({
      ...v,
      services: { ...v.services, [key]: { ...v.services[key], given: !v.services[key].given } }
    }));
  }

  function updateQty(key) {
    return (e) =>
      setVisit((v) => ({
        ...v,
        services: { ...v.services, [key]: { ...v.services[key], qty: e.target.value } }
      }));
  }

  function togglePlainService(key) {
    setVisit((v) => ({ ...v, services: { ...v.services, [key]: !v.services[key] } }));
  }

  function servicesSummary(data) {
    if (!data?.services) return '—';
    const parts = SUPPLEMENT_SERVICES.filter(({ key }) => data.services[key]?.given)
      .map(({ key, label }) => `${label}${data.services[key].qty ? ` x${data.services[key].qty}` : ''}`);
    const plain = PLAIN_SERVICES.filter(({ key }) => data.services[key]).map(({ label }) => label);
    return [...parts, ...plain].join(', ') || '—';
  }

  const careOf = (baby) => {
    const c = baby?.essential_care;
    if (Array.isArray(c)) return c;
    try { return JSON.parse(c || '[]'); } catch { return []; }
  };

  // Heel-prick newborn screening is collected after 24 hours from birth —
  // record it here at the first postnatal visit if it wasn't done before
  // discharge. Saves immediately; not part of the consult payload.
  async function toggleScreening(baby) {
    const care = careOf(baby);
    const done = care.includes('newborn_screening');
    const next = done ? care.filter((c) => c !== 'newborn_screening') : [...care, 'newborn_screening'];
    setSavingScreening(baby.id);
    try {
      await admissionService.updateNewbornCare(delivery.admission_id, baby.id, next);
      setDelivery((d) => ({ ...d, newborns: d.newborns.map((b) => (b.id === baby.id ? { ...b, essential_care: next } : b)) }));
      toast.success(done ? 'Screening mark removed' : 'Newborn screening recorded');
    } catch (err) {
      toast.error(apiError(err, 'Could not save screening'));
    } finally {
      setSavingScreening(null);
    }
  }

  const screeningBabies = (delivery?.newborns || []).filter((b) => b.birth_status === 'live');

  async function handleSubmit(e) {
    e.preventDefault();
    if (!patientId && !initial?.id) {
      toast.error('Missing patient');
      return;
    }
    const givenSupplements = SUPPLEMENT_SERVICES.filter(({ key }) => visit.services[key]?.given)
      .map(({ key, label }) => `${label}${visit.services[key].qty ? ` x${visit.services[key].qty}` : ''}`)
      .join(', ');
    const rxText = rxItems.length
      ? rxItems.map((v) => `${v.label}${v.hint ? ` — ${v.hint}` : ''}`).join('\n')
      : null;
    const payload = {
      patient_id: patientId,
      consultation_type: 'postnatal',
      chief_complaint: 'Postnatal check-up',
      subjective: visit.general_survey || visit.ob_history || null,
      prescription: [givenSupplements, rxText].filter(Boolean).join('\n') || null,
      consult_start: times.consult_start || null,
      consult_end: times.consult_end || null,
      next_visit: visit.next_visit || null,
      rx_items: rxItems.length ? rxItems : null,
      postnatal_data: {
        visit_no: visitNo,
        visit_date: visit.visit_date,
        bp: visit.bp,
        temperature: visit.temperature,
        weight_kg: visit.weight_kg,
        general_survey: visit.general_survey,
        ob_history: visit.ob_history,
        services: visit.services,
        referred: visit.referred,
        referral_reason: visit.referral_reason,
        provider_name: visit.provider_name,
        next_visit: visit.next_visit,
        delivery_date: delivery?.delivered_at || manualDod || null
      },
      ai_summary_used: false
    };
    try {
      await onSubmit(payload);
      visitDraft.clear();
      dodDraft.clear();
      timesDraft.clear();
      rxItemsDraft.clear();
    } catch {
      // Parent already surfaced the error; keep the draft for retry.
    }
  }

  const patientInfo = patient?.personal_info?.mother || patient?.personal_info?.mommy || {};
  const pin = patientInfo.philhealth_pin || '';
  const gpText = pregnancy?.gp || pregnancy?.ob_index || '';

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {loading ? (
        <p className="text-sm text-ink-500 py-4 text-center">Loading postpartum record…</p>
      ) : (
        <>
          {/* Part I — auto-filled patient info */}
          <div className="rounded-lg border border-primary-200 bg-primary-50/40 p-4 space-y-3">
            <p className="text-xs font-bold text-primary-700 uppercase tracking-wider">Postpartum Care Record — Patient Info</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
              <div><span className="text-ink-500">PhilHealth PIN:</span> <span className="font-medium text-ink-900">{pin || '—'}</span></div>
              <div><span className="text-ink-500">G_P:</span> <span className="font-medium text-ink-900">{gpText || '—'}</span></div>
              <div>
                <span className="text-ink-500">Date of Delivery:</span>{' '}
                {delivery?.delivered_at ? (
                  <span className="font-medium text-ink-900">{formatDate(delivery.delivered_at)}</span>
                ) : (
                  <input
                    type="date"
                    value={manualDod}
                    onChange={(e) => setManualDod(e.target.value)}
                    className="input-base !py-1 !w-auto text-xs inline-block"
                  />
                )}
              </div>
            </div>
            <Textarea
              label="Brief History of Present Illness / OB History"
              value={visit.ob_history}
              onChange={updateVisit('ob_history')}
              placeholder="e.g. NSD, no complications; G2P1"
            />
          </div>

          {/* Previous postnatal visits */}
          {previousVisits.length > 0 && (
            <div className="rounded-lg border border-ink-200 overflow-hidden">
              <p className="px-3 py-2 bg-ink-50 text-xs font-bold text-ink-600 uppercase tracking-wider">Previous postnatal visits</p>
              <div className="overflow-x-auto">
              <table className="w-full text-xs min-w-[560px]">
                <thead>
                  <tr className="text-left text-ink-500">
                    <th className="px-3 py-1.5">#</th>
                    <th className="px-3 py-1.5">Date</th>
                    <th className="px-3 py-1.5">BP</th>
                    <th className="px-3 py-1.5">Temp</th>
                    <th className="px-3 py-1.5">Weight</th>
                    <th className="px-3 py-1.5">Services</th>
                    <th className="px-3 py-1.5">Referred</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {previousVisits.map((c, i) => {
                    const d = c.postnatal_data || {};
                    return (
                      <tr key={c.id} className="text-ink-700">
                        <td className="px-3 py-1.5 font-semibold">{d.visit_no || previousVisits.length - i}</td>
                        <td className="px-3 py-1.5">{formatDate(d.visit_date || c.visit_date)}</td>
                        <td className="px-3 py-1.5">{d.bp || '—'}</td>
                        <td className="px-3 py-1.5">{d.temperature || '—'}</td>
                        <td className="px-3 py-1.5">{d.weight_kg || '—'}</td>
                        <td className="px-3 py-1.5 max-w-[220px] truncate">{servicesSummary(d)}</td>
                        <td className="px-3 py-1.5">{d.referred ? `Yes${d.referral_reason ? ` — ${d.referral_reason}` : ''}` : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          )}

          {/* Today's visit — same section-card pattern as the other consult forms */}
          <div className="rounded-lg border border-ink-200 p-4 space-y-4">
            <p className="text-xs font-bold text-ink-700 uppercase tracking-wider">
              Visit details — Postnatal Care No. {visitNo}
            </p>

            {lastVisit && (
              <p className="text-xs text-ink-500 rounded-md bg-ink-50 border border-ink-100 px-3 py-2">
                <span className="font-semibold text-ink-700">
                  Last visit{lastVisit.date ? ` ${formatDate(lastVisit.date)}` : ''}:
                </span>{' '}
                {[
                  lastVisit.data.bp && `BP ${lastVisit.data.bp}`,
                  lastVisit.data.temperature && `Temp ${lastVisit.data.temperature}°C`,
                  lastVisit.data.weight_kg && `Wt ${lastVisit.data.weight_kg}kg`
                ].filter(Boolean).join(' · ') || 'No vitals recorded'}
                {' '}— record this visit's readings below.
              </p>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Input type="date" label="Date of Visit" value={visit.visit_date} onChange={updateVisit('visit_date')} />
              <Input label="Blood Pressure" value={visit.bp} onChange={updateVisit('bp')} placeholder="e.g. 110/70" />
              <Input type="number" label="Temperature (°C)" value={visit.temperature} onChange={updateVisit('temperature')} step="0.1" min="30" max="45" />
              <Input type="number" label="Weight (kg)" value={visit.weight_kg} onChange={updateVisit('weight_kg')} min="0" step="0.1" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input
                type="time" label="Consultation start" value={times.consult_start}
                onChange={(e) => setTimes((t) => ({ ...t, consult_start: e.target.value }))}
              />
              <Input
                type="time" label="Consultation end" value={times.consult_end}
                onChange={(e) => setTimes((t) => ({ ...t, consult_end: e.target.value }))}
              />
            </div>
            {vitalAlerts({ bp: visit.bp, temperature: visit.temperature }).length > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <span className="font-semibold">Abnormal reading:</span> {vitalAlerts({ bp: visit.bp, temperature: visit.temperature }).join(' · ')} — consider referral.
              </div>
            )}
          </div>

          <div className="rounded-lg border border-ink-200 p-4 space-y-4">
            <p className="text-xs font-bold text-ink-700 uppercase tracking-wider">Findings</p>
            <Textarea
              label="General Survey / Pertinent Findings"
              value={visit.general_survey}
              onChange={updateVisit('general_survey')}
              placeholder="Physical examination findings per system"
            />
          </div>

          {screeningBabies.length > 0 && (
            <div className="rounded-lg border border-ink-200 p-4 space-y-3">
              <p className="text-xs font-bold text-ink-700 uppercase tracking-wider">Newborn screening</p>
              <p className="text-xs text-ink-500">
                Heel-prick screening is done after 24 hours from birth. Tick it here if it wasn't recorded before discharge.
              </p>
              <div className="space-y-2">
                {screeningBabies.map((baby) => {
                  const born = baby.born_at || delivery.delivered_at;
                  const bornMs = born ? new Date(born).getTime() : null;
                  const ready = !bornMs || Date.now() >= bornMs + 24 * 3600 * 1000;
                  const done = careOf(baby).includes('newborn_screening');
                  const label = baby.name || `Baby${screeningBabies.length > 1 ? ` ${baby.id}` : ''}`;
                  return (
                    <label
                      key={baby.id}
                      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm ${
                        !ready && !done ? 'border-ink-200 bg-ink-50 text-ink-400 cursor-not-allowed' : 'cursor-pointer ' + (done ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-ink-200 bg-white text-ink-700')
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 rounded border-ink-300 text-primary-600"
                        checked={done}
                        disabled={!ready || savingScreening === baby.id}
                        onChange={() => toggleScreening(baby)}
                      />
                      <span>
                        {label} — newborn screening done
                        {!ready && !done && bornMs && (
                          <span className="block text-xs text-ink-400">
                            Available {new Date(bornMs + 24 * 3600 * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="rounded-lg border border-ink-200 p-4 space-y-4">
            <p className="text-xs font-bold text-ink-700 uppercase tracking-wider">Services provided</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {SUPPLEMENT_SERVICES.map(({ key, label }) => (
                  <div key={key} className="flex items-center gap-2">
                    <label className="flex items-center gap-2 text-sm text-ink-700 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={!!visit.services[key]?.given}
                        onChange={() => toggleSupplement(key)}
                        className="w-4 h-4 accent-primary-600"
                      />
                      {label}
                    </label>
                    {visit.services[key]?.given && (
                      <input
                        type="text"
                        value={visit.services[key].qty}
                        onChange={updateQty(key)}
                        placeholder="Qty"
                        className="input-base !py-1 !w-20 text-xs"
                      />
                    )}
                  </div>
                ))}
                {PLAIN_SERVICES.map(({ key, label }) => (
                  <label key={key} className="flex items-center gap-2 text-sm text-ink-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!visit.services[key]}
                      onChange={() => togglePlainService(key)}
                      className="w-4 h-4 accent-primary-600"
                    />
                    {label}
                  </label>
                ))}
              </div>
          </div>

          <ConsultItemsPicker type="postnatal" value={rxItems} onChange={setRxItems} />

          <div className="rounded-lg border border-ink-200 p-4 space-y-4">
            <p className="text-xs font-bold text-ink-700 uppercase tracking-wider">Referral &amp; provider</p>
            <div className="flex items-start gap-3">
              <label className="flex items-center gap-2 text-sm text-ink-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={visit.referred}
                  onChange={(e) => setVisit((v) => ({ ...v, referred: e.target.checked }))}
                  className="w-4 h-4 accent-primary-600"
                />
                Referred
              </label>
              {visit.referred && (
                <input
                  type="text"
                  value={visit.referral_reason}
                  onChange={updateVisit('referral_reason')}
                  placeholder="Reason"
                  className="input-base !py-1 text-sm flex-1"
                />
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Name of Health Service Provider"
                value={visit.provider_name}
                onChange={updateVisit('provider_name')}
              />
              <NextVisitField
                type="postnatal"
                value={visit.next_visit}
                onChange={updateVisit('next_visit')}
                visitDate={visit.visit_date}
                visitNo={visitNo}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-ink-100">
            {onCancel && (
              <Button type="button" variant="secondary" onClick={onCancel}>
                Cancel
              </Button>
            )}
            <Button type="submit" loading={submitting}>
              Save postnatal consultation
            </Button>
          </div>
        </>
      )}
    </form>
  );
}
