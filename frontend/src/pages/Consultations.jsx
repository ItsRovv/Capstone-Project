import { useCallback, useEffect, useState } from 'react';
import { useOutletContext, Link } from 'react-router-dom';
import { Topbar } from '../components/Topbar';
import { Card, CardHeader } from '../components/UI/Card';
import { Input } from '../components/UI/Input';
import { Button } from '../components/UI/Button';
import { PageLoader } from '../components/UI/Spinner';
import { Modal } from '../components/UI/Modal';
import { Icon } from '../components/Icon';
import { useDraftState } from '../hooks/useFormDraft';
import { useToast } from '../components/UI/Toast';
import { patientService } from '../services/patientService';
import { queueService } from '../services/queueService';
import { monitoringService } from '../services/monitoringService';
import { ConsultationTypeModal } from '../components/ConsultationTypeModal';
import { QuickPatientModal } from '../components/QuickPatientModal';
import { apiError } from '../services/api';
import { formatDay } from '../lib/admission';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

const TYPE_LABELS = { normal: 'Normal', prenatal: 'Prenatal', postnatal: 'Postnatal' };
const TRIMESTER_LABELS = { '1': '1st', '2': '2nd', '3': '3rd' };
const FOLLOWUP_TYPE_META = {
  prenatal: { label: 'Prenatal', cls: 'bg-violet-100 text-violet-800' },
  postnatal: { label: 'Postnatal', cls: 'bg-teal-100 text-teal-800' },
  normal: { label: 'Normal', cls: 'bg-sky-100 text-sky-800' }
};

function queueMeta(q) {
  const type = TYPE_LABELS[q.consultation_type] || 'Normal';
  const tri = q.consultation_type === 'prenatal' && TRIMESTER_LABELS[q.trimester]
    ? ` · ${TRIMESTER_LABELS[q.trimester]} trimester`
    : '';
  return `${type}${tri}`;
}

function StatusBadge({ status }) {
  const styles = {
    waiting: 'bg-primary-100 text-primary-700',
    serving: 'bg-amber-100 text-amber-700',
    done: 'bg-emerald-100 text-emerald-700',
    skipped: 'bg-red-100 text-red-700'
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${styles[status] || 'bg-ink-100 text-ink-600'}`}>
      {status}
    </span>
  );
}

export function Consultations() {
  const { onOpenMenu } = useOutletContext();
  const toast = useToast();

  const [queue, setQueue] = useState([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerPatients, setPickerPatients] = useState([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerSearch, setPickerSearch] = useDraftState('consultations:picker-search', '');
  const [typeTarget, setTypeTarget] = useState(null);
  const [newQueueTarget, setNewQueueTarget] = useState(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [followUpRows, setFollowUpRows] = useState([]);
  const [followUpTarget, setFollowUpTarget] = useState(null);
  const [followupMonth, setFollowupMonth] = useDraftState('consultations:followup-month', (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  })());
  const [followupsLoading, setFollowupsLoading] = useState(true);

  async function load(silent = false) {
    if (!silent) setLoading(true);
    try {
      const data = await queueService.listToday().catch(() => []);
      setQueue(data);
    } catch (err) {
      if (!silent) toast.error(apiError(err, 'Failed to load queue'));
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Silent background refresh — queue and roster update without pressing reload.
  useAutoRefresh(() => { load(true); loadFollowUps(true); }, 3000);

  const loadFollowUps = useCallback(async (silent = false) => {
    if (!silent) setFollowupsLoading(true);
    try {
      const r = await monitoringService.followupsMonth({ month: followupMonth });
      setFollowUpRows(r.rows || []);
    } catch {
      if (!silent) setFollowUpRows([]);
    } finally {
      if (!silent) setFollowupsLoading(false);
    }
  }, [followupMonth]);

  // Monthly follow-up roster — refetches whenever the month changes.
  useEffect(() => {
    loadFollowUps();
  }, [loadFollowUps]);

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

  const waitingList = queue.filter((q) => q.status === 'waiting');
  const servingList = queue.filter((q) => q.status === 'serving');
  const doneList = queue.filter((q) => q.status === 'done');
  const skippedList = queue.filter((q) => q.status === 'skipped');
  const queuedPatientIds = new Set(
    queue.filter((q) => q.status === 'waiting' || q.status === 'serving').map((q) => q.patient_id)
  );

  const monthLabel = new Date(`${followupMonth}-02T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  return (
    <div className="h-full flex flex-col">
      <Topbar
        title="Daily Queue"
        subtitle="Manage today's patient queue."
        onMenuClick={onOpenMenu}
        right={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => setQuickAddOpen(true)}
              className="!border-emerald-200 !bg-emerald-50 !text-emerald-700 hover:!bg-emerald-100 hover:!border-emerald-300"
            >
              <Icon.Plus width={16} height={16} /> <span className="sm:hidden">New</span><span className="hidden sm:inline">Queue new patient</span>
            </Button>
            <Button onClick={openPatientPicker}>
              <Icon.Plus width={16} height={16} /> <span className="sm:hidden">Queue</span><span className="hidden sm:inline">Add to queue</span>
            </Button>
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto pt-3 md:pt-6 pb-4 md:pb-8">
        <div className="w-full px-4 md:px-8 space-y-4">
          {loading ? (
            <PageLoader />
          ) : queue.length === 0 ? (
            <Card>
              <div className="p-10 text-center text-ink-500">
                <Icon.Users width={36} height={36} className="mx-auto text-ink-300 mb-3" />
                <p>No patients in queue today.</p>
                <p className="text-sm mt-1">Add a patient to get started.</p>
              </div>
            </Card>
          ) : (
            <>
              {/* Currently Serving */}
              {servingList.length > 0 && (
                <Card>
                  <CardHeader title="Currently Serving" />
                  <div className="space-y-2 sm:px-4 sm:pb-4">
                    {servingList.map((q) => (
                      <div
                        key={q.id}
                        className="flex items-center gap-2.5 sm:gap-3 p-3 sm:p-4 rounded-xl border border-amber-200 bg-amber-50/30"
                      >
                        <span className="inline-flex flex-shrink-0 items-center justify-center w-12 h-12 rounded-full bg-amber-100 text-amber-700 text-base font-bold">
                          #{String(q.queue_number).padStart(2, '0')}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-base font-semibold text-ink-900 break-words">
                            {q.first_name} {q.last_name}
                          </p>
                          <div className="flex items-center gap-2 flex-wrap">
                            <StatusBadge status={q.status} />
                            <span className="text-xs text-ink-500">{queueMeta(q)}</span>
                          </div>
                        </div>
                        <Link to={`/patients/${q.patient_id}`}><Button size="sm">View profile</Button></Link>
                      </div>
                    ))}
                  </div>
                </Card>
              )}

              {/* Waiting */}
              <Card>
                <CardHeader
                  title="Waiting"
                  subtitle={`${waitingList.length} patient${waitingList.length === 1 ? '' : 's'}`}
                />
                <div className="space-y-2 sm:px-4 sm:pb-4">
                  {waitingList.length === 0 ? (
                    <p className="text-sm text-ink-500 text-center py-4">No waiting patients.</p>
                  ) : (
                    waitingList.map((q) => (
                      <div
                        key={q.id}
                        className="flex items-center gap-2.5 sm:gap-3 p-3 sm:p-4 rounded-xl border border-ink-100 hover:border-primary-300 hover:bg-primary-50/30 transition-colors"
                      >
                        <span className="inline-flex flex-shrink-0 items-center justify-center w-12 h-12 rounded-full bg-primary-100 text-primary-700 text-base font-bold">
                          #{String(q.queue_number).padStart(2, '0')}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-base font-semibold text-ink-900 break-words">
                            {q.first_name} {q.last_name}
                          </p>
                          <div className="flex items-center gap-2 flex-wrap">
                            <StatusBadge status={q.status} />
                            <span className="text-xs text-ink-500">{queueMeta(q)}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 sm:gap-2 flex-shrink-0">
                          <Link to={`/patients/${q.patient_id}`}><Button size="sm">View profile</Button></Link>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleRemoveFromQueue(q.id)}
                            aria-label="Remove from queue"
                            title="Remove from queue"
                          >
                            <Icon.Close width={14} height={14} />
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </Card>

              {/* Done */}
              {doneList.length > 0 && (
                <Card>
                  <CardHeader
                    title="Completed"
                    subtitle={`${doneList.length} patient${doneList.length === 1 ? '' : 's'}`}
                  />
                  <div className="space-y-2 sm:px-4 sm:pb-4">
                    {doneList.map((q) => (
                      <div
                        key={q.id}
                        className="flex items-center gap-2.5 sm:gap-3 p-3 sm:p-4 rounded-xl border border-ink-100 bg-ink-50/40"
                      >
                        <span className="inline-flex flex-shrink-0 items-center justify-center w-10 h-10 rounded-full bg-emerald-100 text-emerald-700 text-sm font-bold">
                          #{String(q.queue_number).padStart(2, '0')}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-base font-semibold text-ink-900 break-words">
                            {q.first_name} {q.last_name}
                          </p>
                          <div className="flex items-center gap-2 flex-wrap">
                            <StatusBadge status={q.status} />
                            <span className="text-xs text-ink-500">{queueMeta(q)}</span>
                          </div>
                        </div>
                        <Link to={`/patients/${q.patient_id}`}><Button size="sm">View profile</Button></Link>
                      </div>
                    ))}
                  </div>
                </Card>
              )}

              {/* Skipped */}
              {skippedList.length > 0 && (
                <Card>
                  <CardHeader
                    title="Skipped"
                    subtitle={`${skippedList.length} patient${skippedList.length === 1 ? '' : 's'}`}
                  />
                  <div className="space-y-2 sm:px-4 sm:pb-4">
                    {skippedList.map((q) => (
                      <div
                        key={q.id}
                        className="flex items-center gap-2.5 sm:gap-3 p-3 sm:p-4 rounded-xl border border-ink-100 bg-red-50/20"
                      >
                        <span className="inline-flex flex-shrink-0 items-center justify-center w-8 h-8 rounded-full bg-red-100 text-red-700 text-xs font-bold">
                          #{String(q.queue_number).padStart(2, '0')}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-base font-semibold text-ink-900 break-words">
                            {q.first_name} {q.last_name}
                          </p>
                          <div className="flex items-center gap-2 flex-wrap">
                            <StatusBadge status={q.status} />
                            <span className="text-xs text-ink-500">{queueMeta(q)}</span>
                          </div>
                        </div>
                        <Link to={`/patients/${q.patient_id}`}><Button size="sm">View profile</Button></Link>
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </>
          )}

          {/* Monthly follow-up roster — scheduled / missed / returned */}
          <Card>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <CardHeader title="Follow-ups" subtitle={monthLabel} />
              <div className="w-full sm:w-48">
                <Input
                  label="Month"
                  type="month"
                  value={followupMonth}
                  onChange={(e) => setFollowupMonth(e.target.value)}
                />
              </div>
            </div>
            {followupsLoading ? (
              <PageLoader />
            ) : followUpRows.length === 0 ? (
              <p className="text-sm text-ink-500 text-center py-6">No follow-ups recorded for {monthLabel}.</p>
            ) : (
              <div className="space-y-5 sm:px-4 sm:pb-4">
                {(['normal', 'prenatal', 'postnatal']).map((kind) => {
                  const meta = FOLLOWUP_TYPE_META[kind];
                  const rows = followUpRows.filter((r) => (r.due_kind || 'normal') === kind);
                  return (
                    <FollowUpMonthGroup
                      key={kind}
                      title={`${meta.label} follow-ups`}
                      badgeCls={meta.cls}
                      rows={rows}
                      emptyText={`No ${meta.label.toLowerCase()} follow-ups this month.`}
                      queuedPatientIds={queuedPatientIds}
                      onQueue={(r) => setFollowUpTarget({
                        id: r.patient_id,
                        first_name: r.first_name,
                        last_name: r.last_name,
                        due_kind: r.due_kind
                      })}
                    />
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>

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
            <PageLoader label="Loading patients…" />
          ) : (
            <ul className="divide-y divide-ink-100 max-h-80 overflow-y-auto">
              {pickerPatients
                .filter((p) => {
                  const q = pickerSearch.toLowerCase();
                  return (
                    !q ||
                    `${p.first_name} ${p.last_name}`.toLowerCase().includes(q) ||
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
                const q = pickerSearch.toLowerCase();
                return (
                  !q ||
                  `${p.first_name} ${p.last_name}`.toLowerCase().includes(q) ||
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

const MONTH_ROW_STYLES = {
  scheduled: 'border-sky-200 bg-sky-50/30',
  missed: 'border-red-200 bg-red-50/30',
  returned: 'border-emerald-200 bg-emerald-50/30'
};

function MonthFollowUpRow({ r, inQueue, onQueue }) {
  const meta = FOLLOWUP_TYPE_META[r.due_kind] || FOLLOWUP_TYPE_META.normal;
  const status = r.status;
  return (
    <div className={`flex items-center gap-2.5 sm:gap-3 p-3 sm:p-4 rounded-xl border ${MONTH_ROW_STYLES[status]}`}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <Link
            to={`/patients/${r.patient_id}`}
            className="text-base font-semibold text-ink-900 hover:text-primary-700 hover:underline break-words"
          >
            {r.first_name} {r.last_name}
          </Link>
          {status === 'scheduled' && (
            <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">Scheduled</span>
          )}
          {status === 'missed' && (
            <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-800">Missed</span>
          )}
          {status === 'returned' && (
            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">Returned</span>
          )}
        </div>
        <p className="text-xs text-ink-500 mt-0.5">
          {[
            r.due_date ? `due ${formatDay(r.due_date)}` : null,
            r.returned_date ? `returned ${formatDay(r.returned_date)}` : null,
            r.trimester || null,
            r.weeks != null && r.weeks !== '' ? `${r.weeks}wks` : null
          ].filter(Boolean).join(' · ') || 'Follow-up visit'}
        </p>
      </div>
      {status === 'returned' ? (
        <span className="text-xs font-semibold text-emerald-700 bg-emerald-100 rounded-full px-2.5 py-1 flex-shrink-0">Done</span>
      ) : inQueue ? (
        <span className="text-xs font-semibold text-amber-700 bg-amber-100 rounded-full px-2.5 py-1 flex-shrink-0">In queue</span>
      ) : (
        <Button size="sm" onClick={onQueue}>Queue</Button>
      )}
    </div>
  );
}

function FollowUpMonthGroup({ title, badgeCls, rows, emptyText, queuedPatientIds, onQueue }) {
  const sorted = [...rows].sort((a, b) => {
    const rank = { missed: 0, scheduled: 1, returned: 2 };
    return (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || a.due_date.localeCompare(b.due_date);
  });
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-bold uppercase tracking-wider text-ink-600 flex items-center gap-2">
          {title}
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold normal-case ${badgeCls}`}>{rows.length}</span>
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-400 text-center py-3">{emptyText}</p>
      ) : (
        <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
          {sorted.map((r) => (
            <MonthFollowUpRow
              key={`${r.patient_id}-${r.due_date}-${r.due_kind}`}
              r={r}
              inQueue={queuedPatientIds.has(r.patient_id)}
              onQueue={onQueue ? () => onQueue(r) : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}
