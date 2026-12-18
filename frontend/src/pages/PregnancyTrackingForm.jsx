import { useCallback, useEffect, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { Topbar } from '../components/Topbar';
import { Card } from '../components/UI/Card';
import { Badge } from '../components/UI/Badge';
import { TableSkeleton } from '../components/UI/Skeleton';
import { useToast } from '../components/UI/Toast';
import { monitoringService } from '../services/monitoringService';
import { apiError } from '../services/api';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { useDraftState } from '../hooks/useFormDraft';

// How far ahead the roster looks and how far back overdue visits stay listed.
const AHEAD_DAYS = 30;
const PAST_DAYS = 365;

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function visitTypeLabel(row) {
  if (row.due_kind === 'postnatal' || row.latest_type === 'postnatal') return 'Postnatal';
  if (row.due_kind === 'prenatal' || row.latest_type === 'prenatal') return 'Prenatal';
  return 'Normal';
}

// Same traffic-light rules as the dashboard's Upcoming visits card:
// returned = green, overdue/today = red, within a week = amber, later = green.
function statusOf(row) {
  if (row.returned_today) return { tone: 'success', label: 'Returned today' };
  if (!row.due_date) return { tone: 'default', label: 'No visit scheduled' };
  if (row.days_until < 0) return { tone: 'danger', label: `${-row.days_until}d overdue` };
  if (row.days_until === 0) return { tone: 'danger', label: 'Due today' };
  if (row.days_until <= 7) return { tone: 'warning', label: `Due in ${row.days_until}d` };
  return { tone: 'success', label: `Due in ${row.days_until}d` };
}

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'attention', label: 'Needs attention' },
  { key: 'week', label: 'Due this week' },
  { key: 'later', label: 'Later' }
];

function matchesFilter(row, key) {
  const s = statusOf(row);
  if (key === 'all') return true;
  if (key === 'attention') return s.tone === 'danger';
  if (key === 'week') return row.due_date && !row.returned_today && row.days_until > 0 && row.days_until <= 7;
  return row.due_date && row.days_until > 7;
}

export function PregnancyTrackingForm() {
  const { onOpenMenu } = useOutletContext();
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useDraftState('tracking:visit-filter', 'all');
  const [searchParams] = useSearchParams();
  // Plain state — the visit search starts fresh on every visit, unless the
  // notification bell deep-links here with a patient name to find.
  const [search, setSearch] = useState(() => searchParams.get('q') || '');
  const qParam = searchParams.get('q');
  useEffect(() => { if (qParam) setSearch(qParam); }, [qParam]);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const r = await monitoringService.returnVisits({ days: AHEAD_DAYS, pastDays: PAST_DAYS });
      setRows(r.rows || []);
    } catch (err) {
      if (!silent) toast.error(apiError(err, 'Could not load the visit schedule'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);
  useAutoRefresh(() => load(true), 30000);

  const counts = FILTERS.reduce((acc, f) => {
    acc[f.key] = rows.filter((r) => matchesFilter(r, f.key)).length;
    return acc;
  }, {});
  const query = search.trim().toLowerCase().replace(/\s+/g, ' ');
  const visible = rows
    .filter((r) => matchesFilter(r, filter))
    .filter((r) => !query || `${r.first_name || ''} ${r.last_name || ''}`.toLowerCase().replace(/\s+/g, ' ').includes(query));

  return (
    <div className="h-full flex flex-col">
      <Topbar title="Pregnancy Tracking" onMenuClick={onOpenMenu} search={search} onSearchChange={setSearch} />

      <div className="flex-1 overflow-y-auto">
        <div className="w-full px-4 md:px-8 py-4 md:py-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-ink-900">Visit schedule</h2>
            </div>
            <div className="flex items-center gap-2">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
                    filter === f.key
                      ? 'bg-primary-600 text-white border-primary-600'
                      : 'bg-white text-ink-700 border-ink-200 hover:bg-ink-50'
                  }`}
                >
                  {f.label}
                  <span className={`ml-1.5 text-xs ${filter === f.key ? 'text-primary-100' : 'text-ink-400'}`}>{counts[f.key]}</span>
                </button>
              ))}
            </div>
          </div>

          <Card padding="p-0" className="overflow-hidden">
            {loading ? (
              <TableSkeleton rows={6} cols={6} bare />
            ) : visible.length === 0 ? (
              <div className="p-10 text-center text-ink-500">
                <p>{query ? 'No patients match this search.' : 'No visits in this view.'}</p>
                {!query && <p className="text-sm mt-1">Patients appear here once a consultation records a next visit date.</p>}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-ink-50/60 text-left text-xs font-semibold text-ink-500 uppercase tracking-wider">
                      <th className="px-4 py-3">Patient</th>
                      <th className="px-4 py-3">Visit</th>
                      <th className="px-4 py-3">Pregnancy</th>
                      <th className="px-4 py-3">Last visit</th>
                      <th className="px-4 py-3">Next visit due</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100">
                    {visible.map((r) => {
                      const s = statusOf(r);
                      return (
                        <tr key={r.patient_id} className="hover:bg-ink-50/40 transition-colors">
                          <td className="px-4 py-3">
                            <Link to={`/patients/${r.patient_id}`} className="font-medium text-ink-900 hover:text-primary-700">
                              {r.first_name} {r.last_name}
                            </Link>
                          </td>
                          <td className="px-4 py-3 text-ink-700">{visitTypeLabel(r)}</td>
                          <td className="px-4 py-3 text-ink-600">
                            {r.trimester ? `${r.trimester}${r.weeks != null && r.weeks !== '' ? ` · ${r.weeks}wks` : ''}` : '—'}
                          </td>
                          <td className="px-4 py-3 text-ink-600 whitespace-nowrap">{formatDate(r.last_visit)}</td>
                          <td className="px-4 py-3 text-ink-600 whitespace-nowrap">
                            {r.due_date ? formatDate(r.due_date) : '—'}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={s.tone}>{s.label}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
