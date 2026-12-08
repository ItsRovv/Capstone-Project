const db = require('../config/db');
const PregnancyTrackingForm = require('../models/PregnancyTrackingForm');
const Pregnancy = require('../models/Pregnancy');

// The tracking form screen stores each month under "October 2026" — in Manila time.
function trackingKey(date) {
  return new Date(date).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'Asia/Manila' });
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
  let history = preg.pregnancy_history;
  if (typeof history === 'string') { try { history = JSON.parse(history); } catch { history = []; } }
  if (!Array.isArray(history)) history = [];

  const babies = Array.isArray(delivery.newborns) ? delivery.newborns : [];
  const deliveredAt = delivery.delivered_at ? new Date(delivery.delivered_at) : new Date();
  const allStillborn = babies.length > 0 && babies.every((b) => b.birth_status === 'stillbirth');
  const row = {
    delivery_date: deliveredAt.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }),
    // This clinic only records vaginal deliveries — N covers NSD/assisted/referred.
    delivery_type: 'N',
    birth_outcome: allStillborn ? 'S' : 'A',
    children_count: babies.length >= 3 ? 'M' : babies.length === 2 ? 'T' : 'S',
    baby_name: babies.map((b) => String(b.name || '').trim()).filter(Boolean).join(' & '),
    place_of_birth: 'JLMC Lying-In Clinic',
    source_admission_id: admission.id
  };

  const idx = history.findIndex((h) => Number(h?.source_admission_id) === Number(admission.id));
  if (idx >= 0) history[idx] = { ...history[idx], ...row };
  else history.push(row);
  await Pregnancy.updateHistory(admission.pregnancy_id, history);
}

// Best-effort: callers must not fail an admission because syncing failed.
async function onDelivered(admission, delivery) {
  if (admission.pregnancy_id) {
    await db.execute(
      "UPDATE pregnancies SET status = 'Completed' WHERE id = ? AND status IS DISTINCT FROM 'Completed'",
      [admission.pregnancy_id]
    );
    await appendDeliveryToHistory(admission, delivery);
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

// A delivery location was selected in a consultation: make sure the patient has an
// ongoing pregnancy record so she shows up in pregnancy tracking. Returns the new
// pregnancy id, or null when she already had one.
async function ensurePregnancyForDelivery(patientId, deliveryLocation) {
  const existing = await Pregnancy.findByPatientId(patientId);
  const INACTIVE = new Set(['delivered', 'discharged', 'completed']);
  if (existing.some((p) => !INACTIVE.has(String(p.status || '').toLowerCase()))) return null;
  return Pregnancy.create(patientId, {
    status: 'Ongoing',
    first_visit_date: new Date().toISOString().slice(0, 10),
    notes: `Added automatically: plans to deliver at ${deliveryLocation} (from consultation).`
  });
}

module.exports = { onDelivered, trackingKey, ensurePregnancyForDelivery };
