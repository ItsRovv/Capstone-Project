const db = require('../config/db');
const { encryptObject, decryptObject } = require('../utils/encryption');

// Free-text clinical fields are encrypted like patient/consultation notes.
const ADMISSION_ENC = ['chief_complaint', 'admitting_diagnosis', 'labor_notes', 'notes',
  'referred_by', 'hospitalization_plan', 'health_insurance_name', 'medicare_other',
  'informant_name', 'informant_address', 'informant_relationship', 'icd_code', 'risk_ack_reason'];
const DELIVERY_ENC = ['attendant', 'complications'];
const MED_ENC = ['note'];
const NEWBORN_ENC = ['notes', 'name', 'death_cause'];
const LABOR_ENC = ['notes'];
const DISCHARGE_ENC = ['final_diagnosis', 'instructions', 'override_reason', 'death_cause'];
const REFERRAL_ENC = ['reason', 'notes', 'reverse_reason'];
const FOLLOWUP_ENC = ['notes'];
const NOTE_ENC = ['description', 'original_description', 'correction_reason'];
const ITEM_ENC = ['note', 'void_reason'];

const enc = (obj, fields) => encryptObject(obj, fields);
const dec = (obj, fields) => decryptObject(obj, fields);

const ADMISSION_UPDATABLE = [
  'pregnancy_id', 'admitted_at', 'chief_complaint', 'admitting_diagnosis', 'bp', 'pulse', 'resp_rate',
  'temperature', 'labor_notes', 'risk_flags', 'consent_signed', 'consent_by', 'philhealth_packages', 'notes', 'bed_number',
  'admission_type', 'attending_physician',
  'referred_by', 'social_service_class', 'hospitalization_plan', 'health_insurance_name',
  'medicare', 'medicare_other', 'informant_name', 'informant_address', 'informant_relationship', 'icd_code',
  'philhealth_pin', 'consent_signer_type', 'consent_relationship', 'consent_date', 'consent_witness', 'attending_user_id',
  'internal_exam', 'newborn_assessment'
];

const clean = (v) => (v === '' || v === undefined ? null : v);

const SELECT_ADMISSION = `
  SELECT a.*, p.first_name, p.last_name, p.age, p.date_of_birth,
         u.name AS admitted_by_name
  FROM admissions a
  JOIN patients p ON p.id = a.patient_id
  LEFT JOIN users u ON u.id = a.admitted_by
`;

class Admission {
  static async create(data, userId) {
    const d = enc(data, ADMISSION_ENC);
    const [result] = await db.execute(
      `INSERT INTO admissions (
         patient_id, pregnancy_id, admitted_at, admitted_by, chief_complaint, admitting_diagnosis,
         bp, pulse, resp_rate, temperature, labor_notes, risk_flags, consent_signed, consent_by,
         philhealth_packages, notes, bed_number, bed_price, admission_type, attending_physician,
         referred_by, social_service_class, hospitalization_plan, health_insurance_name,
         medicare, medicare_other, informant_name, informant_address, informant_relationship, icd_code,
         philhealth_pin, consent_signer_type, consent_relationship, consent_date, consent_witness, attending_user_id,
         internal_exam
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?::jsonb, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb)`,
      [
        d.patient_id, clean(d.pregnancy_id), d.admitted_at ?? new Date(), userId ?? null,
        clean(d.chief_complaint), clean(d.admitting_diagnosis), clean(d.bp), clean(d.pulse),
        clean(d.resp_rate), clean(d.temperature), clean(d.labor_notes),
        JSON.stringify(d.risk_flags ?? []), d.consent_signed ?? false, clean(d.consent_by),
        JSON.stringify(d.philhealth_packages ?? []), clean(d.notes), clean(d.bed_number), clean(d.bed_price),
        clean(d.admission_type), clean(d.attending_physician),
        clean(d.referred_by), clean(d.social_service_class), clean(d.hospitalization_plan),
        clean(d.health_insurance_name), clean(d.medicare), clean(d.medicare_other),
        clean(d.informant_name), clean(d.informant_address), clean(d.informant_relationship), clean(d.icd_code),
        clean(d.philhealth_pin), clean(d.consent_signer_type), clean(d.consent_relationship), clean(d.consent_date), clean(d.consent_witness), clean(d.attending_user_id),
        d.internal_exam ? JSON.stringify(d.internal_exam) : null
      ]
    );
    return result.insertId;
  }

  static async findById(id) {
    const [rows] = await db.execute(`${SELECT_ADMISSION} WHERE a.id = ?`, [id]);
    return rows[0] ? dec(rows[0], ADMISSION_ENC) : null;
  }

  static async list({ status, month, patientId, limit = 200 } = {}) {
    const conditions = [];
    const values = [];
    if (status) { conditions.push('a.status = ?'); values.push(status); }
    if (patientId) { conditions.push('a.patient_id = ?'); values.push(patientId); }
    if (month) {
      conditions.push("to_char(a.admitted_at AT TIME ZONE 'Asia/Manila', 'YYYY-MM') = ?");
      values.push(month);
    }
    const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 200, 1), 1000);
    const [rows] = await db.execute(
      `${SELECT_ADMISSION}${where} ORDER BY a.admitted_at DESC LIMIT ${safeLimit}`,
      values
    );
    return rows.map((r) => dec(r, ADMISSION_ENC));
  }

  static async listActive() {
    const [rows] = await db.execute(
      `${SELECT_ADMISSION} WHERE a.status IN ('admitted', 'in_labor', 'delivered') ORDER BY a.admitted_at ASC`,
      []
    );
    return rows.map((r) => dec(r, ADMISSION_ENC));
  }

  static async findActiveByPatient(patientId) {
    const [rows] = await db.execute(
      `${SELECT_ADMISSION} WHERE a.patient_id = ? AND a.status IN ('admitted', 'in_labor', 'delivered') LIMIT 1`,
      [patientId]
    );
    return rows[0] ? dec(rows[0], ADMISSION_ENC) : null;
  }

  // The open stay that currently has this bed (optionally ignoring one stay).
  static async findActiveByBed(bedNumber, excludeId = null) {
    const [rows] = await db.execute(
      `SELECT a.id, a.patient_id, p.first_name, p.last_name FROM admissions a
       JOIN patients p ON p.id = a.patient_id
       WHERE a.bed_number = ? AND a.status IN ('admitted', 'in_labor', 'delivered') AND a.id <> ?
       LIMIT 1`,
      [bedNumber, excludeId ?? 0]
    );
    return rows[0] || null;
  }

  static async highestActiveBed() {
    const [rows] = await db.execute(
      "SELECT COALESCE(MAX(bed_number), 0) AS highest FROM admissions WHERE status IN ('admitted', 'in_labor', 'delivered')",
      []
    );
    return Number(rows[0]?.highest || 0);
  }

  static async update(id, data) {
    const d = enc(data, ADMISSION_ENC);
    const sets = [];
    const values = [];
    for (const col of ADMISSION_UPDATABLE) {
      if (d[col] === undefined) continue;
      if (col === 'risk_flags' || col === 'philhealth_packages') {
        sets.push(`${col} = ?::jsonb`);
        values.push(JSON.stringify(d[col] ?? []));
      } else if (col === 'internal_exam' || col === 'newborn_assessment') {
        sets.push(`${col} = ?::jsonb`);
        values.push(d[col] ? JSON.stringify(d[col]) : null);
      } else {
        sets.push(`${col} = ?`);
        values.push(col === 'consent_signed' ? Boolean(d[col]) : clean(d[col]));
      }
    }
    if (!sets.length) return false;
    values.push(id);
    const [result] = await db.execute(`UPDATE admissions SET ${sets.join(', ')} WHERE id = ?`, values);
    return result.affectedRows > 0;
  }

  static async setStatus(id, status) {
    const [result] = await db.execute('UPDATE admissions SET status = ? WHERE id = ?', [status, id]);
    return result.affectedRows > 0;
  }

  // For a newborn stay: the birth record this baby came from — the newborns
  // row on the mother's delivery plus the delivery's own details, so the
  // baby's Admit step can show read-only birth facts instead of asking for
  // obstetric history that does not apply.
  static async findBirthForStay(admissionId) {
    const [rows] = await db.execute('SELECT mother_admission_id FROM admissions WHERE id = ?', [admissionId]);
    const motherId = rows[0]?.mother_admission_id;
    if (!motherId) return null;
    const delivery = await Admission.getDelivery(motherId);
    if (!delivery) return null;
    const baby = (delivery.newborns || []).find((b) => Number(b.stay_admission_id) === Number(admissionId));
    if (!baby) return null;
    return {
      ...baby,
      delivery: {
        delivered_at: delivery.delivered_at,
        delivery_type: delivery.delivery_type,
        gestational_age_days: delivery.gestational_age_days,
        ga_class: delivery.ga_class
      }
    };
  }

  // For a baby patient profile: her birth record. Prefers her own newborn
  // stay (stay_admission_id link); when she never stayed, falls back to the
  // mother's stay stored at creation and matches the newborns row by name —
  // or by being the only baby on that delivery.
  static async findBirthForPatient(patient) {
    const [stays] = await db.execute(
      "SELECT id FROM admissions WHERE patient_id = ? AND stay_kind = 'newborn' ORDER BY id DESC LIMIT 1",
      [patient.id]
    );
    if (stays[0]) {
      const birth = await Admission.findBirthForStay(stays[0].id);
      if (birth) return birth;
    }
    const motherStayId = patient.personal_info?.birth_admission_id;
    if (!motherStayId) return null;
    const delivery = await Admission.getDelivery(motherStayId);
    const babies = delivery?.newborns || [];
    if (!babies.length) return null;
    const fullName = `${patient.first_name || ''} ${patient.last_name || ''}`.trim().toLowerCase();
    const firstName = (patient.first_name || '').trim().toLowerCase();
    const live = babies.filter((b) => !b.birth_status || b.birth_status === 'live');
    const baby = babies.find((b) => (b.name || '').trim().toLowerCase() === fullName)
      || babies.find((b) => firstName && (b.name || '').trim().toLowerCase() === firstName)
      || (live.length === 1 ? live[0] : null)
      || (babies.length === 1 ? babies[0] : null);
    if (!baby) return null;
    return {
      ...baby,
      delivery: {
        delivered_at: delivery.delivered_at,
        delivery_type: delivery.delivery_type,
        gestational_age_days: delivery.gestational_age_days,
        ga_class: delivery.ga_class
      }
    };
  }

  // ── Delivery + newborns ───────────────────────────────────────────────
  static async getDelivery(admissionId) {
    const [rows] = await db.execute('SELECT * FROM deliveries WHERE admission_id = ?', [admissionId]);
    if (!rows[0]) return null;
    const delivery = dec(rows[0], DELIVERY_ENC);
    const [babies] = await db.execute('SELECT * FROM newborns WHERE delivery_id = ? ORDER BY id', [delivery.id]);
    delivery.newborns = babies.map((b) => dec(b, NEWBORN_ENC));
    return delivery;
  }

  static async saveDelivery(admissionId, data) {
    const d = enc(data, DELIVERY_ENC);
    return db.transaction(async (tx) => {
      const [result] = await tx.execute(
        `INSERT INTO deliveries (admission_id, delivered_at, delivery_type, attendant, complications, problems, attendant_ids,
                                 placenta, placenta_at, blood_loss_ml, perineum, oxytocin_given, oxytocin_at,
                                 gestational_age_days, ga_class)
         VALUES (?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (admission_id) DO UPDATE SET
           delivered_at = EXCLUDED.delivered_at, delivery_type = EXCLUDED.delivery_type,
           attendant = EXCLUDED.attendant, complications = EXCLUDED.complications, problems = EXCLUDED.problems,
           attendant_ids = EXCLUDED.attendant_ids, placenta = EXCLUDED.placenta, placenta_at = EXCLUDED.placenta_at,
           blood_loss_ml = EXCLUDED.blood_loss_ml, perineum = EXCLUDED.perineum,
           oxytocin_given = EXCLUDED.oxytocin_given, oxytocin_at = EXCLUDED.oxytocin_at,
           gestational_age_days = EXCLUDED.gestational_age_days, ga_class = EXCLUDED.ga_class
         RETURNING id`,
        [admissionId, d.delivered_at ?? new Date(), clean(d.delivery_type), clean(d.attendant), clean(d.complications),
         JSON.stringify(d.problems ?? []), JSON.stringify(d.attendant_ids ?? []), clean(d.placenta), clean(d.placenta_at),
         clean(d.blood_loss_ml), clean(d.perineum), d.oxytocin_given ?? null, clean(d.oxytocin_at),
         clean(d.gestational_age_days), clean(d.ga_class)]
      );
      const deliveryId = result.insertId;
      // Newborn rows keep their ids across re-saves so stay_admission_id (the
      // link to a baby's clinic stay) and care-checklist references survive
      // edits. Rows the staff removed are deleted — unless one already has a
      // stay, which would orphan it.
      const [existing] = await tx.execute('SELECT id, stay_admission_id FROM newborns WHERE delivery_id = ?', [deliveryId]);
      const existingIds = new Set(existing.map((r) => Number(r.id)));
      const keepIds = new Set();
      const babyValues = (b) => [
        clean(b.name), clean(b.sex), clean(b.weight_grams), clean(b.length_cm),
        clean(b.head_circumference_cm), clean(b.chest_circumference_cm), clean(b.abdominal_circumference_cm),
        clean(b.apgar_1), clean(b.apgar_5), JSON.stringify(b.essential_care ?? []), clean(b.notes),
        b.birth_status || 'live', clean(b.born_at) ?? d.delivered_at ?? null,
        clean(b.death_at), clean(b.death_cause), clean(b.size_class)
      ];
      for (const baby of data.newborns || []) {
        const b = enc(baby, NEWBORN_ENC);
        const babyId = baby.id ? Number(baby.id) : null;
        if (babyId && existingIds.has(babyId)) {
          keepIds.add(babyId);
          await tx.execute(
            `UPDATE newborns SET name = ?, sex = ?, weight_grams = ?, length_cm = ?, head_circumference_cm = ?,
               chest_circumference_cm = ?, abdominal_circumference_cm = ?, apgar_1 = ?, apgar_5 = ?,
               essential_care = ?::jsonb, notes = ?, birth_status = ?, born_at = ?, death_at = ?, death_cause = ?, size_class = ?
             WHERE id = ? AND delivery_id = ?`,
            [...babyValues(b), babyId, deliveryId]
          );
        } else {
          await tx.execute(
            `INSERT INTO newborns (delivery_id, name, sex, weight_grams, length_cm, head_circumference_cm,
                                   chest_circumference_cm, abdominal_circumference_cm, apgar_1, apgar_5, essential_care, notes,
                                   birth_status, born_at, death_at, death_cause, size_class)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?, ?, ?)`,
            [deliveryId, ...babyValues(b)]
          );
        }
      }
      const removed = existing.filter((r) => !keepIds.has(Number(r.id)));
      if (removed.some((r) => r.stay_admission_id)) {
        throw Object.assign(new Error('Cannot remove a baby who has a clinic stay — discharge or refer that stay first'), { status: 400 });
      }
      if (removed.length) {
        await tx.execute(
          `DELETE FROM newborns WHERE delivery_id = ? AND id IN (${removed.map(() => '?').join(',')})`,
          [deliveryId, ...removed.map((r) => r.id)]
        );
      }
      await tx.execute(
        "UPDATE admissions SET status = 'delivered' WHERE id = ? AND status IN ('admitted', 'in_labor')",
        [admissionId]
      );
      return deliveryId;
    });
  }

  // ── Items used ────────────────────────────────────────────────────────
  // Every line, voided ones included (they stay visible in history).
  static async listItems(admissionId) {
    const [rows] = await db.execute(
      `SELECT i.*, u.name AS given_by_name, v.name AS voided_by_name,
              mg.dose AS med_dose, mg.route AS med_route, mg.given_at AS med_given_at
       FROM admission_items i
       LEFT JOIN users u ON u.id = i.given_by
       LEFT JOIN users v ON v.id = i.voided_by
       LEFT JOIN medications_given mg ON mg.item_id = i.id
       WHERE i.admission_id = ? ORDER BY i.given_at, i.id`,
      [admissionId]
    );
    return rows.map((r) => dec(r, ITEM_ENC));
  }

  static async findItem(admissionId, itemId) {
    const [rows] = await db.execute('SELECT * FROM admission_items WHERE id = ? AND admission_id = ?', [itemId, admissionId]);
    return rows[0] ? dec(rows[0], ITEM_ENC) : null;
  }

  static async addItem(admissionId, line, userId, runner = db) {
    const d = enc({ note: line.note }, ITEM_ENC);
    const [result] = await runner.execute(
      `INSERT INTO admission_items
         (admission_id, option_id, label, unit_price, quantity, given_at, given_by, unit, charged, price_missing, used_for, unlisted, ref_key, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [admissionId, line.option_id ?? null, line.label, line.unit_price ?? 0, line.quantity ?? 1, line.given_at ?? new Date(),
        userId ?? null, line.unit ?? null, line.charged ?? true, line.price_missing ?? false, line.used_for ?? 'mother',
        line.unlisted ?? false, line.ref_key ?? null, clean(d.note)]
    );
    return result.insertId;
  }

  // Nothing is hard-deleted: a removed line is voided with a reason, who and when.
  static async voidItem(admissionId, itemId, reason, userId, runner = db) {
    const d = enc({ void_reason: reason }, ITEM_ENC);
    const [result] = await runner.execute(
      'UPDATE admission_items SET voided_at = NOW(), voided_by = ?, void_reason = ? WHERE id = ? AND admission_id = ? AND voided_at IS NULL',
      [userId ?? null, d.void_reason, itemId, admissionId]
    );
    return result.affectedRows > 0;
  }

  // Editing a quantity voids the old line and adds a corrected one, so history is kept.
  static async replaceItem(admissionId, itemId, quantity, reason, userId) {
    return db.transaction(async (tx) => {
      const [rows] = await tx.execute('SELECT * FROM admission_items WHERE id = ? AND admission_id = ? AND voided_at IS NULL', [itemId, admissionId]);
      const old = rows[0];
      if (!old) return null;
      await Admission.voidItem(admissionId, itemId, reason, userId, tx);
      return Admission.addItem(admissionId, {
        option_id: old.option_id, label: old.label, unit_price: old.unit_price, quantity, given_at: old.given_at,
        unit: old.unit, charged: old.charged, price_missing: old.price_missing, used_for: old.used_for,
        unlisted: old.unlisted, ref_key: old.ref_key, note: old.note ? dec({ note: old.note }, ITEM_ENC).note : null
      }, userId, tx);
    });
  }

  // The live (not voided) line created from a newborn-care entry, if any.
  static async findItemByRef(admissionId, refKey) {
    const [rows] = await db.execute(
      'SELECT * FROM admission_items WHERE admission_id = ? AND ref_key = ? AND voided_at IS NULL', [admissionId, refKey]
    );
    return rows[0] || null;
  }

  static async liveRefKeys(admissionId) {
    const [rows] = await db.execute(
      'SELECT id, ref_key FROM admission_items WHERE admission_id = ? AND ref_key IS NOT NULL AND voided_at IS NULL', [admissionId]
    );
    return rows;
  }

  // Usage by item for a date range (live lines only). Amount is for reference.
  static async itemUsageReport({ from, to, category } = {}) {
    const conditions = ['i.voided_at IS NULL', "(i.given_at AT TIME ZONE 'Asia/Manila')::date BETWEEN ?::date AND ?::date"];
    const values = [from, to];
    if (category) { conditions.push('COALESCE(o.category, \'other\') = ?'); values.push(category); }
    const [rows] = await db.execute(
      `SELECT COALESCE(o.category, 'other') AS category, i.label, COALESCE(i.unit, o.unit) AS unit,
              SUM(i.quantity) AS total_quantity, COUNT(DISTINCT i.admission_id) AS admissions,
              SUM(CASE WHEN i.charged THEN i.unit_price * i.quantity ELSE 0 END) AS amount, BOOL_OR(i.charged) AS charged
       FROM admission_items i LEFT JOIN clinic_options o ON o.id = i.option_id
       WHERE ${conditions.join(' AND ')}
       GROUP BY COALESCE(o.category, 'other'), i.label, COALESCE(i.unit, o.unit)
       ORDER BY total_quantity DESC, i.label`,
      values
    );
    return rows;
  }

  // ── Discharge + follow-ups ───────────────────────────────────────────
  static async getDischarge(admissionId) {
    const [rows] = await db.execute(
      `SELECT d.*, u.name AS discharged_by_name FROM discharges d
       LEFT JOIN users u ON u.id = d.discharged_by WHERE d.admission_id = ?`,
      [admissionId]
    );
    return rows[0] ? dec(rows[0], DISCHARGE_ENC) : null;
  }

  static async discharge(admissionId, data, userId, followupDates = []) {
    const d = enc(data, DISCHARGE_ENC);
    return db.transaction(async (tx) => {
      const [result] = await tx.execute(
        `INSERT INTO discharges (admission_id, discharged_at, disposition, final_diagnosis, instructions, override_reason, discharged_by, results,
                                 mother_condition, newborn_condition, follow_up_date, death_of, death_cause, death_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?, ?, ?)`,
        [admissionId, d.discharged_at ?? new Date(), d.disposition, clean(d.final_diagnosis),
         clean(d.instructions), clean(d.override_reason), userId ?? null, JSON.stringify(data.results ?? []),
         clean(d.mother_condition), clean(d.newborn_condition), clean(d.follow_up_date), clean(d.death_of),
         clean(d.death_cause), clean(d.death_at)]
      );
      await tx.execute("UPDATE admissions SET status = 'discharged' WHERE id = ?", [admissionId]);
      for (const due of followupDates) {
        await tx.execute('INSERT INTO postpartum_followups (admission_id, due_at) VALUES (?, ?)', [admissionId, due]);
      }
      return result.insertId;
    });
  }

  static async listFollowupsForAdmission(admissionId) {
    const [rows] = await db.execute(
      'SELECT * FROM postpartum_followups WHERE admission_id = ? ORDER BY due_at', [admissionId]
    );
    return rows.map((r) => dec(r, FOLLOWUP_ENC));
  }

  static async listFollowups({ state = 'pending', limit = 200 } = {}) {
    const where = state === 'done' ? 'f.done_at IS NOT NULL OR f.missed_at IS NOT NULL' : state === 'all' ? 'TRUE' : 'f.done_at IS NULL AND f.missed_at IS NULL';
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 200, 1), 1000);
    const [rows] = await db.execute(
      `SELECT f.*, a.patient_id, p.first_name, p.last_name, p.contact_number
       FROM postpartum_followups f
       JOIN admissions a ON a.id = f.admission_id
       JOIN patients p ON p.id = a.patient_id
       WHERE ${where} ORDER BY f.due_at ASC LIMIT ${safeLimit}`,
      []
    );
    return rows.map((r) => dec(r, [...FOLLOWUP_ENC, 'contact_number']));
  }

  static async followupPatientId(id) {
    const [rows] = await db.execute(
      'SELECT a.patient_id FROM postpartum_followups f JOIN admissions a ON a.id = f.admission_id WHERE f.id = ?',
      [id]
    );
    return rows[0]?.patient_id ?? null;
  }

  static async markFollowupDone(id, userId, notes) {
    const d = enc({ notes }, FOLLOWUP_ENC);
    const [result] = await db.execute(
      'UPDATE postpartum_followups SET done_at = NOW(), done_by = ?, notes = ? WHERE id = ? AND done_at IS NULL',
      [userId ?? null, clean(d.notes), id]
    );
    return result.affectedRows > 0;
  }

  static async markFollowupMissed(id, userId) {
    const [result] = await db.execute(
      'UPDATE postpartum_followups SET missed_at = NOW(), missed_by = ? WHERE id = ? AND done_at IS NULL AND missed_at IS NULL',
      [userId ?? null, id]
    );
    return result.affectedRows > 0;
  }

  // Queueing a patient means they showed up — close out any pending
  // postpartum follow-ups for them so rosters stop listing them as due.
  static async markFollowupsDoneForPatient(patientId, userId) {
    await db.execute(
      `UPDATE postpartum_followups f
       SET done_at = NOW(), done_by = ?
       FROM admissions a
       WHERE f.admission_id = a.id AND a.patient_id = ? AND f.done_at IS NULL`,
      [userId ?? null, patientId]
    );
  }

  // ── Referral ───────────────────────────────────────────────────────────
  static async getReferral(admissionId) {
    const [rows] = await db.execute('SELECT * FROM referrals WHERE admission_id = ?', [admissionId]);
    return rows[0] ? dec(rows[0], REFERRAL_ENC) : null;
  }

  // A re-referral after a reversal reuses the same row (one referral row per stay).
  static async refer(admissionId, data, userId) {
    const d = enc(data, REFERRAL_ENC);
    return db.transaction(async (tx) => {
      const [result] = await tx.execute(
        `INSERT INTO referrals (admission_id, facility, reason, referred_at, departed_at, arrived_at, transport, notes, referred_by, step_up_stage)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (admission_id) DO UPDATE SET
           facility = EXCLUDED.facility, reason = EXCLUDED.reason, referred_at = EXCLUDED.referred_at,
           departed_at = EXCLUDED.departed_at, arrived_at = EXCLUDED.arrived_at,
           transport = EXCLUDED.transport, notes = EXCLUDED.notes, referred_by = EXCLUDED.referred_by,
           step_up_stage = EXCLUDED.step_up_stage,
           reversed_at = NULL, reversed_by = NULL, reverse_reason = NULL`,
        [admissionId, d.facility, clean(d.reason), d.referred_at ?? new Date(), d.departed_at ?? d.referred_at ?? new Date(), d.arrived_at ?? null, clean(d.transport), clean(d.notes), userId ?? null, data.step_up_stage || null]
      );
      await tx.execute("UPDATE admissions SET status = 'referred' WHERE id = ?", [admissionId]);
      return result.insertId;
    });
  }

  // A doctor can undo a referral (cancelled, or the patient came back). The stay reopens.
  static async reverseReferral(admissionId, reason, userId) {
    const d = enc({ reverse_reason: reason }, ['reverse_reason']);
    return db.transaction(async (tx) => {
      const [result] = await tx.execute(
        'UPDATE referrals SET reversed_at = NOW(), reversed_by = ?, reverse_reason = ? WHERE admission_id = ? AND reversed_at IS NULL',
        [userId ?? null, d.reverse_reason, admissionId]
      );
      if (!result.affectedRows) return false;
      await tx.execute("UPDATE admissions SET status = 'admitted' WHERE id = ? AND status = 'referred'", [admissionId]);
      return true;
    });
  }

  // "Continue at clinic" decision for a referral-level warning sign. Who and when come from the server.
  static async acknowledgeRisk(admissionId, reason, userId) {
    const d = enc({ risk_ack_reason: reason }, ADMISSION_ENC);
    const [result] = await db.execute(
      'UPDATE admissions SET risk_ack_reason = ?, risk_ack_by = ?, risk_ack_at = NOW() WHERE id = ?',
      [d.risk_ack_reason, userId ?? null, admissionId]
    );
    return result.affectedRows > 0;
  }

  // ── Midwives' Notes ──────────────────────────────────────────────────────
  static async listNotes(admissionId) {
    const [rows] = await db.execute(
      `SELECT n.*, u.name AS author_name FROM midwife_notes n
       LEFT JOIN users u ON u.id = n.user_id
       WHERE n.admission_id = ? ORDER BY n.noted_at, n.id`,
      [admissionId]
    );
    return rows.map((r) => dec(r, NOTE_ENC));
  }

  // Administrator-only charting activity: every midwife note across admissions,
  // joined to patient and admission so Monitoring can show who wrote what and when.
  static async chartingActivity({ from, to, limit = 200 } = {}) {
    const values = [];
    let where = '';
    if (from && to) {
      where = 'WHERE n.noted_at BETWEEN ? AND ?';
      values.push(new Date(from), new Date(to));
    } else if (from) {
      where = 'WHERE n.noted_at >= ?';
      values.push(new Date(from));
    } else if (to) {
      where = 'WHERE n.noted_at <= ?';
      values.push(new Date(to));
    }
    const [rows] = await db.execute(
      `SELECT n.id, n.admission_id, n.noted_at, n.created_at, n.description,
              n.user_id, u.name AS author_name, u.role AS author_role,
              p.id AS patient_id, p.first_name, p.last_name
       FROM midwife_notes n
       JOIN admissions a ON a.id = n.admission_id
       JOIN patients p ON p.id = a.patient_id
       LEFT JOIN users u ON u.id = n.user_id
       ${where}
       ORDER BY n.noted_at DESC
       LIMIT ${Math.min(Math.max(Number(limit), 1), 500)}`,
      values
    );
    return rows.map((r) => dec(r, NOTE_ENC));
  }

  // Unified charting feed for Monitoring: midwife notes, vitals, labor chart
  // entries and items used — one timestamped stream with author and patient.
  static async chartingFeed({ from, to, limit = 200, admissionId } = {}) {
    const cap = Math.min(Math.max(Number(limit), 1), 500);
    const rangeWhere = (col, alias) => {
      const values = [];
      // WHERE 1=1 base — without it the ANDs bind to the last JOIN's ON clause
      // and the date filter silently does nothing.
      let w = 'WHERE 1=1';
      if (from && to) { w += ` AND ${col} BETWEEN ? AND ?`; values.push(new Date(from), new Date(to)); }
      else if (from) { w += ` AND ${col} >= ?`; values.push(new Date(from)); }
      else if (to) { w += ` AND ${col} <= ?`; values.push(new Date(to)); }
      if (admissionId) { w += ` AND ${alias}.admission_id = ?`; values.push(admissionId); }
      return { w, values };
    };
    const joins = (alias, userCol) =>
      `JOIN admissions a ON a.id = ${alias}.admission_id
       JOIN patients p ON p.id = a.patient_id
       LEFT JOIN users u ON u.id = ${alias}.${userCol}`;
    const patientCols = 'p.id AS patient_id, p.first_name, p.last_name, a.bed_number';

    const [notes, vitals, labor, items] = await Promise.all([
      (async () => {
        const r = rangeWhere('n.noted_at', 'n');
        const [rows] = await db.execute(
          `SELECT n.id, n.admission_id, n.noted_at AS at, n.description, n.original_description, n.correction_reason,
                  u.name AS author_name, u.role AS author_role, ${patientCols}
           FROM midwife_notes n ${joins('n', 'user_id')} ${r.w}
           ORDER BY n.noted_at DESC LIMIT ?`,
          [...r.values, cap]
        );
        return rows.map((x) => ({ ...dec(x, NOTE_ENC), kind: 'note' }));
      })(),
      (async () => {
        const r = rangeWhere('v.recorded_at', 'v');
        const [rows] = await db.execute(
          `SELECT v.id, v.admission_id, v.recorded_at AS at, v.phase,
                  v.bp_systolic, v.bp_diastolic, v.pulse, v.resp_rate, v.temperature, v.spo2, v.fetal_heart_rate,
                  v.bleeding, v.uterus, v.perineum, u.name AS author_name, u.role AS author_role, ${patientCols}
           FROM admission_vitals v ${joins('v', 'recorded_by')} ${r.w}
           ORDER BY v.recorded_at DESC LIMIT ?`,
          [...r.values, cap]
        );
        return rows.map((x) => ({ ...x, kind: 'vitals' }));
      })(),
      (async () => {
        const r = rangeWhere('COALESCE(l.occurred_at, l.recorded_at)', 'l');
        const [rows] = await db.execute(
          `SELECT l.id, l.admission_id, COALESCE(l.occurred_at, l.recorded_at) AS at,
                  l.contractions, l.contraction_freq, l.contraction_secs, l.cervix_cm, l.station,
                  l.fetal_heart_rate, l.membranes, l.notes, u.name AS author_name, u.role AS author_role, ${patientCols}
           FROM labor_entries l ${joins('l', 'recorded_by')} ${r.w}
           ORDER BY at DESC LIMIT ?`,
          [...r.values, cap]
        );
        return rows.map((x) => ({ ...dec(x, LABOR_ENC), kind: 'labor' }));
      })(),
      (async () => {
        const r = rangeWhere('i.given_at', 'i');
        const [rows] = await db.execute(
          `SELECT i.id, i.admission_id, i.given_at AS at, i.label, i.quantity, i.unit, i.unit_price,
                  i.used_for, i.unlisted, i.voided_at, i.note, i.void_reason,
                  mg.dose AS med_dose, mg.route AS med_route, co.category AS category,
                  u.name AS author_name, u.role AS author_role, ${patientCols}
           FROM admission_items i
           LEFT JOIN medications_given mg ON mg.item_id = i.id
           LEFT JOIN clinic_options co ON co.id = i.option_id
           ${joins('i', 'given_by')} ${r.w}
           ORDER BY i.given_at DESC LIMIT ?`,
          [...r.values, cap]
        );
        return rows.map((x) => ({ ...dec(x, ITEM_ENC), kind: 'item' }));
      })()
    ]);

    const feed = [...notes, ...vitals, ...labor, ...items];

    // Show the bed the patient actually occupied when each entry was recorded,
    // not the admission's current bed — patients get moved between beds.
    const admissionIds = [...new Set(feed.map((r) => r.admission_id))];
    if (admissionIds.length) {
      const [moves] = await db.execute(
        `SELECT admission_id, from_bed, to_bed, moved_at FROM bed_moves
         WHERE admission_id IN (${admissionIds.map(() => '?').join(',')}) ORDER BY moved_at, id`,
        admissionIds
      );
      const byAdmission = new Map();
      for (const m of moves) {
        if (!byAdmission.has(m.admission_id)) byAdmission.set(m.admission_id, []);
        byAdmission.get(m.admission_id).push(m);
      }
      const bedAt = (admissionId, currentBed, t) => {
        const ms = byAdmission.get(admissionId);
        if (!ms?.length) return currentBed;
        const time = new Date(t).getTime();
        // Before the first recorded move → the bed they were admitted to.
        let bed = ms[0].from_bed ?? currentBed;
        for (const m of ms) {
          if (new Date(m.moved_at).getTime() <= time) bed = m.to_bed ?? bed;
          else break;
        }
        return bed;
      };
      for (const r of feed) r.bed_number = bedAt(r.admission_id, r.bed_number, r.at);
    }

    feed.sort((a, b) => new Date(b.at) - new Date(a.at));
    return feed.slice(0, cap);
  }

  static async addNote(admissionId, description, userId) {
    const d = enc({ description }, NOTE_ENC);
    const [result] = await db.execute(
      'INSERT INTO midwife_notes (admission_id, description, user_id) VALUES (?, ?, ?)',
      [admissionId, d.description, userId ?? null]
    );
    return result.insertId;
  }

  static async findNote(admissionId, noteId) {
    const [rows] = await db.execute('SELECT * FROM midwife_notes WHERE id = ? AND admission_id = ?', [noteId, admissionId]);
    return rows[0] ? dec(rows[0], NOTE_ENC) : null;
  }

  // A correction keeps the first text and records the reason, who and when (the route audits it too).
  static async updateNote(admissionId, noteId, description, reason, userId) {
    const d = enc({ description, correction_reason: reason }, NOTE_ENC);
    const [result] = await db.execute(
      `UPDATE midwife_notes SET
         original_description = COALESCE(original_description, description),
         description = ?, correction_reason = ?, corrected_at = NOW(), corrected_by = ?
       WHERE id = ? AND admission_id = ?`,
      [d.description, d.correction_reason, userId ?? null, noteId, admissionId]
    );
    return result.affectedRows > 0;
  }

  // ── Pre-discharge checklist ──────────────────────────────────────────────
  static async getChecklist(admissionId) {
    const [rows] = await db.execute(
      `SELECT c.*, u.name AS updated_by_name FROM discharge_checklists c
       LEFT JOIN users u ON u.id = c.updated_by WHERE c.admission_id = ?`,
      [admissionId]
    );
    return rows[0] || null;
  }

  static async saveChecklist(admissionId, { items, danger_signs }, userId) {
    await db.execute(
      `INSERT INTO discharge_checklists (admission_id, items, danger_signs, updated_by, updated_at)
       VALUES (?, ?::jsonb, ?::jsonb, ?, NOW())
       ON CONFLICT (admission_id) DO UPDATE SET
         items = EXCLUDED.items, danger_signs = EXCLUDED.danger_signs,
         updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [admissionId, JSON.stringify(items ?? {}), JSON.stringify(danger_signs ?? []), userId ?? null]
    );
    return true;
  }

  // ── Labor chart ──────────────────────────────────────────────────────────
  static async listLabor(admissionId) {
    const [rows] = await db.execute(
      `SELECT l.*, u.name AS recorded_by_name FROM labor_entries l
       LEFT JOIN users u ON u.id = l.recorded_by
       WHERE l.admission_id = ? ORDER BY COALESCE(l.occurred_at, l.recorded_at), l.id`,
      [admissionId]
    );
    return rows.map((r) => dec(r, LABOR_ENC));
  }

  static async addLabor(admissionId, data, userId) {
    const d = enc(data, LABOR_ENC);
    const [result] = await db.execute(
      `INSERT INTO labor_entries (admission_id, contractions, cervix_cm, fetal_heart_rate, membranes, notes, recorded_by,
                                  contraction_freq, contraction_secs, station, occurred_at,
                                  bp_systolic, bp_diastolic, pulse, resp_rate, temperature, spo2,
                                  ie_effacement, ie_presentation, ie_bleeding)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [admissionId, clean(d.contractions), clean(d.cervix_cm), clean(d.fetal_heart_rate), clean(d.membranes), clean(d.notes), userId ?? null,
       clean(d.contraction_freq), clean(d.contraction_secs), clean(d.station), clean(d.occurred_at),
       clean(d.bp_systolic), clean(d.bp_diastolic), clean(d.pulse), clean(d.resp_rate), clean(d.temperature), clean(d.spo2),
       clean(d.ie_effacement), clean(d.ie_presentation), clean(d.ie_bleeding)]
    );
    return result.insertId;
  }

  // ── Vital signs ──────────────────────────────────────────────────────────
  static async listVitals(admissionId) {
    const [rows] = await db.execute(
      `SELECT v.*, u.name AS recorded_by_name FROM admission_vitals v
       LEFT JOIN users u ON u.id = v.recorded_by
       WHERE v.admission_id = ? ORDER BY v.recorded_at, v.id`,
      [admissionId]
    );
    return rows;
  }

  static async addVitals(admissionId, v, userId) {
    const [result] = await db.execute(
      `INSERT INTO admission_vitals
         (admission_id, bp_systolic, bp_diastolic, pulse, resp_rate, temperature, spo2, fetal_heart_rate, recorded_by,
          phase, bleeding, uterus, perineum, bladder)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [admissionId, clean(v.bp_systolic), clean(v.bp_diastolic), clean(v.pulse), clean(v.resp_rate),
       clean(v.temperature), clean(v.spo2), clean(v.fetal_heart_rate), userId ?? null,
       v.phase || 'admission', clean(v.bleeding), clean(v.uterus), clean(v.perineum), clean(v.bladder)]
    );
    return result.insertId;
  }

  // The admit form's arrival check-up doubles as the stay's first vitals reading:
  // keep the latest phase='admission' row in step with the admission fields instead
  // of stacking duplicates in the chart. Does nothing when no vital sign is filled.
  static async syncAdmissionVitals(admissionId, v, userId) {
    const vals = {
      bp_systolic: clean(v.bp_systolic), bp_diastolic: clean(v.bp_diastolic),
      pulse: clean(v.pulse), resp_rate: clean(v.resp_rate), temperature: clean(v.temperature)
    };
    if (!Object.values(vals).some((x) => x !== null && x !== undefined && x !== '')) return;
    const [rows] = await db.execute(
      `SELECT id FROM admission_vitals WHERE admission_id = ? AND phase = 'admission' ORDER BY id DESC LIMIT 1`,
      [admissionId]
    );
    if (rows[0]) {
      await db.execute(
        `UPDATE admission_vitals SET bp_systolic = ?, bp_diastolic = ?, pulse = ?, resp_rate = ?, temperature = ?,
           recorded_by = COALESCE(?, recorded_by), recorded_at = NOW() WHERE id = ?`,
        [vals.bp_systolic, vals.bp_diastolic, vals.pulse, vals.resp_rate, vals.temperature, userId ?? null, rows[0].id]
      );
    } else {
      await db.execute(
        `INSERT INTO admission_vitals (admission_id, bp_systolic, bp_diastolic, pulse, resp_rate, temperature, recorded_by, phase)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'admission')`,
        [admissionId, vals.bp_systolic, vals.bp_diastolic, vals.pulse, vals.resp_rate, vals.temperature, userId ?? null]
      );
    }
  }

  // Counts for reports: admissions, discharges, referrals, average stay, births and newborn screenings.
  static async statsForRange(from, to) {
    const range = "(%s AT TIME ZONE 'Asia/Manila')::date BETWEEN ?::date AND ?::date";
    const one = async (sql, values) => (await db.execute(sql, values))[0][0] || {};
    const [adm, dis, ref, births] = await Promise.all([
      one(`SELECT COUNT(*) AS n FROM admissions WHERE ${range.replace('%s', 'admitted_at')}`, [from, to]),
      one(`SELECT COUNT(*) AS n, AVG(EXTRACT(EPOCH FROM (d.discharged_at - a.admitted_at)) / 3600) AS avg_hours
           FROM discharges d JOIN admissions a ON a.id = d.admission_id WHERE ${range.replace('%s', 'd.discharged_at')}`, [from, to]),
      one(`SELECT COUNT(*) AS n FROM referrals WHERE reversed_at IS NULL AND ${range.replace('%s', 'referred_at')}`, [from, to]),
      one(`SELECT COUNT(*) FILTER (WHERE n.birth_status IN ('live', 'early_neonatal_death', 'late_neonatal_death')) AS live_births,
                  COUNT(*) FILTER (WHERE n.birth_status = 'stillbirth') AS stillbirths,
                  COUNT(*) FILTER (WHERE n.birth_status IN ('early_neonatal_death', 'late_neonatal_death')) AS neonatal_deaths,
                  COUNT(*) FILTER (WHERE n.essential_care @> '["newborn_screening"]'::jsonb) AS screenings,
                  COUNT(DISTINCT d.id) AS deliveries
           FROM newborns n JOIN deliveries d ON d.id = n.delivery_id WHERE ${range.replace('%s', 'd.delivered_at')}`, [from, to])
    ]);
    return {
      admissions: Number(adm.n || 0),
      discharges: Number(dis.n || 0),
      averageStayHours: dis.avg_hours === null || dis.avg_hours === undefined ? null : Math.round(Number(dis.avg_hours) * 10) / 10,
      referrals: Number(ref.n || 0),
      deliveries: Number(births.deliveries || 0),
      liveBirths: Number(births.live_births || 0),
      stillbirths: Number(births.stillbirths || 0),
      neonatalDeaths: Number(births.neonatal_deaths || 0),
      newbornScreenings: Number(births.screenings || 0)
    };
  }

  // How much has been recorded on each step, so the wizard can show real check marks.
  // Newborn stays have no routine BP — a complete reading is HR + breathing + temp.
  static async stepCounts(admissionId, { newborn = false } = {}) {
    const vitalsCols = newborn
      ? 'pulse IS NOT NULL AND resp_rate IS NOT NULL AND temperature IS NOT NULL'
      : 'bp_systolic IS NOT NULL AND bp_diastolic IS NOT NULL AND pulse IS NOT NULL AND resp_rate IS NOT NULL AND temperature IS NOT NULL';
    const [rows] = await db.execute(
      `SELECT (SELECT COUNT(*) FROM midwife_notes WHERE admission_id = ?) AS notes,
              (SELECT COUNT(*) FROM admission_vitals WHERE admission_id = ? AND ${vitalsCols}) AS complete_vitals,
              (SELECT COUNT(*) FROM labor_entries WHERE admission_id = ?) AS labor`,
      [admissionId, admissionId, admissionId]
    );
    const r = rows[0] || {};
    return { notes: Number(r.notes || 0), completeVitals: Number(r.complete_vitals || 0), labor: Number(r.labor || 0) };
  }

  // ── Medications given (clinical record) ────────────────────────────────
  static async listMedications(admissionId) {
    const [rows] = await db.execute(
      `SELECT m.*, u.name AS given_by_name, ai.label AS billed_label FROM medications_given m
       LEFT JOIN users u ON u.id = m.given_by
       LEFT JOIN admission_items ai ON ai.id = m.item_id
       WHERE m.admission_id = ? ORDER BY m.given_at, m.id`,
      [admissionId]
    );
    return rows.map((r) => dec(r, MED_ENC));
  }

  static async addMedication(admissionId, m, userId) {
    const d = enc({ note: m.note }, MED_ENC);
    const [result] = await db.execute(
      `INSERT INTO medications_given (admission_id, drug, dose, route, given_at, given_by, item_id, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [admissionId, m.drug, clean(m.dose), clean(m.route), m.given_at ?? new Date(), userId ?? null, clean(m.item_id), clean(d.note)]
    );
    return result.insertId;
  }

  // Points a medication record at the billable line created for it.
  static async linkMedicationItem(medicationId, itemId) {
    await db.execute('UPDATE medications_given SET item_id = ? WHERE id = ?', [itemId, medicationId]);
  }

  // A voided line takes its linked medication record with it — the dose was never given.
  static async removeLinkedMedications(itemId) {
    await db.execute('DELETE FROM medications_given WHERE item_id = ?', [itemId]);
  }

  // A corrected line gets a new id; move the medication link onto it.
  static async moveMedicationItem(fromItemId, toItemId) {
    await db.execute('UPDATE medications_given SET item_id = ? WHERE item_id = ?', [toItemId, fromItemId]);
  }

  // ── Bed moves ────────────────────────────────────────────────────────────
  static async logBedMove(admissionId, fromBed, toBed, userId) {
    const [result] = await db.execute(
      'INSERT INTO bed_moves (admission_id, from_bed, to_bed, moved_by) VALUES (?, ?, ?, ?)',
      [admissionId, fromBed ?? null, toBed ?? null, userId ?? null]
    );
    return result.insertId;
  }

  static async listBedMoves(admissionId) {
    const [rows] = await db.execute(
      `SELECT b.*, u.name AS moved_by_name FROM bed_moves b LEFT JOIN users u ON u.id = b.moved_by
       WHERE b.admission_id = ? ORDER BY b.moved_at, b.id`,
      [admissionId]
    );
    return rows;
  }

  // ── Logbook ─────────────────────────────────────────────────────────────
  static async logbook({ month } = {}) {
    const values = [];
    let where = '';
    const ym = (col) => `to_char(${col} AT TIME ZONE 'Asia/Manila', 'YYYY-MM')`;
    let flags = 'TRUE AS in_admitted, TRUE AS in_delivered, TRUE AS in_discharged, TRUE AS in_referred';
    if (month) {
      flags = `${ym('a.admitted_at')} = ? AS in_admitted,
              COALESCE(${ym('d.delivered_at')} = ?, FALSE) AS in_delivered,
              COALESCE(${ym('dc.discharged_at')} = ?, FALSE) AS in_discharged,
              COALESCE(${ym('r.referred_at')} = ?, FALSE) AS in_referred`;
      where = `WHERE ${ym('a.admitted_at')} = ? OR ${ym('d.delivered_at')} = ?
                  OR ${ym('dc.discharged_at')} = ? OR ${ym('r.referred_at')} = ?`;
      values.push(month, month, month, month, month, month, month, month);
    }
    const [rows] = await db.execute(
      `SELECT a.id, a.status, a.admitted_at, a.bed_number, a.stay_kind, p.first_name, p.last_name, p.age,
              d.delivered_at, d.delivery_type,
              (SELECT COUNT(*) FROM newborns n WHERE n.delivery_id = d.id) AS babies,
              dc.discharged_at, dc.disposition,
              r.facility AS referred_to, r.referred_at,
              ${flags}
       FROM admissions a
       JOIN patients p ON p.id = a.patient_id
       LEFT JOIN deliveries d ON d.admission_id = a.id
       LEFT JOIN discharges dc ON dc.admission_id = a.id
       LEFT JOIN referrals r ON r.admission_id = a.id
       ${where}
       ORDER BY a.admitted_at DESC`,
      values
    );
    return rows;
  }

  // Latest delivery for a patient (used to prefill postpartum/postnatal care).
  static async findLatestDeliveryByPatient(patientId) {
    const query = `
      SELECT d.id, d.admission_id, d.delivered_at, d.delivery_type, a.patient_id, a.pregnancy_id
      FROM deliveries d
      JOIN admissions a ON a.id = d.admission_id
      WHERE a.patient_id = ?
      ORDER BY d.delivered_at DESC
      LIMIT 1
    `;
    const [rows] = await db.execute(query, [patientId]);
    const delivery = rows[0] || null;
    if (delivery) {
      const [babies] = await db.execute('SELECT * FROM newborns WHERE delivery_id = ? ORDER BY id', [delivery.id]);
      delivery.newborns = babies.map((b) => dec(b, NEWBORN_ENC));
    }
    return delivery;
  }

  // Every delivery on this patient's stays, with the babies' birth records and
  // the newborn check form — shown on the mother's profile under pregnancy
  // history (normal-flow babies never become patient records).
  static async findDeliveriesForPatient(patientId) {
    const [rows] = await db.execute(
      `SELECT d.*, a.id AS stay_id, a.status AS stay_status, a.newborn_assessment
       FROM deliveries d
       JOIN admissions a ON a.id = d.admission_id
       WHERE a.patient_id = ?
       ORDER BY d.delivered_at DESC`,
      [patientId]
    );
    const out = [];
    for (const r of rows) {
      const { stay_id, stay_status, newborn_assessment, ...delivery } = dec(r, DELIVERY_ENC);
      const [babies] = await db.execute('SELECT * FROM newborns WHERE delivery_id = ? ORDER BY id', [delivery.id]);
      out.push({
        ...delivery,
        stay_id,
        stay_status,
        newborn_assessment: newborn_assessment || null,
        newborns: babies.map((b) => dec(b, NEWBORN_ENC))
      });
    }
    return out;
  }

  // A baby record belonging to this stay — used by post-discharge care updates.
  static async findNewbornForAdmission(admissionId, newbornId) {
    const [rows] = await db.execute(
      `SELECT n.*, d.delivered_at FROM newborns n
       JOIN deliveries d ON d.id = n.delivery_id
       WHERE n.id = ? AND d.admission_id = ?`,
      [newbornId, admissionId]
    );
    return rows[0] ? dec(rows[0], NEWBORN_ENC) : null;
  }

  static async updateNewbornCare(newbornId, essentialCare) {
    await db.execute('UPDATE newborns SET essential_care = ?::jsonb WHERE id = ?', [JSON.stringify(essentialCare ?? []), newbornId]);
  }

  // Step-up referral, hybrid flow: the mother is referred to a hospital after
  // delivering here, but the baby stays at the clinic for monitoring. The baby
  // gets a real patient record and his own admission (stay_kind 'newborn',
  // linked back to the mother's stay) so vitals, medications and billing all
  // work through the normal charting steps. Discharged separately when well.
  static async createNewbornStay({ motherAdmissionId, newbornId, userId }) {
    const Patient = require('./Patient');
    const mother = await Admission.findById(motherAdmissionId);
    if (!mother) throw Object.assign(new Error('Mother admission not found'), { status: 404 });
    const [deliveryRows] = await db.execute('SELECT * FROM deliveries WHERE admission_id = ?', [motherAdmissionId]);
    const delivery = deliveryRows[0];
    if (!delivery) throw Object.assign(new Error('No delivery is recorded on this stay'), { status: 400 });
    const [babyRows] = await db.execute('SELECT * FROM newborns WHERE id = ? AND delivery_id = ?', [newbornId, delivery.id]);
    const baby = babyRows[0] ? dec(babyRows[0], NEWBORN_ENC) : null;
    if (!baby) throw Object.assign(new Error('That baby is not on this delivery'), { status: 404 });
    if (baby.birth_status && baby.birth_status !== 'live') {
      throw Object.assign(new Error('Only a live-born baby can stay at the clinic'), { status: 400 });
    }
    if (baby.stay_admission_id) {
      throw Object.assign(new Error('A clinic stay already exists for this baby'), { status: 409 });
    }

    const motherName = `${mother.first_name || ''} ${mother.last_name || ''}`.trim();
    const motherOutcome = mother.status === 'referred' ? 'referred to another facility'
      : mother.status === 'discharged' ? 'discharged home' : 'still recovering on her own stay';
    const babyName = (baby.name || '').trim();
    // Staff often enter the baby's full name ("Andrea Mae Villanueva") — don't
    // append the family name a second time.
    const familyName = (mother.last_name || '').trim();
    const nameHasFamily = familyName && babyName.toLowerCase().endsWith(` ${familyName.toLowerCase()}`);
    const patientId = await Patient.create({
      first_name: babyName || 'Baby',
      last_name: nameHasFamily ? '' : familyName,
      date_of_birth: delivery.delivered_at ? new Date(delivery.delivered_at).toISOString().slice(0, 10) : null,
      sex: baby.sex || null,
      personal_info: {
        kind: 'newborn',
        mother_name: motherName,
        mother_patient_id: mother.patient_id,
        birth_admission_id: motherAdmissionId
      }
    });

    try {
      return await db.transaction(async (tx) => {
        const [result] = await tx.execute(
          `INSERT INTO admissions (patient_id, status, admitted_by, chief_complaint, notes, stay_kind, mother_admission_id)
           VALUES (?, 'admitted', ?, ?, ?, 'newborn', ?)`,
          [
            patientId, userId ?? null,
            'Newborn stay',
            `Born ${delivery.delivered_at ? new Date(delivery.delivered_at).toLocaleString('en-US') : 'during this stay'}; mother ${motherName} ${motherOutcome}.`,
            motherAdmissionId
          ]
        );
        const stayId = result.insertId;
        await tx.execute('UPDATE newborns SET stay_admission_id = ? WHERE id = ?', [stayId, newbornId]);
        return { admissionId: stayId, patientId };
      });
    } catch (err) {
      // Don't leave a baby patient record with no stay behind.
      await db.execute('DELETE FROM patients WHERE id = ?', [patientId]).catch(() => {});
      throw err;
    }
  }
}

module.exports = Admission;
