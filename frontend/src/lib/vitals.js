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
