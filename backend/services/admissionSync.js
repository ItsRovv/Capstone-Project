const db = require('../config/db');
const PregnancyTrackingForm = require('../models/PregnancyTrackingForm');
const Pregnancy = require('../models/Pregnancy');
const { decryptObject } = require('../utils/encryption');

// The tracking form screen stores each month under "October 2026" — in Manila time.
function trackingKey(date) {
  return new Date(date).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'Asia/Manila' });
}

const manilaDate = (date) => new Date(date).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

const parseHistory = (raw) => {
  let h = raw;
  if (typeof h === 'string') { try { h = JSON.parse(h); } catch { h = []; } }
  return Array.isArray(h) ? h : [];
};

const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const nameTokens = (s) => new Set(normName(s).split(' ').filter(Boolean));
const sharesNameToken = (a, b) => {
  const ta = nameTokens(a), tb = nameTokens(b);
  for (const t of ta) if (tb.has(t)) return true;
  return false;
};

// Builds the obstetric-history row for a recorded delivery.
function deliveryHistoryRow(admission, delivery) {
  const babies = Array.isArray(delivery.newborns) ? delivery.newborns : [];
  const deliveredAt = delivery.delivered_at ? new Date(delivery.delivered_at) : new Date();
  const allStillborn = babies.length > 0 && babies.every((b) => b.birth_status === 'stillbirth');
  return {
    delivery_date: manilaDate(deliveredAt),
    // This clinic only records vaginal deliveries — N covers NSD/assisted/referred.
    delivery_type: 'N',
    birth_outcome: allStillborn ? 'S' : 'A',
    children_count: babies.length >= 3 ? 'M' : babies.length === 2 ? 'T' : 'S',
    baby_name: babies.map((b) => String(b.name || '').trim()).filter(Boolean).join(' & '),
    place_of_birth: 'JLMC Lying-In Clinic',
    source_admission_id: admission.id
  };
}

// Appends (or refreshes) the delivery outcome in the mother's obstetric history
// so her G/P counts stay correct without staff re-typing the row. The row is
// stamped with source_admission_id so re-saving a delivery updates it instead
// of duplicating, and staff-entered clinical flags (PIH, preeclampsia, bleeding)
// survive because they are keys this writer never touches.
async function appendDeliveryToHistory(admission, delivery) {
  if (!admission.pregnancy_id) return;
  const preg = await Pregnancy.findById(admission.pregnancy_id);
  if (!preg) return;
  // Never write into another patient's pregnancy record.
  if (Number(preg.patient_id) !== Number(admission.patient_id)) return;
  const history = parseHistory(preg.pregnancy_history);
  const row = deliveryHistoryRow(admission, delivery);

  // Re-save of the same delivery: refresh the auto row in place.
  const ownIdx = history.findIndex((h) => Number(h?.source_admission_id) === Number(admission.id));
  if (ownIdx >= 0) {
    history[ownIdx] = { ...history[ownIdx], ...row };
    await Pregnancy.updateHistory(admission.pregnancy_id, history);
    return;
  }

  // Staff may have hand-entered this birth before the delivery was recorded.
  // Claim that row (stamp it, fill only its blank fields) instead of adding a
  // duplicate. Match on delivery date ±3 days plus a shared name token when
  // both sides name the baby.
  const rowTime = new Date(row.delivery_date).getTime();
  const manualIdx = history.findIndex((h) => {
    if (h?.source_admission_id || !h?.delivery_date) return false;
    if (Math.abs(new Date(h.delivery_date).getTime() - rowTime) > 3 * 86400000) return false;
    const hName = String(h.baby_name || '').trim();
    const rName = String(row.baby_name || '').trim();
    if (hName && rName && !sharesNameToken(hName, rName)) return false;
    return true;
  });
  if (manualIdx >= 0) {
    const existing = { ...history[manualIdx] };
    for (const [k, v] of Object.entries(row)) {
      if (k === 'source_admission_id' || existing[k] === '' || existing[k] == null) existing[k] = v;
    }
    history[manualIdx] = existing;
    await Pregnancy.updateHistory(admission.pregnancy_id, history);
    return;
  }

  history.push(row);
  await Pregnancy.updateHistory(admission.pregnancy_id, history);
}

// Best-effort: callers must not fail an admission because syncing failed.
async function onDelivered(admission, delivery) {
  let pregnancyId = admission.pregnancy_id ? Number(admission.pregnancy_id) : null;
  if (!pregnancyId && admission.patient_id) {
    // Walk-in delivery with no pregnancy record — create/link one so the
    // outcome still lands in obstetric history instead of being lost.
    pregnancyId = await ensurePregnancyForDelivery(admission.patient_id, 'JLMC Lying-In Clinic', 'delivery').catch(() => null);
    if (!pregnancyId) {
      const existing = await Pregnancy.findByPatientId(admission.patient_id).catch(() => []);
      const INACTIVE = new Set(['delivered', 'discharged', 'completed']);
      const active = (existing || []).find((p) => !INACTIVE.has(String(p.status || '').toLowerCase()));
      pregnancyId = (active || (existing || [])[0])?.id || null;
    }
  }
  if (pregnancyId) {
    await db.execute(
      "UPDATE pregnancies SET status = 'Completed' WHERE id = ? AND status IS DISTINCT FROM 'Completed'",
      [pregnancyId]
    );
    await appendDeliveryToHistory({ ...admission, pregnancy_id: pregnancyId }, delivery);
  }
  const key = trackingKey(delivery.delivered_at || new Date());
  const form = await PregnancyTrackingForm.findByMonthYear(key);
  if (!form || !form.rows) return;
  const rows = Array.isArray(form.rows) ? form.rows : JSON.parse(form.rows);
  const idx = rows.findIndex((r) => Number(r.patient_id) === Number(admission.patient_id));
  if (idx < 0) return;
  rows[idx] = { ...rows[idx], deliveryDate: new Date(delivery.delivered_at || Date.now()).toISOString().slice(0, 10), status: 'Completed' };
  await PregnancyTrackingForm.update(key, rows);
}

// A newborn stay discharged as "Passed away" means the baby was born alive and
// died during the stay — obstetric history keeps birth_outcome 'A' but gets a
// remarks note so the death isn't invisible on the mother's record.
async function onNewbornDied(stayAdmission, discharge) {
  const [links] = await db.execute(
    `SELECT n.id AS newborn_id, n.name AS newborn_name,
            d.admission_id AS mother_admission_id, a.pregnancy_id, a.patient_id AS mother_patient_id
     FROM newborns n
     JOIN deliveries d ON d.id = n.delivery_id
     JOIN admissions a ON a.id = d.admission_id
     WHERE n.stay_admission_id = ?`,
    [Number(stayAdmission.id)]
  );
  const link = links[0];
  if (!link?.pregnancy_id) return;
  const preg = await Pregnancy.findById(link.pregnancy_id);
  if (!preg || Number(preg.patient_id) !== Number(link.mother_patient_id)) return;
  const history = parseHistory(preg.pregnancy_history);

  const babyName = decryptObject({ name: link.newborn_name }, ['name']).name || '';
  const motherAdmissionId = Number(link.mother_admission_id);
  // The auto row is stamped with the mother's admission id; fall back to a
  // baby-name match for rows claimed before stamping existed.
  let idx = history.findIndex((h) => Number(h?.source_admission_id) === motherAdmissionId);
  if (idx < 0 && babyName) {
    idx = history.findIndex((h) => sharesNameToken(String(h?.baby_name || ''), babyName));
  }
  if (idx < 0) return;

  const diedAt = discharge.discharged_at ? new Date(discharge.discharged_at) : new Date();
  const note = `Newborn${babyName ? ` ${babyName}` : ''} died ${manilaDate(diedAt)}`;
  const remarks = history[idx].remarks ? `${history[idx].remarks}; ${note}` : note;
  history[idx] = { ...history[idx], remarks };
  await Pregnancy.updateHistory(link.pregnancy_id, history);
}

// A delivery location was selected in a consultation: make sure the patient has an
// ongoing pregnancy record so she shows up in pregnancy tracking. Returns the new
// pregnancy id, or null when she already had one.
async function ensurePregnancyForDelivery(patientId, deliveryLocation, source = 'consultation') {
  const existing = await Pregnancy.findByPatientId(patientId);
  const INACTIVE = new Set(['delivered', 'discharged', 'completed']);
  if (existing.some((p) => !INACTIVE.has(String(p.status || '').toLowerCase()))) return null;
  return Pregnancy.create(patientId, {
    status: 'Ongoing',
    first_visit_date: new Date().toISOString().slice(0, 10),
    notes: `Added automatically: plans to deliver at ${deliveryLocation} (from ${source}).`
  });
}

module.exports = { onDelivered, onNewbornDied, trackingKey, ensurePregnancyForDelivery };
