import { useEffect, useMemo, useState } from 'react';
import { useDraftState } from '../hooks/useFormDraft';
import { Input, Select, Textarea } from './UI/Input';
import { LiquidCheck } from './UI/LiquidCheck';
import { Button } from './UI/Button';
import { useToast } from './UI/Toast';
import { useAuth } from '../contexts/AuthContext';
import { pregnancyService } from '../services/pregnancyService';
import { consultationService } from '../services/consultationService';
import { vitalAlerts, parseIntakeVitals, intakeToVisitFields } from '../lib/vitals';
import { ConsultItemsPicker } from './ConsultItemsPicker';
import { IntakeVitalsNote } from './IntakeVitalsNote';
import { NextVisitField } from './NextVisitField';

const BLOOD_TYPES = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'];
const FETAL_POSITIONS = [
  { value: 'C', label: 'Cephalic (C)' },
  { value: 'B', label: 'Breech (B)' },
  { value: 'O', label: 'Oblique (O)' },
  { value: 'T', label: 'Transverse (T)' }
];
const COUNSELING_ITEMS = [
  'Pag-iwas sa alcohol, tobacco, at illegal na droga',
  'Tamang nutrisyon at pag-inom ng mga prenatal vitamins',
  'Danger Signs in Early Pregnancy',
  'Danger Signs in Late Pregnancy and Labor',
  'Kahalagahan ng panganganak sa pasilidad (facility delivery)',
  'Birth spacing at family planning',
  'Paghahanda para sa breastfeeding',
  'Iron at folic acid supplementation',
  'Physical activity at rest sa pagbubuntis',
  'Oral health at dental care',
  'Psychosocial support at mental health',
  'Kailangang dalhin sa panganganak (go-bag / birth plan)'
];

function addDays(iso, days) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function weeksBetween(fromIso, toIso) {
  if (!fromIso || !toIso) return '';
  const diff = new Date(toIso) - new Date(fromIso);
  if (diff < 0) return '';
  return `${Math.floor(diff / (7 * 24 * 60 * 60 * 1000))} weeks`;
}

const blankBaseline = {
  lmp: '',
  edd: '',
  height_cm: '',
  ob_index: '',
  blood_type: '',
  pregnancy_number: ''
};

const blankHistoryRow = {
  delivery_date: '',
  delivery_type: '',
  birth_outcome: '',
  term_status: '',
  children_count: '',
  pregnancy_hypertension: '',
  preeclampsia: '',
  bleeding: ''
};

const HISTORY_FIELDS = [
  { key: 'delivery_date', label: 'Date of delivery', type: 'date' },
  { key: 'delivery_type', label: 'Type of Delivery', options: [['N', 'Normal (N)'], ['CS', 'Caesarean (CS)']] },
  { key: 'birth_outcome', label: 'Birth Outcome', options: [['A', 'Alive (A)'], ['M', 'Miscarriage (M)'], ['S', 'Stillbirth (S)']] },
  { key: 'term_status', label: 'Gestation', options: [['T', 'Term ≥37wk (T)'], ['P', 'Preterm <37wk (P)']] },
  { key: 'children_count', label: 'No. of children delivered', options: [['S', 'Single (S)'], ['T', 'Twins (T)'], ['M', 'Multiple']] },
  { key: 'pregnancy_hypertension', label: 'Pregnancy Induced Hypertension', options: [['Y', 'Y'], ['N', 'N']] },
  { key: 'preeclampsia', label: 'Preeclampsia / Eclampsia', options: [['PE', 'PE'], ['E', 'E'], ['N', 'N']] },
  { key: 'bleeding', label: 'Bleeding during/after pregnancy', options: [['Y', 'Y'], ['N', 'N']] }
];

const blankVisit = {
  visit_date: new Date().toISOString().slice(0, 10),
  trimester: '',
  aog_lmp: '',
  aog_utz: '',
  bp: '',
  temperature: '',
  pulse_rate: '',
  spo2: '',
  weight_kg: '',
  fundic_height_cm: '',
  fetal_heart_tone: '',
  fetal_position: '',
  lab_hemoglobin: '',
  lab_urinalysis: '',
  lab_stis: '',
  swelling_face_hands: '',
  vaginal_bleeding: '',
  vaginal_infection: '',
  counseling: [],
  rx_supplements: '',
  remarks: '',
  next_visit: '',
  delivery_location: '',
  provider_name: '',
  // Internal examination (bimanual/speculum findings at this visit)
  ie_done: '',
  ie_dilation: '',
  ie_effacement: '',
  ie_station: '',
  ie_presentation: '',
  ie_membranes: '',
  ie_bleeding: '',
  ie_remarks: ''
};

export function PrenatalConsultationForm({ patientId, initial, submitting, onCancel, onSubmit, pregnancyContext, trimester: queueTrimester, intakeVitals, intakeFlagged, intakeAt }) {
  const toast = useToast();
  const { user } = useAuth();
  const providerName = user?.name || '';

  const draftBase = initial?.id ? `consult:prenatal:edit:${initial.id}` : `consult:prenatal:${patientId || 'new'}`;
  const [pregnancy, setPregnancy] = useState(null);
  const [lastVisit, setLastVisit] = useState(null);
  const [loadingPreg, setLoadingPreg] = useState(true);
  const [baseline, setBaseline, baselineDraft] = useDraftState(draftBase && `${draftBase}:baseline`, blankBaseline);
  const [historyRows, setHistoryRows, historyDraft] = useDraftState(draftBase && `${draftBase}:history`, []);
  // When editing, the saved visit's prenatal_data seeds the initial value —
  // a stored draft still wins over it inside useDraftState.
  const [visit, setVisit, visitDraft] = useDraftState(
    draftBase && `${draftBase}:visit`,
    (() => {
      const base = { ...blankVisit, provider_name: providerName };
      const data = initial?.prenatal_data;
      if (!data) return base;
      return { ...base, ...Object.fromEntries(Object.keys(blankVisit).map((k) => [k, data[k] ?? base[k]])) };
    })()
  );
  const [rxItems, setRxItems, rxItemsDraft] = useDraftState(draftBase && `${draftBase}:rxItems`, []);
  const [phMeta, setPhMeta] = useState({ package: null, pin: null });

  const ongoing = useMemo(() => {
    if (!pregnancy) return null;
    return ['delivered', 'discharged', 'completed'].includes((pregnancy.status || '').toLowerCase()) ? null : pregnancy;
  }, [pregnancy]);
  const showBaseline = !loadingPreg && !ongoing && !initial?.id;

  // Trimester: what the queue said, else suggested from weeks at the visit date.
  const suggestedTrimester = useMemo(() => {
    if (queueTrimester) return queueTrimester;
    const lmp = ongoing?.lmp || baseline.lmp;
    let weeks = ongoing?.weeks != null && ongoing.weeks !== '' ? Number(ongoing.weeks) : null;
    if (weeks == null && lmp && visit.visit_date) {
      weeks = Math.max(0, Math.floor((new Date(visit.visit_date) - new Date(lmp)) / (7 * 86400000)));
    }
    if (weeks == null || Number.isNaN(weeks)) return null;
    return weeks < 14 ? '1' : weeks < 28 ? '2' : '3';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueTrimester, ongoing?.id, ongoing?.weeks, ongoing?.lmp, baseline.lmp, visit.visit_date]);

  useEffect(() => {
    if (suggestedTrimester && !visit.trimester) {
      setVisit((v) => ({ ...v, trimester: suggestedTrimester }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestedTrimester]);

  // Where this visit will land on the Pregnancy Tracking Form — same column
  // math the backend uses (weeks → month of pregnancy → column group).
  const trackingTarget = useMemo(() => {
    const when = new Date(visit.visit_date);
    if (Number.isNaN(when.getTime())) return null;
    const lmp = ongoing?.lmp || baseline.lmp;
    let weeks = ongoing?.weeks != null && ongoing.weeks !== '' ? Number(ongoing.weeks) : null;
    if ((weeks == null || Number.isNaN(weeks)) && lmp) {
      weeks = Math.max(0, Math.floor((when - new Date(lmp)) / (7 * 86400000)));
    }
    const month = Number.isFinite(weeks)
      ? Math.min(10, Math.max(1, Math.ceil(weeks / 4.345)))
      : ({ '1': 2, '2': 5, '3': 9 }[String(visit.trimester)] || 9);
    return {
      monthYear: when.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      label: month <= 9 ? `Month ${month}` : 'Postpartum (+)'
    };
  }, [ongoing, baseline.lmp, visit.visit_date, visit.trimester]);

  useEffect(() => {
    setVisit((v) => (v.provider_name ? v : { ...v, provider_name: providerName }));
  }, [providerName]);

  // Visit fields are seeded from initial.prenatal_data via the draft's initial
  // value above — no effect needed (and none wanted: it would clobber drafts).

  useEffect(() => {
    let cancelled = false;
    if (!patientId) {
      setLoadingPreg(false);
      return;
    }
    Promise.all([
      pregnancyService.listForPatient(patientId).catch(() => []),
      consultationService.listForPatient(patientId).catch(() => [])
    ]).then(([pregnancies, consultations]) => {
      if (cancelled) return;
      setPregnancy(pregnancies?.[0] || null);
      // Carry forward pregnancy history recorded on earlier completed
      // pregnancies — a returning mother's past pregnancies show up
      // automatically instead of being re-typed.
      const pastHistory = [...(pregnancies || [])].reverse()
        .filter((p) => ['delivered', 'discharged', 'completed'].includes(String(p.status || '').toLowerCase()))
        .flatMap((p) => {
          let h = p.pregnancy_history;
          if (typeof h === 'string') { try { h = JSON.parse(h); } catch { h = []; } }
          return Array.isArray(h) ? h : [];
        });
      if (pastHistory.length) {
        setHistoryRows((rows) => (rows.length ? rows : pastHistory.slice(0, 6).map((r) => ({ ...blankHistoryRow, ...r }))));
      }
      // Latest earlier prenatal visit — its readings prefill this visit's vitals
      // (standard prenatal-chart carryforward) and show as a reference strip.
      const prior = (consultations || [])
        .filter((c) => c.consultation_type === 'prenatal' && c.id !== initial?.id && c.prenatal_data)
        .sort((a, b) => new Date(b.visit_date) - new Date(a.visit_date))[0];
      if (prior?.prenatal_data) {
        const d = prior.prenatal_data;
        setLastVisit({ date: prior.visit_date || d.visit_date, data: d });
        // Only on a fresh form (not when editing a saved consult): carry the
        // routine vitals forward, leave labs/danger signs/remarks blank —
        // those are assessed fresh each visit.
        if (!initial?.id) {
          const carry = ['bp', 'temperature', 'pulse_rate', 'spo2', 'weight_kg', 'fundic_height_cm', 'fetal_heart_tone', 'fetal_position'];
          setVisit((v) => {
            const next = { ...v };
            for (const k of carry) {
              if ((next[k] === undefined || next[k] === null || next[k] === '') && d[k] !== undefined && d[k] !== null && d[k] !== '') next[k] = d[k];
            }
            return next;
          });
        }
      }
    }).finally(() => {
      if (!cancelled) setLoadingPreg(false);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  // Desk intake vitals (taken at queue time) are today's readings — they take
  // precedence over last-visit carry-forward, so this runs on mount before the
  // async prior-visit fetch resolves. Only fills empty fields; drafts and
  // editing are untouched.
  useEffect(() => {
    if (initial?.id) return;
    const vitals = parseIntakeVitals(intakeVitals);
    if (!vitals) return;
    const fields = intakeToVisitFields(vitals);
    if (Object.keys(fields).length) {
      setVisit((v) => {
        const next = { ...v };
        for (const [k, val] of Object.entries(fields)) {
          if (next[k] === undefined || next[k] === null || next[k] === '') next[k] = val;
        }
        return next;
      });
    }
    if (vitals.height_cm) {
      setBaseline((b) => (b.height_cm ? b : { ...b, height_cm: vitals.height_cm }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  // Auto-compute EDD from baseline LMP.
  useEffect(() => {
    setBaseline((b) => ({ ...b, edd: addDays(b.lmp, 280) }));
  }, [baseline.lmp]);

  // GTPAL computed live from the pregnancy-history rows plus this pregnancy's
  // number — the clinic's OB-index notation (G gravidity, T term, P preterm,
  // A abortions, L living children).
  const gtpal = useMemo(() => {
    const g = Number(baseline.pregnancy_number) || historyRows.length + 1;
    let t = 0, p = 0, a = 0, l = 0;
    for (const r of historyRows) {
      if (r.birth_outcome === 'M') { a += 1; continue; }
      if (r.term_status === 'T') t += 1;
      else if (r.term_status === 'P') p += 1;
      if (r.birth_outcome === 'A') {
        l += r.children_count === 'T' ? 2 : r.children_count === 'M' ? 3 : r.children_count ? 1 : 0;
      }
    }
    return { g, t, p, a, l, para: t + p };
  }, [historyRows, baseline.pregnancy_number]);

  // AOG by LMP for the visit = ongoing pregnancy LMP or the baseline being filled in.
  useEffect(() => {
    const lmp = ongoing?.lmp || baseline.lmp;
    setVisit((v) => ({ ...v, aog_lmp: weeksBetween(lmp, v.visit_date) }));
  }, [ongoing?.lmp, baseline.lmp, visit.visit_date]);

  const updateBaseline = (field) => (e) => setBaseline((b) => ({ ...b, [field]: e.target.value }));

  function updateHistoryRow(index, key, value) {
    setHistoryRows((rows) => rows.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  }

  function addHistoryRow() {
    setHistoryRows((rows) => (rows.length >= 6 ? rows : [...rows, { ...blankHistoryRow }]));
  }

  function removeHistoryRow(index) {
    setHistoryRows((rows) => rows.filter((_, i) => i !== index));
  }
  const updateVisit = (field) => (e) => setVisit((v) => ({ ...v, [field]: e.target.value }));

  function toggleCounseling(item) {
    setVisit((v) => ({
      ...v,
      counseling: v.counseling.includes(item)
        ? v.counseling.filter((c) => c !== item)
        : [...v.counseling, item]
    }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!patientId && !initial?.id) {
      toast.error('Missing patient');
      return;
    }
    try {
      let baselineCreated = false;
      if (showBaseline) {
        if (baseline.lmp) {
          const created = await pregnancyService.create(patientId, {
            lmp: baseline.lmp || null,
            edd: baseline.edd || null,
            aog: visit.aog_lmp || null,
            ob_index: baseline.ob_index || `G${gtpal.g}T${gtpal.t}P${gtpal.p}A${gtpal.a}L${gtpal.l}`,
            gp: `G${gtpal.g}P${gtpal.para}`,
            weeks: (() => {
              const lmpD = baseline.lmp ? new Date(baseline.lmp) : null;
              const vd = visit.visit_date ? new Date(visit.visit_date) : new Date();
              return lmpD && !Number.isNaN(lmpD) && !Number.isNaN(vd)
                ? Math.max(0, Math.floor((vd - lmpD) / (7 * 86400000)))
                : null;
            })(),
            trimester: visit.trimester || null,
            blood_type: baseline.blood_type || null,
            baseline_weight_kg: visit.weight_kg || null,
            baseline_height_cm: baseline.height_cm || null,
            pregnancy_number: baseline.pregnancy_number || null,
            first_visit_date: visit.visit_date || null,
            pregnancy_history: historyRows.filter((r) => Object.values(r).some((v) => v !== '')),
            status: 'Ongoing'
          });
          // Mark the pregnancy as active locally so a second submit in this
          // same session updates it instead of creating a duplicate baseline.
          setPregnancy({ id: created?.id, status: 'Ongoing', lmp: baseline.lmp, edd: baseline.edd, ob_index: baseline.ob_index, pregnancy_number: baseline.pregnancy_number });
          baselineCreated = true;
        }
      }
      const rxText = rxItems.length
        ? rxItems.map((v) => `${v.label}${v.hint ? ` — ${v.hint}` : ''}`).join('\n')
        : null;
      const payload = {
        patient_id: patientId,
        consultation_type: 'prenatal',
        visit_date: visit.visit_date || null,
        chief_complaint: 'Prenatal check-up',
        subjective: visit.remarks || null,
        prescription: rxText || visit.rx_supplements || null,
        delivery_location: visit.delivery_location || null,
        rx_items: rxItems.length ? rxItems : null,
        philhealth_package: phMeta.package || null,
        philhealth_pin: phMeta.pin || null,
        prenatal_data: {
          ...visit,
          rx_supplements: rxText || visit.rx_supplements || '',
          baseline_created: baselineCreated
        },
        ai_summary_used: false
      };
      try {
        await onSubmit(payload);
        baselineDraft.clear();
        historyDraft.clear();
        visitDraft.clear();
        rxItemsDraft.clear();
      } catch {
        // Parent already surfaced the error; keep the draft for retry.
      }
    } catch (err) {
      toast.error('Could not save pregnancy record — check the form and try again.');
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Existing pregnancy context */}
      {ongoing && (
        <div className="rounded-lg bg-primary-50 border border-primary-200 px-4 py-3">
          <p className="text-[11px] font-bold text-primary-500 uppercase tracking-wider mb-0.5">Current Pregnancy</p>
          <p className="text-sm font-semibold text-primary-800">
            {[
              ongoing.lmp && `LMP: ${ongoing.lmp}`,
              ongoing.edd && `EDD: ${ongoing.edd}`,
              ongoing.ob_index && `OB: ${ongoing.ob_index}`,
              ongoing.pregnancy_number && `Pregnancy #${ongoing.pregnancy_number}`
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      )}

      {/* First prenatal visit — baseline data (only when no ongoing pregnancy) */}
      {showBaseline && (
        <div className="rounded-lg border border-primary-200 bg-primary-50/40 p-4 space-y-4">
          <div>
            <p className="text-xs font-bold text-primary-700 uppercase tracking-wider">First Prenatal Visit — Baseline Data</p>
            <p className="text-xs text-primary-600 mt-0.5">Fill this in once for this pregnancy. It creates the pregnancy record.</p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Input type="date" label="Last Menstrual Period (1st day)" value={baseline.lmp} onChange={updateBaseline('lmp')} />
            <Input type="date" label="Estimated Delivery Date" value={baseline.edd} onChange={updateBaseline('edd')} />
            <Input type="number" label="Height (cm)" value={baseline.height_cm} onChange={updateBaseline('height_cm')} min="0" step="0.1" />
            <Input label="OB Index" value={baseline.ob_index} onChange={updateBaseline('ob_index')} placeholder="e.g. G2P1" />
            <Select label="Blood Type" value={baseline.blood_type} onChange={updateBaseline('blood_type')}>
              <option value="">Not specified</option>
              {BLOOD_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </Select>
            <Input
              type="number"
              label="This is my ___ pregnancy"
              value={baseline.pregnancy_number}
              onChange={updateBaseline('pregnancy_number')}
              min="1"
              placeholder="Pregnancy #"
            />
          </div>

          {/* Pregnancy History — one row per past pregnancy (max 6) */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm font-semibold text-primary-800">Pregnancy History</p>
              {historyRows.length < 6 && (
                <button
                  type="button"
                  onClick={addHistoryRow}
                  className="text-xs font-medium text-primary-600 hover:text-primary-800"
                >
                  + Add past pregnancy
                </button>
              )}
            </div>
            {historyRows.length === 0 ? (
              <p className="text-xs text-primary-600/80">Skip if this is the first pregnancy.</p>
            ) : (
              <div className="space-y-3">
                {historyRows.map((row, i) => (
                  <div key={i} className="rounded-lg border border-primary-200 bg-white/70 p-3 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold text-primary-700 uppercase tracking-wider">
                        Pregnancy #{i + 1}
                      </p>
                      <button
                        type="button"
                        onClick={() => removeHistoryRow(i)}
                        className="text-xs text-red-500 hover:text-red-700"
                      >
                        Remove
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {HISTORY_FIELDS.map((f) =>
                        f.type === 'date' ? (
                          <Input
                            key={f.key}
                            type="date"
                            label={f.label}
                            value={row[f.key]}
                            onChange={(e) => updateHistoryRow(i, f.key, e.target.value)}
                          />
                        ) : (
                          <Select
                            key={f.key}
                            label={f.label}
                            value={row[f.key]}
                            onChange={(e) => updateHistoryRow(i, f.key, e.target.value)}
                          >
                            <option value="">—</option>
                            {f.options.map(([val, label]) => (
                              <option key={val} value={val}>{label}</option>
                            ))}
                          </Select>
                        )
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {historyRows.length > 0 && (
              <p className="text-xs text-primary-700 bg-primary-50 border border-primary-200 rounded-lg px-3 py-2 mt-3">
                <span className="font-semibold">OB index (computed):</span>{' '}
                G{gtpal.g}T{gtpal.t}P{gtpal.p}A{gtpal.a}L{gtpal.l}
                {' '}<span className="text-primary-500">
                  — G{gtpal.g} gravidity · T{gtpal.t} term · P{gtpal.p} preterm · A{gtpal.a} abortions · L{gtpal.l} living
                </span>
              </p>
            )}
          </div>
        </div>
      )}

      {/* Visit details */}
      <div className="rounded-lg border border-ink-200 p-4 space-y-4">
        <p className="text-xs font-bold text-ink-700 uppercase tracking-wider">Visit details</p>

        {lastVisit && (
          <div className="rounded-lg bg-ink-50 border border-ink-200 px-3 py-2 text-xs text-ink-600">
            <span className="font-semibold text-ink-700">Last visit {lastVisit.date ? `(${new Date(lastVisit.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })})` : ''}:</span>{' '}
            {[
              lastVisit.data.bp && `BP ${lastVisit.data.bp}`,
              lastVisit.data.weight_kg && `Wt ${lastVisit.data.weight_kg}kg`,
              lastVisit.data.fundic_height_cm && `FH ${lastVisit.data.fundic_height_cm}cm`,
              lastVisit.data.fetal_heart_tone && `FHT ${lastVisit.data.fetal_heart_tone}`,
              lastVisit.data.next_visit && `next was ${lastVisit.data.next_visit}`
            ].filter(Boolean).join(' · ') || 'no readings recorded'}
            {!initial?.id && ' — vitals below were carried forward; update anything that changed.'}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Input type="date" label="Date of Visit" value={visit.visit_date} onChange={updateVisit('visit_date')} />
          <Input label="AOG by LMP" value={visit.aog_lmp} onChange={updateVisit('aog_lmp')} placeholder="auto" />
          <Select label="Trimester" value={visit.trimester} onChange={updateVisit('trimester')}>
            <option value="">Auto / not sure</option>
            <option value="1">1st Trimester</option>
            <option value="2">2nd Trimester</option>
            <option value="3">3rd Trimester</option>
          </Select>
          <Input label="AOG by UTZ" value={visit.aog_utz} onChange={updateVisit('aog_utz')} placeholder="e.g. 20 weeks" />
        </div>
        {trackingTarget && (
          <p className="text-xs text-ink-500">
            → This visit goes to the <strong>{trackingTarget.monthYear}</strong> tracking form · <strong>{trackingTarget.label}</strong> column
          </p>
        )}
      </div>

      {/* Vitals & exam */}
      <div className="rounded-lg border border-ink-200 p-4 space-y-4">
        <p className="text-xs font-bold text-ink-700 uppercase tracking-wider">Vitals &amp; exam</p>
        <IntakeVitalsNote raw={intakeVitals} flagged={intakeFlagged} at={intakeAt} />
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <Input label="Blood Pressure" value={visit.bp} onChange={updateVisit('bp')} placeholder="e.g. 110/70" />
          <Input type="number" label="Temperature (°C)" value={visit.temperature} onChange={updateVisit('temperature')} step="0.1" min="30" max="45" />
          <Input type="number" label="Pulse Rate (bpm)" value={visit.pulse_rate} onChange={updateVisit('pulse_rate')} min="0" />
          <Input type="number" label="SpO2 (%)" value={visit.spo2} onChange={updateVisit('spo2')} min="50" max="100" />
          <Input type="number" label="Weight (kg)" value={visit.weight_kg} onChange={updateVisit('weight_kg')} min="0" step="0.1" />
          <Input type="number" label="Fundic Height (cm)" value={visit.fundic_height_cm} onChange={updateVisit('fundic_height_cm')} min="0" step="0.1" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input type="number" label="Fetal Heart Tone (bpm)" value={visit.fetal_heart_tone} onChange={updateVisit('fetal_heart_tone')} min="0" />
          <Select label="Fetal Position (C,B,O,T)" value={visit.fetal_position} onChange={updateVisit('fetal_position')}>
            <option value="">Not specified</option>
            {FETAL_POSITIONS.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </Select>
        </div>
        {vitalAlerts({ bp: visit.bp, temperature: visit.temperature, pulse_rate: visit.pulse_rate, spo2: visit.spo2 }).length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <span className="font-semibold">Abnormal reading:</span> {vitalAlerts({ bp: visit.bp, temperature: visit.temperature, pulse_rate: visit.pulse_rate, spo2: visit.spo2 }).join(' · ')} — consider referral.
          </div>
        )}
      </div>

      {/* Internal examination */}
      <div className="rounded-lg border border-ink-200 p-4 space-y-4">
        <p className="text-xs font-bold text-ink-700 uppercase tracking-wider">Internal examination</p>
        <Select label="Exam done this visit" value={visit.ie_done} onChange={updateVisit('ie_done')}>
          <option value="">Not assessed</option>
          <option value="Y">Yes</option>
          <option value="N">No</option>
        </Select>
        {visit.ie_done === 'Y' && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Input type="number" label="Cervical dilation (cm)" value={visit.ie_dilation} onChange={updateVisit('ie_dilation')} min="0" max="10" step="0.5" />
              <Input type="number" label="Effacement (%)" value={visit.ie_effacement} onChange={updateVisit('ie_effacement')} min="0" max="100" />
              <Select label="Station" value={visit.ie_station} onChange={updateVisit('ie_station')}>
                <option value="">—</option>
                <option value="-3">−3 (floating)</option>
                <option value="-2">−2</option>
                <option value="-1">−1</option>
                <option value="0">0 (at spines)</option>
                <option value="+1">+1</option>
                <option value="+2">+2</option>
                <option value="+3">+3 (crowning)</option>
              </Select>
              <Select label="Presentation" value={visit.ie_presentation} onChange={updateVisit('ie_presentation')}>
                <option value="">—</option>
                <option value="cephalic">Cephalic (head down)</option>
                <option value="breech">Breech</option>
                <option value="transverse">Transverse</option>
                <option value="other">Other / not engaged</option>
              </Select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Select label="Membranes" value={visit.ie_membranes} onChange={updateVisit('ie_membranes')}>
                <option value="">—</option>
                <option value="intact">Intact</option>
                <option value="ruptured">Ruptured</option>
              </Select>
              <Select label="Vaginal bleeding" value={visit.ie_bleeding} onChange={updateVisit('ie_bleeding')}>
                <option value="">—</option>
                <option value="none">None</option>
                <option value="light">Light</option>
                <option value="moderate">Moderate</option>
                <option value="heavy">Heavy</option>
              </Select>
              <Input label="Other findings" value={visit.ie_remarks} onChange={updateVisit('ie_remarks')} placeholder="e.g. speculum: clear discharge, no lesions" />
            </div>
          </>
        )}
      </div>

      {/* Danger signs — only when internal examination was done */}
      {visit.ie_done === 'Y' && (
        <div className="rounded-lg border border-ink-200 p-4 space-y-4">
          <p className="text-xs font-bold text-ink-700 uppercase tracking-wider">Danger signs</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select label="Swelling of face and hands" value={visit.swelling_face_hands} onChange={updateVisit('swelling_face_hands')}>
              <option value="">Not assessed</option>
              <option value="Y">Yes</option>
              <option value="N">No</option>
            </Select>
            <Select label="Vaginal Bleeding" value={visit.vaginal_bleeding} onChange={updateVisit('vaginal_bleeding')}>
              <option value="">Not assessed</option>
              <option value="Y">Yes</option>
              <option value="N">No</option>
            </Select>
            <Select label="Vaginal Infection" value={visit.vaginal_infection} onChange={updateVisit('vaginal_infection')}>
              <option value="">Not assessed</option>
              <option value="Y">Yes</option>
              <option value="N">No</option>
            </Select>
          </div>
        </div>
      )}

      {/* Counseling & plan */}
      <div className="rounded-lg border border-ink-200 p-4 space-y-4">
        <p className="text-xs font-bold text-ink-700 uppercase tracking-wider">Counseling &amp; plan</p>
        <div>
          <p className="text-xs font-bold text-ink-700 uppercase tracking-wider mb-2">Pinag-usapan / Serbisyong Ibinigay</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
            {COUNSELING_ITEMS.map((item) => (
              <label key={item} className="flex items-start gap-2 text-sm text-ink-700 cursor-pointer">
                <LiquidCheck
                  className="mt-0.5"
                  checked={visit.counseling.includes(item)}
                  onChange={() => toggleCounseling(item)}
                />
                {item}
              </label>
            ))}
          </div>
        </div>

        <ConsultItemsPicker
          type="prenatal"
          value={rxItems}
          onChange={setRxItems}
          philhealth={{ consultationType: 'prenatal', trimester: visit.trimester, patientId }}
          initialPackage={initial?.philhealth_package}
          onMeta={setPhMeta}
        />

        <Textarea
          label="Remarks / Notes"
          value={visit.remarks}
          onChange={updateVisit('remarks')}
          placeholder="Other observations, complaints, or instructions"
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <NextVisitField
            type="prenatal"
            value={visit.next_visit}
            onChange={updateVisit('next_visit')}
            visitDate={visit.visit_date}
            trimester={visit.trimester}
          />
          <Input label="Name of Health Service Provider" value={visit.provider_name} onChange={updateVisit('provider_name')} />
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-2 border-t border-ink-100">
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" loading={submitting}>
          Save prenatal consultation
        </Button>
      </div>
    </form>
  );
}
