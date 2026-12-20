const db = require('../config/db');

const CONSULTATION_TYPES = ['normal', 'prenatal', 'postnatal'];

class Queue {
  // Add a patient to today's queue — assigns next available number.
  // `opts.intakeVitals` carries optional desk-taken baseline readings
  // ({ bp, pulse, temperature, weight_kg, height_cm }) into the consult form.
  static async add(patientId, consultationType = 'normal', trimester = null, opts = {}) {
    const today = new Date().toISOString().split('T')[0];
    const [maxRow] = await db.execute(
      'SELECT COALESCE(MAX(queue_number), 0) AS max_num FROM queue_entries WHERE entry_date = ?',
      [today]
    );
    const nextNumber = (maxRow[0]?.max_num || 0) + 1;

    const type = CONSULTATION_TYPES.includes(consultationType) ? consultationType : 'normal';
    const tri = ['1', '2', '3'].includes(String(trimester)) ? String(trimester) : null;
    const vitals = opts.intakeVitals && typeof opts.intakeVitals === 'object' && !Array.isArray(opts.intakeVitals)
      ? opts.intakeVitals
      : null;
    const query = `
      INSERT INTO queue_entries (patient_id, queue_number, entry_date, status, consultation_type, trimester, intake_vitals, intake_by, intake_at, vitals_flagged)
      VALUES (?, ?, ?, 'waiting', ?, ?, ?, ?, ?, ?)
    `;
    const [result] = await db.execute(query, [
      patientId, nextNumber, today, type, type === 'prenatal' ? tri : null,
      vitals ? JSON.stringify(vitals) : null,
      vitals ? opts.intakeBy ?? null : null,
      vitals ? new Date() : null,
      vitals ? Boolean(opts.vitalsFlagged) : false
    ]);
    return { id: result.insertId, queue_number: nextNumber, consultation_type: type };
  }

  // Consultant-set triage flag — 'priority' floats the entry to the top of
  // the waiting list; 'routine' restores FIFO order.
  static async setPriority(id, priority) {
    const p = priority === 'priority' ? 'priority' : 'routine';
    const [result] = await db.execute(
      'UPDATE queue_entries SET priority = ? WHERE id = ?',
      [p, id]
    );
    return result.affectedRows > 0;
  }

  // "Ring again" — staff re-trigger the TV chime for a patient who missed
  // the first call. The display polls last_call_at and re-announces.
  static async markCalled(id) {
    const [result] = await db.execute(
      'UPDATE queue_entries SET last_call_at = NOW() WHERE id = ?',
      [id]
    );
    return result.affectedRows > 0;
  }

  // Find queue entry by ID
  static async findById(id) {
    const query = 'SELECT * FROM queue_entries WHERE id = ?';
    const [rows] = await db.execute(query, [id]);
    return rows[0] || null;
  }

  // List today's queue with patient names, ordered by queue_number
  static async listToday() {
    const today = new Date().toISOString().split('T')[0];
    const query = `
      SELECT q.*, p.first_name, p.last_name, p.sex, p.age, p.date_of_birth, p.contact_number
      FROM queue_entries q
      JOIN patients p ON p.id = q.patient_id
      WHERE q.entry_date = ?
      ORDER BY CASE WHEN q.status = 'waiting' AND q.priority = 'priority' THEN 0 ELSE 1 END,
               q.queue_number ASC
    `;
    const [rows] = await db.execute(query, [today]);
    return rows;
  }

  // Find today's active queue entry for a specific patient (if any)
  static async findByPatientToday(patientId) {
    const today = new Date().toISOString().split('T')[0];
    const query = `
      SELECT * FROM queue_entries
      WHERE patient_id = ? AND entry_date = ? AND status IN ('waiting', 'serving')
      ORDER BY queue_number DESC LIMIT 1
    `;
    const [rows] = await db.execute(query, [patientId, today]);
    return rows[0] || null;
  }

  // Update status (serving, done, skipped). The first move to 'serving' stamps
  // served_at — that moment is the consultation's automatic start time.
  static async updateStatus(id, status, servedBy = null) {
    const query = `
      UPDATE queue_entries
      SET status = ?, served_by = ?,
          served_at = CASE WHEN ? = 'serving' THEN COALESCE(served_at, NOW()) ELSE served_at END
      WHERE id = ?
    `;
    const [result] = await db.execute(query, [status, servedBy, status, id]);
    return result.affectedRows > 0;
  }

  // Remove from queue
  static async delete(id) {
    const query = 'DELETE FROM queue_entries WHERE id = ?';
    const [result] = await db.execute(query, [id]);
    return result.affectedRows > 0;
  }

  // Find today's serving queue entry (if any)
  static async findServingToday() {
    const today = new Date().toISOString().split('T')[0];
    const query = `
      SELECT q.*, p.first_name, p.last_name
      FROM queue_entries q
      JOIN patients p ON p.id = q.patient_id
      WHERE q.entry_date = ? AND q.status = 'serving'
      ORDER BY q.queue_number ASC
      LIMIT 1
    `;
    const [rows] = await db.execute(query, [today]);
    return rows[0] || null;
  }

  // Find next waiting patient today
  static async findNextWaiting() {
    const today = new Date().toISOString().split('T')[0];
    const query = `
      SELECT q.*, p.first_name, p.last_name
      FROM queue_entries q
      JOIN patients p ON p.id = q.patient_id
      WHERE q.entry_date = ? AND q.status = 'waiting'
      ORDER BY CASE WHEN q.priority = 'priority' THEN 0 ELSE 1 END,
               q.queue_number ASC
      LIMIT 1
    `;
    const [rows] = await db.execute(query, [today]);
    return rows[0] || null;
  }

  // Count waiting patients today
  static async countWaitingToday() {
    const today = new Date().toISOString().split('T')[0];
    const query = `
      SELECT COUNT(*) AS count FROM queue_entries
      WHERE entry_date = ? AND status = 'waiting'
    `;
    const [rows] = await db.execute(query, [today]);
    return rows[0]?.count || 0;
  }
}

module.exports = Queue;
