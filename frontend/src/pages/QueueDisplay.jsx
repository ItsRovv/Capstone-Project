import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { JLMCLogo } from '../components/JLMCLogo';

// Public waiting-area TV display — no login. Mirrors today's queue: who is
// being seen now, who is up next, and the full waiting list. Polls every few
// seconds; when a new patient is called it chimes and speaks the queue number
// (browsers need one tap on the page before they allow sound — the hint at
// the bottom disappears after that). Background is the clinic's signature
// teal gradient — the same one as the login screen.

const API_BASE = import.meta.env.PROD ? '/api/v1' : (import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1');
const POLL_MS = 5000;

// Same consultation-type colors as the rest of the app: sky / violet / teal.
const TYPE_META = {
  normal: { label: 'Consultation', cls: 'bg-sky-100 text-sky-800 ring-sky-200' },
  prenatal: { label: 'Pre-natal', cls: 'bg-violet-100 text-violet-800 ring-violet-200' },
  postnatal: { label: 'Post-natal', cls: 'bg-teal-100 text-teal-800 ring-teal-200' }
};

const typeMeta = (t) => TYPE_META[t] || TYPE_META.normal;

// How long the chime rings before the voice announcement starts — the
// motif's last note rings ~2.35s, so the voice waits for the bell to end.
const CHIME_MS = 2400;

// One shared AudioContext for the whole page. Browsers only let it run
// after a user gesture — the arm tap resumes it; chime() reuses it so it
// never schedules on a suspended context.
let sharedCtx = null;
function getCtx() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedCtx || sharedCtx.state === 'closed') {
    try { sharedCtx = new Ctx(); } catch { return null; }
  }
  return sharedCtx;
}

// Service-bell voice: each note is a fundamental plus inharmonic bell
// partials with a long decay — reads as a real counter bell, not a beep.
// The motif ascends to a high resolution note so it grabs attention.
function chime() {
  try {
    const ctx = getCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    // Master compressor — lets the bells hit hard without clipping/distorting.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 10;
    comp.attack.value = 0.002;
    comp.release.value = 0.2;
    comp.connect(ctx.destination);
    const bell = (freq, t, dur = 1.1, vol = 0.2) => {
      [[1, 1], [2.76, 0.32], [5.4, 0.1]].forEach(([ratio, g]) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq * ratio;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(vol * g, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(gain).connect(comp);
        osc.start(t);
        osc.stop(t + dur + 0.05);
      });
    };
    // Ascending call motif resolving on high C — played through twice.
    const motif = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
    motif.forEach((f, i) => bell(f, ctx.currentTime + i * 0.17, i >= 4 ? 1.5 : 0.85));
    // Free the compressor once the motif has rung out — nodes left connected
    // accumulate across calls and can degrade or break playback.
    setTimeout(() => { try { comp.disconnect(); } catch { /* already gone */ } }, 2600);
  } catch { /* audio unavailable — visual update still works */ }
}

// Voice ranking: neural/"Natural" online voices (Edge's Aria/Jenny/etc.)
// sound far more human than the classic robotic ones, so they win first;
// then female-sounding names; then any English voice.
function pickVoice() {
  try {
    const voices = window.speechSynthesis?.getVoices() || [];
    if (!voices.length) return null;
    const en = voices.filter((v) => /en/i.test(v.lang));
    const pool = en.length ? en : voices;
    const neural = /natural|online|neural/i;
    const prefer = /female|zira|samantha|victoria|karen|moira|tessa|fiona|aria|jenny|ava|emma|sara|google (us|uk) english( female)?/i;
    const avoid = /male|david|mark|guy|fred|daniel|alex(?!a)|google uk english male/i;
    return pool.find((v) => neural.test(v.name) && !avoid.test(v.name))
      || pool.find((v) => prefer.test(v.name) && !avoid.test(v.name))
      || pool.find((v) => /en[-_]US/i.test(v.lang))
      || pool[0]
      || null;
  } catch { return null; }
}

function speak(text) {
  try {
    if (!window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.9;
    u.pitch = 1.12;
    u.volume = 1;
    const v = pickVoice();
    if (v) u.voice = v;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch { /* no speech engine on this browser */ }
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="text-right">
      <p className="text-2xl font-bold tabular-nums text-white">{now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</p>
      <p className="text-sm text-primary-200">{now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</p>
    </div>
  );
}

function PatientLine({ q, big = false }) {
  const meta = typeMeta(q.consultation_type);
  return (
    <div className={`flex items-center gap-4 rounded-2xl bg-white shadow-card ${big ? 'border-2 border-primary-400 px-6 py-5' : 'border border-ink-200 px-5 py-3'}`}>
      <span className={`flex-shrink-0 font-black tabular-nums text-primary-600 ${big ? 'text-8xl' : 'text-4xl'}`}>#{q.queue_number}</span>
      <div className="min-w-0 flex-1">
        <p className={`font-bold truncate text-ink-900 ${big ? 'text-4xl' : 'text-xl'}`}>{q.last_name}</p>
        <span className={`mt-1 inline-block rounded-full px-3 py-0.5 text-xs font-bold uppercase tracking-wider ring-1 ${meta.cls}`}>
          {meta.label}
        </span>
        {q.priority === 'priority' && (
          <span className="ml-2 inline-block rounded-full bg-amber-100 px-3 py-0.5 text-xs font-bold uppercase tracking-wider text-amber-800 ring-1 ring-amber-200">Priority</span>
        )}
      </div>
    </div>
  );
}

export function QueueDisplay() {
  const [params, setParams] = useSearchParams();
  const key = params.get('key') || '';
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(false);
  const [needsKey, setNeedsKey] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [soundOn, setSoundOn] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [callFlash, setCallFlash] = useState(null);
  const servingRef = useRef({ id: null, callAt: null });
  const speakTimer = useRef(null);
  const armedRef = useRef(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(`${API_BASE}/display/queue${key ? `?key=${encodeURIComponent(key)}` : ''}`, { cache: 'no-store' });
        if (res.status === 403) { if (alive) { setNeedsKey(true); setError(false); } return; }
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (!alive) return;
        setRows(data);
        setError(false);
        setNeedsKey(false);
        const serving = data.find((r) => r.status === 'serving') || null;
        const prev = servingRef.current;
        const callAt = serving ? String(serving.last_call_at || '') : null;
        // Chime on a new serving patient, and again when staff hit "ring
        // again" (last_call_at bumps on the same queue entry).
        const isNewCall = serving && serving.id !== prev.id;
        const isRecall = serving && !isNewCall && callAt && callAt !== prev.callAt;
        servingRef.current = { id: serving ? serving.id : null, callAt };
        if (serving && (isNewCall || isRecall)) {
          // Flash shows a call was detected even before sound is armed —
          // separates "detection works" from "audio blocked".
          setCallFlash({ num: serving.queue_number, recall: isRecall, at: Date.now() });
          if (armedRef.current) {
            chime();
            const msg = isRecall
              ? `Attention please — number ${serving.queue_number}, proceed to the consultation room`
              : `Now serving number ${serving.queue_number}`;
            clearTimeout(speakTimer.current);
            speakTimer.current = setTimeout(() => speak(msg), CHIME_MS);
          }
        }
      } catch {
        if (alive) setError(true);
      }
    };
    load();
    const t = setInterval(load, POLL_MS);
    return () => { alive = false; clearInterval(t); clearTimeout(speakTimer.current); };
  }, [key]);

  // Flash badge fades after a few seconds.
  useEffect(() => {
    if (!callFlash) return undefined;
    const t = setTimeout(() => setCallFlash(null), 5000);
    return () => clearTimeout(t);
  }, [callFlash]);

  // Track fullscreen so the toggle icon reflects the current state.
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  }

  // Warm the speech-voice list — getVoices() populates asynchronously.
  useEffect(() => {
    const warm = () => window.speechSynthesis?.getVoices();
    warm();
    window.speechSynthesis?.addEventListener?.('voiceschanged', warm);
    return () => window.speechSynthesis?.removeEventListener?.('voiceschanged', warm);
  }, []);

  // Browsers only allow audio after a user gesture — one tap anywhere arms it.
  useEffect(() => {
    const arm = () => {
      armedRef.current = true;
      setSoundOn(true);
      // Create + resume the shared AudioContext inside the gesture — this
      // is what actually unlocks sound in the browser.
      const c = getCtx();
      if (c && c.state === 'suspended') c.resume().catch(() => {});
      window.speechSynthesis?.cancel();
    };
    window.addEventListener('pointerdown', arm, { once: true });
    window.addEventListener('keydown', arm, { once: true });
    return () => {
      window.removeEventListener('pointerdown', arm);
      window.removeEventListener('keydown', arm);
    };
  }, []);

  const serving = (rows || []).find((r) => r.status === 'serving') || null;
  const waiting = (rows || []).filter((r) => r.status === 'waiting');
  const upNext = waiting.slice(0, 3);
  const servedToday = (rows || []).filter((r) => r.status === 'done' || r.status === 'skipped').length;

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary-800 via-primary-700 to-primary-600 text-white flex flex-col">
      {/* Header */}
      <header className="flex items-center justify-between gap-6 px-8 py-5 bg-white/10 backdrop-blur border-b border-white/15">
        <div className="flex items-center gap-4 min-w-0">
          <div className="bg-white/15 backdrop-blur-sm rounded-xl p-1.5 border border-white/25 flex-shrink-0">
            <JLMCLogo size={48} />
          </div>
          <div className="min-w-0">
            <p className="font-display font-bold text-2xl leading-tight truncate text-white">Jean Lying-in Maternity Clinic</p>
            <p className="text-sm text-primary-100">Please wait for your number</p>
          </div>
        </div>
        <Clock />
      </header>

      {error && (
        <div className="mx-8 mt-4 rounded-xl border border-amber-300/40 bg-amber-400/15 px-5 py-3 text-amber-100 text-sm">
          Cannot reach the clinic server — the display will keep retrying.
        </div>
      )}

      {needsKey && (
        <div className="flex-1 flex items-center justify-center p-8">
          <form
            className="w-full max-w-md rounded-3xl bg-white p-10 text-center shadow-lift"
            onSubmit={(e) => {
              e.preventDefault();
              const k = keyInput.trim();
              if (!k) return;
              const next = new URLSearchParams(params);
              next.set('key', k);
              setParams(next, { replace: true });
            }}
          >
            <p className="text-sm font-bold uppercase tracking-[0.3em] text-primary-700 mb-2">Display key required</p>
            <p className="text-lg text-ink-600 mb-6">Enter the key set in Clinic Settings to show the queue.</p>
            <input
              type="password"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="Display key"
              autoFocus
              className="w-full rounded-xl border border-ink-300 bg-white px-5 py-4 text-xl text-ink-900 placeholder:text-ink-400 outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-400"
            />
            <button type="submit" className="mt-4 w-full rounded-xl bg-primary-600 px-5 py-4 text-lg font-bold text-white hover:bg-primary-700 transition-colors">
              Show queue
            </button>
          </form>
        </div>
      )}

      {!needsKey && (
      <main className="flex-1 grid grid-cols-1 xl:grid-cols-[1.4fr_1fr] gap-6 p-8">
        {/* Now serving */}
        <section className="flex flex-col justify-center">
          {!rows ? (
            <div className="h-64 rounded-3xl border border-white/15 bg-white/10 animate-pulse" />
          ) : serving ? (
            <div className="rounded-3xl border-2 border-primary-300 bg-white shadow-lift p-10">
              <p className="text-sm font-bold uppercase tracking-[0.3em] text-primary-700 mb-4">Now serving</p>
              <PatientLine q={serving} big />
              <p className="mt-6 text-lg text-ink-600">Please proceed to the consultation room</p>
            </div>
          ) : (
            <div className="rounded-3xl border border-ink-200 bg-white shadow-card p-10">
              <p className="text-sm font-bold uppercase tracking-[0.3em] text-primary-700 mb-4">Now serving</p>
              <p className="text-4xl font-bold text-ink-700">
                {waiting.length ? 'Please wait for your number' : 'No one is waiting — thank you!'}
              </p>
            </div>
          )}

          {upNext.length > 0 && (
            <div className="mt-6">
              <p className="text-sm font-bold uppercase tracking-[0.25em] text-primary-200 mb-3">Up next</p>
              <div className="grid gap-3 sm:grid-cols-3">
                {upNext.map((q) => <PatientLine key={q.id} q={q} />)}
              </div>
            </div>
          )}
        </section>

        {/* Waiting list */}
        <section className="rounded-3xl border border-white/15 bg-white/95 backdrop-blur shadow-card p-6 flex flex-col min-h-0">
          <div className="flex items-baseline justify-between mb-4">
            <h2 className="text-xl font-bold text-ink-900">Waiting</h2>
            <p className="text-sm text-ink-500">{waiting.length} in line{servedToday ? ` · ${servedToday} seen today` : ''}</p>
          </div>
          {waiting.length === 0 ? (
            <p className="text-ink-400 text-lg py-8 text-center">The queue is empty.</p>
          ) : (
            <ul className="flex-1 overflow-y-auto space-y-2 pr-1">
              {waiting.map((q) => (
                <li key={q.id}>
                  <PatientLine q={q} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
      )}

      {callFlash && (
        <div className="fixed bottom-16 left-1/2 -translate-x-1/2 rounded-full border border-amber-300/50 bg-amber-400/90 px-5 py-2 text-sm font-bold text-amber-950 shadow-lift animate-pulse">
          ♪ Calling #{callFlash.num}{callFlash.recall ? ' again' : ''}
        </div>
      )}

      <button
        onClick={toggleFullscreen}
        title={isFullscreen ? 'Exit fullscreen (F11)' : 'Fullscreen (F11)'}
        aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
        className="fixed bottom-4 left-4 flex items-center gap-2 rounded-full border border-white/25 bg-white/15 px-4 py-2 text-sm text-white backdrop-blur hover:bg-white/25 transition-colors"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          {isFullscreen ? (
            <><path d="M9 17H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v4" /><path d="M15 11l6 6m0-6-6 6" /></>
          ) : (
            <><path d="M8 3H5a2 2 0 0 0-2 2v3" /><path d="M21 8V5a2 2 0 0 0-2-2h-3" /><path d="M3 16v3a2 2 0 0 0 2 2h3" /><path d="M16 21h3a2 2 0 0 0 2-2v-3" /></>
          )}
        </svg>
        {isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
      </button>

      {!soundOn && (
        <button
          onClick={() => { armedRef.current = true; setSoundOn(true); }}
          className="fixed bottom-4 right-4 rounded-full border border-white/25 bg-white/15 px-4 py-2 text-sm text-white backdrop-blur hover:bg-white/25 transition-colors"
        >
          Tap for call sound
        </button>
      )}
    </div>
  );
}

export default QueueDisplay;
