const db = require('../config/db');

function rowToEvent(row) {
  if (!row) return null;
  return { ...row, user_name: row.user_name || null };
}

// Append-only ledger for PhilHealth reimbursement activity. Events are written
// by the claims routes after a successful update; nothing here is ever updated
// or deleted, so the History tab is a faithful money trail.
class ReimbursementEvent {
  static async record({ kind, refId, patientName, event, statusFrom, statusTo, amount, detail, userId }) {
    const [result] = await db.execute(
      `INSERT INTO reimbursement_events
         (kind, ref_id, patient_name, event, status_from, status_to, amount, detail, user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [kind, refId, patientName || null, event, statusFrom || null, statusTo || null,
       amount === undefined || amount === null ? null : amount, detail || null, userId || null]
    );
    return result.insertId;
  }

  static async list({ limit = 300 } = {}) {
    const [rows] = await db.execute(
      `SELECT e.*, u.name AS user_name
       FROM reimbursement_events e
       LEFT JOIN users u ON u.id = e.user_id
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT ?`,
      [Math.min(Math.max(Number(limit) || 300, 1), 1000)]
    );
    return rows.map(rowToEvent);
  }
}

module.exports = ReimbursementEvent;
