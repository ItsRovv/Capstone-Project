import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from './Icon';
import api from '../services/api';
import { useToast } from './UI/Toast';
import { timeAgo } from '../lib/admission';

const REFRESH_MS = 5 * 60 * 1000; // re-check every 5 minutes while the app is open
const ACTIVITY_SHOWN = 8;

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

function monthYearOf(d) {
  if (!d) return null;
  return new Date(d).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function daysUntil(edd) {
  return Math.ceil((new Date(edd).getTime() - Date.now()) / 86400000);
}

/**
 * Bell icon in the header. Two feeds live here:
 *  - "Recent activity": every toast (saves, errors, info) recorded by the
 *    ToastProvider — the bell rings and shows an unread dot when new ones land.
 *  - "Expected deliveries": patients whose EDD is coming up or overdue.
 */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState([]);
  const [readAt, setReadAt] = useState(() => Date.now());
  const [ringNonce, setRingNonce] = useState(0);
  const ref = useRef(null);
  const lastActivityId = useRef(null);
  const navigate = useNavigate();
  const { activity } = useToast();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { data } = await api.get('/monitoring/expected-deliveries', { params: { days: 30 } });
        if (!cancelled) setRows(data.rows || []);
      } catch {
        if (!cancelled) setRows([]);
      }
    }
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; clearInterval(t); };
  }, []);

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

  const unreadItems = activity.filter((a) => a.at > readAt);
  const unread = unreadItems.length;
  const unreadTone = TONE_SEVERITY.find((t) => unreadItems.some((a) => a.tone === t)) || 'success';

  function toggle() {
    setOpen((v) => {
      if (!v) setReadAt(Date.now());
      return !v;
    });
  }

  function openTracking(row) {
    setOpen(false);
    const monthYear = monthYearOf(row.first_consultation) || monthYearOf(new Date());
    navigate('/pregnancy-tracking', { state: { monthYear } });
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
        {unread > 0 && (
          <span className={`absolute -top-0.5 -left-0.5 min-w-[18px] h-[18px] px-1 rounded-full ${UNREAD_BADGE[unreadTone]} text-white text-[10px] font-bold inline-flex items-center justify-center ring-2 ring-primary-700`}>
            {unread > 99 ? '99+' : unread}
          </span>
        )}
        {rows.length > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold inline-flex items-center justify-center">
            {rows.length > 99 ? '99+' : rows.length}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-1 w-80 max-w-[calc(100vw-2rem)] bg-white rounded-lg border border-ink-100 shadow-card py-1 animate-fade-in z-50">
          <div className="max-h-96 overflow-y-auto">
            {activity.length > 0 && (
              <>
                <p className="px-3 pt-2 pb-1 text-[10px] font-bold text-ink-400 uppercase tracking-wider">
                  Recent activity
                </p>
                {activity.slice(0, ACTIVITY_SHOWN).map((a) => (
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
              Expected deliveries (30 days)
            </p>
            {rows.length === 0 && (
              <p className="px-3 py-4 text-sm text-ink-500 text-center">No upcoming deliveries</p>
            )}
            {rows.map((r) => {
              const d = daysUntil(r.edd);
              return (
                <button
                  key={r.pregnancy_id}
                  type="button"
                  onClick={() => openTracking(r)}
                  className="w-full text-left px-3 py-2 hover:bg-ink-50 border-b border-ink-50 last:border-0"
                >
                  <p className="text-sm font-medium text-ink-900">
                    {r.first_name} {r.last_name}
                  </p>
                  <p className="text-xs text-ink-600">
                    EDD: {formatDate(r.edd)}{' '}
                    <span className={d < 0 ? 'text-red-600 font-semibold' : d <= 7 ? 'text-amber-600 font-semibold' : 'text-ink-500'}>
                      {d < 0 ? `overdue by ${-d}d` : d === 0 ? 'due today' : `in ${d} days`}
                    </span>
                  </p>
                  <p className="text-[11px] text-ink-500">
                    First checkup: {monthYearOf(r.first_consultation) || '—'}
                    {r.delivery_location ? ` · ${r.delivery_location}` : ''}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
