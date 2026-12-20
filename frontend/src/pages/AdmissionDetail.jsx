import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { Topbar } from '../components/Topbar';
import { Card } from '../components/UI/Card';
import { Button, useButtonSuccess } from '../components/UI/Button';
import { Skeleton } from '../components/UI/Skeleton';
import { Icon } from '../components/Icon';
import { Modal } from '../components/UI/Modal';
import { useToast } from '../components/UI/Toast';
import { useAuth } from '../contexts/AuthContext';
import { StatusChip } from '../components/admission/StatusChip';
import { AdmissionFields, admissionToForm, emptyAdmissionForm, formToPayload } from '../components/admission/AdmissionFields';
import { StepDelivery, StepBaby, deliveryToDraft, draftToPayload } from '../components/admission/StepDelivery';
import { StepItems } from '../components/admission/StepItems';
import { StepDischarge } from '../components/admission/StepDischarge';
import { PhilHealthClaimCard } from '../components/PhilHealthClaimCard';
import { StepNotes } from '../components/admission/StepNotes';
import { StepVitals } from '../components/admission/StepVitals';
import { StepLabor } from '../components/admission/StepLabor';
import { PartographCard } from '../components/admission/PartographCard';
import { PatientRecordCard } from '../components/admission/PatientRecordCard';
import { PatientForm } from '../components/PatientForm';
import { PrintSummary } from '../components/admission/PrintSummary';
import { ReceiptPrint } from '../components/ReceiptPrint';
import { HistoryCard } from '../components/admission/HistoryCard';
import { ChartingHistoryCard, MaternalChart } from '../components/admission/ChartingHistory';
import { RiskHeader } from '../components/admission/RiskHeader';
import { RiskAlert } from '../components/admission/RiskAlert';
import { ReferralModal } from '../components/admission/ReferralModal';
import { admissionService } from '../services/admissionService';
import { patientService } from '../services/patientService';
import { apiError } from '../services/api';
import { canEditModule } from '../lib/modules';
import { canManageAdmission, canRecordClinical, formatDateTime, referralLevelFlags, timeAgo, useClinicOptions, useWard } from '../lib/admission';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { readFormDraft, clearFormDraft, writeFormDraft } from '../hooks/useFormDraft';

const STEPS = [
  { key: 'admission', label: 'Admit' },
  { key: 'midwife-notes', label: 'Charting' },
  { key: 'delivery', label: 'Delivery' },
  { key: 'baby', label: 'Baby' },
  { key: 'discharge', label: 'Discharge' }
];
// The four charting steps were merged into one; old links still land correctly.
const LEGACY_STEP = { notes: 'midwife-notes', vitals: 'midwife-notes', labor: 'midwife-notes', items: 'midwife-notes' };

// A newborn stay has no delivery of its own — the birth record lives on the
// mother's stay — so Delivery and Baby steps are hidden and discharge is the
// baby's own discharge.
const NEWBORN_STEPS = STEPS
  .filter((s) => !['delivery', 'baby'].includes(s.key))
  .map((s) => (s.key === 'discharge' ? { ...s, label: "Baby discharge" } : s));
const stepsFor = (detail) => (detail?.admission?.stay_kind === 'newborn' ? NEWBORN_STEPS : STEPS);

function firstStep(detail) {
  const { status } = detail.admission;
  if (status === 'discharged' || status === 'referred') return 'discharge';
  if (status === 'in_labor') return 'midwife-notes';
  if (status === 'delivered') return detail.delivery?.newborns?.length ? 'midwife-notes' : 'baby';
  return 'admission';
}

// Canonical form of a delivery/baby payload for change detection. Derived or
// server-regenerated fields are normalized so they never count as an edit.
const minuteSig = (v) => (v ? new Date(v).toISOString().slice(0, 16) : v);
function canonDeliveryPayload(payload, hasDelivery) {
  const p = hasDelivery ? payload : { ...payload, delivered_at: null };
  return JSON.stringify({
    ...p,
    // Attendant names are regenerated server-side from attendant_ids — the
    // stored text is never edited directly, so it must not count as a change.
    attendant: null,
    // Checkbox fields are sets — click order must not count as an edit.
    attendant_ids: [...(p.attendant_ids || [])].map(Number).sort((a, b) => a - b),
    problems: [...(p.problems || [])].sort(),
    delivered_at: minuteSig(p.delivered_at),
    placenta_at: minuteSig(p.placenta_at),
    oxytocin_at: minuteSig(p.oxytocin_at),
    newborns: (p.newborns || []).map((b) => ({ ...b, born_at: minuteSig(b.born_at), essential_care: [...(b.essential_care || [])].sort(), size_class: null }))
  });
}
// Signature of the server state a draft was built from — stored drafts only
// win while this still matches, so a stale draft can't look "dirty" forever.
const draftSignature = (draft, hasDelivery) => canonDeliveryPayload(draftToPayload(draft), hasDelivery);

export function AdmissionDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { onOpenMenu } = useOutletContext();
  const { user } = useAuth();
  const toast = useToast();
  const { byGroup, labelFor, settings, loading: optionsLoading } = useClinicOptions();
  const { ward, reload: reloadWard } = useWard();

  const [detail, setDetail] = useState(null);
  const [missing, setMissing] = useState(false);
  const [step, setStep] = useState(null);
  const formDraftKey = `admission:${id}:form`;
  const deliveryDraftKey = `admission:${id}:delivery`;
  const [form, setForm] = useState(() => readFormDraft(formDraftKey) ?? emptyAdmissionForm);
  const [draft, setDraft] = useState(null);
  // True only when a child actually edits the delivery/baby draft — payload
  // diffs against the server snapshot false-positive on every silent refresh.
  const [draftEdited, setDraftEdited] = useState(false);
  const [saving, setSaving] = useState('');
  const [admitSaved, flashAdmitSaved] = useButtonSuccess();
  const [movingBed, setMovingBed] = useState(false);
  const [refer, setRefer] = useState({ open: false, context: '' });
  const [patientEdit, setPatientEdit] = useState({ open: false, patient: null, submitting: false }); // full patient object while the edit modal is open
  const [patientEditSubmitting, setPatientEditSubmitting] = useState(false);
  const [patientEditLoading, setPatientEditLoading] = useState(false);
  // While set, the billing receipt replaces the clinical summary as the print
  // target; afterprint restores the summary so "Print summary" still works.
  const [receiptPrint, setReceiptPrint] = useState(null);
  const dirtyRef = useRef(false);
  useEffect(() => {
    const warn = (e) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const load = useCallback(async ({ resetForms = false, first = false, silent = false } = {}) => {
    try {
      const d = await admissionService.get(id);
      setDetail(d);
      if (resetForms || first) {
        // A saved draft (unsaved edits) wins over the server snapshot.
        setForm(readFormDraft(formDraftKey) ?? admissionToForm(d.admission));
        // Same for the delivery/baby draft — but only while it is still based
        // on the current server state. A stored draft whose signature no
        // longer matches (delivery re-saved elsewhere, screening ticks) is
        // stale and would look "dirty" forever, so the fresh snapshot wins.
        const serverDraft = deliveryToDraft(d.delivery);
        const storedDelivery = readFormDraft(deliveryDraftKey);
        const hasDelivery = Boolean(d.delivery);
        serverDraft.base_sig = draftSignature(serverDraft, hasDelivery);
        const useStored = storedDelivery && (!hasDelivery || storedDelivery.base_sig === serverDraft.base_sig);
        setDraft(useStored ? storedDelivery : serverDraft);
        // A restored draft means unsaved work exists; a fresh snapshot is clean.
        setDraftEdited(Boolean(useStored));
      }
      if (first) {
        const wanted = LEGACY_STEP[searchParams.get('step')] || searchParams.get('step');
        const stepList = stepsFor(d);
        setStep(stepList.some((s) => s.key === wanted) ? wanted : firstStep(d));
      }
    } catch (err) {
      if (err?.response?.status === 404) setMissing(true);
      else if (!silent) toast.error(apiError(err, 'Could not load this stay'));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => { load({ first: true }); }, [load]);

  // Silent background refresh — stays live without touching unsaved form edits.
  useAutoRefresh(() => load({ silent: true }), 3000);

  // Persist edits only after the stay has loaded — before that the form is
  // just the empty placeholder and must not shadow the real draft/server data.
  // Must stay above the early returns below (rules of hooks).
  useEffect(() => {
    if (!detail) return;
    writeFormDraft(formDraftKey, form);
  }, [detail, form, formDraftKey]);

  // Delivery/baby edits (names, weights, care ticks) survive refresh and
  // navigation exactly like the Admit form does. Only persist once the draft
  // is actually edited — the fresh server snapshot carries an auto-filled
  // delivered_at, and persisting it made every stay look dirty on next load.
  useEffect(() => {
    if (!detail || !draft || !draftEdited) return;
    writeFormDraft(deliveryDraftKey, draft);
  }, [detail, draft, draftEdited, deliveryDraftKey]);

  if (missing) {
    return (
      <div className="h-full flex flex-col">
        <Topbar title="Not found" onMenuClick={onOpenMenu} />
        <div className="p-8 text-center text-ink-500">
          This stay could not be found. <Link to="/admissions" className="text-primary-700 font-medium">Back to Admission and Discharge</Link>
        </div>
      </div>
    );
  }
  if (!detail || !draft || optionsLoading) {
    return (
      <div className="h-full flex flex-col">
        <Topbar title="Admission" onMenuClick={onOpenMenu} />
        <div className="flex-1 overflow-y-auto p-4 md:p-8" aria-hidden="true">
          <div className="w-full max-w-5xl mx-auto space-y-4">
            <Skeleton className="h-20 rounded-xl" />
            <Skeleton className="h-10 w-80 rounded-lg" />
            <Skeleton className="h-72 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  const { admission, delivery, items, warnings } = detail;
  const isNewbornStay = admission.stay_kind === 'newborn';
  const steps = stepsFor(detail);
  const isClinical = ['clinical_consultant', 'midwife_staff'].includes(user?.role);
  const canRecord = canRecordClinical(user?.role);
  const canManage = canManageAdmission(user?.role);
  const canEdit = canRecord && (!detail.locked || isClinical);
  // Admission paperwork (fields, bed) is admission-staff work — and clinical
  // staff may update the Admit step only (clinical fields stay hidden/stripped).
  const canAdmitPaperwork = canManage || user?.role === 'clinical_staff';
  const canAdmitEdit = canAdmitPaperwork && (!detail.locked || isClinical);
  const canEditItems = canManage && (admission.status !== 'referred' || isClinical);
  const canReverse = isClinical;
  const canEditPatient = canEditModule(user, 'patients');
  const openRefer = (context = '') => setRefer({ open: true, context });

  // The Charting step in two modes: before birth it leads with the labor chart;
  // once the baby is born it becomes postpartum care — vitals first, a status
  // banner with the screening clock, then the same labor record underneath.
  function chartingStep() {
    const postpartum = Boolean(delivery?.delivered_at);
    const babyNames = (delivery?.newborns || []).map((b) => b.name).filter(Boolean);
    const screeningAt = delivery?.delivered_at ? new Date(new Date(delivery.delivered_at).getTime() + 24 * 3600e3) : null;
    const screeningOpen = screeningAt && screeningAt.getTime() <= Date.now();
    const laborSection = (
      <section>
        <h3 className="text-sm font-semibold text-ink-700 mb-2">Labor chart &amp; midwife notes</h3>
        <StepLabor admission={admission} canEdit={canEdit} onMarkInLabor={markInLabor} markingLabor={saving === 'labor'} onRefer={openRefer} hideHistory>
          <StepNotes admission={admission} canEdit={canEdit} isClinical={isClinical} userName={user?.name} hideLog bare />
        </StepLabor>
        <div className="mt-4">
          <PartographCard admissionId={admission.id} refreshKey={detail} />
        </div>
      </section>
    );
    const vitalsSection = (
      <section>
        <h3 className="text-sm font-semibold text-ink-700 mb-2">{isNewbornStay ? "Baby's vital signs" : 'Vital signs'}</h3>
        <StepVitals admission={admission} canEdit={canEdit} onRefer={openRefer} deliveredAt={delivery?.delivered_at} hideHistory isNewborn={isNewbornStay} />
      </section>
    );
    // A newborn stay charts the baby only: vitals, notes, items — no labor
    // chart, partograph or maternal postpartum fields.
    if (isNewbornStay) {
      return (
        <div className="space-y-6">
          {canRecord ? (
            <details className="group rounded-lg border border-ink-200 bg-white">
              <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-ink-700 hover:bg-ink-50 rounded-lg list-none flex items-center justify-between">
                Logbook — record new vital signs &amp; notes
                <span className="text-ink-400 group-open:rotate-180 transition-transform">▾</span>
              </summary>
              <div className="px-4 pb-4 space-y-6">
                {vitalsSection}
                <StepNotes admission={admission} canEdit={canEdit} isClinical={isClinical} userName={user?.name} hideLog bare />
                <ChartingHistoryCard admissionId={admission.id} isClinical={isClinical} refreshKey={detail} />
              </div>
            </details>
          ) : (
            <Card><p className="text-sm text-ink-600">The baby's chart — vital signs, notes, medications and supplies — is a clinical record. Consultants and the owner midwife record it.</p></Card>
          )}
          <section>
            <h3 className="text-sm font-semibold text-ink-700 mb-2">Items &amp; medications used</h3>
            <StepItems
              admission={admission} items={items} itemsTotal={detail.itemsTotal} totalStatus={detail.totalStatus} babyCount={1} babyStay bed={detail.bed} grandTotal={detail.grandTotal} packages={detail.packages} philhealthTotal={detail.philhealthTotal} byGroup={byGroup}
              canEdit={canEditItems} onChanged={() => load()}
            />
          </section>
          {!canRecord && <ChartingHistoryCard admissionId={admission.id} isClinical={isClinical} refreshKey={detail} />}
          {isClinical && (
            <section>
              <h3 className="text-sm font-semibold text-ink-700 mb-2">History of changes</h3>
              <HistoryCard admissionId={admission.id} />
            </section>
          )}
        </div>
      );
    }
    return (
      <div className="space-y-6">
        {postpartum && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <p className="font-semibold">
              Postpartum care{babyNames.length ? ` — ${babyNames.join(', ')}` : ''} born {formatDateTime(delivery.delivered_at)}
            </p>
            <p className="text-xs mt-0.5">
              Postpartum vitals every 15 minutes for the first 2 hours, then every 4 hours until 24 hours after birth.
              {' '}Newborn screening {screeningOpen ? 'can be recorded now' : `opens ${formatDateTime(screeningAt)}`} — tick it on the Baby step or at the postnatal visit.
            </p>
          </div>
        )}
        {canRecord && <MaternalChart admissionId={admission.id} refreshKey={detail} />}
        {canRecord ? (
          <>
            <details className="group rounded-lg border border-ink-200 bg-white">
              <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-ink-700 hover:bg-ink-50 rounded-lg list-none flex items-center justify-between">
                Logbook — record new vital signs &amp; labor entries
                <span className="text-ink-400 group-open:rotate-180 transition-transform">▾</span>
              </summary>
              <div className="px-4 pb-4 space-y-6">
                {postpartum ? vitalsSection : laborSection}
                {postpartum ? laborSection : vitalsSection}
                <ChartingHistoryCard admissionId={admission.id} isClinical={isClinical} refreshKey={detail} />
              </div>
            </details>
          </>
        ) : (
          <Card><p className="text-sm text-ink-600">The chart — labor notes, vital signs, medications and the partograph — is a clinical record. Consultants and the owner midwife record it.</p></Card>
        )}
        <section>
          <h3 className="text-sm font-semibold text-ink-700 mb-2">Items &amp; medications used</h3>
          <StepItems
            admission={admission} items={items} itemsTotal={detail.itemsTotal} totalStatus={detail.totalStatus} babyCount={delivery?.newborns?.length || 0} bed={detail.bed} grandTotal={detail.grandTotal} packages={detail.packages} philhealthTotal={detail.philhealthTotal} byGroup={byGroup}
            canEdit={canEditItems} onChanged={() => load()}
          />
        </section>
        {!canRecord && <ChartingHistoryCard admissionId={admission.id} isClinical={isClinical} refreshKey={detail} />}
        {isClinical && (
          <section>
            <h3 className="text-sm font-semibold text-ink-700 mb-2">History of changes</h3>
            <HistoryCard admissionId={admission.id} />
          </section>
        )}
      </div>
    );
  }

  async function openPatientEdit() {
    setPatientEditLoading(true);
    try {
      const p = await patientService.get(admission.patient_id);
      setPatientEdit({ open: true, patient: p, submitting: false });
    } catch (err) {
      toast.error(apiError(err, 'Could not load patient profile'));
    } finally {
      setPatientEditLoading(false);
    }
  }

  async function handlePatientEdit(payload) {
    setPatientEdit((s) => ({ ...s, submitting: true }));
    try {
      await patientService.update(admission.patient_id, payload);
      toast.success('Patient updated');
      setPatientEdit({ open: false, patient: null, submitting: false });
      load();
    } catch (err) {
      setPatientEdit((s) => ({ ...s, submitting: false }));
      toast.error(apiError(err, 'Update failed'));
      throw err;
    }
  }

  // Unsaved changes on the Admit form or the delivery/baby draft: warn before leaving the step or the page.
  const savedForm = JSON.stringify(formToPayload(admissionToForm(admission)));
  const admitDirty = canAdmitEdit && JSON.stringify(formToPayload(form)) !== savedForm;
  // Delivery/baby edits are tracked by an explicit flag set only when a step
  // component changes the draft — never by diffing against server data, which
  // regenerates fields on every silent refresh and caused phantom prompts.
  const deliveryDirty = canEdit && draftEdited;
  // Wraps setDraft for the step components: flags an edit only when the
  // canonical payload actually changes (no-op updates stay clean).
  const canonDraft = (d) => canonDeliveryPayload(draftToPayload(d), Boolean(delivery));
  const setDraftTracked = (updater) => setDraft((prev) => {
    const next = typeof updater === 'function' ? updater(prev) : updater;
    if (prev && next !== prev && canonDraft(next) !== canonDraft(prev)) {
      queueMicrotask(() => setDraftEdited(true));
    }
    return next;
  });
  const dirty = admitDirty || deliveryDirty;
  dirtyRef.current = dirty;
  const goToStep = async (key) => {
    if (key === step) return;
    if (deliveryDirty && !window.confirm('Delivery and baby details have unsaved changes. They are kept as a draft, but the record is not updated until you save. Leave this step anyway?')) return;
    if (admitDirty) {
      await run('admission', () => admissionService.update(id, formToPayload(form)), null, formDraftKey);
      reloadWard();
    }
    setStep(key);
  };

  // Gestational age at delivery: prefer the server-computed value, else estimate
  // from the pregnancy EDD (LMP + 280 fallback) and the birth time on the draft.
  const gaDays = delivery?.gestational_age_days ?? (() => {
    const p = detail.pregnancy;
    const due = p?.edd ? new Date(p.edd) : p?.lmp ? new Date(new Date(p.lmp).getTime() + 280 * 864e5) : null;
    const del = draft?.delivered_at ? new Date(draft.delivered_at) : delivery?.delivered_at ? new Date(delivery.delivered_at) : null;
    if (!due || !del || Number.isNaN(+due) || Number.isNaN(+del)) return null;
    return Math.round(280 - (+due - +del) / 864e5);
  })();

  // A check mark means the required data for that step is in. An amber "!" means it has a warning.
  const progress = detail.progress || {};
  const babies = delivery?.newborns?.length || 0;
  const done = {
    admission: Boolean(admission.chief_complaint) && (admission.consent_signed || detail.record === null),
    'midwife-notes': !['in_labor', 'delivered', 'discharged'].includes(admission.status) ||
      progress.notes > 0 || progress.completeVitals > 0 || progress.labor > 0 ||
      admission.status === 'referred' || items.some((it) => !it.voided_at),
    discharge: ['discharged', 'referred'].includes(admission.status)
  };
  const warn = {
    admission: !admission.consent_signed || Boolean(referralLevelFlags(admission.risk_flags).length && !admission.risk_ack_reason),
    'midwife-notes': Boolean(detail.totalStatus?.incomplete),
    discharge: Boolean(referralLevelFlags(admission.risk_flags).length && !admission.risk_ack_reason)
  };

  async function run(name, fn, successMessage, draftKeyToClear) {
    setSaving(name);
    try {
      const res = await fn();
      if (successMessage) toast.success(successMessage);
      if (draftKeyToClear) clearFormDraft(draftKeyToClear);
      await load({ resetForms: true });
      return res;
    } catch (err) {
      toast.error(apiError(err, 'Could not save. Please try again.'));
      return null;
    } finally {
      setSaving('');
    }
  }

  const saveAdmission = async () => {
    const res = await run('admission', () => admissionService.update(id, formToPayload(form)), 'Admission details saved', formDraftKey);
    if (res) flashAdmitSaved();
    reloadWard();
    return res;
  };
  // Picking a bed saves immediately — it is a one-field change, so there is
  // no reason to wait for the whole Admit form's "Save changes".
  const moveBed = async (n) => {
    if (movingBed || Number(n) === Number(form.bed_number)) return;
    const previous = form.bed_number;
    setForm((f) => ({ ...f, bed_number: n }));
    setMovingBed(true);
    try {
      await admissionService.update(id, { bed_number: n });
      toast.success(`Moved to Bed ${n}`);
      await load({ resetForms: false });
      reloadWard();
    } catch (err) {
      setForm((f) => ({ ...f, bed_number: previous }));
      toast.error(apiError(err, 'Could not move the bed'));
      reloadWard();
    } finally {
      setMovingBed(false);
    }
  };
  const markInLabor = () => run('labor', () => admissionService.markInLabor(id), 'Marked as in labor');
  const saveDelivery = async () => {
    if (!draft.delivered_at) return toast.error('Please enter the date and time of birth.');
    const missingSex = draft.newborns.findIndex((b) => b.birth_status !== 'stillbirth' && !b.sex && (b.name || b.weight_kg !== '' || b.apgar_5 !== ''));
    const sexNote = missingSex >= 0
      ? ` Note: ${draft.newborns.length > 1 ? `baby ${missingSex + 1}` : 'the baby'}'s sex is still blank — needed for the birth report.`
      : '';
    if (!draft.saved) {
      const labor = await admissionService.labor(id).catch(() => []);
      if (!labor.length && !window.confirm('No labor entries recorded yet. Continue anyway?')) return null;
    }
    const res = await run('delivery', () => admissionService.saveDelivery(id, draftToPayload(draft, gaDays)), `Delivery saved. The pregnancy was marked as completed.${sexNote}`, deliveryDraftKey);
    if (res?.screeningDeferred) {
      toast.warning('Saved — but newborn screening was left unticked: it can only be recorded 24 hours after birth.');
    }
    if (res?.referralPrompt?.length && window.confirm(`Needs attention: ${res.referralPrompt.join(', ')}.\n\nCreate a referral now?`)) {
      openRefer(`Delivery: ${res.referralPrompt.join(', ')}`);
    }
    return res;
  };

  // Print the billing receipt for the stay's transaction instead of the
  // clinical summary; the summary comes back on afterprint.
  function handlePrintReceipt() {
    const tx = detail?.transaction;
    if (!tx) return;
    const a = detail.admission;
    const r = detail.record || {};
    setReceiptPrint({
      transaction: tx,
      patient: {
        first_name: a.first_name,
        last_name: a.last_name,
        date_of_birth: r.birth_date,
        age: r.age,
        sex: r.sex
      },
      admission: { ...a, discharged_at: detail.discharge?.discharged_at },
      settings
    });
    const restore = () => {
      setReceiptPrint(null);
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    setTimeout(() => window.print(), 80);
  }

  return (
    <div className="h-full flex flex-col">
      <div className="print:hidden flex-shrink-0">
        <Topbar
          title={`${admission.first_name} ${admission.last_name}`}
          subtitle={`${admission.bed_number ? `Bed ${admission.bed_number} · ` : ''}Admitted ${formatDateTime(admission.admitted_at)} · ${timeAgo(admission.admitted_at)}`}
          onMenuClick={onOpenMenu}
          right={<StatusChip status={admission.status} className="!text-sm !px-3 !py-1" />}
        />
      </div>

      <div className="print:hidden flex-1 overflow-y-auto pt-3 md:pt-6 pb-6 md:pb-10">
        <div className="w-full px-4 md:px-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button size="sm" variant="secondary" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/admissions'))}>
              <Icon.Chevron width={16} height={16} className="rotate-180" /> Back to ward
            </Button>
            <Button size="sm" variant="secondary" onClick={() => navigate(`/patients/${admission.patient_id}`)}>Open patient profile</Button>
          </div>
          <RiskHeader
            admission={admission} record={detail.record} labelFor={labelFor} canRecord={canRecord} canReverse={canReverse}
            onRefer={openRefer} onChanged={() => load({ resetForms: true })}
          />

          {admission.stay_kind === 'newborn' && (
            <div className="rounded-lg border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-900">
              <p className="font-semibold">Newborn stay — baby rooming in at the clinic</p>
              <p className="text-xs mt-0.5">
                This admission charts the baby's care only — no ward bed needed, the baby bed is beside the mother.
                {admission.mother_admission_id && (
                  <button type="button" className="font-medium underline hover:text-violet-700" onClick={() => navigate(`/admissions/${admission.mother_admission_id}`)}>
                    Open the mother's stay
                  </button>
                )}
                {' '}— discharge this stay separately when the baby goes home.
              </p>
            </div>
          )}
          {warnings.map((w) => (
            <div key={w.code} className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 flex gap-2.5">
              <span className="font-bold">!</span>
              <span>{w.message}</span>
            </div>
          ))}
          {detail.locked && !isClinical && (
            <div className="rounded-lg border border-ink-200 bg-ink-50 px-3.5 py-2.5 text-sm text-ink-700">
              This stay is closed. Only a consultant or the owner midwife can change it.
            </div>
          )}
          {!canAdmitEdit && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-sm text-sky-900">
              You can look at this stay. Consultants, the owner midwife and admission staff update it.
            </div>
          )}

          <nav aria-label="Steps" className="rounded-2xl bg-ink-100/70 p-1.5 sm:p-2">
            <div className="flex gap-1 sm:gap-1.5 overflow-x-auto px-1.5 pt-2">
              {steps.map((s) => {
                const active = step === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => goToStep(s.key)}
                    aria-current={active ? 'step' : undefined}
                    className={`relative flex-1 min-w-[4rem] sm:min-w-[5.25rem] rounded-xl px-3 py-2.5 sm:py-3 text-xs sm:text-sm font-semibold whitespace-nowrap transition-all duration-200 ease-out hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.96] ${
                      active
                        ? 'bg-primary-600 text-white shadow-md shadow-primary-600/30'
                        : done[s.key]
                          ? 'text-emerald-700 hover:bg-emerald-50'
                          : 'text-ink-600 hover:bg-white hover:text-ink-900 hover:shadow-sm'
                    }`}
                  >
                    {s.label}
                    {(warn[s.key] || done[s.key]) && !active && (
                      <span
                        className={`absolute -top-1.5 -right-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[11px] font-bold text-white shadow ${
                          warn[s.key] ? 'bg-amber-400' : 'bg-emerald-500'
                        }`}
                      >
                        {warn[s.key] ? '!' : <Icon.Check width={10} height={10} strokeWidth={3} />}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </nav>

          {step === 'admission' && (
            <Card>
              <h3 className="text-base sm:text-lg font-semibold text-ink-900 mb-4">Admission and Discharge Record</h3>
              {detail.record && (
                <div className="mb-5">
                  <PatientRecordCard
                    record={detail.record}
                    pregnancy={detail.pregnancy}
                    onEdit={canEditPatient ? openPatientEdit : undefined}
                  />
                </div>
              )}
              <div className="mb-5">
                <RiskAlert
                  flags={form.risk_flags} admission={admission} labelFor={labelFor} canRecord={canEdit}
                  onRefer={openRefer} onChanged={() => load({ resetForms: false })}
                />
              </div>
              <AdmissionFields
                form={form} setForm={setForm} byGroup={byGroup} disabled={!canAdmitEdit}
                ward={detail.locked ? null : ward} currentAdmissionId={admission.id}
                hideBed={admission.stay_kind === 'newborn'}
                hideInternalExam={admission.stay_kind === 'newborn'}
                isNewborn={admission.stay_kind === 'newborn'}
                birth={detail.birth}
                hideClinical={user?.role === 'clinical_staff'}
                onBedChange={canAdmitEdit ? moveBed : undefined}
                bedBusy={movingBed}
              />
              {canAdmitEdit && (
                <div className="mt-5 flex justify-end">
                  <Button onClick={saveAdmission} loading={saving === 'admission'} success={admitSaved}>Save changes</Button>
                </div>
              )}
            </Card>
          )}
          {step === 'midwife-notes' && chartingStep()}
          {step === 'delivery' && (
            <StepDelivery
              draft={draft} setDraft={setDraftTracked} byGroup={byGroup}
              canEdit={canEdit} saving={saving === 'delivery'} onSave={saveDelivery} onRefer={canRecord ? openRefer : undefined} unsaved={deliveryDirty}
            />
          )}
          {step === 'baby' && (
            <StepBaby draft={draft} setDraft={setDraftTracked} byGroup={byGroup} canEdit={canEdit} saving={saving === 'delivery'} onSave={saveDelivery} record={detail.record} onRefer={canRecord ? openRefer : undefined} multiplePregnancy={(admission.risk_flags || []).includes('multiple_pregnancy')} gestationalAgeDays={gaDays} unsaved={deliveryDirty} />
          )}
          {step === 'discharge' && (
            <div className="space-y-6">
              <StepDischarge
                detail={detail} byGroup={byGroup} labelFor={labelFor} canEdit={canEdit} isClinical={isClinical}
                onChanged={() => load({ resetForms: true })} onPrint={() => window.print()}
                onPrintReceipt={handlePrintReceipt}
              />
              <PhilHealthClaimCard admissionId={admission.id} canEdit={isClinical} />
            </div>
          )}

          <div className="flex justify-between pt-2">
            <Button variant="ghost" disabled={step === steps[0].key} onClick={() => goToStep(steps[Math.max(0, steps.findIndex((s) => s.key === step) - 1)].key)}>Back</Button>
            <Button variant="ghost" disabled={step === steps[steps.length - 1].key} onClick={() => goToStep(steps[Math.min(steps.length - 1, steps.findIndex((s) => s.key === step) + 1)].key)}>Next</Button>
          </div>
        </div>
      </div>

      <ReferralModal
        open={refer.open} onClose={() => setRefer({ open: false, context: '' })} admission={admission}
        context={refer.context} riskLabels={(admission.risk_flags || []).map((c) => labelFor('risk_flag', c))}
        onReferred={() => load({ resetForms: true }).then(() => setStep('discharge'))}
      />
      {receiptPrint ? <ReceiptPrint {...receiptPrint} /> : <PrintSummary detail={detail} labelFor={labelFor} />}

      <Modal
        open={patientEdit.open}
        onClose={() => setPatientEdit({ open: false, patient: null, submitting: false })}
        title="Edit patient"
        size="xl"
      >
        {patientEdit.patient && (
          <PatientForm
            initial={patientEdit.patient}
            onSubmit={handlePatientEdit}
            submitting={patientEdit.submitting}
            onCancel={() => setPatientEdit({ open: false, patient: null, submitting: false })}
          />
        )}
      </Modal>
    </div>
  );
}
