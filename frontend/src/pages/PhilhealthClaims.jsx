import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOutletContext, Link } from 'react-router-dom';
import { Topbar } from '../components/Topbar';
import { Card } from '../components/UI/Card';
import { Button } from '../components/UI/Button';
import { Badge } from '../components/UI/Badge';
import { Modal } from '../components/UI/Modal';
import { Input, Textarea, Select } from '../components/UI/Input';
import { Spinner } from '../components/UI/Spinner';
import { useToast } from '../components/UI/Toast';
import { useAuth } from '../contexts/AuthContext';
import { philhealthService } from '../services/philhealthClaims';
import { apiError } from '../services/api';
import { peso, formatDateTime, formatDay } from '../lib/admission';
import { canEditModule } from '../lib/modules';

const STATUS = {
  not_submitted: { label: 'Not submitted', tone: 'default' },
  submitted: { label: 'Submitted', tone: 'info' },
  returned: { label: 'Returned — needs fixing', tone: 'warning' },
  paid: { label: 'Paid', tone: 'success' },
  denied: { label: 'Denied', tone: 'danger' }
};

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'action', label: 'Needs action' },
  { key: 'not_submitted', label: 'Not submitted' },
  { key: 'submitted', label: 'Submitted' },
  { key: 'returned', label: 'Returned' },
  { key: 'paid', label: 'Paid' },
  { key: 'denied', label: 'Denied' }
];

const DOCS = [
  { key: 'pin', label: 'PhilHealth PIN recorded' },
  { key: 'consent_form', label: 'Consent form signed' },
  { key: 'philhealth_id', label: 'PhilHealth ID copied' },
  { key: 'partograph', label: 'Partograph complete' },
  { key: 'claim_forms', label: 'Claim forms signed' }
];

function statusOf(c) { return STATUS[c.status] || STATUS.not_submitted; }

function ageText(c) {
  if (c.age_days === null || c.age_days === undefined) return '—';
  if (c.age_days <= 0) return 'today';
  return `${c.age_days}d`;
}

// Claims opened at cashier time have no discharge date yet — the 60-day clock
// only starts when the patient leaves the ward.
function deadlineLabel(c) {
  if (c.status === 'paid' || c.status === 'denied') return statusOf(c).label;
  if (c.deadline_days_left === null || c.deadline_days_left === undefined) return 'Not discharged yet';
  if (c.deadline_days_left <= 0) return `${ageText(c)} old · deadline passed`;
  return `${ageText(c)} old · ${c.deadline_days_left}d left to file`;
}

function deadlineTone(c) {
  if (c.status === 'paid' || c.status === 'denied' || c.age_days === null) return '';
  if (c.deadline_days_left <= 7) return 'text-red-600 font-semibold';
  if (c.deadline_days_left <= 21) return 'text-amber-600 font-medium';
  return 'text-ink-500';
}

// One status move at a time: the button opens a small form with only the fields
// that status needs, so staff never see a wall of inputs.
function StatusForm({ kind, busy, onSubmit, onCancel }) {
  const [f, setF] = useState({ transmittal_no: '', claim_number: '', amount_received: '', deficiency_note: '', denial_reason: '', notes: '' });
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const submit = () => onSubmit({
    status: kind,
    transmittal_no: f.transmittal_no || undefined,
    claim_number: f.claim_number || undefined,
    amount_received: f.amount_received === '' ? undefined : Number(f.amount_received),
    deficiency_note: f.deficiency_note || undefined,
    denial_reason: f.denial_reason || undefined,
    notes: f.notes || undefined
  });
  const canSubmit =
    kind === 'denied' ? f.denial_reason.trim().length > 0
    : kind === 'returned' ? f.deficiency_note.trim().length > 0
    : kind === 'paid' ? true
    : f.transmittal_no.trim().length > 0 || f.claim_number.trim().length > 0;

  return (
    <div className="rounded-lg border border-ink-200 bg-ink-50/60 p-3 space-y-3">
      {kind === 'submitted' && (
        <>
          <Input label="Transmittal / reference number" value={f.transmittal_no} onChange={set('transmittal_no')} placeholder="From the PhilHealth portal" />
          <Input label="Claim number (if issued)" value={f.claim_number} onChange={set('claim_number')} />
        </>
      )}
      {kind === 'paid' && (
        <Input label="Amount received" type="number" min="0" step="0.01" value={f.amount_received} onChange={set('amount_received')} placeholder={undefined} />
      )}
      {kind === 'returned' && (
        <Textarea label="What did PhilHealth say is missing or wrong?" rows={2} value={f.deficiency_note} onChange={set('deficiency_note')} />
      )}
      {kind === 'denied' && (
        <Textarea label="Why was the claim denied?" rows={2} value={f.denial_reason} onChange={set('denial_reason')} />
      )}
      <Input label="Notes (optional)" value={f.notes} onChange={set('notes')} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" onClick={submit} loading={busy} disabled={!canSubmit}>
          {kind === 'submitted' ? 'Save as submitted' : kind === 'paid' ? 'Save as paid' : kind === 'returned' ? 'Save as returned' : 'Save as denied'}
        </Button>
      </div>
    </div>
  );
}

function ClaimDetail({ claim, canEdit, onClose, onChanged }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [statusForm, setStatusForm] = useState(null);
  const st = statusOf(claim);

  async function run(fn, okMsg) {
    setBusy(true);
    try { await fn(); toast.success(okMsg); await onChanged(); }
    catch (err) { toast.error(apiError(err, 'Could not update the claim')); }
    finally { setBusy(false); }
  }

  const toggleDoc = (key, on) =>
    run(() => philhealthService.update(claim.id, { documents: { ...claim.documents, [key]: on } }), 'Document updated');

  const doStatus = (payload) =>
    run(async () => { await philhealthService.setStatus(claim.id, payload); setStatusForm(null); }, 'Claim status updated');

  const openActions = !['paid', 'denied'].includes(claim.status);

  return (
    <Modal open onClose={onClose} size="lg" title={claim.patient_name || 'PhilHealth claim'}>
      <div className="space-y-5">
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-400">Stay</p>
            <p className="text-sm text-ink-900 mt-0.5">
              <Link to={`/admissions/${claim.admission_id}`} className="text-primary-700 hover:underline">Admission #{claim.admission_id}</Link>
              {' · '}{claim.admission_status}
            </p>
            <p className="text-xs text-ink-500 mt-1">Left the ward {formatDateTime(claim.discharged_at)}</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-400">PhilHealth share</p>
            <p className="text-lg font-bold text-ink-900 mt-0.5">{peso(claim.package_amount)}</p>
            <p className="text-xs text-ink-500 mt-1">Member PIN: {claim.member_pin || '—'}</p>
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-400 mb-1.5">Packages</p>
          {(claim.packages || []).length ? (
            <ul className="space-y-1">
              {claim.packages.map((p) => (
                <li key={p.code} className="flex justify-between text-sm rounded-lg border border-ink-200 px-3 py-2">
                  <span className="text-ink-800">{p.label}</span>
                  <span className="font-medium text-ink-900">{peso(p.amount)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-ink-500">No packages recorded for this stay.</p>}
        </div>

        {claim.billed_total != null && (
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-400 mb-1.5">Statement of account</p>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg border border-ink-200 px-2 py-2">
                <p className="text-[10px] font-bold text-ink-400 uppercase tracking-wider">Billed</p>
                <p className="text-sm font-bold text-ink-900 mt-0.5">{peso(claim.billed_total)}</p>
              </div>
              <div className="rounded-lg border border-violet-200 bg-violet-50/50 px-2 py-2">
                <p className="text-[10px] font-bold text-violet-500 uppercase tracking-wider">PhilHealth</p>
                <p className="text-sm font-bold text-violet-800 mt-0.5">{peso(claim.billed_philhealth)}</p>
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-2 py-2">
                <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">Patient paid</p>
                <p className="text-sm font-bold text-emerald-800 mt-0.5">{peso(claim.billed_oop)}</p>
              </div>
            </div>
            {claim.last_transaction_at && (
              <p className="text-xs text-ink-500 mt-1.5">
                Last transaction {formatDateTime(claim.last_transaction_at)}
                {claim.patient_id && (
                  <>
                    {' · '}
                    <Link to={`/transactions?patient=${claim.patient_id}`} className="text-primary-700 hover:underline">View transactions</Link>
                  </>
                )}
              </p>
            )}
            {Math.abs(Number(claim.package_amount || 0) - Number(claim.billed_philhealth || 0)) > 0.01 && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
                The claim expects {peso(claim.package_amount)} but the statement bills {peso(claim.billed_philhealth)} to PhilHealth — check the packages or the transaction before filing.
              </p>
            )}
          </div>
        )}

        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-400 mb-1.5">Documents</p>
          <div className="space-y-1.5">
            {DOCS.map((d) => {
              const on = Boolean(claim.documents?.[d.key]);
              return (
                <label key={d.key} className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-sm cursor-pointer ${on ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-ink-200 bg-white text-ink-700'} ${!canEdit ? 'opacity-70' : ''}`}>
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-ink-300 text-primary-600"
                    checked={on}
                    disabled={!canEdit || busy}
                    onChange={(e) => toggleDoc(d.key, e.target.checked)}
                  />
                  <span className="flex-1">{d.label}</span>
                  {d.key === 'partograph' && (
                    <Link to={`/admissions/${claim.admission_id}`} className="text-xs text-primary-700 hover:underline">Open stay</Link>
                  )}
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-400 mb-1.5">Tracking</p>
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
            <p><span className="text-ink-500">Status:</span> <Badge tone={st.tone}>{st.label}</Badge></p>
            {claim.transmittal_no && <p><span className="text-ink-500">Transmittal:</span> {claim.transmittal_no}</p>}
            {claim.claim_number && <p><span className="text-ink-500">Claim no.:</span> {claim.claim_number}</p>}
            {claim.filed_at && <p><span className="text-ink-500">Filed:</span> {formatDateTime(claim.filed_at)}</p>}
            {claim.paid_at && <p><span className="text-ink-500">Paid:</span> {formatDateTime(claim.paid_at)}{claim.amount_received != null ? ` · ${peso(claim.amount_received)}` : ''}</p>}
            {claim.deficiency_note && <p className="sm:col-span-2"><span className="text-ink-500">PhilHealth noted:</span> {claim.deficiency_note}</p>}
            {claim.denial_reason && <p className="sm:col-span-2"><span className="text-ink-500">Denial reason:</span> {claim.denial_reason}</p>}
            {claim.notes && <p className="sm:col-span-2"><span className="text-ink-500">Notes:</span> {claim.notes}</p>}
          </div>
        </div>

        {canEdit && openActions && (
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-400">Update status</p>
            {statusForm ? (
              <StatusForm kind={statusForm} busy={busy} onSubmit={doStatus} onCancel={() => setStatusForm(null)} />
            ) : (
              <div className="flex flex-wrap gap-2">
                {['not_submitted', 'returned'].includes(claim.status) && (
                  <Button size="sm" onClick={() => setStatusForm('submitted')}>Mark as submitted</Button>
                )}
                {claim.status === 'submitted' && (
                  <>
                    <Button size="sm" onClick={() => setStatusForm('paid')}>Mark as paid</Button>
                    <Button size="sm" variant="secondary" onClick={() => setStatusForm('returned')}>Mark as returned</Button>
                  </>
                )}
                <Button size="sm" variant="danger" onClick={() => setStatusForm('denied')}>Mark as denied</Button>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function PhilhealthClaims({ embedded = false, focusClaimId = null }) {
  const { onOpenMenu } = useOutletContext() || {};
  const toast = useToast();
  const { user } = useAuth();
  const canEdit = canEditModule(user, 'philhealth-claims');
  const [claims, setClaims] = useState(null);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);

  // Deep link (?claim=<id>) — e.g. from the notification bell or discharge.
  useEffect(() => {
    if (focusClaimId) setOpenId(Number(focusClaimId));
  }, [focusClaimId]);

  const load = useCallback(async () => {
    try {
      setClaims(await philhealthService.list({ q: search || undefined }));
    } catch (err) {
      toast.error(apiError(err, 'Could not load PhilHealth claims'));
      setClaims([]);
    }
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    if (!claims) return [];
    if (filter === 'all') return claims;
    if (filter === 'action') return claims.filter((c) => ['not_submitted', 'returned', 'submitted'].includes(c.status) && c.deadline_days_left !== null && c.deadline_days_left <= 14);
    return claims.filter((c) => c.status === filter);
  }, [claims, filter]);

  const totals = useMemo(() => {
    const t = { awaiting: 0, awaitingCount: 0, submitted: 0, paid: 0, attention: 0 };
    for (const c of claims || []) {
      const amt = Number(c.package_amount) || 0;
      if (c.status === 'not_submitted' || c.status === 'returned') { t.awaiting += amt; t.awaitingCount += 1; }
      if (c.status === 'submitted') t.submitted += amt;
      if (c.status === 'paid') t.paid += amt;
      if (c.status === 'returned' || c.status === 'denied') t.attention += 1;
    }
    return t;
  }, [claims]);

  const openClaim = openId ? (claims || []).find((c) => c.id === openId) || null : null;

  return (
    <div className={embedded ? 'space-y-4' : 'flex flex-col h-full'}>
      {!embedded && (
        <Topbar
          title="PhilHealth Claims"
          subtitle="Claims for patients who left with PhilHealth coverage. PhilHealth pays the clinic later — this page tracks each claim until it is paid, returned, or denied."
          search={search}
          onSearchChange={setSearch}
          onOpenMenu={onOpenMenu}
        />
      )}
      <div className={embedded ? 'space-y-4' : 'flex-1 overflow-y-auto px-4 md:px-8 py-4 md:py-6 space-y-4'}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button type="button" onClick={() => setFilter('action')} className="text-left rounded-lg border bg-white border-ink-200 p-3 sm:p-4 hover:border-primary-300 transition">
            <p className="text-[11px] font-bold text-ink-400 uppercase tracking-wider">Awaiting filing</p>
            <p className="text-lg sm:text-2xl font-bold text-ink-900 mt-1">{peso(totals.awaiting)}</p>
            <p className="text-xs text-ink-500">{totals.awaitingCount} claim{totals.awaitingCount === 1 ? '' : 's'}</p>
          </button>
          <button type="button" onClick={() => setFilter('submitted')} className="text-left rounded-lg border bg-white border-ink-200 p-3 sm:p-4 hover:border-primary-300 transition">
            <p className="text-[11px] font-bold text-ink-400 uppercase tracking-wider">With PhilHealth</p>
            <p className="text-lg sm:text-2xl font-bold text-sky-700 mt-1">{peso(totals.submitted)}</p>
          </button>
          <button type="button" onClick={() => setFilter('paid')} className="text-left rounded-lg border bg-white border-ink-200 p-3 sm:p-4 hover:border-primary-300 transition">
            <p className="text-[11px] font-bold text-ink-400 uppercase tracking-wider">Paid</p>
            <p className="text-lg sm:text-2xl font-bold text-emerald-700 mt-1">{peso(totals.paid)}</p>
          </button>
          <button type="button" onClick={() => setFilter('returned')} className="text-left rounded-lg border bg-white border-ink-200 p-3 sm:p-4 hover:border-primary-300 transition">
            <p className="text-[11px] font-bold text-ink-400 uppercase tracking-wider">Needs attention</p>
            <p className="text-lg sm:text-2xl font-bold text-amber-700 mt-1">{totals.attention}</p>
            <p className="text-xs text-ink-500">returned or denied</p>
          </button>
        </div>

        <Card padding="p-0" className="overflow-hidden">
          <div className="flex flex-wrap gap-1.5 px-4 pt-4">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`px-3 py-1.5 rounded-md text-sm font-medium transition ${filter === f.key ? 'bg-primary-700 text-white' : 'bg-ink-100 text-ink-700 hover:bg-ink-200'}`}
              >
                {f.label}
              </button>
            ))}
          </div>
          {!claims ? (
            <div className="py-16 flex justify-center"><Spinner /></div>
          ) : filtered.length === 0 ? (
            <p className="py-16 text-center text-sm text-ink-500">
              {claims.length === 0 ? 'No PhilHealth claims yet. They appear here automatically when a PhilHealth patient\'s statement of account is posted, or when they are discharged or referred.' : 'No claims match this filter.'}
            </p>
          ) : (
            <ul className="divide-y divide-ink-100">
              {filtered.map((c) => {
                const st = statusOf(c);
                const pkgText = (c.packages || []).map((p) => p.label).join(', ') || 'No package';
                return (
                  <li key={c.id}>
                    <button onClick={() => setOpenId(c.id)} className="w-full text-left px-4 py-3.5 hover:bg-ink-50/70 transition flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      <div className="flex-1 min-w-[12rem]">
                        <p className="text-sm font-semibold text-ink-900">{c.patient_name || `Admission #${c.admission_id}`}</p>
                        <p className="text-xs text-ink-500 mt-0.5">{pkgText} · left {formatDay(c.discharged_at)}</p>
                        {c.deficiency_note && c.status === 'returned' && (
                          <p className="text-xs text-amber-800 mt-1">PhilHealth noted: {c.deficiency_note}</p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-bold text-ink-900">{peso(c.package_amount)}</p>
                        <p className={`text-xs mt-0.5 ${deadlineTone(c)}`}>
                          {deadlineLabel(c)}
                        </p>
                      </div>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <details className="rounded-lg border border-ink-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-semibold text-ink-900">How this works</summary>
          <ol className="mt-3 space-y-2 text-sm text-ink-600 list-decimal list-inside">
            <li>A PhilHealth patient's claim appears here as soon as the cashier posts the statement of account — or at discharge/referral if that comes first.</li>
            <li>Encode the claim in the PhilHealth eClaims portal, then click the claim and choose <span className="font-medium">Mark as submitted</span> with the reference number.</li>
            <li>When PhilHealth pays, mark it <span className="font-medium">paid</span>. If they return it for missing documents, fix them and mark it <span className="font-medium">submitted</span> again — you have 60 days from their notice.</li>
            <li>Claims turn red near the 60-day filing deadline — file before then or the money is lost.</li>
          </ol>
        </details>
      </div>

      {openClaim && (
        <ClaimDetail
          claim={openClaim}
          canEdit={canEdit}
          onClose={() => setOpenId(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}
