import { useCallback, useEffect, useState } from 'react';
import { useOutletContext, Link, useNavigate } from 'react-router-dom';
import { Topbar } from '../components/Topbar';
import { Card } from '../components/UI/Card';
import { Button } from '../components/UI/Button';
import { Skeleton, ListSkeleton } from '../components/UI/Skeleton';
import { Magnetic } from '../components/UI/Magnetic';
import { Modal } from '../components/UI/Modal';
import { useToast } from '../components/UI/Toast';
import { useDraftState } from '../hooks/useFormDraft';
import { queueService } from '../services/queueService';
import { consultationService } from '../services/consultationService';
import { consultationTransactionService } from '../services/consultationTransactionService';
import { patientService } from '../services/patientService';
import { admissionService } from '../services/admissionService';
import { pregnancyService } from '../services/pregnancyService';
import { monitoringService } from '../services/monitoringService';
import { ConsultationForm } from '../components/ConsultationForm';
import { PrenatalConsultationForm } from '../components/PrenatalConsultationForm';
import { PostnatalConsultationForm } from '../components/PostnatalConsultationForm';
import { ConsultationTypeModal } from '../components/ConsultationTypeModal';
import { QuickPatientModal } from '../components/QuickPatientModal';
import { Icon } from '../components/Icon';
import { useAuth } from '../contexts/AuthContext';
import { matchPrescriptionToVitamins, calculateVitaminsTotal } from '../utils/prescriptionMatcher';
import { apiError } from '../services/api';
import { formatDay } from '../lib/admission';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

const FOLLOWUP_TYPE_META = {
  prenatal: { label: 'Prenatal', cls: 'bg-violet-100 text-violet-800' },
  postnatal: { label: 'Postnatal', cls: 'bg-teal-100 text-teal-800' },
  normal: { label: 'Normal', cls: 'bg-sky-100 text-sky-800' }
};


function StatusBadge({ status }) {
  const styles = {
    waiting: 'bg-primary-100 text-primary-700',
    serving: 'bg-amber-100 text-amber-700',
    done: 'bg-emerald-100 text-emerald-700',
    skipped: 'bg-red-100 text-red-700'
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wide ${styles[status] || 'bg-ink-100 text-ink-600'}`}>
      {status}
    </span>
  );
}

const CONSULTATION_TYPES = {
  normal: { label: 'Normal', className: 'bg-ink-100 text-ink-700' },
  prenatal: { label: 'Prenatal', className: 'bg-primary-50 text-primary-700' },
  postnatal: { label: 'Postnatal', className: 'bg-primary-50 text-primary-700' }
};

export function ConsultationTypeBadge({ type }) {
  const t = CONSULTATION_TYPES[type] || CONSULTATION_TYPES.normal;
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-sm font-medium ${t.className}`}>
      {t.label}
    </span>
  );
}

function QueueChip({ q, onClick, actionLabel, accent = 'primary' }) {
  const accents = {
    primary: 'bg-primary-100 text-primary-700 hover:border-primary-300 hover:bg-primary-50/30',
    emerald: 'bg-emerald-100 text-emerald-700 hover:border-emerald-300 hover:bg-emerald-50/30',
    red: 'bg-red-100 text-red-700 hover:border-red-300 hover:bg-red-50/30'
  };
  return (
    <div className={`flex items-center gap-2 p-2 rounded-lg border border-ink-100 bg-white transition-colors ${accents[accent].split(' ').slice(2).join(' ')}`}>
      <span className={`inline-flex items-center justify-center w-8 h-8 rounded-full text-sm font-bold flex-shrink-0 ${accents[accent].split(' ')[0]} ${accents[accent].split(' ')[1]}`}>
        #{String(q.queue_number).padStart(2, '0')}
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-ink-900 truncate">
          {q.first_name} {q.last_name}
        </p>
        {q.consultation_type && q.consultation_type !== 'normal' && (
          <ConsultationTypeBadge type={q.consultation_type} />
        )}
      </div>
      {onClick && (
        <Button size="sm" variant="ghost" onClick={onClick} className="text-sm px-2.5 py-1">
          {actionLabel}
        </Button>
      )}
    </div>
  );
}

const FOLLOWUP_STATUS_META = {
  scheduled: { label: 'Scheduled', cls: 'bg-sky-100 text-sky-800', row: 'border-sky-200 bg-sky-50/40' },
  missed: { label: 'Missed', cls: 'bg-red-100 text-red-800', row: 'border-red-200 bg-red-50/40' },
  returned: { label: 'Returned', cls: 'bg-emerald-100 text-emerald-800', row: 'border-emerald-200 bg-emerald-50/40' }
};

function FollowUpMiniRow({ r, inQueue, onQueue }) {
  const meta = FOLLOWUP_TYPE_META[r.due_kind] || FOLLOWUP_TYPE_META.normal;
  const status = FOLLOWUP_STATUS_META[r.status] || FOLLOWUP_STATUS_META.scheduled;
  // PhilHealth reimbursement still owed on this patient's discharge — chip only
  // appears while money is outstanding; it disappears once reimbursed.
  const ph = r.ph_claim;
  const phUnpaid = ph ? Math.max(0, Number(ph.expected || 0) - Number(ph.received || 0)) : 0;
  return (
    <div className={`flex items-center gap-2 p-2 rounded-lg border ${status.row}`}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Link
            to={`/patients/${r.patient_id}`}
            className="text-sm font-medium text-ink-900 hover:text-primary-700 hover:underline truncate"
          >
            {r.first_name} {r.last_name}
          </Link>
          <span className={`rounded px-1 py-0.5 text-[11px] font-semibold ${status.cls}`}>{status.label}</span>
          {phUnpaid > 0 && (
            <span
              className="rounded px-1 py-0.5 text-[11px] font-semibold bg-violet-100 text-violet-800"
              title={ph.filed ? 'PhilHealth claim filed — payment pending' : 'PhilHealth claim not filed yet'}
            >
              PH unpaid ₱{phUnpaid.toLocaleString('en-PH', { maximumFractionDigits: 0 })}
            </span>
          )}
        </div>
        <p className="text-xs text-ink-500 truncate">
          {r.due_date ? `due ${formatDay(r.due_date)}` : 'Follow-up'}
          {r.returned_date ? ` · returned ${formatDay(r.returned_date)}` : ''}
          {r.trimester ? ` · ${r.trimester}` : ''}
          {r.weeks != null && r.weeks !== '' ? ` · ${r.weeks}wks` : ''}
        </p>
      </div>
      {r.status === 'returned' ? (
        <span className="text-xs font-semibold text-emerald-700 bg-emerald-100 rounded-full px-3 py-1.5 flex-shrink-0">Done</span>
      ) : inQueue ? (
        <span className="text-xs font-semibold text-amber-700 bg-amber-100 rounded-full px-3 py-1.5 flex-shrink-0">In queue</span>
      ) : onQueue ? (
        <Button size="sm" onClick={onQueue}>Queue</Button>
      ) : null}
    </div>
  );
}

// Same row language as FollowUpMiniRow, for patients with a next expected
// visit rather than a dated follow-up.
function UpcomingMiniRow({ p, inQueue, onQueue }) {
  const overdue = p.days_until != null && p.days_until < 0;
  const dueToday = p.days_until === 0;
  const type = p.due_kind === 'postnatal' || p.latest_type === 'postnatal' ? 'postnatal'
    : p.due_kind === 'prenatal' || p.latest_type === 'prenatal' ? 'prenatal' : 'normal';
  const meta = FOLLOWUP_TYPE_META[type];
  const status = p.returned_today
    ? { label: 'Returned', cls: 'bg-emerald-100 text-emerald-800' }
    : overdue
      ? { label: 'Overdue', cls: 'bg-red-100 text-red-800' }
      : null;
  const row = p.returned_today
    ? 'border-emerald-200 bg-emerald-50/40'
    : overdue
      ? 'border-red-200 bg-red-50/40'
      : 'border-ink-100';
  const dueText = p.returned_today
    ? 'Returned today'
    : p.due_date
      ? overdue
        ? `${-p.days_until}d overdue · was due ${formatDay(p.due_date)}`
        : dueToday
          ? `Due today · ${formatDay(p.due_date)}`
          : `Due ${formatDay(p.due_date)} · in ${p.days_until}d`
      : `Last visit ${formatDay(p.last_visit)}`;
  return (
    <div className={`flex items-center gap-2 p-2 rounded-lg border ${row}`}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Link
            to={`/patients/${p.patient_id}`}
            className="text-sm font-medium text-ink-900 hover:text-primary-700 hover:underline truncate"
          >
            {p.first_name} {p.last_name}
          </Link>
          <span className={`rounded px-1 py-0.5 text-[11px] font-semibold ${meta.cls}`}>{meta.label}</span>
          {status && <span className={`rounded px-1 py-0.5 text-[11px] font-semibold ${status.cls}`}>{status.label}</span>}
        </div>
        <p className="text-xs text-ink-500 truncate">
          {meta.label}{p.trimester ? ` · ${p.trimester}` : ''}{p.weeks != null && p.weeks !== '' ? ` · ${p.weeks}wks` : ''} · {dueText}
        </p>
      </div>
      {inQueue ? (
        <span className="text-xs font-semibold text-amber-700 bg-amber-100 rounded-full px-3 py-1.5 flex-shrink-0">In queue</span>
      ) : p.returned_today ? (
        <span className="text-xs font-semibold text-emerald-700 bg-emerald-100 rounded-full px-3 py-1.5 flex-shrink-0">Done</span>
      ) : onQueue ? (
        <Button size="sm" onClick={onQueue}>Queue</Button>
      ) : null}
    </div>
  );
}

// One container for everyone coming back: this month's dated follow-ups plus
// returning patients whose next visit is still ahead.
function ReturningPatientsCard({ rows, month, onMonthChange, upcoming, queuedIds, onQueue }) {
  const groups = ['normal', 'prenatal', 'postnatal'].map((kind) => ({
    kind,
    meta: FOLLOWUP_TYPE_META[kind],
    items: rows
      .filter((r) => (r.due_kind || 'normal') === kind)
      .sort((a, b) => {
        const rank = { missed: 0, scheduled: 1, returned: 2 };
        return (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || a.due_date.localeCompare(b.due_date);
      })
  }));
  // A patient with a scheduled follow-up this month doesn't need a second,
  // estimated "expected visit" row — the real appointment wins.
  const scheduledIds = new Set(rows.map((r) => r.patient_id));
  const unscheduled = upcoming.filter((p) => !scheduledIds.has(p.patient_id));
  return (
    <Card>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between mb-3">
        <div>
          <h3 className="text-base sm:text-lg font-semibold text-ink-900">Returning patients</h3>
          <p className="text-sm text-ink-500">Scheduled follow-ups and returnees with no visit booked.</p>
        </div>
        <input
          type="month"
          value={month}
          onChange={(e) => onMonthChange(e.target.value)}
          className="input-base !py-1.5 !px-2.5 !text-xs w-full sm:!w-44"
          aria-label="Follow-up month"
        />
      </div>

      <p className="text-xs font-bold text-ink-500 uppercase tracking-wider mb-1.5">This month's follow-ups</p>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-400 text-center py-2">No follow-ups this month.</p>
      ) : (
        groups.map((g) => (
          <div key={g.kind} className="mb-3 last:mb-0">
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-xs font-bold text-ink-500 uppercase tracking-wider">{g.meta.label}</p>
              <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${g.meta.cls}`}>{g.items.length}</span>
            </div>
            {g.items.length === 0 ? (
              <p className="text-xs text-ink-400 text-center py-1.5">None.</p>
            ) : (
              <div className="space-y-1.5">
                {g.items.map((r, i) => (
                  <FollowUpMiniRow
                    key={`${r.patient_id}-${r.due_date}-${r.due_kind}-${i}`}
                    r={r}
                    inQueue={queuedIds.has(r.patient_id)}
                    onQueue={onQueue ? () => onQueue(r) : undefined}
                  />
                ))}
              </div>
            )}
          </div>
        ))
      )}

      {unscheduled.length > 0 && (
        <>
          <div className="border-t border-ink-100 my-3" />
          <p className="text-xs font-bold text-ink-500 uppercase tracking-wider mb-1.5">Unscheduled returnees</p>
          <div className="space-y-1.5">
            {unscheduled.map((p) => (
              <UpcomingMiniRow
                key={p.patient_id}
                p={p}
                inQueue={queuedIds.has(p.patient_id)}
                onQueue={onQueue ? () => onQueue({
                  id: p.patient_id,
                  first_name: p.first_name,
                  last_name: p.last_name,
                  due_kind: p.due_kind || p.latest_type || 'normal'
                }) : undefined}
              />
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

export function DoctorConsultations() {
  const { onOpenMenu } = useOutletContext();
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  // Clinical roles record consults and work the queue; front-desk staff
  // manage the queue and follow-ups but can't open the consult form.
  const canConsult = ['clinical_consultant', 'midwife_staff'].includes(user?.role);
  // Queue management belongs to the front desk; clinicians only serve.
  const canQueue = user?.role === 'clinical_staff';

  const [queue, setQueue] = useState([]);
  const [consultations, setConsultations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [patientMap, setPatientMap] = useState({});
  const [pregnancyContext, setPregnancyContext] = useState(null);
  const [serveConfirm, setServeConfirm] = useState({ open: false, queueId: null });
  const [consultationType, setConsultationType] = useDraftState('doctor:consultation-type', 'normal');
  const [editing, setEditing] = useState(null);
  const [activeAdmission, setActiveAdmission] = useState(null);
  const [followUpRows, setFollowUpRows] = useState([]);
  // Plain state, not a persisted draft — the roster always opens on the
  // current month; the picker is for browsing history.
  const [followUpMonth, setFollowUpMonth] = useState((() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`;
  })());
  const [upcomingVisits, setUpcomingVisits] = useState([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerPatients, setPickerPatients] = useState([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [typeTarget, setTypeTarget] = useState(null);
  const [newQueueTarget, setNewQueueTarget] = useState(null);
  const [followUpTarget, setFollowUpTarget] = useState(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  const currentServing = queue.find((q) => q.status === 'serving') || null;

  useEffect(() => {
    setConsultationType(currentServing?.consultation_type || 'normal');
  }, [currentServing?.id]);
  // A patient who is still admitted can't have a post-natal consultation until discharge.
  useEffect(() => {
    setActiveAdmission(null);
    if (!canConsult || !currentServing) return undefined;
    let cancelled = false;
    admissionService.forPatient(currentServing.patient_id).then((list) => {
      if (cancelled) return;
      const active = (list || []).find((a) => ['admitted', 'in_labor', 'delivered'].includes(a.status));
      setActiveAdmission(active || null);
      if (active) setConsultationType((t) => (t === 'postnatal' ? 'normal' : t));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [currentServing?.patient_id]);
  const nextWaiting = queue.find((q) => q.status === 'waiting') || null;
  const waitingList = queue.filter((q) => q.status === 'waiting');
  const doneList = queue.filter((q) => q.status === 'done');
  const skippedList = queue.filter((q) => q.status === 'skipped');

  // Monthly follow-up roster — same data the staff Daily Queue shows.
  const loadFollowUps = useCallback(async (silent = false) => {
    try {
      const r = await monitoringService.followupsMonth({ month: followUpMonth });
      setFollowUpRows(r.rows || []);
    } catch {
      if (!silent) setFollowUpRows([]);
    }
  }, [followUpMonth]);

  // Returning patients with a next expected visit (or a recent last visit).
  const loadUpcoming = useCallback(async (silent = false) => {
    try {
      const r = await monitoringService.returnVisits({ days: 30, pastDays: 30 });
      setUpcomingVisits(r.rows || []);
    } catch {
      if (!silent) setUpcomingVisits([]);
    }
  }, []);

  useEffect(() => {
    loadFollowUps();
    loadUpcoming();
  }, [loadFollowUps, loadUpcoming]);

  async function openPatientPicker() {
    setPickerOpen(true);
    setPickerLoading(true);
    try {
      const res = await patientService.list('', { page: 1, limit: 200 });
      setPickerPatients(res.data || []);
    } catch {
      toast.error('Failed to load patients');
    } finally {
      setPickerLoading(false);
    }
  }

  function handlePickPatient(patient) {
    setTypeTarget(patient);
    setPickerOpen(false);
    setPickerSearch('');
  }

  async function handleAddToQueue(patientId, option = 'normal') {
    const consultationType = typeof option === 'object' ? option.type : option;
    const trimester = typeof option === 'object' ? option.trimester : null;
    setAdding(true);
    try {
      await queueService.add(patientId, consultationType, trimester);
      toast.success('Patient added to queue');
      setTypeTarget(null);
      load();
      loadFollowUps(true);
      loadUpcoming(true);
    } catch (err) {
      toast.error(apiError(err, 'Could not add to queue'));
    } finally {
      setAdding(false);
    }
  }

  async function handleRemoveFromQueue(id) {
    if (!window.confirm('Remove this patient from the queue?')) return;
    try {
      await queueService.remove(id);
      toast.success('Removed from queue');
      load();
    } catch (err) {
      toast.error(apiError(err, 'Could not remove'));
    }
  }

  async function load(silent = false) {
    if (!silent) setLoading(true);
    try {
      const [queueRes, consultRes] = await Promise.all([
        queueService.listToday().catch(() => []),
        canConsult ? consultationService.todayDetailed().catch(() => []) : Promise.resolve([])
      ]);
      setQueue(queueRes);
      setConsultations(consultRes);

      const map = {};
      queueRes.forEach((q) => {
        map[q.patient_id] = { first_name: q.first_name, last_name: q.last_name };
      });
      const missingPatientIds = queueRes
        .filter((q) => !map[q.patient_id]?.first_name)
        .map((q) => q.patient_id);
      if (missingPatientIds.length > 0) {
        const patients = await patientService.list('', { page: 1, limit: 200 }).catch(() => ({ data: [] }));
        (patients.data || []).forEach((p) => {
          map[p.id] = p;
        });
      }
      setPatientMap(map);
    } catch (err) {
      if (!silent) toast.error(apiError(err, 'Failed to load doctor console'));
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Silent background refresh — queue and roster update without pressing reload.
  useAutoRefresh(() => { load(true); loadFollowUps(true); loadUpcoming(true); }, 3000);

  // Fetch pregnancy data for the current serving patient
  useEffect(() => {
    if (!canConsult || !currentServing) {
      setPregnancyContext(null);
      return;
    }
    let cancelled = false;
    pregnancyService.listForPatient(currentServing.patient_id).then((pregnancies) => {
      if (cancelled) return;
      const latest = pregnancies[0]; // sorted DESC by created_at
      if (latest) {
        setPregnancyContext({
          pregnancyNumber: latest.pregnancy_number || null,
          obIndex: latest.ob_index || null,
          aog: latest.aog || (latest.weeks ? `${latest.weeks} weeks` : null),
          lmp: latest.lmp || null,
          edd: latest.edd || null,
          bloodType: latest.blood_type || null
        });
      } else {
        setPregnancyContext(null);
      }
    }).catch(() => {
      if (!cancelled) setPregnancyContext(null);
    });
    return () => { cancelled = true; };
  }, [currentServing?.patient_id]);

  async function handleDone(payload) {
    if (!currentServing) return;
    setSubmitting(true);
    try {
      // 1. Save consultation
      const consultResult = await consultationService.create({
        ...payload,
        patient_id: currentServing.patient_id,
        consultation_type: payload.consultation_type || consultationType
      });
      const consultationId = consultResult?.id || null;
      const consultMinutes = consultResult?.consult_minutes;
      if (consultMinutes != null) {
        toast.info(`Consultation took ${consultMinutes} minute${consultMinutes === 1 ? '' : 's'}`);
      }
      if (consultResult?.pregnancy_created) toast.info('Added to Pregnancy Tracking: delivery location recorded.');
      if (consultResult?.tracking?.monthYear) {
        const t = consultResult.tracking;
        toast.info(`Pregnancy Tracking updated — ${t.monthYear}${t.date ? ` · visit ${t.date}` : ''}`, {
          duration: 6000,
          action: {
            label: 'View in Tracking',
            onClick: () => navigate('/pregnancy-tracking', { state: { monthYear: t.monthYear } })
          }
        });
      }

      // 2. Mark queue done
      await queueService.updateStatus(currentServing.id, 'done');

      // 3. Auto-advance next patient if available
      if (nextWaiting) {
        await queueService.updateStatus(nextWaiting.id, 'serving');
      }

      // 4. Auto-create transaction — explicit items picked in the form win;
      // otherwise fall back to fuzzy-matching the prescription text.
      const explicitItems = Array.isArray(payload.rx_items) ? payload.rx_items.filter((v) => v?.label) : [];
      const matchedVitamins = explicitItems.length
        ? explicitItems.map((v) => ({
            id: v.id,
            label: v.label,
            // Covered items bill ₱0 to the patient; covered_price keeps the
            // package's valuation for claim tracking (philhealth_total).
            price: v.covered ? 0 : Number(v.price) || 0,
            covered_price: v.covered ? Number(v.covered_price ?? v.price) || 0 : 0,
            covered: !!v.covered,
            quantity: Number(v.quantity) || 1,
            custom: !!v.custom
          }))
        : matchPrescriptionToVitamins(payload.prescription);
      // Dose/frequency instructions ride on the transaction's recommendations
      // so billing and the patient handout show how to take each item.
      const rxInstructions = explicitItems.length
        ? explicitItems.map((v) => `${v.label}${v.hint ? ` — ${v.hint}` : ''}`).join('\n')
        : null;
      if (matchedVitamins.length > 0 && consultationId) {
        const total = calculateVitaminsTotal(matchedVitamins);
        const philhealthTotal = matchedVitamins
          .filter((v) => v.covered)
          .reduce((s, v) => s + Number(v.covered_price || 0) * Number(v.quantity || 1), 0);
        try {
          await consultationTransactionService.create({
            patient_id: currentServing.patient_id,
            consultation_id: consultationId,
            packages: [],
            vitamins: matchedVitamins.map(({ id, label, price, quantity, custom, covered, covered_price }) => ({ id, label, price, quantity: Number(quantity || 1), custom: !!custom, ...(covered ? { covered: true, covered_price: Number(covered_price) || 0 } : {}) })),
            recommendations: rxInstructions,
            total_amount: total,
            philhealth_total: philhealthTotal
          });
          toast.success(`Consultation saved. Transaction auto-created: ₱${total.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`);
        } catch (txErr) {
          console.warn('[doctor] Auto-transaction failed:', txErr);
          toast.success('Consultation saved (auto-transaction failed — create manually)');
        }
      } else {
        toast.success('Consultation saved and patient marked done');
      }

      load();
    } catch (err) {
      toast.error(apiError(err, 'Could not finish consultation'));
      throw err;
    } finally {
      setSubmitting(false);
    }
  }

  async function startEdit(consult) {
    try {
      const full = await consultationService.get(consult.id);
      setEditing({ ...consult, ...full });
      window.scrollTo?.({ top: 0 });
    } catch (err) {
      toast.error(apiError(err, 'Could not open consultation'));
    }
  }

  async function handleEditSave(payload) {
    if (!editing) return;
    setSubmitting(true);
    try {
      await consultationService.update(editing.id, {
        ...payload,
        patient_id: editing.patient_id,
        consultation_type: editing.consultation_type || 'normal'
      });
      toast.success('Consultation updated');
      setEditing(null);
      load();
    } catch (err) {
      toast.error(apiError(err, 'Could not update consultation'));
      throw err;
    } finally {
      setSubmitting(false);
    }
  }

  async function handleServeNext() {
    if (!nextWaiting) return;
    await handleServeById(nextWaiting.id);
  }

  async function handleServeById(queueId) {
    if (currentServing && currentServing.id !== queueId) {
      setServeConfirm({ open: true, queueId });
      return;
    }
    await confirmServe(queueId);
  }

  async function confirmServe(queueId) {
    const queueIdToServe = queueId || serveConfirm.queueId;
    if (!queueIdToServe) return;
    const previousPatient = currentServing
      ? `${currentServing.first_name} ${currentServing.last_name}`
      : null;
    try {
      if (currentServing && currentServing.id !== queueIdToServe) {
        await queueService.updateStatus(currentServing.id, 'waiting');
      }
      const target = queue.find((q) => q.id === queueIdToServe);
      await queueService.updateStatus(queueIdToServe, 'serving');
      if (previousPatient && target) {
        toast.success(`Now serving ${target.first_name} ${target.last_name}. ${previousPatient} returned to queue.`);
      } else if (target) {
        toast.success(`Now serving ${target.first_name} ${target.last_name}.`);
      } else {
        toast.success('Now serving selected patient');
      }
      setServeConfirm({ open: false, queueId: null });
      load();
    } catch (err) {
      toast.error(apiError(err, 'Could not serve patient'));
    }
  }

  async function handleReServe(queueId) {
    try {
      await queueService.updateStatus(queueId, 'serving');
      toast.success('Patient moved back to serving');
      load();
    } catch (err) {
      toast.error(apiError(err, 'Could not re-serve patient'));
    }
  }

  const getConsultationForPatient = (patientId) =>
    consultations.find((c) => c.patient_id === patientId);

  const queuedPatientIds = new Set(
    queue.filter((q) => q.status === 'waiting' || q.status === 'serving').map((q) => q.patient_id)
  );

  return (
    <div className="h-full flex flex-col">
      <Topbar
        title="Consultation"
        subtitle="Today's queue, follow-ups, and returning patients."
        onMenuClick={onOpenMenu}
        right={canQueue ? (
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => setQuickAddOpen(true)}
              className="!border-emerald-200 !bg-emerald-50 !text-emerald-700 hover:!bg-emerald-100 hover:!border-emerald-300"
            >
              <Icon.Plus width={16} height={16} /> <span className="sm:hidden">New</span><span className="hidden sm:inline">Queue new patient</span>
            </Button>
            <Magnetic>
              <Button onClick={openPatientPicker}>
                <Icon.Plus width={16} height={16} /> <span className="sm:hidden">Queue</span><span className="hidden sm:inline">Add to queue</span>
              </Button>
            </Magnetic>
          </div>
        ) : null}
      />

      <div className="flex-1 overflow-y-auto pt-3 md:pt-6 pb-4 md:pb-8">
        <div className="w-full px-4 md:px-8 space-y-4">
          {loading ? (
            <div className="space-y-4" aria-hidden="true">
              <Skeleton className="h-20 rounded-xl" />
              <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
                <Skeleton className="h-72 rounded-xl lg:col-span-2" />
                <Skeleton className="h-72 rounded-xl lg:col-span-3" />
              </div>
            </div>
          ) : (
            <>
              {/* ── Main landscape layout: Patient banner on top; queue | consultation form below ── */}
              {editing ? (
                <div className="space-y-4">
                  <Card padding="p-0" className="overflow-hidden border-l-4 border-l-amber-500">
                    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-sm font-bold text-amber-700">Editing</span>
                          <ConsultationTypeBadge type={editing.consultation_type || 'normal'} />
                        </div>
                        <h2 className="mt-2 text-2xl font-bold leading-tight text-ink-900 break-words">
                          {editing.patient_first_name || ''} {editing.patient_last_name || ''}
                        </h2>
                      </div>
                      <Button size="sm" variant="secondary" onClick={() => setEditing(null)}>Back to queue</Button>
                    </div>
                  </Card>
                  <Card padding="p-4">
                    <h3 className="text-base font-semibold text-ink-800 mb-3">
                      {editing.consultation_type === 'prenatal'
                        ? 'Prenatal Consultation'
                        : editing.consultation_type === 'postnatal'
                        ? 'Postnatal Consultation'
                        : 'Consultation — S.O.A.P. Notes'}
                    </h3>
                    {editing.consultation_type === 'prenatal' ? (
                      <PrenatalConsultationForm
                        key={editing.id}
                        patientId={editing.patient_id}
                        initial={editing}
                        onSubmit={handleEditSave}
                        submitting={submitting}
                        onCancel={() => setEditing(null)}
                      />
                    ) : editing.consultation_type === 'postnatal' ? (
                      <PostnatalConsultationForm
                        key={editing.id}
                        patientId={editing.patient_id}
                        initial={editing}
                        onSubmit={handleEditSave}
                        submitting={submitting}
                        onCancel={() => setEditing(null)}
                      />
                    ) : (
                      <ConsultationForm
                        key={editing.id}
                        patientId={editing.patient_id}
                        initial={editing}
                        onSubmit={handleEditSave}
                        submitting={submitting}
                        onCancel={() => setEditing(null)}
                      />
                    )}
                  </Card>
                </div>
              ) : currentServing ? (
                <div className="space-y-4">
                <Card padding="p-0" className="overflow-hidden border-l-4 border-l-primary-700">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status="serving" />
                        <span className="rounded-full bg-primary-50 px-2.5 py-0.5 text-sm font-bold text-primary-700">
                          Queue #{String(currentServing.queue_number).padStart(2, '0')}
                        </span>
                      </div>
                      <h2 className="mt-2 text-2xl font-bold leading-tight text-ink-900 break-words">
                        {currentServing.first_name} {currentServing.last_name}
                      </h2>
                    </div>
                    <Link to={`/patients/${currentServing.patient_id}`}>
                      <Button>View patient profile</Button>
                    </Link>
                  </div>
                </Card>
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {/* Left: Queue sidebar (3 cols) */}
                  <div className="lg:col-span-3 space-y-3 order-last lg:order-none">
                    <Card padding="p-3">
                      {/* Queued today */}
                      <div className="mb-4">
                        <div className="flex items-center justify-between mb-2">
                          <p className="text-sm font-bold text-ink-700 uppercase tracking-wider">Queued today</p>
                          <span className="text-sm font-medium text-ink-500">{waitingList.length + skippedList.length}</span>
                        </div>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto">
                          {(waitingList.length === 0 && skippedList.length === 0) ? (
                            <p className="text-sm text-ink-400 text-center py-3">No queued patients.</p>
                          ) : (
                            <>
                              {waitingList.map((q) => (
                                <QueueChip
                                  key={q.id}
                                  q={q}
                                  onClick={canConsult ? () => handleServeById(q.id) : canQueue ? () => handleRemoveFromQueue(q.id) : undefined}
                                  actionLabel={canConsult ? 'Serve' : 'Remove'}
                                />
                              ))}
                              {skippedList.map((q) => (
                                <div
                                  key={q.id}
                                  className="flex items-center gap-2 p-2 rounded-lg border border-ink-100 hover:border-red-300 hover:bg-red-50/30 transition-colors bg-red-50/20"
                                >
                                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-red-100 text-red-700 text-sm font-bold flex-shrink-0">
                                    #{String(q.queue_number).padStart(2, '0')}
                                  </span>
                                  <div className="flex-1 min-w-0">
                                    <p className="text-sm font-medium text-ink-900 truncate">
                                      {q.first_name} {q.last_name}
                                    </p>
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-bold uppercase tracking-wide bg-red-100 text-red-700">Skipped</span>
                                  </div>
                                  {canConsult && (
                                    <Button size="sm" variant="ghost" onClick={() => handleReServe(q.id)} className="text-sm px-2.5 py-1">
                                      Re-serve
                                    </Button>
                                  )}
                                </div>
                              ))}
                            </>
                          )}
                        </div>
                      </div>

                      {/* Divider */}
                      <div className="border-t border-ink-100 my-3" />

                      {/* Completed today */}
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <p className="text-sm font-bold text-emerald-700 uppercase tracking-wider">Completed today</p>
                          <span className="text-sm font-medium text-ink-500">{doneList.length}</span>
                        </div>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto">
                          {doneList.length === 0 ? (
                            <p className="text-sm text-ink-400 text-center py-3">None yet.</p>
                          ) : (
                            doneList.map((q) => {
                              const consult = getConsultationForPatient(q.patient_id);
                              return (
                                <div
                                  key={q.id}
                                  className="flex items-center gap-2 p-2 rounded-lg border border-ink-100 hover:border-emerald-300 hover:bg-emerald-50/30 transition-colors"
                                >
                                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 text-sm font-bold flex-shrink-0">
                                    #{String(q.queue_number).padStart(2, '0')}
                                  </span>
                                  <div className="flex-1 min-w-0">
                                    <p className="text-sm font-medium text-ink-900 truncate">
                                      {q.first_name} {q.last_name}
                                    </p>
                                    <p className="text-sm text-ink-500 truncate">
                                      {consult?.chief_complaint || 'Recorded'}
                                    </p>
                                  </div>
                                  {canConsult && consult && (
                                    <Button size="sm" onClick={() => startEdit(consult)}>Edit</Button>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>

                    </Card>
                                        {/* Next patient mini-card */}
                    {nextWaiting && (
                      <Card padding="p-3">
                        <p className="text-sm font-bold text-ink-400 uppercase tracking-wider mb-2">
                          {waitingList.length === 1 ? 'Waiting' : 'Up Next'}
                        </p>
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-primary-100 text-primary-700 text-sm font-bold flex-shrink-0">
                            #{String(nextWaiting.queue_number).padStart(2, '0')}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-ink-900 truncate">
                              {nextWaiting.first_name} {nextWaiting.last_name}
                            </p>
                          </div>
                        </div>
                      </Card>
                    )}
                  </div>

                  {/* Right: consultation form (9 cols) — first on phones/tablets */}
                  <div className="lg:col-span-9 space-y-4 order-first lg:order-none">
                    {canConsult ? (
                    <Card padding="p-4">
                      <div className="flex items-center justify-between mb-3 gap-3 flex-wrap">
                        <h3 className="text-base font-semibold text-ink-800">
                          {consultationType === 'prenatal'
                            ? 'Prenatal Consultation'
                            : consultationType === 'postnatal'
                            ? 'Postnatal Consultation'
                            : 'Consultation — S.O.A.P. Notes'}
                        </h3>
                        <div className="flex items-center gap-2">
                          <select
                            value={consultationType}
                            onChange={(e) => setConsultationType(e.target.value)}
                            className={`input-base !py-1.5 !w-auto text-sm font-semibold border ${
                              consultationType === 'prenatal'
                                ? 'border-violet-300 bg-violet-50 text-violet-800'
                                : consultationType === 'postnatal'
                                ? 'border-teal-300 bg-teal-50 text-teal-800'
                                : 'border-sky-300 bg-sky-50 text-sky-800'
                            }`}
                            title="Consultation type"
                          >
                            <option value="normal">Normal</option>
                            <option value="prenatal">Prenatal</option>
                            <option value="postnatal" disabled={Boolean(activeAdmission)}>
                              Postnatal{activeAdmission ? ' (admitted)' : ''}
                            </option>
                          </select>
                        </div>
                      </div>
                      {activeAdmission && (
                        <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                          This patient is currently admitted{activeAdmission.bed_number ? ` (Bed ${activeAdmission.bed_number})` : ''}. A post-natal consultation can be recorded after discharge.
                        </p>
                      )}
                      {consultationType === 'prenatal' ? (
                        <PrenatalConsultationForm
                          patientId={currentServing.patient_id}
                          onSubmit={handleDone}
                          submitting={submitting}
                          onCancel={null}
                          pregnancyContext={pregnancyContext}
                          trimester={currentServing.trimester}
                        />
                      ) : consultationType === 'postnatal' ? (
                        <PostnatalConsultationForm
                          patientId={currentServing.patient_id}
                          onSubmit={handleDone}
                          submitting={submitting}
                          onCancel={null}
                        />
                      ) : (
                        <ConsultationForm
                          patientId={currentServing.patient_id}
                          onSubmit={handleDone}
                          submitting={submitting}
                          onCancel={null}
                          pregnancyContext={pregnancyContext}
                        />
                      )}
                    </Card>
                    ) : (
                    <Card padding="p-4">
                      <div className="p-6 text-center text-ink-500">
                        <p className="font-medium text-ink-700">{currentServing.first_name} {currentServing.last_name} is being seen.</p>
                        <p className="text-sm mt-1">The clinician will record the consultation.</p>
                      </div>
                    </Card>
                    )}
                  </div>
                </div>

                <ReturningPatientsCard
                  rows={followUpRows}
                  month={followUpMonth}
                  onMonthChange={setFollowUpMonth}
                  upcoming={upcomingVisits}
                  queuedIds={queuedPatientIds}
                  onQueue={canQueue ? (r) => setFollowUpTarget({
                    id: r.patient_id ?? r.id,
                    first_name: r.first_name,
                    last_name: r.last_name,
                    due_kind: r.due_kind
                  }) : undefined}
                />
                </div>
              ) : (
                /* ── No one being served ── */
                <div className="space-y-4">
                  {/* Banner: who's next (or what to do) */}
                  <Card padding="p-0" className="overflow-hidden border-l-4 border-l-primary-700">
                    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                      {nextWaiting ? (
                        <>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-full bg-primary-50 px-2.5 py-0.5 text-sm font-bold uppercase tracking-wide text-primary-700">
                                {waitingList.length === 1 ? 'Waiting' : 'Up next'}
                              </span>
                              <span className="rounded-full bg-primary-50 px-2.5 py-0.5 text-sm font-bold text-primary-700">
                                Queue #{String(nextWaiting.queue_number).padStart(2, '0')}
                              </span>
                              <ConsultationTypeBadge type={nextWaiting.consultation_type} />
                            </div>
                            <h2 className="mt-2 text-2xl font-bold leading-tight text-ink-900 break-words">
                              {nextWaiting.first_name} {nextWaiting.last_name}
                            </h2>
                          </div>
                          {canConsult ? (
                            <Button onClick={handleServeNext}>Serve patient</Button>
                          ) : (
                            <span className="text-sm text-ink-500">Waiting for clinician</span>
                          )}
                        </>
                      ) : skippedList.length > 0 ? (
                        <>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-sm font-bold uppercase tracking-wide text-red-700">Skipped</span>
                              <span className="rounded-full bg-primary-50 px-2.5 py-0.5 text-sm font-bold text-primary-700">
                                Queue #{String(skippedList[0].queue_number).padStart(2, '0')}
                              </span>
                            </div>
                            <h2 className="mt-2 text-2xl font-bold leading-tight text-ink-900 break-words">
                              {skippedList[0].first_name} {skippedList[0].last_name}
                            </h2>
                          </div>
                          {canConsult ? (
                            <Button onClick={() => handleReServe(skippedList[0].id)}>Re-serve patient</Button>
                          ) : (
                            <span className="text-sm text-ink-500">Waiting for clinician</span>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="min-w-0">
                            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-sm font-bold uppercase tracking-wide text-emerald-700">
                              {doneList.length > 0 ? 'All caught up' : 'Queue empty'}
                            </span>
                            <h2 className="mt-2 text-2xl font-bold leading-tight text-ink-900">
                              {doneList.length > 0 ? 'All patients attended to' : 'No patients in queue'}
                            </h2>
                          </div>
                        </>
                      )}
                    </div>
                  </Card>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-12">
                      <Card padding="p-3">
                        {/* Queued today */}
                        {waitingList.length > 0 && (
                          <div className="mb-4">
                            <div className="flex items-center justify-between mb-2">
                              <p className="text-sm font-bold text-ink-700 uppercase tracking-wider">Queued today</p>
                              <span className="text-sm font-medium text-ink-500">{waitingList.length}</span>
                            </div>
                            <div className="space-y-1.5">
                              {waitingList.map((q) => (
                                <QueueChip
                                  key={q.id}
                                  q={q}
                                  onClick={!canConsult && canQueue ? () => handleRemoveFromQueue(q.id) : undefined}
                                  actionLabel="Remove"
                                />
                              ))}
                            </div>
                          </div>
                        )}

                        {(waitingList.length > 0 && doneList.length > 0) && (
                          <div className="border-t border-ink-100 my-3" />
                        )}

                        {/* Completed today */}
                        {doneList.length > 0 && (
                          <div>
                            <div className="flex items-center justify-between mb-2">
                              <p className="text-sm font-bold text-emerald-700 uppercase tracking-wider">Completed today</p>
                              <span className="text-sm font-medium text-ink-500">{doneList.length}</span>
                            </div>
                            <div className="space-y-1.5 max-h-[28rem] overflow-y-auto">
                              {doneList.map((q) => {
                                const consult = getConsultationForPatient(q.patient_id);
                                return (
                                  <div
                                    key={q.id}
                                    className="flex items-center gap-2 p-2 rounded-lg border border-ink-100 hover:border-emerald-300 hover:bg-emerald-50/30 transition-colors"
                                  >
                                    <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 text-sm font-bold flex-shrink-0">
                                      #{String(q.queue_number).padStart(2, '0')}
                                    </span>
                                    <div className="flex-1 min-w-0">
                                      <p className="text-sm font-medium text-ink-900 truncate">
                                        {q.first_name} {q.last_name}
                                      </p>
                                      <p className="text-sm text-ink-500 truncate">
                                        {consult?.chief_complaint || 'Recorded'}
                                      </p>
                                    </div>
                                    {canConsult && consult && (
                                      <Button size="sm" onClick={() => startEdit(consult)}>Edit</Button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                      </Card>
                    </div>
                </div>
                </div>
              )}

              {/* Returning patients — follow-ups + next expected visits, one container */}
              {!editing && (
                <ReturningPatientsCard
                  rows={followUpRows}
                  month={followUpMonth}
                  onMonthChange={setFollowUpMonth}
                  upcoming={upcomingVisits}
                  queuedIds={queuedPatientIds}
                  onQueue={canQueue ? (r) => setFollowUpTarget({
                    id: r.patient_id ?? r.id,
                    first_name: r.first_name,
                    last_name: r.last_name,
                    due_kind: r.due_kind
                  }) : undefined}
                />
              )}
            </>
          )}
        </div>
      </div>

      {/* Serve confirmation modal */}
      <Modal
        open={serveConfirm.open}
        onClose={() => setServeConfirm({ open: false, queueId: null })}
        title="Switch serving patient?"
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setServeConfirm({ open: false, queueId: null })}
            >
              Cancel
            </Button>
            <Button onClick={() => confirmServe()}>
              Yes, serve this patient
            </Button>
          </>
        }
      >
        <div className="text-sm text-ink-700 space-y-2">
          <p>
            <strong>{currentServing ? `${currentServing.first_name} ${currentServing.last_name}` : 'A patient'}</strong>{' '}
            is currently being served.
          </p>
          {(() => {
            const target = queue.find((q) => q.id === serveConfirm.queueId);
            return target ? (
              <p>
                Do you want to serve{' '}
                <strong>{target.first_name} {target.last_name}</strong>{' '}
                instead? The current patient will return to the queue.
              </p>
            ) : null;
          })()}
        </div>
      </Modal>

      {/* Patient picker modal */}
      <Modal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="Add patient to queue"
        size="md"
      >
        <div className="space-y-3">
          <input
            type="text"
            placeholder="Search patients…"
            value={pickerSearch}
            onChange={(e) => setPickerSearch(e.target.value)}
            className="input-base text-sm"
          />
          {pickerLoading ? (
            <ListSkeleton rows={5} />
          ) : (
            <ul className="divide-y divide-ink-100 max-h-80 overflow-y-auto">
              {pickerPatients
                .filter((p) => {
                  const q = pickerSearch.trim().toLowerCase().replace(/\s+/g, ' ');
                  return (
                    !q ||
                    `${p.first_name} ${p.last_name}`.toLowerCase().replace(/\s+/g, ' ').includes(q) ||
                    (p.contact_number || '').includes(q)
                  );
                })
                .map((p) => (
                  <li key={p.id} className="flex items-center gap-2 px-3 py-2">
                    <button
                      type="button"
                      disabled={adding}
                      onClick={() => handlePickPatient(p)}
                      className="flex-1 min-w-0 text-left flex items-center gap-3 hover:bg-ink-50 rounded-md transition-colors disabled:opacity-50"
                    >
                      <div className="w-8 h-8 rounded-full bg-primary-100 text-primary-600 inline-flex items-center justify-center text-xs font-bold flex-shrink-0">
                        {p.first_name?.charAt(0)?.toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-base font-semibold text-ink-900 break-words">
                          {p.first_name} {p.last_name}
                        </p>
                        <p className="text-xs text-ink-500">
                          {p.age || '—'} yrs · {p.contact_number || '—'}
                        </p>
                      </div>
                    </button>
                    <Button
                      size="sm"
                      disabled={adding}
                      onClick={() => handlePickPatient(p)}
                    >
                      Queue
                    </Button>
                  </li>
                ))}
              {pickerPatients.filter((p) => {
                const q = pickerSearch.trim().toLowerCase().replace(/\s+/g, ' ');
                return (
                  !q ||
                  `${p.first_name} ${p.last_name}`.toLowerCase().replace(/\s+/g, ' ').includes(q) ||
                  (p.contact_number || '').includes(q)
                );
              }).length === 0 && (
                <li className="text-sm text-ink-500 py-6 text-center">No patients found.</li>
              )}
            </ul>
          )}
        </div>
      </Modal>

      <ConsultationTypeModal
        open={Boolean(typeTarget)}
        patient={typeTarget}
        loading={adding}
        onClose={() => setTypeTarget(null)}
        onSelect={(type) => handleAddToQueue(typeTarget.id, type)}
      />

      <ConsultationTypeModal
        open={Boolean(newQueueTarget)}
        patient={newQueueTarget}
        loading={adding}
        onClose={() => setNewQueueTarget(null)}
        onSelect={(type) => {
          const p = newQueueTarget;
          setNewQueueTarget(null);
          handleAddToQueue(p.id, type);
        }}
      />

      <ConsultationTypeModal
        open={Boolean(followUpTarget)}
        patient={followUpTarget}
        loading={adding}
        defaultType={followUpTarget?.due_kind}
        onClose={() => setFollowUpTarget(null)}
        onSelect={(type) => {
          const p = followUpTarget;
          setFollowUpTarget(null);
          handleAddToQueue(p.id, type);
        }}
      />

      <QuickPatientModal
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        onCreated={(created, names) => setNewQueueTarget({ id: created.id, ...names })}
      />
    </div>
  );
}
