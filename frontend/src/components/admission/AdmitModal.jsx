import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Modal } from '../UI/Modal';
import { Button } from '../UI/Button';
import { Input } from '../UI/Input';
import { Spinner } from '../UI/Spinner';
import { useToast } from '../UI/Toast';
import { AdmissionFields, emptyAdmissionForm, formToPayload } from './AdmissionFields';
import { BedPicker } from './BedPicker';
import { PatientRecordCard } from './PatientRecordCard';
import { admissionService } from '../../services/admissionService';
import { patientService } from '../../services/patientService';
import { apiError } from '../../services/api';
import { formatDay, useWard } from '../../lib/admission';
import { readFormDraft, writeFormDraft, clearFormDraft } from '../../hooks/useFormDraft';

const ADMIT_DRAFT_KEY = 'admit:active';
const ADMIT_STEPS = ['Patient', 'Bed', 'Details'];

function PatientPicker({ onPick }) {
  // Plain state — the picker search starts fresh every time the modal opens.
  const [search, setSearch] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await patientService.list(search, { page: 1, limit: 8 });
        setResults(res.data || []);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  return (
    <div className="space-y-3">
      <Input label="Find the patient" placeholder="Type a name or phone number" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
      {loading ? (
        <div className="flex justify-center py-6"><Spinner /></div>
      ) : results.length === 0 ? (
        <p className="text-sm text-ink-500 py-4 text-center">
          No patient found. Register her first on the Patients page, then come back here.
        </p>
      ) : (
        <ul className="divide-y divide-ink-100 rounded-lg border border-ink-200 overflow-hidden">
          {results.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onPick(p)} className="w-full text-left px-3 py-2.5 hover:bg-primary-50/60 transition-colors">
                <p className="font-medium text-ink-900">{p.first_name} {p.last_name}</p>
                <p className="text-xs text-ink-500">{[p.age && `${p.age} y/o`, p.contact_number].filter(Boolean).join(' · ') || 'No details yet'}</p>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Admit a patient. Pass `patient` to skip the search step (from a profile or row).
 */
export function AdmitModal({ open, onClose, patient: initialPatient, byGroup, initialBed }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [patient, setPatient] = useState(initialPatient || null);
  const [step, setStep] = useState(initialPatient ? 'bed' : 'patient');
  const [bedChosen, setBedChosen] = useState(false);
  const [prefill, setPrefill] = useState(null);
  const [form, setForm] = useState(emptyAdmissionForm);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const { ward, reload: reloadWard } = useWard();

  useEffect(() => {
    if (open) {
      const draft = initialPatient ? null : readFormDraft(ADMIT_DRAFT_KEY);
      setPatient(draft?.patient || initialPatient || null);
      setStep(draft?.patient || initialPatient ? 'bed' : 'patient');
      setBedChosen(Boolean(draft?.form?.bed_number) || Boolean(initialBed));
      setPrefill(null);
      setForm(draft?.form || emptyAdmissionForm);
      reloadWard();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPatient]);

  // Persist the in-progress admission so a reload doesn't lose it.
  useEffect(() => {
    if (!open) return;
    writeFormDraft(ADMIT_DRAFT_KEY, { patient, form });
  }, [open, patient, form]);

  // Pre-select the bed that was clicked, or the first free one — until the
  // user makes an explicit choice (including "no bed").
  useEffect(() => {
    if (!open || !ward || bedChosen) return;
    setForm((f) => (f.bed_number !== '' ? f : { ...f, bed_number: initialBed && ward.freeBeds.includes(initialBed) ? initialBed : ward.freeBeds[0] ?? '' }));
  }, [open, ward, initialBed, bedChosen]);

  useEffect(() => {
    if (!open || !patient) return undefined;
    let cancelled = false;
    setLoading(true);
    admissionService.prefill(patient.id)
      .then((info) => {
        if (cancelled) return;
        setPrefill(info);
        setForm((f) => ({
          ...f,
          chief_complaint: f.chief_complaint || info.latestConsultation?.chief_complaint || '',
          admission_type: f.admission_type || info.suggestedAdmissionType || '',
          // Member PIN saved on the patient profile carries into the admission.
          philhealth_pin: f.philhealth_pin || info.record?.philhealth_pin || '',
          // Warning signs auto-checked from her records — staff can still untick.
          risk_flags: [...new Set([...(f.risk_flags || []), ...(info.suggestedRiskFlags || [])])]
        }));
      })
      .catch((err) => !cancelled && toast.error(apiError(err, 'Could not load the patient details')))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, patient?.id]);

  async function submit() {
    setSaving(true);
    try {
      const res = await admissionService.admit({ patient_id: patient.id, ...formToPayload(form) });
      clearFormDraft(ADMIT_DRAFT_KEY);
      toast.success(`${patient.first_name} ${patient.last_name} is now admitted`);
      onClose();
      navigate(`/admissions/${res.id}`);
    } catch (err) {
      const existing = err?.response?.data?.admissionId;
      if (err?.response?.data?.code === 'BED_TAKEN') {
        toast.error(apiError(err));
        setForm((f) => ({ ...f, bed_number: '' }));
        reloadWard();
      } else if (existing) {
        toast.error(apiError(err));
        onClose();
        navigate(`/admissions/${existing}`);
      } else {
        toast.error(apiError(err, 'Could not admit the patient'));
      }
    } finally {
      setSaving(false);
    }
  }

  const alreadyAdmitted = prefill?.activeAdmissionId;

  // Closing without admitting discards the draft — it exists only to survive
  // a page reload, not to resume an admission the user walked away from.
  const handleClose = () => {
    clearFormDraft(ADMIT_DRAFT_KEY);
    onClose();
  };

  const stepIndex = ADMIT_STEPS.indexOf(step === 'bed' && !patient ? 'patient' : step);

  return (
    <Modal
      open={open}
      onClose={handleClose}
      size="lg"
      title={patient && step !== 'patient' ? `Admit ${patient.first_name} ${patient.last_name}` : 'Admit a patient'}
      footer={
        step === 'patient' ? (
          <Button variant="secondary" onClick={handleClose}>Cancel</Button>
        ) : step === 'bed' ? (
          <>
            {!initialPatient && <Button variant="ghost" onClick={() => setStep('patient')}>Back</Button>}
            <Button variant="secondary" onClick={handleClose}>Cancel</Button>
            <Button onClick={() => setStep('details')} disabled={!ward || ward.freeBeds.length === 0}>Continue</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setStep('bed')}>Back</Button>
            {!initialPatient && <Button variant="ghost" onClick={() => { setPatient(null); setPrefill(null); setStep('patient'); }}>Choose someone else</Button>}
            <Button variant="secondary" onClick={handleClose}>Cancel</Button>
            <Button onClick={submit} loading={saving} disabled={loading || Boolean(alreadyAdmitted) || !ward || (!bedChosen && form.bed_number === '')}>Admit patient</Button>
          </>
        )
      }
    >
      <div className="flex items-center gap-1.5 mb-4">
        {ADMIT_STEPS.map((label, i) => (
          <div key={label} className="flex items-center gap-1.5">
            <span className={`flex items-center justify-center w-5 h-5 rounded-full text-[11px] font-bold ${
              i < stepIndex ? 'bg-emerald-100 text-emerald-700' : i === stepIndex ? 'bg-primary-600 text-white' : 'bg-ink-100 text-ink-400'
            }`}>
              {i < stepIndex ? '✓' : i + 1}
            </span>
            <span className={`text-xs font-medium ${i === stepIndex ? 'text-ink-900' : 'text-ink-400'}`}>{label}</span>
            {i < ADMIT_STEPS.length - 1 && <span className="w-4 h-px bg-ink-200 mx-1" />}
          </div>
        ))}
      </div>

      {step === 'patient' && <PatientPicker onPick={(p) => { setPatient(p); setStep('bed'); }} />}

      {step === 'bed' && (
        <div className="space-y-3">
          {ward ? (
            <>
              <BedPicker ward={ward} value={form.bed_number} onChange={(n) => { setBedChosen(true); setForm((f) => ({ ...f, bed_number: n })); }} />
              {ward.freeBeds.length === 0 && (
                <p className="text-sm font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
                  The {ward.name.toLowerCase()} is full — discharge a patient before admitting another.
                </p>
              )}
            </>
          ) : (
            <div className="flex justify-center py-8"><Spinner /></div>
          )}
        </div>
      )}

      {step === 'details' && (loading ? (
        <div className="flex justify-center py-10"><Spinner size="lg" /></div>
      ) : (
        <div className="space-y-5">
          {alreadyAdmitted && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
              This patient is already admitted.{' '}
              <Link to={`/admissions/${alreadyAdmitted}`} onClick={handleClose} className="font-semibold underline">Open the current stay</Link>
            </div>
          )}
          {prefill?.record && <PatientRecordCard record={prefill.record} pregnancy={prefill.pregnancy} />}
          {prefill?.record && (prefill.record.allergies || prefill.record.medications || prefill.record.illnesses) && (
            <div className="rounded-lg border border-red-200 bg-red-50/60 px-3 py-2.5 text-sm space-y-1">
              <p className="font-semibold text-red-800 text-xs uppercase tracking-wider">Safety alerts — from her profile</p>
              {prefill.record.allergies && <p className="text-red-800"><span className="font-medium">Allergies:</span> {prefill.record.allergies}</p>}
              {prefill.record.medications && <p className="text-ink-700"><span className="font-medium">Current medications:</span> {prefill.record.medications}</p>}
              {prefill.record.illnesses && <p className="text-ink-700"><span className="font-medium">Past/present illness:</span> {prefill.record.illnesses}</p>}
              <p className="text-xs text-ink-500">Check before giving any medication or item. <Link to={`/patients/${patient.id}`} onClick={handleClose} className="text-primary-700 underline">Edit profile</Link></p>
            </div>
          )}
          {prefill?.suggestedRiskFlags?.length > 0 && (
            <p className="text-xs text-ink-500 -mt-2">
              {prefill.suggestedRiskFlags.length} warning sign{prefill.suggestedRiskFlags.length > 1 ? 's' : ''} auto-checked below from her records — review and untick if not applicable.
            </p>
          )}
          {prefill && (prefill.pregnancy || prefill.latestConsultation) && (
            <div className="rounded-lg border border-primary-100 bg-primary-50/50 px-3 py-2.5 text-sm text-ink-700">
              <p className="font-medium text-primary-800 mb-1">Already on file</p>
              <ul className="space-y-0.5 text-xs sm:text-sm">
                {prefill.pregnancy && (
                  <li>
                    Pregnancy: {[prefill.pregnancy.gp && `G/P ${prefill.pregnancy.gp}`, prefill.pregnancy.weeks && `${prefill.pregnancy.weeks} weeks`, prefill.pregnancy.edd && `due ${formatDay(prefill.pregnancy.edd)}`].filter(Boolean).join(' · ') || 'recorded'}
                  </li>
                )}
                {prefill.latestConsultation && <li>Last check-up: {formatDay(prefill.latestConsultation.visit_date)}</li>}
                {prefill.latestConsultation?.delivery_location?.toUpperCase() === 'JLMC' && <li className="font-medium text-emerald-700">Planned to deliver at JLMC</li>}
                {prefill.patient.allergies && <li className="text-red-700">Allergies: {prefill.patient.allergies}</li>}
              </ul>
            </div>
          )}
          {!form.bed_number && (
            <p className="text-sm font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
              No bed is selected — go back and pick one. Every mother admitted needs a ward bed.
            </p>
          )}
          <AdmissionFields form={form} setForm={setForm} byGroup={byGroup} ward={ward} disabled={Boolean(alreadyAdmitted)} hideBed />
        </div>
      ))}
    </Modal>
  );
}
