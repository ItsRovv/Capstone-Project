import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import { Topbar } from '../components/Topbar';
import { Card } from '../components/UI/Card';
import { Button } from '../components/UI/Button';
import { Input, Select, Textarea } from '../components/UI/Input';
import { Modal } from '../components/UI/Modal';
import { Badge } from '../components/UI/Badge';
import { EmptyState } from '../components/UI/EmptyState';
import { ListSkeleton, Swap } from '../components/UI/Skeleton';
import { useToast } from '../components/UI/Toast';
import { useAuth } from '../contexts/AuthContext';
import { canEditModule } from '../lib/modules';
import { claimsService, apiError } from '../services/claimsService';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

const STATUSES = ['not_submitted', 'submitted', 'returned', 'paid', 'denied'];
const STATUS_META = {
  not_submitted: { label: 'Not submitted', tone: 'default' },
  submitted: { label: 'Submitted', tone: 'info' },
  returned: { label: 'Returned / deficient', tone: 'warning' },
  paid: { label: 'Paid', tone: 'success' },
  denied: { label: 'Denied', tone: 'danger' }
};
const LABEL_META = {
  awaiting_filing: { label: 'Awaiting filing', tone: 'default' },
  awaiting_payment: { label: 'Awaiting payment', tone: 'warning' },
  partially_paid: { label: 'Partially paid', tone: 'info' },
  reimbursed: { label: 'Reimbursed', tone: 'success' }
};
const PACKAGE_LABELS = {
  ANV01: 'ANC 1st trimester', ANV02: 'ANC 2nd trimester', ANV03: 'ANC 3rd trimester',
  PPC01: 'Postpartum care', TDAP1: 'TDAP 1st dose', TDAP2: 'TDAP 2nd dose',
  NSDBF: 'Normal delivery (lying-in)', '99460': 'Newborn care package',
  MCP: 'Maternity care package', NSD: 'Normal delivery'
};

const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const day = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
const pkgText = (codes) => (Array.isArray(codes) ? codes : []).map((c) => PACKAGE_LABELS[c] || c).join(', ');

// PhilHealth gives 60 days from discharge to file a claim (CF1/CF2 reminders).
// Worklist groups mirror the revenue-cycle pattern: actionable buckets first,
// oldest-at-risk on top inside each, settled claims last and newest first.
const FILING_DAYS = 60;

// The stored status and the money can disagree — reimbursement is often
// recorded without flipping status to 'paid'. Derive the effective state from
// both so a claim never shows "Not submitted" next to "Reimbursed".
function effectiveStatus(c) {
  if (['returned', 'denied'].includes(c.status)) return c.status;
  if (c.label === 'reimbursed') return 'paid';
  if (c.label === 'partially_paid' || c.label === 'awaiting_payment') return 'submitted';
  return 'not_submitted';
}

function claimBucket(c) {
  if (['returned', 'denied'].includes(c.status)) return 'attention';
  if (c.label === 'reimbursed') return 'paid';
  if (c.label === 'awaiting_filing') return 'file';
  return 'pay';
}

const CLAIM_GROUPS = [
  { key: 'file', label: 'Needs filing', bucket: 'file', oldestFirst: true },
  { key: 'pay', label: 'Awaiting payment', bucket: 'pay', oldestFirst: true },
  { key: 'attention', label: 'Needs attention', bucket: 'attention', oldestFirst: true },
  { key: 'paid', label: 'Paid / settled', bucket: 'paid', oldestFirst: false }
];

function filingDeadline(c) {
  if (!c.discharged_at) return null;
  const left = FILING_DAYS - Math.floor((Date.now() - new Date(c.discharged_at).getTime()) / 86400000);
  return left;
}

const blankForm = {
  status: 'not_submitted', claim_number: '', transmittal_no: '', transmission_control_no: '',
  filed_at: '', paid_at: '', amount_received: '', deficiency_note: '', denial_reason: '',
  notes: '', member_pin: '', package_amount: '', package_rate: '', package_code: ''
};

export function PhilHealthClaims() {
  const { onOpenMenu } = useOutletContext();
  const toast = useToast();
  const { user } = useAuth();
  const canEdit = canEditModule(user, 'philhealth-claims');

  const [tab, setTab] = useState('claims'); // claims | consult-packages | history
  const [status, setStatus] = useState('');
  const [searchParams] = useSearchParams();
  // Plain state — fresh every visit, unless deep-linked with ?q= from the bell.
  const [q, setQ] = useState(() => searchParams.get('q') || '');
  const qParam = searchParams.get('q');
  useEffect(() => { if (qParam) setQ(qParam); }, [qParam]);
  const [claims, setClaims] = useState(null);
  const [packages, setPackages] = useState(null);
  const [events, setEvents] = useState(null);
  const [editing, setEditing] = useState(null); // { kind: 'claim'|'package', ...record }
  const [form, setForm] = useState(blankForm);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) { setClaims(null); setPackages(null); }
    try {
      // Fetch unfiltered — filtering and grouping happen client-side so the
      // summary cards always reflect every claim, not just the filtered view.
      const [c, p, e] = await Promise.all([
        claimsService.list(),
        claimsService.consultPackages(),
        claimsService.events()
      ]);
      setClaims(c);
      setPackages(p);
      setEvents(e);
    } catch (err) {
      if (!silent) {
        toast.error(apiError(err, 'Could not load PhilHealth claims'));
        setClaims([]);
        setPackages([]);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { load(); }, [load]);
  useAutoRefresh(() => load(true), 10000);

  const summary = useMemo(() => {
    const list = claims || [];
    const expected = list.reduce((s, c) => s + Number(c.expected || 0), 0);
    const received = list.reduce((s, c) => s + Number(c.amount_received || 0), 0);
    const outstanding = list.filter((c) => c.label !== 'reimbursed' && c.status !== 'denied');
    return {
      total: list.length,
      outstanding: outstanding.length,
      expected, received,
      balance: expected - received
    };
  }, [claims]);

  // Client-side filter + worklist grouping. Actionable groups sort oldest-first
  // (the 60-day filing clock), settled claims sort newest-first.
  const groups = useMemo(() => {
    let list = claims || [];
    if (status) list = list.filter((c) => effectiveStatus(c) === status);
    const s = q.trim().toLowerCase().replace(/\s+/g, ' ');
    if (s) {
      list = list.filter((c) =>
        (c.patient_name || '').toLowerCase().replace(/\s+/g, ' ').includes(s) ||
        (c.member_pin || '').toLowerCase().includes(s) ||
        (c.claim_number || '').toLowerCase().includes(s));
    }
    const sortKey = (c) => new Date(c.discharged_at || c.filed_at || c.updated_at || 0).getTime();
    return CLAIM_GROUPS
      .map((g) => ({
        ...g,
        items: list
          .filter((c) => claimBucket(c) === g.bucket)
          .sort((a, b) => (g.oldestFirst ? sortKey(a) - sortKey(b) : sortKey(b) - sortKey(a)))
      }))
      .filter((g) => g.items.length > 0);
  }, [claims, status, q]);

  const query = q.trim().toLowerCase().replace(/\s+/g, ' ');
  const visiblePackages = useMemo(() => {
    const list = packages || [];
    if (!query) return list;
    return list.filter((p) =>
      `${p.first_name || ''} ${p.last_name || ''}`.toLowerCase().replace(/\s+/g, ' ').includes(query) ||
      (p.philhealth_package || '').toLowerCase().includes(query) ||
      (p.claim_package_code || '').toLowerCase().includes(query) ||
      (p.consultation_type || '').toLowerCase().includes(query));
  }, [packages, query]);
  const visibleEvents = useMemo(() => {
    const list = events || [];
    if (!query) return list;
    return list.filter((e) =>
      (e.patient_name || '').toLowerCase().replace(/\s+/g, ' ').includes(query) ||
      (e.detail || '').toLowerCase().includes(query) ||
      (e.user_name || '').toLowerCase().includes(query));
  }, [events, query]);

  function openEdit(claim) {
    setEditing({ kind: 'claim', record: claim });
    setForm({
      status: claim.status || 'not_submitted',
      claim_number: claim.claim_number || '',
      transmittal_no: claim.transmittal_no || '',
      transmission_control_no: claim.transmission_control_no || '',
      filed_at: claim.filed_at ? String(claim.filed_at).slice(0, 10) : '',
      paid_at: claim.paid_at ? String(claim.paid_at).slice(0, 10) : '',
      amount_received: claim.amount_received === null || claim.amount_received === undefined ? '' : String(claim.amount_received),
      deficiency_note: claim.deficiency_note || '',
      denial_reason: claim.denial_reason || '',
      notes: claim.notes || '',
      member_pin: claim.member_pin || '',
      package_amount: claim.package_amount === null || claim.package_amount === undefined ? '' : String(claim.package_amount),
      package_rate: '', package_code: ''
    });
  }

  function openPackageEdit(row) {
    setEditing({ kind: 'package', record: row });
    setForm({
      status: row.claim_status || 'not_submitted',
      claim_number: row.claim_number || '',
      transmittal_no: row.transmittal_no || '',
      transmission_control_no: row.transmission_control_no || '',
      filed_at: row.filed_at ? String(row.filed_at).slice(0, 10) : '',
      paid_at: row.paid_at ? String(row.paid_at).slice(0, 10) : '',
      amount_received: row.amount_received === null || row.amount_received === undefined ? '' : String(row.amount_received),
      deficiency_note: row.deficiency_note || '',
      denial_reason: row.denial_reason || '',
      notes: row.claim_notes || '',
      member_pin: '', package_amount: '',
      package_rate: row.package_rate === null || row.package_rate === undefined ? '' : String(row.package_rate),
      package_code: row.claim_package_code || row.philhealth_package || ''
    });
  }

  async function save() {
    setSaving(true);
    try {
      const payload = {
        status: form.status,
        claim_number: form.claim_number.trim() || null,
        transmittal_no: form.transmittal_no.trim() || null,
        transmission_control_no: form.transmission_control_no.trim() || null,
        filed_at: form.filed_at || null,
        paid_at: form.paid_at || null,
        amount_received: form.amount_received === '' ? null : Number(form.amount_received),
        deficiency_note: form.deficiency_note.trim() || null,
        denial_reason: form.denial_reason.trim() || null,
        notes: form.notes.trim() || null
      };
      if (editing.kind === 'package') {
        payload.package_code = form.package_code || null;
        payload.package_rate = form.package_rate === '' ? null : Number(form.package_rate);
        await claimsService.updatePackage(editing.record.consultation_id, payload);
      } else {
        payload.member_pin = form.member_pin.trim() || null;
        payload.package_amount = form.package_amount === '' ? null : Number(form.package_amount);
        await claimsService.update(editing.record.id, payload);
      }
      toast.success('Claim updated');
      setEditing(null);
      await load(true);
    } catch (err) {
      toast.error(apiError(err, 'Could not save the claim'));
    } finally {
      setSaving(false);
    }
  }

  const needsRef = form.status === 'submitted' || form.status === 'returned';
  const needsDeficiency = form.status === 'returned';
  const needsDenial = form.status === 'denied';
  // Mirror the backend's transition rules so Save can't be pressed into a
  // guaranteed 400 — same checks PhilhealthClaim.setStatus / ConsultPackageClaim.setStatus enforce.
  const saveBlocker = !editing ? null
    : needsRef && !form.transmittal_no.trim() && !form.claim_number.trim() ? 'Enter the transmittal or claim reference number PhilHealth gave.'
    : needsDeficiency && !form.deficiency_note.trim() ? 'Tell us what PhilHealth said is missing or wrong.'
    : needsDenial && !form.denial_reason.trim() ? 'Record why PhilHealth denied the claim.'
    : null;

  return (
    <div className="h-full flex flex-col">
      <Topbar title="PhilHealth Claims" onMenuClick={onOpenMenu} search={q} onSearchChange={setQ} />
      <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { key: 'claims', label: 'Delivery Claims' },
            { key: 'consult-packages', label: 'Consultation Visit Claims' },
            { key: 'history', label: 'History' }
          ].map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition ${
                tab === t.key ? 'bg-primary-600 text-white border-primary-600' : 'bg-white text-ink-600 border-ink-200 hover:border-primary-300'
              }`}>
              {t.label}
            </button>
          ))}
        </div>

        {query && (
          <p className="text-xs text-ink-500 px-1">
            Filtering by “{q.trim()}” — clear the search to see everything.
          </p>
        )}

        {tab === 'claims' && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: 'Claims tracked', value: summary.total },
                { label: 'Open claims', value: summary.outstanding },
                { label: 'Expected', value: peso(summary.expected) },
                { label: 'Received / balance', value: `${peso(summary.received)} / ${peso(summary.balance)}` }
              ].map((s) => (
                <Card key={s.label} className="p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">{s.label}</p>
                  <p className="text-lg font-bold text-ink-900 mt-0.5">{s.value}</p>
                </Card>
              ))}
            </div>

            <Card className="p-3">
              <div className="flex flex-wrap gap-2 items-center">
                <div className="w-56">
                  <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                    <option value="">All statuses</option>
                    {STATUSES.map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
                  </Select>
                </div>
              </div>
            </Card>

            <Swap loading={!claims} skeleton={<ListSkeleton rows={4} />}>{groups.length === 0 ? (
              query ? (
                <Card><EmptyState title={`No claims match “${q.trim()}”`} description="Try a patient name, PIN, or claim number." /></Card>
              ) : (
                <Card><EmptyState title="No delivery claims" description="Claims appear here once a PhilHealth stay is discharged or referred — NSDBF, newborn care package, or step-up referral benefits, filed on Claim Form 4." /></Card>
              )
            ) : (
              groups.map((g) => (
                <div key={g.key} className="space-y-2">
                  <div className="flex items-center gap-2 px-1">
                    <h3 className="text-sm font-semibold text-ink-700">{g.label}</h3>
                    <span className="text-xs text-ink-400">{g.items.length}</span>
                    {g.key === 'file' && <span className="text-[11px] text-ink-400">oldest first — 60-day filing deadline</span>}
                  </div>
                  {g.items.map((c) => {
                    const sm = STATUS_META[effectiveStatus(c)] || STATUS_META.not_submitted;
                    const lm = LABEL_META[c.label] || LABEL_META.awaiting_filing;
                    const deadline = effectiveStatus(c) === 'not_submitted' ? filingDeadline(c) : null;
                    return (
                      <Card key={c.id} className="p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-semibold text-ink-900">{c.patient_name || '—'}</p>
                            <p className="text-xs text-ink-500 mt-0.5">
                              {pkgText(c.package_codes) || 'PhilHealth stay'}
                              {c.claim_type === 'step_up_referral' ? ` · step-up referral${c.benefit_amount ? ` (${peso(c.benefit_amount)})` : ''}` : ''}
                              {c.member_pin ? ` · PIN ${c.member_pin}` : ''}
                            </p>
                            <p className="text-[11px] text-ink-400 mt-1">
                              {c.discharged_at ? `Discharged ${day(c.discharged_at)}` : 'Awaiting discharge'}
                              {c.filed_at ? ` · filed ${day(c.filed_at)}` : ''}
                              {c.paid_at ? ` · paid ${day(c.paid_at)}` : ''}
                              {c.updated_by_name ? ` · last updated by ${c.updated_by_name}` : ''}
                            </p>
                            {deadline !== null ? (
                              <p className={`text-[11px] font-medium mt-1 ${deadline < 0 ? 'text-red-600' : deadline <= 14 ? 'text-amber-700' : 'text-ink-500'}`}>
                                {deadline < 0
                                  ? `${-deadline} day${-deadline === 1 ? '' : 's'} past the filing deadline`
                                  : `${deadline} day${deadline === 1 ? '' : 's'} left to file`}
                              </p>
                            ) : effectiveStatus(c) === 'not_submitted' && (
                              <p className="text-[11px] text-ink-400 mt-1">The 60-day filing clock starts at discharge.</p>
                            )}
                            {(c.deficiency_note || c.denial_reason) && (
                              <p className={`text-xs mt-1 ${c.denial_reason ? 'text-red-600' : 'text-amber-700'}`}>
                                {c.denial_reason ? `Denied: ${c.denial_reason}` : `Deficiency: ${c.deficiency_note}`}
                              </p>
                            )}
                          </div>
                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            <div className="flex gap-1.5">
                              <Badge tone={sm.tone}>{sm.label}</Badge>
                              <Badge tone={lm.tone}>{lm.label}</Badge>
                            </div>
                            <p className="text-sm font-semibold text-ink-800">
                              {peso(c.amount_received ?? 0)} <span className="text-ink-400 font-normal">/ {peso(c.expected)}</span>
                            </p>
                            {c.amount_received != null && Number(c.expected) > Number(c.amount_received) && (
                              <p className="text-xs font-medium text-amber-700">{peso(Number(c.expected) - Number(c.amount_received))} left to claim</p>
                            )}
                            {canEdit && <Button variant="secondary" onClick={() => openEdit(c)}>Update</Button>}
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              ))
            )}</Swap>
          </>
        )}

        {tab === 'consult-packages' && (
          <Card className="p-4">
            <p className="text-xs text-ink-500 mb-3">
              ANC/postpartum packages availed during consultations — ambulatory benefits claimed per visit (no Claim Form 4 needed). Track each one's reimbursement
              (claimed → paid → deficient → denied) the same way as delivery claims.
            </p>
            <Swap loading={!packages} skeleton={<ListSkeleton rows={4} />}>{visiblePackages.length === 0 ? (
              query ? (
                <EmptyState title={`No packages match “${q.trim()}”`} description="Try a patient name or package code." />
              ) : (
                <EmptyState title="No packages availed yet" description="Packages picked in a prenatal or postnatal consult appear here." />
              )
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wider text-ink-500 border-b border-ink-100">
                      <th className="py-2 pr-4">Date</th>
                      <th className="py-2 pr-4">Patient</th>
                      <th className="py-2 pr-4">Visit</th>
                      <th className="py-2 pr-4">Package</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 text-right">Received / expected</th>
                      {canEdit && <th className="py-2 pl-4"></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {visiblePackages.map((p) => {
                      const eff = { status: p.claim_status, label: p.claim_label };
                      const sm = STATUS_META[effectiveStatus(eff)] || STATUS_META.not_submitted;
                      const lm = LABEL_META[p.claim_label] || LABEL_META.awaiting_filing;
                      const expected = Number(p.package_rate || 0);
                      return (
                        <tr key={p.consultation_id} className="border-b border-ink-50 last:border-0">
                          <td className="py-2 pr-4 whitespace-nowrap">{day(p.visit_date)}</td>
                          <td className="py-2 pr-4 font-medium text-ink-800">{[p.first_name, p.last_name].filter(Boolean).join(' ') || '—'}</td>
                          <td className="py-2 pr-4 capitalize">{(p.consultation_type || '').replace('_', ' ') || '—'}</td>
                          <td className="py-2 pr-4">{PACKAGE_LABELS[p.claim_package_code || p.philhealth_package] || p.philhealth_package}</td>
                          <td className="py-2 pr-4">
                            <div className="flex gap-1">
                              <Badge tone={sm.tone}>{sm.label}</Badge>
                              <Badge tone={lm.tone}>{lm.label}</Badge>
                            </div>
                            {(p.deficiency_note || p.denial_reason) && (
                              <p className={`text-[11px] mt-1 ${p.denial_reason ? 'text-red-600' : 'text-amber-700'}`}>
                                {p.denial_reason ? `Denied: ${p.denial_reason}` : `Deficiency: ${p.deficiency_note}`}
                              </p>
                            )}
                          </td>
                          <td className="py-2 text-right whitespace-nowrap">
                            {peso(p.amount_received ?? 0)} <span className="text-ink-400">/ {peso(expected || p.philhealth_total)}</span>
                          </td>
                          {canEdit && (
                            <td className="py-2 pl-4 text-right">
                              <Button variant="secondary" onClick={() => openPackageEdit(p)}>Update</Button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}</Swap>
          </Card>
        )}

        {tab === 'history' && (
          <Card className="p-4">
            <p className="text-xs text-ink-500 mb-3">
              Every reimbursement event across stay claims and consultation packages — filings, status changes and payments, newest first.
            </p>
            <Swap loading={!events} skeleton={<ListSkeleton rows={4} />}>{visibleEvents.length === 0 ? (
              query ? (
                <EmptyState title={`No history matches “${q.trim()}”`} description="Try a patient name or event detail." />
              ) : (
                <EmptyState title="No history yet" description="Events appear here when a claim is filed, its status changes, or a payment is recorded." />
              )
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wider text-ink-500 border-b border-ink-100">
                      <th className="py-2 pr-4">When</th>
                      <th className="py-2 pr-4">Patient</th>
                      <th className="py-2 pr-4">Claim</th>
                      <th className="py-2 pr-4">Event</th>
                      <th className="py-2 pr-4">Details</th>
                      <th className="py-2 text-right">By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleEvents.map((e) => (
                      <tr key={e.id} className="border-b border-ink-50 last:border-0 align-top">
                        <td className="py-2 pr-4 whitespace-nowrap text-ink-600">
                          {new Date(e.created_at).toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
                        </td>
                        <td className="py-2 pr-4 font-medium text-ink-800">{e.patient_name || '—'}</td>
                        <td className="py-2 pr-4 whitespace-nowrap text-ink-500">
                          {e.kind === 'stay' ? 'Stay claim' : 'Consult package'}
                        </td>
                        <td className="py-2 pr-4 whitespace-nowrap">
                          {e.event === 'status' && e.status_to && (
                            <span className="inline-flex items-center gap-1">
                              {e.status_from && <Badge tone={STATUS_META[e.status_from]?.tone || 'default'}>{STATUS_META[e.status_from]?.label || e.status_from}</Badge>}
                              <span className="text-ink-400">→</span>
                              <Badge tone={STATUS_META[e.status_to]?.tone || 'default'}>{STATUS_META[e.status_to]?.label || e.status_to}</Badge>
                            </span>
                          )}
                          {e.event === 'payment' && <Badge tone="success">Payment</Badge>}
                          {e.event === 'created' && <Badge tone="info">Tracking started</Badge>}
                        </td>
                        <td className="py-2 pr-4 text-ink-600">
                          {e.event === 'payment' && e.amount != null && <span className="font-semibold text-emerald-700">{peso(e.amount)} received · </span>}
                          {e.detail || ''}
                        </td>
                        <td className="py-2 text-right whitespace-nowrap text-ink-500">{e.user_name || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}</Swap>
          </Card>
        )}
      </div>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Update claim — ${editing?.kind === 'package' ? [editing?.record?.first_name, editing?.record?.last_name].filter(Boolean).join(' ') : editing?.record?.patient_name || ''}`} size="lg"
        footer={<>
          <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={saving || !!saveBlocker}>Save claim</Button>
        </>}>
        {saveBlocker && <p className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 mb-3">{saveBlocker}</p>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Status</span>
            <Select className="mt-1" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
            </Select>
          </label>
          {editing?.kind === 'claim' && (
            <label className="block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">PhilHealth PIN</span>
              <Input className="mt-1" value={form.member_pin} onChange={(e) => setForm((f) => ({ ...f, member_pin: e.target.value }))} />
            </label>
          )}
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Claim no.</span>
            <Input className="mt-1" value={form.claim_number} onChange={(e) => setForm((f) => ({ ...f, claim_number: e.target.value }))} />
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Transmittal / ref no.{needsRef ? ' *' : ''}</span>
            <Input className="mt-1" value={form.transmittal_no} onChange={(e) => setForm((f) => ({ ...f, transmittal_no: e.target.value }))} />
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Transmission control no.</span>
            <Input className="mt-1" value={form.transmission_control_no} onChange={(e) => setForm((f) => ({ ...f, transmission_control_no: e.target.value }))} />
          </label>
          {editing?.kind === 'package' ? (
            <>
              <label className="block">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Package code</span>
                <Input className="mt-1" value={form.package_code} onChange={(e) => setForm((f) => ({ ...f, package_code: e.target.value }))} placeholder="e.g. ANV01" />
              </label>
              <label className="block">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Package rate (expected)</span>
                <Input type="number" min="0" step="0.01" className="mt-1" value={form.package_rate} onChange={(e) => setForm((f) => ({ ...f, package_rate: e.target.value }))} />
              </label>
            </>
          ) : (
            <label className="block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Expected amount</span>
              <Input type="number" min="0" step="0.01" className="mt-1" value={form.package_amount} onChange={(e) => setForm((f) => ({ ...f, package_amount: e.target.value }))} />
            </label>
          )}
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Filed on</span>
            <Input type="date" className="mt-1" value={form.filed_at} onChange={(e) => setForm((f) => ({ ...f, filed_at: e.target.value }))} />
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Amount received</span>
            <Input type="number" min="0" step="0.01" className="mt-1" value={form.amount_received} onChange={(e) => setForm((f) => ({ ...f, amount_received: e.target.value }))} />
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Paid on</span>
            <Input type="date" className="mt-1" value={form.paid_at} onChange={(e) => setForm((f) => ({ ...f, paid_at: e.target.value }))} />
          </label>
          {needsDeficiency && (
            <label className="block md:col-span-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-700">Deficiency note *</span>
              <Textarea className="mt-1" rows={2} value={form.deficiency_note} onChange={(e) => setForm((f) => ({ ...f, deficiency_note: e.target.value }))} placeholder="What PhilHealth said is missing or wrong" />
            </label>
          )}
          {needsDenial && (
            <label className="block md:col-span-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-red-700">Denial reason *</span>
              <Textarea className="mt-1" rows={2} value={form.denial_reason} onChange={(e) => setForm((f) => ({ ...f, denial_reason: e.target.value }))} placeholder="Why PhilHealth denied the claim" />
            </label>
          )}
          <label className="block md:col-span-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Notes</span>
            <Textarea className="mt-1" rows={2} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
          </label>
        </div>
      </Modal>
    </div>
  );
}
