import { useCallback } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  CartesianGrid, PieChart, Pie, Cell, Legend
} from 'recharts';
import { downloadReportPdf, downloadReportImage } from '../utils/reportPdf';
import { Icon } from './Icon';

const PESO = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const CLAIM_COLORS = {
  not_submitted: '#D97706', submitted: '#0284C7', returned: '#EA580C',
  paid: '#059669', denied: '#DC2626'
};
const STATUS_LABEL = {
  not_submitted: 'Not submitted', submitted: 'Submitted', returned: 'Returned',
  paid: 'Paid', denied: 'Denied'
};
const shortDay = (iso) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

function ChartCard({ title, children, className = '' }) {
  return (
    <div className={`rounded-lg border border-ink-200 p-4 ${className}`}>
      <p className="text-xs font-semibold text-ink-500 uppercase tracking-wider mb-3">{title}</p>
      <div className="h-56">{children}</div>
    </div>
  );
}

const axisStyle = { fontSize: 10, fill: '#718096' };
const tooltipStyle = {
  borderRadius: 8, border: '1px solid #E2E8F0', fontSize: 12,
  boxShadow: '0 4px 12px rgba(15,20,25,0.08)'
};

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  });
}

function SectionHeader({ icon, title }) {
  return (
    <div className="flex items-center gap-2 mb-3 mt-6">
      <div className="w-8 h-8 rounded-lg bg-primary-50 text-primary-600 inline-flex items-center justify-center">
        {icon}
      </div>
      <h3 className="text-sm font-bold text-ink-800 uppercase tracking-wider">{title}</h3>
      <div className="flex-1 h-px bg-ink-200 ml-2" />
    </div>
  );
}

function StatBadge({ label, value, tone = 'primary' }) {
  const tones = {
    primary: 'bg-primary-50 text-primary-700 border-primary-100',
    success: 'bg-emerald-50 text-emerald-700 border-emerald-100',
    warning: 'bg-amber-50 text-amber-700 border-amber-100',
    danger: 'bg-red-50 text-red-700 border-red-100',
    info: 'bg-sky-50 text-sky-700 border-sky-100',
    ink: 'bg-ink-100 text-ink-800 border-ink-300',
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-100'
  };
  return (
    <div className={`rounded-xl border p-4 text-center ${tones[tone]}`}>
      <p className="text-2xl font-display font-bold">{value}</p>
      <p className="text-xs font-medium mt-1 opacity-80">{label}</p>
    </div>
  );
}

function DataTable({ headers, rows }) {
  if (!rows || rows.length === 0) return null;
  return (
    <div className="rounded-lg border border-ink-200 overflow-hidden mt-2">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-ink-50 text-ink-600">
            {headers.map((h, i) => (
              <th key={i} className="text-left px-4 py-2.5 font-semibold text-xs uppercase tracking-wider">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-100">
          {rows.map((row, i) => (
            <tr key={i} className="bg-white hover:bg-ink-50/50">
              {row.map((cell, j) => (
                <td key={j} className="px-4 py-2.5 text-ink-700">{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TrendIndicator({ trend }) {
  if (!trend) return null;
  const { change, prevTotal, currentTotal } = trend;
  const isUp = change > 0;
  const isDown = change < 0;
  const color = isUp ? 'text-emerald-600' : isDown ? 'text-red-600' : 'text-ink-500';
  const bg = isUp ? 'bg-emerald-50' : isDown ? 'bg-red-50' : 'bg-ink-50';
  const arrow = isUp ? '↑' : isDown ? '↓' : '→';

  return (
    <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold ${bg} ${color}`}>
      <span>{arrow}</span>
      <span>{change > 0 ? '+' : ''}{change}% vs previous period</span>
      <span className="opacity-60">({prevTotal} → {currentTotal})</span>
    </div>
  );
}

export function ReportDocument({ metrics, date, type }) {
  const handleDownloadImage = useCallback(() => {
    downloadReportImage(metrics, date, type).catch((err) => console.error('Image download failed:', err));
  }, [metrics, date, type]);

  const handleDownloadPDF = useCallback(() => {
    downloadReportPdf(metrics, date, type).catch((err) => console.error('PDF download failed:', err));
  }, [metrics, date, type]);

  const {
    totalPatients = 0,
    totalConsultations = 0,
    uniquePatients = 0,
    newPatients = 0,
    returningPatients = 0,
    topComplaints = [],
    topDiagnoses = [],
    peakHour,
    trend,
    followUpAlerts = [],
    pregnancy = null,
    admissions = null,
    monthly = false,
    monthYear,
    range,
    dailySeries = [],
    operations = null,
    philhealth = null,
    itemsReport = null,
    revenue = null
  } = metrics || {};

  // Dedicated operations reports render their own layouts.
  if (philhealth) return <PhilhealthReportDoc m={philhealth} range={range} />;
  if (itemsReport) return <ItemsReportDoc m={itemsReport} range={range} />;
  if (revenue) return <RevenueReportDoc m={revenue} daily={dailySeries} range={range} />;

  const isMonthly = monthly || type === 'monthly';
  const trimesterLabel = ['1st', '2nd', '3rd'][Number(metrics?.trimester) - 1];
  const typeLabel = isMonthly
    ? 'Monthly Census'
    : type === 'custom'
      ? 'Custom Period'
      : type === 'trimester'
        ? `${trimesterLabel || ''} Trimester`.trim()
        : `${String(type || 'daily').charAt(0).toUpperCase()}${String(type || 'daily').slice(1)}`;
  const headerDate = isMonthly && monthYear
    ? new Date(monthYear + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : range && (type === 'custom' || type === 'trimester' || type === 'weekly')
      ? `${formatDate(range.start)} – ${formatDate(range.end)}`
      : formatDate(date);

  return (
    <div className="space-y-4">
      {/* Action bar */}
      <div className="flex items-center justify-end gap-2">
        <button
          onClick={handleDownloadImage}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white border border-ink-200 text-ink-700 text-sm font-medium hover:bg-ink-50 transition-colors"
        >
          <Icon.Download width={16} height={16} />
          Download Image
        </button>
        <button
          onClick={handleDownloadPDF}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition-colors"
        >
          <Icon.Report width={16} height={16} />
          Download PDF
        </button>
      </div>

      {/* On-screen preview (downloads are drawn separately as a proper A4 document) */}
      <div
        className="bg-white rounded-xl border border-ink-200 overflow-hidden"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-primary-600 to-primary-700 text-white px-8 py-6">
          <div className="flex items-start justify-between">
            <div>
              <h1 className="text-xl font-display font-bold">Jean Lying-in Maternity Clinic</h1>
              <p className="text-primary-100 text-sm mt-1">Tughan, Juban, Sorsogon</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-primary-200 uppercase tracking-wider font-semibold">{typeLabel} Report</p>
              <p className="text-lg font-bold mt-1">{headerDate}</p>
            </div>
          </div>
        </div>

        {/* Quick Stats */}
        <div className="px-8 py-5 bg-ink-50/50 border-b border-ink-100">
          <div className="grid grid-cols-3 gap-4">
            {isMonthly ? (
              <>
                <StatBadge
                  label="Total Consultations"
                  value={totalConsultations}
                  tone={totalConsultations > 0 ? 'primary' : 'info'}
                />
                <StatBadge
                  label="Unique Patients"
                  value={uniquePatients}
                  tone="success"
                />
                <StatBadge
                  label="Deliveries"
                  value={pregnancy?.deliveries || 0}
                  tone="warning"
                />
              </>
            ) : (
              <>
                <StatBadge
                  label="Total Consultations"
                  value={totalPatients}
                  tone={totalPatients > 0 ? 'primary' : 'info'}
                />
                <StatBadge
                  label="New Patients"
                  value={newPatients}
                  tone="success"
                />
                <StatBadge
                  label="Returning Patients"
                  value={returningPatients}
                  tone="warning"
                />
              </>
            )}
          </div>
          {trend && (
            <div className="mt-3">
              <TrendIndicator trend={trend} />
            </div>
          )}
        </div>

        {/* Report Body */}
        <div className="px-8 py-6 space-y-2">
          {/* Patient Overview */}
          <SectionHeader
            icon={<Icon.Users width={16} height={16} />}
            title="Patient Overview"
          />
          {isMonthly ? (
            totalConsultations === 0 ? (
              <p className="text-sm text-ink-600 italic">No patient consultations were recorded during this month.</p>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-ink-700">
                  Total of <strong>{totalConsultations}</strong> consultation{totalConsultations !== 1 ? 's' : ''} across <strong>{uniquePatients}</strong> unique patient{uniquePatients !== 1 ? 's' : ''} this month.
                </p>
                {newPatients > 0 && (
                  <p className="text-sm text-ink-600">
                    Patient mix: {newPatients} new ({Math.round((newPatients / uniquePatients) * 100)}%) &middot; {returningPatients} returning
                  </p>
                )}
              </div>
            )
          ) : totalPatients === 0 ? (
            <p className="text-sm text-ink-600 italic">No patient consultations were recorded during this period.</p>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-ink-700">
                Total of <strong>{totalPatients}</strong> patient consultation{totalPatients !== 1 ? 's' : ''} recorded.
              </p>
              {newPatients > 0 && (
                <p className="text-sm text-ink-600">
                  Patient mix: {newPatients} new ({Math.round((newPatients / totalPatients) * 100)}%) &middot; {returningPatients} returning
                </p>
              )}
            </div>
          )}

          {/* Trend Analysis */}
          {trend && (
            <>
              <SectionHeader
                icon={<Icon.Trending width={16} height={16} />}
                title="Trend Analysis"
              />
              <div className="bg-ink-50 rounded-lg p-4 text-sm text-ink-700">
                {trend.change === 0 ? (
                  <p>Patient volume held steady at {totalPatients} consultation{totalPatients !== 1 ? 's' : ''}, matching the previous period.</p>
                ) : (
                  <p>
                    Consultation volume <strong>{trend.change > 0 ? 'increased' : 'decreased'} {Math.abs(trend.change)}%</strong> compared to the previous period ({trend.prevTotal} → {trend.currentTotal} consultations).
                    {trend.change > 30 ? ' This indicates strong patient traffic growth.' :
                     trend.change > 0 ? ' This indicates growing patient traffic.' :
                     trend.change < -30 ? ' Consider reviewing outreach or scheduling capacity.' :
                     ' A slight dip worth monitoring.'}
                  </p>
                )}
              </div>
            </>
          )}

          {/* Clinical Summary */}
          <SectionHeader
            icon={<Icon.Report width={16} height={16} />}
            title="Clinical Summary"
          />
          {topComplaints.length > 0 ? (
            <DataTable
              headers={['#', 'Chief Complaint', 'Cases']}
              rows={topComplaints.slice(0, 5).map(([label, count], i) => [i + 1, label && label !== 'null' ? label : 'Not documented', count])}
            />
          ) : (
            <p className="text-sm text-ink-600 italic">No chief complaints were documented.</p>
          )}
          {topDiagnoses.length > 0 && (
            <>
              <p className="text-xs font-semibold text-ink-500 uppercase tracking-wider mt-4 mb-2">Top Diagnoses</p>
              <DataTable
                headers={['#', 'Diagnosis', 'Cases']}
                rows={topDiagnoses.slice(0, 5).map(([label, count], i) => [i + 1, label && label !== 'null' ? label : 'Not documented', count])}
              />
            </>
          )}

          {/* Operational Notes */}
          <SectionHeader
            icon={<Icon.Clock width={16} height={16} />}
            title="Operational Notes"
          />
          {peakHour ? (
            <div className="bg-amber-50 border border-amber-100 rounded-lg p-4">
              <p className="text-sm text-ink-700">
                <strong>Peak hours:</strong> {peakHour.hour % 12 || 12}:00 {peakHour.hour >= 12 ? 'PM' : 'AM'} — {((peakHour.hour + 2) % 12) || 12}:00 {((peakHour.hour + 2) % 24) >= 12 ? 'PM' : 'AM'}
                <span className="text-ink-500 ml-2">({peakHour.count} visits)</span>
              </p>
              <p className="text-xs text-ink-500 mt-1">
                {peakHour.hour < 12 ? 'Morning shifts may need extra staffing.' : 'Afternoon/evening traffic is heaviest.'}
              </p>
            </div>
          ) : (
            <p className="text-sm text-ink-600 italic">No peak-hour data available.</p>
          )}

          {/* Pregnancy Tracking */}
          {pregnancy && (
            <>
              <SectionHeader
                icon={<Icon.Heart width={16} height={16} />}
                title="Pregnancy Tracking"
              />
              <div className="grid grid-cols-3 gap-4 mb-4">
                <StatBadge
                  label="New Records"
                  value={pregnancy.newRecords}
                  tone="info"
                />
                <StatBadge
                  label="Active Pregnancies"
                  value={pregnancy.activeTotal}
                  tone="primary"
                />
                {isMonthly ? (
                  <StatBadge
                    label="Deliveries"
                    value={pregnancy.deliveries || 0}
                    tone="warning"
                  />
                ) : (
                  <StatBadge
                    label="Upcoming EDDs (30d)"
                    value={pregnancy.upcomingEDDs?.length || 0}
                    tone="warning"
                  />
                )}
              </div>
              {pregnancy.activeTotal > 0 && (
                <div className="space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-ink-500 uppercase tracking-wider mb-2">By Trimester</p>
                    <div className="flex gap-3 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-50 text-sky-700 text-sm font-medium border border-sky-100">
                        1st Trimester: {pregnancy.byTrimester?.[1] || 0}
                      </span>
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 text-amber-700 text-sm font-medium border border-amber-100">
                        2nd Trimester: {pregnancy.byTrimester?.[2] || 0}
                      </span>
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-sm font-medium border border-emerald-100">
                        3rd Trimester: {pregnancy.byTrimester?.[3] || 0}
                      </span>
                    </div>
                  </div>
                  {Object.keys(pregnancy.byStatus || {}).length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-ink-500 uppercase tracking-wider mb-2">By Status</p>
                      <div className="flex gap-3 flex-wrap">
                        {Object.entries(pregnancy.byStatus).map(([status, count]) => (
                          <span
                            key={status}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-ink-50 text-ink-700 text-sm font-medium border border-ink-200 capitalize"
                          >
                            {status}: {count}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {pregnancy.upcomingEDDs && pregnancy.upcomingEDDs.length > 0 && (
                <>
                  <p className="text-xs font-semibold text-ink-500 uppercase tracking-wider mt-4 mb-2">Upcoming Expected Dates of Delivery</p>
                  <DataTable
                    headers={['Patient #', 'EDD', 'Weeks', 'Trimester']}
                    rows={pregnancy.upcomingEDDs.slice(0, 10).map((e) => [
                      e.patient_id,
                      formatDate(e.edd),
                      e.weeks ? `${e.weeks} wks` : '—',
                      e.trimester ? `T${e.trimester}` : '—'
                    ])}
                  />
                </>
              )}
              {pregnancy.activeTotal === 0 && (
                <p className="text-sm text-ink-600 italic">No active pregnancy records during this period.</p>
              )}
            </>
          )}

          {/* Admission and Discharge statistics */}
          {admissions && (
            <>
              <SectionHeader
                icon={<Icon.Clipboard width={16} height={16} />}
                title="Admission and Discharge"
              />
              <div className="grid grid-cols-4 gap-3 mb-2">
                <StatBadge label="Admissions" value={admissions.admissions} tone="primary" />
                <StatBadge label="Deliveries" value={admissions.deliveries} tone="warning" />
                <StatBadge label="Live births" value={admissions.liveBirths} tone="success" />
                <StatBadge label="Stillbirths" value={admissions.stillbirths} tone="danger" />
                <StatBadge label="Neonatal deaths" value={admissions.neonatalDeaths} tone="danger" />
                <StatBadge label="Discharges" value={admissions.discharges} tone="info" />
                <StatBadge label="Referrals" value={admissions.referrals} tone="danger" />
                <StatBadge label="Newborn screenings" value={admissions.newbornScreenings} tone="success" />
                <StatBadge
                  label="Average stay"
                  value={admissions.averageStayHours == null ? '—' : `${admissions.averageStayHours} h`}
                  tone="primary"
                />
              </div>
            </>
          )}

          {/* Item usage during stays */}
          {admissions && (admissions.topItems || []).length > 0 && (
            <>
              <SectionHeader
                icon={<Icon.Receipt width={16} height={16} />}
                title="Items Used During Stays"
              />
              <DataTable
                headers={['Item', 'Unit', 'Quantity used']}
                rows={admissions.topItems.map((it) => [it.label, it.unit || '—', it.quantity])}
              />
            </>
          )}

          {/* Consultations by day — the trend at a glance */}
          {dailySeries.length > 1 && (
            <>
              <SectionHeader icon={<Icon.Trending width={16} height={16} />} title="Consultations by Day" />
              <ChartCard title="Patient visits each day">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dailySeries} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#EDF2F7" vertical={false} />
                    <XAxis dataKey="date" tickFormatter={shortDay} tick={axisStyle} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                    <YAxis tick={axisStyle} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelFormatter={(d) => formatDate(d)}
                      formatter={(v) => [`${v} consultation${v === 1 ? '' : 's'}`, 'Visits']}
                    />
                    <Bar dataKey="count" name="Consultations" fill="#0C9DA4" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartCard>
            </>
          )}

          {/* Billing & PhilHealth snapshot — ties the clinical report to revenue */}
          {operations && (operations.transactions?.count > 0 || operations.claims) && (
            <>
              <SectionHeader icon={<Icon.Receipt width={16} height={16} />} title="Billing & PhilHealth Snapshot" />
              <div className="grid grid-cols-3 gap-3 mb-3">
                <StatBadge label="Transactions" value={operations.transactions?.count || 0} tone="primary" />
                <StatBadge label="Collected (OOP)" value={PESO(operations.transactions?.oopTotal)} tone="success" />
                <StatBadge label="PhilHealth receivable" value={PESO(operations.transactions?.philhealthTotal)} tone="warning" />
              </div>
              {Object.keys(operations.claims?.byStatus || {}).length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {Object.entries(operations.claims.byStatus).map(([status, v]) => (
                    <span
                      key={status}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-ink-50 text-ink-700 text-sm font-medium border border-ink-200"
                    >
                      <span className="w-2.5 h-2.5 rounded-sm" style={{ background: CLAIM_COLORS[status] || '#A0AEC0' }} />
                      {STATUS_LABEL[status] || status}: {v.count}
                    </span>
                  ))}
                </div>
              )}
            </>
          )}

          {/* Follow-up Alerts */}
          {followUpAlerts.length > 0 && (
            <>
              <SectionHeader
                icon={<Icon.Bell width={16} height={16} />}
                title="Follow-up Alerts"
              />
              <div className="bg-red-50 border border-red-100 rounded-lg p-4 space-y-2">
                {followUpAlerts.map((alert, i) => (
                  <div key={i} className="flex items-start gap-2 text-sm">
                    <span className="text-red-500 mt-0.5">•</span>
                    <span className="text-ink-700">
                      <strong>Patient #{alert.patient_id}:</strong> {alert.instruction}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}

        </div>

        {/* Footer */}
        <div className="px-8 py-4 bg-ink-50 border-t border-ink-100 text-center">
          <p className="text-xs text-ink-400">
            Generated by Jean Lying-in Maternity Clinic &middot; {new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
          </p>
          <p className="text-[11px] text-ink-300 mt-1">
            This report should be reviewed by a licensed healthcare professional.
          </p>
        </div>
      </div>
    </div>
  );
}

/* ── Dedicated operations report layouts ──────────────────────────────────── */

function rangeLabel(range) {
  return range ? `${formatDate(range.start)} – ${formatDate(range.end)}` : '—';
}

function ReportShell({ title, subtitle, children }) {
  return (
    <div className="bg-white rounded-xl border border-ink-200 overflow-hidden">
      <div className="bg-gradient-to-r from-primary-600 to-primary-700 text-white px-8 py-6">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-xl font-display font-bold">Jean Lying-in Maternity Clinic</h1>
            <p className="text-primary-100 text-sm mt-1">Tughan, Juban, Sorsogon</p>
          </div>
          <div className="text-right">
            <p className="text-xs text-primary-200 uppercase tracking-wider font-semibold">{title} Report</p>
            <p className="text-lg font-bold mt-1">{subtitle}</p>
          </div>
        </div>
      </div>
      <div className="px-8 py-6 space-y-5">{children}</div>
      <div className="px-8 py-4 bg-ink-50 border-t border-ink-100 text-center">
        <p className="text-xs text-ink-400">
          Generated by Jean Lying-in Maternity Clinic &middot; {new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
        </p>
        <p className="text-[11px] text-ink-300 mt-1">
          This report should be reviewed by a licensed healthcare professional.
        </p>
      </div>
    </div>
  );
}

function DownloadBar({ metrics, date, type }) {
  const handleDownloadImage = useCallback(() => {
    downloadReportImage(metrics, date, type).catch((err) => console.error('Image download failed:', err));
  }, [metrics, date, type]);
  const handleDownloadPDF = useCallback(() => {
    downloadReportPdf(metrics, date, type).catch((err) => console.error('PDF download failed:', err));
  }, [metrics, date, type]);
  return (
    <div className="flex items-center justify-end gap-2">
      <button
        onClick={handleDownloadImage}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white border border-ink-200 text-ink-700 text-sm font-medium hover:bg-ink-50 transition-colors"
      >
        <Icon.Download width={16} height={16} />
        Download Image
      </button>
      <button
        onClick={handleDownloadPDF}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition-colors"
      >
        <Icon.Report width={16} height={16} />
        Download PDF
      </button>
    </div>
  );
}

function PhilhealthReportDoc({ m, range }) {
  const t = m.totals || {};
  const statusEntries = Object.entries(m.byStatus || {}).filter(([, v]) => v.count > 0);
  const pieData = statusEntries.map(([status, v]) => ({
    name: STATUS_LABEL[status] || status, value: v.count, color: CLAIM_COLORS[status] || '#A0AEC0'
  }));
  const ag = m.aging || {};
  const agingTotal = (ag.under_30 || 0) + (ag.d30_44 || 0) + (ag.d45_59 || 0) + (ag.over_60 || 0);

  return (
    <div className="space-y-4">
      <DownloadBar metrics={{ philhealth: m, range }} date={range?.end} type="philhealth" />
      <ReportShell title="PhilHealth Billing" subtitle={rangeLabel(range)}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatBadge label="Claims on file" value={t.count || 0} tone="primary" />
          <StatBadge label="Package value" value={PESO(t.packageTotal)} tone="ink" />
          <StatBadge label="Amount received" value={PESO(t.receivedTotal)} tone="success" />
          <StatBadge label="Outstanding" value={PESO(t.outstanding)} tone="warning" />
        </div>

        {pieData.length > 0 && (
          <ChartCard title="Claims by status">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={2} strokeWidth={0}>
                  {pieData.map((d) => <Cell key={d.name} fill={d.color} />)}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => [`${v} claim${v === 1 ? '' : 's'}`, n]} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>
        )}

        {statusEntries.length > 0 && (
          <DataTable
            headers={['Status', 'Claims', 'Package value', 'Received']}
            rows={statusEntries.map(([status, v]) => [
              STATUS_LABEL[status] || status, v.count, PESO(v.packageTotal), PESO(v.receivedTotal)
            ])}
          />
        )}

        {agingTotal > 0 && (
          <div className={`rounded-lg border p-4 ${ag.over_60 > 0 || ag.d45_59 > 0 ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50'}`}>
            <p className="text-sm font-semibold text-ink-800 mb-1">Filing-clock risk</p>
            <p className="text-sm text-ink-700">
              Unsubmitted, submitted or returned claims by days since discharge:{' '}
              <strong>under 30d: {ag.under_30 || 0}</strong> · <strong>30–44d: {ag.d30_44 || 0}</strong> ·{' '}
              <strong>45–59d: {ag.d45_59 || 0}</strong> · <strong className="text-red-600">60d+: {ag.over_60 || 0}</strong>
            </p>
            <p className="text-xs text-ink-500 mt-1">PhilHealth claims must be filed within 60 days of discharge — prioritize the oldest rows.</p>
          </div>
        )}

        {(m.byType || []).length > 0 && (
          <>
            <p className="text-xs font-semibold text-ink-500 uppercase tracking-wider">By claim type</p>
            <DataTable
              headers={['Type', 'Claims', 'Package value']}
              rows={m.byType.map((x) => [x.type.replace(/_/g, ' '), x.count, PESO(x.amount)])}
            />
          </>
        )}

        {(m.claims || []).length > 0 && (
          <>
            <p className="text-xs font-semibold text-ink-500 uppercase tracking-wider">
              Claims in period{m.claims.length > 25 ? ` (first 25 of ${m.claims.length})` : ''}
            </p>
            <div className="rounded-lg border border-ink-200 overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-ink-50 text-ink-600">
                    {['Patient', 'Status', 'Package', 'Received', 'Days'].map((h) => (
                      <th key={h} className="text-left px-4 py-2.5 font-semibold text-xs uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {m.claims.slice(0, 25).map((c) => (
                    <tr key={c.id} className="bg-white">
                      <td className="px-4 py-2.5 text-ink-700">{c.name}</td>
                      <td className="px-4 py-2.5 text-ink-700 capitalize">{(STATUS_LABEL[c.status] || c.status).toLowerCase()}</td>
                      <td className="px-4 py-2.5 text-ink-700 text-right">{PESO(c.packageAmount)}</td>
                      <td className="px-4 py-2.5 text-ink-700 text-right">{c.amountReceived ? PESO(c.amountReceived) : '—'}</td>
                      <td className="px-4 py-2.5 text-ink-700 text-center">{c.daysSinceDischarge}d</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </ReportShell>
    </div>
  );
}

function ItemsReportDoc({ m, range }) {
  const t = m.totals || {};
  const cats = (m.byCategory || []).filter((c) => c.amount > 0 || c.qty > 0).slice(0, 10);
  const chartData = cats.map((c) => ({
    name: c.category.length > 14 ? `${c.category.slice(0, 13)}…` : c.category,
    amount: c.amount,
    qty: c.qty,
    full: c.category
  }));

  return (
    <div className="space-y-4">
      <DownloadBar metrics={{ itemsReport: m, range }} date={range?.end} type="items" />
      <ReportShell title="Items & Supplies Usage" subtitle={rangeLabel(range)}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatBadge label="Distinct items" value={t.distinctItems || 0} tone="primary" />
          <StatBadge label="Stays using items" value={t.stays || 0} tone="success" />
          <StatBadge label="Total quantity" value={Number(t.totalQuantity || 0).toLocaleString('en-PH')} tone="warning" />
          <StatBadge label="Billable value" value={PESO(t.totalAmount)} tone="ink" />
        </div>

        {chartData.length > 0 && (
          <ChartCard title="Billable value by category">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDF2F7" horizontal={false} />
                <XAxis type="number" tick={axisStyle} tickLine={false} axisLine={false} tickFormatter={(v) => `₱${v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v}`} />
                <YAxis type="category" dataKey="name" width={110} tick={axisStyle} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(v, n, p) => [PESO(v), p.payload.full]}
                />
                <Bar dataKey="amount" name="Billable value" fill="#0C9DA4" radius={[0, 4, 4, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        )}

        {(m.rows || []).length > 0 && (
          <>
            <p className="text-xs font-semibold text-ink-500 uppercase tracking-wider">
              Item detail{m.rows.length > 30 ? ` (top 30 of ${m.rows.length})` : ''}
            </p>
            <div className="rounded-lg border border-ink-200 overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-ink-50 text-ink-600">
                    {['Item', 'Unit', 'Qty', 'Amount', 'Stays'].map((h) => (
                      <th key={h} className="text-left px-4 py-2.5 font-semibold text-xs uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {m.rows.slice(0, 30).map((r, i) => (
                    <tr key={i} className="bg-white">
                      <td className="px-4 py-2.5 text-ink-700">{r.label}</td>
                      <td className="px-4 py-2.5 text-ink-500">{r.unit}</td>
                      <td className="px-4 py-2.5 text-ink-700 text-right">{Number(r.quantity).toLocaleString('en-PH')}</td>
                      <td className="px-4 py-2.5 text-ink-700 text-right">{PESO(r.amount)}</td>
                      <td className="px-4 py-2.5 text-ink-700 text-center">{r.stays}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </ReportShell>
    </div>
  );
}

function RevenueReportDoc({ m, daily, range }) {
  const chartData = (daily || []).map((d) => ({ ...d, day: shortDay(d.date) }));

  return (
    <div className="space-y-4">
      <DownloadBar metrics={{ revenue: m, dailySeries: daily, range }} date={range?.end} type="revenue" />
      <ReportShell title="Revenue & Collections" subtitle={rangeLabel(range)}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatBadge label="Transactions" value={m.txCount || 0} tone="primary" />
          <StatBadge label="Patients billed" value={m.patients || 0} tone="success" />
          <StatBadge label="Out-of-pocket" value={PESO(m.oopTotal)} tone="emerald" />
          <StatBadge label="PhilHealth receivable" value={PESO(m.philhealthTotal)} tone="warning" />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <StatBadge label="Total billings" value={PESO(m.total)} tone="primary" />
          <StatBadge label="Ward stay txns" value={m.admissionTxs || 0} tone="ink" />
          <StatBadge label="Consultation txns" value={m.consultTxs || 0} tone="ink" />
        </div>

        {chartData.length > 1 && (
          <ChartCard title="Collections by day — out-of-pocket vs PhilHealth">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDF2F7" vertical={false} />
                <XAxis dataKey="day" tick={axisStyle} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                <YAxis tick={axisStyle} tickLine={false} axisLine={false} tickFormatter={(v) => `₱${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(v, n) => [PESO(v), n]}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="oop" name="Out-of-pocket" fill="#0C9DA4" radius={[4, 4, 0, 0]} maxBarSize={22} />
                <Bar dataKey="philhealth" name="PhilHealth" fill="#BCEAED" radius={[4, 4, 0, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        )}
      </ReportShell>
    </div>
  );
}
