// Abnormal-vital thresholds shared by the consult forms and admission
// charting. Returns plain-language warnings the UI shows as an amber banner.
// Sources: standard adult/obstetric observation limits — fever ≥38°C,
// hypertension ≥140/90 (severe ≥160/110), tachycardia >100, bradycardia <50,
// SpO2 <94%, hypothermia <36°C.

const parseBp = (bp) => {
  const m = String(bp || '').match(/(\d{2,3})\s*\/\s*(\d{2,3})/);
  return m ? { sys: Number(m[1]), dia: Number(m[2]) } : null;
};
const num = (v) => {
  const n = Number(String(v ?? '').trim());
  return Number.isFinite(n) ? n : null;
};

export function vitalAlerts({ bp, temperature, pulse_rate, pulse, spo2, respiratory_rate } = {}) {
  const out = [];
  const t = num(temperature);
  if (t !== null) {
    if (t >= 38) out.push(`Fever — temperature ${t}°C`);
    else if (t < 36) out.push(`Low temperature — ${t}°C`);
  }
  const b = parseBp(bp);
  if (b) {
    if (b.sys >= 160 || b.dia >= 110) out.push(`Severe high blood pressure — ${b.sys}/${b.dia}`);
    else if (b.sys >= 140 || b.dia >= 90) out.push(`High blood pressure — ${b.sys}/${b.dia}`);
  }
  const p = num(pulse_rate ?? pulse);
  if (p !== null) {
    if (p > 100) out.push(`Fast pulse — ${p} bpm`);
    else if (p < 50) out.push(`Slow pulse — ${p} bpm`);
  }
  const o = num(spo2);
  if (o !== null && o < 94) out.push(`Low oxygen — SpO2 ${o}%`);
  const rr = num(respiratory_rate);
  if (rr !== null && (rr > 24 || rr < 12)) out.push(`Abnormal breathing rate — ${rr}/min`);
  return out;
}

// ── Queue intake vitals ─────────────────────────────────────────────────────
// Desk-taken baseline readings stored on queue_entries.intake_vitals (JSONB —
// may arrive as an object or a JSON string depending on the driver).

const INTAKE_KEYS = ['bp', 'pulse', 'temperature', 'weight_kg', 'height_cm'];

export function parseIntakeVitals(raw) {
  if (!raw) return null;
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const clean = {};
  for (const k of INTAKE_KEYS) {
    const s = v[k] == null ? '' : String(v[k]).trim();
    if (s !== '') clean[k] = s;
  }
  return Object.keys(clean).length ? clean : null;
}

// "BP 120/80 · Pulse 72 · Temp 36.8°C · Wt 55kg · Ht 160cm"
export function intakeVitalsSummary(v) {
  if (!v) return '';
  return [
    v.bp && `BP ${v.bp}`,
    v.pulse && `Pulse ${v.pulse}`,
    v.temperature && `Temp ${v.temperature}°C`,
    v.weight_kg && `Wt ${v.weight_kg}kg`,
    v.height_cm && `Ht ${v.height_cm}cm`
  ].filter(Boolean).join(' · ');
}

// Map intake readings onto consult-form field names. Returns only the keys
// that have values so callers can merge without overwriting blanks.
export function intakeToVisitFields(v) {
  if (!v) return {};
  const out = {};
  if (v.bp) out.bp = v.bp;
  if (v.temperature) out.temperature = v.temperature;
  if (v.pulse) out.pulse_rate = v.pulse;
  if (v.weight_kg) out.weight_kg = v.weight_kg;
  return out;
}
