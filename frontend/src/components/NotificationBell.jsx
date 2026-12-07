import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from './Icon';
import api from '../services/api';
import { useToast } from './UI/Toast';
import { timeAgo } from '../lib/admission';

const REFRESH_MS = 5 * 60 * 1000; // re-check every 5 minutes while the app is open
// System-wide activity (audit feed) — clinical data changes slowly enough that
// a ~7 minute poll keeps every station in sync without hammering the API.
const ACTIVITY_REFRESH_MS = 7 * 60 * 1000;
const ACTIVITY_SHOWN = 8;
// Activity toasts only matter for a short window — older entries drop out of
// the panel instead of piling up as permanent history.
const ACTIVITY_WINDOW_MS = 15 * 60 * 1000;
// Visits due within this many days show up in the bell (plus anything overdue).
const DUE_AHEAD_DAYS = 5;
const VISITS_SHOWN = 8;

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

const TABLE_LABEL = {
  admissions: 'admission', deliveries: 'delivery', referrals: 'referral',
  newborns: 'baby record', midwife_notes: 'midwife note', medications_given: 'medication',
  labor_entries: 'labor entry', admission_vitals: 'vitals', admission_items: 'billable item',
  discharge_checklists: 'discharge checklist', consultations: 'consultation',
  consultation_transactions: 'transaction', patients: 'patient record',
  pregnancies: 'pregnancy record', philhealth_claims: 'PhilHealth claim',
  patient_images: 'photo', postpartum_followups: 'postpartum follow-up'
};

// One warm, plain-language line per audit row, in the clinic's own voice:
// "Rovin recorded vitals for Maria Cruz" — never raw table names.
const FEED_PHRASE = {
  admissions: {
    CREATE: 'admitted {p}', UPDATE: 'updated {p}’s admission', DELETE: 'removed {p}’s admission'
  },
  deliveries: {
    CREATE: 'recorded {p}’s delivery', UPDATE: 'updated {p}’s delivery', DELETE: 'removed {p}’s delivery record'
  },
  referrals: {
    CREATE: 'referred {p} to another facility', UPDATE: 'updated {p}’s referral', DELETE: 'removed {p}’s referral'
  },
  newborns: {
    CREATE: 'added a baby record for {p}', UPDATE: 'updated baby care for {p}', DELETE: 'removed a baby record for {p}'
  },
  midwife_notes: {
    CREATE: 'added a midwife note for {p}', UPDATE: 'updated a midwife note for {p}', DELETE: 'removed a midwife note for {p}'
  },
  medications_given: {
    CREATE: 'gave {p} medication', UPDATE: 'updated {p}’s medication', DELETE: 'removed {p}’s medication'
  },
  labor_entries: {
    CREATE: 'recorded a labor entry for {p}', UPDATE: 'updated {p}’s labor chart', DELETE: 'removed {p}’s labor entry'
  },
  admission_vitals: {
    CREATE: 'recorded vitals for {p}', UPDATE: 'updated {p}’s vitals', DELETE: 'removed {p}’s vitals'
  },
  admission_items: {
    CREATE: 'added an item to {p}’s bill', UPDATE: 'updated {p}’s bill', DELETE: 'took an item off {p}’s bill'
  },
  discharge_checklists: {
    CREATE: 'started {p}’s discharge checklist', UPDATE: 'updated {p}’s discharge checklist', DELETE: 'removed {p}’s discharge checklist'
  },
  consultations: {
    CREATE: 'added a consultation for {p}', UPDATE: 'updated {p}’s consultation', DELETE: 'removed {p}’s consultation'
  },
  consultation_transactions: {
    CREATE: 'recorded a transaction for {p}', UPDATE: 'updated {p}’s transaction', DELETE: 'removed {p}’s transaction'
  },
  patients: {
    CREATE: 'registered {p}', UPDATE: 'updated {p}’s profile', DELETE: 'removed {p}’s profile'
  },
  pregnancies: {
    CREATE: 'opened a pregnancy record for {p}', UPDATE: 'updated {p}’s pregnancy record', DELETE: 'removed {p}’s pregnancy record'
  },
  philhealth_claims: {
    CREATE: 'opened a PhilHealth claim for {p}', UPDATE: 'updated {p}’s PhilHealth claim', DELETE: 'removed {p}’s PhilHealth claim'
  },
  patient_images: {
    CREATE: 'attached a photo for {p}', UPDATE: 'updated a photo for {p}', DELETE: 'removed a photo for {p}'
  },
  postpartum_followups: {
    CREATE: 'scheduled a postpartum visit for {p}', UPDATE: 'updated {p}’s postpartum visit', DELETE: 'removed {p}’s postpartum visit'
  }
};

const FALLBACK_VERB = { CREATE: 'added', UPDATE: 'updated', DELETE: 'removed' };

function activityMessage(r) {
  const who = r.user_name || 'Someone';
  const p = String(r.subject || 'a patient').replace(/\s+/g, ' ').trim();
  // Admissions status changes get their own lifecycle wording.
  if (r.table_name === 'admissions' && r.action === 'UPDATE' && r.status) {
    const phrase = {
      admitted: 'admitted {p}', in_labor: 'marked {p} as in labor',
      delivered: 'recorded {p}’s delivery', discharged: 'sent {p} home',
      referred: 'referred {p} to another facility'
    }[r.status] || `updated {p}’s admission (${String(r.status).replace(/_/g, ' ')})`;
    return `${who} ${phrase.replace('{p}', p)}`;
  }
  const table = FEED_PHRASE[r.table_name];
  if (table?.[r.action]) return `${who} ${table[r.action].replace('{p}', p)}`;
  const verb = FALLBACK_VERB[r.action] || 'updated';
  const what = TABLE_LABEL[r.table_name] || 'record';
  return `${who} ${verb} ${what} for ${p}`;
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

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState([]);
  const [serverActivity, setServerActivity] = useState([]);
  const [readAt, setReadAt] = useState(() => Date.now());
  const [ringNonce, setRingNonce] = useState(0);
  const ref = useRef(null);
  const lastActivityId = useRef(null);
  const navigate = useNavigate();
  const { activity } = useToast();

  // System-wide audit feed — refreshed on the slow interval so every station
  // sees the same "recent activity" instead of only its own toasts.
  useEffect(() => {
    let cancelled = false;
    async function loadActivity() {
      try {
        const { data } = await api.get('/monitoring/recent-activity', { params: { limit: 40 } });
        if (cancelled) return;
        setServerActivity((data.rows || []).map((r) => ({
          id: `audit-${r.id}`,
          message: activityMessage(r),
          at: new Date(r.created_at).getTime(),
          tone: 'info'
        })));
      } catch {
        if (!cancelled) setServerActivity([]);
      }
    }
    loadActivity();
    const t = setInterval(loadActivity, ACTIVITY_REFRESH_MS);
    return () => { cancelled = true; clearInterval(t); };
  }, []);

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

  // Ring the bell once per new activity item — local toast or server feed
  // entry (skips pre-existing history on first mount).
  const feedTopId = [...activity, ...serverActivity]
    .sort((a, b) => b.at - a.at)[0]?.id || null;
  useEffect(() => {
    if (!feedTopId) return;
    if (lastActivityId.current === null) {
      lastActivityId.current = feedTopId;
      return;
    }
    if (feedTopId === lastActivityId.current) return;
    lastActivityId.current = feedTopId;
    setRingNonce((n) => n + 1);
  }, [feedTopId]);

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
  const freshActivity = [...activity, ...serverActivity]
    .filter((a) => a.at > activityCutoff)
    .sort((a, b) => b.at - a.at);
  const unreadItems = freshActivity.filter((a) => a.at > readAt);
  const unread = unreadItems.length;
  const unreadTone = TONE_SEVERITY.find((t) => unreadItems.some((a) => a.tone === t)) || 'success';
  // Badge counts visits that still need attention — returned patients are done.
  const pendingVisits = rows.filter((r) => !r.returned_today).length;
  // One badge for everything: worst tone wins (red errors/overdue beats amber
  // warnings beats blue info beats green success).
  const visitTone = rows.some((r) => !r.returned_today && r.due_date && r.days_until <= 0) ? 'error'
    : pendingVisits > 0 ? 'warning' : null;
  const badgeTotal = unread + pendingVisits;
  const badgeTone = TONE_SEVERITY.find((t) =>
    (visitTone === t) || (unreadTone === t && unread > 0)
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
          </div>
        </div>
      )}
    </div>
  );
}
