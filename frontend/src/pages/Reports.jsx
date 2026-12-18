import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Topbar } from '../components/Topbar';
import { Card } from '../components/UI/Card';
import { Button } from '../components/UI/Button';
import { Modal } from '../components/UI/Modal';
import { Spinner } from '../components/UI/Spinner';
import { Swap, Skeleton } from '../components/UI/Skeleton';
import { EmptyState } from '../components/UI/EmptyState';
import { Magnetic } from '../components/UI/Magnetic';
import { Icon } from '../components/Icon';
import { useToast } from '../components/UI/Toast';
import { Input } from '../components/UI/Input';
import { useDraftState } from '../hooks/useFormDraft';
import { reportService } from '../services/reportService';
import { apiError } from '../services/api';
import { ReportDocument } from '../components/ReportDocument';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

function todayISO() {
  return new Date().toISOString().split('T')[0];
}

function ReportsSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="rounded-xl border border-ink-100 bg-white p-3 sm:p-4 space-y-2">
            <Skeleton className="h-3 w-2/5" />
            <Skeleton className="h-6 w-1/3" />
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-8 w-24 rounded-lg" />
        ))}
      </div>
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="rounded-xl border border-ink-100 bg-white p-4 space-y-2.5">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-3 w-2/3" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

function SummaryCard({ title, value, icon: IconComponent, accent = 'primary', className = '' }) {
  const styles = {
    primary: 'bg-primary-50 text-primary-700 border-primary-100',
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-100',
    ink: 'bg-ink-50 text-ink-600 border-ink-100'
  };
  return (
    <Card padding="p-3 sm:p-4" className={`border border-ink-100 ${className}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] sm:text-xs font-bold text-ink-400 uppercase tracking-wider leading-tight">{title}</p>
          <p className="text-lg sm:text-2xl font-bold text-ink-900 mt-1 break-words leading-tight tabular-nums">{value}</p>
        </div>
        <div className={`w-8 h-8 sm:w-10 sm:h-10 flex-shrink-0 rounded-lg border flex items-center justify-center ${styles[accent]}`}>
          <IconComponent width={20} height={20} />
        </div>
      </div>
    </Card>
  );
}

export function Reports() {
  const { onOpenMenu } = useOutletContext();
  const toast = useToast();
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);

  const [modal, setModal] = useDraftState('reports:generate', {
    open: false,
    date: todayISO(),
    type: 'daily',
    startDate: todayISO(),
    endDate: todayISO(),
    trimester: '1'
  }, (m) => ({ ...m, open: false }));
  const [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState(null);
  const [viewing, setViewing] = useState(null);
  // Plain state — report searches start fresh on every visit.
  const [search, setSearch] = useState('');

  async function load(silent = false) {
    if (!silent) setLoading(true);
    try {
      const data = await reportService.list();
      setReports(data);
    } catch (err) {
      if (!silent) toast.error(apiError(err, 'Failed to load reports'));
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Silent background refresh — generated reports list stays live.
  useAutoRefresh(() => load(true), 3000);

  function openGenerateModal() {
    setModal({
      open: true,
      date: todayISO(),
      type: 'daily',
      startDate: todayISO(),
      endDate: todayISO(),
      trimester: '1'
    });
    setGenerated(null);
  }

  async function generate() {
    if (['custom', 'trimester', 'philhealth', 'items', 'revenue'].includes(modal.type) && modal.startDate > modal.endDate) {
      toast.error('Start date must be on or before the end date');
      return;
    }
    setGenerating(true);
    setGenerated(null);
    try {
      const result = await reportService.generate(modal.date, modal.type, {
        startDate: modal.startDate,
        endDate: modal.endDate,
        trimester: modal.trimester
      });
      setGenerated(result);
      toast.success('Report generated');
      load();
    } catch (err) {
      toast.error(apiError(err, 'Report generation failed'));
    } finally {
      setGenerating(false);
    }
  }

  function openReport(r) {
    setViewing(r);
  }

  function groupReportsByDate(items) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const weekAgo = new Date(today);
    weekAgo.setDate(weekAgo.getDate() - 7);

    const groups = { Today: [], Yesterday: [], 'This week': [], Older: [] };
    for (const r of items) {
      const d = new Date(r.report_date);
      d.setHours(0, 0, 0, 0);
      if (d.getTime() === today.getTime()) groups.Today.push(r);
      else if (d.getTime() === yesterday.getTime()) groups.Yesterday.push(r);
      else if (d.getTime() > weekAgo.getTime()) groups['This week'].push(r);
      else groups.Older.push(r);
    }
    return groups;
  }

  const query = search.trim().toLowerCase();
  const visibleReports = query
    ? reports.filter((r) => {
        const d = r.report_date ? new Date(r.report_date) : null;
        const haystack = [
          r.report_type,
          r.report_date,                                    // 2026-12-18
          d && formatDate(d),                               // Dec 18, 2026
          d && d.toLocaleDateString('en-US', { month: 'long' }), // December
          d && `${d.getFullYear()}`,
          r.created_at && formatDate(r.created_at),         // generated date
          r.total_patients != null && `${r.total_patients} patient`
        ].filter(Boolean).join(' ').toLowerCase();
        return haystack.includes(query);
      })
    : reports;
  const groupedReports = groupReportsByDate(visibleReports);

  const todayReports = reports.filter((r) => {
    const d = new Date(r.report_date);
    const t = new Date();
    return d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate();
  }).length;
  const latestReport = reports[0];

  return (
    <div className="h-full flex flex-col">
      <Topbar
        title="Reports"
        onMenuClick={onOpenMenu}
        search={search}
        onSearchChange={setSearch}
        right={
          <Magnetic>
            <Button onClick={openGenerateModal}>
              <Icon.FileText width={16} height={16} /> <span className="sm:hidden">Generate</span><span className="hidden sm:inline">Generate report</span>
            </Button>
          </Magnetic>
        }
      />

      <div className="flex-1 overflow-y-auto pt-3 md:pt-6 pb-4 md:pb-8">
        <div className="w-full px-4 md:px-8 space-y-4">
          <Swap loading={loading} skeleton={<ReportsSkeleton />}>
          {reports.length === 0 ? (
            <Card>
              <EmptyState
                icon={<Icon.FileText width={36} height={36} />}
                title="No reports yet"
                description="Generate a report to get a summary of clinic activity."
                action={
                  <Button onClick={openGenerateModal}>
                    <Icon.FileText width={16} height={16} /> Generate your first report
                  </Button>
                }
              />
            </Card>
          ) : (
            <>
              {/* Summary cards */}
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
                <SummaryCard title="Total Reports" value={reports.length} icon={Icon.FileText} accent="primary" />
                <SummaryCard title="Reports Today" value={todayReports} icon={Icon.Report} accent="emerald" />
                <SummaryCard
                  title="Latest Report"
                  value={latestReport ? formatDate(latestReport.report_date) : '—'}
                  icon={Icon.Calendar}
                  accent="ink"
                  className="col-span-2 md:col-span-1"
                />
              </div>

              {/* Grouped report list */}
              <div className="space-y-4">
                {Object.entries(groupedReports).map(([groupName, items]) =>
                  items.length > 0 ? (
                    <div key={groupName}>
                      <h3 className="text-xs font-bold text-ink-400 uppercase tracking-wider mb-2 px-1">{groupName}</h3>
                      <Card padding="p-0" className="overflow-hidden border border-ink-100">
                        <ul className="divide-y divide-ink-100">
                          {items.map((r) => (
                            <li
                              key={r.id}
                              className="px-5 py-4 hover:bg-ink-50/50 transition-colors"
                            >
                              <div className="flex items-center justify-between gap-4">
                                <div className="flex items-center gap-3 flex-1 min-w-0">
                                  <div className="w-10 h-10 rounded-lg bg-primary-50 text-primary-600 inline-flex items-center justify-center flex-shrink-0">
                                    <Icon.Report width={18} height={18} />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <p className="font-semibold text-ink-900">{formatDate(r.report_date)}</p>
                                      <span className="inline-flex items-center justify-center w-20 px-2.5 py-0.5 rounded-md text-xs font-medium bg-ink-100 text-ink-700 capitalize">
                                        {r.report_type}
                                      </span>
                                    </div>
                                    <p className="text-xs text-ink-500 mt-0.5">
                                      {r.total_patients || 0} patient{r.total_patients === 1 ? '' : 's'} · Generated {formatDate(r.created_at)}
                                    </p>
                                  </div>
                                </div>
                                <Button size="sm" variant="secondary" onClick={() => openReport(r)}>
                                  View
                                </Button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </Card>
                    </div>
                  ) : null
                )}
              </div>

              {visibleReports.length === 0 && (
                <Card>
                  <div className="p-8 text-center text-ink-500">
                    <p>No reports match “{search.trim()}”.</p>
                    <p className="text-sm mt-1">Try a report type, month, or date — e.g. “weekly”, “december”, “2026-11”.</p>
                  </div>
                </Card>
              )}
            </>
          )}
          </Swap>
        </div>
      </div>

      {/* Generate modal */}
      <Modal
        open={modal.open}
        onClose={() => setModal((m) => ({ ...m, open: false }))}
        title="Generate report"
        size="2xl"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setModal((m) => ({ ...m, open: false }))}
            >
              Close
            </Button>
            <Button onClick={generate} loading={generating}>
              <Icon.FileText width={16} height={16} /> Generate
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {!generated && !generating && (
            <div className="rounded-xl border border-ink-100 bg-ink-50/50 p-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-primary-100 text-primary-600 inline-flex items-center justify-center">
                  <Icon.FileText width={18} height={18} />
                </div>
                <div>
                  <p className="font-medium text-ink-900 text-sm">Clinic report</p>
                  <p className="text-xs text-ink-500">Choose a type and date to generate the report.</p>
                </div>
              </div>
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-ink-700 mb-1.5">
              Report type
            </label>
            <select
              className="input-base"
              value={modal.type}
              onChange={(e) => setModal((m) => ({ ...m, type: e.target.value }))}
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly (7-day window ending on date)</option>
              <option value="monthly">Monthly Census</option>
              <option value="custom">Custom date range</option>
              <option value="trimester">Trimester</option>
              <option value="philhealth">PhilHealth billing</option>
              <option value="items">Items &amp; supplies usage</option>
              <option value="revenue">Revenue &amp; collections</option>
            </select>
          </div>
          {['custom', 'trimester', 'philhealth', 'items', 'revenue'].includes(modal.type) ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {modal.type === 'trimester' && (
                <div>
                  <label className="block text-sm font-medium text-ink-700 mb-1.5">Trimester</label>
                  <select
                    className="input-base"
                    value={modal.trimester}
                    onChange={(e) => setModal((m) => ({ ...m, trimester: e.target.value }))}
                  >
                    <option value="1">1st Trimester</option>
                    <option value="2">2nd Trimester</option>
                    <option value="3">3rd Trimester</option>
                  </select>
                </div>
              )}
              <Input
                type="date"
                label="From"
                value={modal.startDate}
                onChange={(e) => setModal((m) => ({ ...m, startDate: e.target.value }))}
              />
              <Input
                type="date"
                label="To"
                value={modal.endDate}
                onChange={(e) => setModal((m) => ({ ...m, endDate: e.target.value }))}
              />
            </div>
          ) : modal.type === 'monthly' ? (
            <Input
              type="month"
              label="Report month"
              value={modal.date ? modal.date.slice(0, 7) : ''}
              onChange={(e) => setModal((m) => ({ ...m, date: e.target.value }))}
            />
          ) : (
            <Input
              type="date"
              label={modal.type === 'weekly' ? 'Week ending date' : 'Report date'}
              value={modal.date}
              onChange={(e) => setModal((m) => ({ ...m, date: e.target.value }))}
            />
          )}
          {generated && (
            <ReportDocument
              metrics={generated.metrics}
              date={modal.date}
              type={modal.type}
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

      {/* View report modal */}
      <Modal
        open={!!viewing}
        onClose={() => setViewing(null)}
        title={viewing ? `Report · ${formatDate(viewing.report_date)}` : ''}
        size="2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setViewing(null)}>
              Close
            </Button>
            <Button onClick={() => window.print()}>
              <Icon.FileText width={16} height={16} /> Print / Save as PDF
            </Button>
          </>
        }
      >
        {viewing && (
          <ReportDocument
            metrics={viewing.metrics}
            date={viewing.report_date}
            type={viewing.report_type}
          />
        )}
      </Modal>
    </div>
  );
}
