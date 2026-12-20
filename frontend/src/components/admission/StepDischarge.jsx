import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDraftState, clearFormDraft } from '../../hooks/useFormDraft';
import { Card } from '../UI/Card';
import { Button } from '../UI/Button';
import { HoldButton } from '../UI/HoldButton';
import { LiquidCheck } from '../UI/LiquidCheck';
import { Modal } from '../UI/Modal';
import { Badge } from '../UI/Badge';
import { Input, Textarea, Select } from '../UI/Input';
import { Icon } from '../Icon';
import { useToast } from '../UI/Toast';
import { FollowupDoneModal } from './FollowupDoneModal';
import { admissionService } from '../../services/admissionService';
import { apiError } from '../../services/api';
import { followupState, formatDateTime, formatDay, fromLocalInput, peso, referralLevelFlags, toLocalInput } from '../../lib/admission';

function Row({ label, value }) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-ink-400">{label}</p>
      <p className="text-sm text-ink-900 mt-0.5 whitespace-pre-line break-words">{value || '—'}</p>
    </div>
  );
}

function ChecklistItem({ ok, label, detail }) {
  return (
    <li className="flex items-start gap-2.5 text-sm">
      <span className={`mt-0.5 inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-xs ${ok ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
        {ok ? '✓' : '!'}
      </span>
      <span className="text-ink-700">
        {label}
        {detail && <span className="block text-xs text-ink-500">{detail}</span>}
      </span>
    </li>
  );
}

// Reasons for leaving that cannot go through the normal checklist (same list as the server).
const INSTRUCTIONS_TEMPLATE = [
  'Medicines: ',
  'Rest: rest well and avoid heavy work for the first weeks.',
  'Warning signs: heavy bleeding, fever, severe belly pain, foul-smelling discharge, trouble breathing, or a baby who feeds poorly. Come back or go to a hospital right away.',
  'Come back for the check-up on the date below.'
].join('\n');

// Newborn discharge counseling (DOH newborn care / EINC): warmth, feeding,
// cord care and neonatal danger signs — not the mother's postpartum advice.
const NEWBORN_INSTRUCTIONS_TEMPLATE = [
  'Medicines: ',
  'Keep the baby warm and dry. Feed on demand — breast milk only for the first 6 months.',
  'Cord care: keep the cord stump clean and dry. Do not apply anything to it.',
  'Warning signs: poor feeding, very sleepy or hard to wake, fast or slow breathing, fever or feels cold to touch, convulsions, vomiting everything, yellow on the palms or soles, or fewer wet diapers. Come back or go to a hospital right away.',
  'Come back for the check-up on the date below.'
].join('\n');

const CHECKLIST_EXEMPT = ['transferred', 'hama', 'absconded', 'expired'];

// The "RESULTS" box at the bottom of the paper form. Radio groups; clicking a chosen
// option again clears it. The death-time and autopsy choices only appear with "died".
function ResultsPicker({ value, onChange }) {
  const pick = (codes, code) =>
    onChange(value.filter((c) => !codes.includes(c)).concat(value.includes(code) ? [] : [code]));
  const group = (title, options) => (
    <div>
      <p className="text-xs font-semibold text-ink-500 uppercase tracking-wider mb-1.5">{title}</p>
      <div className="flex flex-wrap gap-x-5 gap-y-1.5">
        {options.map(([code, label]) => (
          <label key={code} className="flex items-center gap-2 text-sm text-ink-800 cursor-pointer">
            <input
              type="radio"
              className="h-4 w-4 border-ink-300 text-primary-600"
              checked={value.includes(code)}
              onChange={() => {}}
              onClick={() => pick(options.map((o) => o[0]), code)}
            />
            {label}
          </label>
        ))}
      </div>
    </div>
  );
  const died = value.includes('died');
  return (
    <div>
      <p className="text-sm font-medium text-ink-700 mb-2">Results</p>
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-3">
        {group('Result', [['recovered', 'Recovered'], ['died', 'Died']])}
        {group('Condition on leaving', [['improved', 'Improved'], ['unimproved', 'Unimproved']])}
        {died && group('Time of death', [['died_24h', 'Within 24 hours'], ['died_48h', 'Within 48 hours']])}
        {died && group('Autopsy', [['autopsy', 'Autopsy'], ['no_autopsy', 'No autopsy']])}
      </div>
    </div>
  );
}

function localChecklistStatus(definition, checklist, hasDelivery) {
  const items = checklist.items || {};
  const required = (definition?.items || []).filter((i) => hasDelivery || !i.requiresDelivery);
  const missing = required.filter((i) => items[i.code] !== true).map((i) => i.code);
  return { complete: missing.length === 0, missing, dangerPresent: checklist.danger_signs || [] };
}

// Pre-discharge checklist: every box must be ticked, and any danger sign means refer, not discharge.
function PreDischargeChecklist({ admission, definition, value, hasDelivery, canEdit, onSave }) {
  const items = value.items || {};
  const signs = value.danger_signs || [];
  const status = localChecklistStatus(definition, value, hasDelivery);
  const toggleItem = (code) => onSave({ items: { ...items, [code]: !items[code] }, danger_signs: signs });
  const toggleSign = (code) => onSave({
    items,
    danger_signs: signs.includes(code) ? signs.filter((c) => c !== code) : [...signs, code]
  });
  return (
    <Card>
      <h3 className="text-base sm:text-lg font-semibold text-ink-900">Pre-discharge checklist</h3>
      <p className="text-sm text-ink-500 mb-4">
        Reminder to the midwife: tick each box once it is done, within 24 hours and before discharge.
        {!hasDelivery && ' No delivery was recorded, so only the danger-sign check is needed.'}
      </p>
      <fieldset disabled={!canEdit} className="space-y-2.5">
        {(definition?.items || []).filter((i) => hasDelivery || !i.requiresDelivery).map((i) => (
          <div key={i.code}>
            <label className={`group flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm cursor-pointer ${items[i.code] ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-ink-200 bg-white text-ink-700'}`}>
              <LiquidCheck className="mt-0.5" checked={Boolean(items[i.code])} onChange={() => toggleItem(i.code)} />
              <span>{i.label}</span>
            </label>
            {i.code === 'danger_signs_checked' && (
              <div className="mt-2 space-y-1.5">
                <p className="text-xs font-medium text-ink-600">{items.danger_signs_checked ? 'Tick any danger sign that is present:' : 'Tick "Observed for danger signs" first, then mark any sign you found.'}</p>
                <div className={`space-y-1.5 ${items.danger_signs_checked ? '' : 'opacity-50 pointer-events-none'}`} aria-disabled={!items.danger_signs_checked}>
                  {(definition?.dangerSigns || []).map((d) => (
                    <label key={d.code} className={`group flex items-start gap-2.5 rounded-lg border px-3 py-1.5 text-sm cursor-pointer ${signs.includes(d.code) ? 'border-red-300 bg-red-50 text-red-900' : 'border-ink-200 bg-white text-ink-700'}`}>
                      <LiquidCheck className="mt-0.5" tone="danger" checked={signs.includes(d.code)} onChange={() => toggleSign(d.code)} />
                      <span>{d.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </fieldset>
      {status.dangerPresent.length > 0 ? (
        <div className="mt-4 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm text-red-900">
          <span className="font-semibold">Refer to the hospital immediately.</span> A danger sign is present, so {admission.first_name} should not be discharged home. Use "Refer to a hospital" below.
        </div>
      ) : !status.complete ? (
        <p className="mt-4 text-sm text-amber-800">{status.missing.length} item{status.missing.length === 1 ? '' : 's'} left before discharge.</p>
      ) : (
        <p className="mt-4 text-sm text-emerald-700 font-medium">Checklist complete.</p>
      )}
    </Card>
  );
}

function careOf(baby) {
  const c = baby?.essential_care;
  if (Array.isArray(c)) return c;
  try { return JSON.parse(c || '[]'); } catch { return []; }
}

// Heel-prick newborn screening is collected 24 hours after birth — record it
// here at discharge when the baby is old enough. Saves immediately per baby.
function NewbornScreeningCard({ admission, delivery, canEdit, onChanged }) {
  const toast = useToast();
  const [saving, setSaving] = useState(null);
  const [overrides, setOverrides] = useState({});
  const babies = (delivery?.newborns || []).filter((b) => !b.birth_status || b.birth_status === 'live');
  if (babies.length === 0) return null;

  async function toggle(baby) {
    const care = overrides[baby.id] ?? careOf(baby);
    const done = care.includes('newborn_screening');
    const next = done ? care.filter((c) => c !== 'newborn_screening') : [...care, 'newborn_screening'];
    setSaving(baby.id);
    try {
      await admissionService.updateNewbornCare(admission.id, baby.id, next);
      setOverrides((o) => ({ ...o, [baby.id]: next }));
      toast.success(done ? 'Screening mark removed' : 'Newborn screening recorded');
      onChanged?.();
    } catch (err) {
      toast.error(apiError(err, 'Could not save screening'));
    } finally {
      setSaving(null);
    }
  }

  return (
    <Card>
      <h3 className="text-base sm:text-lg font-semibold text-ink-900">Newborn screening</h3>
      <p className="text-sm text-ink-500 mb-4">
        Heel-prick screening is done 24 hours after birth. Tick it here if it wasn't recorded on the Baby step.
      </p>
      <div className="space-y-2">
        {babies.map((baby) => {
          const born = baby.born_at || delivery.delivered_at;
          const bornMs = born ? new Date(born).getTime() : null;
          const ready = !bornMs || Date.now() >= bornMs + 24 * 3600 * 1000;
          const done = (overrides[baby.id] ?? careOf(baby)).includes('newborn_screening');
          const label = baby.name || `Baby${babies.length > 1 ? ` ${baby.id}` : ''}`;
          return (
            <label
              key={baby.id}
              className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm ${
                !ready && !done ? 'border-ink-200 bg-ink-50 text-ink-400 cursor-not-allowed' : 'cursor-pointer ' + (done ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-ink-200 bg-white text-ink-700')
              }`}
            >
              <LiquidCheck
                className="mt-0.5"
                checked={done}
                disabled={!canEdit || !ready || saving === baby.id}
                onChange={() => toggle(baby)}
              />
              <span>
                {label} — newborn screening done
                {!ready && !done && bornMs && (
                  <span className="block text-xs text-ink-400">
                    Available {formatDateTime(new Date(bornMs + 24 * 3600 * 1000))}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </div>
    </Card>
  );
}

// Every combination of outcomes is covered per baby: the baby can stay at the
// clinic on his own admission (vitals, medicines, billing) or be referred to a
// hospital — whether the mother goes home, is still recovering, or is referred.
// A baby who goes to the hospital gets a stay first so the birth and any care
// are on record, then is referred from his own admission.
function BabyStayCard({ admission, delivery, canEdit, onChanged }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(null);
  const liveBabies = (delivery?.newborns || []).filter((b) => !b.birth_status || b.birth_status === 'live');
  if (!delivery || liveBabies.length === 0) return null;

  async function createStay(newbornId, openStay = false) {
    setCreating(newbornId);
    try {
      const res = await admissionService.createNewbornStay(admission.id, newbornId);
      toast.success('Newborn stay created — the baby has his own chart and bill now');
      await onChanged?.();
      if (openStay && res?.admissionId) navigate(`/admissions/${res.admissionId}`);
    } catch (err) {
      toast.error(apiError(err, 'Could not create the newborn stay'));
    } finally {
      setCreating(null);
    }
  }

  return (
    <Card>
      <h3 className="text-base sm:text-lg font-semibold text-ink-900">Baby's plan</h3>
      <p className="text-sm text-ink-500 mb-4">
        Each baby can stay at the clinic on his own admission, or be referred to a hospital — this works whether {admission.first_name} goes home or is referred.
      </p>
      <ul className="divide-y divide-ink-100">
        {liveBabies.map((b) => (
          <li key={b.id} className="py-3 flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[10rem]">
              <p className="text-sm font-medium text-ink-900">{b.name || 'Baby'}</p>
              <p className="text-xs text-ink-500">
                {b.sex ? `${b.sex} · ` : ''}{b.weight_grams ? `${b.weight_grams}g · ` : ''}born {formatDateTime(delivery.delivered_at)}
              </p>
            </div>
            {b.stay_admission_id ? (
              <Button size="sm" variant="secondary" onClick={() => navigate(`/admissions/${b.stay_admission_id}`)}>Open newborn stay</Button>
            ) : canEdit ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => createStay(b.id)} loading={creating === b.id}>Stays at clinic</Button>
                <Button size="sm" variant="secondary" onClick={() => createStay(b.id, true)} disabled={creating === b.id}
                  title="Creates the baby's stay, then opens it so you can complete the referral there">
                  Going to hospital
                </Button>
              </div>
            ) : (
              <span className="text-xs text-ink-400">No stay yet</span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

const errData = (err) => err?.response?.data || {};

// The stay's items and medicines, sent to Transactions for billing — the same
// statement of account the Items step produces, available right where staff
// finish the stay. After a successful send it offers the receipt print
// (skippable — the cashier can always print it later from Transactions).
function ItemsBillingCard({ admission, items, bed, packages, philhealthTotal, grandTotal, transaction, canEdit, onChanged, onPrintReceipt }) {
  const toast = useToast();
  const [sending, setSending] = useState(false);
  const [waiveOpen, setWaiveOpen] = useState(false);
  const [waiveReason, setWaiveReason] = useState('');
  const [printPrompt, setPrintPrompt] = useState(false);
  const live = (items || []).filter((i) => !i.voided_at);
  const canSend = live.length > 0 || (packages || []).length > 0 || (bed?.amount || 0) > 0;

  async function send(extra = {}) {
    setSending(true);
    try {
      const res = await admissionService.sendToTransactions(admission.id, extra);
      setWaiveOpen(false);
      setWaiveReason('');
      toast.success(res.message);
      await onChanged?.();
      setPrintPrompt(true);
    } catch (err) {
      const data = errData(err);
      if (data.code === 'INCOMPLETE_TOTAL') {
        const what = [...(data.unpriced || []), ...(data.bedUnpriced ? ['the bed'] : [])].join(', ');
        if (window.confirm(`${data.message}\n\nNo price yet: ${what}.`)) { await send({ ...extra, confirm_incomplete: true }); return; }
      } else if (data.code === 'ZERO_TOTAL') {
        setWaiveOpen(true);
      } else {
        toast.error(apiError(err, 'Could not send to Transactions'));
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <Card>
      <h3 className="text-base sm:text-lg font-semibold text-ink-900">Items &amp; medications used</h3>
      <p className="text-sm text-ink-500 mt-1">
        Everything used during this stay, sent to <span className="font-medium">Transactions</span> for the cashier.
        {transaction ? ' The transaction is already there — sending again updates it with the latest items.' : ' You can send again after adding more items.'}
      </p>

      {live.length === 0 && (packages || []).length === 0 && !(bed?.amount > 0) ? (
        <p className="text-sm text-ink-500 mt-4">Nothing used yet — record items on the Items step first.</p>
      ) : (
        <ul className="mt-4 divide-y divide-ink-100">
          {live.map((i) => {
            const unpriced = i.charged === false ? 'Not charged' : i.price_missing ? 'no price' : null;
            const amount = unpriced ? null : Number(i.unit_price || 0) * Number(i.quantity || 1);
            return (
              <li key={i.id} className="py-2 flex items-start justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="text-ink-800 font-medium break-words">
                    {i.label}
                    <span className="text-ink-500 font-normal"> ×{Number(i.quantity) || 1}{i.unit ? ` ${i.unit}` : ''}</span>
                    {i.med_dose ? <span className="text-ink-500 font-normal"> · {i.med_dose}{i.med_route ? ` ${i.med_route}` : ''}</span> : null}
                  </p>
                  {i.used_for && i.used_for !== 'mother' && <p className="text-xs text-ink-400">For {i.used_for.replace('baby_', 'baby ')}</p>}
                </div>
                <span className={`flex-shrink-0 font-medium ${unpriced ? 'text-amber-700' : 'text-ink-800'}`}>
                  {unpriced || peso(amount)}
                </span>
              </li>
            );
          })}
          {(packages || []).length > 0 && (
            <li className="py-2 flex items-start justify-between gap-3 text-sm">
              <div className="min-w-0">
                <p className="text-ink-800 font-medium">PhilHealth packages ({packages.length})</p>
                <p className="text-xs text-ink-400">Billed to PhilHealth — {peso(philhealthTotal || 0)}</p>
              </div>
              <span className="flex-shrink-0 font-medium text-violet-700">{peso(philhealthTotal || 0)}</span>
            </li>
          )}
          {bed?.amount > 0 && (
            <li className="py-2 flex items-start justify-between gap-3 text-sm">
              <div className="min-w-0">
                <p className="text-ink-800 font-medium">Bed{bed.number ? ` ${bed.number}` : ''} · {bed.nights} night{bed.nights === 1 ? '' : 's'}</p>
              </div>
              <span className="flex-shrink-0 font-medium text-ink-800">{peso(bed.amount)}</span>
            </li>
          )}
          <li className="py-2 flex items-center justify-between gap-3 text-sm">
            <span className="font-semibold text-ink-700">Total for reference</span>
            <span className="font-bold text-ink-900">{peso(grandTotal)}</span>
          </li>
        </ul>
      )}

      {transaction && (
        <p className="mt-3 text-xs text-ink-500">
          In Transactions: patient pays <span className="font-semibold text-ink-700">{peso(transaction.total_amount)}</span>
          {Number(transaction.philhealth_total) > 0 && <> · PhilHealth share <span className="font-semibold text-ink-700">{peso(transaction.philhealth_total)}</span></>}
        </p>
      )}

      {canEdit && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={() => send()} loading={sending} disabled={!canSend}>
            <Icon.Receipt width={16} height={16} /> {transaction ? 'Update Transactions' : 'Send to Transactions'}
          </Button>
        </div>
      )}

      <Modal
        open={waiveOpen}
        onClose={() => setWaiveOpen(false)}
        size="sm"
        title="The total is 0"
        footer={(
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setWaiveOpen(false)}>Cancel</Button>
            <Button loading={sending} disabled={waiveReason.trim().length < 3} onClick={() => send({ waived_reason: waiveReason.trim() })}>Send with reason</Button>
          </div>
        )}
      >
        <p className="text-sm text-ink-600 mb-3">There is nothing to charge. Confirm with a reason (for example free of charge or waived) to send it.</p>
        <Textarea label="Reason" rows={3} value={waiveReason} onChange={(e) => setWaiveReason(e.target.value)} autoFocus />
      </Modal>

      <Modal
        open={printPrompt}
        onClose={() => setPrintPrompt(false)}
        size="sm"
        title="Print receipt?"
        footer={(
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPrintPrompt(false)}>Not now</Button>
            <Button onClick={() => { setPrintPrompt(false); onPrintReceipt?.(); }} disabled={!onPrintReceipt}>
              <Icon.Printer width={14} height={14} /> Print receipt
            </Button>
          </div>
        )}
      >
        <p className="text-sm text-ink-600">
          The statement of account is in Transactions. Print the patient's receipt now, or skip — it can be printed any time from the Transactions page.
        </p>
      </Modal>
    </Card>
  );
}

export function StepDischarge({ detail, byGroup, labelFor, canEdit, isAdmin, onChanged, onPrint, onPrintReceipt }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { admission, delivery, items, grandTotal, bed, discharge, followups, referral } = detail;
  const reasons = byGroup.discharge_reason || [];

  const [form, setForm] = useDraftState(`adm:${admission.id}:discharge`, {
    disposition: '',
    // Pre-filled so staff review instead of retyping.
    final_diagnosis: [admission.admitting_diagnosis, delivery ? `${labelFor('delivery_type', delivery.delivery_type) !== '—' ? labelFor('delivery_type', delivery.delivery_type) : 'Delivered'}` : null].filter(Boolean).join('. '),
    instructions: admission.stay_kind === 'newborn' ? NEWBORN_INSTRUCTIONS_TEMPLATE : INSTRUCTIONS_TEMPLATE,
    override_reason: '', results: [],
    mother_condition: '', newborn_condition: '', follow_up_date: '', death_of: '', death_cause: '', death_at: ''
  });
  const [needReason, setNeedReason] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [referForm, setReferForm] = useDraftState(`adm:${admission.id}:refer`, { open: false, facility: '', reason: '', transport: '', notes: '', step_up_stage: '' });
  const [referConfirm, setReferConfirm] = useState(false);
  const [doneFor, setDoneFor] = useState(null);
  const [checklist, setChecklist] = useState({
    items: detail.checklist?.items || {},
    danger_signs: detail.checklist?.danger_signs || []
  });
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const isDischarged = admission.status === 'discharged';
  const isReferred = admission.status === 'referred';
  const isBabyStay = admission.stay_kind === 'newborn';
  const babies = delivery?.newborns?.length || 0;

  // Drafts saved before the newborn template existed still hold the mother's
  // instructions — swap only the untouched default, keep real staff edits.
  useEffect(() => {
    if (isBabyStay && form.instructions === INSTRUCTIONS_TEMPLATE) {
      setForm((f) => ({ ...f, instructions: NEWBORN_INSTRUCTIONS_TEMPLATE }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admission.id, isBabyStay]);

  async function saveChecklist(next) {
    const before = checklist;
    setChecklist(next);
    try {
      await admissionService.saveChecklist(admission.id, next);
    } catch (err) {
      setChecklist(before);
      toast.error(apiError(err, 'Could not save the checklist'));
    }
  }

  async function submitDischarge() {
    setSaving(true);
    try {
      const payload = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, Array.isArray(v) ? v : (v.trim() === '' ? null : v.trim())]));
      if (payload.death_at) payload.death_at = fromLocalInput(payload.death_at);
      if (form.disposition !== 'expired') { payload.death_of = null; payload.death_cause = null; payload.death_at = null; }
      const res = await admissionService.discharge(admission.id, payload);
      clearFormDraft(`adm:${admission.id}:discharge`);
      clearFormDraft(`adm:${admission.id}:refer`);
      toast.success(res.followups ? `Patient discharged. ${res.followups} follow-up visits were scheduled.` : 'Patient discharged');
      setConfirmOpen(false);
      setNeedReason('');
      // Next stop is the statement of accounts. Nothing to bill is fine, so a failure here is ignored.
      await admissionService.sendToTransactions(admission.id).catch(() => null);
      navigate(`/transactions?patient=${admission.patient_id}`);
    } catch (err) {
      const data = err?.response?.data;
      setConfirmOpen(false);
      if (data?.code === 'MIN_STAY' || data?.code === 'NO_BABY') setNeedReason(data.message);
      else if (['CHECKLIST_INCOMPLETE', 'DANGER_SIGNS', 'RISK_UNRESOLVED', 'BAD_CONDITION'].includes(data?.code)) { toast.error(data.message); await onChanged(); }
      else toast.error(apiError(err, 'Could not discharge the patient'));
    } finally {
      setSaving(false);
    }
  }

  async function submitReferral() {
    setSaving(true);
    try {
      const payload = Object.fromEntries(Object.entries(referForm).filter(([k]) => k !== 'open').map(([k, v]) => [k, v.trim() === '' ? null : v.trim()]));
      // Delivered here then referred defaults to Stage 3 — an untouched dropdown
      // must not silently skip the step-up benefit marking.
      payload.step_up_stage = delivery ? (referForm.step_up_stage || 'stage_3') : null;
      await admissionService.refer(admission.id, payload);
      clearFormDraft(`adm:${admission.id}:refer`);
      toast.success('Patient referred');
      setReferConfirm(false);
      await onChanged();
    } catch (err) {
      setReferConfirm(false);
      toast.error(apiError(err, 'Could not refer the patient'));
    } finally {
      setSaving(false);
    }
  }

  if (isDischarged) {
    return (
      <div className="space-y-4">
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base sm:text-lg font-semibold text-ink-900">Discharge summary</h3>
              <p className="text-sm text-ink-500">{formatDateTime(discharge?.discharged_at)}{discharge?.discharged_by_name ? ` · by ${discharge.discharged_by_name}` : ''}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={onPrint}><Icon.Download width={14} height={14} /> Print summary</Button>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Row label="Why she went home" value={labelFor('discharge_reason', discharge?.disposition)} />
            <Row label="Final diagnosis" value={discharge?.final_diagnosis} />
            <Row label="Instructions given" value={discharge?.instructions} />
            {discharge?.override_reason && <Row label="Reason for leaving early" value={discharge.override_reason} />}
            {(discharge?.results || []).length > 0 && (
              <Row label="Results" value={discharge.results.map((c) => (detail.dischargeResults || []).find((r) => r.code === c)?.label || c).join(', ')} />
            )}
          </div>
        </Card>
        <BabyStayCard admission={admission} delivery={delivery} canEdit={canEdit} onChanged={onChanged} />
        <Card>
          <h3 className="text-base sm:text-lg font-semibold text-ink-900">Follow-up visits</h3>
          <p className="text-sm text-ink-500 mb-3">Check-ups after going home.</p>
          {followups.length === 0 ? (
            <p className="text-sm text-ink-500">No follow-up visits were scheduled for this stay.</p>
          ) : (
            <ul className="divide-y divide-ink-100">
              {followups.map((f, i) => {
                const state = followupState(f);
                return (
                  <li key={f.id} className="py-3 flex flex-wrap items-center gap-3">
                    <div className="flex-1 min-w-[10rem]">
                      <p className="text-sm font-medium text-ink-900">Visit {i + 1} · {formatDay(f.due_at)}</p>
                      {f.done_at && <p className="text-xs text-ink-500">Done {formatDateTime(f.done_at)}{f.notes ? ` · ${f.notes}` : ''}</p>}
                    </div>
                    <Badge tone={state === 'done' ? 'success' : state === 'overdue' ? 'danger' : 'info'}>
                      {state === 'done' ? 'Done' : state === 'overdue' ? 'Overdue' : 'Coming up'}
                    </Badge>
                    {canEdit && state !== 'done' && (
                      <Button size="sm" variant="secondary" onClick={() => setDoneFor(f)}>Mark as done</Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <FollowupDoneModal followup={doneFor} patientName={`${admission.first_name} ${admission.last_name}`} onClose={() => setDoneFor(null)} onDone={onChanged} />
        {isAdmin && <p className="text-xs text-ink-500">This stay is closed. Only the clinic administrator can change it.</p>}
      </div>
    );
  }

  if (isReferred) {
    return (
      <div className="space-y-4">
        <Card>
          <h3 className="text-base sm:text-lg font-semibold text-ink-900 mb-4">Referred to another facility</h3>
          <div className="grid sm:grid-cols-2 gap-4">
            <Row label="Sent to" value={referral?.facility} />
            <Row label="When" value={formatDateTime(referral?.referred_at)} />
            <Row label="Left the clinic" value={formatDateTime(referral?.departed_at)} />
            <Row label="Arrived at hospital" value={formatDateTime(referral?.arrived_at)} />
            <Row label="Reason" value={referral?.reason} />
            <Row label="How she was taken" value={referral?.transport} />
            <Row label="Notes" value={referral?.notes} />
          </div>
        </Card>
        <BabyStayCard admission={admission} delivery={delivery} canEdit={canEdit} onChanged={onChanged} />
      </div>
    );
  }

  const exempt = CHECKLIST_EXEMPT.includes(form.disposition);
  const died = form.disposition === 'expired';
  const earliest = delivery?.delivered_at ? new Date(new Date(delivery.delivered_at).getTime() + 24 * 3600000) : null;
  const check = localChecklistStatus(detail.checklistDefinition, checklist, Boolean(delivery));
  const checklistBlocked = !exempt && (!check.complete || check.dangerPresent.length > 0);
  const unresolvedFlags = admission.risk_ack_reason ? [] : referralLevelFlags(admission.risk_flags);
  const deathReady = !died || (form.death_of && form.death_at && form.death_cause.trim());
  const canDischargeNow = canEdit && form.disposition && deathReady && !checklistBlocked && (!needReason || form.override_reason.trim()) && (exempt || unresolvedFlags.length === 0);

  return (
    <div className="space-y-4">
      <PreDischargeChecklist
        admission={admission} definition={detail.checklistDefinition} value={checklist}
        hasDelivery={Boolean(delivery)} canEdit={canEdit} onSave={saveChecklist}
      />
      <NewbornScreeningCard admission={admission} delivery={delivery} canEdit={canEdit} onChanged={onChanged} />
      <BabyStayCard admission={admission} delivery={delivery} canEdit={canEdit} onChanged={onChanged} />
      {String(admission.medicare || '').startsWith('philhealth') && (
        <Card>
          <h3 className="text-base sm:text-lg font-semibold text-ink-900">PhilHealth claim</h3>
          <p className="text-sm text-ink-500 mb-4">
            PhilHealth pays the clinic after discharge. A claim is created automatically — these items help billing file it correctly.
          </p>
          <ul className="space-y-2.5">
            <ChecklistItem
              ok={Boolean(admission.philhealth_pin || detail.record?.philhealth_pin)}
              label={admission.philhealth_pin || detail.record?.philhealth_pin ? 'Member PIN recorded' : 'Member PIN missing'}
              detail={admission.philhealth_pin || detail.record?.philhealth_pin ? undefined : 'Add it on the Admit step.'}
            />
            <ChecklistItem ok={Boolean(admission.consent_signed)} label={admission.consent_signed ? 'Informed consent signed' : 'Informed consent not recorded'} />
            <ChecklistItem
              ok={(detail.packages || []).length > 0}
              label={(detail.packages || []).length > 0 ? `${detail.packages.length} package${detail.packages.length === 1 ? '' : 's'} chosen · ${peso(detail.philhealthTotal || 0)}` : 'No PhilHealth package chosen'}
              detail={(detail.packages || []).length > 0 ? undefined : 'Tick the packages used on the Items step.'}
            />
            <ChecklistItem
              ok={(detail.progress?.labor || 0) > 0}
              label={(detail.progress?.labor || 0) > 0 ? `${detail.progress.labor} labor check${detail.progress.labor === 1 ? '' : 's'} recorded (partograph)` : 'No labor checks recorded'}
              detail={(detail.progress?.labor || 0) > 0 ? undefined : 'Needed for the PhilHealth claim — record them on the Labor step.'}
            />
          </ul>
          {detail.transaction && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ink-50 border border-ink-200 px-3 py-2">
              <p className="text-xs text-ink-600">
                Statement of account sent to the cashier: patient pays <span className="font-semibold">{peso(detail.transaction.total_amount)}</span>
                {' · '}PhilHealth share <span className="font-semibold">{peso(detail.transaction.philhealth_total)}</span>
              </p>
              {onPrintReceipt && (
                <Button variant="secondary" size="sm" onClick={onPrintReceipt}>
                  <Icon.Printer width={14} height={14} /> Print receipt
                </Button>
              )}
            </div>
          )}
          <p className="mt-4 text-xs text-ink-500">
            Missing items do not block discharge. After discharge, use the <span className="font-medium text-ink-700">PhilHealth claim</span> card below to attach the claim form photo and record the filing.
          </p>
        </Card>
      )}
      <Card>
        <h3 className="text-base sm:text-lg font-semibold text-ink-900">Ready to go home?</h3>
        <p className="text-sm text-ink-500 mb-4">A quick look before you discharge.</p>
        <ul className="space-y-2.5 mb-5">
          {(admission.consent_signed || !isBabyStay) && (
            <ChecklistItem ok={admission.consent_signed} label={admission.consent_signed ? 'Informed consent recorded' : 'Informed consent not recorded yet'} detail={admission.consent_signed ? `Signed by ${admission.consent_by || 'patient'}${admission.consent_date ? ` on ${formatDay(admission.consent_date)}` : ''}` : 'You can still discharge.'} />
          )}
          {!isBabyStay && (
            <ChecklistItem ok={Boolean(delivery)} label={delivery ? `Delivery recorded (${formatDateTime(delivery.delivered_at)})` : 'Delivery not recorded'} detail={!delivery ? 'Skip this if the patient is going home without giving birth.' : undefined} />
          )}
          {delivery && <ChecklistItem ok={babies > 0} label={babies > 0 ? `${babies} baby record${babies === 1 ? '' : 's'} saved` : 'Baby details not saved'} />}
          <ChecklistItem ok={items.some((i) => !i.voided_at)} label={items.some((i) => !i.voided_at) ? `${items.filter((i) => !i.voided_at).length} item${items.filter((i) => !i.voided_at).length === 1 ? '' : 's'} used` : 'No items recorded'} detail={`Total so far (for reference): ${peso(grandTotal)}${bed?.number ? ` (includes Bed ${bed.number}, ${bed.nights} night${bed.nights === 1 ? '' : 's'})` : ''}. Items can still be added after discharge.`} />
        </ul>

        <fieldset disabled={!canEdit} className="space-y-4">
          {!exempt && unresolvedFlags.length > 0 && (
            <div role="alert" className="rounded-lg border-2 border-red-300 bg-red-50 px-3.5 py-2.5 text-sm text-red-900">
              <p className="font-bold">Unresolved warning sign: {unresolvedFlags.map((c) => labelFor('risk_flag', c)).join(', ')}</p>
              <p>Routine discharge is blocked. Refer the patient, or record a reason to continue on the Admit step.</p>
            </div>
          )}
          {earliest && (
            <p className="text-sm text-ink-600">
              Earliest routine discharge: <span className="font-semibold">{formatDateTime(earliest)}</span> (24 hours after birth). Leaving earlier needs a reason.
            </p>
          )}
          <Select label="Discharge type" value={form.disposition} onChange={set('disposition')}>
            <option value="">Choose…</option>
            {reasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
          </Select>
          {form.disposition === 'transferred' && (
            <p className="text-sm text-ink-700 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2">
              A transfer is recorded with the referral form. Use "Refer patient" at the top of this page.
            </p>
          )}
          <div className={`grid gap-3 ${isBabyStay ? 'sm:grid-cols-1' : 'sm:grid-cols-2'}`}>
            {!isBabyStay && (
              <Select label="Mother's condition" value={form.mother_condition} onChange={set('mother_condition')}>
                <option value="">Not recorded</option>
                {!(died && form.death_of === 'mother') && <option value="improved">Improved</option>}
                {!(died && form.death_of === 'mother') && <option value="unchanged">Unchanged</option>}
                <option value="worse">Worse</option>
              </Select>
            )}
            <Select label={isBabyStay ? "Baby's condition" : "Newborn's condition"} value={form.newborn_condition} onChange={set('newborn_condition')}>
              <option value="">Not recorded</option>
              {!(died && form.death_of === 'newborn') && <option value="well">Well</option>}
              {!(died && form.death_of === 'newborn') && <option value="needs_monitoring">Needs monitoring</option>}
              <option value="referred">Referred</option>
              {died && form.death_of === 'newborn' && <option value="died">Died</option>}
              <option value="na">Not applicable</option>
            </Select>
          </div>
          {died && (
            <div className="rounded-lg border border-red-200 bg-red-50/50 p-3 space-y-3">
              <p className="text-sm font-semibold text-red-900">Passed away: details are required</p>
              <div className="grid sm:grid-cols-2 gap-3">
                <Select label="Who passed away?" value={form.death_of} onChange={(e) => setForm((f) => ({ ...f, death_of: e.target.value, mother_condition: '', newborn_condition: e.target.value === 'newborn' ? 'died' : f.newborn_condition }))}>
                  <option value="">Choose…</option>
                  {!isBabyStay && <option value="mother">The mother</option>}
                  <option value="newborn">The newborn</option>
                </Select>
                <Input type="datetime-local" label="Time of death" max={toLocalInput()} value={form.death_at} onChange={set('death_at')} />
              </div>
              <Textarea label="Cause of death" rows={2} value={form.death_cause} onChange={set('death_cause')} />
            </div>
          )}
          <Input label="Final diagnosis" value={form.final_diagnosis} onChange={set('final_diagnosis')} />
          <ResultsPicker value={form.results} onChange={(r) => setForm((f) => ({ ...f, results: r }))} />
          <Textarea label="Instructions for the patient" rows={6} hint="Edit the template: medicines, rest, warning signs, when to come back." value={form.instructions} onChange={set('instructions')} />
          <Input type="date" label="Follow-up date" min={new Date().toISOString().slice(0, 10)} value={form.follow_up_date} onChange={set('follow_up_date')} />
          {needReason && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-3">
              <p className="text-sm text-amber-900">{needReason}</p>
              <Textarea label="Reason (saved with who and when)" rows={2} value={form.override_reason} onChange={set('override_reason')} />
            </div>
          )}
        </fieldset>
        {canEdit && (
          <div className="mt-5 flex justify-end">
            <Button onClick={() => setConfirmOpen(true)} disabled={!canDischargeNow}>{isBabyStay ? 'Discharge baby' : 'Discharge patient'}</Button>
          </div>
        )}
      </Card>

      <ItemsBillingCard
        admission={admission}
        items={items}
        bed={bed}
        packages={detail.packages}
        philhealthTotal={detail.philhealthTotal}
        grandTotal={grandTotal}
        transaction={detail.transaction}
        canEdit={canEdit}
        onChanged={onChanged}
        onPrintReceipt={onPrintReceipt}
      />

      {canEdit && ['admitted', 'in_labor'].includes(admission.status) && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-ink-900">{isBabyStay ? 'Refer the baby to another hospital?' : 'Refer the patient to another hospital?'}</h3>
              <p className="text-sm text-ink-500">{isBabyStay ? 'Send the baby to another facility if it is not safe to keep him here.' : 'Send the patient to another facility if it is not safe to deliver here.'}</p>
            </div>
            {!referForm.open && <Button variant="secondary" onClick={() => setReferForm((f) => ({ ...f, open: true }))}>Refer to a hospital</Button>}
          </div>
          {referForm.open && (
            <div className="mt-4 space-y-4">
              <Input label="Hospital or facility" value={referForm.facility} onChange={(e) => setReferForm((f) => ({ ...f, facility: e.target.value }))} />
              <Textarea label={isBabyStay ? 'Why is the baby being referred?' : 'Why is she being referred?'} rows={2} value={referForm.reason} onChange={(e) => setReferForm((f) => ({ ...f, reason: e.target.value }))} />
              <Input label={isBabyStay ? 'How will the baby get there?' : 'How will she get there?'} placeholder="Ambulance, tricycle, family vehicle…" value={referForm.transport} onChange={(e) => setReferForm((f) => ({ ...f, transport: e.target.value }))} />
              <Textarea label="Notes" rows={2} value={referForm.notes} onChange={(e) => setReferForm((f) => ({ ...f, notes: e.target.value }))} />
              {delivery && (
                <Select
                  label="PhilHealth step-up referral stage (if she delivered here)"
                  hint="Delivered here then referred = Stage 3 by default. Pick another stage only if the records say otherwise, or mark not applicable for non-PhilHealth patients."
                  value={referForm.step_up_stage || 'stage_3'}
                  onChange={(e) => setReferForm((f) => ({ ...f, step_up_stage: e.target.value }))}
                >
                  <option value="stage_1">Stage 1 — stabilization before transfer (₱1,600)</option>
                  <option value="stage_2">Stage 2 — care before delivery completed elsewhere (₱8,500)</option>
                  <option value="stage_3">Stage 3 — delivered here, referred after (₱14,700)</option>
                  <option value="not_applicable">Not a step-up referral / not recorded</option>
                </Select>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setReferForm({ open: false, facility: '', reason: '', transport: '', notes: '', step_up_stage: '' })}>Cancel</Button>
                <Button variant="danger" onClick={() => setReferConfirm(true)} disabled={!referForm.facility.trim()}>Refer patient</Button>
              </div>
            </div>
          )}
        </Card>
      )}

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        size="sm"
        title={isBabyStay ? 'Discharge this baby?' : 'Discharge this patient?'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>Go back</Button>
            <HoldButton onConfirm={submitDischarge}>{isBabyStay ? 'Yes, discharge baby' : 'Yes, discharge'}</HoldButton>
          </>
        }
      >
        <p className="text-sm text-ink-700">
          <span className="font-semibold">{admission.first_name} {admission.last_name}</span> will be marked as going home
          {delivery && !isBabyStay ? ', and her follow-up visits will be scheduled' : ''}. The stay will be closed for editing.
        </p>
      </Modal>

      <Modal
        open={referConfirm}
        onClose={() => setReferConfirm(false)}
        size="sm"
        title="Refer this patient?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReferConfirm(false)}>Go back</Button>
            <HoldButton onConfirm={submitReferral}>Yes, refer</HoldButton>
          </>
        }
      >
        <p className="text-sm text-ink-700">
          <span className="font-semibold">{admission.first_name} {admission.last_name}</span> will be marked as referred to{' '}
          <span className="font-semibold">{referForm.facility}</span>. The stay will be closed for editing.
        </p>
      </Modal>
    </div>
  );
}
