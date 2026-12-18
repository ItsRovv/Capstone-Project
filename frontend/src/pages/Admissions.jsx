import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { Topbar } from '../components/Topbar';
import { Card } from '../components/UI/Card';
import { Button } from '../components/UI/Button';
import { Select } from '../components/UI/Input';
import { EmptyState } from '../components/UI/EmptyState';
import { Icon } from '../components/Icon';
import { useToast } from '../components/UI/Toast';
import { useAuth } from '../contexts/AuthContext';
import { StatusChip } from '../components/admission/StatusChip';
import { Tabs } from '../components/UI/Tabs';
import { CardGridSkeleton, Skeleton, TableSkeleton, Swap } from '../components/UI/Skeleton';
import { Magnetic } from '../components/UI/Magnetic';
import { AdmitModal } from '../components/admission/AdmitModal';
import { admissionService } from '../services/admissionService';
import { apiError } from '../services/api';
import { canManageAdmission, formatDateTime, formatDay, monthKey, timeAgo, useClinicOptions, useWard } from '../lib/admission';

const timeOf = (d) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { useDraftState } from '../hooks/useFormDraft';

const TABS = [
  { key: 'now', label: 'Ward' },
  { key: 'logbook', label: 'Logbook' }
];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function lastMonths(count = 12) {
  const now = new Date();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return { value: monthKey(d), label: `${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}` };
  });
}

// Same tile design as an occupied bed card — used for baby-bed stays and
// mothers still missing a bed so the whole ward reads as one board.
function StayTile({ admission: a, label, labelCls, hint }) {
  return (
    <Link to={`/admissions/${a.id}`} className="block">
      <Card hover padding="p-4" className="h-full">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className={`text-xs font-bold uppercase tracking-wider ${labelCls}`}>{label}</p>
          <StatusChip status={a.status} />
        </div>
        <p className="font-semibold text-ink-900 mt-1 break-words">{a.first_name} {a.last_name}</p>
        <p className="text-xs text-ink-500 mt-0.5">{hint || `admitted ${timeAgo(a.admitted_at)}`}</p>
        {a.chief_complaint && <p className="text-sm text-ink-600 mt-2 line-clamp-2">{a.chief_complaint}</p>}
      </Card>
    </Link>
  );
}

function WardTab({ ward, loading, onAdmit, canRecord }) {
  const { user } = useAuth();
  if (!loading && !ward) return <Card><EmptyState icon={<Icon.Users width={40} height={40} />} title="Could not load the ward" description="Please refresh the page." /></Card>;
  const used = ward ? ward.totalBeds - ward.freeBeds.length : 0;
  const wardName = (ward?.name || 'ward').toLowerCase();
  const admittedNow = ward ? [...ward.beds.map((b) => b.admission).filter(Boolean), ...ward.unassigned] : [];
  const inLabor = admittedNow.filter((a) => a.status === 'in_labor').length;
  return (
    <Swap loading={loading} skeleton={<CardGridSkeleton count={6} />}>
    {ward && (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4">
        <Stat label="Patients admitted now" value={admittedNow.length} />
        <Stat label="In labor" value={inLabor} />
        <Stat label="Beds free" value={`${ward.freeBeds.length} of ${ward.totalBeds}`} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-700">
          <span className="font-semibold text-ink-900">{used} of {ward.totalBeds}</span> beds in use in the {wardName}
        </p>
        {ward.bedPrice === null && user?.role === 'it_staff' && (
          <Link to="/admin/settings?tab=rules" className="text-xs font-medium text-amber-700 hover:underline">Bed price per night is not set</Link>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {ward.beds.map((b) => {
          const a = b.admission;
          if (!a) {
            return (
              <div key={b.number} className="rounded-lg border-2 border-dashed border-ink-200 bg-white/60 p-4 flex flex-col">
                <p className="text-xs font-bold uppercase tracking-wider text-ink-400">Bed {b.number}</p>
                <p className="text-lg font-semibold text-emerald-700 mt-1">Free</p>
                {canRecord && (
                  <Button size="sm" variant="secondary" className="mt-3 w-full" onClick={() => onAdmit(b.number)}>Admit here</Button>
                )}
              </div>
            );
          }
          return (
            <Link key={b.number} to={`/admissions/${a.id}`} className="block">
              <Card hover padding="p-4" className="h-full">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-ink-400">Bed {b.number}</p>
                  <StatusChip status={a.status} />
                </div>
                <p className="font-semibold text-ink-900 mt-1 break-words">{a.first_name} {a.last_name}</p>
                <p className="text-xs text-ink-500 mt-0.5">{a.age ? `${a.age} y/o · ` : ''}admitted {timeAgo(a.admitted_at)}</p>
                {a.chief_complaint && <p className="text-sm text-ink-600 mt-2 line-clamp-2">{a.chief_complaint}</p>}
              </Card>
            </Link>
          );
        })}
      </div>
      {(ward.newborns || []).length > 0 && (
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-violet-500 mb-2">
            Baby bed — newborn stays room in with their mothers, no ward bed needed
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {ward.newborns.map((a) => (
              <StayTile key={a.id} admission={a} label="Baby bed" labelCls="text-violet-500" hint={`rooming in · admitted ${timeAgo(a.admitted_at)}`} />
            ))}
          </div>
        </div>
      )}
      {ward.unassigned.length > 0 && (
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-amber-600 mb-2">
            Admitted without a bed — open the stay and pick one in the Admit step
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {ward.unassigned.map((a) => (
              <StayTile key={a.id} admission={a} label="No bed" labelCls="text-amber-600" />
            ))}
          </div>
        </div>
      )}
    </div>
    )}
    </Swap>
  );
}

function Stat({ label, value }) {
  return (
    <Card padding="p-3 sm:p-4">
      <p className="text-[11px] sm:text-xs font-bold text-ink-400 uppercase tracking-wider leading-tight">{label}</p>
      <p className="text-xl sm:text-2xl font-bold text-ink-900 mt-1 tabular-nums">{value}</p>
    </Card>
  );
}

function LogbookTab({ labelFor }) {
  const toast = useToast();
  const months = useMemo(() => lastMonths(), []);
  const [month, setMonth] = useDraftState('admissions:logbook-month', months[0].value);
  const [rows, setRows] = useState(null);
  const load = useCallback(async (silent = false) => {
    try {
      setRows(await admissionService.logbook(month));
    } catch (err) {
      if (!silent) { toast.error(apiError(err, 'Could not load the logbook')); setRows([]); }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);
  useEffect(() => { setRows(null); load(); }, [load]);
  useAutoRefresh(() => load(true), 3000);

  const stats = rows ? [
    { label: 'Admitted', value: rows.filter((r) => r.in_admitted).length },
    { label: 'Deliveries', value: rows.filter((r) => r.in_delivered).length },
    { label: 'Babies born', value: rows.filter((r) => r.in_delivered).reduce((s, r) => s + Number(r.babies || 0), 0) },
    { label: 'Discharged', value: rows.filter((r) => r.in_discharged).length },
    { label: 'Referred', value: rows.filter((r) => r.in_referred).length }
  ] : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-ink-500">Every stay that touched this month — admissions, deliveries, discharges and referrals.</p>
        <div className="w-full sm:w-48">
          <Select label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </Select>
        </div>
      </div>
      <Swap loading={!rows} skeleton={
        <div className="space-y-4">
          <Skeleton className="h-16 rounded-xl" />
          <TableSkeleton rows={7} cols={6} />
        </div>
      }>
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px overflow-hidden rounded-xl border border-ink-200 bg-ink-200 shadow-sm">
            {stats.map((s) => (
              <div key={s.label} className="bg-white px-4 py-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-ink-400 leading-tight">{s.label}</p>
                <p className="text-xl sm:text-2xl font-bold text-ink-900 mt-0.5 tabular-nums">{s.value}</p>
              </div>
            ))}
          </div>
          {rows && rows.length === 0 ? (
            <Card><EmptyState icon={<Icon.FileText width={40} height={40} />} title="Nothing recorded this month" /></Card>
          ) : rows ? (
            <Card padding="p-0" className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-ink-50 text-ink-600 text-xs uppercase tracking-wider">
                    <tr>
                      <th className="text-left px-3 sm:px-5 py-3 font-semibold w-10">#</th>
                      <th className="text-left px-3 sm:px-5 py-3 font-semibold">Patient</th>
                      <th className="text-left px-3 sm:px-5 py-3 font-semibold hidden md:table-cell">Admitted</th>
                      <th className="text-left px-3 sm:px-5 py-3 font-semibold hidden lg:table-cell">Delivery</th>
                      <th className="text-left px-3 sm:px-5 py-3 font-semibold hidden lg:table-cell">Babies</th>
                      <th className="text-left px-3 sm:px-5 py-3 font-semibold">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100">
                    {rows.map((r, i) => (
                      <tr key={r.id} className="hover:bg-ink-50/60">
                        <td className="px-3 sm:px-5 py-3 text-ink-400 tabular-nums align-top">{i + 1}</td>
                        <td className="px-3 sm:px-5 py-3">
                          <Link to={`/admissions/${r.id}`} className="font-medium text-ink-900 hover:text-primary-700 break-words">{r.first_name} {r.last_name}</Link>
                          {r.stay_kind === 'newborn' && (
                            <span className="ml-2 inline-flex items-center rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-violet-700 align-middle">Newborn</span>
                          )}
                          <p className="text-xs text-ink-500 mt-0.5">
                            {r.bed_number ? `Bed ${r.bed_number}` : r.stay_kind === 'newborn' ? 'Baby bed' : 'No bed'}
                            <span className="md:hidden"> · {formatDay(r.admitted_at)}</span>
                          </p>
                        </td>
                        <td className="px-3 sm:px-5 py-3 text-ink-600 hidden md:table-cell whitespace-nowrap">
                          <span className="block">{formatDay(r.admitted_at)}</span>
                          <span className="block text-xs text-ink-400">{timeOf(r.admitted_at)}</span>
                        </td>
                        <td className="px-3 sm:px-5 py-3 text-ink-600 hidden lg:table-cell whitespace-nowrap">
                          {r.delivered_at ? (
                            <>
                              <span className="block">{formatDay(r.delivered_at)}</span>
                              <span className="block text-xs text-ink-400">{labelFor('delivery_type', r.delivery_type)}</span>
                            </>
                          ) : '—'}
                        </td>
                        <td className="px-3 sm:px-5 py-3 text-ink-600 hidden lg:table-cell tabular-nums">{Number(r.babies) || '—'}</td>
                        <td className="px-3 sm:px-5 py-3">
                          <StatusChip status={r.status} />
                          {r.status === 'discharged' && r.discharged_at && (
                            <p className="text-xs text-ink-500 mt-1 whitespace-nowrap">{formatDay(r.discharged_at)} · {timeOf(r.discharged_at)}</p>
                          )}
                          {r.status === 'referred' && r.referred_at && (
                            <p className="text-xs text-ink-500 mt-1 whitespace-nowrap">{formatDay(r.referred_at)} · {timeOf(r.referred_at)}</p>
                          )}
                          {r.disposition && <p className="text-xs text-ink-500 mt-0.5">{labelFor('discharge_reason', r.disposition)}</p>}
                          {r.referred_to && <p className="text-xs text-ink-500 mt-0.5">To {r.referred_to}</p>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}
        </>
      </Swap>
    </div>
  );
}

export function Admissions() {
  const { onOpenMenu } = useOutletContext();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'now';
  const [admitOpen, setAdmitOpen] = useState(false);
  const [admitBed, setAdmitBed] = useState(null);
  const { byGroup, labelFor } = useClinicOptions();
  const { ward, loading: wardLoading, reload: reloadWard } = useWard();
  const canRecord = canManageAdmission(user?.role);

  return (
    <div className="h-full flex flex-col">
      <Topbar
        title="Admission and Discharge"
       
        onMenuClick={onOpenMenu}
        right={
          canRecord ? (
            <Magnetic>
              <Button onClick={() => { setAdmitBed(null); setAdmitOpen(true); }}>
                <Icon.Plus width={16} height={16} /> <span className="sm:hidden">Admit</span><span className="hidden sm:inline">Admit patient</span>
              </Button>
            </Magnetic>
          ) : undefined
        }
      />
      <div className="flex-1 overflow-y-auto pt-3 md:pt-6 pb-4 md:pb-8">
        <div className="w-full px-4 md:px-8 space-y-4">
          <Tabs
            tabs={TABS.map((t) => ({ key: t.key, label: t.key === 'now' ? ward?.name || t.label : t.label }))}
            active={tab}
            onChange={(key) => setParams(key === 'now' ? {} : { tab: key }, { replace: true })}
          />
          {tab === 'now' && <WardTab ward={ward} loading={wardLoading} canRecord={canRecord} onAdmit={(bed) => { setAdmitBed(bed); setAdmitOpen(true); }} />}
          {tab === 'logbook' && <LogbookTab labelFor={labelFor} />}
        </div>
      </div>
      <AdmitModal open={admitOpen} onClose={() => { setAdmitOpen(false); reloadWard(); }} byGroup={byGroup} initialBed={admitBed} />
    </div>
  );
}
