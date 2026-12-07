const express = require('express');
const router = express.Router();
const db = require('../config/db');
const Consultation = require('../models/Consultation');
const Patient = require('../models/Patient');
const Queue = require('../models/Queue');
const Admission = require('../models/Admission');
const AuditLog = require('../models/AuditLog');
const summaryService = require('../services/summaryService');
const { validateConsultation } = require('../middleware/validation');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/role');
const { requireStaff, requireClinical } = require('../middleware/role');
const { routeError } = require('../utils/routeError');
const { ensurePregnancyForDelivery } = require('../services/admissionSync');

// Clinic staff only.
router.use(auth, requireStaff);

// Get today's consultation count (used by dashboard)
router.get('/today', auth, async (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const [rows] = await db.query(
      'SELECT COUNT(*) AS total FROM consultations WHERE visit_date::date = ?',
      [today]
    );
    res.json({ count: parseInt(rows[0]?.total) || 0 });
  } catch (err) {
    routeError(res, err);
  }
});

// Get today's full consultations with patient names (doctor/admin only)
router.get('/today/detailed', requireClinical, async (req, res) => {
  try {
    const consultations = await Consultation.findTodayDetailed();
    res.json(consultations);
  } catch (err) {
    routeError(res, err);
  }
});

// Get most recent consultations across all patients (used by dashboard)
router.get('/recent', requireClinical, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 6, 20);
    const consultations = await Consultation.findRecent(limit);
    res.json(consultations);
  } catch (err) {
    routeError(res, err);
  }
});

// Get all consultations for a patient (doctor/admin only)
router.get('/patient/:patientId', requireClinical, async (req, res) => {
  try {
    const consultations = await Consultation.findByPatientId(req.params.patientId);
    res.json(consultations);
  } catch (err) {
    routeError(res, err);
  }
});

// Get consultation by ID (doctor/admin only)
router.get('/:id', requireClinical, async (req, res) => {
  try {
    const consultation = await Consultation.findById(req.params.id);
    if (!consultation) {
      return res.status(404).json({ message: 'Consultation not found' });
    }
    res.json(consultation);
  } catch (err) {
    routeError(res, err);
  }
});

// Create new consultation (doctor/admin only)
router.post('/', requireClinical, async (req, res) => {
  try {
    // Validate input
    const { error, value } = validateConsultation(req.body);
    if (error) {
      return res.status(400).json({ message: error.details[0].message });
    }

    // Check if patient exists
    const patient = await Patient.findById(value.patient_id);
    if (!patient) {
      return res.status(404).json({ message: 'Patient not found' });
    }

    // Post-natal care for a patient who is still admitted is handled in Admission
    // and Discharge; a post-natal consultation opens up again after discharge.
    if (value.consultation_type === 'postnatal') {
      const active = await Admission.findActiveByPatient(value.patient_id);
      if (active) {
        return res.status(409).json({
          code: 'PATIENT_ADMITTED',
          message: `${patient.first_name} ${patient.last_name} is currently admitted${active.bed_number ? ` (Bed ${active.bed_number})` : ''}. A post-natal consultation can be recorded after discharge.`
        });
      }
    }

    // Normalize delivery location to uppercase for consistent storage
    if (value.delivery_location) {
      value.delivery_location = value.delivery_location.toUpperCase();
    }

    // Consult times are automatic: start = when the queue ticket was served,
    // end = when this consultation is saved. Stored as Manila wall-clock TIME.
    // Best-effort: a timestamp lookup failure must never block the save.
    try {
      if (!value.consult_start) {
        const [q] = await db.execute(
          `SELECT TO_CHAR(served_at AT TIME ZONE 'Asia/Manila', 'HH24:MI:SS') AS t
           FROM queue_entries
           WHERE patient_id = ? AND entry_date = CURRENT_DATE AND served_at IS NOT NULL
           ORDER BY served_at DESC LIMIT 1`,
          [value.patient_id]
        );
        if (q?.[0]?.t) value.consult_start = q[0].t;
      }
      if (!value.consult_end) {
        const [now] = await db.execute(`SELECT TO_CHAR(NOW() AT TIME ZONE 'Asia/Manila', 'HH24:MI:SS') AS t`);
        if (now?.[0]?.t) value.consult_end = now[0].t;
      }
    } catch (e) {
      console.warn('[consultations] could not resolve consult times:', e.message);
    }

    // Auto-assign the current doctor
    const consultationId = await Consultation.create({
      ...value,
      doctor_id: req.user?.id ?? null
    });

    // A PhilHealth PIN entered at the consult is the member's permanent PIN —
    // save it on the patient profile so admissions and claims reuse it.
    if (value.philhealth_pin && value.philhealth_package) {
      try {
        const patient = await Patient.findById(value.patient_id);
        if (patient) {
          const personal = patient.personal_info && typeof patient.personal_info === 'object'
            ? patient.personal_info
            : {};
          const mother = personal.mother && typeof personal.mother === 'object' ? personal.mother : {};
          if (mother.philhealth_pin !== value.philhealth_pin) {
            mother.philhealth_pin = value.philhealth_pin;
            await Patient.update(patient.id, { ...patient, personal_info: { ...personal, mother } });
          }
        }
      } catch (e) {
        console.warn('[consultations] could not save PhilHealth PIN:', e.message);
      }
    }
    // The PIN lives on the patient profile, not the consultation record — keep
    // it out of the row payload and the audit trail.
    delete value.philhealth_pin;

    // Duration for the "how long was the consult" confirmation.
    let consultMinutes = null;
    if (value.consult_start && value.consult_end) {
      const [s] = String(value.consult_start).split(':'), [e] = String(value.consult_end).split(':');
      const mins = (Number(e[0]) * 60 + Number(e[1])) - (Number(s[0]) * 60 + Number(s[1]));
      consultMinutes = mins >= 0 ? mins : mins + 1440; // consults past midnight
    }

    // If this patient has an active queue entry today, mark it as completed.
    const activeQueue = await Queue.findByPatientToday(value.patient_id);
    if (activeQueue) {
      await Queue.updateStatus(activeQueue.id, 'done', req.user?.id ?? null);
    }

    await AuditLog.create({
      userId: req.user?.id,
      action: 'CREATE',
      tableName: 'consultations',
      recordId: consultationId,
      newData: value,
      ipAddress: req.ip
    });

    // Best-effort: never fail a saved consultation because of this follow-up step.
    let pregnancyCreated = false;
    if (value.delivery_location) {
      try {
        const pregnancyId = await ensurePregnancyForDelivery(value.patient_id, value.delivery_location);
        if (pregnancyId) {
          pregnancyCreated = true;
          await AuditLog.create({
            userId: req.user?.id, action: 'CREATE', tableName: 'pregnancies', recordId: pregnancyId,
            newData: { patient_id: value.patient_id, source: 'consultation_delivery_location' }, ipAddress: req.ip
          });
        }
      } catch (e) {
        console.warn('[consultations] could not add pregnancy record:', e.message);
      }
    }

    // A prenatal/postnatal visit writes itself into the patient's pregnancy
    // tracking row; the result is echoed back so the UI can say where it landed.
    const consultType = String(value.consultation_type || 'normal');
    let tracking = null;
    try {
      const trackingRoute = require('./pregnancyTracking');
      if (consultType === 'prenatal') {
        tracking = await trackingRoute.recordPrenatalVisit(
          value.patient_id,
          value.prenatal_data?.visit_date || value.visit_date,
          value.prenatal_data?.trimester,
          value.prenatal_data
        );
      } else if (consultType === 'postnatal') {
        tracking = await trackingRoute.recordPostnatalVisit(
          value.patient_id,
          value.postnatal_data?.visit_date || value.visit_date
        );
      }
    } catch (e) {
      console.warn('[consultations] could not update tracking form:', e.message);
    }
    res.status(201).json({
      id: consultationId,
      consult_minutes: consultMinutes,
      pregnancy_created: pregnancyCreated,
      tracking: tracking || null,
      message: 'Consultation created successfully'
    });
  } catch (err) {
    routeError(res, err);
  }
});

// Update consultation by ID (doctor/admin only)
router.put('/:id', requireClinical, async (req, res) => {
  try {
    // Validate input
    const { error, value } = validateConsultation(req.body);
    if (error) {
      return res.status(400).json({ message: error.details[0].message });
    }

    // Normalize delivery location to uppercase for consistent storage
    if (value.delivery_location) {
      value.delivery_location = value.delivery_location.toUpperCase();
    }

    const oldConsultation = await Consultation.findById(req.params.id);
    if (!oldConsultation) {
      return res.status(404).json({ message: 'Consultation not found' });
    }
    // The type (normal / prenatal / postnatal) is fixed once the consultation is saved.
    value.consultation_type = oldConsultation.consultation_type || 'normal';
    // Fields the form didn't send keep their saved values (visit date, doctor, notes, …).
    for (const key of ['visit_date', 'doctor_id', 'raw_notes', 'structured_notes', 'chief_complaint', 'diagnosis', 'prescription', 'subjective', 'objective', 'assessment', 'plan', 'delivery_location', 'prenatal_data', 'postnatal_data', 'next_visit', 'consult_start', 'consult_end', 'ai_summary_used']) {
      if (value[key] === undefined) value[key] = oldConsultation[key];
    }
    const updated = await Consultation.update(req.params.id, value);
    if (!updated) {
      return res.status(404).json({ message: 'Consultation not found' });
    }
    await AuditLog.create({
      userId: req.user?.id,
      action: 'UPDATE',
      tableName: 'consultations',
      recordId: req.params.id,
      oldData: oldConsultation || undefined,
      newData: value,
      ipAddress: req.ip
    });
    res.json({ message: 'Consultation updated successfully' });
  } catch (err) {
    routeError(res, err);
  }
});

// Summarize a consultation's raw notes with the rule-based parser and persist the structured result (doctor/admin only)
router.post('/:id/summarize', requireClinical, async (req, res) => {
  try {
    const consultation = await Consultation.findById(req.params.id);
    if (!consultation) {
      return res.status(404).json({ message: 'Consultation not found' });
    }
    if (!consultation.raw_notes) {
      return res.status(400).json({ message: 'Consultation has no raw notes to summarize' });
    }

    const structured = await summaryService.summarizeNote(consultation.raw_notes);

    // Persist the structured output and mark that summarization was used.
    await Consultation.update(req.params.id, {
      ...consultation,
      structured_notes: JSON.stringify(structured),
      ai_summary_used: true
    });

    res.json({ success: true, structured });
  } catch (err) {
    routeError(res, err);
  }
});

// Delete consultation by ID (restricted — medical records)
router.delete('/:id', auth, requireClinical, async (req, res) => {
  try {
    const oldConsultation = await Consultation.findById(req.params.id);
    const deleted = await Consultation.delete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ message: 'Consultation not found' });
    }
    await AuditLog.create({
      userId: req.user?.id,
      action: 'DELETE',
      tableName: 'consultations',
      recordId: req.params.id,
      oldData: oldConsultation || undefined,
      ipAddress: req.ip
    });
    res.json({ message: 'Consultation deleted successfully' });
  } catch (err) {
    routeError(res, err);
  }
});

module.exports = router;