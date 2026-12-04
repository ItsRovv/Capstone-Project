import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

const ToastContext = createContext(null);

let id = 0;
const tones = {
  success: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  error: 'border-red-200 bg-red-50 text-red-800',
  info: 'border-sky-200 bg-sky-50 text-sky-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-800'
};
const icons = {
  success: '✓',
  error: '✕',
  info: 'i',
  warning: '!'
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  // Persistent activity feed — every toast is also recorded here so the
  // notification bell can show a history of what happened.
  const [activity, setActivity] = useState([]);
  // Header renders an empty viewport next to the notification bell; toasts
  // portal into it so they appear beside the bell instead of floating top-right.
  const [anchor, setAnchor] = useState(null);
  useEffect(() => {
    const find = () => {
      const el = document.getElementById('app-toast-viewport');
      if (el) setAnchor(el);
      return Boolean(el);
    };
    if (find()) return;
    // The header (and its viewport) mounts after login, so keep watching
    // until it appears instead of giving up after the first check.
    const observer = new MutationObserver(() => { if (find()) observer.disconnect(); });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  // Two-phase dismiss: flag the toast as leaving so it plays the fade-out
  // animation, then remove it from state once the animation finishes.
  const dismiss = useCallback((tid, delay = 0) => {
    setTimeout(() => {
      setToasts((t) => t.map((x) => (x.id === tid ? { ...x, leaving: true } : x)));
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== tid)), 300);
    }, delay);
  }, []);

  const push = useCallback((message, tone = 'info', duration = 3500, action = null) => {
    const tid = ++id;
    const entry = { id: tid, message, tone, action, at: Date.now() };
    setActivity((a) => [entry, ...a].slice(0, 30));
    setToasts((t) => {
      // Never let toasts pile up off-screen: transient tones (success/info/
      // warning) replace each other so only the latest shows — a new save
      // makes the previous popup vanish instantly. Errors are kept (max 2)
      // because they shouldn't disappear silently.
      const kept = tone === 'error'
        ? t.filter((x) => x.tone === 'error').slice(-1)
        : t.filter((x) => x.tone === 'error');
      return [...kept, entry];
    });
    dismiss(tid, duration);
  }, [dismiss]);

  const value = {
    success: (m, opts) => push(m, 'success', opts?.duration ?? 3500, opts?.action),
    error: (m, opts) => push(m, 'error', opts?.duration ?? 3500, opts?.action),
    info: (m, opts) => push(m, 'info', opts?.duration ?? 3500, opts?.action),
    warning: (m, opts) => push(m, 'warning', opts?.duration ?? 3500, opts?.action),
    activity
  };

  const toastList = toasts.map((t) => (
    <div
      key={t.id}
      className={`pointer-events-auto w-auto min-w-[180px] max-w-[calc(100vw-6rem)] sm:min-w-[220px] sm:max-w-xs flex items-center gap-2.5 pl-3 pr-3.5 py-2 rounded-lg border shadow-lg backdrop-blur-sm ${t.leaving ? 'animate-slide-out-left' : 'animate-slide-up'} ${tones[t.tone]}`}
      role="status"
    >
      <span className={`w-[18px] h-[18px] inline-flex items-center justify-center rounded-full text-[10px] font-bold flex-shrink-0 ${
        t.tone === 'success' ? 'bg-emerald-500 text-white'
        : t.tone === 'error' ? 'bg-red-500 text-white'
        : t.tone === 'warning' ? 'bg-amber-500 text-white'
        : 'bg-sky-500 text-white'
      }`}>
        {icons[t.tone]}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium leading-snug">{t.message}</p>
        {t.action && (
          <button
            type="button"
            onClick={() => {
              dismiss(t.id);
              t.action.onClick?.();
            }}
            className="mt-0.5 text-[11px] font-bold underline underline-offset-2 hover:opacity-80"
          >
            {t.action.label}
          </button>
        )}
      </div>
    </div>
  ));

  return (
    <ToastContext.Provider value={value}>
      {children}
      {anchor
        ? createPortal(toastList, anchor)
        : <div className="fixed top-4 right-4 z-[100] space-y-2 pointer-events-none">{toastList}</div>}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
