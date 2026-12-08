const db = require('../config/db');

// Auto-compute BMI (kg/m²) from weight (kg) and height (cm) when both are present.
function computeBmi(weightKg, heightCm) {
  if (!weightKg || !heightCm) return null;
  const heightM = heightCm / 100;
  if (!heightM) return null;
  return Math.round((weightKg / (heightM * heightM)) * 10) / 10;
}

const INACTIVE_STATUSES = new Set(['delivered', 'discharged', 'completed']);
const isActiveStatus = (status) => !INACTIVE_STATUSES.has(String(status ?? '').toLowerCase());

class Pregnancy {
  // Returns true when the patient already has an active (ongoing) pregnancy.
  static async hasActive(patientId, excludeId = null) {
    const [rows] = await db.execute(
      `SELECT id FROM pregnancies
       WHERE patient_id = ? AND LOWER(COALESCE(status, '')) NOT IN ('delivered','discharged','completed')
         AND (? IS NULL OR id <> ?)
       LIMIT 1`,
      [patientId, excludeId, excludeId]
    );
    return rows.length > 0;
  }

  static async create(patientId, data) {
    // Safety net: an active pregnancy can only exist once per patient. When the
    // incoming record is itself active and one already exists, merge into it
    // instead of inserting a duplicate (every caller benefits, not just the route).
    if (isActiveStatus(data?.status)) {
      const [activeRows] = await db.execute(
        `SELECT * FROM pregnancies
         WHERE patient_id = ? AND LOWER(COALESCE(status, '')) NOT IN ('delivered','discharged','completed')
         ORDER BY created_at DESC LIMIT 1`,
        [patientId]
      );
      const active = activeRows[0];
      if (active) {
        const merged = { ...active, ...data };
        // pregnancy_history comes back as a JSON string; an empty incoming
        // history must not wipe earlier pregnancies.
        let existingHistory = active.pregnancy_history;
        if (typeof existingHistory === 'string') {
          try { existingHistory = JSON.parse(existingHistory); } catch { existingHistory = []; }
        }
        const incomingHistory = Array.isArray(data?.pregnancy_history) ? data.pregnancy_history : null;
        merged.pregnancy_history = incomingHistory?.length ? incomingHistory : (existingHistory?.length ? existingHistory : incomingHistory || []);
        await Pregnancy.update(active.id, merged);
        return active.id;
      }
    }
    const {
      lmp, edd, gp, trimester, weeks, status, notes,
      baseline_weight_kg, baseline_height_cm, aog, ob_index, blood_type,
      pregnancy_number, first_visit_date, pregnancy_history
    } = data;
    const baseline_bmi = data.baseline_bmi ?? computeBmi(baseline_weight_kg, baseline_height_cm);
    // Auto-number the pregnancy (1st, 2nd, …) when the caller didn't say so,
    // so returning mothers get "Pregnancy #2", "#3", etc. automatically.
    let number = pregnancy_number;
    if (number == null || number === '') {
      const [rows] = await db.execute('SELECT COUNT(*) AS n FROM pregnancies WHERE patient_id = ?', [patientId]);
      number = Number(rows[0]?.n || 0) + 1;
    }
    const query = `
      INSERT INTO pregnancies (
        patient_id, lmp, edd, gp, trimester, weeks, status, notes,
        baseline_weight_kg, baseline_height_cm, baseline_bmi, aog, ob_index,
        blood_type, pregnancy_number, first_visit_date, pregnancy_history
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const values = [
      patientId, lmp ?? null, edd ?? null, gp ?? null, trimester ?? null, weeks ?? null, status ?? null, notes ?? null,
      baseline_weight_kg ?? null, baseline_height_cm ?? null, baseline_bmi ?? null, aog ?? null, ob_index ?? null,
      blood_type ?? null, number, first_visit_date ?? null,
      JSON.stringify(Array.isArray(pregnancy_history) ? pregnancy_history : [])
    ];
    const [result] = await db.execute(query, values);
    return result.insertId;
  }

  static async findByPatientId(patientId) {
    const query = 'SELECT * FROM pregnancies WHERE patient_id = ? ORDER BY created_at DESC';
    const [rows] = await db.execute(query, [patientId]);
    return rows;
  }

  static async findById(id) {
    const query = 'SELECT * FROM pregnancies WHERE id = ?';
    const [rows] = await db.execute(query, [id]);
    return rows[0];
  }

  static async update(id, data) {
    const {
      lmp, edd, gp, trimester, weeks, status, notes,
      baseline_weight_kg, baseline_height_cm, aog, ob_index, blood_type,
      pregnancy_number, first_visit_date, pregnancy_history
    } = data;
    const baseline_bmi = data.baseline_bmi ?? computeBmi(baseline_weight_kg, baseline_height_cm);
    const query = `
      UPDATE pregnancies
      SET lmp = ?, edd = ?, gp = ?, trimester = ?, weeks = ?, status = ?, notes = ?,
          baseline_weight_kg = ?, baseline_height_cm = ?, baseline_bmi = ?, aog = ?,
          ob_index = ?, blood_type = ?, pregnancy_number = ?, first_visit_date = ?, pregnancy_history = ?
      WHERE id = ?
    `;
    const values = [
      lmp ?? null, edd ?? null, gp ?? null, trimester ?? null, weeks ?? null, status ?? null, notes ?? null,
      baseline_weight_kg ?? null, baseline_height_cm ?? null, baseline_bmi ?? null, aog ?? null,
      ob_index ?? null, blood_type ?? null, pregnancy_number ?? null, first_visit_date ?? null,
      JSON.stringify(Array.isArray(pregnancy_history) ? pregnancy_history : []), id
    ];
    const [result] = await db.execute(query, values);
    return result.affectedRows > 0;
  }

  // Writes only pregnancy_history. Pregnancy.update can't be used here — it
  // rewrites every column and would null out LMP/EDD/etc. for fields not passed.
  static async updateHistory(id, history) {
    const [result] = await db.execute(
      'UPDATE pregnancies SET pregnancy_history = ?::jsonb WHERE id = ?',
      [JSON.stringify(Array.isArray(history) ? history : []), id]
    );
    return result.affectedRows > 0;
  }

  // Partial update used by the Pregnancy Tracking Form: only the fields the form
  // carries are touched, and LMP is filled in (from the EDD) only when still empty.
  static async updateTracking(id, { edd, obIndex, lmpIfMissing, status } = {}) {
    const sets = [];
    const values = [];
    if (edd) { sets.push('edd = ?'); values.push(edd); }
    if (obIndex) { sets.push('ob_index = ?', 'gp = ?'); values.push(obIndex, obIndex); }
    if (lmpIfMissing) { sets.push('lmp = COALESCE(lmp, ?)'); values.push(lmpIfMissing); }
    if (status) { sets.push('status = ?'); values.push(status); }
    if (!sets.length) return false;
    values.push(id);
    const [result] = await db.execute(`UPDATE pregnancies SET ${sets.join(', ')} WHERE id = ?`, values);
    return result.affectedRows > 0;
  }

  static async delete(id) {
    const [result] = await db.execute('DELETE FROM pregnancies WHERE id = ?', [id]);
    return result.affectedRows > 0;
  }

  // Find pregnancies created on a specific date (for daily reports)
  static async findByDate(date) {
    const query = `SELECT * FROM pregnancies WHERE created_at::date = ? ORDER BY created_at DESC`;
    const [rows] = await db.execute(query, [date]);
    return rows;
  }

  // Find pregnancies created within an inclusive date range (for weekly reports)
  static async findByDateRange(startDate, endDate) {
    const query = `SELECT * FROM pregnancies WHERE created_at::date BETWEEN ? AND ? ORDER BY created_at DESC`;
    const [rows] = await db.execute(query, [startDate, endDate]);
    return rows;
  }

  // Find all active pregnancies (status not discharged/delivered)
  static async findActive() {
    const query = `SELECT * FROM pregnancies WHERE COALESCE(LOWER(status), '') NOT IN ('delivered', 'discharged', 'completed') ORDER BY created_at DESC`;
    const [rows] = await db.execute(query, []);
    return rows;
  }
}

module.exports = Pregnancy;
