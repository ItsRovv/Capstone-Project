import { useEffect, useMemo, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { admissionService } from '../services/admissionService';
import { JLMCLogo } from '../components/JLMCLogo';
import { Button } from '../components/UI/Button';
import { Spinner } from '../components/UI/Spinner';
import { formatDateTime } from '../lib/admission';

const FHR_MIN = 110;
const FHR_MAX = 160;
const W = 720;
const H = 240;
const PAD = { l: 34, r: 10, t: 10, b: 26 };
const PW = W - PAD.l - PAD.r;
const PH = H - PAD.t - PAD.b;

const timeOf = (d) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const dayOf = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function zoneOf(cervix, hour, anchorHour) {
  if (cervix == null) return null;
  const lagCm = 4 + (hour - anchorHour) - cervix;
  if (lagCm <= 0) return 'ok';
  return lagCm <= 4 ? 'alert' : 'action';
}

// Printable WHO-style partograph for PhilHealth claims. Black and white friendly —
// zone colors print as line styles (solid / dashed) plus a legend.
export function PartographPrint() {
  const { id } = useParams();
  const [data, setData] = useState(null);

  useEffect(() => {
    Promise.all([
      admissionService.get(id),
      admissionService.labor(id),
      admissionService.vitals(id).catch(() => [])
    ]).then(([detail, labor, vitals]) => {
      const laborTimes = labor.map((r) => new Date(r.occurred_at || r.recorded_at).getTime()).filter(Boolean);
      const firstLabor = laborTimes.length ? Math.min(...laborTimes) : null;
      const points = [
        ...labor.map((r) => ({
          at: r.occurred_at || r.recorded_at, cervix: r.cervix_cm, station: r.station,
          fhr: r.fetal_heart_rate, membranes: r.membranes,
          contractionFreq: r.contraction_freq, contractionSecs: r.contraction_secs,
          bpS: r.bp_systolic, bpD: r.bp_diastolic, pulse: r.pulse,
          resp: r.resp_rate, temp: r.temperature, spo2: r.spo2, by: r.recorded_by_name
        })),
        ...vitals.filter((v) => v.phase === 'labor' && (!firstLabor || new Date(v.recorded_at).getTime() >= firstLabor - 2 * 3600000)).map((v) => ({
          at: v.recorded_at, cervix: null, station: null, fhr: v.fetal_heart_rate,
          membranes: null, contractionFreq: null, contractionSecs: null,
          bpS: v.bp_systolic, bpD: v.bp_diastolic, pulse: v.pulse,
          resp: v.resp_rate, temp: v.temperature, spo2: v.spo2, by: v.recorded_by_name
        }))
      ].filter((p) => p.at).sort((a, b) => new Date(a.at) - new Date(b.at));
      setData({ detail, points });
    }).catch(() => setData({ detail: null, points: [] }));
  }, [id]);

  const chart = useMemo(() => {
    if (!data?.points?.length) return null;
    const rows = data.points;
    const t0 = new Date(rows[0].at).getTime();
    const hourOf = (p) => (new Date(p.at).getTime() - t0) / 3600000;
    const withCervix = rows.filter((p) => p.cervix != null);
    const anchor = withCervix.find((p) => p.cervix >= 4) || rows[0];
    const anchorHour = hourOf(anchor);
    const maxHour = Math.min(24, Math.max(6, Math.ceil(Math.max(...rows.map(hourOf)) + 0.5)));
    const x = (h) => PAD.l + (h / maxHour) * PW;
    const y = (cm) => PAD.t + ((10 - cm) / 10) * PH;
    const alertY = (h) => 4 + (h - anchorHour);
    const actionY = (h) => alertY(h) - 4;
    return {
      rows, maxHour, anchorHour, x, y, alertY, actionY,
      cervixPts: withCervix.map((p) => {
        const h = Math.min(hourOf(p), maxHour);
        return { ...p, x: x(h), y: y(p.cervix), zone: zoneOf(p.cervix, h, anchorHour) };
      }),
      hourTicks: Array.from({ length: Math.floor(maxHour / Math.max(1, Math.ceil(maxHour / 12))) + 1 }, (_, i) => i * Math.max(1, Math.ceil(maxHour / 12))),
      cmTicks: [0, 2, 4, 6, 8, 10]
    };
  }, [data]);

  // Open the print dialog once the document is ready.
  useEffect(() => {
    if (!chart) return undefined;
    const t = setTimeout(() => window.print(), 500);
    return () => clearTimeout(t);
  }, [chart]);

  if (!data) {
    return <div className="py-20 flex justify-center"><Spinner /></div>;
  }

  const { detail, points } = data;
  const a = detail?.admission;
  const record = detail?.record;
  const patientName = a ? `${a.first_name} ${a.last_name}` : '—';
  const pin = a?.philhealth_pin || record?.philhealth_pin;

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 print:px-0 print:py-0">
      <div className="print:hidden flex items-center justify-between mb-4">
        <Link to={`/admissions/${id}`} className="text-sm text-primary-700 hover:underline">← Back to the stay</Link>
        <Button size="sm" onClick={() => window.print()}>Print partograph</Button>
      </div>

      <div className="bg-white border border-ink-200 rounded-lg p-5 sm:p-8 print:border-0 print:rounded-none">
        <header className="flex items-center gap-4 border-b-2 border-black pb-4">
          <JLMCLogo size={56} />
          <div>
            <p className="text-xl font-bold">Jean Lying-in Maternity Clinic</p>
            <p className="text-sm">Partograph — progress of labor</p>
          </div>
        </header>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2 mt-4 text-sm">
          <p><span className="font-semibold">Patient:</span> {patientName}</p>
          <p><span className="font-semibold">Age:</span> {record?.age ?? a?.age ?? '—'}</p>
          <p><span className="font-semibold">PhilHealth PIN:</span> {pin || '—'}</p>
          <p><span className="font-semibold">Admitted:</span> {a ? formatDateTime(a.admitted_at) : '—'}</p>
          {detail?.delivery && (
            <p className="col-span-2"><span className="font-semibold">Delivered:</span> {formatDateTime(detail.delivery.delivered_at)}</p>
          )}
        </div>

        {chart ? (
          <>
            <h2 className="text-sm font-bold uppercase tracking-wider border-b border-black pb-1 mt-6 mb-2">Cervical dilation (cm) vs hours in labor</h2>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
              {chart.cmTicks.map((cm) => (
                <g key={cm}>
                  <line x1={PAD.l} x2={W - PAD.r} y1={chart.y(cm)} y2={chart.y(cm)} stroke="#000" strokeWidth={cm === 4 ? 1.4 : 0.6} strokeDasharray={cm === 4 ? '5 4' : undefined} />
                  <text x={PAD.l - 6} y={chart.y(cm) + 4} textAnchor="end" fontSize="11" fill="#000">{cm}</text>
                </g>
              ))}
              {chart.hourTicks.map((h) => (
                <g key={h}>
                  <line x1={chart.x(h)} x2={chart.x(h)} y1={PAD.t} y2={H - PAD.b} stroke="#999" strokeWidth="0.5" />
                  <text x={chart.x(h)} y={H - 8} textAnchor="middle" fontSize="10" fill="#000">{h}h</text>
                </g>
              ))}
              {(() => {
                const x1 = chart.x(chart.anchorHour);
                const x2 = W - PAD.r;
                return (
                  <g>
                    <line x1={x1} y1={chart.y(Math.max(0, Math.min(10, chart.actionY(chart.anchorHour))))} x2={x2} y2={chart.y(Math.max(0, Math.min(10, chart.actionY(chart.maxHour))))} stroke="#000" strokeWidth="1.4" strokeDasharray="6 4" />
                    <line x1={x1} y1={chart.y(Math.max(0, Math.min(10, chart.alertY(chart.anchorHour))))} x2={x2} y2={chart.y(Math.max(0, Math.min(10, chart.alertY(chart.maxHour))))} stroke="#000" strokeWidth="1.4" />
                  </g>
                );
              })()}
              {chart.cervixPts.map((p, i) => (
                <g key={i}>
                  {p.zone === 'ok' && <circle cx={p.x} cy={p.y} r="4" fill="#000" />}
                  {p.zone === 'alert' && <rect x={p.x - 3.5} y={p.y - 3.5} width="7" height="7" fill="#fff" stroke="#000" strokeWidth="1.6" />}
                  {p.zone === 'action' && <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize="12" fontWeight="bold" fill="#000">!</text>}
                </g>
              ))}
            </svg>
            <p className="text-xs mt-1">
              Solid line = alert line (1 cm/hour from 4 cm). Dashed line = action line (4 hours behind).
              ● on track · □ crossed alert · ! crossed action.
            </p>

            <h2 className="text-sm font-bold uppercase tracking-wider border-b border-black pb-1 mt-6 mb-2">Fetal heart rate (bpm)</h2>
            <FhrStrip rows={points} xFor={(p) => chart.x(Math.min((new Date(p.at).getTime() - new Date(points[0].at).getTime()) / 3600000, chart.maxHour))} />
          </>
        ) : (
          <p className="mt-6 text-sm">No labor checks recorded for this stay.</p>
        )}

        {points.length > 0 && (
          <>
            <h2 className="text-sm font-bold uppercase tracking-wider border-b border-black pb-1 mt-6 mb-2">Labor checks</h2>
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="border-b border-black text-left">
                  {['Time', 'Cervix (cm)', 'Station', 'FHR', 'Contractions', 'Membranes', 'BP', 'Pulse', 'Temp °C', 'SpO2 %', 'By'].map((h) => (
                    <th key={h} className="py-1 pr-2 font-semibold whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {points.map((p, i) => (
                  <tr key={i} className="border-b border-gray-300 align-top">
                    <td className="py-1 pr-2 whitespace-nowrap">{dayOf(p.at)} {timeOf(p.at)}</td>
                    <td className="py-1 pr-2">{p.cervix ?? '—'}</td>
                    <td className="py-1 pr-2">{p.station ?? '—'}</td>
                    <td className="py-1 pr-2">{p.fhr ?? '—'}</td>
                    <td className="py-1 pr-2 whitespace-nowrap">{p.contractionFreq != null ? `${p.contractionFreq}/10min${p.contractionSecs ? ` ×${p.contractionSecs}s` : ''}` : '—'}</td>
                    <td className="py-1 pr-2">{p.membranes ? p.membranes.replace(/_/g, ' ') : '—'}</td>
                    <td className="py-1 pr-2 whitespace-nowrap">{p.bpS != null ? `${p.bpS}/${p.bpD ?? '—'}` : '—'}</td>
                    <td className="py-1 pr-2">{p.pulse ?? '—'}</td>
                    <td className="py-1 pr-2">{p.temp ?? '—'}</td>
                    <td className="py-1 pr-2">{p.spo2 ?? '—'}</td>
                    <td className="py-1">{p.by || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        <div className="mt-12 grid grid-cols-2 gap-10 text-xs">
          <div className="border-t border-black pt-1 text-center">Midwife on duty (signature over printed name)</div>
          <div className="border-t border-black pt-1 text-center">Physician (signature over printed name)</div>
        </div>
      </div>
    </div>
  );
}

function FhrStrip({ rows, xFor }) {
  const pts = rows.filter((p) => p.fhr != null);
  if (!pts.length) return <p className="text-xs text-ink-500">No fetal heart rate recorded.</p>;
  const FW = 720, FH = 90, FP = { l: 34, r: 10, t: 6, b: 16 };
  const fy = (bpm) => FP.t + ((200 - bpm) / 140) * (FH - FP.t - FP.b);
  return (
    <svg viewBox={`0 0 ${FW} ${FH}`} className="w-full h-auto">
      <rect x={FP.l} y={fy(FHR_MAX)} width={FW - FP.l - FP.r} height={fy(FHR_MIN) - fy(FHR_MAX)} fill="none" stroke="#000" strokeWidth="0.8" strokeDasharray="4 3" />
      {[60, 110, 160, 200].map((bpm) => (
        <g key={bpm}>
          <line x1={FP.l} x2={FW - FP.r} y1={fy(bpm)} y2={fy(bpm)} stroke="#bbb" strokeWidth="0.5" />
          <text x={FP.l - 6} y={fy(bpm) + 3} textAnchor="end" fontSize="9" fill="#000">{bpm}</text>
        </g>
      ))}
      {pts.map((p, i) => {
        const bad = p.fhr < FHR_MIN || p.fhr > FHR_MAX;
        return <circle key={i} cx={xFor(p)} cy={fy(p.fhr)} r="3" fill={bad ? '#fff' : '#000'} stroke="#000" strokeWidth="1.2" />;
      })}
    </svg>
  );
}
