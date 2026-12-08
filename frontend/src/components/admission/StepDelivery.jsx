import { Card } from '../UI/Card';
import { Button } from '../UI/Button';
import { Input, Textarea, Select } from '../UI/Input';
import { useEffect, useState } from 'react';
import { Icon } from '../Icon';
import { admissionService } from '../../services/admissionService';
import { formatDateTime, fromLocalInput, toLocalInput } from '../../lib/admission';
import { classifyNewborn, TERM_MEASUREMENT_HINTS } from '../../constants/newbornStandards';

const PROBLEMS = [
  { code: 'prolonged_labor', label: 'Prolonged labor' },
  { code: 'fetal_distress', label: 'Fetal distress' },
  { code: 'shoulder_dystocia', label: 'Shoulder dystocia' },
  { code: 'cord_around_neck', label: 'Cord around the neck' },
  { code: 'heavy_bleeding', label: 'Heavy bleeding (PPH)' },
  { code: 'retained_placenta', label: 'Retained placenta' },
  { code: 'severe_tear', label: 'Severe perineal tear' }
];

const blankBaby = () => ({
  birth_status: 'live', born_at: '', death_at: '', death_cause: '', name: '', sex: '', weight_kg: '', length_cm: '', head_circumference_cm: '', chest_circumference_cm: '',
  abdominal_circumference_cm: '', apgar_1: '', apgar_5: '', essential_care: [], notes: ''
});

// ICD-PM perinatal categories: a neonatal death is a live birth that died —
// early = day 0–6, late = day 7–27. Stillbirth never breathed.
export const NEONATAL_DEATH = ['early_neonatal_death', 'late_neonatal_death'];
const isDeath = (b) => NEONATAL_DEATH.includes(b?.birth_status);

export function deliveryToDraft(delivery) {
  if (!delivery) {
    return {
      delivered_at: toLocalInput(), delivery_type: '', attendant: '', attendant_ids: [], complications: '', problems: [],
      placenta: '', placenta_at: '', blood_loss_ml: '', perineum: '', oxytocin_given: '', oxytocin_at: '',
      newborns: [blankBaby()], saved: false
    };
  }
  return {
    delivered_at: toLocalInput(delivery.delivered_at),
    delivery_type: delivery.delivery_type || '',
    attendant: delivery.attendant || '',
    attendant_ids: Array.isArray(delivery.attendant_ids) ? delivery.attendant_ids.map(Number) : [],
    complications: delivery.complications || '',
    problems: Array.isArray(delivery.problems) ? delivery.problems : [],
    placenta: delivery.placenta || '',
    placenta_at: delivery.placenta_at ? toLocalInput(delivery.placenta_at) : '',
    blood_loss_ml: delivery.blood_loss_ml ?? '',
    perineum: delivery.perineum || '',
    oxytocin_given: delivery.oxytocin_given === null || delivery.oxytocin_given === undefined ? '' : delivery.oxytocin_given ? 'yes' : 'no',
    oxytocin_at: delivery.oxytocin_at ? toLocalInput(delivery.oxytocin_at) : '',
    gestational_age_days: delivery.gestational_age_days ?? null,
    ga_class: delivery.ga_class || '',
    newborns: delivery.newborns?.length
      ? delivery.newborns.map((b) => ({
          id: b.id ?? null,
          birth_status: b.birth_status || 'live',
          born_at: b.born_at && delivery.delivered_at && new Date(b.born_at).getTime() !== new Date(delivery.delivered_at).getTime() ? toLocalInput(b.born_at) : '',
          death_at: b.death_at ? toLocalInput(b.death_at) : '',
          death_cause: b.death_cause || '',
          name: b.name || '',
          sex: b.sex || '',
          weight_kg: b.weight_grams != null && b.weight_grams !== '' ? String(Number(b.weight_grams) / 1000) : '',
          length_cm: b.length_cm ?? '',
          head_circumference_cm: b.head_circumference_cm ?? '',
          chest_circumference_cm: b.chest_circumference_cm ?? '',
          abdominal_circumference_cm: b.abdominal_circumference_cm ?? '',
          apgar_1: b.apgar_1 ?? '',
          apgar_5: b.apgar_5 ?? '',
          essential_care: Array.isArray(b.essential_care) ? b.essential_care : [],
          notes: b.notes || ''
        }))
      : [blankBaby()],
    saved: true
  };
}

export function draftToPayload(draft, gaDays) {
  const text = (v) => (String(v ?? '').trim() === '' ? null : String(v).trim());
  const num = (v) => (String(v ?? '').trim() === '' ? null : Number(v));
  return {
    delivered_at: fromLocalInput(draft.delivered_at),
    delivery_type: text(draft.delivery_type),
    attendant: text(draft.attendant),
    attendant_ids: draft.attendant_ids,
    complications: text(draft.complications),
    problems: draft.problems,
    placenta: text(draft.placenta),
    placenta_at: draft.placenta_at ? fromLocalInput(draft.placenta_at) : null,
    blood_loss_ml: num(draft.blood_loss_ml),
    perineum: text(draft.perineum),
    oxytocin_given: draft.oxytocin_given === '' ? null : draft.oxytocin_given === 'yes',
    oxytocin_at: draft.oxytocin_given === 'yes' && draft.oxytocin_at ? fromLocalInput(draft.oxytocin_at) : null,
    // A baby row the staff never touched is not sent.
    newborns: draft.newborns
      .filter((b) => b.name || b.sex || (b.birth_status && b.birth_status !== 'live') || ['weight_kg', 'length_cm', 'head_circumference_cm', 'chest_circumference_cm', 'abdominal_circumference_cm', 'apgar_1', 'apgar_5'].some((k) => b[k] !== '') || b.essential_care.length || b.notes || b.death_at || b.death_cause)
      .map((b) => ({
        id: b.id ?? null,
        birth_status: b.birth_status || 'live', born_at: b.born_at ? fromLocalInput(b.born_at) : null,
        death_at: isDeath(b) && b.death_at ? fromLocalInput(b.death_at) : null,
        death_cause: isDeath(b) ? text(b.death_cause) : null,
        name: text(b.name), sex: text(b.sex), weight_grams: b.weight_kg === '' || b.weight_kg == null ? null : Math.round(Number(b.weight_kg) * 1000), length_cm: num(b.length_cm),
        size_class: classifyNewborn({ weightGrams: b.weight_kg === '' || b.weight_kg == null ? null : Math.round(Number(b.weight_kg) * 1000), gaDays: gaDays ?? draft.gestational_age_days, sex: b.sex }).sizeClass,
        head_circumference_cm: num(b.head_circumference_cm), chest_circumference_cm: num(b.chest_circumference_cm),
        abdominal_circumference_cm: num(b.abdominal_circumference_cm), apgar_1: num(b.apgar_1), apgar_5: num(b.apgar_5),
        essential_care: b.essential_care, notes: text(b.notes)
      }))
  };
}

export function StepDelivery({ draft, setDraft, byGroup, canEdit, saving, onSave, onRefer, unsaved }) {
  const set = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const [staff, setStaff] = useState([]);
  useEffect(() => {
    // Stale attendant_ids (deleted accounts, role changes) are filtered
    // server-side on save — do NOT prune them from the draft here, or the
    // form would look permanently "dirty" and prompt to discard on every
    // step change. The checkbox list only renders current staff anyway.
    admissionService.staff().then(setStaff).catch(() => setStaff([]));
  }, []);
  const types = (byGroup.delivery_type || []).filter((t) => !t.legacy || t.code === draft.delivery_type);
  const toggle = (key, value) => setDraft((d) => ({ ...d, [key]: d[key].includes(value) ? d[key].filter((v) => v !== value) : [...d[key], value] }));
  return (
    <Card>
      <div className="mb-4">
        <h3 className="text-base sm:text-lg font-semibold text-ink-900">Delivery</h3>
        <p className="text-sm text-ink-500">Normal birth only. Anything abnormal goes to Refer patient. Labor progress is on the Labor page.</p>
      </div>
      <fieldset disabled={!canEdit} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          <Input
            type="datetime-local" label="Date and time of birth" value={draft.delivered_at} max={toLocalInput()}
            hint={draft.delivered_at ? formatDateTime(fromLocalInput(draft.delivered_at)) : undefined} onChange={set('delivered_at')}
          />
          <Select
            label="Type of delivery" value={draft.delivery_type}
            onChange={(e) => (e.target.value === 'referred' ? onRefer?.('Referred during labor/delivery') : set('delivery_type')(e))}
          >
            <option value="">Choose…</option>
            {types.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
          </Select>
        </div>

        {draft.ga_class && (
          <div className={`rounded-lg border px-3 py-2 text-sm ${
            draft.ga_class === 'post_term' ? 'border-amber-300 bg-amber-50 text-amber-900'
            : draft.ga_class === 'preterm' ? 'border-sky-300 bg-sky-50 text-sky-900'
            : 'border-emerald-300 bg-emerald-50 text-emerald-900'}`}>
            <span className="font-semibold">
              {draft.ga_class === 'post_term' ? 'Post-term (overdue)' : draft.ga_class === 'preterm' ? 'Preterm birth' : 'Term birth'}
            </span>
            {draft.gestational_age_days != null && <span className="ml-2">{draft.gestational_age_days} days at delivery</span>}
            {draft.ga_class === 'post_term' && <p className="mt-1 text-xs">Born at ≥42 weeks — document fetal well-being assessment before discharge planning.</p>}
          </div>
        )}

        <div>
          <p className="text-sm font-medium text-ink-700">Who attended the birth?</p>
          <p className="text-xs text-ink-500 mb-2">Choose from the midwives and doctors. You can pick more than one.</p>
          {staff.length === 0 && draft.attendant && <p className="text-sm text-ink-600 mb-2">Earlier entry: {draft.attendant}</p>}
          <div className="grid sm:grid-cols-2 gap-2">
            {staff.map((m) => (
              <label key={m.id} className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-sm cursor-pointer ${draft.attendant_ids.includes(Number(m.id)) ? 'border-primary-300 bg-primary-50' : 'border-ink-200 bg-white'}`}>
                <input type="checkbox" className="h-4 w-4 rounded border-ink-300 text-primary-600" checked={draft.attendant_ids.includes(Number(m.id))} onChange={() => toggle('attendant_ids', Number(m.id))} />
                <span>{m.name} <span className="text-ink-500">({String(m.role || '').replace(/_/g, ' ')})</span></span>
              </label>
            ))}
          </div>
        </div>

        <details className="rounded-lg border border-ink-200 p-3" open={draft.problems.length > 0}>
          <summary className="cursor-pointer text-sm font-medium text-ink-700 flex items-center justify-between">
            Any problems during delivery?
            <span className="text-xs text-ink-400">{draft.problems.length ? `${draft.problems.length} ticked` : 'None ticked'}</span>
          </summary>
          <div className="mt-3">
            <div className="grid sm:grid-cols-2 gap-2">
              {PROBLEMS.map((pr) => (
                <label key={pr.code} className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-sm cursor-pointer ${draft.problems.includes(pr.code) ? 'border-red-300 bg-red-50 text-red-900' : 'border-ink-200 bg-white text-ink-700'}`}>
                  <input type="checkbox" className="h-4 w-4 rounded border-ink-300 text-red-600" checked={draft.problems.includes(pr.code)} onChange={() => toggle('problems', pr.code)} />
                  <span>{pr.label}</span>
                </label>
              ))}
            </div>
            {draft.problems.length > 0 && <p className="mt-2 text-sm font-semibold text-red-800">A problem is ticked. After saving you will be asked about a referral.</p>}
            <div className="mt-2">
              <Textarea label="Notes about the delivery (optional)" rows={2} value={draft.complications} onChange={set('complications')} />
            </div>
          </div>
        </details>

        <div className="rounded-lg border border-ink-200 p-3 space-y-3">
          <p className="text-sm font-medium text-ink-700">Mother</p>
          <div className="grid sm:grid-cols-2 gap-3">
            <Select label="Placenta" value={draft.placenta} onChange={set('placenta')}>
              <option value="">Not recorded</option>
              <option value="complete">Complete</option>
              <option value="incomplete">Incomplete</option>
            </Select>
            <Input type="datetime-local" label="Placenta delivered at" value={draft.placenta_at} onChange={set('placenta_at')} />
            <Input label="Estimated blood loss (mL)" inputMode="numeric" placeholder="e.g. 250" value={draft.blood_loss_ml} onChange={set('blood_loss_ml')} />
            <Select label="Perineum" value={draft.perineum} onChange={set('perineum')}>
              <option value="">Not recorded</option>
              <option value="intact">Intact</option>
              <option value="tear_1">1st degree tear</option>
              <option value="tear_2">2nd degree tear</option>
            </Select>
            <Select label="Oxytocin given" value={draft.oxytocin_given} onChange={set('oxytocin_given')}>
              <option value="">Not recorded</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </Select>
            {draft.oxytocin_given === 'yes' && <Input type="datetime-local" label="Oxytocin given at" value={draft.oxytocin_at} onChange={set('oxytocin_at')} />}
          </div>
        </div>
      </fieldset>
      {canEdit && (
        <div className="mt-5 flex items-center justify-end gap-3">
          {unsaved && <span className="text-xs font-medium text-amber-700">Unsaved changes</span>}
          <Button onClick={onSave} loading={saving}>{draft.saved ? 'Save changes' : 'Save delivery'}</Button>
        </div>
      )}
    </Card>
  );
}

const PLACE_OF_BIRTH = 'Jean Lying-In Maternity Clinic, Tughan, Juban, Sorsogon 4703';

// The top of the baby card: filled in from the mother's record and the delivery, not typed again.
function BabyCardInfo({ record, deliveredAt }) {
  const born = deliveredAt ? new Date(deliveredAt).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;
  const item = (label, value) => (
    <div className="min-w-0">
      <p className="text-xs font-semibold uppercase tracking-wider text-ink-400">{label}</p>
      <p className="text-sm text-ink-900 mt-0.5 break-words">{value || '—'}</p>
    </div>
  );
  return (
    <div className="rounded-lg border border-ink-200 bg-ink-50/60 p-3 grid sm:grid-cols-2 gap-x-4 gap-y-3">
      {item('Date and time of birth', born)}
      {item('Place of birth', PLACE_OF_BIRTH)}
      {item("Mother's name", record?.mother_name)}
      {item("Father's name", record?.father_name)}
      <div className="sm:col-span-2">{item('Address', record?.address)}</div>
    </div>
  );
}

// Same limits as THRESHOLDS.newborn in backend/config/clinicalThresholds.js.
const LOW_APGAR_5 = 7;
const babyGrams = (b) => (b.weight_kg === '' || b.weight_kg == null ? null : Math.round(Number(b.weight_kg) * 1000));
function newbornAlerts(b) {
  const grams = babyGrams(b);
  const out = [];
  if (grams !== null && Number.isFinite(grams) && grams < 2500) out.push('Low birth weight');
  if (grams !== null && Number.isFinite(grams) && grams >= 4000) out.push('Macrosomia (large baby)');
  if (b.apgar_5 !== '' && Number(b.apgar_5) < LOW_APGAR_5) out.push('Low 5-minute APGAR');
  return out;
}
const SIZE_BADGE = {
  SGA: { label: 'SGA — small for gestational age', cls: 'bg-sky-100 text-sky-800 border-sky-200' },
  AGA: { label: 'AGA — appropriate for gestational age', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  LGA: { label: 'LGA — large for gestational age', cls: 'bg-amber-100 text-amber-800 border-amber-200' }
};

const PLURALITY = {
  1: 'Single baby', 2: 'Twins', 3: 'Triplets', 4: 'Quadruplets', 5: 'Quintuplets',
  6: 'Sextuplets', 7: 'Septuplets', 8: 'Octuplets', 9: 'Nonuplets', 10: 'Decuplets'
};
const MAX_BABIES = 10;
const babyTouched = (b) => b.name || b.sex || b.weight_kg !== '' || b.length_cm !== '' ||
  b.head_circumference_cm !== '' || b.chest_circumference_cm !== '' || b.abdominal_circumference_cm !== '' ||
  b.apgar_1 !== '' || b.apgar_5 !== '' || b.essential_care.length || b.notes || b.birth_status !== 'live' || b.born_at || b.death_at || b.death_cause;

export function StepBaby({ draft, setDraft, byGroup, canEdit, saving, onSave, record, onRefer, multiplePregnancy, gestationalAgeDays, unsaved }) {
  const care = byGroup.newborn_care || [];
  const alerts = [...new Set(draft.newborns.flatMap(newbornAlerts))];
  const babyCount = draft.newborns.length;
  const setBaby = (i, patch) => setDraft((d) => ({ ...d, newborns: d.newborns.map((b, idx) => (idx === i ? { ...b, ...patch } : b)) }));
  const toggleCare = (i, code) => {
    const b = draft.newborns[i];
    setBaby(i, { essential_care: b.essential_care.includes(code) ? b.essential_care.filter((c) => c !== code) : [...b.essential_care, code] });
  };
  // One control sets the whole brood size — twins through ten. Shrinking asks
  // first if the dropped rows already have details entered.
  const changeCount = (n) => {
    n = Number(n);
    if (n === babyCount) return;
    if (n < babyCount) {
      const dropped = draft.newborns.slice(n).filter(babyTouched).length;
      if (dropped && !window.confirm(`${dropped} baby record${dropped > 1 ? 's have' : ' has'} details entered. Remove ${dropped > 1 ? 'them' : 'it'}?`)) return;
      setDraft((d) => ({ ...d, newborns: d.newborns.slice(0, n) }));
      return;
    }
    setDraft((d) => ({ ...d, newborns: [...d.newborns, ...Array.from({ length: n - d.newborns.length }, blankBaby)] }));
  };

  if (!draft.saved) {
    return (
      <Card>
        <h3 className="text-base sm:text-lg font-semibold text-ink-900">Baby</h3>
        <p className="text-sm text-ink-500 mt-1">Save the delivery in the previous step first, then come back here to record the baby.</p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {multiplePregnancy && babyCount < 2 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          This stay is flagged <strong>twins or more</strong> — choose the number of babies below so each one gets a record.
        </div>
      )}
      {alerts.length > 0 && (
        <div role="alert" className="rounded-lg border-2 border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 space-y-2">
          <p className="font-bold">Newborn alert: {alerts.join(', ')}</p>
          <p>Think about referring the baby for a check-up.</p>
          {onRefer && (
            <Button size="sm" variant="danger" onClick={() => onRefer(`Newborn: ${alerts.join(', ')}`)}>Create referral</Button>
          )}
        </div>
      )}
      {draft.newborns.map((b, i) => (
        <Card key={i}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base sm:text-lg font-semibold text-ink-900">
              {babyCount > 1 ? `${PLURALITY[babyCount] || 'Babies'} — baby ${i + 1} of ${babyCount}` : 'Baby'}
            </h3>
            {canEdit && draft.newborns.length > 1 && (
              <Button variant="ghost" size="sm" onClick={() => setDraft((d) => ({ ...d, newborns: d.newborns.filter((_, idx) => idx !== i) }))}>
                <Icon.Trash width={14} height={14} /> Remove
              </Button>
            )}
          </div>
          <BabyCardInfo record={record} deliveredAt={draft.delivered_at} />
          {(() => {
            const cls = classifyNewborn({ weightGrams: babyGrams(b), gaDays: gestationalAgeDays ?? draft.gestational_age_days, sex: b.sex });
            if (!cls.sizeClass) return null;
            const badge = SIZE_BADGE[cls.sizeClass];
            return (
              <p className={`mt-3 inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${badge.cls}`}>
                {badge.label}
                {cls.p10 != null && cls.p90 != null && ` (expected ${cls.p10}–${cls.p90} g for ${Math.floor((gestationalAgeDays ?? draft.gestational_age_days) / 7)}w)`}
              </p>
            );
          })()}
          <fieldset disabled={!canEdit} className="space-y-4 mt-4">
            <Input label="Baby's name" value={b.name} onChange={(e) => setBaby(i, { name: e.target.value })} />
            <div className="grid sm:grid-cols-2 gap-4">
              <Select label="Birth outcome" value={b.birth_status} onChange={(e) => setBaby(i, { birth_status: e.target.value })}>
                <option value="live">Live birth</option>
                <option value="stillbirth">Stillbirth</option>
                <option value="early_neonatal_death">Early neonatal death (day 0–6)</option>
                <option value="late_neonatal_death">Late neonatal death (day 7–27)</option>
              </Select>
              <Input
                type="datetime-local" label="This baby's birth time" value={b.born_at} max={toLocalInput()}
                hint="Leave empty to use the delivery time." onChange={(e) => setBaby(i, { born_at: e.target.value })}
              />
              {isDeath(b) && (
                <>
                  <Input
                    type="datetime-local" label="Time of death" value={b.death_at} max={toLocalInput()}
                    hint="Needed for the death report." onChange={(e) => setBaby(i, { death_at: e.target.value })}
                  />
                  <Input label="Cause of death" value={b.death_cause} onChange={(e) => setBaby(i, { death_cause: e.target.value })} />
                </>
              )}
              <Select
                label="Sex" value={b.sex} onChange={(e) => setBaby(i, { sex: e.target.value })}
                hint={b.birth_status !== 'stillbirth' && !b.sex
                  ? (b.name || b.weight_kg !== '' || b.apgar_5 !== ''
                      ? 'Needed for the birth report — you can save without it and pick it later.'
                      : 'Needed for the birth report.')
                  : undefined}
              >
                <option value="">Choose…</option>
                <option value="Female">Girl</option>
                <option value="Male">Boy</option>
                <option value="Other">Undetermined (needs a doctor check)</option>
              </Select>
              <Input
                label="Birth weight (kg)"
                inputMode="decimal"
                placeholder="e.g. 3.2"
                hint={[
                  b.weight_kg !== '' && b.weight_kg != null && Number.isFinite(Number(b.weight_kg)) ? `${Math.round(Number(b.weight_kg) * 1000)} g` : 'Example: 3.1 for 3100 g',
                  (() => { const c = classifyNewborn({ weightGrams: babyGrams(b), gaDays: gestationalAgeDays ?? draft.gestational_age_days, sex: b.sex }); return c.sizeClass ? `Size: ${c.sizeClass}` : null; })()
                ].filter(Boolean).join(' · ')}
                value={b.weight_kg}
                onChange={(e) => setBaby(i, { weight_kg: e.target.value })}
              />
              <Input label="Birth length (cm)" inputMode="decimal" hint={TERM_MEASUREMENT_HINTS.length_cm} value={b.length_cm} onChange={(e) => setBaby(i, { length_cm: e.target.value })} />
              <Input label="Head circumference, HC (cm)" inputMode="decimal" hint={TERM_MEASUREMENT_HINTS.head_circumference_cm} value={b.head_circumference_cm} onChange={(e) => setBaby(i, { head_circumference_cm: e.target.value })} />
              <Input label="Chest circumference, CC (cm)" inputMode="decimal" hint={TERM_MEASUREMENT_HINTS.chest_circumference_cm} value={b.chest_circumference_cm} onChange={(e) => setBaby(i, { chest_circumference_cm: e.target.value })} />
              <Input label="Abdominal circumference, AC (cm)" inputMode="decimal" hint={TERM_MEASUREMENT_HINTS.abdominal_circumference_cm} value={b.abdominal_circumference_cm} onChange={(e) => setBaby(i, { abdominal_circumference_cm: e.target.value })} />
              <Input label="Baby's score at 1 minute (0 to 10)" inputMode="numeric" hint="Also called APGAR." value={b.apgar_1} onChange={(e) => setBaby(i, { apgar_1: e.target.value })} />
              <Input label="Baby's score at 5 minutes (0 to 10)" inputMode="numeric" value={b.apgar_5} onChange={(e) => setBaby(i, { apgar_5: e.target.value })} />
            </div>
            {care.length > 0 && b.birth_status === 'live' && (() => {
              // DOH timing: immediate newborn care at birth; vaccines and the
              // heel-prick screen happen before discharge — screening only
              // after the baby is 24 hours old.
              const AT_BIRTH = ['drying', 'skin_to_skin', 'cord_care', 'breastfeeding', 'vitamin_k', 'eye_prophylaxis'];
              const LATER = ['bcg', 'hepatitis_b', 'newborn_screening'];
              const bornMs = b.born_at || draft.delivered_at ? new Date(b.born_at || draft.delivered_at).getTime() : null;
              const screeningReady = !bornMs || Date.now() >= bornMs + 24 * 3600 * 1000;
              const groups = [
                { title: 'Right after birth', codes: AT_BIRTH },
                { title: 'Before going home (within 24 hours)', codes: LATER }
              ];
              const renderCare = (c) => {
                const isScreening = c.code === 'newborn_screening';
                const disabled = isScreening && !screeningReady;
                return (
                  <label
                    key={c.code}
                    className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm ${
                      disabled ? 'border-ink-200 bg-ink-50 text-ink-400 cursor-not-allowed' : 'cursor-pointer ' + (b.essential_care.includes(c.code) ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-ink-200 bg-white text-ink-700')
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-ink-300 text-primary-600"
                      checked={b.essential_care.includes(c.code)}
                      disabled={disabled}
                      onChange={() => toggleCare(i, c.code)}
                    />
                    <span>
                      {c.label}
                      {isScreening && !screeningReady && (
                        <span className="block text-xs text-ink-400">Heel-prick screen — available 24 hours after birth</span>
                      )}
                    </span>
                  </label>
                );
              };
              return (
                <div className="space-y-4">
                  <p className="text-sm font-medium text-ink-700">Newborn care done</p>
                  {groups.map((g) => {
                    const items = care.filter((c) => g.codes.includes(c.code));
                    if (!items.length) return null;
                    return (
                      <div key={g.title}>
                        <p className="text-xs font-semibold uppercase tracking-wide text-ink-400 mb-1.5">{g.title}</p>
                        <div className="space-y-2">{items.map(renderCare)}</div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
            <Textarea label="Notes about the baby" rows={2} value={b.notes} onChange={(e) => setBaby(i, { notes: e.target.value })} />
          </fieldset>
        </Card>
      ))}
      {canEdit && (
        <div className="flex flex-wrap justify-between gap-2 items-end">
          <div className="w-56">
            <Select
              label="Number of babies" value={babyCount} onChange={(e) => changeCount(e.target.value)}
              hint={babyCount > 1 ? PLURALITY[babyCount] : undefined}
            >
              {Array.from({ length: MAX_BABIES }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>{n} — {PLURALITY[n]}</option>
              ))}
            </Select>
          </div>
          {unsaved && <span className="text-xs font-medium text-amber-700 self-center">Unsaved changes</span>}
          <Button onClick={onSave} loading={saving}>Save baby details</Button>
        </div>
      )}
    </div>
  );
}
