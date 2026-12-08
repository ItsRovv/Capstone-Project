import { useEffect, useState } from 'react';
import { Input, Select, Textarea } from '../UI/Input';
import { admissionService } from '../../services/admissionService';
import { BedPicker } from './BedPicker';
import { REFERRAL_LEVEL_FLAGS } from '../../lib/admission';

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
  internal_exam: null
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
    internal_exam: a.internal_exam || null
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
      if (!ie || !ie.ie_done) return null;
      const cleanIe = {};
      for (const [k, v] of Object.entries(ie)) {
        const t = String(v ?? '').trim();
        if (t !== '') cleanIe[k] = k === 'ie_dilation' || k === 'ie_effacement' ? Number(t) : t;
      }
      return Object.keys(cleanIe).length ? cleanIe : null;
    })()
  };
}

export function AdmissionFields({ form, setForm, byGroup, ward, currentAdmissionId, disabled = false, hideClinical = false, hideBed = false, onBedChange, bedBusy = false }) {
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const ie = form.internal_exam || {};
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

      <div className="grid sm:grid-cols-2 gap-3">
        <Select
          label="Type of admission"
          hint="Filled in from her records. You can change it."
          value={form.admission_type}
          onChange={set('admission_type')}
        >
          <option value="">Choose…</option>
          {ADMISSION_TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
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

      {!hideClinical && (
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
              <div className="border-t border-ink-100 pt-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-500 mb-1.5">Internal examination</p>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <Select label="Exam done" value={ie.ie_done || ''} onChange={setIe('ie_done')}>
                    <option value="">Not assessed</option>
                    <option value="Y">Yes</option>
                    <option value="N">No</option>
                  </Select>
                  {ie.ie_done === 'Y' && (
                    <>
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
                    </>
                  )}
                </div>
              </div>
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

      {!hideClinical && flags.length > 0 && (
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
            <span className="block text-xs text-ink-500">By the patient or her guardian before treatment.</span>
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
                {CONSENT_SIGNERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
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
