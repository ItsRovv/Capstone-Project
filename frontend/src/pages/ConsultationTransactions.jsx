import { useEffect, useState } from 'react';
import { useOutletContext, Link, useSearchParams } from 'react-router-dom';
import { Topbar } from '../components/Topbar';
import { Card } from '../components/UI/Card';
import { Button } from '../components/UI/Button';
import { Spinner } from '../components/UI/Spinner';
import { Swap, ListSkeleton } from '../components/UI/Skeleton';
import { Magnetic } from '../components/UI/Magnetic';
import { Modal } from '../components/UI/Modal';
import { Icon } from '../components/Icon';
import { useToast } from '../components/UI/Toast';
import { useAuth } from '../contexts/AuthContext';
import { patientService } from '../services/patientService';
import { consultationService } from '../services/consultationService';
import { consultationTransactionService } from '../services/consultationTransactionService';
import { admissionService, clinicService } from '../services/admissionService';
import { ReceiptPrint } from '../components/ReceiptPrint';
import { Input, Select } from '../components/UI/Input';
import { TransactionForm } from '../components/TransactionForm';
import { apiError } from '../services/api';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { useDraftState } from '../hooks/useFormDraft';

function formatDateTime(d) {
  if (!d) return '—';
  return new Date(d).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function formatCurrency(n) {
  return `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDay(d) {
  return d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;
}

// PhilHealth reimbursement state on a transaction — same story the claims
// worklist tells, condensed to one line so the cashier never has to ask.
const PH_TONES = {
  reimbursed: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  partially_paid: 'text-sky-700 bg-sky-50 border-sky-200',
  awaiting_payment: 'text-amber-700 bg-amber-50 border-amber-200',
  awaiting_filing: 'text-violet-700 bg-violet-50 border-violet-200'
};
const PH_TEXT = {
  reimbursed: 'Reimbursed',
  partially_paid: 'Partially paid',
  awaiting_payment: 'Awaiting payment',
  awaiting_filing: 'Awaiting filing'
};

function phDisplay(claim) {
  if (claim.status === 'returned' || claim.status === 'denied') {
    return {
      text: claim.status === 'returned' ? 'Returned by PhilHealth' : 'Denied by PhilHealth',
      cls: claim.status === 'returned' ? 'text-amber-700 bg-amber-50 border-amber-200' : 'text-red-700 bg-red-50 border-red-200'
    };
  }
  const key = PH_TEXT[claim.label] ? claim.label : 'awaiting_filing';
  return { text: PH_TEXT[key], cls: PH_TONES[key] };
}

const SUMMARY_ACCENTS = {
  primary: { card: 'bg-primary-50/60 border-primary-200', value: 'text-primary-700' },
  violet: { card: 'bg-violet-50/60 border-violet-200', value: 'text-violet-700' },
  emerald: { card: 'bg-emerald-50/60 border-emerald-200', value: 'text-emerald-700' }
};

function SummaryCard({ title, value, accent = 'primary', className = '', onClick }) {
  const a = SUMMARY_ACCENTS[accent] || SUMMARY_ACCENTS.primary;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left w-full rounded-lg border ${a.card} p-3 sm:p-4 ${className} ${onClick ? 'cursor-pointer hover:shadow-sm hover:brightness-[0.98] transition' : ''}`}
    >
      <p className="text-[11px] sm:text-xs font-bold text-ink-400 uppercase tracking-wider leading-tight">{title}</p>
      <p className={`text-lg sm:text-xl xl:text-2xl font-bold mt-1 whitespace-nowrap leading-tight tabular-nums ${a.value}`}>{value}</p>
    </button>
  );
}

export function ConsultationTransactions() {
  const { onOpenMenu } = useOutletContext();
  const toast = useToast();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const canManage = ['clinical_consultant', 'midwife_staff', 'clinical_staff', 'admission_staff'].includes(user?.role);
  const [grouped, setGrouped] = useState([]);
  const [loading, setLoading] = useState(true);
  const [allPatients, setAllPatients] = useState([]);
  // Plain state, not a persisted draft — a search should never survive a
  // page visit and silently hide rows on the next one.
  const [patientSearch, setPatientSearch] = useState('');
  const [txQuery, setTxQuery] = useState('');
  const [ctype, setCtype] = useDraftState('transactions:ctype', 'all');
  const emptyModal = { open: false, patientId: null, patientName: '', consultations: [], admissions: [], mode: null };
  const [addModal, setAddModal] = useState(emptyModal);
  const [submitting, setSubmitting] = useState(false);
  const [expandedPatients, setExpandedPatients] = useState(new Set());
  const [breakdown, setBreakdown] = useState(null); // 'oop' | 'philhealth' | 'overall'
  const [printingGroup, setPrintingGroup] = useState(null);
  const [printReceipts, setPrintReceipts] = useState([]); // [{ transaction, patient, admission, consultation, settings }]
  // Per-patient "add items" — pick the stay's transaction, then edit it with
  // the same form the top "Add transaction" button uses.
  const emptyEditTx = { open: false, patient: null, transactions: [], consultations: [], admissions: [], selectedId: null };
  const [editTx, setEditTx] = useState(emptyEditTx);

  async function load(silent = false) {
    if (!silent) setLoading(true);
    try {
      const [patientsRes, allTransactions] = await Promise.all([
        patientService.list('', { page: 1, limit: 200 }),
        consultationTransactionService.listAll().catch(() => [])
      ]);
      const patients = patientsRes.data || [];
      setAllPatients(patients);
      const txMap = new Map();
      for (const t of allTransactions) {
        if (!txMap.has(t.patient_id)) txMap.set(t.patient_id, []);
        txMap.get(t.patient_id).push(t);
      }
      const groups = patients
        .map((p) => ({
          patient: p,
          transactions: (txMap.get(p.id) || []).sort(
            (a, b) => new Date(b.transaction_date) - new Date(a.transaction_date)
          )
        }))
        .filter((g) => g.transactions.length > 0)
        .sort((a, b) => {
          const aLast = new Date(a.transactions[0]?.transaction_date || 0);
          const bLast = new Date(b.transactions[0]?.transaction_date || 0);
          return bLast - aLast;
        });
      setGrouped(groups);
      const focus = Number(searchParams.get('patient'));
      if (!silent && focus && groups.some((g) => g.patient.id === focus)) setExpandedPatients(new Set([focus]));
    } catch (err) {
      if (!silent) toast.error(apiError(err, 'Failed to load transactions'));
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Silent background refresh — transaction list stays live.
  useAutoRefresh(() => load(true), 3000);

  // Summary totals: total_amount is the patient OOP side, philhealth_total the
  // receivable side — disjoint fields on every transaction, so the overall
  // total is their sum.
  const txCount = grouped.reduce((s, g) => s + g.transactions.length, 0);
  const query = txQuery.trim().toLowerCase().replace(/\s+/g, ' ');
  const visibleGrouped = query
    ? grouped.filter((g) => `${g.patient.first_name} ${g.patient.last_name}`.toLowerCase().replace(/\s+/g, ' ').includes(query))
    : grouped;
  const visibleTxCount = visibleGrouped.reduce((s, g) => s + g.transactions.length, 0);
  const oopTotal = grouped.reduce((s, g) => s + g.transactions.reduce((a, t) => a + Number(t.total_amount || 0), 0), 0);
  const phTotal = grouped.reduce((s, g) => s + g.transactions.reduce((a, t) => a + Number(t.philhealth_total || 0), 0), 0);
  const breakdownMeta = {
    oop: {
      title: 'Patient balance (OOP)',
      total: oopTotal,
      hint: 'Charged items and bed charges — collected from the patient in cash at the clinic.'
    },
    philhealth: {
      title: 'PhilHealth receivable',
      total: phTotal,
      hint: 'Package amounts billed to PhilHealth — reimbursed to the clinic later, never collected from the patient.'
    },
    overall: {
      title: 'Overall total',
      total: oopTotal + phTotal,
      hint: 'Everything billed across all transactions — patient payments plus PhilHealth claims.'
    }
  }[breakdown] || null;
  const breakdownRows = breakdown
    ? grouped
        .map((g) => ({
          id: g.patient.id,
          name: `${g.patient.first_name} ${g.patient.last_name}`,
          oop: g.transactions.reduce((a, t) => a + Number(t.total_amount || 0), 0),
          ph: g.transactions.reduce((a, t) => a + Number(t.philhealth_total || 0), 0)
        }))
        .filter((r) => (breakdown === 'oop' ? r.oop > 0 : breakdown === 'philhealth' ? r.ph > 0 : r.oop + r.ph > 0))
        .sort((a, b) =>
          breakdown === 'philhealth' ? b.ph - a.ph
          : breakdown === 'oop' ? b.oop - a.oop
          : (b.oop + b.ph) - (a.oop + a.ph)
        )
    : [];

  async function openAddModal(patient) {
    setCtype('all');
    setAddModal({
      open: true,
      patientId: patient.id,
      patientName: `${patient.first_name} ${patient.last_name}`,
      consultations: [],
      admissions: [],
      mode: null
    });
    try {
      const [consultations, admissions] = await Promise.all([
        consultationService.listForPatient(patient.id).catch(() => []),
        admissionService.forPatient(patient.id).catch(() => [])
      ]);
      setAddModal((m) => (m.patientId === patient.id ? { ...m, consultations, admissions } : m));
    } catch {
      // Non-fatal — form still works without the optional links.
    }
  }

  async function handleAddTransaction(payload) {
    setSubmitting(true);
    try {
      await consultationTransactionService.create(payload);
      toast.success('Transaction recorded');
      setAddModal(emptyModal);
      load();
    } catch (err) {
      toast.error(apiError(err, 'Could not save transaction'));
      throw err;
    } finally {
      setSubmitting(false);
    }
  }

  // Per-patient "Add" — open the same transaction form used by "Add
  // transaction", but pointed at the patient's existing record so staff can
  // add items the doctor forgot to bill.
  async function openEditTx(g) {
    setEditTx({ ...emptyEditTx, open: true, patient: g.patient, transactions: g.transactions, selectedId: g.transactions[0]?.id ?? null });
    try {
      const [consultations, admissions] = await Promise.all([
        consultationService.listForPatient(g.patient.id).catch(() => []),
        admissionService.forPatient(g.patient.id).catch(() => [])
      ]);
      setEditTx((m) => (m.open && m.patient?.id === g.patient.id ? { ...m, consultations, admissions } : m));
    } catch {
      // Non-fatal — the form still works without the optional links.
    }
  }

  async function handleUpdateTransaction(payload) {
    setSubmitting(true);
    try {
      // The form only edits the links relevant to its mode — keep the other
      // link the transaction already had (e.g. a stay link on a consult tx).
      const original = editTx.transactions.find((t) => t.id === editTx.selectedId);
      await consultationTransactionService.update(editTx.selectedId, {
        ...payload,
        transaction_date: original?.transaction_date,
        consultation_id: payload.consultation_id || original?.consultation_id || null,
        admission_id: payload.admission_id || original?.admission_id || null
      });
      toast.success('Transaction updated');
      setEditTx(emptyEditTx);
      load();
    } catch (err) {
      toast.error(apiError(err, 'Could not update transaction'));
      throw err;
    } finally {
      setSubmitting(false);
    }
  }

  // Fetch whatever the receipts need (letterhead, linked stay/visit), mount the
  // print-only receipts, then open the print dialog.
  async function receiptsFor(transactions, patient) {
    const [settingsRows, details] = await Promise.all([
      clinicService.settings().catch(() => []),
      Promise.all(
        transactions.map((t) =>
          Promise.all([
            t.admission_id
              ? admissionService.get(t.admission_id).then((d) => (d?.admission ? { ...d.admission, discharged_at: d?.discharge?.discharged_at } : null)).catch(() => null)
              : Promise.resolve(null),
            t.consultation_id ? consultationService.get(t.consultation_id).catch(() => null) : Promise.resolve(null)
          ])
        )
      )
    ]);
    const settings = Object.fromEntries((settingsRows || []).map((s) => [s.setting_key, s.setting_value]));
    return transactions.map((t, i) => ({
      transaction: t,
      patient,
      admission: details[i][0],
      consultation: details[i][1],
      settings
    }));
  }

  function printNow() {
    setTimeout(() => {
      const clear = () => {
        setPrintReceipts([]);
        window.removeEventListener('afterprint', clear);
      };
      window.addEventListener('afterprint', clear);
      window.print();
    }, 80);
  }

  async function handlePrintGroup(g) {
    setPrintingGroup(g.patient.id);
    try {
      setPrintReceipts(await receiptsFor(g.transactions, g.patient));
      printNow();
    } catch {
      toast.error('Could not prepare the receipts');
    } finally {
      setPrintingGroup(null);
    }
  }

  return (
    <div className="h-full flex flex-col">
      <Topbar
        title="Transactions"
        onMenuClick={onOpenMenu}
        search={txQuery}
        onSearchChange={setTxQuery}
        right={
          canManage ? (
            <Magnetic>
              <Button onClick={() => { setPatientSearch(''); setAddModal({ ...emptyModal, open: true }); }}>
                <Icon.Plus width={16} height={16} /> <span className="sm:hidden">Add</span><span className="hidden sm:inline">Add transaction</span>
              </Button>
            </Magnetic>
          ) : undefined
        }
      />

      <div className="flex-1 overflow-y-auto pt-3 md:pt-6 pb-4 md:pb-8">
        <div className="w-full px-4 md:px-8 space-y-4">
          <Swap loading={loading} skeleton={<ListSkeleton rows={5} />}>
          {grouped.length === 0 ? (
            <Card>
              <div className="p-10 text-center text-ink-500">
                <Icon.FileText
                  width={36}
                  height={36}
                  className="mx-auto text-ink-300 mb-3"
                />
                <p>No transactions recorded yet.</p>
                <p className="text-sm mt-1">
                  {canManage
                    ? 'Open a patient to record a PhilHealth package or recommendation.'
                    : 'Transactions will appear here once the doctor finishes a consultation.'}
                </p>
              </div>
            </Card>
          ) : (
            <>
              {/* Summary cards — press any card for the per-patient breakdown */}
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
                <SummaryCard
                  title="Patient balance (OOP)"
                  value={formatCurrency(oopTotal)}
                  onClick={() => setBreakdown('oop')}
                />
                <SummaryCard
                  title="PhilHealth receivable"
                  value={formatCurrency(phTotal)}
                  accent="violet"
                  onClick={() => setBreakdown('philhealth')}
                />
                <SummaryCard
                  title="Overall total"
                  value={formatCurrency(oopTotal + phTotal)}
                  accent="emerald"
                  onClick={() => setBreakdown('overall')}
                />
              </div>
              <p className="text-sm sm:text-base font-semibold text-ink-800">
                {query ? `${visibleTxCount} of ${txCount}` : txCount} transaction{txCount === 1 ? '' : 's'}
              </p>

              {/* Patient transaction groups */}
              {visibleGrouped.length === 0 ? (
                <Card>
                  <p className="p-6 text-center text-sm text-ink-500">No patients match "{txQuery.trim()}".</p>
                </Card>
              ) : (
              <div className="space-y-4">
                {visibleGrouped.map((g) => {
                  const patientTotal = g.transactions.reduce((s, t) => s + Number(t.total_amount || 0), 0);
                  const isExpanded = expandedPatients.has(g.patient.id);
                  const visibleTransactions = isExpanded ? g.transactions : g.transactions.slice(0, 1);
                  return (
                    <Card key={g.patient.id} padding="p-0" className="overflow-hidden border border-ink-100">
                      {/* Patient header */}
                      <div className="flex items-center justify-between gap-3 px-3 sm:px-5 py-3 sm:py-4 bg-ink-50/40 border-b border-ink-100">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 sm:w-10 sm:h-10 flex-shrink-0 rounded-full bg-primary-100 text-primary-600 inline-flex items-center justify-center text-sm font-bold">
                            {g.patient.first_name?.charAt(0)?.toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <Link
                              to={`/patients/${g.patient.id}`}
                              className="font-semibold text-ink-900 hover:text-primary-700 break-words"
                            >
                              {g.patient.first_name} {g.patient.last_name}
                            </Link>
                            <p className="text-xs text-ink-500">
                              {g.transactions.length} transaction{g.transactions.length === 1 ? '' : 's'} · Total: {formatCurrency(patientTotal)}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <button
                            type="button"
                            onClick={() => handlePrintGroup(g)}
                            disabled={printingGroup === g.patient.id}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-primary-700 bg-primary-50 hover:bg-primary-100 border border-primary-200 transition-colors disabled:opacity-60"
                            aria-label={`Print receipt for ${g.patient.first_name} ${g.patient.last_name}`}
                            title="Print receipt"
                          >
                            {printingGroup === g.patient.id ? <Spinner size="sm" /> : <Icon.Printer width={14} height={14} />}
                            Print receipt
                          </button>
                          {canManage && (
                            <Button size="sm" variant="secondary" onClick={() => openEditTx(g)} title="Add items to a transaction">
                              <Icon.Plus width={14} height={14} /> Add
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Transactions */}
                      <div className="divide-y divide-ink-100">
                        {visibleTransactions.map((t) => (
                          <div key={t.id} className="px-3 sm:px-5 py-3 sm:py-4 hover:bg-ink-50/40 transition-colors">
                              <div className="min-w-0">
                                {/* Date + Amount row */}
                                <div className="flex items-start justify-between gap-2 mb-3">
                                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 flex-1 min-w-0">
                                    <div className="flex items-center gap-2 text-ink-500">
                                      <Icon.Calendar width={14} height={14} className="flex-shrink-0" />
                                      <span className="text-sm">{formatDateTime(t.transaction_date)}</span>
                                    </div>
                                    <div className="text-right">
                                      <p className="text-lg font-bold text-primary-700">
                                        {formatCurrency(t.total_amount)}
                                      </p>
                                      {Number(t.philhealth_total) > 0 && (
                                        <p className="text-xs text-ink-500 mt-0.5">
                                          Patient pays <span className="font-medium text-ink-700">{formatCurrency(t.total_amount)}</span>
                                          {' · '}PhilHealth <span className="font-medium text-violet-700">{formatCurrency(t.philhealth_total)}</span>
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                {/* Items to pay & PhilHealth reference */}
                                {(() => {
                                  const vitamins = t.vitamins || [];
                                  const coveredItems = vitamins.filter((v) => v.covered);
                                  const charged = vitamins.filter((v) => v.charged !== false && !v.covered);
                                  const notCharged = vitamins.filter((v) => v.charged === false && !v.covered);
                                  const hasUnpriced = charged.some((v) => v.no_price);
                                  const cols = (charged.length || notCharged.length) && t.packages?.length ? 'xl:grid-cols-2' : '';
                                  return (
                                <div className={`grid grid-cols-1 ${cols} gap-3 sm:gap-4 mb-3`}>
                                  {charged.length > 0 && (
                                    <div className="rounded-lg border border-emerald-100 bg-emerald-50/30 p-3">
                                      <div className="flex items-center gap-2 mb-2">
                                        <div className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-600 inline-flex items-center justify-center">
                                          <Icon.Receipt width={14} height={14} />
                                        </div>
                                        <p className="text-xs font-bold text-emerald-800 uppercase tracking-wider">Patient charges (OOP)</p>
                                      </div>
                                      <ul className="space-y-1.5">
                                        {charged.map((v, i) => {
                                          const qty = Number(v.quantity || 1);
                                          const lineTotal = Number(v.price || 0) * qty;
                                          return (
                                            <li key={`${v.id}-${i}`} className="flex items-center justify-between text-sm">
                                              <span className="text-ink-700 truncate pr-2" title={v.label}>
                                                {v.label} <span className="text-xs text-ink-500">× {qty}</span>
                                                {v.no_price && <span className="ml-1 text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 px-1 py-0.5 rounded">price not set</span>}
                                              </span>
                                              <span className="font-medium text-emerald-700 whitespace-nowrap">{v.no_price ? '—' : formatCurrency(lineTotal)}</span>
                                            </li>
                                          );
                                        })}
                                      </ul>
                                      <div className="mt-2 pt-2 border-t border-emerald-200 flex items-center justify-between">
                                        <span className="text-xs font-bold text-emerald-800">Total (for reference)</span>
                                        <span className="text-sm font-bold text-emerald-700">{formatCurrency(t.total_amount)}</span>
                                      </div>
                                      {hasUnpriced && <p className="text-[11px] text-amber-700 mt-1 italic">Some items have no price yet — the total may change.</p>}
                                    </div>
                                  )}

                                  {coveredItems.length > 0 && (
                                    <div className="rounded-lg border border-violet-200 bg-violet-50/40 p-3">
                                      <div className="flex items-center gap-2 mb-2">
                                        <div className="w-6 h-6 rounded-full bg-violet-100 text-violet-600 inline-flex items-center justify-center">
                                          <Icon.Heart width={14} height={14} />
                                        </div>
                                        <p className="text-xs font-bold text-violet-800 uppercase tracking-wider">Covered by PhilHealth</p>
                                      </div>
                                      <ul className="space-y-1.5">
                                        {coveredItems.map((v, i) => {
                                          const qty = Number(v.quantity || 1);
                                          const coverTotal = Number(v.covered_price ?? v.price ?? 0) * qty;
                                          return (
                                            <li key={`${v.id}-${i}`} className="flex items-center justify-between text-sm">
                                              <span className="text-ink-700 truncate pr-2" title={v.label}>
                                                {v.label} <span className="text-xs text-ink-500">× {qty}</span>
                                              </span>
                                              <span className="font-medium text-violet-600 whitespace-nowrap">
                                                {coverTotal > 0 ? formatCurrency(coverTotal) : 'Covered'}
                                              </span>
                                            </li>
                                          );
                                        })}
                                      </ul>
                                      <p className="text-[11px] text-violet-500 mt-1.5 italic">Billed to the PhilHealth package — not charged to the patient.</p>
                                    </div>
                                  )}

                                  {notCharged.length > 0 && (
                                    <div className="rounded-lg border border-ink-200 bg-ink-50/50 p-3">
                                      <div className="flex items-center gap-2 mb-2">
                                        <div className="w-6 h-6 rounded-full bg-ink-200 text-ink-600 inline-flex items-center justify-center">
                                          <Icon.Clipboard width={14} height={14} />
                                        </div>
                                        <p className="text-xs font-bold text-ink-600 uppercase tracking-wider">Items used during admission</p>
                                      </div>
                                      <ul className="space-y-1.5">
                                        {notCharged.map((v, i) => (
                                          <li key={`${v.id}-${i}`} className="flex items-center justify-between text-sm">
                                            <span className="text-ink-700 truncate pr-2" title={v.label}>
                                              {v.label} <span className="text-xs text-ink-500">× {Number(v.quantity || 1)}</span>
                                            </span>
                                            <span className="text-xs text-ink-400 whitespace-nowrap">not charged</span>
                                          </li>
                                        ))}
                                      </ul>
                                      <p className="text-[11px] text-ink-400 mt-1.5 italic">Recorded for usage — not billed.</p>
                                    </div>
                                  )}

                                  {t.packages && t.packages.length > 0 && (
                                    <div className="rounded-lg border border-ink-200 bg-ink-50/50 p-3">
                                      <div className="flex items-center gap-2 mb-2">
                                        <div className="w-6 h-6 rounded-full bg-ink-200 text-ink-600 inline-flex items-center justify-center">
                                          <Icon.Heart width={14} height={14} />
                                        </div>
                                        <p className="text-xs font-bold text-ink-600 uppercase tracking-wider">PhilHealth claim</p>
                                      </div>
                                      <ul className="space-y-1.5">
                                        {t.packages.map((p, i) => (
                                          <li key={`${p.code}-${i}`} className="flex items-center justify-between text-sm">
                                            <span className="text-ink-700 truncate pr-2" title={p.label}>{p.code}</span>
                                            <span className="font-medium text-ink-600 whitespace-nowrap">{formatCurrency(p.amount)}</span>
                                          </li>
                                        ))}
                                      </ul>
                                      {t.philhealth_total > 0 && (
                                        <div className="mt-2 pt-2 border-t border-ink-200 flex items-center justify-between">
                                          <span className="text-xs font-bold text-ink-600">PhilHealth total</span>
                                          <span className="text-sm font-bold text-ink-700">{formatCurrency(t.philhealth_total)}</span>
                                        </div>
                                      )}
                                      <p className="text-[11px] text-ink-400 mt-1.5 italic">Not charged at the clinic</p>
                                    </div>
                                  )}
                                </div>
                                  );
                                })()}

                                {/* PhilHealth reimbursement status */}
                                {(() => {
                                  const claim = t.philhealth_claim;
                                  if (!claim && !(Number(t.philhealth_total) > 0)) return null;
                                  const ph = claim ? phDisplay(claim) : null;
                                  const patientName = `${g.patient.first_name || ''} ${g.patient.last_name || ''}`.trim();
                                  return (
                                    <div className="mt-3 rounded-lg border border-violet-100 bg-violet-50/40 px-3 py-2.5">
                                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                                        {ph ? (
                                          <span className={`text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${ph.cls}`}>{ph.text}</span>
                                        ) : (
                                          <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border border-violet-200 text-violet-700 bg-violet-50">PhilHealth</span>
                                        )}
                                        <p className="text-xs text-ink-600">
                                          {claim
                                            ? claim.received !== null && claim.received !== undefined
                                              ? <>Received <span className="font-semibold text-ink-800">{formatCurrency(claim.received)}</span> of <span className="font-semibold text-ink-800">{formatCurrency(claim.expected)}</span> expected</>
                                              : <>{formatCurrency(claim.expected)} expected from PhilHealth</>
                                            : <>PhilHealth share {formatCurrency(t.philhealth_total)} — no PhilHealth update yet</>}
                                        </p>
                                        {claim?.filed_at && <span className="text-[11px] text-ink-400">filed {formatDay(claim.filed_at)}</span>}
                                        {claim?.paid_at && <span className="text-[11px] text-ink-400">paid {formatDay(claim.paid_at)}</span>}
                                        <Link
                                          to={`/philhealth-claims${patientName ? `?q=${encodeURIComponent(patientName)}` : ''}`}
                                          className="ml-auto text-xs font-medium text-primary-700 hover:text-primary-800 hover:underline"
                                        >
                                          View claims →
                                        </Link>
                                      </div>
                                      {(claim?.denial_reason || claim?.deficiency_note) && (
                                        <p className={`text-[11px] mt-1.5 ${claim.denial_reason ? 'text-red-600' : 'text-amber-700'}`}>
                                          {claim.denial_reason ? `Denied: ${claim.denial_reason}` : `Deficiency: ${claim.deficiency_note}`}
                                        </p>
                                      )}
                                      {!claim && (
                                        <p className="text-[11px] text-ink-400 mt-1.5 italic">The PhilHealth team opens tracking on the claims page once the claim is prepared.</p>
                                      )}
                                    </div>
                                  );
                                })()}

                                {/* Recommendations */}
                                {t.recommendations && (
                                  <div className="flex items-start gap-2 text-sm text-ink-600 bg-amber-50/50 border border-amber-100 rounded-lg px-3 py-2">
                                    <Icon.FileText width={14} height={14} className="text-amber-600 mt-0.5 flex-shrink-0" />
                                    <span>{t.recommendations}</span>
                                  </div>
                                )}
                              </div>

                          </div>
                        ))}
                      </div>

                      {/* Show all / Show less toggle */}
                      {g.transactions.length > 1 && (
                        <button
                          type="button"
                          data-readonly-ok
                          onClick={() => {
                            setExpandedPatients((prev) => {
                              const next = new Set(prev);
                              if (next.has(g.patient.id)) next.delete(g.patient.id);
                              else next.add(g.patient.id);
                              return next;
                            });
                          }}
                          className="w-full flex items-center justify-center gap-1.5 px-5 py-2.5 text-xs font-medium text-primary-700 hover:text-primary-800 hover:bg-primary-50 transition-colors border-t border-ink-100"
                        >
                          {isExpanded ? (
                            <>
                              <Icon.Chevron width={14} height={14} className="rotate-90" />
                              Show less
                            </>
                          ) : (
                            <>
                              <Icon.Chevron width={14} height={14} className="-rotate-90" />
                              Show all {g.transactions.length} transactions
                            </>
                          )}
                        </button>
                      )}
                    </Card>
                  );
                })}
              </div>
              )}
            </>
          )}
          </Swap>
        </div>
      </div>

      {printReceipts.map((r, i) => <ReceiptPrint key={i} {...r} />)}

      <Modal
        open={addModal.open}
        onClose={() => setAddModal(emptyModal)}
        title={addModal.patientId ? `Add transaction — ${addModal.patientName}` : 'Add transaction'}
        size="lg"
      >
        {!addModal.patientId ? (
          <div className="space-y-3">
            <input
              type="text"
              value={patientSearch}
              onChange={(e) => setPatientSearch(e.target.value)}
              placeholder="Search patient…"
              autoFocus
              className="w-full px-3 py-2 rounded-lg border border-ink-200 text-sm outline-none focus:border-primary-400 focus:ring-1 focus:ring-primary-400"
            />
            <div className="max-h-80 overflow-y-auto divide-y divide-ink-100 rounded-lg border border-ink-200">
              {allPatients
                .filter((p) => `${p.first_name} ${p.last_name}`.toLowerCase().replace(/\s+/g, ' ').includes(patientSearch.trim().toLowerCase().replace(/\s+/g, ' ')))
                .slice(0, 50)
                .map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openAddModal(p)}
                    className="w-full text-left px-3 py-2.5 hover:bg-primary-50 flex items-center gap-3 transition-colors"
                  >
                    <span className="w-8 h-8 flex-shrink-0 rounded-full bg-primary-100 text-primary-600 inline-flex items-center justify-center text-xs font-bold">
                      {p.first_name?.charAt(0)?.toUpperCase()}
                    </span>
                    <span className="text-sm font-medium text-ink-900">{p.first_name} {p.last_name}</span>
                  </button>
                ))}
            </div>
          </div>
        ) : !addModal.mode ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setAddModal((m) => ({ ...m, mode: 'admission' }))}
              className="rounded-xl border-2 border-ink-200 hover:border-primary-400 hover:bg-primary-50/40 p-5 text-left transition-colors"
            >
              <p className="font-bold text-ink-900">Admission and Discharge</p>
              <p className="text-xs text-ink-500 mt-1">Transaction tied to the patient's stay (vitals, items, packages).</p>
            </button>
            <button
              type="button"
              onClick={() => setAddModal((m) => ({ ...m, mode: 'consultation' }))}
              className="rounded-xl border-2 border-ink-200 hover:border-primary-400 hover:bg-primary-50/40 p-5 text-left transition-colors"
            >
              <p className="font-bold text-ink-900">Consultation</p>
              <p className="text-xs text-ink-500 mt-1">Normal, pre-natal or post-natal visit.</p>
            </button>
          </div>
        ) : (
          <>
            {addModal.mode === 'consultation' && (
              <div className="mb-4">
                <Select label="Consultation type" value={ctype} onChange={(e) => setCtype(e.target.value)}>
                  <option value="all">All types</option>
                  <option value="normal">Normal Consultation</option>
                  <option value="prenatal">Pre-Natal Consultation</option>
                  <option value="postnatal">Post-Natal Consultation</option>
                </Select>
              </div>
            )}
            <TransactionForm
              patientId={addModal.patientId}
              mode={addModal.mode}
              consultations={addModal.consultations.filter(
                (c) => ctype === 'all' || (c.consultation_type || 'normal') === ctype
              )}
              admissions={addModal.admissions}
              onSubmit={handleAddTransaction}
              submitting={submitting}
              onCancel={() => setAddModal(emptyModal)}
            />
          </>
        )}
      </Modal>

      {/* Summary-card breakdown — who makes up each total */}
      <Modal
        open={breakdown !== null}
        onClose={() => setBreakdown(null)}
        title={breakdownMeta?.title || 'Breakdown'}
        size="full"
      >
        {breakdownMeta && (
          <div className="flex flex-col gap-3 h-full">
            <p className="text-sm text-ink-500 flex-shrink-0">{breakdownMeta.hint}</p>
            <div className="rounded-lg border border-ink-200 divide-y divide-ink-100 flex-1 min-h-0 overflow-y-auto">
              {breakdownRows.length === 0 ? (
                <p className="text-sm text-ink-400 text-center py-4">Nothing here yet.</p>
              ) : breakdownRows.map((r) => (
                <Link
                  key={r.id}
                  to={`/patients/${r.id}`}
                  className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-ink-50/60 transition-colors"
                >
                  <span className="text-sm font-medium text-ink-900 truncate">{r.name}</span>
                  <span className="text-sm font-semibold text-ink-900 whitespace-nowrap">
                    {breakdown === 'philhealth'
                      ? formatCurrency(r.ph)
                      : breakdown === 'oop'
                        ? formatCurrency(r.oop)
                        : formatCurrency(r.oop + r.ph)}
                  </span>
                </Link>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-ink-200 pt-2 flex-shrink-0">
              <span className="text-xs font-bold text-ink-500 uppercase tracking-wider">Total</span>
              <span className="text-sm font-bold text-ink-900">{formatCurrency(breakdownMeta.total)}</span>
            </div>
          </div>
        )}
      </Modal>

      {/* Add items to an existing transaction — same form as "Add transaction" */}
      <Modal
        open={editTx.open}
        onClose={() => setEditTx(emptyEditTx)}
        title={editTx.patient ? `Add items — ${editTx.patient.first_name} ${editTx.patient.last_name}` : 'Add items'}
        size="lg"
      >
        {editTx.transactions.length === 0 ? (
          <p className="text-sm text-ink-500 text-center py-4">This patient has no transaction to add items to yet — use "Add transaction" instead.</p>
        ) : (
          <>
            {editTx.transactions.length > 1 && (
              <div className="mb-4">
                <Select
                  label="Transaction"
                  value={editTx.selectedId ?? ''}
                  onChange={(e) => setEditTx((m) => ({ ...m, selectedId: Number(e.target.value) }))}
                >
                  {editTx.transactions.map((t) => (
                    <option key={t.id} value={t.id}>
                      {formatDateTime(t.transaction_date)} — {formatCurrency(t.total_amount)}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            {(() => {
              const tx = editTx.transactions.find((t) => t.id === editTx.selectedId) || editTx.transactions[0];
              if (!tx) return null;
              return (
                <TransactionForm
                  key={tx.id}
                  patientId={editTx.patient.id}
                  mode={tx.consultation_id ? 'consultation' : 'admission'}
                  consultations={editTx.consultations}
                  admissions={editTx.admissions}
                  initial={tx}
                  onSubmit={handleUpdateTransaction}
                  submitting={submitting}
                  onCancel={() => setEditTx(emptyEditTx)}
                />
              );
            })()}
          </>
        )}
      </Modal>
    </div>
  );
}
