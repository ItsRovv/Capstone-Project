// One-off backfill: fill first_visit_date/aog on pregnancies, per-visit AOG in
// prenatal_data, and repair pregnancy tracking rows for the mock patients
// (ids 68-73). Run: node fill-mock-data.js
const db = require('./config/db');
const PregnancyTrackingForm = require('./models/PregnancyTrackingForm');
const { buildTrackingRow } = require('./services/pregnancySyncService');
const Patient = require('./models/Patient');
const Pregnancy = require('./models/Pregnancy');

const PATIENT_IDS = [68, 69, 70, 71, 72, 73];
const RENAMES = { 68: 'Anna Marie Santos', 69: 'Rose Ann Bautista' };

function weeksBetween(fromIso, toIso) {
  const diff = new Date(toIso) - new Date(fromIso);
  if (diff < 0) return null;
  return Math.floor(diff / (7 * 24 * 60 * 60 * 1000));
}

async function main() {
  // 1) Pregnancies: first_visit_date + aog + corrected weeks
  const [pregRows] = await db.execute(
    `SELECT p.*, (SELECT MIN(c.visit_date) FROM consultations c
       WHERE c.patient_id = p.patient_id AND c.consultation_type = 'prenatal') AS first_prenatal
     FROM pregnancies p WHERE p.patient_id IN (${PATIENT_IDS.join(',')})`
  );
  // Delivery dates for completed pregnancies (AOG should be measured at delivery)
  const [delRows] = await db.execute(
    `SELECT a.pregnancy_id, d.delivered_at
     FROM admissions a JOIN deliveries d ON d.admission_id = a.id
     WHERE a.pregnancy_id IN (SELECT id FROM pregnancies WHERE patient_id IN (${PATIENT_IDS.join(',')}))`
  );
  const deliveredAt = {};
  for (const d of delRows) if (!deliveredAt[d.pregnancy_id]) deliveredAt[d.pregnancy_id] = d.delivered_at;

  for (const preg of pregRows) {
    const firstVisit = preg.first_prenatal ? new Date(preg.first_prenatal).toISOString().slice(0, 10) : null;
    const lmp = preg.lmp ? new Date(preg.lmp) : null;
    // Completed pregnancies: AOG at delivery; active: AOG today
    const ref = preg.status === 'Completed' && deliveredAt[preg.id]
      ? new Date(deliveredAt[preg.id])
      : new Date();
    let aog = null, weeks = preg.weeks;
    if (lmp) {
      const w = weeksBetween(lmp.toISOString().slice(0, 10), ref.toISOString().slice(0, 10));
      if (w !== null) { weeks = String(w); aog = `${w} weeks`; }
    }
    await db.execute(
      'UPDATE pregnancies SET first_visit_date = COALESCE(first_visit_date, ?), aog = COALESCE(aog, ?), weeks = ? WHERE id = ?',
      [firstVisit, aog, weeks, preg.id]
    );
    console.log(`pregnancy ${preg.id} (patient ${preg.patient_id}): first_visit=${firstVisit} aog=${aog} weeks=${weeks}`);
  }

  // 2) Consultations: backfill prenatal_data.aog_lmp from each pregnancy's LMP
  const [consults] = await db.execute(
    `SELECT c.id, c.patient_id, c.visit_date, c.prenatal_data, p.lmp
     FROM consultations c JOIN pregnancies p ON p.patient_id = c.patient_id
     WHERE c.patient_id IN (${PATIENT_IDS.join(',')}) AND c.consultation_type = 'prenatal'`
  );
  for (const c of consults) {
    if (!c.lmp) continue;
    const data = typeof c.prenatal_data === 'string' ? JSON.parse(c.prenatal_data || '{}') : (c.prenatal_data || {});
    if (data.aog_lmp) continue;
    const visit = new Date(c.visit_date).toISOString().slice(0, 10);
    const w = weeksBetween(new Date(c.lmp).toISOString().slice(0, 10), visit);
    if (w === null) continue;
    data.aog_lmp = `${w} weeks`;
    await db.execute('UPDATE consultations SET prenatal_data = ? WHERE id = ?', [JSON.stringify(data), c.id]);
    console.log(`consult ${c.id} (patient ${c.patient_id} @ ${visit}): aog_lmp=${w} weeks`);
  }

  // 3) Tracking rows: fix stale names for renamed patients across all months
  const [forms] = await db.execute('SELECT month_year, rows FROM pregnancy_tracking_forms');
  for (const form of forms) {
    let rows = typeof form.rows === 'string' ? JSON.parse(form.rows) : form.rows;
    let dirty = false;
    for (const r of rows) {
      const pid = Number(r.patient_id);
      if (RENAMES[pid] && r.name !== RENAMES[pid]) { r.name = RENAMES[pid]; dirty = true; }
    }
    if (dirty) { await PregnancyTrackingForm.update(form.month_year, rows); console.log(`names fixed in ${form.month_year}`); }
  }

  // 4) Carla (70): she delivered 2026-10-19 but has no October tracking row —
  //    onDelivered only stamps an existing row. Add it with deliveryDate set.
  const OCT = 'October 2026';
  const octForm = await PregnancyTrackingForm.findByMonthYear(OCT);
  const octRows = octForm && octForm.rows
    ? (Array.isArray(octForm.rows) ? octForm.rows : JSON.parse(octForm.rows)) : [];
  if (!octRows.some((r) => Number(r.patient_id) === 70)) {
    const preg = pregRows.find((p) => Number(p.patient_id) === 70);
    const patient = await Patient.findById(70);
    const row = buildTrackingRow({ ...preg, status: 'Completed' }, patient);
    row.deliveryDate = '2026-10-19';
    octRows.push(row);
    await PregnancyTrackingForm.update(OCT, octRows);
    console.log('added October 2026 delivery row for patient 70');
  } else {
    console.log('October 2026 row for patient 70 already exists');
  }

  // 5) Fill any blank patient contact fields with plausible mock data
  const FIXES = {
    70: { contact_number: '0917-555-0142', emergency_contact: 'Ramon Mendoza (husband) — 0918-555-0199', address: 'Blk 12 Lot 4, Maligaya St., Barangay San Jose, Candelaria, Quezon' },
    71: { contact_number: '0920-555-0231', emergency_contact: 'Pedro Ramos (brother) — 0921-555-0287', address: 'House 8, Riverside Subdivision, Barangay Pag-asa, Lucena City' },
    72: { contact_number: '0936-555-0345', emergency_contact: 'Lorna Reyes (sister) — 0937-555-0398', address: 'Lot 22, Maharlika Village, Barangay Mayapa, Tayabas, Quezon' },
    73: { contact_number: '0912-555-0412', emergency_contact: 'Maria Liza Cruz (mother) — 0913-555-0466', address: 'Purok 3, Bagong Silang, Barangay Biga, Candelaria, Quezon' },
  };
  for (const [pid, fix] of Object.entries(FIXES)) {
    const p = await Patient.findById(Number(pid));
    const patch = {};
    for (const [k, v] of Object.entries(fix)) if (!p[k]) patch[k] = v;
    if (Object.keys(patch).length) {
      await db.execute(
        `UPDATE patients SET ${Object.keys(patch).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
        [...Object.values(patch), Number(pid)]
      );
      console.log(`patient ${pid}: filled ${Object.keys(patch).join(', ')}`);
    }
  }

  console.log('done');
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
