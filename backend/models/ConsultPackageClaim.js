const db = require('../config/db');

const CLAIM_STATUSES = ['not_submitted', 'submitted', 'returned', 'paid', 'denied'];

function rowToClaim(row) {
  return row || null;
}

// Reimbursement tracking for ANC/postpartum packages availed during consults.
// Separate from PhilhealthClaim (which is per admission stay): packages are
// claimed per package/trimester, so each consultation that availed one gets a
// claim row here.
class ConsultPackageClaim {
  static async findByConsultationId(consultationId) {
    const [rows] = await db.execute('SELECT * FROM consult_package_claims WHERE consultation_id = ?', [consultationId]);
    return rowToClaim(rows[0]);
  }

  static async findById(id) {
    const [rows] = await db.execute('SELECT * FROM consult_package_claims WHERE id = ?', [id]);
    return rowToClaim(rows[0]);
  }

  // Idempotent: one claim row per consultation. package_rate is the PhilHealth
  // package value (e.g. ANV01 = 1100), not the visit's covered-items total.
  static async ensure({ consultationId, patientId, patientName, packageCode, packageRate, userId }) {
    const [result] = await db.execute(
      `INSERT INTO consult_package_claims
         (consultation_id, patient_id, patient_name, package_code, package_rate, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (consultation_id) DO NOTHING
       RETURNING id`,
      [consultationId, patientId, patientName || null, packageCode, packageRate || 0, userId || null, userId || null]
    );
    if (!result.insertId) return ConsultPackageClaim.findByConsultationId(consultationId);
    return ConsultPackageClaim.findById(result.insertId);
  }

  static async update(id, data, userId) {
    const sets = [];
    const values = [];
    const direct = {
      patient_name: 'patient_name', package_code: 'package_code', claim_number: 'claim_number',
      transmittal_no: 'transmittal_no', transmission_control_no: 'transmission_control_no',
      deficiency_note: 'deficiency_note', denial_reason: 'denial_reason', notes: 'notes',
      filed_at: 'filed_at', paid_at: 'paid_at', amount_received: 'amount_received'
    };
    for (const [key, col] of Object.entries(direct)) {
      if (data[key] !== undefined) { sets.push(`${col} = ?`); values.push(data[key] === '' ? null : data[key]); }
    }
    if (data.package_rate !== undefined) { sets.push('package_rate = ?'); values.push(data.package_rate); }
    if (!sets.length) return false;
    sets.push('updated_by = ?', 'updated_at = NOW()');
    values.push(userId || null, id);
    const [result] = await db.execute(`UPDATE consult_package_claims SET ${sets.join(', ')} WHERE id = ?`, values);
    return result.affectedRows > 0;
  }

  // Same transition rules as admission claims: submitted/returned need a
  // transmittal or claim ref, returned needs a deficiency note, denied needs
  // a reason, paid defaults amount_received to the package rate.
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
      sets.push('amount_received = package_rate');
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
      sets.push('paid_at = NULL');
    }
    values.push(id);
    const [result] = await db.execute(`UPDATE consult_package_claims SET ${sets.join(', ')} WHERE id = ?`, values);
    if (!result.affectedRows) return { ok: false, message: 'Claim not found.' };
    return { ok: true, claim: await ConsultPackageClaim.findById(id) };
  }
}

module.exports = ConsultPackageClaim;
module.exports.CLAIM_STATUSES = CLAIM_STATUSES;
