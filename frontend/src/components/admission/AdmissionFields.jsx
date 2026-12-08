import { useEffect, useState } from 'react';
import { Input, Select, Textarea } from '../UI/Input';
import { admissionService } from '../../services/admissionService';
import { BedPicker } from './BedPicker';
import { REFERRAL_LEVEL_FLAGS, formatDateTime } from '../../lib/admission';

export const ADMISSION_TYPE_OPTIONS = [
  { value: 'new', label: 'New patient' },
  { value: 'old', label: 'Old patient' },
  { value: 'former_opd', label: 'Former OPD patient' }
];

export const COVERAGE_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'philhealth_member', label: 'PhilHealth (member)' },
  { value: 'philhealth_dependent', label: 'PhilHealth (dependent)' }
];

// Common reasons mothers come to the clinic for admission (ICD-10 O-codes for reporting).
export const CHIEF_COMPLAINT_OPTIONS = [
  'Labor pain / contractions',
  'Water broke (ROM)',
  'Bleeding',
  'Reduced fetal movement',
  'Routine check-up',
  'Referred from another facility',
  'Postpartum concern',
  'Other'
];

// Why a newborn stays at the clinic — replaces the obstetric reasons mothers
// see, since labour/ROM/postpartum options do not apply to a baby.
export const NEWBORN_REASON_OPTIONS = [
  'Routine newborn observation',
  'Low birth weight / small baby',
  'Premature baby',
  'Jaundice monitoring',
  'Feeding difficulty',
  'Suspected infection',
  'Referred from another facility',
  'Mother referred — baby stayed',
  'Other'
];

// DOH Essential Newborn Care danger signs (AO 2009-0025) — observed on the
// baby's own admission, stored as codes in newborn_assessment.danger_signs.
export const NEWBORN_DANGER_SIGNS = [
  { code: 'poor_feeding', label: 'Poor feeding or refusing feeds' },
  { code: 'lethargy', label: 'Lethargy / hard to wake' },
  { code: 'breathing', label: 'Breathing too fast or too slow' },
  { code: 'fever_cold', label: 'Fever or feels cold to touch' },
  { code: 'convulsions', label: 'Convulsions / seizures' },
  { code: 'cord', label: 'Cord redness, swelling or bleeding' },
  { code: 'vomiting', label: 'Vomiting everything / unable to keep feeds' }
];

export const GA_CLASS_LABELS = { preterm: 'Preterm', term: 'Term', post_term: 'Post-term' };

// Short obstetric list. To be verified by the clinic doctor. The field stays optional.
export const ICD_OBSTETRIC = [
  { code: 'O80', label: 'Single spontaneous delivery' },
  { code: 'O60', label: 'Preterm labor' },
  { code: 'O14', label: 'Pre-eclampsia' },
  { code: 'O15', label: 'Eclampsia' },
  { code: 'O44', label: 'Placenta previa' },
  { code: 'O72', label: 'Postpartum hemorrhage' },
  { code: 'O62', label: 'Abnormalities of forces of labor' },
  { code: 'O42', label: 'Premature rupture of membranes' }
];

export const CONSENT_SIGNERS = [
  { value: 'patient', label: 'Patient' },
  { value: 'partner', label: 'Husband or partner' },
  { value: 'guardian', label: 'Guardian' },
  { value: 'other', label: 'Other' }
];

// Relationship is pre-filled from the signer type but stays editable.
const CONSENT_RELATIONSHIP_HINTS = { patient: 'Self', partner: 'Spouse' };

export const emptyAdmissionForm = {
  philhealth_pin: '',
  consent_signer_type: '',
  consent_relationship: '',
  consent_date: '',
  consent_witness: '',
  attending_user_id: '',
  bed_number: '',
  admission_type: '',
  attending_physician: '',
  referred_by: '',
  icd_code: '',
  social_service_class: '',
  hospitalization_plan: '',
  health_insurance_name: '',
  medicare: 'none',
  medicare_other: '',
  informant_name: '',
  informant_address: '',
  informant_relationship: '',
  chief_complaint: '',
  admitting_diagnosis: '',
  bp: '',
  pulse: '',
  resp_rate: '',
  temperature: '',
  labor_notes: '',
  risk_flags: [],
  consent_signed: false,
  consent_by: '',
  notes: '',
  internal_exam: null,
  newborn_assessment: null
};

export function admissionToForm(a = {}) {
  return {
    bed_number: a.bed_number ?? '',
    admission_type: a.admission_type || '',
    attending_physician: a.attending_physician || '',
    referred_by: a.referred_by || '',
    icd_code: a.icd_code || '',
    social_service_class: a.social_service_class || '',
    hospitalization_plan: a.hospitalization_plan || '',
    health_insurance_name: a.health_insurance_name || '',
    medicare: a.medicare || 'none',
    philhealth_pin: a.philhealth_pin || '',
    consent_signer_type: a.consent_signer_type || '',
    consent_relationship: a.consent_relationship || '',
    consent_date: a.consent_date ? String(a.consent_date).slice(0, 10) : '',
    consent_witness: a.consent_witness || '',
    attending_user_id: a.attending_user_id ?? '',
    medicare_other: a.medicare_other || '',
    informant_name: a.informant_name || '',
    informant_address: a.informant_address || '',
    informant_relationship: a.informant_relationship || '',
    chief_complaint: a.chief_complaint || '',
    admitting_diagnosis: a.admitting_diagnosis || '',
    bp: a.bp || '',
    pulse: a.pulse ?? '',
    resp_rate: a.resp_rate ?? '',
    temperature: a.temperature ?? '',
    labor_notes: a.labor_notes || '',
    risk_flags: Array.isArray(a.risk_flags) ? a.risk_flags : [],
    consent_signed: Boolean(a.consent_signed),
    consent_by: a.consent_by || '',
    notes: a.notes || '',
    internal_exam: a.internal_exam || null,
    newborn_assessment: a.newborn_assessment || null
  };
}

// Empty boxes are sent as null so the server never stores blank text.
export function formToPayload(form) {
  const text = (v) => (String(v ?? '').trim() === '' ? null : String(v).trim());
  const num = (v) => (String(v ?? '').trim() === '' ? null : Number(v));
  return {
    bed_number: String(form.bed_number ?? '').trim() === '' ? null : Number(form.bed_number),
    admission_type: text(form.admission_type),
    attending_physician: text(form.attending_physician),
    referred_by: text(form.referred_by),
    icd_code: text(form.icd_code),
    social_service_class: text(form.social_service_class),
    hospitalization_plan: text(form.hospitalization_plan),
    health_insurance_name: text(form.health_insurance_name),
    medicare: text(form.medicare) || 'none',
    philhealth_pin: String(form.medicare || '').startsWith('philhealth') ? text(form.philhealth_pin) : null,
    consent_signer_type: form.consent_signed ? text(form.consent_signer_type) : null,
    consent_relationship: form.consent_signed ? text(form.consent_relationship) : null,
    consent_date: form.consent_signed ? text(form.consent_date) : null,
    consent_witness: form.consent_signed ? text(form.consent_witness) : null,
    attending_user_id: String(form.attending_user_id ?? '').trim() === '' ? null : Number(form.attending_user_id),
    medicare_other: form.medicare === 'others' ? text(form.medicare_other) : null,
    informant_name: text(form.informant_name),
    informant_address: text(form.informant_address),
    informant_relationship: text(form.informant_relationship),
    chief_complaint: text(form.chief_complaint),
    admitting_diagnosis: text(form.admitting_diagnosis),
    bp: text(form.bp),
    pulse: num(form.pulse),
    resp_rate: num(form.resp_rate),
    temperature: num(form.temperature),
    labor_notes: text(form.labor_notes),
    risk_flags: form.risk_flags,
    consent_signed: form.consent_signed,
    consent_by: form.consent_signed ? text(form.consent_by) : null,
    notes: text(form.notes),
    internal_exam: (() => {
      const ie = form.internal_exam;
      if (!ie) return null;
      const cleanIe = {};
      for (const [k, v] of Object.entries(ie)) {
        const t = String(v ?? '').trim();
        if (t !== '') cleanIe[k] = k === 'ie_dilation' || k === 'ie_effacement' ? Number(t) : t;
      }
      return Object.keys(cleanIe).length ? cleanIe : null;
    })(),
    newborn_assessment: (() => {
      const na = form.newborn_assessment;
      if (!na) return null;
      const clean = {
        feeding: na.feeding || null,
        jaundice: na.jaundice || null,
        danger_signs: Array.isArray(na.danger_signs) ? na.danger_signs : []
      };
      return clean.feeding || clean.jaundice || clean.danger_signs.length ? clean : null;
    })()
  };
}

export function AdmissionFields({ form, setForm, byGroup, ward, currentAdmissionId, disabled = false, hideClinical = false, hideBed = false, hideInternalExam = false, isNewborn = false, birth = null, onBedChange, bedBusy = false }) {
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const ie = form.internal_exam || {};
  const na = form.newborn_assessment || {};
  const setNa = (key) => (e) =>
    setForm((f) => ({ ...f, newborn_assessment: { ...(f.newborn_assessment || {}), [key]: e.target.value } }));
  const setIe = (key) => (e) =>
    setForm((f) => ({ ...f, internal_exam: { ...(f.internal_exam || {}), [key]: e.target.value } }));
  const toggleFlag = (code) =>
    setForm((f) => ({
      ...f,
      risk_flags: f.risk_flags.includes(code) ? f.risk_flags.filter((c) => c !== code) : [...f.risk_flags, code]
    }));
  const flags = byGroup.risk_flag || [];
  const [staff, setStaff] = useState([]);
  const [allStaff, setAllStaff] = useState([]);
  const [witnessOther, setWitnessOther] = useState(false);
  const [signsOpen, setSignsOpen] = useState(false);
  // Open when the midwife ticks "yes" or when saved flags already exist.
  const signsChecked = signsOpen || form.risk_flags.length > 0;
  const toggleSigns = (e) => {
    const on = e.target.checked;
    setSignsOpen(on);
    if (!on) setForm((f) => ({ ...f, risk_flags: [] }));
  };
  useEffect(() => {
    admissionService.staff().then(setStaff).catch(() => setStaff([]));
    admissionService.staff({ all: true }).then(setAllStaff).catch(() => setAllStaff([]));
  }, []);

  return (
    <fieldset disabled={disabled} className="space-y-5 disabled:opacity-80">
      {!hideBed && (
        <BedPicker
          ward={ward}
          value={form.bed_number}
          currentAdmissionId={currentAdmissionId}
          disabled={disabled || bedBusy}
          onChange={(n) => (onBedChange ? onBedChange(n) : setForm((f) => ({ ...f, bed_number: n })))}
        />
      )}

      <div className={`grid gap-3 ${isNewborn ? '' : 'sm:grid-cols-2'}`}>
        {!isNewborn && (
          <Select
            label="Type of admission"
            hint="Filled in from her records. You can change it."
            value={form.admission_type}
            onChange={set('admission_type')}
          >
            <option value="">Choose…</option>
            {ADMISSION_TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        )}
        <Select
          label="Attending doctor/midwife"
          value={form.attending_user_id}
          onChange={(e) => {
            const person = staff.find((m) => String(m.id) === e.target.value);
            setForm((f) => ({ ...f, attending_user_id: e.target.value, attending_physician: person ? person.name : '' }));
          }}
        >
          <option value="">Choose…</option>
          {form.attending_physician && !form.attending_user_id && (
            <option value="" disabled>{form.attending_physician}</option>
          )}
          {staff.filter((m) => ['clinical_consultant', 'midwife_staff'].includes(m.role)).map((m) => <option key={m.id} value={m.id}>{m.name} ({String(m.role || '').replace(/_/g, ' ')})</option>)}
        </Select>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        <Select label="Coverage / benefits" value={form.medicare} onChange={set('medicare')}>
          {form.medicare && !COVERAGE_OPTIONS.some((o) => o.value === form.medicare) && (
            <option value={form.medicare} disabled>{form.medicare.replace(/_/g, ' ')}</option>
          )}
          {COVERAGE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        {String(form.medicare).startsWith('philhealth') && (
          <Input label="PhilHealth member PIN" placeholder="e.g. 12-345678901-2" hint={form.philhealth_pin ? undefined : 'Needed before a PhilHealth package can be ticked.'} value={form.philhealth_pin} onChange={set('philhealth_pin')} />
        )}
      </div>
      {form.medicare === 'others' && (
        <Input label="Coverage - please specify" value={form.medicare_other} onChange={set('medicare_other')} />
      )}

      {!hideClinical && isNewborn && (
        <>
          <div>
            <p className="text-sm font-medium text-ink-700 mb-1.5">Why is the baby staying?</p>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {NEWBORN_REASON_OPTIONS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, chief_complaint: f.chief_complaint === reason ? '' : reason }))}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                    form.chief_complaint === reason
                      ? 'border-teal-600 bg-teal-600 text-white'
                      : 'border-ink-200 bg-white text-ink-600 hover:border-teal-400 hover:text-teal-700'
                  }`}
                >
                  {reason}
                </button>
              ))}
            </div>
            <Textarea
              rows={2}
              value={form.chief_complaint}
              onChange={set('chief_complaint')}
              placeholder="Pick a reason above or describe it — e.g. jaundice spreading to the chest"
            />
          </div>

          {birth && (
            <div className="rounded-lg border border-violet-200 bg-violet-50/60 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-violet-700 mb-2">Born at the clinic — birth record</p>
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1.5 text-sm text-ink-800">
                {[
                  ['Baby', birth.name || '—'],
                  ['Sex', birth.sex === 'Female' ? 'Girl' : birth.sex === 'Male' ? 'Boy' : birth.sex || '—'],
                  ['Birth weight', birth.weight_grams ? `${(Number(birth.weight_grams) / 1000).toFixed(2)} kg` : null],
                  ['Length', birth.length_cm ? `${birth.length_cm} cm` : null],
                  ['Head / chest / abdomen', [birth.head_circumference_cm && `head ${birth.head_circumference_cm}`, birth.chest_circumference_cm && `chest ${birth.chest_circumference_cm}`, birth.abdominal_circumference_cm && `abdomen ${birth.abdominal_circumference_cm}`].filter(Boolean).join(' / ') || null],
                  ['APGAR', birth.apgar_1 !== null && birth.apgar_1 !== undefined ? `${birth.apgar_1} / ${birth.apgar_5 ?? '—'}` : null],
                  ['Born', birth.born_at || birth.delivery?.delivered_at ? formatDateTime(birth.born_at || birth.delivery?.delivered_at) : null],
                  ['Delivery', birth.delivery?.delivery_type ? (byGroup.delivery_type || []).find((o) => o.code === birth.delivery.delivery_type)?.label || birth.delivery.delivery_type : null],
                  ['Gestational age', birth.delivery?.ga_class ? `${GA_CLASS_LABELS[birth.delivery.ga_class] || birth.delivery.ga_class}${birth.delivery.gestational_age_days ? ` · ${birth.delivery.gestational_age_days} days` : ''}` : (birth.delivery?.gestational_age_days ? `~${Math.round(birth.delivery.gestational_age_days / 7)} weeks` : null)]
                ].filter(([, v]) => v).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-[11px] font-medium uppercase tracking-wide text-violet-500">{k}</dt>
                    <dd className="font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
              {(birth.essential_care || []).length > 0 && (
                <div className="mt-2.5">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-violet-500 mb-1">Newborn care done so far</p>
                  <div className="flex flex-wrap gap-1.5">
                    {birth.essential_care.map((code) => {
                      const label = (byGroup.newborn_care || []).find((c) => c.code === code)?.label || code.replace(/_/g, ' ');
                      return <span key={code} className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">{label}</span>;
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <details className="rounded-lg border border-ink-200 p-3" open>
            <summary className="cursor-pointer text-sm font-medium text-ink-700">Newborn check on admission</summary>
            <div className="mt-3 space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-500 mb-1.5">Vital signs</p>
                <div className="grid grid-cols-3 gap-3">
                  <Input label="Temperature" labelLg="Temperature (°C)" hint="Normal 36.5–37.5" placeholder="°C" inputMode="decimal" value={form.temperature} onChange={set('temperature')} />
                  <Input label="Pulse" labelLg="Pulse / heart rate" hint="Normal 120–160" placeholder="bpm" inputMode="numeric" value={form.pulse} onChange={set('pulse')} />
                  <Input label="Breathing" labelLg="Breathing (per min)" hint="Normal 30–60" placeholder="per min" inputMode="numeric" value={form.resp_rate} onChange={set('resp_rate')} />
                </div>
              </div>
              <div className="border-t border-ink-100 pt-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-500 mb-1.5">Feeding &amp; jaundice</p>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Select label="Feeding" value={na.feeding || ''} onChange={setNa('feeding')}>
                    <option value="">Choose…</option>
                    <option value="well">Feeding well</option>
                    <option value="difficulty">Some difficulty</option>
                    <option value="not_feeding">Not feeding well</option>
                  </Select>
                  <Select label="Jaundice" value={na.jaundice || ''} onChange={setNa('jaundice')}>
                    <option value="">Choose…</option>
                    <option value="none">No jaundice</option>
                    <option value="face">Face only</option>
                    <option value="palms_soless">Palms &amp; soles — danger sign</option>
                  </Select>
                </div>
              </div>
              <div className="border-t border-ink-100 pt-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-500 mb-1.5">Danger signs observed</p>
                <div className="grid sm:grid-cols-2 gap-2">
                  {NEWBORN_DANGER_SIGNS.map((s) => {
                    const on = (na.danger_signs || []).includes(s.code);
                    return (
                      <label key={s.code} className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm cursor-pointer transition-colors ${on ? 'border-red-300 bg-red-50 text-red-900' : 'border-ink-200 bg-white text-ink-700'}`}>
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 rounded border-ink-300 text-primary-600"
                          checked={on}
                          onChange={() => setForm((f) => {
                            const cur = f.newborn_assessment?.danger_signs || [];
                            const next = on ? cur.filter((c) => c !== s.code) : [...cur, s.code];
                            return { ...f, newborn_assessment: { ...(f.newborn_assessment || {}), danger_signs: next } };
                          })}
                        />
                        <span>{s.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          </details>

          <Input
            label="Admitting diagnosis (if known)"
            placeholder="e.g. Term newborn, well"
            value={form.admitting_diagnosis}
            onChange={set('admitting_diagnosis')}
          />
        </>
      )}

      {!hideClinical && !isNewborn && (
        <>
          <div>
            <p className="text-sm font-medium text-ink-700 mb-1.5">Why did the patient come in?</p>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {CHIEF_COMPLAINT_OPTIONS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, chief_complaint: f.chief_complaint === reason ? '' : reason }))}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                    form.chief_complaint === reason
                      ? 'border-teal-600 bg-teal-600 text-white'
                      : 'border-ink-200 bg-white text-ink-600 hover:border-teal-400 hover:text-teal-700'
                  }`}
                >
                  {reason}
                </button>
              ))}
            </div>
            <Textarea
              rows={2}
              value={form.chief_complaint}
              onChange={set('chief_complaint')}
              placeholder="Pick a reason above or describe it — e.g. contractions every 5 minutes since morning"
            />
          </div>

          <details className="rounded-lg border border-ink-200 p-3" open>
            <summary className="cursor-pointer text-sm font-medium text-ink-700">First internal examination &amp; vital signs (baseline)</summary>
            <div className="mt-3 space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-500 mb-1.5">Vital signs</p>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <Input label="Blood pressure" placeholder="e.g. 110/70" value={form.bp} onChange={set('bp')} />
                  <Input label="Pulse" labelLg="Pulse (per min)" placeholder="bpm" inputMode="numeric" value={form.pulse} onChange={set('pulse')} />
                  <Input label="Breathing" labelLg="Breathing (per min)" placeholder="per min" inputMode="numeric" value={form.resp_rate} onChange={set('resp_rate')} />
                  <Input label="Temperature" labelLg="Temperature (°C)" placeholder="°C" inputMode="decimal" value={form.temperature} onChange={set('temperature')} />
                </div>
              </div>
              {!hideInternalExam && (
              <div className="border-t border-ink-100 pt-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-500 mb-1.5">Internal examination</p>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <Input type="number" label="Cervical dilation (cm)" value={ie.ie_dilation ?? ''} onChange={setIe('ie_dilation')} min="0" max="10" step="0.5" />
                  <Input type="number" label="Effacement (%)" value={ie.ie_effacement ?? ''} onChange={setIe('ie_effacement')} min="0" max="100" />
                  <Select label="Station" value={ie.ie_station || ''} onChange={setIe('ie_station')}>
                    <option value="">—</option>
                    <option value="-3">−3 (floating)</option>
                    <option value="-2">−2</option>
                    <option value="-1">−1</option>
                    <option value="0">0 (at spines)</option>
                    <option value="+1">+1</option>
                    <option value="+2">+2</option>
                    <option value="+3">+3 (crowning)</option>
                  </Select>
                  <Select label="Presentation" value={ie.ie_presentation || ''} onChange={setIe('ie_presentation')}>
                    <option value="">—</option>
                    <option value="cephalic">Cephalic (head down)</option>
                    <option value="breech">Breech</option>
                    <option value="transverse">Transverse</option>
                    <option value="other">Other / not engaged</option>
                  </Select>
                  <Select label="Membranes" value={ie.ie_membranes || ''} onChange={setIe('ie_membranes')}>
                    <option value="">—</option>
                    <option value="intact">Intact</option>
                    <option value="ruptured">Ruptured</option>
                  </Select>
                  <Select label="Vaginal bleeding" value={ie.ie_bleeding || ''} onChange={setIe('ie_bleeding')}>
                    <option value="">—</option>
                    <option value="none">None</option>
                    <option value="light">Light</option>
                    <option value="moderate">Moderate</option>
                    <option value="heavy">Heavy</option>
                  </Select>
                  <Input label="Other findings" value={ie.ie_remarks || ''} onChange={setIe('ie_remarks')} placeholder="e.g. speculum: clear discharge" />
                </div>
              </div>
              )}
            </div>
          </details>

          <Textarea
            label="Labor notes"
            rows={2}
            hint="Contractions, how far open the cervix is, baby's heartbeat."
            value={form.labor_notes}
            onChange={set('labor_notes')}
          />

          <Input
            label="Admitting diagnosis (if known)"
            value={form.admitting_diagnosis}
            onChange={set('admitting_diagnosis')}
          />
        </>
      )}

      {!hideClinical && !isNewborn && flags.length > 0 && (
        <div className="space-y-3">
          <label className="flex items-start gap-2.5 rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-700 cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-ink-300 text-primary-600"
              checked={signsChecked}
              onChange={toggleSigns}
            />
            <span>
              <span className="font-medium">Any warning signs?</span>
              <span className="block text-xs text-ink-500">If yes, tick the signs below — if any box is checked, think about sending the patient to a hospital.</span>
            </span>
          </label>
          {signsChecked && [['history', 'From her history'], ['today', 'Found today']].map(([group, title]) => {
            const list = flags.filter((f) => (f.group || 'today') === group);
            if (!list.length) return null;
            return (
              <div key={group}>
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-500 mb-1.5">{title}</p>
                <div className="grid sm:grid-cols-2 gap-2">
                  {list.map((f) => {
                    const on = form.risk_flags.includes(f.code);
                    const high = REFERRAL_LEVEL_FLAGS.includes(f.code);
                    return (
                      <label
                        key={f.code}
                        className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm cursor-pointer transition-colors ${
                          on ? (high ? 'border-red-300 bg-red-50 text-red-900' : 'border-amber-300 bg-amber-50 text-amber-900') : 'border-ink-200 bg-white text-ink-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 rounded border-ink-300 text-primary-600"
                          checked={on}
                          onChange={() => toggleFlag(f.code)}
                        />
                        <span className="flex-1">
                          <span className="block">{f.label}</span>
                          {on && f.detail && (
                            <span className="block mt-1 text-xs opacity-80">{f.detail}</span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="rounded-lg border border-ink-200 p-3 space-y-3">
        <label className="flex items-start gap-2.5 text-sm text-ink-800 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-ink-300 text-primary-600"
            checked={form.consent_signed}
            onChange={(e) => setForm((f) => ({ ...f, consent_signed: e.target.checked }))}
          />
          <span>
            <span className="font-medium">Informed consent was signed</span>
            <span className="block text-xs text-ink-500">{isNewborn ? 'By the parent or guardian before treatment.' : 'By the patient or her guardian before treatment.'}</span>
          </span>
        </label>
        {form.consent_signed && (
          <div className="space-y-3">
            <div className="grid sm:grid-cols-3 gap-3">
              <Select
                label="Signed by"
                value={form.consent_signer_type}
                onChange={(e) => {
                  const type = e.target.value;
                  const hint = CONSENT_RELATIONSHIP_HINTS[type] || '';
                  setForm((f) => ({
                    ...f,
                    consent_signer_type: type,
                    // Pre-fill the relationship unless staff already typed a custom one.
                    consent_relationship: hint && (!f.consent_relationship || Object.values(CONSENT_RELATIONSHIP_HINTS).includes(f.consent_relationship))
                      ? hint
                      : f.consent_relationship
                  }));
                }}
              >
                <option value="">Choose…</option>
                {CONSENT_SIGNERS.filter((o) => !isNewborn || o.value !== 'patient').map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
              <Input label="Name" placeholder="e.g. Maria Santos" value={form.consent_by} onChange={set('consent_by')} />
              <Input
                label="Relationship to patient"
                hint={form.consent_signer_type === 'guardian' ? 'Required for a guardian.' : undefined}
                placeholder="e.g. mother"
                value={form.consent_relationship}
                onChange={set('consent_relationship')}
              />
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <Input type="date" label="Date signed" value={form.consent_date} onChange={set('consent_date')} />
              {(() => {
                // Witness is usually a staff account; "Other" covers people not
                // in the system (e.g. a relative who watched the signing).
                const OTHER = '__other';
                const staffMatch = allStaff.find((m) => m.name === form.consent_witness);
                const showOther = witnessOther || (Boolean(form.consent_witness) && !staffMatch);
                return (
                  <>
                    <Select
                      label="Witnessed by"
                      hint="Staff member who saw the signature."
                      value={staffMatch ? form.consent_witness : showOther ? OTHER : ''}
                      onChange={(e) => {
                        const v = e.target.value;
                        setWitnessOther(v === OTHER);
                        if (v !== OTHER) setForm((f) => ({ ...f, consent_witness: v }));
                      }}
                    >
                      <option value="">Choose…</option>
                      {allStaff.map((m) => <option key={m.id} value={m.name}>{m.name} ({String(m.role || '').replace(/_/g, ' ')})</option>)}
                      <option value={OTHER}>Other (not in system)</option>
                    </Select>
                    {showOther && (
                      <Input
                        label="Witness name"
                        placeholder="e.g. Aling Nena (aunt)"
                        value={form.consent_witness}
                        onChange={set('consent_witness')}
                      />
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        )}
      </div>

      {!hideClinical && <Textarea label="Other notes" rows={2} value={form.notes} onChange={set('notes')} />}
    </fieldset>
  );
}
