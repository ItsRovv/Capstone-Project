import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from './Icon';
import api from '../services/api';
import { useToast } from './UI/Toast';
import { useAuth } from '../contexts/AuthContext';
import { canViewModule } from '../lib/modules';
import { timeAgo } from '../lib/admission';

const REFRESH_MS = 5 * 60 * 1000; // re-check every 5 minutes while the app is open
const ACTIVITY_SHOWN = 8;
// Activity toasts only matter for a short window — older entries drop out of
// the panel instead of piling up as permanent history.
const ACTIVITY_WINDOW_MS = 15 * 60 * 1000;
// Visits due within this many days show up in the bell (plus anything overdue).
const DUE_AHEAD_DAYS = 5;
const VISITS_SHOWN = 8;
const CLAIMS_SHOWN = 5;

const ACTIVITY_DOT = {
  success: 'bg-emerald-500',
  error: 'bg-red-500',
  info: 'bg-sky-500',
  warning: 'bg-amber-500'
};

// Worst-first: the badge takes the most urgent tone among unread items.
const TONE_SEVERITY = ['error', 'warning', 'info', 'success'];
const UNREAD_BADGE = {
  success: 'bg-emerald-500',
  error: 'bg-red-500',
  info: 'bg-sky-500',
  warning: 'bg-amber-500'
};

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function visitTypeLabel(row) {
  if (row.due_kind === 'postnatal' || row.latest_type === 'postnatal') return 'Postnatal';
  if (row.due_kind === 'prenatal' || row.latest_type === 'prenatal') return 'Prenatal';
  return 'Normal';
}

// Same traffic-light rules as the dashboard's Upcoming visits card.
function dueText(row) {
  if (row.returned_today) return { cls: 'text-emerald-600 font-semibold', text: 'Returned today' };
  if (!row.due_date) return { cls: 'text-ink-500', text: `Last visit ${formatDate(row.last_visit)}` };
  if (row.days_until < 0) return { cls: 'text-red-600 font-semibold', text: `${-row.days_until}d overdue · was due ${formatDate(row.due_date)}` };
  if (row.days_until === 0) return { cls: 'text-red-600 font-semibold', text: `Due today · ${formatDate(row.due_date)}` };
  if (row.days_until <= 7) return { cls: 'text-amber-600 font-semibold', text: `Due ${formatDate(row.due_date)} · in ${row.days_until}d` };
  return { cls: 'text-emerald-600 font-semibold', text: `Due ${formatDate(row.due_date)} · in ${row.days_until}d` };
}

/**
 * Bell icon in the header. Two feeds live here:
 *  - "Recent activity": every toast (saves, errors, info) recorded by the
 *    ToastProvider — the bell rings and shows an unread dot when new ones land.
 *  - "Visits due": returning patients whose next scheduled visit is today,
 *    overdue, or coming up within the next few days.
 */
function claimText(c) {
  if (c.status === 'returned') {
    return { cls: 'text-amber-600 font-semibold', text: 'Returned — fix and refile within 60 days of their notice' };
  }
  if (c.deadline_days_left === null || c.deadline_days_left === undefined) {
    return { cls: 'text-ink-500', text: 'Waiting for discharge to start the 60-day clock' };
  }
  if (c.deadline_days_left <= 0) return { cls: 'text-red-600 font-semibold', text: 'Filing deadline passed' };
  if (c.deadline_days_left <= 7) return { cls: 'text-red-600 font-semibold', text: `${c.deadline_days_left}d left to file` };
  if (c.deadline_days_left <= 14) return { cls: 'text-amber-600 font-semibold', text: `${c.deadline_days_left}d left to file` };
  return { cls: 'text-emerald-600 font-semibold', text: `${c.deadline_days_left}d left to file` };
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState([]);
  const [claims, setClaims] = useState([]);
  const [readAt, setReadAt] = useState(() => Date.now());
  const [ringNonce, setRingNonce] = useState(0);
  const ref = useRef(null);
  const lastActivityId = useRef(null);
  const navigate = useNavigate();
  const { activity } = useToast();
  const { user } = useAuth();
  const canSeeClaims = canViewModule(user, 'philhealth-claims');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { data } = await api.get('/monitoring/return-visits', {
          params: { days: DUE_AHEAD_DAYS, pastDays: 365 }
        });
        // Only scheduled visits belong in the reminder feed — rows without a
        // due date are just "last visit" info, not something to act on.
        const visits = (data.rows || []).filter((r) => r.due_date);
        if (!cancelled) setRows(visits);
      } catch {
        if (!cancelled) setRows([]);
      }
    }
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; clearInterval(t); };
  }, []);

  // PhilHealth claims still needing action — new claims to file, returned ones
  // to fix. Claims live under Transactions → PhilHealth Claims.
  useEffect(() => {
    if (!canSeeClaims) { setClaims([]); return undefined; }
    let cancelled = false;
    async function loadClaims() {
      try {
        const { data } = await api.get('/philhealth-claims');
        const actionable = (Array.isArray(data) ? data : [])
          .filter((c) => ['not_submitted', 'returned'].includes(c.status))
          .sort((a, b) => (a.deadline_days_left ?? 9999) - (b.deadline_days_left ?? 9999))
          .slice(0, CLAIMS_SHOWN);
        if (!cancelled) setClaims(actionable);
      } catch {
        if (!cancelled) setClaims([]);
      }
    }
    loadClaims();
    const t = setInterval(loadClaims, REFRESH_MS);
    return () => { cancelled = true; clearInterval(t); };
  }, [canSeeClaims]);

  // Ring the bell once per new activity notification (skips pre-existing
  // history on first mount).
  useEffect(() => {
    const top = activity[0];
    if (!top) return;
    if (lastActivityId.current === null) {
      lastActivityId.current = top.id;
      return;
    }
    if (top.id === lastActivityId.current) return;
    lastActivityId.current = top.id;
    setRingNonce((n) => n + 1);
  }, [activity]);

  useEffect(() => {
    function onClickOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  // Activity older than the window is treated as read — the feed is a "just
  // happened" log, not a permanent history.
  const activityCutoff = Date.now() - ACTIVITY_WINDOW_MS;
  const freshActivity = activity.filter((a) => a.at > activityCutoff);
  const unreadItems = freshActivity.filter((a) => a.at > readAt);
  const unread = unreadItems.length;
  const unreadTone = TONE_SEVERITY.find((t) => unreadItems.some((a) => a.tone === t)) || 'success';
  // Badge counts visits that still need attention — returned patients are done.
  const pendingVisits = rows.filter((r) => !r.returned_today).length;
  // One badge for everything: worst tone wins (red errors/overdue beats amber
  // warnings beats blue info beats green success).
  const visitTone = rows.some((r) => !r.returned_today && r.due_date && r.days_until <= 0) ? 'error'
    : pendingVisits > 0 ? 'warning' : null;
  // Claims needing filing/fixing — red near the deadline, amber otherwise.
  const claimsTone = claims.length === 0 ? null
    : claims.some((c) => c.status === 'returned' || (c.deadline_days_left != null && c.deadline_days_left <= 7)) ? 'error'
    : 'warning';
  const badgeTotal = unread + pendingVisits + claims.length;
  const badgeTone = TONE_SEVERITY.find((t) =>
    (visitTone === t) || (claimsTone === t) || (unreadTone === t && unread > 0)
  ) || 'success';

  function toggle() {
    setOpen((v) => {
      if (!v) setReadAt(Date.now());
      return !v;
    });
  }

  function openPatient(row) {
    setOpen(false);
    navigate(`/patients/${row.patient_id}`);
  }

  function openClaim(c) {
    setOpen(false);
    navigate(`/transactions?tab=claims&claim=${c.id}`);
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={toggle}
        className="relative inline-flex items-center justify-center text-white/90 hover:bg-white/10 p-2 rounded-md"
        aria-label="Notifications"
      >
        <span
          key={ringNonce}
          className={`inline-block origin-top ${ringNonce > 0 ? 'animate-bell-ring' : ''}`}
        >
          <Icon.Bell width={22} height={22} />
        </span>
        {badgeTotal > 0 && (
          <span className={`absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full ${UNREAD_BADGE[badgeTone]} text-white text-[10px] font-bold inline-flex items-center justify-center`}>
            {badgeTotal > 99 ? '99+' : badgeTotal}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-1 w-80 max-w-[calc(100vw-2rem)] bg-white rounded-lg border border-ink-100 shadow-card py-1 animate-fade-in z-50">
          <div className="max-h-96 overflow-y-auto">
            {freshActivity.length > 0 && (
              <>
                <p className="px-3 pt-2 pb-1 text-[10px] font-bold text-ink-400 uppercase tracking-wider">
                  Recent activity
                </p>
                {freshActivity.slice(0, ACTIVITY_SHOWN).map((a) => (
                  <div key={a.id} className="flex items-start gap-2.5 px-3 py-1.5 border-b border-ink-50 last:border-0">
                    <span className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${ACTIVITY_DOT[a.tone] || 'bg-sky-500'}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-ink-800 leading-snug">{a.message}</p>
                      <p className="text-[10px] text-ink-400 mt-0.5">{timeAgo(a.at)}</p>
                    </div>
                  </div>
                ))}
              </>
            )}
            <p className="px-3 pt-2 pb-1 border-t border-ink-100 mt-1 text-[10px] font-bold text-ink-400 uppercase tracking-wider">
              Visits due (next {DUE_AHEAD_DAYS} days + overdue)
            </p>
            {rows.length === 0 && (
              <p className="px-3 py-4 text-sm text-ink-500 text-center">No visits due right now</p>
            )}
            {rows.slice(0, VISITS_SHOWN).map((r) => {
              const d = dueText(r);
              return (
                <button
                  key={r.patient_id}
                  type="button"
                  onClick={() => openPatient(r)}
                  className="w-full text-left px-3 py-2 hover:bg-ink-50 border-b border-ink-50 last:border-0"
                >
                  <p className="text-sm font-medium text-ink-900">
                    {r.first_name} {r.last_name}
                  </p>
                  <p className="text-xs text-ink-600">
                    {visitTypeLabel(r)}
                    {r.trimester ? ` · ${r.trimester}` : ''}
                  </p>
                  <p className={`text-xs mt-0.5 ${d.cls}`}>{d.text}</p>
                </button>
              );
            })}
            {canSeeClaims && (
              <>
                <p className="px-3 pt-2 pb-1 border-t border-ink-100 mt-1 text-[10px] font-bold text-ink-400 uppercase tracking-wider">
                  PhilHealth claims to file
                </p>
                {claims.length === 0 && (
                  <p className="px-3 py-4 text-sm text-ink-500 text-center">No claims waiting</p>
                )}
                {claims.map((c) => {
                  const d = claimText(c);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => openClaim(c)}
                      className="w-full text-left px-3 py-2 hover:bg-ink-50 border-b border-ink-50 last:border-0"
                    >
                      <p className="text-sm font-medium text-ink-900 truncate">
                        {c.patient_name || `Admission #${c.admission_id}`}
                      </p>
                      <p className={`text-xs mt-0.5 ${d.cls}`}>{d.text}</p>
                    </button>
                  );
                })}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
