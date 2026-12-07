import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.PROD ? '/api/v1' : (import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1'),
  timeout: 120000,
  // Send the httpOnly auth cookie on every same-origin (and credentialed cross-origin) request.
  // The browser handles the cookie automatically — no JS access required.
  withCredentials: true
});

// Read the CSRF token from the `lc_csrf` cookie and attach it to every request.
// The backend validates this header against the cookie to prevent CSRF attacks.
api.interceptors.request.use((config) => {
  const match = document.cookie.match(/lc_csrf=([^;]+)/);
  if (match) {
    config.headers['x-csrf-token'] = match[1];
  }
  // Attach a request ID for end-to-end tracing.
  if (!config.headers['x-request-id']) {
    config.headers['x-request-id'] =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`;
  }
  return config;
});

// Track API reachability so the UI can warn when displayed data may be stale
// (e.g. the Render free tier is asleep and requests are failing). Only state
// *changes* are broadcast — polling every few seconds shouldn't spam events.
let lastApiOk = null;
function broadcastApiStatus(ok) {
  if (ok === lastApiOk) return;
  lastApiOk = ok;
  window.dispatchEvent(new CustomEvent('lc:api-status', { detail: { ok, at: Date.now() } }));
}

// Auto-logout on 401 (token expired / cookie cleared)
api.interceptors.response.use(
  (res) => {
    broadcastApiStatus(true);
    return res;
  },
  (err) => {
    const status = err.response?.status;
    // 4xx means the server answered — connectivity is fine, don't alarm staff.
    if (!err.response || status >= 500) {
      broadcastApiStatus(false);
    }
    if (status === 401) {
      // Notify AuthContext to clear user state — no localStorage involved.
      window.dispatchEvent(new Event('lc:logout'));
    }
    return Promise.reject(err);
  }
);

export default api;

export function apiError(err, fallback = 'Something went wrong') {
  return err?.response?.data?.message || err?.message || fallback;
}
