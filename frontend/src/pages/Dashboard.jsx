import { useState, useEffect, useRef } from 'react';
import { useOutletContext, Link } from 'react-router-dom';
import { Card, CardHeader } from '../components/UI/Card';
import { Button } from '../components/UI/Button';
import { Spinner, PageLoader } from '../components/UI/Spinner';
import { Modal } from '../components/UI/Modal';
import { Icon } from '../components/Icon';
import { useToast } from '../components/UI/Toast';
import { Input } from '../components/UI/Input';
import { patientService } from '../services/patientService';
import { consultationService } from '../services/consultationService';
import { admissionService } from '../services/admissionService';
import { StatusChip } from '../components/admission/StatusChip';
import { followupState, formatDay, timeAgo, useWard } from '../lib/admission';
import { useDraftState } from '../hooks/useFormDraft';
import { reportService } from '../services/reportService';
import { monitoringService } from '../services/monitoringService';
import { consultationTransactionService } from '../services/consultationTransactionService';
import { queueService } from '../services/queueService';
import { apiError } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { canViewModule } from '../lib/modules';
import { ReportDocument } from '../components/ReportDocument';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

function StatCard({ icon, label, value, hint, tone = 'primary' }) {
  const tones = {
    primary: 'bg-primary-50 text-primary-600',
    info: 'bg-sky-50 text-sky-600',
    success: 'bg-emerald-50 text-emerald-600',
    warning: 'bg-amber-50 text-amber-600'
  };
  return (
    <Card hover className="relative overflow-hidden">
      <div
        className={`absolute top-0 right-0 w-24 h-24 -mr-8 -mt-8 rounded-full opacity-50 ${tones[tone]}`}
      />
      <div
        className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl inline-flex items-center justify-center mb-2.5 sm:mb-4 ${tones[tone]}`}
      >
        {icon}
      </div>
      <p className="relative text-xs sm:text-sm text-ink-500 font-medium leading-snug">{label}</p>
      <p className="relative text-2xl sm:text-3xl font-display font-bold text-ink-900 mt-0.5 sm:mt-1">{value}</p>
      {hint && <p className="text-xs text-ink-500 mt-1">{hint}</p>}
    </Card>
  );
}

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

function formatTime(d) {
  if (!d) return '—';
  return new Date(d).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit'
  });
}

function todayISO() {
  return new Date().toISOString().split('T')[0];
}

export function Dashboard() {
  useOutletContext();
  const { user } = useAuth();
  const toast = useToast();

  const [stats, setStats] = useState({
    patients: 0,
    todayConsultations: 0,
    transactions: 0,
    reports: 0
  });
  const [todayConsults, setTodayConsults] = useState([]);
  const [returnVisits, setReturnVisits] = useState([]);
  const [recentConsultations, setRecentConsultations] = useState([]);
  const [queue, setQueue] = useState([]);
  const [loading, setLoading] = useState(true);
  const carouselRef = useRef(null);

  const [reportModal, setReportModal] = useDraftState('dashboard:report-modal', { open: false, date: todayISO() }, (m) => ({ ...m, open: false }));
  const [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState(null);
  const [quickDischargeOpen, setQuickDischargeOpen] = useState(false);
  const { ward } = useWard();
  const [admitted, setAdmitted] = useState([]);
  const [followups, setFollowups] = useState([]);

  // Widgets and fetches follow module access — no Reports card or Daily
  // Report for accounts without the reports module, etc.
  const canPatients = canViewModule(user, 'patients');
  const canConsultations = canViewModule(user, 'consultations');
  const canTransactions = canViewModule(user, 'transactions');
  const canReports = canViewModule(user, 'reports');
  const canAdmissions = canViewModule(user, 'admissions');
  const canMonitoring = canViewModule(user, 'monitoring');
  // Returning-patient schedule is shared consultation data — visible to
  // anyone with consultations or monitoring access.
  const canReturnVisits = canConsultations || canMonitoring;
  // One Consultation module for every role — /consultations renders the
  // consult workspace for clinical roles and the queue board for staff.
  const consultHome = '/consultations';

  async function load(silent = false) {
    if (!silent) setLoading(true);
    try {
      const [patientsRes, reports, active, todayRes, recent, transactions, queueRes, admittedRes, followupRes] = await Promise.all([
        canPatients ? patientService.list('', { page: 1, limit: 50 }) : Promise.resolve({ total: 0 }),
        canReports ? reportService.list().catch(() => []) : Promise.resolve([]),
        canReturnVisits ? monitoringService.returnVisits().then((r) => r.rows).catch(() => []) : Promise.resolve([]),
        canConsultations ? consultationService.today().catch(() => ({ count: 0 })) : Promise.resolve({ count: 0 }),
        canConsultations ? consultationService.recent(8).catch(() => []) : Promise.resolve([]),
        canTransactions ? consultationTransactionService.listAll().catch(() => []) : Promise.resolve([]),
        canConsultations ? queueService.listToday().catch(() => []) : Promise.resolve([]),
        canAdmissions ? admissionService.current().catch(() => []) : Promise.resolve([]),
        canAdmissions ? admissionService.followups('pending').catch(() => []) : Promise.resolve([])
      ]);

      const patientTotal = patientsRes.total ?? patientsRes.data?.length ?? 0;
      const todayCount = todayRes?.count || 0;

      setStats({
        patients: patientTotal,
        todayConsultations: todayCount,
        transactions: transactions.length,
        reports: reports.length
      });
      setReturnVisits(active);
      setTodayConsults([]);
      setRecentConsultations(recent);
      setQueue(queueRes || []);
      setAdmitted(admittedRes || []);
      setFollowups(followupRes || []);
    } catch (err) {
      if (!silent) toast.error(apiError(err, 'Failed to load dashboard'));
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Silent background refresh — dashboard stats stay live for all roles.
  useAutoRefresh(() => load(true), 3000);

  const statCards = [
    canPatients && { to: '/patients', icon: <Icon.Users />, label: 'Total patients', value: stats.patients, tone: 'primary' },
    canConsultations && { to: '/consultations', icon: <Icon.Stethoscope />, label: "Today's consultations", value: stats.todayConsultations, tone: 'info' },
    canTransactions && { to: '/transactions', icon: <Icon.Receipt />, label: 'Total transactions', value: stats.transactions, tone: 'success' },
    canReports && { to: '/reports', icon: <Icon.Report />, label: 'Reports generated', value: stats.reports, tone: 'warning' }
  ].filter(Boolean);

  const quickActions = [
    canPatients && { to: '/patients?action=add', iconCls: 'bg-primary-100 text-primary-600', icon: <Icon.Plus />, title: 'Add patient', sub: 'Register a new patient' },
    canConsultations && { to: '/patients?action=consult', iconCls: 'bg-emerald-100 text-emerald-600', icon: <Icon.Stethoscope />, title: 'New consultation', sub: 'Record a visit' },
    canAdmissions && { onClick: () => setQuickDischargeOpen(true), iconCls: 'bg-amber-100 text-amber-600', icon: <Icon.Clipboard />, title: 'Pre-discharge checklist', sub: 'Check before going home' }
  ].filter(Boolean);

  // Column counts follow how many widgets the account can actually see.
  const statCols = { 1: 'lg:grid-cols-1', 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3' }[statCards.length] || 'lg:grid-cols-4';
  const statMobileCols = statCards.length === 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2';
  const actionCols = { 1: 'sm:grid-cols-1', 2: 'sm:grid-cols-2' }[quickActions.length] || 'sm:grid-cols-3';
  const pairCols = (a, b) => (a && b ? 'lg:grid-cols-2' : '');

  async function generateReport() {
    setGenerating(true);
    setGenerated(null);
    try {
      const result = await reportService.generate(reportModal.date);
      setGenerated(result);
      toast.success('Report generated');
      load();
    } catch (err) {
      toast.error(apiError(err, 'Report generation failed'));
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 overflow-y-auto pb-4 md:pb-8">
        <div className="w-full px-4 md:px-8 pt-4 md:pt-6 space-y-4 sm:space-y-5">
          {loading ? (
            <PageLoader label="Loading dashboard…" />
          ) : (
            <>
              {/* Profile banner */}
              <div className="bg-white rounded-lg border border-ink-200 px-4 sm:px-5 py-3 sm:py-4 flex items-center gap-3 sm:gap-4">
                <div className="w-11 h-11 sm:w-14 sm:h-14 rounded-full bg-primary-700 text-white flex items-center justify-center text-lg sm:text-xl font-bold font-display flex-shrink-0">
                  {user?.name?.charAt(0)?.toUpperCase() || 'U'}
                </div>
                <div className="min-w-0">
                  <h1 className="text-lg md:text-xl font-display font-bold text-ink-900 uppercase tracking-wide truncate">
                    {user?.name || 'Staff'}
                  </h1>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <span className="text-sm text-ink-500">
                      Good {greet()} — here's what's happening at JLMC today.
                    </span>
                  </div>
                </div>
              </div>

              <div className={`grid ${statMobileCols} ${statCols} gap-2.5 sm:gap-4`}>
              {statCards.map((s) => (
                <Link key={s.to} to={s.to} className="block cursor-pointer">
                  <StatCard icon={s.icon} label={s.label} value={s.value} tone={s.tone} />
                </Link>
              ))}
            </div>

            <div className={`grid grid-cols-1 gap-4 ${pairCols(canAdmissions, true)}`}>
              {/* Quick actions */}
              <Card>
                <CardHeader
                  title="Quick actions"
                  subtitle="Common workflows to get you started."
                />
                <div className={`grid grid-cols-1 ${actionCols} gap-3`}>
                  {quickActions.map((a) => {
                    const inner = (
                      <div className="rounded-xl border border-ink-100 p-4 h-full hover:border-primary-300 hover:bg-primary-50/40 transition-colors">
                        <div className={`w-9 h-9 rounded-lg inline-flex items-center justify-center mb-3 ${a.iconCls}`}>
                          {a.icon}
                        </div>
                        <p className="font-medium text-ink-900">{a.title}</p>
                        <p className="text-xs text-ink-500 mt-0.5">{a.sub}</p>
                      </div>
                    );
                    return a.to ? (
                      <Link key={a.to} to={a.to} className="block">{inner}</Link>
                    ) : (
                      <button key={a.title} type="button" onClick={a.onClick} className="block w-full text-left">{inner}</button>
                    );
                  })}
                </div>
              </Card>

              {canAdmissions && (
              <div className="bg-white rounded-lg border border-ink-200 p-4">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-ink-800">Follow-up visits</h2>
                    <p className="text-xs text-ink-500">Check-ups after going home</p>
                  </div>
                  <Link to="/admissions?tab=followups" className="text-xs font-medium text-primary-700 hover:text-primary-800">View all</Link>
                </div>
                {followups.length === 0 ? (
                  <div className="text-sm text-ink-500 py-6 text-center">No follow-ups waiting.</div>
                ) : (
                  <ul className="divide-y divide-ink-100">
                    {followups.slice(0, 5).map((f) => {
                      const overdue = followupState(f) === 'overdue';
                      return (
                        <li key={f.id}>
                          <Link to="/admissions?tab=followups" className="flex items-center justify-between gap-3 py-2.5 hover:bg-ink-50/60 px-2 rounded-lg">
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-ink-900 break-words">{f.first_name} {f.last_name}</p>
                              <p className="text-xs text-ink-500">due {formatDay(f.due_at)}</p>
                            </div>
                            <span className={`text-xs font-medium px-2 py-1 rounded-md whitespace-nowrap ${overdue ? 'bg-red-50 text-red-700' : 'bg-sky-50 text-sky-700'}`}>
                              {overdue ? 'Overdue' : 'Coming up'}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              )}
            </div>

            {(canConsultations || canAdmissions) && (
            <div className={`grid grid-cols-1 gap-4 ${canConsultations && canAdmissions ? 'lg:grid-cols-2' : ''}`}>
              {/* Today's queue */}
              {canConsultations && (
              <div className="bg-white rounded-lg border border-ink-200 p-4">
                {(() => {
                  const activeQueue = queue.filter((q) => q.status === 'waiting' || q.status === 'serving');
                  return (
                    <>
                      <div className="flex items-center justify-between mb-3">
                        <div>
                          <h2 className="text-sm font-semibold text-ink-800">Today's Queue</h2>
                          <p className="text-xs text-ink-500">
                            {activeQueue.filter((q) => q.status === 'waiting').length} waiting · {activeQueue.filter((q) => q.status === 'serving').length} serving
                          </p>
                        </div>
                        <Link to="/consultations" className="text-xs font-medium text-primary-700 hover:text-primary-800">
                          View all
                        </Link>
                      </div>
                      {activeQueue.length === 0 ? (
                        <div className="text-sm text-ink-500 py-6 text-center">
                          No patients in queue today.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {activeQueue.slice(0, 5).map((q) => (
                            <Link
                              key={q.id}
                              to={`/patients/${q.patient_id}`}
                              className="flex items-center gap-3 p-2.5 rounded-lg border border-ink-100 hover:border-primary-300 hover:bg-primary-50/30 transition-colors"
                            >
                              <span className={`inline-flex items-center justify-center w-8 h-8 rounded-full text-xs font-bold ${
                                q.status === 'serving'
                                  ? 'bg-amber-100 text-amber-700'
                                  : 'bg-primary-100 text-primary-700'
                              }`}>
                                #{String(q.queue_number).padStart(2, '0')}
                              </span>
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-ink-900 truncate">
                                  {q.first_name} {q.last_name}
                                </p>
                                <p className="text-xs text-ink-500 capitalize">{q.status}</p>
                              </div>
                              <span className="text-xs text-primary-600 font-medium whitespace-nowrap">
                                Serve →
                              </span>
                            </Link>
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
              )}

              {canAdmissions && (
              <div className="bg-white rounded-lg border border-ink-200 p-4">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-ink-800">In the {(ward?.name || 'ward').toLowerCase()}</h2>
                    <p className="text-xs text-ink-500">
                      {ward ? `${ward.totalBeds - ward.freeBeds.length} of ${ward.totalBeds} beds in use` : 'Patients currently admitted'}
                    </p>
                  </div>
                  <Link to="/admissions" className="text-xs font-medium text-primary-700 hover:text-primary-800">View all</Link>
                </div>
                {admitted.length === 0 ? (
                  <div className="text-sm text-ink-500 py-6 text-center">No one is admitted right now.</div>
                ) : (
                  <ul className="divide-y divide-ink-100">
                    {admitted.slice(0, 5).map((a) => (
                      <li key={a.id}>
                        <Link to={`/admissions/${a.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:bg-ink-50/60 px-2 rounded-lg">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-ink-900 break-words">{a.first_name} {a.last_name}</p>
                            <p className="text-xs text-ink-500">{a.bed_number ? `Bed ${a.bed_number} · ` : ''}admitted {timeAgo(a.admitted_at)}</p>
                          </div>
                          <StatusChip status={a.status} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              )}
            </div>
            )}

            {/* Upcoming visits — returning patients and their next expected visit */}
            {canReturnVisits && (
            <div className="bg-white rounded-lg border border-ink-200 p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-sm font-semibold text-ink-800">Upcoming visits</h2>
                  <p className="text-xs text-ink-500">Returning patients — next expected visit</p>
                </div>
                <Link to={consultHome} className="text-xs font-medium text-primary-700 hover:text-primary-800">
                  View all
                </Link>
              </div>
              {returnVisits.length === 0 ? (
                <div className="text-sm text-ink-500 py-6 text-center">
                  No returning patients scheduled right now.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {returnVisits.slice(0, 6).map((p, i) => {
                    const overdue = p.days_until != null && p.days_until < 0;
                    const dueToday = p.days_until === 0;
                    const typeLabel =
                      p.due_kind === 'postnatal' || p.latest_type === 'postnatal' ? 'Postnatal'
                      : p.due_kind === 'prenatal' || p.latest_type === 'prenatal' ? 'Prenatal'
                      : 'Normal';
                    return (
                      <Link
                        key={p.patient_id}
                        to={`/patients/${p.patient_id}`}
                        className="rounded-lg border border-ink-200 overflow-hidden hover:border-primary-300 transition-colors"
                      >
                        <div className={BANNER_TONES[(i + 1) % BANNER_TONES.length]} />
                        <div className="p-3">
                          <p className="font-medium text-ink-900 text-sm truncate">
                            {p.first_name} {p.last_name}
                          </p>
                          <p className="text-xs text-ink-500 truncate mt-0.5">
                            {typeLabel}{p.trimester ? ` · ${p.trimester}${p.weeks != null && p.weeks !== '' ? ` ${p.weeks}wks` : ''}` : ''}
                          </p>
                          <p className={`text-xs mt-1 font-medium ${p.returned_today ? 'text-emerald-600' : overdue ? 'text-red-600' : 'text-primary-700'}`}>
                            {p.returned_today
                              ? 'Returned today'
                              : p.due_date
                                ? overdue
                                  ? `${-p.days_until}d overdue · was due ${formatDate(p.due_date)}`
                                  : dueToday
                                    ? `Due today · ${formatDate(p.due_date)}`
                                    : `Due ${formatDate(p.due_date)} · in ${p.days_until}d`
                                : `Last visit ${formatDate(p.last_visit)}`}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
            )}

            {(canReports || canConsultations) && (
            <div className={`grid grid-cols-1 gap-4 ${canReports && canConsultations ? 'lg:grid-cols-2' : ''}`}>
            {/* Daily report */}
            {canReports && (
            <Card className="flex flex-col">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-primary-100 text-primary-600 inline-flex items-center justify-center">
                  <Icon.FileText />
                </div>
                <div>
                  <p className="text-sm font-medium text-ink-500">Daily Report</p>
                  <p className="font-display text-lg font-bold text-ink-900">
                    {new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                  </p>
                </div>
              </div>
              <p className="text-sm text-ink-600 flex-1">
                Summarize today's consultations into a structured report.
              </p>
              <Button
                onClick={() => {
                  setReportModal({ open: true, date: todayISO() });
                  setGenerated(null);
                }}
                className="mt-4 w-full"
                size="md"
              >
                <Icon.FileText width={16} height={16} />
                Generate report
              </Button>
            </Card>
            )}

            {/* Recently accessed — consultations carousel */}
            {canConsultations && (
            <div className="bg-white rounded-lg border border-ink-200 p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-ink-800">Recent consultations</h2>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => carouselRef.current?.scrollBy({ left: -260, behavior: 'smooth' })}
                    className="w-7 h-7 rounded-md border border-ink-200 text-ink-500 hover:bg-ink-50 inline-flex items-center justify-center"
                    aria-label="Scroll left"
                  >
                    <Icon.Chevron width={14} height={14} className="rotate-180" />
                  </button>
                  <button
                    type="button"
                    onClick={() => carouselRef.current?.scrollBy({ left: 260, behavior: 'smooth' })}
                    className="w-7 h-7 rounded-md border border-ink-200 text-ink-500 hover:bg-ink-50 inline-flex items-center justify-center"
                    aria-label="Scroll right"
                  >
                    <Icon.Chevron width={14} height={14} />
                  </button>
                </div>
              </div>
              {recentConsultations.length === 0 ? (
                <div className="text-sm text-ink-500 py-6 text-center">
                  No consultations recorded yet.
                </div>
              ) : (
                <div ref={carouselRef} className="flex gap-3 overflow-x-auto pb-1 scroll-smooth">
                  {recentConsultations.map((c, i) => (
                    <Link
                      key={c.id}
                      to={`/patients/${c.patient_id}?tab=consultations&consultation=${c.id}`}
                      className="flex-shrink-0 w-56 rounded-lg border border-ink-200 overflow-hidden hover:border-primary-300 transition-colors"
                    >
                      <div className={BANNER_TONES[i % BANNER_TONES.length]} />
                      <div className="p-3">
                        <p className="text-[11px] text-ink-400">{formatDate(c.visit_date)}</p>
                        <p className="font-medium text-ink-900 text-sm truncate mt-0.5">
                          {c.patient_first_name} {c.patient_last_name}
                        </p>
                        <p className="text-xs text-ink-500 truncate mt-0.5">
                          {c.chief_complaint || 'Consultation visit'}
                        </p>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
            )}
            </div>
            )}
          </>
        )}
        </div>
      </div>

      <Modal
        open={quickDischargeOpen}
        onClose={() => setQuickDischargeOpen(false)}
        title="Pre-discharge checklist"
        size="md"
      >
        {admitted.length === 0 ? (
          <div className="text-sm text-ink-500 py-8 text-center">No one is admitted right now.</div>
        ) : (
          <ul className="divide-y divide-ink-100">
            {admitted.map((a) => (
              <li key={a.id} className="py-3 flex items-center justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-ink-900 break-words">{a.first_name} {a.last_name}</p>
                  <p className="text-xs text-ink-500">admitted {timeAgo(a.admitted_at)}</p>
                </div>
                <StatusChip status={a.status} />
                <Link to={`/admissions/${a.id}?step=discharge`} onClick={() => setQuickDischargeOpen(false)}>
                  <Button size="sm" variant="secondary">Open checklist</Button>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Modal>

      <Modal
        open={reportModal.open}
        onClose={() => setReportModal((m) => ({ ...m, open: false }))}
        title="Generate report"
        size="lg"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setReportModal((m) => ({ ...m, open: false }))}
            >
              Close
            </Button>
            <Button onClick={generateReport} loading={generating}>
              <Icon.FileText width={16} height={16} />
              Generate
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {!generated && !generating && (
            <div className="rounded-xl border border-ink-100 bg-ink-50/50 p-4">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-9 h-9 rounded-lg bg-primary-100 text-primary-600 inline-flex items-center justify-center">
                  <Icon.FileText width={18} height={18} />
                </div>
                <div>
                  <p className="font-medium text-ink-900 text-sm">Daily consultation report</p>
                  <p className="text-xs text-ink-500">Select a date to generate the report.</p>
                </div>
              </div>
            </div>
          )}
          <Input
            type="date"
            label="Report date"
            value={reportModal.date}
            onChange={(e) => setReportModal((m) => ({ ...m, date: e.target.value }))}
          />
          {generated && (
            <ReportDocument
              metrics={generated.metrics}
              date={reportModal.date}
              type="daily"
            />
          )}
          {generating && (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <Spinner size="md" />
              <p className="text-sm text-ink-500">Compiling report…</p>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}

const BANNER_TONES = [
  'h-16 bg-primary-500',
  'h-16 bg-primary-700',
  'h-16 bg-emerald-600',
  'h-16 bg-sky-600'
];

function greet() {
  const h = new Date().getHours();
  if (h < 12) return 'morning';
  if (h < 18) return 'afternoon';
  return 'evening';
}
