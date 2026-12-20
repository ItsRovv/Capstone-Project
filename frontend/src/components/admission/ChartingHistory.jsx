import { useCallback, useEffect, useState } from 'react';
import { Card } from '../UI/Card';
import { Button } from '../UI/Button';
import { Modal } from '../UI/Modal';
import { Textarea } from '../UI/Input';
import { Spinner } from '../UI/Spinner';
import { useToast } from '../UI/Toast';
import { admissionService } from '../../services/admissionService';
import { apiError } from '../../services/api';
import { formatDay } from '../../lib/admission';
import { readFormDraft, writeFormDraft, clearFormDraft } from '../../hooks/useFormDraft';

// Shared pieces for the merged charting feed (notes + vitals + labor + items),
// used by both Monitoring (all admissions) and the admission's Charting step.

export const KIND_META = {
  note: { label: 'Note', cls: 'bg-violet-100 text-violet-800' },
  vitals: { label: 'Vitals', cls: 'bg-sky-100 text-sky-800' },
  labor: { label: 'Labor chart', cls: 'bg-amber-100 text-amber-800' },
  item: { label: 'Items used', cls: 'bg-emerald-100 text-emerald-800' }
};

export const feedSummary = (r) => {
  if (r.kind === 'note') return r.description || '';
  if (r.kind === 'vitals') {
    const parts = [];
    if (r.bp_systolic != null || r.bp_diastolic != null) parts.push(`BP ${r.bp_systolic ?? '—'}/${r.bp_diastolic ?? '—'}`);
    if (r.pulse != null) parts.push(`HR ${r.pulse}`);
    if (r.temperature != null) parts.push(`Temp ${r.temperature}°C`);
    if (r.resp_rate != null) parts.push(`RR ${r.resp_rate}`);
    if (r.spo2 != null) parts.push(`SpO2 ${r.spo2}%`);
    if (r.fetal_heart_rate != null) parts.push(`FHR ${r.fetal_heart_rate}`);
    for (const [k, label] of [['bleeding', 'Bleeding'], ['uterus', 'Uterus'], ['perineum', 'Perineum']]) {
      if (r[k]) parts.push(`${label}: ${r[k]}`);
    }
    if (r.bladder) parts.push(`Bladder: ${({ voided: 'passed urine', not_yet: 'not yet', catheter: 'catheter' })[r.bladder] || r.bladder}`);
    return parts.join(' · ') || '—';
  }
  if (r.kind === 'labor') {
    const parts = [];
    if (r.contraction_freq || r.contraction_secs) parts.push(`Contractions ${r.contraction_freq || '—'}/${r.contraction_secs || '—'}`);
    else if (r.contractions) parts.push(`Contractions: ${r.contractions}`);
    if (r.cervix_cm) parts.push(`${r.cervix_cm} cm`);
    if (r.station) parts.push(`Station ${r.station}`);
    if (r.fetal_heart_rate) parts.push(`FHR ${r.fetal_heart_rate}`);
    if (r.membranes) parts.push(`Membranes: ${r.membranes}`);
    const ie = [
      r.ie_effacement ? `Effaced ${r.ie_effacement}%` : null,
      r.ie_presentation ? `Presentation: ${r.ie_presentation}` : null,
      r.ie_bleeding && r.ie_bleeding !== 'none' ? `Bleeding: ${r.ie_bleeding}` : null
    ].filter(Boolean);
    if (ie.length) parts.push(`IE: ${ie.join(', ')}`);
    return parts.join(' · ') || '—';
  }
  const qty = r.quantity != null ? ` ×${r.quantity}${r.unit ? ` ${r.unit}` : ''}` : '';
  return `${r.label || 'Item'}${qty}${r.voided_at ? ' (voided)' : ''}`;
};

// Same ink colours as the paper sheet: blue morning, black afternoon, red evening.
export const SHIFT_STYLE = {
  morning: { text: 'text-blue-700', label: 'Morning shift (6 AM - 12 PM)', word: 'Morning' },
  afternoon: { text: 'text-ink-900', label: 'Afternoon shift (12 PM - 6 PM)', word: 'Afternoon' },
  evening: { text: 'text-red-700', label: 'Evening shift (6 PM - 6 AM)', word: 'Evening' }
};

const timeOf = (d) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export { timeOf };

const Field = ({ label, value }) => (
  <div className="rounded-lg border border-ink-200 px-3 py-2">
    <p className="text-xs font-semibold text-ink-500 uppercase tracking-wide">{label}</p>
    <p className="font-medium text-ink-900 capitalize">{value ?? '—'}</p>
  </div>
);

// The "view more details" body for one feed row, shared by Monitoring and the
// admission charting log.
export function EntryDetails({ row }) {
  if (row.kind === 'note') {
    return (
      <div className="space-y-3">
        <div>
          <p className="text-xs font-semibold text-ink-500 uppercase tracking-wide mb-1">Note</p>
          <div className="rounded-lg border border-ink-200 bg-ink-50/50 px-4 py-3 text-sm text-ink-800 whitespace-pre-wrap">
            {row.description || '—'}
          </div>
        </div>
        {row.original_description && (
          <div>
            <p className="text-xs font-semibold text-ink-500 uppercase tracking-wide mb-1">Original (before correction)</p>
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-ink-800 whitespace-pre-wrap">
              {row.original_description}
            </div>
          </div>
        )}
        {row.correction_reason && (
          <p className="text-xs text-amber-700">Corrected — reason: {row.correction_reason}</p>
        )}
      </div>
    );
  }
  if (row.kind === 'vitals') {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
        <Field label="Phase" value={row.phase} />
        <Field label="BP (systolic)" value={row.bp_systolic} />
        <Field label="BP (diastolic)" value={row.bp_diastolic} />
        <Field label="Pulse" value={row.pulse} />
        <Field label="Respiratory rate" value={row.resp_rate} />
        <Field label="Temperature" value={row.temperature != null ? `${row.temperature} °C` : null} />
        <Field label="SpO2" value={row.spo2 != null ? `${row.spo2} %` : null} />
        <Field label="Fetal heart rate" value={row.fetal_heart_rate} />
        <Field label="Bleeding" value={row.bleeding} />
        <Field label="Uterus" value={row.uterus} />
        <Field label="Perineum" value={row.perineum} />
        <Field label="Bladder" value={row.bladder === 'voided' ? 'Passed urine' : row.bladder === 'not_yet' ? 'Not yet' : row.bladder === 'catheter' ? 'Catheter' : row.bladder} />
      </div>
    );
  }
  if (row.kind === 'labor') {
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
          <Field label="Contractions" value={row.contractions} />
          <Field label="Frequency" value={row.contraction_freq} />
          <Field label="Duration (secs)" value={row.contraction_secs} />
          <Field label="Cervix (cm)" value={row.cervix_cm} />
          <Field label="Station" value={row.station} />
          <Field label="Fetal heart rate" value={row.fetal_heart_rate} />
          <Field label="Membranes" value={row.membranes} />
          <Field label="Effacement" value={row.ie_effacement != null && row.ie_effacement !== '' ? `${row.ie_effacement}%` : null} />
          <Field label="Presentation" value={row.ie_presentation} />
          <Field label="Bleeding (IE)" value={row.ie_bleeding} />
        </div>
        {row.notes && (
          <div>
            <p className="text-xs font-semibold text-ink-500 uppercase tracking-wide mb-1">Notes</p>
            <div className="rounded-lg border border-ink-200 bg-ink-50/50 px-4 py-3 text-sm text-ink-800 whitespace-pre-wrap">
              {row.notes}
            </div>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
      <Field label="Item" value={row.label} />
      <Field label="Quantity" value={row.quantity != null ? `${row.quantity}${row.unit ? ` ${row.unit}` : ''}` : null} />
      <Field label="Unit price" value={row.unit_price != null ? `₱${Number(row.unit_price).toFixed(2)}` : null} />
      <Field label="Used for" value={row.used_for} />
      <Field label="Unlisted" value={row.unlisted ? 'Yes' : 'No'} />
      <Field label="Voided" value={row.voided_at ? `Yes — ${formatDay(row.voided_at)} ${timeOf(row.voided_at)}` : 'No'} />
      {row.note && (
        <div className="col-span-2 sm:col-span-3">
          <p className="text-xs font-semibold text-ink-500 uppercase tracking-wide mb-1">Note</p>
          <div className="rounded-lg border border-ink-200 bg-ink-50/50 px-4 py-3 text-sm text-ink-800 whitespace-pre-wrap">
            {row.note}
          </div>
        </div>
      )}
      {row.void_reason && (
        <p className="col-span-2 sm:col-span-3 text-xs text-red-700">Void reason: {row.void_reason}</p>
      )}
    </div>
  );
}

// The bottom-of-step charting log: every note, vital, labor entry and item used
// on this stay, newest first, in the paper sheet's Date/Time/Shift/… layout.
export function ChartingHistoryCard({ admissionId, isAdmin, refreshKey }) {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [correcting, setCorrecting] = useState(null); // { description, reason }
  const [saving, setSaving] = useState(false);

  // A half-written correction survives refresh — keyed per note.
  const correctKey = viewing ? `adm:${admissionId}:note-correct:${viewing.id}` : null;
  function openCorrection() {
    setCorrecting(readFormDraft(correctKey) ?? { description: viewing.description || '', reason: '' });
  }
  function updateCorrection(patch) {
    setCorrecting((c) => {
      const next = { ...c, ...patch };
      if (correctKey) writeFormDraft(correctKey, next);
      return next;
    });
  }
  function closeDetails() {
    if (correctKey) clearFormDraft(correctKey);
    setViewing(null);
    setCorrecting(null);
  }

  const load = useCallback(async (silent = false) => {
    if (!silent) setRows(null);
    try {
      setRows(await admissionService.charting(admissionId));
    } catch (err) {
      if (!silent) toast.error(apiError(err, 'Could not load the charting history'));
      else setRows([]);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admissionId]);

  // refreshKey changes on the page's silent poll, keeping the log live.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(true); }, [admissionId, refreshKey]);

  async function saveCorrection() {
    if (!correcting?.description.trim() || correcting.reason.trim().length < 3) return;
    setSaving(true);
    try {
      await admissionService.correctNote(admissionId, viewing.id, correcting.description.trim(), correcting.reason.trim());
      if (correctKey) clearFormDraft(correctKey);
      setCorrecting(null);
      setViewing(null);
      toast.success('Note corrected');
      await load(true);
    } catch (err) {
      toast.error(apiError(err, 'Could not correct the note'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <h3 className="text-base sm:text-lg font-semibold text-ink-900">Charting history</h3>
      <p className="text-sm text-ink-500 mb-4">Everything charted on this stay — notes, vital signs, the labor chart and items used — newest first.</p>

      {!rows ? (
        <div className="flex justify-center py-6"><Spinner /></div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-ink-500 py-4 text-center">Nothing charted yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-ink-200">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-ink-600 text-xs uppercase tracking-wider">
              <tr>
                <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">Date</th>
                <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">Time</th>
                <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">Shift</th>
                <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">Type</th>
                <th className="text-left px-3 py-2.5 font-semibold">Description</th>
                <th className="text-left px-3 py-2.5 font-semibold whitespace-nowrap">By</th>
                <th className="text-right px-3 py-2.5 font-semibold w-20"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {rows.map((r) => {
                const shift = SHIFT_STYLE[r.shift] || SHIFT_STYLE.afternoon;
                return (
                  <tr key={`${r.kind}-${r.id}`} className="text-ink-900 align-top" title={shift.label}>
                    <td className="px-3 py-2.5 whitespace-nowrap">{formatDay(r.at)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{timeOf(r.at)}</td>
                    <td className={`px-3 py-2.5 whitespace-nowrap text-xs font-semibold ${shift.text}`}>{shift.word}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${KIND_META[r.kind]?.cls || 'bg-ink-100 text-ink-600'}`}>
                        {KIND_META[r.kind]?.label || r.kind}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 break-words">
                      <p className="line-clamp-2 whitespace-pre-wrap">{feedSummary(r)}</p>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-semibold" title={r.author_name || ''}>
                      {r.initials || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <Button variant="secondary" size="sm" onClick={() => { setViewing(r); setCorrecting(null); }}>View more</Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-ink-500 mt-3">The Shift column repeats the colour in words, so it still reads in print.</p>

      <Modal open={!!viewing} onClose={closeDetails} title={viewing ? `${KIND_META[viewing.kind]?.label || 'Charting'} details` : 'Details'} size="lg">
        {viewing && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm">
              <div>
                <p className="text-xs font-semibold text-ink-500 uppercase tracking-wide">Recorded by</p>
                <p className="font-medium text-ink-900">{viewing.author_name || '—'}</p>
                <p className="text-xs text-ink-500 capitalize">{viewing.author_role || '—'}</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-ink-500 uppercase tracking-wide">Date & time</p>
                <p className="font-medium text-ink-900">{formatDay(viewing.at)} {timeOf(viewing.at)}</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-ink-500 uppercase tracking-wide">Shift</p>
                <p className={`font-medium ${(SHIFT_STYLE[viewing.shift] || SHIFT_STYLE.afternoon).text}`}>{(SHIFT_STYLE[viewing.shift] || SHIFT_STYLE.afternoon).word}</p>
              </div>
            </div>
            <EntryDetails row={viewing} />
            {viewing.kind === 'note' && isAdmin && !correcting && (
              <div className="flex justify-end">
                <Button variant="secondary" size="sm" onClick={openCorrection}>Correct note</Button>
              </div>
            )}
            {viewing.kind === 'note' && correcting && (
              <div className="space-y-2 rounded-lg border border-ink-200 p-3">
                <Textarea label="Corrected note" rows={3} value={correcting.description} onChange={(e) => updateCorrection({ description: e.target.value })} />
                <Textarea label="Reason for the correction" rows={2} value={correcting.reason} onChange={(e) => updateCorrection({ reason: e.target.value })} />
                <div className="flex gap-2 justify-end">
                  <Button size="sm" variant="ghost" onClick={() => { if (correctKey) clearFormDraft(correctKey); setCorrecting(null); }}>Cancel</Button>
                  <Button size="sm" onClick={saveCorrection} loading={saving} disabled={correcting.reason.trim().length < 3}>Save correction</Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </Card>
  );
}

// ── Merged maternal chart ─────────────────────────────────────────────────
// ONE table for the whole stay: every labor entry and every vitals reading in
// a single chronological record — the digital version of the paper partograph
// where each check row holds both the mother's observations and the labor
// findings. Replaces the two separate vitals/labor tables.

const VITAL_PHASES = { admission: 'Admission', labor: 'Labor', postpartum: 'Postpartum' };
const MEMBRANE_LABELS = {
  intact: 'Intact', ruptured_clear: 'Ruptured, clear', ruptured_meconium: 'Ruptured, meconium',
  ruptured_bloody: 'Ruptured, bloody', ruptured: 'Ruptured', unknown: 'Not known'
};
const IE_EFF = { '0': '0%', '20': '20%', '40': '40%', '60': '60%', '80': '80%', '100': '100%' };
const IE_PRES = { cephalic: 'Cephalic', breech: 'Breech', transverse: 'Transverse', unknown: 'Undetermined' };
const IE_BLD = { none: 'No bleeding', light: 'Light bleeding', moderate: 'Moderate bleeding', heavy: 'Heavy bleeding' };
const POSTPARTUM_LABELS = {
  bleeding: { none: 'No bleeding', light: 'Light bleeding', moderate: 'Moderate bleeding', heavy: 'Heavy bleeding' },
  bladder: { voided: 'Passed urine', not_yet: 'Urine not yet', catheter: 'Catheter' }
};

const motherVitals = (r) => [
  r.bp_systolic != null || r.bp_diastolic != null ? `BP ${r.bp_systolic ?? '—'}/${r.bp_diastolic ?? '—'}` : null,
  r.pulse != null ? `P ${r.pulse}` : null,
  r.resp_rate != null ? `RR ${r.resp_rate}` : null,
  r.temperature != null ? `T ${r.temperature}°` : null,
  r.spo2 != null ? `SpO2 ${r.spo2}%` : null
].filter(Boolean).join(' · ');

function normalizeChartRow(r) {
  const at = r.at || r.occurred_at || r.recorded_at;
  const by = r.recorded_by_name || r.author_name || '—';
  if (r.kind === 'vitals') {
    const pp = [
      r.bleeding ? POSTPARTUM_LABELS.bleeding[r.bleeding] : null,
      r.uterus ? `Uterus ${r.uterus}` : null,
      r.perineum ? `Perineum ${r.perineum}` : null,
      r.bladder ? POSTPARTUM_LABELS.bladder[r.bladder] : null
    ].filter(Boolean).join(', ');
    return {
      key: `v${r.id}`, at,
      type: VITAL_PHASES[r.phase] || 'Vitals',
      labor: '', baby: r.fetal_heart_rate != null ? `${r.fetal_heart_rate}` : '',
      mother: motherVitals(r), water: '', ie: '', postpartum: pp,
      notes: '', by
    };
  }
  // labor entry — carries its own maternal vitals + internal exam
  const labor = [
    r.contraction_freq != null ? `${r.contraction_freq}/10min` : null,
    r.contraction_secs != null ? `${r.contraction_secs}s` : null,
    r.cervix_cm != null ? `${r.cervix_cm}cm` : null,
    r.station ? `Stn ${r.station}` : null
  ].filter(Boolean).join(' · ');
  const water = [
    r.membranes && r.membranes !== 'not_checked' ? (MEMBRANE_LABELS[r.membranes] || r.membranes) : null
  ].filter(Boolean).join(' ');
  const ie = [
    r.ie_effacement ? `Eff ${IE_EFF[r.ie_effacement] || r.ie_effacement}` : null,
    r.ie_presentation ? IE_PRES[r.ie_presentation] || r.ie_presentation : null,
    r.ie_bleeding && r.ie_bleeding !== 'none' ? (IE_BLD[r.ie_bleeding] || r.ie_bleeding) : null
  ].filter(Boolean).join(' · ');
  return {
    key: `l${r.id}`, at,
    type: 'Labor',
    labor: labor || (r.contractions || ''),
    baby: r.fetal_heart_rate != null ? `${r.fetal_heart_rate}` : '',
    mother: motherVitals(r), water, ie,
    postpartum: '', notes: r.notes || '', by,
    enteredAt: r.recorded_at || r.at, fhr: r.fetal_heart_rate
  };
}

export function MaternalChart({ admissionId, refreshKey }) {
  const [rows, setRows] = useState(null);

  const load = useCallback(async () => {
    try {
      // The unified charting feed already merges vitals, labor entries, notes
      // and items — one call, one chronological stream.
      setRows(await admissionService.charting(admissionId));
    } catch {
      setRows([]);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admissionId]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [admissionId, refreshKey]);

  if (!rows) return null;
  const chart = rows
    .filter((r) => r.kind === 'vitals' || r.kind === 'labor')
    .map(normalizeChartRow)
    .sort((a, b) => new Date(b.at) - new Date(a.at));

  // "Latest recorded" glance, folded into this card: the newest check plus
  // what was already given — the midwife reads it before adding anything.
  const latestCheck = rows.find((r) => r.kind === 'vitals' || r.kind === 'labor') || null;
  const checkRow = latestCheck ? normalizeChartRow(latestCheck) : null;
  const itemRows = rows.filter((r) => r.kind === 'item');
  const meds = itemRows.filter((r) => r.med_dose || r.med_route || r.category === 'medicine' || r.category === 'antibiotic');
  const checkStats = checkRow ? [
    checkRow.labor && { label: 'Labor', value: checkRow.labor },
    checkRow.baby && { label: 'Baby', value: checkRow.baby },
    checkRow.mother && { label: 'Mother', value: checkRow.mother },
    (checkRow.water || checkRow.ie) && { label: 'Water · Exam', value: [checkRow.water, checkRow.ie].filter(Boolean).join(' · ') },
    checkRow.postpartum && { label: 'Postpartum', value: checkRow.postpartum }
  ].filter(Boolean) : [];
  const medText = meds.length
    ? meds.slice(0, 3).map((m) => `${m.label}${m.quantity ? ` ×${m.quantity}` : ''}${m.med_dose ? ` (${m.med_dose}${m.med_route ? ` ${m.med_route}` : ''})` : ''}`).join(', ') + (meds.length > 3 ? ` +${meds.length - 3} more` : '')
    : null;

  return (
    <Card>
      <h3 className="text-base sm:text-lg font-semibold text-ink-900">Maternal chart</h3>
      <p className="text-xs text-ink-500 mt-0.5 mb-3">Every check on this stay — labor progress and the mother's vitals in one record, newest first.</p>
      {(checkRow || itemRows.length > 0) && (
        <div className="rounded-2xl border border-sky-200/80 bg-gradient-to-br from-sky-50 to-white px-4 py-3.5 mb-4">
          <div className="flex items-center gap-2 mb-3">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-60" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-sky-500" />
            </span>
            <p className="text-[11px] font-bold text-sky-800 uppercase tracking-widest">Latest recorded</p>
            <p className="text-[11px] text-sky-600/80">— check before giving anything again</p>
          </div>
          <div className={`grid gap-3 ${checkRow && itemRows.length > 0 ? 'sm:grid-cols-2' : ''}`}>
            {checkRow && (
              <div className="rounded-xl border border-sky-100 bg-white/90 shadow-sm px-4 py-3">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-[11px] font-bold text-ink-500 uppercase tracking-wider">Last check</p>
                  <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${checkRow.type === 'Labor' ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>{checkRow.type}</span>
                </div>
                {checkStats.length > 0 ? (
                  <dl className="flex flex-wrap gap-x-6 gap-y-1.5">
                    {checkStats.map((s) => (
                      <div key={s.label} className="flex items-baseline gap-2">
                        <dt className="text-[11px] font-semibold text-ink-400 uppercase tracking-wide w-20 flex-shrink-0">{s.label}</dt>
                        <dd className="text-xs font-medium text-ink-800 leading-snug">{s.value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="text-xs text-ink-500">—</p>
                )}
                <p className="mt-2 pt-2 border-t border-ink-100 text-[11px] text-ink-400">{formatDay(checkRow.at)} {timeOf(checkRow.at)}</p>
              </div>
            )}
            {itemRows.length > 0 && (
              <div className="rounded-xl border border-emerald-100 bg-white/90 shadow-sm px-4 py-3">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-[11px] font-bold text-ink-500 uppercase tracking-wider">Items &amp; meds given</p>
                  <span className="text-lg font-bold text-emerald-700 leading-none">{itemRows.length}</span>
                </div>
                {medText ? (
                  <p className="text-xs font-medium text-ink-800 leading-snug">{medText}</p>
                ) : (
                  <p className="text-xs text-ink-500">{itemRows.length} item{itemRows.length === 1 ? '' : 's'} recorded — no medications flagged</p>
                )}
                <p className="mt-2 pt-2 border-t border-ink-100 text-[11px] text-ink-400">{formatDay(itemRows[0].at)} {timeOf(itemRows[0].at)}</p>
              </div>
            )}
          </div>
        </div>
      )}
      {chart.length === 0 ? (
        rows.length === 0 && <p className="text-sm text-ink-500 py-4 text-center">No entries yet — record the first check from the logbook below.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-ink-200">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-ink-600 text-xs uppercase tracking-wider">
              <tr>
                <th className="text-left px-3 py-2.5 font-semibold">When</th>
                <th className="text-left px-3 py-2.5 font-semibold">Check</th>
                <th className="text-left px-3 py-2.5 font-semibold">Labor</th>
                <th className="px-3 py-2.5 font-semibold">Baby</th>
                <th className="text-left px-3 py-2.5 font-semibold">Mother</th>
                <th className="text-left px-3 py-2.5 font-semibold">Water bag · Exam</th>
                <th className="text-left px-3 py-2.5 font-semibold">Postpartum</th>
                <th className="text-left px-3 py-2.5 font-semibold">Notes</th>
                <th className="text-left px-3 py-2.5 font-semibold">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {chart.map((r) => (
                <tr key={r.key}>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {formatDay(r.at)} · {timeOf(r.at)}
                    {r.enteredAt && Math.abs(new Date(r.enteredAt) - new Date(r.at)) > 5 * 60000 && (
                      <span className="block text-xs text-ink-400">Entered {timeOf(r.enteredAt)}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${r.type === 'Labor' ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>{r.type}</span>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{r.labor || '—'}</td>
                  <td className={`px-3 py-2.5 text-center whitespace-nowrap ${r.fhr != null && (r.fhr < 110 || r.fhr > 160) ? 'bg-red-100 text-red-800 font-semibold' : ''}`}>{r.baby || '—'}</td>
                  <td className="px-3 py-2.5 text-xs text-ink-700">{r.mother || '—'}</td>
                  <td className="px-3 py-2.5 text-xs text-ink-700">{[r.water, r.ie].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="px-3 py-2.5 text-xs text-ink-700">{r.postpartum || '—'}</td>
                  <td className="px-3 py-2.5 text-xs whitespace-pre-line break-words max-w-[220px]">{r.notes || '—'}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-ink-600 text-xs">{r.by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
