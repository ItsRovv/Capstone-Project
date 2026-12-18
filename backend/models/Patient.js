const db = require('../config/db');
const { encryptObject, decryptObject, encryptDeterministic } = require('../utils/encryption');

// Fields encrypted with randomized AES-256-GCM
const ENCRYPTED_FIELDS = ['address', 'allergies', 'emergency_contact', 'personal_info', 'medical_info'];
// Fields encrypted deterministically so exact-match lookup still works
const DETERMINISTIC_FIELDS = ['contact_number'];
// Fields that store a JSON object/array as an encrypted string — stringified
// before encryption, parsed back after decryption.
const JSON_FIELDS = ['personal_info', 'medical_info'];

function stringifyJsonFields(data) {
  const result = { ...data };
  for (const field of JSON_FIELDS) {
    if (result[field] !== undefined && result[field] !== null && typeof result[field] !== 'string') {
      result[field] = JSON.stringify(result[field]);
    }
  }
  return result;
}

function parseJsonFields(data) {
  const result = { ...data };
  for (const field of JSON_FIELDS) {
    if (typeof result[field] === 'string' && result[field].length) {
      try {
        result[field] = JSON.parse(result[field]);
      } catch {
        // Leave as-is if not valid JSON (e.g. legacy/corrupt data)
      }
    }
  }
  return result;
}

function encryptPatient(data) {
  return encryptObject(stringifyJsonFields(data), [...ENCRYPTED_FIELDS, ...DETERMINISTIC_FIELDS], {
    deterministic: DETERMINISTIC_FIELDS
  });
}

function decryptPatient(data) {
  const decrypted = decryptObject(data, [...ENCRYPTED_FIELDS, ...DETERMINISTIC_FIELDS], {
    deterministic: DETERMINISTIC_FIELDS
  });
  return parseJsonFields(decrypted);
}

class Patient {
  // Create a new patient
  static async create(patientData) {
    const { first_name, last_name, date_of_birth, age, sex, address, contact_number, emergency_contact, allergies, personal_info, medical_info } = encryptPatient(patientData);
    const query = `
      INSERT INTO patients (first_name, last_name, date_of_birth, age, sex, address, contact_number, emergency_contact, allergies, personal_info, medical_info)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const values = [first_name, last_name, date_of_birth ?? null, age ?? null, sex ?? null, address ?? null, contact_number ?? null, emergency_contact ?? null, allergies ?? null, personal_info ?? null, medical_info ?? null];
    const [result] = await db.execute(query, values);
    return result.insertId;
  }

  // Find patient by ID
  static async findById(id) {
    const query = 'SELECT * FROM patients WHERE id = ?';
    const [rows] = await db.execute(query, [id]);
    return rows[0] ? decryptPatient(rows[0]) : null;
  }

  // Find all patients with optional search + pagination
  static async findAll(searchTerm = '', { limit, offset } = {}) {
    let query = 'SELECT * FROM patients';
    const values = [];
    if (searchTerm) {
      // first_name/last_name are plaintext; contact_number is deterministically encrypted
      const searchPattern = `%${searchTerm}%`;
      const encryptedContact = encryptDeterministic(searchTerm);
      query += ' WHERE first_name ILIKE ? OR last_name ILIKE ? OR contact_number = ?';
      values.push(searchPattern, searchPattern, encryptedContact);
    }
    query += ' ORDER BY created_at DESC';
    if (Number.isInteger(limit)) {
      // LIMIT/OFFSET are inlined as validated integers (mysql2 can't bind them in execute()).
      query += ` LIMIT ${limit} OFFSET ${Number.isInteger(offset) ? offset : 0}`;
    }
    const [rows] = await db.execute(query, values);
    return rows.map(decryptPatient);
  }

  // Grouped patient list for the Patients page: newborn patient records only
  // exist because of a newborn stay, so they nest under their mother instead of
  // listing as regular patients. personal_info is encrypted, so grouping happens
  // after decryption — fetch all matches, partition, then paginate in JS.
  // Babies whose mother isn't in the result set (e.g. she didn't match search)
  // stay top-level so no record is ever hidden.
  static async findAllGrouped(searchTerm = '', { limit, offset } = {}) {
    const all = await Patient.findAll(searchTerm);
    const ids = new Set(all.map((p) => String(p.id)));
    // The stay linkage is authoritative — some baby records predate the
    // personal_info marker, so fall back to it only when no stay says otherwise.
    const [links] = await db.execute(
      `SELECT baby.patient_id AS baby_id, mother.patient_id AS mother_id
       FROM admissions baby
       JOIN admissions mother ON mother.id = baby.mother_admission_id
       WHERE baby.stay_kind = 'newborn'`
    );
    const stayMother = new Map(links.map((l) => [String(l.baby_id), String(l.mother_id)]));
    const motherIdOf = (p) => {
      const fromStay = stayMother.get(String(p.id));
      if (fromStay) return fromStay;
      const pi = p.personal_info || {};
      return pi.kind === 'newborn' && pi.mother_patient_id != null
        ? String(pi.mother_patient_id)
        : null;
    };
    const nested = (p) => {
      const mid = motherIdOf(p);
      return mid !== null && ids.has(mid);
    };
    const rows = [];
    for (const p of all) {
      if (nested(p)) continue;
      const babies = all.filter((b) => motherIdOf(b) === String(p.id));
      rows.push(babies.length ? { ...p, newborns: babies } : p);
    }
    const total = rows.length;
    const lim = Number.isInteger(limit) ? limit : total;
    const off = Number.isInteger(offset) ? offset : 0;
    return { rows: rows.slice(off, off + lim), total };
  }

  // Babies who stayed at the clinic under this patient's admissions — used on
  // the mother's profile so her newborns live "under" her record.
  static async findNewbornsForMother(patientId) {
    const [rows] = await db.execute(
      `SELECT p.*, a.id AS stay_id, a.status AS stay_status, a.admitted_at AS stay_admitted_at
       FROM patients p
       JOIN admissions a ON a.patient_id = p.id AND a.stay_kind = 'newborn'
       WHERE a.mother_admission_id IN (SELECT id FROM admissions WHERE patient_id = ?)
       ORDER BY a.id DESC`,
      [patientId]
    );
    return rows.map((r) => {
      const { stay_id, stay_status, stay_admitted_at, ...patient } = decryptPatient(r);
      return { ...patient, stay: { id: stay_id, status: stay_status, admitted_at: stay_admitted_at } };
    });
  }

  // Count patients matching an optional search term (for pagination totals)
  static async count(searchTerm = '') {
    let query = 'SELECT COUNT(*) AS total FROM patients';
    const values = [];
    if (searchTerm) {
      const searchPattern = `%${searchTerm}%`;
      const encryptedContact = encryptDeterministic(searchTerm);
      query += ' WHERE first_name ILIKE ? OR last_name ILIKE ? OR contact_number = ?';
      values.push(searchPattern, searchPattern, encryptedContact);
    }
    const [rows] = await db.execute(query, values);
    return rows[0].total;
  }

  // Update patient by ID
  static async update(id, patientData) {
    const { first_name, last_name, date_of_birth, age, sex, address, contact_number, emergency_contact, allergies, personal_info, medical_info } = encryptPatient(patientData);
    const query = `
      UPDATE patients
      SET first_name = ?, last_name = ?, date_of_birth = ?, age = ?, sex = ?, address = ?, contact_number = ?, emergency_contact = ?, allergies = ?, personal_info = ?, medical_info = ?
      WHERE id = ?
    `;
    const values = [first_name, last_name, date_of_birth ?? null, age ?? null, sex ?? null, address ?? null, contact_number ?? null, emergency_contact ?? null, allergies ?? null, personal_info ?? null, medical_info ?? null, id];
    const [result] = await db.execute(query, values);
    return result.affectedRows > 0;
  }

  // Find patients with ongoing pregnancies (active patients in the clinic)
  static async findActive() {
    const query = `
      SELECT DISTINCT ON (p.id)
        p.*, pr.id as pregnancy_id, pr.lmp, pr.edd, pr.gp, pr.trimester, pr.weeks, pr.status as pregnancy_status
      FROM patients p
      INNER JOIN pregnancies pr ON pr.patient_id = p.id
      WHERE pr.status = 'Ongoing'
      ORDER BY p.id, pr.created_at DESC
    `;
    const [rows] = await db.execute(query);
    return rows.map((row) => {
      // Decrypt only the patient fields; pregnancy fields are unencrypted
      const patientFields = {};
      for (const key of Object.keys(row)) {
        if (!['pregnancy_id', 'lmp', 'edd', 'gp', 'trimester', 'weeks', 'pregnancy_status'].includes(key)) {
          patientFields[key] = row[key];
        }
      }
      const decryptedPatient = decryptPatient(patientFields);
      return { ...decryptedPatient, pregnancy_id: row.pregnancy_id, lmp: row.lmp, edd: row.edd, gp: row.gp, trimester: row.trimester, weeks: row.weeks, pregnancy_status: row.pregnancy_status };
    });
  }

  // Delete patient by ID. Related consultations are removed automatically via
  // the `ON DELETE CASCADE` foreign key on consultations.patient_id.
  static async delete(id) {
    const [result] = await db.execute('DELETE FROM patients WHERE id = ?', [id]);
    return result.affectedRows > 0;
  }
}

module.exports = Patient;