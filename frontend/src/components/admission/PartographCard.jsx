import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { admissionService } from '../../services/admissionService';
import { apiError } from '../../services/api';
import { useToast } from '../UI/Toast';
import { formatDateTime } from '../../lib/admission';

// WHO modified partograph: alert line = 1 cm/hour expected progress from 4 cm;
// the action line runs 4 hours behind it. Points right of the alert line are
// slow progress (amber), right of the action line means act (red).
const FHR_MIN = 110;
const FHR_MAX = 160;

const W = 640;
const H = 230;
const PAD = { l: 34, r: 10, t: 10, b: 26 };
const PW = W - PAD.l - PAD.r;
const PH = H - PAD.t - PAD.b;

const timeOf = (d) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

function zoneOf(cervix, hour, anchorHour) {
  if (cervix == null) return null;
  const lagCm = 4 + (hour - anchorHour) - cervix; // cm behind the 1 cm/hr alert line ≈ hours late
  if (lagCm <= 0) return 'ok';
  return lagCm <= 4 ? 'alert' : 'action';
}

const ZONE_COLOR = { ok: '#059669', alert: '#d97706', action: '#dc2626' };

export function PartographCard({ admissionId, refreshKey }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);

  const load = useCallback(async (silent = true) => {
    try {
      const [labor, vitals] = await Promise.all([
        admissionService.labor(admissionId),
        admissionService.vitals(admissionId).catch(() => [])
      ]);
      // Once real labor entries exist, older standalone labor-phase vitals are
      // leftovers from before the merge — drop them so they can't stretch the axis.
      const laborTimes = labor.map((r) => new Date(r.occurred_at || r.recorded_at).getTime()).filter(Boolean);
      const firstLabor = laborTimes.length ? Math.min(...laborTimes) : null;
      const points = [
        ...labor.map((r) => ({
          at: r.occurred_at || r.recorded_at,
          cervix: r.cervix_cm,
          station: r.station,
          fhr: r.fetal_heart_rate,
          membranes: r.membranes,
          contractionFreq: r.contraction_freq,
          contractionSecs: r.contraction_secs,
          contractions: r.contractions,
          bpS: r.bp_systolic, bpD: r.bp_diastolic, pulse: r.pulse,
          resp: r.resp_rate, temp: r.temperature, spo2: r.spo2,
          by: r.recorded_by_name
        })),
        // Older labor-phase vitals (recorded before the merge) still count as checks.
        ...vitals.filter((v) => v.phase === 'labor' && (!firstLabor || new Date(v.recorded_at).getTime() >= firstLabor - 2 * 3600000)).map((v) => ({
          at: v.recorded_at,
          cervix: null, station: null, fhr: v.fetal_heart_rate,
          membranes: null, contractionFreq: null, contractionSecs: null, contractions: null,
          bpS: v.bp_systolic, bpD: v.bp_diastolic, pulse: v.pulse,
          resp: v.resp_rate, temp: v.temperature, spo2: v.spo2,
          by: v.recorded_by_name
        }))
      ]
        .filter((p) => p.at)
        .sort((a, b) => new Date(a.at) - new Date(b.at));
      setRows(points);
    } catch (err) {
      if (!silent) toast.error(apiError(err, 'Could not load the partograph'));
      setRows([]);
    }
  }, [admissionId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load, refreshKey]);

  const chart = useMemo(() => {
    if (!rows?.length) return null;
    const t0 = new Date(rows[0].at).getTime();
    const hourOf = (p) => (new Date(p.at).getTime() - t0) / 3600000;
    const withCervix = rows.filter((p) => p.cervix != null);
    // Anchor the alert line where labor reached 4 cm (or the first check).
    const anchor = withCervix.find((p) => p.cervix >= 4) || rows[0];
    const anchorHour = hourOf(anchor);
    const maxHour = Math.min(24, Math.max(6, Math.ceil(Math.max(...rows.map(hourOf)) + 0.5)));

    const x = (h) => PAD.l + (h / maxHour) * PW;
    const y = (cm) => PAD.t + ((10 - cm) / 10) * PH;
    // alert(h) = 4 + (h - anchorHour); action is 4 cm behind (≈ 4 h at 1 cm/hr)
    const alertY = (h) => 4 + (h - anchorHour);
    const actionY = (h) => alertY(h) - 4;

    const cervixPts = withCervix.map((p) => {
      const h = Math.min(hourOf(p), maxHour);
      return { ...p, h, x: x(h), y: y(p.cervix), zone: zoneOf(p.cervix, h, anchorHour) };
    });

    const fhrPts = rows.filter((p) => p.fhr != null).map((p) => {
      const h = Math.min(hourOf(p), maxHour);
      const fy = PAD.t + ((200 - p.fhr) / (200 - 60)) * PH;
      return { ...p, h, x: x(h), y: fy, bad: p.fhr < FHR_MIN || p.fhr > FHR_MAX };
    });

    const latest = [...rows].reverse().find((p) =>
      p.cervix != null || p.fhr != null || p.bpS != null || p.pulse != null || p.contractionFreq != null
    ) || rows[rows.length - 1];

    const tickStep = Math.max(1, Math.ceil(maxHour / 12));
    const hourTicks = Array.from({ length: Math.floor(maxHour / tickStep) + 1 }, (_, i) => i * tickStep);
    const cmTicks = [0, 2, 4, 6, 8, 10];

    return { t0, maxHour, x, y, alertY, actionY, cervixPts, fhrPts, latest, hourTicks, cmTicks, anchorHour };
  }, [rows]);

  const latest = chart?.latest;
  const hasCervix = rows?.some((p) => p.cervix != null);
  const hasFhr = rows?.some((p) => p.fhr != null);
  const claimReady = Boolean(hasCervix && hasFhr);

  return (
    <details className="rounded-lg border border-ink-200 bg-white p-4" open>
      <summary className="cursor-pointer text-base sm:text-lg font-semibold text-ink-900 list-none flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 flex-wrap">
          Partograph
          {rows?.length > 0 && (
            <span className={`text-[11px] font-medium px-2 py-0.5 rounded-md ${claimReady ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
              {claimReady ? 'Ready for PhilHealth claim' : 'Incomplete — add cervix + heartbeat checks'}
            </span>
          )}
        </span>
        <span className="flex items-center gap-3">
          {rows?.length ? <span className="text-xs font-normal text-ink-400">{rows.length} check{rows.length === 1 ? '' : 's'}</span> : null}
          {rows?.length ? (
            <button
              type="button"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); navigate(`/admissions/${admissionId}/partograph`); }}
              className="text-xs font-medium text-primary-700 hover:underline"
            >
              Print
            </button>
          ) : null}
        </span>
      </summary>
      <p className="text-xs text-ink-500 mt-1 mb-4">
        Cervical progress against the alert (amber) and action (red) lines, with the baby's heartbeat below.
      </p>

      {!rows ? (
        <p className="text-sm text-ink-500 py-4 text-center">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-ink-500 py-4 text-center">No labor checks yet — add them in the Labor chart above.</p>
      ) : !chart ? null : (
        <div className="space-y-4">
          {/* Cervical dilation graph */}
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Cervical dilation partograph">
            {/* cm grid */}
            {chart.cmTicks.map((cm) => (
              <g key={cm}>
                <line x1={PAD.l} x2={W - PAD.r} y1={chart.y(cm)} y2={chart.y(cm)} stroke={cm === 4 ? '#f59e0b' : '#e7e5e4'} strokeWidth={cm === 4 ? 1.5 : 1} strokeDasharray={cm === 4 ? '5 4' : undefined} />
                <text x={PAD.l - 6} y={chart.y(cm) + 4} textAnchor="end" fontSize="10" fill="#78716c">{cm}</text>
              </g>
            ))}
            {/* hour grid */}
            {chart.hourTicks.map((h) => (
              <g key={h}>
                <line x1={chart.x(h)} x2={chart.x(h)} y1={PAD.t} y2={H - PAD.b} stroke="#f5f5f4" />
                <text x={chart.x(h)} y={H - 8} textAnchor="middle" fontSize="10" fill="#78716c">{h}h</text>
              </g>
            ))}
            {/* action line (red-ish) then alert line (amber) */}
            {(() => {
              const x1 = chart.x(chart.anchorHour);
              const x2 = W - PAD.r;
              const alertTop = chart.alertY(chart.maxHour);
              const actionTop = chart.actionY(chart.maxHour);
              return (
                <g>
                  <line x1={x1} y1={chart.y(Math.max(0, Math.min(10, chart.actionY(chart.anchorHour))))} x2={x2} y2={chart.y(Math.max(0, Math.min(10, actionTop)))} stroke="#fca5a5" strokeWidth="1.5" strokeDasharray="6 4" />
                  <line x1={x1} y1={chart.y(Math.max(0, Math.min(10, chart.alertY(chart.anchorHour))))} x2={x2} y2={chart.y(Math.max(0, Math.min(10, alertTop)))} stroke="#fbbf24" strokeWidth="1.5" />
                </g>
              );
            })()}
            {/* plotted checks */}
            {chart.cervixPts.map((p, i) => (
              <g key={i}>
                <line x1={p.x - 5} y1={p.y - 5} x2={p.x + 5} y2={p.y + 5} stroke={ZONE_COLOR[p.zone]} strokeWidth="2.5" />
                <line x1={p.x - 5} y1={p.y + 5} x2={p.x + 5} y2={p.y - 5} stroke={ZONE_COLOR[p.zone]} strokeWidth="2.5" />
                <title>{`${p.cervix} cm · ${timeOf(p.at)}${p.by ? ` · ${p.by}` : ''}`}</title>
              </g>
            ))}
          </svg>

          {/* FHR strip */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-500 mb-1">Baby's heartbeat (per min)</p>
            <svg viewBox={`0 0 ${W} 90`} className="w-full h-auto" role="img" aria-label="Fetal heart rate">
              <rect x={PAD.l} y={PAD.t + ((200 - FHR_MAX) / 140) * 70} width={PW} height={((FHR_MAX - FHR_MIN) / 140) * 70} fill="#d1fae5" />
              {[60, 110, 160, 200].map((bpm) => (
                <g key={bpm}>
                  <line x1={PAD.l} x2={W - PAD.r} y1={PAD.t + ((200 - bpm) / 140) * 70} y2={PAD.t + ((200 - bpm) / 140) * 70} stroke="#e7e5e4" />
                  <text x={PAD.l - 6} y={PAD.t + ((200 - bpm) / 140) * 70 + 3} textAnchor="end" fontSize="9" fill="#78716c">{bpm}</text>
                </g>
              ))}
              {chart.fhrPts.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r="3.5" fill={p.bad ? '#dc2626' : '#059669'}>
                  <title>{`${p.fhr} bpm · ${timeOf(p.at)}`}</title>
                </circle>
              ))}
            </svg>
            <p className="text-[11px] text-ink-400">Green band = normal {FHR_MIN}–{FHR_MAX}. Red dots are outside it.</p>
          </div>

          {/* Latest check summary */}
          {latest && (
            <div className="rounded-lg border border-ink-200 bg-ink-50/60 px-3 py-2.5 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <span className="text-ink-500">Latest check · {formatDateTime(latest.at)}{latest.by ? ` · ${latest.by}` : ''}</span>
              {[
                latest.cervix != null && `Cervix ${latest.cervix} cm`,
                latest.station && `Station ${latest.station}`,
                latest.fhr != null && `FHR ${latest.fhr}`,
                latest.contractionFreq != null && `${latest.contractionFreq}/10min${latest.contractionSecs ? ` × ${latest.contractionSecs}s` : ''}`,
                latest.membranes && `Water: ${latest.membranes.replace(/_/g, ' ')}`,
                latest.bpS != null && `BP ${latest.bpS}/${latest.bpD ?? '—'}`,
                latest.pulse != null && `Pulse ${latest.pulse}`,
                latest.temp != null && `Temp ${latest.temp}`,
                latest.spo2 != null && `SpO2 ${latest.spo2}`
              ].filter(Boolean).map((s) => (
                <span key={s} className="text-ink-800 font-medium">{s}</span>
              ))}
            </div>
          )}
        </div>
      )}
    </details>
  );
}
