const db = require('../config/db');

const CLAIM_STATUSES = ['not_submitted', 'submitted', 'returned', 'paid', 'denied'];
const DOCUMENT_KEYS = ['pin', 'consent_form', 'philhealth_id', 'partograph', 'claim_forms'];

// Every stay's statement-of-account transactions roll up into the claim so the
// encoder sees what was actually billed — OOP collected from the patient and
// the PhilHealth receivable — without opening the Transactions module.
const TX_JOIN = `LEFT JOIN (
  SELECT admission_id,
         SUM(total_amount) AS billed_oop,
         SUM(philhealth_total) AS billed_philhealth,
         SUM(total_amount + philhealth_total) AS billed_total,
         MAX(transaction_date) AS last_transaction_at
  FROM consultation_transactions
  WHERE admission_id IS NOT NULL
  GROUP BY admission_id
) t ON t.admission_id = c.admission_id`;

function parseJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return fallback; }
  }
  return value;
}

function rowToClaim(row) {
  if (!row) return null;
  return {
    ...row,
    package_codes: parseJson(row.package_codes, []),
    documents: parseJson(row.documents, {})
  };
}

class PhilhealthClaim {
  // Worklist: newest first is wrong — oldest discharges matter most (60-day deadline).
  static async list({ status, q } = {}) {
    const conditions = [];
    const values = [];
    if (status && CLAIM_STATUSES.includes(status)) { conditions.push('c.status = ?'); values.push(status); }
    if (q && String(q).trim()) {
      conditions.push("(c.patient_name ILIKE ? OR c.member_pin ILIKE ?)");
      const like = `%${String(q).trim()}%`;
      values.push(like, like);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await db.execute(
      `SELECT c.*, a.status AS admission_status, a.medicare, u.name AS updated_by_name,
              t.billed_oop, t.billed_philhealth, t.billed_total, t.last_transaction_at
       FROM philhealth_claims c
       JOIN admissions a ON a.id = c.admission_id
       LEFT JOIN users u ON u.id = c.updated_by
       ${TX_JOIN}
       ${where}
       ORDER BY c.discharged_at ASC NULLS LAST, c.id ASC`,
      values
    );
    return rows.map(rowToClaim);
  }

  static async findById(id) {
    const [rows] = await db.execute(
      `SELECT c.*, a.status AS admission_status, a.medicare, u.name AS updated_by_name,
              p.first_name AS patient_first, p.last_name AS patient_last,
              t.billed_oop, t.billed_philhealth, t.billed_total, t.last_transaction_at
       FROM philhealth_claims c
       JOIN admissions a ON a.id = c.admission_id
       JOIN patients p ON p.id = c.patient_id
       LEFT JOIN users u ON u.id = c.updated_by
       ${TX_JOIN}
       WHERE c.id = ?`,
      [id]
    );
    return rowToClaim(rows[0]);
  }

  static async findByAdmissionId(admissionId) {
    const [rows] = await db.execute('SELECT * FROM philhealth_claims WHERE admission_id = ?', [admissionId]);
    return rowToClaim(rows[0]);
  }

  // Idempotent: one claim per stay. Safe to call on discharge and referral.
  static async createIfMissing({ admissionId, patientId, patientName, memberPin, packageCodes, packageAmount, dischargedAt, documents, userId, claimType }) {
    const existing = await PhilhealthClaim.findByAdmissionId(admissionId);
    if (existing) return { claim: existing, created: false };
    const docs = {};
    for (const key of DOCUMENT_KEYS) docs[key] = Boolean(documents?.[key]);
    const [result] = await db.execute(
      `INSERT INTO philhealth_claims
         (admission_id, patient_id, patient_name, member_pin, package_codes, package_amount,
          documents, discharged_at, claim_type, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?::jsonb, ?, ?::jsonb, ?, ?, ?, ?)
       ON CONFLICT (admission_id) DO NOTHING
       RETURNING id`,
      [
        admissionId, patientId, patientName || null, memberPin || null,
        JSON.stringify(Array.isArray(packageCodes) ? packageCodes : []),
        packageAmount || 0, JSON.stringify(docs), dischargedAt || null,
        claimType || 'delivery', userId || null, userId || null
      ]
    );
    if (!result.insertId) {
      // Lost a race — the other writer's row wins.
      return { claim: await PhilhealthClaim.findByAdmissionId(admissionId), created: false };
    }
    return { claim: await PhilhealthClaim.findById(result.insertId), created: true };
  }

  static async update(id, data, userId) {
    const sets = [];
    const values = [];
    const direct = {
      patient_name: 'patient_name', member_pin: 'member_pin', claim_number: 'claim_number',
      transmittal_no: 'transmittal_no', transmission_control_no: 'transmission_control_no',
      deficiency_note: 'deficiency_note', denial_reason: 'denial_reason', notes: 'notes',
      filed_at: 'filed_at', paid_at: 'paid_at', amount_received: 'amount_received'
    };
    for (const [key, col] of Object.entries(direct)) {
      if (data[key] !== undefined) { sets.push(`${col} = ?`); values.push(data[key] === '' ? null : data[key]); }
    }
    if (data.package_amount !== undefined) { sets.push('package_amount = ?'); values.push(data.package_amount); }
    if (data.documents !== undefined) {
      const docs = {};
      for (const key of DOCUMENT_KEYS) docs[key] = Boolean(data.documents[key]);
      sets.push('documents = ?::jsonb'); values.push(JSON.stringify(docs));
    }
    if (!sets.length) return false;
    sets.push('updated_by = ?', 'updated_at = NOW()');
    values.push(userId || null, id);
    const [result] = await db.execute(`UPDATE philhealth_claims SET ${sets.join(', ')} WHERE id = ?`, values);
    return result.affectedRows > 0;
  }

  // Keep an unsubmitted claim's expected amount in step with the statement of
  // account. Once a claim is submitted the filed amount is frozen — the encoder
  // may have encoded something different on purpose.
  static async syncPackageAmount(admissionId, amount, userId) {
    const [result] = await db.execute(
      `UPDATE philhealth_claims
       SET package_amount = ?, updated_by = ?, updated_at = NOW()
       WHERE admission_id = ? AND status = 'not_submitted'`,
      [amount, userId || null, admissionId]
    );
    return result.affectedRows > 0;
  }

  // The 60-day filing clock runs from when the patient actually left care.
  // Claims opened early (cashier post, first claim-card view) have no
  // discharged_at yet — stamp the real date at discharge or referral, and
  // correct it if a reversed referral is later discharged for real.
  static async stampDischarged(admissionId, at, userId) {
    if (!at) return false;
    const [result] = await db.execute(
      `UPDATE philhealth_claims
       SET discharged_at = ?, updated_by = ?, updated_at = NOW()
       WHERE admission_id = ?`,
      [at, userId || null, admissionId]
    );
    return result.affectedRows > 0;
  }

  // Same freeze rule as syncPackageAmount, but also keeps the package list in
  // step when staff tick/untick packages after the claim row already exists.
  static async syncClaimPackages(admissionId, packageCodes, packageAmount, userId) {
    const [result] = await db.execute(
      `UPDATE philhealth_claims
       SET package_codes = ?::jsonb, package_amount = ?, updated_by = ?, updated_at = NOW()
       WHERE admission_id = ? AND status = 'not_submitted'`,
      [JSON.stringify(Array.isArray(packageCodes) ? packageCodes : []), packageAmount || 0, userId || null, admissionId]
    );
    return result.affectedRows > 0;
  }

  // Status transitions with their required paperwork. Loose on ordering — a claim
  // can go back to not_submitted if it was filed by mistake — but the fields that
  // make a status meaningful are enforced.
  static async setStatus(id, { status, claim_number, transmittal_no, transmission_control_no, filed_at, paid_at, amount_received, deficiency_note, denial_reason, notes }, userId) {
    if (!CLAIM_STATUSES.includes(status)) return { ok: false, message: 'Unknown claim status.' };
    const sets = ['status = ?', 'updated_by = ?', 'updated_at = NOW()'];
    const values = [status, userId || null];
    const put = (col, val) => { if (val !== undefined) { sets.push(`${col} = ?`); values.push(val === '' ? null : val); } };
    put('claim_number', claim_number);
    put('transmittal_no', transmittal_no);
    put('transmission_control_no', transmission_control_no);
    put('filed_at', filed_at);
    put('paid_at', paid_at);
    put('amount_received', amount_received);
    put('deficiency_note', deficiency_note);
    put('denial_reason', denial_reason);
    put('notes', notes);

    if (status === 'submitted' || status === 'returned') {
      if (!transmittal_no && !claim_number) {
        return { ok: false, message: 'Enter the transmittal or claim reference number PhilHealth gave.' };
      }
      if (!sets.some((s) => s.startsWith('filed_at'))) { sets.push('filed_at = NOW()'); }
      if (status === 'returned' && !deficiency_note) {
        return { ok: false, message: 'Tell us what PhilHealth said is missing or wrong.' };
      }
    }
    if (status === 'paid' && amount_received === undefined) {
      // Paid without an explicit amount still clears at what PhilHealth owes —
      // the step-up benefit for referral claims, the package total otherwise.
      sets.push(`amount_received = CASE WHEN claim_type = 'step_up_referral' AND benefit_amount IS NOT NULL THEN benefit_amount ELSE package_amount END`);
    }
    if (status === 'paid' && !sets.some((s) => s.startsWith('paid_at'))) {
      sets.push('paid_at = NOW()');
    }
    if (status === 'denied' && !denial_reason) {
      return { ok: false, message: 'Record why PhilHealth denied the claim.' };
    }
    if (status === 'not_submitted') {
      sets.push('filed_at = NULL', 'paid_at = NULL');
    } else if (status !== 'paid' && !sets.some((s) => s.startsWith('paid_at'))) {
      // Moving off 'paid' without an explicit date clears the stale paid stamp.
      sets.push('paid_at = NULL');
    }
    values.push(id);
    const [result] = await db.execute(`UPDATE philhealth_claims SET ${sets.join(', ')} WHERE id = ?`, values);
    if (!result.affectedRows) return { ok: false, message: 'Claim not found.' };
    return { ok: true, claim: await PhilhealthClaim.findById(id) };
  }
}

module.exports = PhilhealthClaim;
module.exports.CLAIM_STATUSES = CLAIM_STATUSES;
module.exports.DOCUMENT_KEYS = DOCUMENT_KEYS;
