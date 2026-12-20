const express = require('express');
const router = express.Router();
const Admission = require('../models/Admission');
const ClinicOption = require('../models/ClinicOption');
const Consultation = require('../models/Consultation');
const Patient = require('../models/Patient');
const Pregnancy = require('../models/Pregnancy');
const PregnancyTrackingForm = require('../models/PregnancyTrackingForm');
const ConsultationTransaction = require('../models/ConsultationTransaction');
const PatientImage = require('../models/PatientImage');
const PhilhealthClaim = require('../models/PhilhealthClaim');
const Queue = require('../models/Queue');
const AuditLog = require('../models/AuditLog');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/role');
const { requireAdmissionAccess, requireStaff, requireClinical, requireClinicalSigner, requireAdmissionOps, isClinical } = require('../middleware/role');
const {
  validateAdmission, validateAdmissionUpdate, validateDelivery, validateAdmissionItem,
  validateDischarge, validateReferral, validatePackages, validateMidwifeNote, validateVitals, validateLaborEntry, validateChecklist,
  validateReason, validateItemQuantity, validateNoteCorrection, validateMedication, validateAdmissionClaim, validateNewbornCare
} = require('../middleware/validation');
const User = require('../models/User');
const svc = require('../services/admissionService');
const { onDelivered, onNewbornDied } = require('../services/admissionSync');
const claimExtract = require('../services/claimExtractService');
const { routeError } = require('../utils/routeError');

router.use(auth, requireAdmissionAccess);

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const NO_FOLLOWUP = ['expired', 'transferred', 'absconded'];

function audit(req, action, recordId, oldData, newData, tableName = 'admissions') {
  return AuditLog.create({
    userId: req.user?.id, action, tableName, recordId, oldData, newData, ipAddress: req.ip
  }).catch((e) => console.warn('[audit] failed:', e.message));
}

// Front-desk staff (clinical_staff) only see the redacted ward view — no clinical detail.
const isFrontDesk = (req) => req.user?.role === 'clinical_staff';
const bad = (res, error) => res.status(400).json({ message: error.details?.[0]?.message || error.message });

// The admit form stores BP as free text ("110/70"); the vitals chart needs the two numbers.
function admissionVitals(value) {
  const [sys, dia] = String(value.bp || '').split('/').map((s) => Number(s.trim()));
  return {
    bp_systolic: Number.isFinite(sys) ? sys : null,
    bp_diastolic: Number.isFinite(dia) ? dia : null,
    pulse: value.pulse ?? null,
    resp_rate: value.resp_rate ?? null,
    temperature: value.temperature ?? null
  };
}

// A failed vitals sync must not fail the admission itself.
function syncVitalsQuietly(admissionId, value, userId) {
  return Promise.resolve(Admission.syncAdmissionVitals(admissionId, admissionVitals(value), userId))
    .catch((e) => console.warn('[admissions] vitals sync failed:', e.message));
}

const WARD_FIELDS = ['id', 'patient_id', 'first_name', 'last_name', 'age', 'status', 'admitted_at', 'stay_kind'];
const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k]]));
const priceOrNull = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

// Which beds are taken by whom, so screens can show the ward at a glance.
// The reason for the stay is clinical, so front-desk staff do not get it.
async function wardInfo({ withComplaint = false } = {}) {
  const [settings, active] = await Promise.all([ClinicOption.getSettingsMap(), Admission.listActive()]);
  const totalBeds = Number(settings.ward_beds) || 3;
  const fields = withComplaint ? [...WARD_FIELDS, 'chief_complaint'] : WARD_FIELDS;
  const beds = Array.from({ length: totalBeds }, (_, i) => {
    const found = active.find((a) => a.bed_number === i + 1);
    return { number: i + 1, admission: found ? pick(found, fields) : null };
  });
  return {
    name: settings.ward_name || 'Ward',
    totalBeds,
    bedPrice: priceOrNull(settings.bed_price_per_night),
    freeBeds: beds.filter((b) => !b.admission).map((b) => b.number),
    beds,
    // Newborn stays room-in on the baby bed/crib (RA 7600) — they never take a
    // ward bed, so they are listed apart from mothers truly missing one.
    newborns: active.filter((a) => a.stay_kind === 'newborn' && (!a.bed_number || a.bed_number > totalBeds)).map((a) => pick(a, fields)),
    unassigned: active.filter((a) => a.stay_kind !== 'newborn' && (!a.bed_number || a.bed_number > totalBeds)).map((a) => pick(a, fields))
  };
}

// The packages chosen for a stay, with the clinic's wording and amount (hidden ones too,
// so an old stay still shows what it used).
async function resolvePackages(codes) {
  if (!Array.isArray(codes) || !codes.length) return [];
  const options = await ClinicOption.list({ group: 'package', includeInactive: true });
  return codes
    .map((code) => options.find((o) => o.code === code))
    .filter(Boolean)
    .map((o) => ({ code: o.code, label: o.label, amount: o.price === null || o.price === undefined ? 0 : Number(o.price) }));
}

// Charge for the bed so far (or for the whole stay once it has ended).
// The price always comes from Clinic Settings — one source of truth, so a
// price change applies to every stay, old and new.
function stayBed(admission, discharge, referral, settings) {
  const end = discharge?.discharged_at || referral?.referred_at || new Date();
  return svc.bedCharge({
    bedNumber: admission.bed_number, pricePerNight: priceOrNull(settings?.bed_price_per_night), start: admission.admitted_at, end
  });
}

// Turns the request for one item into the line to save: price, unit and charged flag come from the
// clinic's list; quantity and allergy rules are checked here, not only on the screen.
async function buildItemLine(value, admission) {
  const q = svc.checkQuantity(value.quantity, { confirmLarge: value.confirm_large });
  if (!q.ok) return { fail: { status: q.code === 'LARGE_QUANTITY' ? 409 : 400, body: { code: q.code, message: q.message } } };
  let { label, unit_price: unitPrice, unit } = value;
  let charged = true;
  let priceMissing = false;
  let allergyTags = null;
  let unlisted = false;
  let category = null;
  if (value.option_id) {
    const option = await ClinicOption.findById(value.option_id);
    if (!option || option.option_group !== 'item' || !option.active) {
      return { fail: { status: 400, body: { message: 'That item is not available. Please choose from the list.' } } };
    }
    category = option.category || null;
    label = option.label;
    unit = unit || option.unit || null;
    charged = option.charged !== false;
    allergyTags = option.allergy_tags;
    if (unitPrice === undefined) {
      priceMissing = charged && (option.price === null || option.price === undefined);
      unitPrice = priceMissing ? 0 : Number(option.price);
    }
  } else {
    unlisted = true;
    if (unitPrice === undefined) priceMissing = true;
  }
  let note = null;
  const patient = await Patient.findById(admission.patient_id);
  const allergy = svc.allergyConflict(svc.buildPatientRecord(patient)?.allergies, { label, allergy_tags: allergyTags });
  if (allergy) {
    if (!value.allergy_reason) {
      return { fail: { status: 409, body: { code: 'ALLERGY', allergy, message: `Allergy warning: the patient is allergic to ${allergy}, and ${label} may contain or belong to it. Confirm with a reason to continue.` } } };
    }
    note = `Allergy warning (${allergy}) confirmed: ${value.allergy_reason}`;
  }
  return {
    line: {
      option_id: value.option_id || null, label, unit_price: unitPrice ?? 0, quantity: Number(value.quantity), given_at: value.given_at,
      unit, charged, price_missing: priceMissing, used_for: value.used_for || 'mother', unlisted, note
    },
    category
  };
}

// A patient under 18 needs a guardian as the consent signer, with name and relationship.
function consentProblem(merged, patient) {
  if (!merged.consent_signed) return null;
  const age = svc.ageFromBirthDate(patient?.date_of_birth, patient?.age);
  if (age !== null && age !== undefined && age < 18) {
    if (merged.consent_signer_type !== 'guardian' || !String(merged.consent_by || '').trim() || !String(merged.consent_relationship || '').trim()) {
      return 'The patient is under 18. Consent must be signed by a guardian: choose "Guardian" and enter the name and relationship.';
    }
  }
  return null;
}

// Keeps usage lines in step with newborn care ticked on the Baby step: one line per baby and care item.
async function syncNewbornItems(admission, newborns, userId) {
  const wanted = svc.newbornItemRefs(newborns);
  const live = (await Admission.liveRefKeys(admission.id)) || [];
  const liveKeys = new Set(live.map((r) => r.ref_key));
  for (const ref of wanted) {
    if (liveKeys.has(ref.ref_key)) continue;
    const option = await ClinicOption.findByGroupCode('item', ref.item_code);
    if (!option || !option.active) continue;
    const priceMissing = option.charged !== false && (option.price === null || option.price === undefined);
    await Admission.addItem(admission.id, {
      option_id: option.id, label: option.label, unit_price: priceMissing ? 0 : Number(option.price), quantity: 1,
      unit: option.unit || null, charged: option.charged !== false, price_missing: priceMissing,
      used_for: ref.used_for, ref_key: ref.ref_key
    }, userId);
  }
  const wantedKeys = new Set(wanted.map((r) => r.ref_key));
  for (const row of live) {
    if (/^baby\d+:/.test(row.ref_key) && !wantedKeys.has(row.ref_key)) {
      await Admission.voidItem(admission.id, row.id, 'Removed from the baby\'s care record', userId);
    }
  }
}

// Loads :id into req.admission. Records of finished stays are locked for non-admins.
function loadAdmission({ allowLockedFor = [] } = {}) {
  return async (req, res, next) => {
    try {
      const admission = await Admission.findById(req.params.id);
      if (!admission) return res.status(404).json({ message: 'Admission not found' });
      const locked = !svc.isActiveStatus(admission.status);
      if (locked && req.method !== 'GET' && !allowLockedFor.includes('*') && !isClinical(req)) {
        return res.status(403).json({
          message: 'This stay is already closed. Please ask the clinic administrator to make changes.'
        });
      }
      req.admission = admission;
      next();
    } catch (err) {
      routeError(res, err);
    }
  };
}

// ── Lists ─────────────────────────────────────────────────────────────────
router.get('/current', async (req, res) => {
  try {
    const rows = await Admission.listActive();
    res.json(isFrontDesk(req) ? rows.map(svc.redactAdmission) : rows);
  } catch (err) { routeError(res, err); }
});

router.get('/ward', async (req, res) => {
  try {
    res.json(await wardInfo({ withComplaint: !isFrontDesk(req) }));
  } catch (err) { routeError(res, err); }
});

router.get('/logbook', async (req, res) => {
  try {
    const { month } = req.query;
    if (month && !MONTH_RE.test(month)) return res.status(400).json({ message: 'month must look like 2026-10' });
    res.json(await Admission.logbook({ month }));
  } catch (err) { routeError(res, err); }
});

router.get('/followups', async (req, res) => {
  try {
    const state = ['pending', 'done', 'all'].includes(req.query.state) ? req.query.state : 'pending';
    res.json(await Admission.listFollowups({ state }));
  } catch (err) { routeError(res, err); }
});

router.post('/followups/:id/done', requireAdmissionOps, async (req, res) => {
  try {
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 1000) : null;
    const ok = await Admission.markFollowupDone(req.params.id, req.user.id, notes);
    if (!ok) return res.status(404).json({ message: 'Follow-up not found or already done' });
    // Recording the visit queues the patient for a postnatal consult. Done
    // here (not via POST /queue) so clinical roles don't need queue-write access.
    let queued = null;
    try {
      const patientId = await Admission.followupPatientId(req.params.id);
      if (patientId) queued = await Queue.add(patientId, 'postnatal');
    } catch (e) {
      console.warn('[admissions] could not queue postnatal consult:', e.message);
    }
    await audit(req, 'UPDATE', Number(req.params.id), undefined, { done: true }, 'postpartum_followups');
    res.json({ message: 'Follow-up marked as done', queued });
  } catch (err) { routeError(res, err); }
});

router.post('/followups/:id/missed', requireAdmissionOps, async (req, res) => {
  try {
    const ok = await Admission.markFollowupMissed(req.params.id, req.user.id);
    if (!ok) return res.status(404).json({ message: 'Follow-up not found or already closed' });
    await audit(req, 'UPDATE', Number(req.params.id), undefined, { missed: true }, 'postpartum_followups');
    res.json({ message: 'Follow-up marked as missed' });
  } catch (err) { routeError(res, err); }
});

router.get('/patient/:patientId', async (req, res) => {
  try {
    const rows = await Admission.list({ patientId: req.params.patientId });
    res.json(isFrontDesk(req) ? rows.map(svc.redactAdmission) : rows);
  } catch (err) { routeError(res, err); }
});

// All deliveries + babies on a patient's stays — the mother's pregnancy
// history shows these under her record (normal-flow babies aren't patients).
router.get('/patient/:patientId/deliveries', async (req, res) => {
  try {
    const deliveries = await Admission.findDeliveriesForPatient(req.params.patientId);
    res.json(deliveries);
  } catch (err) { routeError(res, err); }
});

// Latest delivery for a patient — used to prefill postpartum/postnatal care.
router.get('/patient/:patientId/latest-delivery', async (req, res) => {
  try {
    const delivery = await Admission.findLatestDeliveryByPatient(req.params.patientId);
    res.json(delivery || null);
  } catch (err) { routeError(res, err); }
});

// ── Item usage report ────────────────────────────────────────────────────
// How many diapers, gloves, gauze or ampules were used between two dates. Usage only, no stock.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

router.get('/reports/item-usage', requireClinical, async (req, res) => {
  try {
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const weekAgo = new Date(Date.now() + 8 * 3600000 - 6 * 86400000).toISOString().slice(0, 10);
    const { from = weekAgo, to = today, category } = req.query;
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) return res.status(400).json({ message: 'from and to must look like 2026-10-31' });
    if (from > to) return res.status(400).json({ message: 'The start date must be before the end date.' });
    const rows = await Admission.itemUsageReport({ from, to, category: category || undefined });
    if (req.query.format === 'csv') {
      const lines = [['Category', 'Item', 'Unit', 'Quantity used', 'Admissions', 'Amount (for reference)'].map(csvCell).join(',')];
      for (const r of rows) {
        lines.push([r.category, r.label, r.unit, r.total_quantity, r.admissions, r.charged ? r.amount : 'Not charged'].map(csvCell).join(','));
      }
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="item-usage-${from}-to-${to}.csv"`);
      return res.send(lines.join('\r\n'));
    }
    res.json({ from, to, rows });
  } catch (err) { routeError(res, err); }
});

// Staff who can be chosen as attending physician or birth attendant.
// ?all=true widens to every clinic account (e.g. consent witness pickers).
router.get('/staff', requireAdmissionOps, async (req, res) => {
  try {
    res.json((req.query.all === 'true' ? await User.listClinicStaff() : await User.listClinicalStaff()) || []);
  } catch (err) { routeError(res, err); }
});

// Admission and discharge statistics for a period (daily, weekly, monthly or a trimester).
router.get('/reports/summary', requireClinical, async (req, res) => {
  try {
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const { from = today, to = today } = req.query;
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) return res.status(400).json({ message: 'from and to must look like 2026-10-31' });
    if (from > to) return res.status(400).json({ message: 'The start date must be before the end date.' });
    res.json({ from, to, ...(await Admission.statsForRange(from, to)) });
  } catch (err) { routeError(res, err); }
});

// Everything we already know about the patient, so staff do not retype it.
router.get('/prefill/:patientId', requireAdmissionOps, async (req, res) => {
  try {
    const patient = await Patient.findById(req.params.patientId);
    if (!patient) return res.status(404).json({ message: 'Patient not found' });
    const [consultations, pregnancies, active, settings, priorStays, tracking] = await Promise.all([
      Consultation.findByPatientId(patient.id),
      Pregnancy.findByPatientId(patient.id),
      Admission.findActiveByPatient(patient.id),
      ClinicOption.getSettingsMap(),
      Admission.list({ patientId: patient.id }),
      PregnancyTrackingForm.findLatestRowForPatient(patient.id)
    ]);
    const latest = consultations[0] || null;
    const pregnancy = pregnancies.find((p) => p.status === 'Ongoing') || null;
    res.json({
      patient: {
        id: patient.id, first_name: patient.first_name, last_name: patient.last_name, age: patient.age,
        allergies: patient.allergies || null
      },
      record: svc.buildPatientRecord(patient),
      suggestedAdmissionType: svc.suggestAdmissionType({
        priorAdmissions: (priorStays || []).length, consultations: (consultations || []).length
      }),
      latestConsultation: latest && {
        id: latest.id, visit_date: latest.visit_date, chief_complaint: latest.chief_complaint,
        diagnosis: latest.diagnosis, objective: latest.objective, delivery_location: latest.delivery_location
      },
      pregnancy: (pregnancy || tracking) && {
        ...(pregnancy && {
          id: pregnancy.id, lmp: pregnancy.lmp, edd: pregnancy.edd, gp: pregnancy.gp, ob_index: pregnancy.ob_index, weeks: pregnancy.weeks, trimester: pregnancy.trimester
        }),
        tracking: tracking && pick(tracking, ['month_year', 'edd', 'obIndex', 'docSubmitted', 'deliveryDate'])
      },
      activeAdmissionId: active?.id || null,
      suggestedRiskFlags: svc.suggestRiskFlags(patient, pregnancies),
      requireConsent: settings.require_consent !== 'false'
    });
  } catch (err) { routeError(res, err); }
});

router.get('/', async (req, res) => {
  try {
    const { status, month, patient_id: patientId } = req.query;
    if (month && !MONTH_RE.test(month)) return res.status(400).json({ message: 'month must look like 2026-10' });
    const rows = await Admission.list({ status, month, patientId });
    res.json(isFrontDesk(req) ? rows.map(svc.redactAdmission) : rows);
  } catch (err) { routeError(res, err); }
});

// ── Admit ────────────────────────────────────────────────────────────────
router.post('/', requireAdmissionOps, async (req, res) => {
  try {
    const { error, value } = validateAdmission(req.body);
    if (error) return bad(res, error);
    const patient = await Patient.findById(value.patient_id);
    if (!patient) return res.status(404).json({ message: 'Patient not found' });
    const consentIssue = consentProblem(value, patient);
    if (consentIssue) return res.status(400).json({ code: 'GUARDIAN_REQUIRED', message: consentIssue });
    const existing = await Admission.findActiveByPatient(value.patient_id);
    if (existing) {
      return res.status(409).json({
        message: `${patient.first_name} ${patient.last_name} is already admitted. Open the current stay instead.`,
        admissionId: existing.id
      });
    }
    if (!value.pregnancy_id) {
      const pregnancies = await Pregnancy.findByPatientId(value.patient_id);
      value.pregnancy_id = pregnancies.find((p) => p.status === 'Ongoing')?.id ?? null;
    }
    const ward = await wardInfo();
    if (value.bed_number === '' || value.bed_number === null || value.bed_number === undefined) {
      value.bed_number = ward.freeBeds[0] ?? null;
      if (!value.bed_number) {
        return res.status(409).json({
          code: 'WARD_FULL',
          message: `The ${ward.name.toLowerCase()} is full (${ward.totalBeds} of ${ward.totalBeds} beds in use). Discharge a patient first.`
        });
      }
    } else {
      value.bed_number = Number(value.bed_number);
      const bedInfo = ward.beds.find((b) => b.number === value.bed_number);
      if (!bedInfo) return res.status(400).json({ message: `There is no Bed ${value.bed_number}. The ${ward.name.toLowerCase()} has ${ward.totalBeds} beds.` });
      if (bedInfo.admission) {
        return res.status(409).json({
          code: 'BED_TAKEN',
          message: `Bed ${value.bed_number} is taken by ${bedInfo.admission.first_name} ${bedInfo.admission.last_name}. Please choose another bed.`
        });
      }
    }
    if (!value.admission_type) {
      const [priorStays, consultations] = await Promise.all([
        Admission.list({ patientId: value.patient_id }), Consultation.findByPatientId(value.patient_id)
      ]);
      value.admission_type = svc.suggestAdmissionType({
        priorAdmissions: (priorStays || []).length, consultations: (consultations || []).length
      });
    }
    let id;
    try {
      id = await Admission.create(value, req.user.id);
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ code: 'BED_TAKEN', message: 'That bed was just taken. Please choose another bed.' });
      throw err;
    }
    await audit(req, 'CREATE', id, undefined, value);
    await syncVitalsQuietly(id, value, req.user.id);
    res.status(201).json({ id, bed_number: value.bed_number, message: 'Patient admitted' });
  } catch (err) { routeError(res, err); }
});

// ── One stay ────────────────────────────────────────────────────────────
router.get('/:id', loadAdmission(), async (req, res) => {
  try {
    const a = req.admission;
    const [delivery, items, discharge, followups, referral, settings, checklist, stayTransactions] = await Promise.all([
      Admission.getDelivery(a.id), Admission.listItems(a.id), Admission.getDischarge(a.id),
      Admission.listFollowupsForAdmission(a.id), Admission.getReferral(a.id), ClinicOption.getSettingsMap(),
      Admission.getChecklist(a.id),
      Promise.resolve(ConsultationTransaction.findByAdmissionId(a.id)).then((r) => r || []).catch(() => [])
    ]);
    const warnings = [];
    if (settings.require_consent !== 'false' && !a.consent_signed && svc.isActiveStatus(a.status)) {
      warnings.push({ code: 'NO_CONSENT', message: 'Informed consent has not been recorded yet.' });
    }
    const coversPhilhealth = String(a.medicare || '').startsWith('philhealth');
    if (coversPhilhealth && !a.philhealth_pin && !svc.buildPatientRecord(await Patient.findById(a.patient_id))?.philhealth_pin) {
      warnings.push({ code: 'NO_PHILHEALTH_PIN', message: 'PhilHealth coverage is chosen but the member PIN is missing.' });
    }
    const stay = delivery && svc.isActiveStatus(a.status)
      ? svc.checkMinStay(delivery.delivered_at, settings.min_stay_hours) : null;
    if (stay && !stay.ok) {
      warnings.push({
        code: 'MIN_STAY',
        message: `Only ${stay.hoursStayed} hour(s) since delivery. The usual minimum stay is ${stay.requiredHours} hours.`
      });
    }
    const bed = stayBed(a, discharge, referral, settings);
    const itemsSum = svc.itemsTotal(items);
    const totalStatus = svc.incompleteTotal(items, bed);
    const packages = await resolvePackages(a.philhealth_packages);
    const record = svc.buildPatientRecord(await Patient.findById(a.patient_id));
    const [pregnancies, tracking, birth] = await Promise.all([
      Pregnancy.findByPatientId(a.patient_id),
      PregnancyTrackingForm.findLatestRowForPatient(a.patient_id),
      a.stay_kind === 'newborn' ? Admission.findBirthForStay(a.id).catch(() => null) : Promise.resolve(null)
    ]);
    const pregnancy = (pregnancies || []).find(
      (p) => !['delivered', 'discharged', 'completed'].includes(String(p.status || '').toLowerCase())
    ) || (pregnancies || [])[0] || null;
    const bundle = {
      admission: a, record,
      pregnancy: (pregnancy || tracking) && {
        ...(pregnancy && pick(pregnancy, ['id', 'lmp', 'edd', 'gp', 'ob_index', 'weeks', 'trimester'])),
        tracking: tracking && pick(tracking, ['month_year', 'edd', 'obIndex', 'docSubmitted', 'deliveryDate'])
      },
      delivery, items, itemsTotal: itemsSum, totalStatus, bed, wardName: settings.ward_name || 'Ward',
      packages, philhealthTotal: Math.round((packages.reduce((s, p) => s + p.amount, 0) + Number.EPSILON) * 100) / 100,
      grandTotal: Math.round((itemsSum + bed.amount + Number.EPSILON) * 100) / 100,
      discharge, followups, referral, warnings, locked: !svc.isActiveStatus(a.status),
      transaction: stayTransactions[0] || null,
      progress: (await Admission.stepCounts(a.id, { newborn: a.stay_kind === 'newborn' })) || { notes: 0, completeVitals: 0, labor: 0 },
      checklist: checklist || null, checklistDefinition: svc.checklistDefinitionFor(a.stay_kind), dischargeResults: svc.DISCHARGE_RESULTS,
      checklistStatus: svc.checklistStatus({ checklist, hasDelivery: Boolean(delivery), newborn: a.stay_kind === 'newborn' }),
      birth
    };
    res.json(isFrontDesk(req) ? svc.redactBundle(bundle) : bundle);
  } catch (err) { routeError(res, err); }
});

// Clinical chart fields live on the Admit form too, but only clinical roles may
// change them — front desk updates admission paperwork without touching these.
const CLINICAL_ONLY_ADMIT_FIELDS = [
  'chief_complaint', 'admitting_diagnosis', 'bp', 'pulse', 'resp_rate', 'temperature',
  'labor_notes', 'risk_flags', 'notes'
];

router.put('/:id', requireStaff, loadAdmission(), async (req, res) => {
  try {
    const { error, value } = validateAdmissionUpdate(req.body);
    if (error) return bad(res, error);
    if (req.user?.role === 'clinical_staff') {
      for (const f of CLINICAL_ONLY_ADMIT_FIELDS) delete value[f];
    }
    if (value.bed_number !== undefined) {
      const wantsMove = value.bed_number !== '' && value.bed_number !== null && Number(value.bed_number) !== req.admission.bed_number;
      if (!svc.isActiveStatus(req.admission.status) || !wantsMove) {
        delete value.bed_number;
      } else {
        if (req.admission.stay_kind === 'newborn') {
          return res.status(400).json({ message: 'A newborn stay uses the baby bed — it cannot be moved to a ward bed.' });
        }
        value.bed_number = Number(value.bed_number);
        const ward = await wardInfo();
        if (value.bed_number > ward.totalBeds) {
          return res.status(400).json({ message: `There is no Bed ${value.bed_number}. The ${ward.name.toLowerCase()} has ${ward.totalBeds} beds.` });
        }
        const holder = await Admission.findActiveByBed(value.bed_number, req.admission.id);
        if (holder) {
          return res.status(409).json({ code: 'BED_TAKEN', message: `Bed ${value.bed_number} is taken by ${holder.first_name} ${holder.last_name}.` });
        }
      }
    }
    if (value.consent_signed !== undefined || value.consent_signer_type !== undefined || value.consent_by !== undefined || value.consent_relationship !== undefined) {
      const problem = consentProblem({ ...req.admission, ...value }, await Patient.findById(req.admission.patient_id));
      if (problem) return res.status(400).json({ code: 'GUARDIAN_REQUIRED', message: problem });
    }
    try {
      await Admission.update(req.params.id, value);
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ code: 'BED_TAKEN', message: 'That bed was just taken. Please choose another bed.' });
      throw err;
    }
    if (value.bed_number !== undefined && value.bed_number !== req.admission.bed_number) {
      await Admission.logBedMove(req.params.id, req.admission.bed_number, value.bed_number, req.user.id);
    }
    // Only re-sync the arrival reading when the vitals fields were actually submitted.
    if (['bp', 'pulse', 'resp_rate', 'temperature'].some((k) => value[k] !== undefined)) {
      await syncVitalsQuietly(Number(req.params.id), value, req.user.id);
    }
    await audit(req, 'UPDATE', Number(req.params.id), req.admission, value);
    res.json({ message: 'Admission updated' });
  } catch (err) { routeError(res, err); }
});

// "Continue at clinic" for a referral-level warning sign. The reason is required and
// who/when are stamped by the server.
router.post('/:id/risk-ack', requireClinicalSigner, loadAdmission(), async (req, res) => {
  try {
    const { error, value } = validateReason(req.body);
    if (error) return bad(res, error);
    await Admission.acknowledgeRisk(req.params.id, value.reason, req.user.id);
    await audit(req, 'UPDATE', Number(req.params.id), undefined, { risk_ack: true, flags: svc.referralLevelFlags(req.admission.risk_flags) });
    res.status(201).json({ message: 'Decision recorded' });
  } catch (err) { routeError(res, err); }
});

router.post('/:id/status', requireClinicalSigner, loadAdmission(), async (req, res) => {
  try {
    const next = req.body?.status;
    if (next !== 'in_labor') return res.status(400).json({ message: 'Only "in_labor" can be set here. Use the delivery, discharge or referral steps for the others.' });
    if (!svc.canTransition(req.admission.status, next)) {
      return res.status(409).json({ message: `A patient who is "${req.admission.status}" cannot be marked as in labor.` });
    }
    await Admission.setStatus(req.params.id, next);
    await audit(req, 'UPDATE', Number(req.params.id), { status: req.admission.status }, { status: next });
    res.json({ message: 'Marked as in labor' });
  } catch (err) { routeError(res, err); }
});

router.put('/:id/delivery', requireClinicalSigner, loadAdmission(), async (req, res) => {
  try {
    const { error, value } = validateDelivery(req.body);
    if (error) return bad(res, error);
    const a = req.admission;
    if (!['admitted', 'in_labor', 'delivered'].includes(a.status) && !isClinical(req)) {
      return res.status(409).json({ message: 'Delivery cannot be recorded for this stay.' });
    }
    if (value.delivery_type === 'referred') {
      return res.status(400).json({ message: 'Use "Refer patient" to refer during labor or delivery.' });
    }
    const timing = svc.checkDeliveryTime(value.delivered_at, a.admitted_at);
    if (timing) return res.status(400).json({ code: timing.code, message: timing.message });
    // Sex is expected for a live birth (birth reporting) but not a hard gate —
    // staff may need to save the baby's name/weight first and pick the sex later.
    // The Baby step keeps an inline reminder until it is filled in.
    // DOH newborn screening (heel prick) is collected after 24 hours from birth —
    // earlier samples give false results and must be repeated. Rather than
    // rejecting the whole save and losing the baby's other details, drop just
    // the premature screening tick and tell the client to record it later.
    let screeningDeferred = false;
    for (const b of value.newborns || []) {
      if (b.birth_status !== 'live' || !(b.essential_care || []).includes('newborn_screening')) continue;
      const born = b.born_at || value.delivered_at;
      if (born && Date.now() < new Date(born).getTime() + 24 * 3600 * 1000) {
        b.essential_care = b.essential_care.filter((c) => c !== 'newborn_screening');
        screeningDeferred = true;
      }
    }
    if (value.attendant_ids?.length) {
      const staff = (await User.listClinicalStaff()) || [];
      // Ids that no longer resolve to clinical staff (deleted accounts, role
      // changes, legacy rows) are dropped instead of blocking the whole save.
      const validIds = value.attendant_ids.filter((id) => staff.some((s) => Number(s.id) === Number(id)));
      const names = validIds.map((id) => staff.find((s) => Number(s.id) === Number(id)).name);
      // Names already recorded as free text — people outside the staff list —
      // are kept so regenerating the list never loses an attendee. Tokens that
      // are actually leftover ciphertext blobs are dropped, not kept as names.
      const looksEncrypted = (n) => /^[A-Za-z0-9+/]{32,}={0,2}$/.test(n);
      const extra = String(value.attendant || '').split(',').map((n) => n.trim()).filter((n) => n && !names.includes(n) && !looksEncrypted(n));
      value.attendant_ids = validIds;
      value.attendant = [...names, ...extra].join(', ') || null;
    }
    // Gestational age at delivery (WHO): preterm <259d, term 259–293d,
    // post-term ≥294d. Derived from the pregnancy's EDD (LMP + 280 as fallback).
    // Best-effort — a missing pregnancy record must never block the save.
    try {
      const pregnancies = await Pregnancy.findByPatientId(a.patient_id);
      const ongoing = (pregnancies || []).find((p) => String(p.status || '').toLowerCase() === 'ongoing') || (pregnancies || [])[0];
      const due = ongoing?.edd ? new Date(ongoing.edd)
        : ongoing?.lmp ? new Date(new Date(ongoing.lmp).getTime() + 280 * 864e5) : null;
      if (due && !Number.isNaN(due.getTime())) {
        const delivered = new Date(value.delivered_at || Date.now());
        const gaDays = Math.round(280 - (due.getTime() - delivered.getTime()) / 864e5);
        value.gestational_age_days = gaDays;
        value.ga_class = gaDays < 259 ? 'preterm' : gaDays <= 293 ? 'term' : 'post_term';
      }
    } catch (e) {
      console.warn('[admission] could not compute gestational age:', e.message);
    }

    const conflict = svc.deliveryRiskConflict({
      riskFlags: a.risk_flags, ackReason: a.risk_ack_reason, deliveryType: value.delivery_type
    });
    if (conflict) {
      return res.status(409).json({
        code: 'RISK_CONFLICT',
        flags: conflict.flags,
        message: `This patient has a referral-level risk flag (${conflict.labels.join(', ')}). Refer, or confirm with a reason.`
      });
    }
    const deliveryId = await Admission.saveDelivery(a.id, value);
    await syncNewbornItems(a, value.newborns, req.user.id).catch((e) => console.warn('[admission] newborn items sync failed:', e.message));
    await audit(req, 'UPDATE', a.id, undefined, { delivery: value }, 'deliveries');
    onDelivered(a, { delivered_at: value.delivered_at, delivery_type: value.delivery_type, newborns: value.newborns }).catch((e) => console.warn('[admission] pregnancy sync failed:', e.message));
    res.json({
      id: deliveryId, message: 'Delivery recorded', screeningDeferred,
      // Any ticked problem, or a low-weight / low-APGAR baby, should prompt a referral on screen.
      referralPrompt: [
        ...(value.problems || []),
        ...(value.newborns || []).flatMap((b) => svc.newbornReferralReasons(b))
      ]
    });
  } catch (err) { routeError(res, err); }
});

// ── Midwives' Notes ─────────────────────────────────────────────────────
// Date, time and author are set here, never by the browser. Saved notes are locked:
// only the administrator can correct one (and the correction is logged).
const withNoteMeta = (n) => ({ ...n, initials: svc.initialsOf(n.author_name), shift: svc.shiftOf(n.noted_at) });

// Post-discharge update of a baby's care checklist — e.g. heel-prick newborn
// screening done after the family went home. Allowed on closed stays because
// clinical staff legitimately record it at the first postnatal visit.
router.patch('/:id/newborns/:newbornId/care', requireClinical, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    const { error, value } = validateNewbornCare(req.body);
    if (error) return bad(res, error);
    const baby = await Admission.findNewbornForAdmission(req.params.id, req.params.newbornId);
    if (!baby) return res.status(404).json({ message: 'Baby record not found for this stay.' });
    const care = value.essential_care || [];
    const prevCare = typeof baby.essential_care === 'string' ? JSON.parse(baby.essential_care || '[]') : (baby.essential_care || []);
    const wasDone = prevCare.includes('newborn_screening');
    if (!wasDone && care.includes('newborn_screening')) {
      const born = baby.born_at || baby.delivered_at;
      if (born && Date.now() < new Date(born).getTime() + 24 * 3600 * 1000) {
        return res.status(400).json({
          code: 'SCREENING_TOO_EARLY',
          message: 'Newborn screening is done after 24 hours from birth — earlier samples can give false results.'
        });
      }
    }
    await Admission.updateNewbornCare(baby.id, care);
    await audit(req, 'UPDATE', baby.id, { essential_care: baby.essential_care }, { essential_care: care }, 'newborns');
    res.json({ message: 'Baby care updated' });
  } catch (err) { routeError(res, err); }
});

router.get('/:id/notes', requireClinical, loadAdmission(), async (req, res) => {
  try {
    res.json((await Admission.listNotes(req.params.id)).map(withNoteMeta));
  } catch (err) { routeError(res, err); }
});

// The stay's charting log: notes, vitals, labor chart entries and items used,
// newest first — the per-admission version of Monitoring's Midwife's notes feed.
router.get('/:id/charting', requireClinical, loadAdmission(), async (req, res) => {
  try {
    const rows = await Admission.chartingFeed({ admissionId: Number(req.params.id), limit: 500 });
    res.json(rows.map((r) => ({ ...r, initials: svc.initialsOf(r.author_name), shift: svc.shiftOf(r.at) })));
  } catch (err) { routeError(res, err); }
});

router.post('/:id/notes', requireClinicalSigner, loadAdmission(), async (req, res) => {
  try {
    const { error, value } = validateMidwifeNote(req.body);
    if (error) return bad(res, error);
    const id = await Admission.addNote(req.params.id, value.description, req.user.id);
    await audit(req, 'CREATE', id, undefined, { admission_id: Number(req.params.id) }, 'midwife_notes');
    res.status(201).json({ id, message: 'Note saved' });
  } catch (err) { routeError(res, err); }
});

router.put('/:id/notes/:noteId', requireClinical, loadAdmission(), async (req, res) => {
  try {
    const { error, value } = validateNoteCorrection(req.body);
    if (error) return bad(res, error);
    const old = await Admission.findNote(req.params.id, req.params.noteId);
    if (!old) return res.status(404).json({ message: 'Note not found' });
    await Admission.updateNote(req.params.id, req.params.noteId, value.description, value.reason, req.user.id);
    await audit(req, 'UPDATE', Number(req.params.noteId), { description: old.description }, { description: value.description, reason: value.reason }, 'midwife_notes');
    res.json({ message: 'Note corrected. The original text is kept in the history.' });
  } catch (err) { routeError(res, err); }
});

// ── Medications given (clinical record, separate from the items summary) ─────
router.get('/:id/medications', requireClinical, loadAdmission(), async (req, res) => {
  try {
    res.json((await Admission.listMedications(req.params.id)) || []);
  } catch (err) { routeError(res, err); }
});

router.post('/:id/medications', requireClinicalSigner, loadAdmission(), async (req, res) => {
  try {
    const { error, value } = validateMedication(req.body);
    if (error) return bad(res, error);
    const patient = await Patient.findById(req.admission.patient_id);
    const allergy = svc.allergyConflict(svc.buildPatientRecord(patient)?.allergies, { label: value.drug });
    if (allergy && !value.allergy_reason) {
      return res.status(409).json({ code: 'ALLERGY', allergy, message: `Allergy warning: the patient is allergic to ${allergy}. Confirm with a reason to continue.` });
    }
    const note = allergy ? `Allergy warning (${allergy}) confirmed: ${value.allergy_reason}` : null;
    // Optionally bill the drug at the same time: one catalog pick becomes the usage line,
    // linked back so the bill and the medication record never disagree.
    let billLine = null;
    if (value.bill_option_id) {
      const built = await buildItemLine({ option_id: value.bill_option_id, quantity: 1, allergy_reason: value.allergy_reason }, req.admission);
      if (built.fail) return res.status(built.fail.status).json(built.fail.body);
      billLine = built.line;
    }
    const medId = await Admission.addMedication(req.params.id, { ...value, note }, req.user.id);
    if (billLine) {
      const itemId = await Admission.addItem(req.params.id, { ...billLine, ref_key: `med:${medId}`, used_for: 'mother' }, req.user.id);
      await Admission.linkMedicationItem(medId, itemId);
    }
    await audit(req, 'CREATE', medId, undefined, { admission_id: Number(req.params.id), drug: value.drug, billed: Boolean(billLine) }, 'medications_given');
    res.status(201).json({ id: medId, billed: Boolean(billLine), message: billLine ? 'Medication recorded and added to the bill' : 'Medication recorded' });
  } catch (err) { routeError(res, err); }
});

// Read-only history of changes on one admission, for the administrator and doctors.
router.get('/:id/history', requireClinical, loadAdmission(), async (req, res) => {
  try {
    res.json((await AuditLog.forAdmission(req.params.id)) || []);
  } catch (err) { routeError(res, err); }
});

router.get('/:id/bed-moves', requireAdmissionOps, loadAdmission(), async (req, res) => {
  try {
    res.json((await Admission.listBedMoves(req.params.id)) || []);
  } catch (err) { routeError(res, err); }
});

// ── Pre-discharge checklist ─────────────────────────────────────────────
// The patient cannot be discharged home until it is complete and no danger sign is present.
router.put('/:id/checklist', requireAdmissionOps, loadAdmission(), async (req, res) => {
  try {
    const { error, value } = validateChecklist(req.body);
    if (error) return bad(res, error);
    await Admission.saveChecklist(req.params.id, value, req.user.id);
    await audit(req, 'UPDATE', Number(req.params.id), undefined, { checklist: value }, 'discharge_checklists');
    const delivery = await Admission.getDelivery(req.params.id);
    res.json({ message: 'Checklist saved', status: svc.checklistStatus({ checklist: value, hasDelivery: Boolean(delivery), newborn: req.admission.stay_kind === 'newborn' }) });
  } catch (err) { routeError(res, err); }
});

// ── Labor chart ─────────────────────────────────────────────────────────
// Separate from the Midwives' Notes. Time and author are set by the server.
router.get('/:id/labor', requireClinical, loadAdmission(), async (req, res) => {
  try {
    res.json(await Admission.listLabor(req.params.id));
  } catch (err) { routeError(res, err); }
});

router.post('/:id/labor', requireClinicalSigner, loadAdmission(), async (req, res) => {
  try {
    const { error, value } = validateLaborEntry(req.body);
    if (error) return bad(res, error);
    const id = await Admission.addLabor(req.params.id, value, req.user.id);
    await audit(req, 'CREATE', id, undefined, { admission_id: Number(req.params.id) }, 'labor_entries');
    // The chart writes its own narrative: an entry without handwritten notes still
    // leaves a midwife-note summary, so the diary fills itself.
    let autoNote = false;
    if (!String(value.notes || '').trim()) {
      const noteId = await Admission.addNote(req.params.id, svc.laborNoteSummary(value), req.user.id);
      await audit(req, 'CREATE', noteId, undefined, { admission_id: Number(req.params.id), auto: true }, 'midwife_notes');
      autoNote = true;
    }
    // Maternal vitals ride on the same entry — score them like a vitals reading.
    const hasVitals = ['bp_systolic', 'bp_diastolic', 'pulse', 'resp_rate', 'temperature', 'spo2']
      .some((k) => value[k] !== null && value[k] !== undefined && value[k] !== '');
    res.status(201).json({
      id, autoNote, message: 'Labor entry saved',
      ...(hasVitals ? { score: svc.scoreVitals(value, { newborn: req.admission.stay_kind === 'newborn' }), referralReasons: svc.vitalsReferralReasons(value, { newborn: req.admission.stay_kind === 'newborn' }) } : {})
    });
  } catch (err) { routeError(res, err); }
});

// ── Vital signs ─────────────────────────────────────────────────────────
// Each reading is stamped with the server time and the logged-in user, then scored.
router.get('/:id/vitals', requireClinical, loadAdmission(), async (req, res) => {
  try {
    const rows = await Admission.listVitals(req.params.id);
    const isNewborn = req.admission.stay_kind === 'newborn';
    res.json(rows.map((r) => ({ ...r, score: svc.scoreVitals(r, { newborn: isNewborn }) })));
  } catch (err) { routeError(res, err); }
});

router.post('/:id/vitals', requireClinicalSigner, loadAdmission(), async (req, res) => {
  try {
    const { error, value } = validateVitals(req.body);
    if (error) return bad(res, error);
    const id = await Admission.addVitals(req.params.id, value, req.user.id);
    await audit(req, 'CREATE', id, undefined, { admission_id: Number(req.params.id), ...value }, 'admission_vitals');
    const isNewborn = req.admission.stay_kind === 'newborn';
    res.status(201).json({
      id, score: svc.scoreVitals(value, { newborn: isNewborn }), referralReasons: svc.vitalsReferralReasons(value, { newborn: isNewborn }), message: 'Vital signs saved'
    });
  } catch (err) { routeError(res, err); }
});

// ── Items used ──────────────────────────────────────────────────────────
// Allowed even after discharge: some items are only recorded afterwards.
router.post('/:id/items', requireAdmissionOps, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    if (req.admission.status === 'referred' && !isClinical(req)) {
      return res.status(403).json({ message: 'This stay was referred to another facility. Ask the clinic administrator to add items.' });
    }
    const { error, value } = validateAdmissionItem(req.body);
    if (error) return bad(res, error);
    const built = await buildItemLine(value, req.admission);
    if (built.fail) return res.status(built.fail.status).json(built.fail.body);
    const id = await Admission.addItem(req.params.id, built.line, req.user.id);
    // A medicine or antibiotic used in the stay is also a medication given: one entry,
    // recorded as given by whoever logged it, linked so the two records never disagree.
    const isMedication = built.category === 'medicine' || built.category === 'antibiotic' || Boolean(value.dose || value.route);
    let medId = null;
    if (isMedication) {
      medId = await Admission.addMedication(req.params.id, {
        drug: built.line.label, dose: value.dose, route: value.route, given_at: built.line.given_at
      }, req.user.id);
      await Admission.linkMedicationItem(medId, id);
    }
    await audit(req, 'CREATE', id, undefined, { admission_id: Number(req.params.id), label: built.line.label, quantity: built.line.quantity, medication: Boolean(medId) }, 'admission_items');
    res.status(201).json({ id, medication: Boolean(medId), message: medId ? 'Item added — medication recorded' : 'Item added' });
  } catch (err) { routeError(res, err); }
});

// Apply a bundle (for example the "Normal delivery pack") as separate usage lines.
router.post('/:id/items/bundle/:optionId', requireAdmissionOps, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    if (req.admission.status === 'referred' && !isClinical(req)) {
      return res.status(403).json({ message: 'This stay was referred. Ask the clinic administrator to add items.' });
    }
    const bundle = await ClinicOption.findById(req.params.optionId);
    if (!bundle || bundle.option_group !== 'bundle' || !bundle.active || !Array.isArray(bundle.bundle_items)) {
      return res.status(404).json({ message: 'That bundle is not available.' });
    }
    const added = [];
    for (const part of bundle.bundle_items) {
      const option = await ClinicOption.findByGroupCode('item', part.code);
      if (!option || !option.active) continue;
      // No allergy override here: a bundle containing something she is allergic to is refused.
      const built = await buildItemLine({ option_id: option.id, quantity: part.quantity, used_for: 'mother' }, req.admission);
      if (built.fail) return res.status(built.fail.status).json(built.fail.body);
      added.push(await Admission.addItem(req.params.id, built.line, req.user.id));
    }
    await audit(req, 'CREATE', Number(req.params.id), undefined, { bundle: bundle.code, lines: added.length }, 'admission_items');
    res.status(201).json({ added: added.length, message: `${bundle.label} added (${added.length} items)` });
  } catch (err) { routeError(res, err); }
});

// Correct a quantity: the old line is voided (with a reason) and a corrected one is added.
router.put('/:id/items/:itemId', requireAdmissionOps, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    if (req.admission.status === 'referred' && !isClinical(req)) {
      return res.status(403).json({ message: 'This stay was referred. Ask the clinic administrator to change items.' });
    }
    const { error, value } = validateItemQuantity(req.body);
    if (error) return bad(res, error);
    const check = svc.checkQuantity(value.quantity, { confirmLarge: value.confirm_large });
    if (!check.ok) return res.status(check.code === 'LARGE_QUANTITY' ? 409 : 400).json({ code: check.code, message: check.message });
    const newId = await Admission.replaceItem(req.params.id, req.params.itemId, value.quantity, value.reason, req.user.id);
    if (!newId) return res.status(404).json({ message: 'Item not found or already voided' });
    await Admission.moveMedicationItem(Number(req.params.itemId), newId);
    await audit(req, 'UPDATE', Number(req.params.itemId), undefined, { admission_id: Number(req.params.id), quantity: value.quantity, reason: value.reason }, 'admission_items');
    res.json({ id: newId, message: 'Quantity corrected. The old line stays in the history as voided.' });
  } catch (err) { routeError(res, err); }
});

// "Remove" never deletes: the line is voided with a reason, who and when, and leaves the totals.
router.post('/:id/items/:itemId/void', requireAdmissionOps, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    if (req.admission.status === 'referred' && !isClinical(req)) {
      return res.status(403).json({ message: 'This stay was referred. Ask the clinic administrator to remove items.' });
    }
    const { error, value } = validateReason(req.body);
    if (error) return bad(res, error);
    const ok = await Admission.voidItem(req.params.id, req.params.itemId, value.reason, req.user.id);
    if (!ok) return res.status(404).json({ message: 'Item not found or already voided' });
    await Admission.removeLinkedMedications(Number(req.params.itemId));
    await audit(req, 'DELETE', Number(req.params.itemId), { admission_id: Number(req.params.id) }, { voided: true, reason: value.reason }, 'admission_items');
    res.json({ message: 'Item voided. It stays in the history.' });
  } catch (err) { routeError(res, err); }
});

// PhilHealth packages for the stay (delivery, newborn, ...). Part of the payment step,
// so it stays open after discharge just like items do.
router.put('/:id/packages', requireClinical, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    if (req.admission.status === 'referred' && !isClinical(req)) {
      return res.status(403).json({ message: 'This stay was referred. Ask the clinic administrator to change the packages.' });
    }
    const { error, value } = validatePackages(req.body);
    if (error) return bad(res, error);
    if (value.packages.length) {
      const record = svc.buildPatientRecord(await Patient.findById(req.admission.patient_id));
      const covered = String(req.admission.medicare || '').startsWith('philhealth');
      if (!covered || !(req.admission.philhealth_pin || record?.philhealth_pin)) {
        return res.status(409).json({
          code: 'NO_COVERAGE',
          message: 'Choose PhilHealth under Coverage on the Admit step and enter the member PIN before ticking a package.'
        });
      }
    }
    const available = await ClinicOption.list({ group: 'package', includeInactive: false });
    const previous = Array.isArray(req.admission.philhealth_packages) ? req.admission.philhealth_packages : [];
    // Packages that were already on the stay may stay even if the clinic later hid them.
    const unknown = value.packages.filter((c) => !previous.includes(c) && !available.some((o) => o.code === c));
    if (unknown.length) return res.status(400).json({ message: 'One of those packages is not available. Please choose from the list.' });
    await Admission.update(req.params.id, { philhealth_packages: value.packages });
    // Keep an already-open (unsubmitted) claim in step — its package list and
    // expected amount were snapshotted when the row was created.
    try {
      const pkgs = await resolvePackages(value.packages);
      const amount = Math.round(pkgs.reduce((s, p) => s + p.amount, 0) * 100) / 100;
      await PhilhealthClaim.syncClaimPackages(Number(req.params.id), value.packages, amount, req.user.id);
    } catch { /* claim sync is best-effort */ }
    await audit(req, 'UPDATE', Number(req.params.id), { philhealth_packages: previous }, { philhealth_packages: value.packages });
    res.json({ message: 'PhilHealth packages saved' });
  } catch (err) { routeError(res, err); }
});

// PhilHealth patients get a claim row the moment they leave the ward (discharge or
// referral) — and earlier still when the cashier posts the statement of account
// (see consultationTransactions). The encoder picks it up under Transactions →
// PhilHealth Claims afterwards. Never blocks the clinical step.
const { ensureClaimForAdmission, markStepUpClaim, resetStepUpClaim, ensureNewbornCareClaim, logReimbursementEvents } = require('../services/philhealthClaimService');
const maybeCreatePhilhealthClaim = (a, { at, userId } = {}) =>
  ensureClaimForAdmission(a, { dischargedAt: at || new Date(), userId });

// Turn the items used into a Consultation Transaction the front desk can collect.
router.post('/:id/transaction', requireClinical, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    const a = req.admission;
    const [items, discharge, referral, settings] = await Promise.all([
      Admission.listItems(a.id), Admission.getDischarge(a.id), Admission.getReferral(a.id), ClinicOption.getSettingsMap()
    ]);
    const bed = stayBed(a, discharge, referral, settings);
    const packages = await resolvePackages(a.philhealth_packages);
    if (!items.length && !packages.length && bed.amount <= 0) {
      return res.status(400).json({ message: 'Add at least one item used (or choose a PhilHealth package, or set the bed price) first.' });
    }
    const payload = svc.buildTransactionPayload({ items, packages, bed });
    const incomplete = svc.incompleteTotal(items, bed);
    if (incomplete.incomplete && !req.body?.confirm_incomplete) {
      return res.status(409).json({
        code: 'INCOMPLETE_TOTAL',
        message: 'Some items or the bed have no price yet, so this total is not final. Confirm to send it anyway.',
        unpriced: incomplete.unpricedLabels, bedUnpriced: incomplete.bedUnpriced
      });
    }
    const waivedReason = typeof req.body?.waived_reason === 'string' ? req.body.waived_reason.trim().slice(0, 300) : '';
    if (payload.total_amount === 0 && !packages.length && !incomplete.incomplete && !waivedReason) {
      return res.status(409).json({ code: 'ZERO_TOTAL', message: 'The total is 0. Confirm with a reason (for example free or waived) to send it.' });
    }

    const existing = (await ConsultationTransaction.findByAdmissionId(a.id))[0];
    let transactionId;
    if (existing) {
      await ConsultationTransaction.update(existing.id, {
        patient_id: a.patient_id, admission_id: a.id, consultation_id: existing.consultation_id,
        transaction_date: existing.transaction_date, recommendations: existing.recommendations, ...payload
      });
      transactionId = existing.id;
    } else {
      transactionId = await ConsultationTransaction.create({
        patient_id: a.patient_id, admission_id: a.id, created_by: req.user.id,
        recommendations: `Admission #${a.id}: items used during stay${waivedReason ? `. Total waived: ${waivedReason}` : ''}`, ...payload
      });
    }
    await audit(req, existing ? 'UPDATE' : 'CREATE', transactionId, undefined, { admission_id: a.id, ...payload }, 'consultation_transactions');
    // If the stay already has a PhilHealth claim, keep its expected amount in
    // step with the statement of account while it hasn't been filed yet. If it
    // doesn't exist yet, open it now — the encoder can prepare documents while
    // the patient is still admitted.
    try {
      await PhilhealthClaim.syncPackageAmount(a.id, payload.philhealth_total, req.user.id);
      await ensureClaimForAdmission(a.id, { userId: req.user.id });
    } catch { /* claim sync is best-effort — never fail the transaction save */ }
    res.status(existing ? 200 : 201).json({
      id: transactionId, updated: Boolean(existing), total_amount: payload.total_amount,
      message: existing ? 'Transaction updated with the latest items' : 'Transaction created for the front desk'
    });
  } catch (err) { routeError(res, err); }
});

// ── PhilHealth claim record ──────────────────────────────────────────────
// One simple record per PhilHealth stay: what was billed, proof photos, when
// it was filed, and what PhilHealth paid. No workflow — the label is derived.

// awaiting_filing → awaiting_payment → partially_paid → reimbursed.
// Mirrors the worklist label in claims.js — a step-up referral is paid the
// stage benefit, not the delivery package total.
function claimExpected(c) {
  if (c.claim_type === 'step_up_referral' && c.benefit_amount !== null && c.benefit_amount !== undefined) {
    return Number(c.benefit_amount);
  }
  return Number(c.package_amount || 0);
}

function claimLabel(c) {
  if (!c) return null;
  const expected = claimExpected(c);
  const received = c.amount_received === null || c.amount_received === undefined ? null : Number(c.amount_received);
  if (received !== null && (expected <= 0 ? received > 0 : received >= expected)) return 'reimbursed';
  if (received !== null) return 'partially_paid';
  if (c.filed_at || c.status === 'submitted' || c.status === 'returned') return 'awaiting_payment';
  return 'awaiting_filing';
}

async function claimBundle(admissionId) {
  let claim = await PhilhealthClaim.findByAdmissionId(admissionId);
  // First look at a PhilHealth stay opens the record even before discharge —
  // staff can attach the draft claim form while the patient is still admitted.
  if (!claim) {
    const a = await Admission.findById(admissionId);
    if (a && String(a.medicare || '').startsWith('philhealth')) {
      await ensureClaimForAdmission(a.id, { userId: null });
      claim = await PhilhealthClaim.findByAdmissionId(admissionId);
    }
  }
  if (!claim) return { claim: null, label: null, packages: [], attachments: [] };
  const [packages, attachments] = await Promise.all([
    resolvePackages(claim.package_codes),
    PatientImage.listByAdmission(admissionId).catch(() => [])
  ]);
  return {
    claim: { ...claim, label: claimLabel(claim), expected: claimExpected(claim) },
    label: claimLabel(claim),
    packages,
    attachments: (attachments || []).filter((i) => String(i.label || '').startsWith('PhilHealth claim'))
  };
}

router.get('/:id/philhealth-claim', loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    res.json(await claimBundle(Number(req.params.id)));
  } catch (err) { routeError(res, err); }
});

router.patch('/:id/philhealth-claim', requireClinical, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    const { error, value } = validateAdmissionClaim(req.body);
    if (error) return bad(res, error);
    const claim = await PhilhealthClaim.findByAdmissionId(req.params.id);
    if (!claim) return res.status(404).json({ message: 'No PhilHealth claim for this stay.' });
    await PhilhealthClaim.update(claim.id, value, req.user.id);
    const after = await PhilhealthClaim.findById(claim.id);
    await logReimbursementEvents('stay', claim.id, claim, after, req.user.id);
    await audit(req, 'UPDATE', claim.id, undefined, value, 'philhealth_claims');
    res.json(await claimBundle(Number(req.params.id)));
  } catch (err) { routeError(res, err); }
});

// Claim photos — the printed claim form before filing, the submitted proof after.
// Stored as patient_images tagged to this stay; kind picks the slot label.
const CLAIM_IMAGE_RE = /^data:(image\/(?:png|jpe?g|webp|gif));base64,(.+)$/i;
const CLAIM_IMAGE_MAX = 12 * 1024 * 1024;

router.post('/:id/claim-attachments', requireClinical, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    const kind = req.body?.kind === 'proof' ? 'proof' : 'draft';
    const m = CLAIM_IMAGE_RE.exec(String(req.body?.dataUrl || ''));
    if (!m) return res.status(400).json({ message: 'Image must be PNG, JPG, WebP or GIF' });
    const data = Buffer.from(m[2], 'base64');
    if (!data.length) return res.status(400).json({ message: 'The image data is empty' });
    if (data.length > CLAIM_IMAGE_MAX) return res.status(413).json({ message: 'Image too large — keep it under 12 MB' });
    const a = req.admission;
    const id = await PatientImage.create({
      patient_id: a.patient_id,
      admission_id: a.id,
      label: `PhilHealth claim — ${kind === 'proof' ? 'proof of submission' : 'claim form'}`,
      mime: m[1].toLowerCase(),
      data,
      uploaded_by: req.user?.id
    });
    // Best-effort: read filed/paid dates, reference and amount off the photo so
    // staff don't retype what the document already says.
    const extracted = await claimExtract.extractClaimFields({ mime: m[1].toLowerCase(), data }).catch(() => null);
    await audit(req, 'CREATE', id, undefined, { admission_id: a.id, kind, extracted }, 'patient_images');
    res.status(201).json({ id, message: 'Photo attached', extracted });
  } catch (err) { routeError(res, err); }
});

router.delete('/:id/claim-attachments/:imageId', requireClinical, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    const img = await PatientImage.findById(req.params.imageId);
    if (!img || Number(img.admission_id) !== Number(req.params.id) || !String(img.label || '').startsWith('PhilHealth claim')) {
      return res.status(404).json({ message: 'Attachment not found' });
    }
    await PatientImage.remove(img.id);
    await audit(req, 'DELETE', img.id, { admission_id: img.admission_id, label: img.label }, undefined, 'patient_images');
    res.json({ message: 'Photo removed' });
  } catch (err) { routeError(res, err); }
});

// ── Discharge ────────────────────────────────────────────────────────────
router.post('/:id/discharge', requireClinicalSigner, loadAdmission(), async (req, res) => {
  try {
    const { error, value } = validateDischarge(req.body);
    if (error) return bad(res, error);
    const a = req.admission;
    if (!svc.canTransition(a.status, 'discharged')) {
      return res.status(409).json({ message: 'This patient cannot be discharged yet. Record the delivery first, or refer the patient.' });
    }
    const reason = svc.DISCHARGE_REASONS.find((r) => r.code === value.disposition);
    if (!reason) {
      return res.status(400).json({ message: 'Please choose why the patient is going home from the list.' });
    }
    const conditionProblem = svc.dischargeConditionProblem(value);
    if (conditionProblem) return res.status(400).json({ code: 'BAD_CONDITION', message: conditionProblem });
    const [delivery, settings] = await Promise.all([Admission.getDelivery(a.id), ClinicOption.getSettingsMap()]);
    if (!svc.CHECKLIST_EXEMPT_DISPOSITIONS.includes(value.disposition)) {
      const check = svc.checklistStatus({ checklist: await Admission.getChecklist(a.id), hasDelivery: Boolean(delivery), newborn: a.stay_kind === 'newborn' });
      if (check.dangerPresent.length) {
        return res.status(409).json({
          code: 'DANGER_SIGNS',
          message: 'A danger sign was found, so the patient should not go home. Refer the patient to the hospital immediately.'
        });
      }
      if (!check.complete) {
        return res.status(409).json({
          code: 'CHECKLIST_INCOMPLETE',
          missing: check.missing,
          message: 'Please finish the pre-discharge checklist before sending the patient home.'
        });
      }
    }
    const blockers = svc.dischargeBlockers({
      delivery, riskFlags: a.risk_flags, riskAckReason: a.risk_ack_reason,
      disposition: value.disposition, hasOverride: Boolean(value.override_reason)
    });
    if (blockers.length) {
      return res.status(409).json({ code: blockers[0].code, blockers, message: blockers.map((b) => b.message).join(' ') });
    }
    // Minimum stay runs from the birth. A newborn stay has no delivery row of
    // its own — the clock starts at the birth recorded on the mother's stay,
    // so a baby cannot be discharged minutes after being born.
    let minStayStart = delivery?.delivered_at || null;
    if (!minStayStart && a.stay_kind === 'newborn' && a.mother_admission_id) {
      minStayStart = (await Admission.getDelivery(a.mother_admission_id))?.delivered_at || null;
    }
    if (minStayStart && !value.override_reason) {
      const stay = svc.checkMinStay(minStayStart, settings.min_stay_hours);
      if (!stay.ok) {
        return res.status(409).json({
          code: 'MIN_STAY',
          message: `Only ${stay.hoursStayed} hour(s) since delivery. The usual minimum stay is ${stay.requiredHours} hours. Add a reason to discharge earlier.`
        });
      }
    }
    const dischargedAt = value.discharged_at ? new Date(value.discharged_at) : new Date();
    const followups = delivery && !NO_FOLLOWUP.includes(value.disposition)
      ? svc.followupDueDates(dischargedAt, svc.parseOffsets(settings.followup_offsets_hours)) : [];
    const id = await Admission.discharge(a.id, { ...value, discharged_at: dischargedAt }, req.user.id, followups);
    await maybeCreatePhilhealthClaim(a, { at: dischargedAt, userId: req.user.id });
    try { await PhilhealthClaim.stampDischarged(a.id, dischargedAt, req.user.id); } catch { /* best-effort */ }
    await ensureNewbornCareClaim(a, { dischargedAt, userId: req.user.id });
    if (a.stay_kind === 'newborn' && value.disposition === 'expired' && value.death_of === 'newborn') {
      onNewbornDied(a, { discharged_at: dischargedAt }).catch((e) => console.warn('[admission] newborn death history sync failed:', e.message));
    }
    await audit(req, 'UPDATE', a.id, { status: a.status }, { status: 'discharged', disposition: value.disposition }, 'admissions');
    res.status(201).json({ id, followups: followups.length, message: 'Patient discharged' });
  } catch (err) { routeError(res, err); }
});

// ── Referral to another facility ─────────────────────────────────────────
router.post('/:id/referral', requireClinicalSigner, loadAdmission(), async (req, res) => {
  try {
    const { error, value } = validateReferral(req.body);
    if (error) return bad(res, error);
    if (!svc.canTransition(req.admission.status, 'referred')) {
      return res.status(409).json({ message: `A patient who is "${req.admission.status}" cannot be referred.` });
    }
    const id = await Admission.refer(req.params.id, value, req.user.id);
    // Delivered here, then referred on = PhilHealth step-up referral benefit,
    // not the normal delivery claim. Only when a delivery was actually recorded.
    const hadDelivery = Boolean(await Admission.getDelivery(req.params.id));
    if (hadDelivery && value.step_up_stage && value.step_up_stage !== 'not_applicable') {
      await markStepUpClaim(req.params.id, value.step_up_stage, req.user.id);
    }
    await maybeCreatePhilhealthClaim(req.admission, { at: new Date(), userId: req.user.id });
    try { await PhilhealthClaim.stampDischarged(Number(req.params.id), new Date(), req.user.id); } catch { /* best-effort */ }
    await ensureNewbornCareClaim(req.admission, { dischargedAt: new Date(), userId: req.user.id });
    await audit(req, 'UPDATE', Number(req.params.id), { status: req.admission.status }, { status: 'referred', facility: value.facility });
    res.status(201).json({ id, message: 'Patient referred' });
  } catch (err) { routeError(res, err); }
});

// Step-up referral, hybrid flow: mother referred after delivery, baby stays.
// Creates the baby's own patient record + admission so charting, medications
// and billing work normally; the baby is discharged separately when well.
router.post('/:id/newborn-stay', requireClinical, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    const newbornId = Number(req.body?.newborn_id);
    if (!Number.isInteger(newbornId) || newbornId <= 0) {
      return res.status(400).json({ message: 'Choose which baby is staying at the clinic.' });
    }
    if (!['referred', 'delivered', 'discharged'].includes(req.admission.status)) {
      return res.status(409).json({ message: 'A newborn stay can only be created once the mother has delivered and is referred or discharged.' });
    }
    const result = await Admission.createNewbornStay({ motherAdmissionId: Number(req.params.id), newbornId, userId: req.user.id });
    await audit(req, 'CREATE', result.admissionId, undefined, { newborn_stay: true, mother_admission: Number(req.params.id), newborn_id: newbornId }, 'admissions');
    res.status(201).json({ ...result, message: 'Newborn stay created' });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message });
    routeError(res, err);
  }
});

// A doctor (or the administrator) can undo a referral with a reason; the locked steps reopen.
router.post('/:id/referral/reverse', requireClinical, loadAdmission({ allowLockedFor: ['*'] }), async (req, res) => {
  try {
    const { error, value } = validateReason(req.body);
    if (error) return bad(res, error);
    if (req.admission.status !== 'referred') {
      return res.status(409).json({ message: 'This stay is not marked as referred.' });
    }
    const ok = await Admission.reverseReferral(req.params.id, value.reason, req.user.id);
    if (!ok) return res.status(404).json({ message: 'No active referral found for this stay.' });
    await resetStepUpClaim(Number(req.params.id), req.user.id);
    await audit(req, 'UPDATE', Number(req.params.id), { status: 'referred' }, { status: 'admitted', reversed: true }, 'referrals');
    res.json({ message: 'Referral reversed. The stay is open again.' });
  } catch (err) { routeError(res, err); }
});

module.exports = router;
