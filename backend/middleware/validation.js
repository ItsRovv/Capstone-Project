const Joi = require('joi');
const { CHECKLIST_ITEMS, DANGER_SIGNS, NEWBORN_CHECKLIST_ITEMS, NEWBORN_DANGER_SIGNS, DISCHARGE_RESULTS, ITEM_UNITS } = require('../services/admissionService');
const { sanitizeObject, sanitizeDeep } = require('../utils/sanitizer');
const { REQUIRED_VITALS, VALID_RANGES } = require('../config/clinicalThresholds');

// ── Personal Information (Mother / Father / Emergency contact) — OB patients ──
const personInfoSchema = Joi.object({
  name: Joi.string().trim().max(150).allow(null, ''),
  birthday: Joi.date().iso().allow(null, ''),
  age: Joi.alternatives(Joi.number().integer().min(0).max(150), Joi.string().trim().max(10)).allow(null, ''),
  blood_type: Joi.string().trim().max(5).allow(null, ''),
  civil_status: Joi.string().trim().max(30).allow(null, ''),
  occupation: Joi.string().trim().max(100).allow(null, ''),
  educational_attainment: Joi.string().trim().max(150).allow(null, ''),
  birthplace: Joi.string().trim().max(150).allow(null, ''),
  nationality: Joi.string().trim().max(60).allow(null, ''),
  religion: Joi.string().trim().max(80).allow(null, ''),
  phone: Joi.string().trim().max(30).allow(null, ''),
  fb_messenger: Joi.string().trim().max(150).allow(null, ''),
  address: Joi.string().trim().max(500).allow(null, '')
}).unknown(true);

const emergencyContactSchema = Joi.object({
  name: Joi.string().trim().max(150).allow(null, ''),
  relationship: Joi.string().trim().max(50).allow(null, ''),
  birthday: Joi.date().iso().allow(null, ''),
  age: Joi.alternatives(Joi.number().integer().min(0).max(150), Joi.string().trim().max(10)).allow(null, ''),
  phone: Joi.string().trim().max(30).allow(null, ''),
  fb_messenger: Joi.string().trim().max(150).allow(null, ''),
  address: Joi.string().trim().max(500).allow(null, '')
}).unknown(true);

const personalInfoSchema = Joi.object({
  mother: personInfoSchema,
  father: personInfoSchema,
  mommy: personInfoSchema,
  daddy: personInfoSchema,
  emergency_contact: emergencyContactSchema
}).unknown(true).allow(null);

// ── Medical Information (allergies, medications, illness history) ──────────
const illnessRowSchema = Joi.object({
  condition: Joi.string().trim().max(150),
  personal: Joi.boolean(),
  family: Joi.boolean(),
  remarks: Joi.string().trim().max(500).allow(null, '')
}).unknown(true);

const highRiskEntrySchema = Joi.object({
  personal: Joi.boolean(),
  family: Joi.boolean(),
  remarks: Joi.string().trim().max(500).allow(null, '')
}).unknown(true);

const medicalInfoSchema = Joi.object({
  drug_food_allergies: Joi.array().items(Joi.string().trim().max(150)),
  medications_supplements: Joi.array().items(Joi.string().trim().max(150)),
  illness_history: Joi.array().items(illnessRowSchema),
  high_risk_behavior: Joi.object({
    smoking: highRiskEntrySchema,
    alcohol_intake: highRiskEntrySchema
  }).unknown(true)
}).unknown(true).allow(null);

// ── Patient validation schema ───────────────────────────────────────────────
// Trims whitespace, enforces max lengths, rejects unexpected keys, and
// sanitizes HTML from free-text fields before returning.
const patientSchema = Joi.object({
  first_name: Joi.string().trim().min(1).max(100).required(),
  last_name: Joi.string().trim().min(1).max(100).required(),
  date_of_birth: Joi.date().iso().allow(null, ''),
  age: Joi.number().integer().min(0).max(150).allow(null, ''),
  sex: Joi.string().valid('Male', 'Female', 'Other').allow(null, ''),
  address: Joi.string().trim().max(500).allow(null, ''),
  contact_number: Joi.string().trim().max(30).allow(null, ''),
  emergency_contact: Joi.string().trim().max(150).allow(null, ''),
  allergies: Joi.string().trim().max(1000).allow(null, ''),
  personal_info: personalInfoSchema,
  medical_info: medicalInfoSchema
}).unknown(false);

// Fields that may contain HTML-like user input and need sanitization
const PATIENT_SANITIZE_FIELDS = ['address', 'allergies', 'emergency_contact'];
// Nested JSON fields that need deep (recursive) sanitization
const PATIENT_DEEP_SANITIZE_FIELDS = ['personal_info', 'medical_info'];

// ── Consultation validation schema ──────────────────────────────────────────
const consultationSchema = Joi.object({
  patient_id: Joi.number().integer().positive().required(),
  doctor_id: Joi.number().integer().positive().allow(null, ''),
  visit_date: Joi.date(),
  raw_notes: Joi.string().trim().max(5000).allow(null, ''),
  structured_notes: Joi.string().trim().max(10000).allow(null, ''),
  chief_complaint: Joi.string().trim().max(500).allow(null, ''),
  diagnosis: Joi.string().trim().max(500).allow(null, ''),
  prescription: Joi.string().trim().max(1000).allow(null, ''),
  subjective: Joi.string().trim().max(2000).allow(null, ''),
  objective: Joi.string().trim().max(2000).allow(null, ''),
  assessment: Joi.string().trim().max(2000).allow(null, ''),
  plan: Joi.string().trim().max(2000).allow(null, ''),
  delivery_location: Joi.string().trim().max(100).allow(null, ''),
  consultation_type: Joi.string().valid('normal', 'prenatal', 'postnatal').default('normal'),
  prenatal_data: Joi.object().unknown(true).allow(null),
  postnatal_data: Joi.object().unknown(true).allow(null),
  next_visit: Joi.date().allow(null, ''),
  consult_start: Joi.string().trim().max(8).allow(null, ''),
  consult_end: Joi.string().trim().max(8).allow(null, ''),
  philhealth_package: Joi.string().trim().max(20).allow(null, ''),
  philhealth_pin: Joi.string().trim().max(20).allow(null, ''),
  // Items picked in the consult form — transient; the consultation transaction
  // created from them is the record of charge.
  rx_items: Joi.array().items(Joi.object({
    id: Joi.string().trim().max(120).required(),
    label: Joi.string().trim().max(150).required(),
    price: Joi.number().min(0).default(0),
    quantity: Joi.number().integer().min(1).default(1),
    custom: Joi.boolean().default(false),
    hint: Joi.string().trim().max(200).allow('', null),
    covered: Joi.boolean().default(false),
    covered_price: Joi.number().min(0).default(0)
  })).max(50).allow(null),
  ai_summary_used: Joi.boolean()
}).unknown(false);

const CONSULTATION_SANITIZE_FIELDS = ['raw_notes', 'structured_notes', 'chief_complaint', 'diagnosis', 'prescription', 'subjective', 'objective', 'assessment', 'plan', 'delivery_location'];

// ── Consultation Transaction validation schema (PhilHealth packages + vitamins + recs) ──
const transactionPackageSchema = Joi.object({
  code: Joi.string().trim().max(30).required(),
  label: Joi.string().trim().max(150).required(),
  amount: Joi.number().min(0).required()
}).unknown(false);

const transactionVitaminSchema = Joi.object({
  id: Joi.string().trim().max(100).required(),
  label: Joi.string().trim().max(150).required(),
  price: Joi.number().min(0).required(),
  quantity: Joi.number().integer().min(1).default(1),
  charged: Joi.boolean().default(true),
  no_price: Joi.boolean().default(false),
  custom: Joi.boolean().default(false),
  covered: Joi.boolean().default(false),
  covered_price: Joi.number().min(0).default(0)
}).unknown(false);

const consultationTransactionSchema = Joi.object({
  patient_id: Joi.number().integer().positive().required(),
  consultation_id: Joi.number().integer().positive().allow(null, ''),
  admission_id: Joi.number().integer().positive().allow(null, ''),
  transaction_date: Joi.date(),
  packages: Joi.array().items(transactionPackageSchema).default([]),
  vitamins: Joi.array().items(transactionVitaminSchema).default([]),
  recommendations: Joi.string().trim().max(3000).allow(null, ''),
  total_amount: Joi.number().min(0).default(0),
  philhealth_total: Joi.number().min(0).default(0)
}).unknown(false);

const TRANSACTION_SANITIZE_FIELDS = ['recommendations'];

function validatePatient(data) {
  const result = patientSchema.validate(data);
  if (result.error) return result;
  // Strip dangerous HTML after Joi passes
  result.value = sanitizeObject(result.value, PATIENT_SANITIZE_FIELDS);
  for (const field of PATIENT_DEEP_SANITIZE_FIELDS) {
    if (result.value[field] !== undefined) {
      result.value[field] = sanitizeDeep(result.value[field]);
    }
  }
  return result;
}

function validateConsultation(data) {
  const result = consultationSchema.validate(data);
  if (result.error) return result;
  result.value = sanitizeObject(result.value, CONSULTATION_SANITIZE_FIELDS);
  if (result.value.prenatal_data !== undefined) {
    result.value.prenatal_data = sanitizeDeep(result.value.prenatal_data);
  }
  if (result.value.postnatal_data !== undefined) {
    result.value.postnatal_data = sanitizeDeep(result.value.postnatal_data);
  }
  return result;
}

function validateConsultationTransaction(data) {
  const result = consultationTransactionSchema.validate(data);
  if (result.error) return result;
  result.value = sanitizeObject(result.value, TRANSACTION_SANITIZE_FIELDS);
  return result;
}


// ── Admission, delivery & discharge ─────────────────────────────────────────
const shortText = (max) => Joi.string().trim().max(max).allow(null, '');
const optionCode = Joi.string().trim().max(60);

// Admission internal examination — same findings the prenatal form records.
const internalExamSchema = Joi.object({
  ie_done: Joi.string().valid('Y', 'N').allow(null, ''),
  ie_dilation: Joi.alternatives().try(Joi.number().min(0).max(10), Joi.string().trim().max(10).allow(null, '')).allow(null, ''),
  ie_effacement: Joi.alternatives().try(Joi.number().integer().min(0).max(100), Joi.string().trim().max(10).allow(null, '')).allow(null, ''),
  ie_station: Joi.string().trim().max(10).allow(null, ''),
  ie_presentation: Joi.string().trim().max(30).allow(null, ''),
  ie_membranes: Joi.string().valid('intact', 'ruptured').allow(null, ''),
  ie_bleeding: Joi.string().valid('none', 'light', 'moderate', 'heavy').allow(null, ''),
  ie_remarks: shortText(500)
}).unknown(false).allow(null);

const admissionSchema = Joi.object({
  patient_id: Joi.number().integer().positive().required(),
  pregnancy_id: Joi.number().integer().positive().allow(null, ''),
  admitted_at: Joi.date(),
  chief_complaint: shortText(1000),
  admitting_diagnosis: shortText(1000),
  bp: shortText(20),
  pulse: Joi.number().integer().min(20).max(250).allow(null, ''),
  resp_rate: Joi.number().integer().min(5).max(80).allow(null, ''),
  temperature: Joi.number().min(30).max(45).allow(null, ''),
  labor_notes: shortText(3000),
  risk_flags: Joi.array().items(optionCode).max(40).default([]),
  consent_signed: Joi.boolean(),
  consent_by: shortText(150),
  philhealth_packages: Joi.array().items(optionCode).max(10).default([]),
  notes: shortText(3000),
  bed_number: Joi.number().integer().min(1).max(50).allow(null, ''),
  admission_type: Joi.string().valid('new', 'old', 'former_opd').allow(null, ''),
  attending_physician: shortText(150),
  referred_by: shortText(200),
  social_service_class: Joi.string().valid('A', 'B', 'C', 'D').allow(null, ''),
  hospitalization_plan: shortText(200),
  health_insurance_name: shortText(200),
  medicare: Joi.string().valid('none', 'philhealth_member', 'philhealth_dependent', 'sss', 'gsis', 'owwa', 'indigent', 'private', 'others').allow(null, ''),
  philhealth_pin: shortText(30),
  consent_signer_type: Joi.string().valid('patient', 'partner', 'guardian', 'other').allow(null, ''),
  consent_relationship: shortText(100),
  consent_date: Joi.date().allow(null, ''),
  consent_witness: shortText(150),
  attending_user_id: Joi.number().integer().positive().allow(null, ''),
  medicare_other: shortText(200),
  informant_name: shortText(200),
  informant_address: shortText(500),
  informant_relationship: shortText(100),
  icd_code: shortText(30),
  internal_exam: internalExamSchema,
  // Newborn-stay admission assessment — feeding, jaundice and observed danger
  // signs recorded on the baby's own Admit step (DOH ENC observation items).
  newborn_assessment: Joi.object({
    feeding: Joi.string().valid('well', 'difficulty', 'not_feeding').allow(null, ''),
    jaundice: Joi.string().valid('none', 'face', 'palms_soless').allow(null, ''),
    danger_signs: Joi.array().items(Joi.string().max(40)).max(20).default([])
  }).unknown(false).allow(null)
}).unknown(false);

const admissionUpdateSchema = admissionSchema.fork(['patient_id'], (f) => f.forbidden());

const newbornSchema = Joi.object({
  // Existing rows come back with their id so a re-save updates in place and
  // keeps stay_admission_id; new babies have no id and are inserted.
  id: Joi.number().integer().positive().allow(null, ''),
  name: shortText(150),
  sex: Joi.string().valid('Male', 'Female', 'Other').allow(null, ''),
  birth_status: Joi.string().valid('live', 'stillbirth', 'early_neonatal_death', 'late_neonatal_death').default('live'),
  born_at: Joi.date().allow(null, ''),
  death_at: Joi.date().allow(null, ''),
  death_cause: shortText(500),
  weight_grams: Joi.number().integer().min(VALID_RANGES.birth_weight_grams[0]).max(VALID_RANGES.birth_weight_grams[1]).allow(null, ''),
  length_cm: Joi.number().min(20).max(70).allow(null, ''),
  head_circumference_cm: Joi.number().min(15).max(50).allow(null, ''),
  chest_circumference_cm: Joi.number().min(15).max(60).allow(null, ''),
  abdominal_circumference_cm: Joi.number().min(15).max(60).allow(null, ''),
  apgar_1: Joi.number().integer().min(0).max(10).allow(null, ''),
  apgar_5: Joi.number().integer().min(0).max(10).allow(null, ''),
  essential_care: Joi.array().items(optionCode).max(30).default([]),
  size_class: Joi.string().valid('SGA', 'AGA', 'LGA').allow(null, ''),
  notes: shortText(2000)
}).unknown(false);

// Post-discharge update of a baby's care checklist (e.g. newborn screening
// done after the family went home).
const newbornCareSchema = Joi.object({
  essential_care: Joi.array().items(optionCode).max(30).required()
}).unknown(false);

const DELIVERY_PROBLEMS = ['prolonged_labor', 'fetal_distress', 'shoulder_dystocia', 'cord_around_neck', 'heavy_bleeding', 'retained_placenta', 'severe_tear'];

const deliverySchema = Joi.object({
  delivered_at: Joi.date(),
  delivery_type: Joi.string().valid('nsd', 'referred', 'assisted', 'other').allow(null, ''),
  attendant: shortText(300),
  attendant_ids: Joi.array().items(Joi.number().integer().positive()).unique().max(6).default([]),
  complications: shortText(2000),
  problems: Joi.array().items(Joi.string().valid(...DELIVERY_PROBLEMS)).unique().max(DELIVERY_PROBLEMS.length).default([]),
  placenta: Joi.string().valid('complete', 'incomplete').allow(null, ''),
  placenta_at: Joi.date().allow(null, ''),
  blood_loss_ml: Joi.number().integer().min(0).max(5000).allow(null, ''),
  perineum: Joi.string().valid('intact', 'tear_1', 'tear_2', 'episiotomy').allow(null, ''),
  oxytocin_given: Joi.boolean().allow(null),
  oxytocin_at: Joi.date().allow(null, ''),
  newborns: Joi.array().items(newbornSchema).max(10).default([])
}).unknown(false);

const admissionItemSchema = Joi.object({
  option_id: Joi.number().integer().positive().allow(null, ''),
  label: Joi.string().trim().max(150),
  unit_price: Joi.number().min(0).max(1000000),
  quantity: Joi.number().integer().greater(0).max(1000).default(1),
  given_at: Joi.date(),
  unit: Joi.string().valid(...ITEM_UNITS),
  used_for: Joi.string().pattern(/^(mother|baby_(10|[1-9]))$/).default('mother'),
  dose: Joi.string().trim().max(80).allow('', null),
  route: Joi.string().trim().max(40).allow('', null),
  confirm_large: Joi.boolean(),
  allergy_reason: Joi.string().trim().min(3).max(500)
}).or('option_id', 'label').unknown(false);

const itemQuantitySchema = Joi.object({
  quantity: Joi.number().integer().greater(0).max(1000).required(),
  reason: Joi.string().trim().min(3).max(500).required(),
  confirm_large: Joi.boolean()
}).unknown(false);

const dischargeSchema = Joi.object({
  disposition: Joi.string().trim().max(60).required(),
  discharged_at: Joi.date(),
  final_diagnosis: shortText(1000),
  instructions: shortText(3000),
  override_reason: shortText(500),
  mother_condition: Joi.string().valid('improved', 'unchanged', 'worse').allow(null, ''),
  newborn_condition: Joi.string().valid('well', 'needs_monitoring', 'referred', 'died', 'na').allow(null, ''),
  follow_up_date: Joi.date().allow(null, ''),
  death_of: Joi.string().valid('mother', 'newborn').allow(null, ''),
  death_cause: shortText(500),
  death_at: Joi.date().allow(null, ''),
  results: Joi.array().items(Joi.string().valid(...DISCHARGE_RESULTS.map((r) => r.code))).unique().max(DISCHARGE_RESULTS.length).default([])
}).unknown(false);

const referralSchema = Joi.object({
  facility: Joi.string().trim().min(1).max(200).required(),
  reason: shortText(2000),
  referred_at: Joi.date(),
  departed_at: Joi.date(),
  arrived_at: Joi.date().allow(null, ''),
  transport: shortText(100),
  notes: shortText(2000),
  // PhilHealth step-up referral benefit stage (post-delivery referral).
  step_up_stage: Joi.string().valid('stage_1', 'stage_2', 'stage_3', 'not_applicable').allow(null, '')
}).unknown(false);

// PhilHealth claim: documents are the encoder's checklist; status changes carry
// the PhilHealth reference details. Statuses themselves are checked in the model.
const claimUpdateSchema = Joi.object({
  patient_name: shortText(150),
  member_pin: shortText(30),
  package_amount: Joi.number().min(0).max(9999999),
  claim_number: shortText(60),
  transmittal_no: shortText(60),
  transmission_control_no: shortText(60),
  deficiency_note: shortText(2000),
  denial_reason: shortText(2000),
  notes: shortText(2000),
  documents: Joi.object({
    pin: Joi.boolean(), consent_form: Joi.boolean(), philhealth_id: Joi.boolean(),
    partograph: Joi.boolean(), claim_forms: Joi.boolean()
  }).unknown(false)
}).unknown(false);

// The simplified claim record on an admission — staff only ever fill these.
const admissionClaimSchema = Joi.object({
  filed_at: Joi.date().allow(null, ''),
  transmittal_no: shortText(60),
  amount_received: Joi.number().min(0).max(9999999).allow(null, ''),
  paid_at: Joi.date().allow(null, ''),
  notes: shortText(2000)
}).unknown(false);

const claimStatusSchema = Joi.object({
  status: Joi.string().trim().required(),
  claim_number: shortText(60),
  transmittal_no: shortText(60),
  transmission_control_no: shortText(60),
  filed_at: Joi.date().allow(null, ''),
  paid_at: Joi.date().allow(null, ''),
  amount_received: Joi.number().min(0).max(9999999).allow(null, ''),
  deficiency_note: shortText(2000),
  denial_reason: shortText(2000),
  notes: shortText(2000)
}).unknown(false);

const OPTION_GROUPS = ['discharge_reason', 'delivery_type', 'risk_flag', 'newborn_care', 'package', 'item', 'vitamin', 'consult_package', 'bundle'];

const clinicOptionSchema = Joi.object({
  option_group: Joi.string().valid(...OPTION_GROUPS).required(),
  code: Joi.string().trim().lowercase().pattern(/^[a-z0-9_]+$/).max(60),
  label: Joi.string().trim().min(1).max(150).required(),
  price: Joi.number().min(0).max(1000000).allow(null, ''),
  category: shortText(40),
  unit: Joi.string().valid(...ITEM_UNITS).allow(null, ''),
  charged: Joi.boolean(),
  allergy_tags: shortText(200),
  bundle_items: Joi.array().items(Joi.object({
    code: Joi.string().trim().max(60).required(),
    quantity: Joi.number().integer().min(1).max(100).required()
  })).max(30).allow(null),
  active: Joi.boolean(),
  sort_order: Joi.number().integer().min(0).max(10000)
}).unknown(false);

const clinicOptionUpdateSchema = clinicOptionSchema.fork(['option_group', 'label'], (f) => f.optional());

const SETTING_RULES = {
  min_stay_hours: Joi.number().integer().min(0).max(240).required(),
  followup_offsets_hours: Joi.string().trim().pattern(/^\d+(\s*,\s*\d+){0,5}$/).max(40).required(),
  require_consent: Joi.boolean().required(),
  ward_name: Joi.string().trim().min(1).max(40).required(),
  ward_beds: Joi.number().integer().min(1).max(50).required(),
  bed_price_per_night: Joi.alternatives(Joi.number().min(0).max(100000), Joi.string().valid('')).required(),
  clinic_address: Joi.string().trim().max(200).allow('').required(),
  clinic_tin: Joi.string().trim().max(30).allow('').required(),
  clinic_phone: Joi.string().trim().max(40).allow('').required(),
  queue_display_key: Joi.string().trim().max(60).allow('').required()
};

const ADMISSION_TEXT = ['chief_complaint', 'admitting_diagnosis', 'labor_notes', 'consent_by', 'consent_witness', 'notes', 'bp', 'attending_physician',
  'referred_by', 'hospitalization_plan', 'health_insurance_name', 'medicare_other',
  'informant_name', 'informant_address', 'informant_relationship', 'icd_code'];

const midwifeNoteSchema = Joi.object({
  description: Joi.string().trim().min(1).max(3000).required()
}).unknown(false);

const checklistSchema = Joi.object({
  items: Joi.object(Object.fromEntries([...CHECKLIST_ITEMS, ...NEWBORN_CHECKLIST_ITEMS].map((i) => [i.code, Joi.boolean()]))).unknown(false).default({}),
  danger_signs: Joi.array().items(Joi.string().valid(...[...DANGER_SIGNS, ...NEWBORN_DANGER_SIGNS].map((d) => d.code))).unique().max(DANGER_SIGNS.length + NEWBORN_DANGER_SIGNS.length).default([])
}).unknown(false);

const MEMBRANES = ['not_checked', 'intact', 'ruptured_clear', 'ruptured_meconium', 'ruptured_bloody', 'unknown', 'ruptured'];

const laborEntrySchema = Joi.object({
  contractions: shortText(150),
  contraction_freq: Joi.number().integer().min(0).max(10).allow(null, ''),
  contraction_secs: Joi.number().integer().min(5).max(180).allow(null, ''),
  cervix_cm: Joi.number().integer().min(VALID_RANGES.cervix_cm[0]).max(VALID_RANGES.cervix_cm[1]).allow(null, ''),
  station: Joi.string().valid('-3', '-2', '-1', '0', '+1', '+2', '+3').allow(null, ''),
  fetal_heart_rate: Joi.number().integer().min(VALID_RANGES.fetal_heart_rate[0]).max(VALID_RANGES.fetal_heart_rate[1]).allow(null, ''),
  membranes: Joi.string().valid(...MEMBRANES).allow(null, ''),
  // Internal exam findings recorded with the labor check.
  ie_effacement: Joi.string().valid('0', '20', '40', '60', '80', '100').allow(null, ''),
  ie_presentation: Joi.string().valid('cephalic', 'breech', 'transverse', 'unknown').allow(null, ''),
  ie_bleeding: Joi.string().valid('none', 'light', 'moderate', 'heavy').allow(null, ''),
  occurred_at: Joi.date().allow(null, ''),
  notes: shortText(2000),
  // Maternal vitals on the same labor check (partograph entry).
  bp_systolic: Joi.number().integer().min(VALID_RANGES.bp_systolic[0]).max(VALID_RANGES.bp_systolic[1]).allow(null, ''),
  bp_diastolic: Joi.number().integer().min(VALID_RANGES.bp_diastolic[0]).max(VALID_RANGES.bp_diastolic[1]).allow(null, ''),
  pulse: Joi.number().integer().min(20).max(250).allow(null, ''),
  resp_rate: Joi.number().integer().min(5).max(80).allow(null, ''),
  temperature: Joi.number().min(VALID_RANGES.temperature[0]).max(VALID_RANGES.temperature[1]).allow(null, ''),
  spo2: Joi.number().integer().min(VALID_RANGES.spo2[0]).max(VALID_RANGES.spo2[1]).allow(null, '')
}).unknown(false);

const vitalsSchema = Joi.object({
  phase: Joi.string().valid('admission', 'labor', 'postpartum', 'newborn').default('admission'),
  bp_systolic: Joi.number().integer().min(VALID_RANGES.bp_systolic[0]).max(VALID_RANGES.bp_systolic[1]).allow(null, ''),
  bp_diastolic: Joi.number().integer().min(VALID_RANGES.bp_diastolic[0]).max(VALID_RANGES.bp_diastolic[1]).allow(null, ''),
  pulse: Joi.number().integer().min(20).max(250).allow(null, ''),
  resp_rate: Joi.number().integer().min(5).max(80).allow(null, ''),
  temperature: Joi.number().min(VALID_RANGES.temperature[0]).max(VALID_RANGES.temperature[1]).allow(null, ''),
  spo2: Joi.number().integer().min(VALID_RANGES.spo2[0]).max(VALID_RANGES.spo2[1]).allow(null, ''),
  fetal_heart_rate: Joi.number().integer().min(VALID_RANGES.fetal_heart_rate[0]).max(VALID_RANGES.fetal_heart_rate[1]).allow(null, ''),
  bleeding: Joi.string().valid('none', 'light', 'moderate', 'heavy').allow(null, ''),
  uterus: Joi.string().valid('firm', 'soft').allow(null, ''),
  perineum: Joi.string().valid('intact', 'swollen', 'tear', 'stitched').allow(null, ''),
  bladder: Joi.string().valid('voided', 'not_yet', 'catheter').allow(null, '')
}).unknown(false);

const packagesSchema = Joi.object({ packages: Joi.array().items(optionCode).max(10).unique().required() }).unknown(false);

function runValidation(schema, data, sanitizeFields = []) {
  const result = schema.validate(data);
  if (result.error) return result;
  result.value = sanitizeObject(result.value, sanitizeFields);
  return result;
}

function validatePackages(data) { return packagesSchema.validate(data); }
function validateChecklist(data) { return checklistSchema.validate(data); }
function validateLaborEntry(data) {
  const result = runValidation(laborEntrySchema, data, ['contractions', 'notes']);
  if (result.error) return result;
  const hasValue = Object.values(result.value).some((v) => v !== null && v !== '' && v !== undefined);
  if (!hasValue) return { error: new Error('Enter at least one labor observation.'), value: result.value };
  return result;
}
function validateVitals(data) {
  const result = vitalsSchema.validate(data);
  if (result.error) return result;
  const hasValue = Object.values(result.value).some((v) => v !== null && v !== '' && v !== undefined);
  if (!hasValue) return { error: new Error('Enter at least one vital sign.'), value: result.value };
  const missing = REQUIRED_VITALS.filter((r) => {
    const v = result.value[r.key];
    return v === null || v === '' || v === undefined;
  }).map((r) => r.label);
  if (missing.length) {
    return { error: new Error(`Incomplete reading: ${missing.join(', ')} not recorded.`), value: result.value };
  }
  return result;
}
const noteCorrectionSchema = Joi.object({
  description: Joi.string().trim().min(1).max(3000).required(),
  reason: Joi.string().trim().min(3).max(500).required()
}).unknown(false);
function validateNoteCorrection(data) { return runValidation(noteCorrectionSchema, data, ['description', 'reason']); }
const medicationSchema = Joi.object({
  drug: Joi.string().trim().min(1).max(150).required(),
  dose: Joi.string().trim().max(80).allow('', null),
  route: Joi.string().trim().max(40).allow('', null),
  given_at: Joi.date(),
  item_id: Joi.number().integer().positive().allow(null, ''),
  bill_option_id: Joi.number().integer().positive().allow(null, ''),
  allergy_reason: Joi.string().trim().min(3).max(500)
}).unknown(false);
function validateMedication(data) { return runValidation(medicationSchema, data, ['drug', 'dose', 'route', 'allergy_reason']); }
const reasonSchema = Joi.object({ reason: Joi.string().trim().min(3).max(500).required() }).unknown(false);
function validateReason(data) { return runValidation(reasonSchema, data, ['reason']); }
function validateMidwifeNote(data) { return runValidation(midwifeNoteSchema, data, ['description']); }
function validateAdmission(data) { return runValidation(admissionSchema, data, ADMISSION_TEXT); }
function validateAdmissionUpdate(data) { return runValidation(admissionUpdateSchema, data, ADMISSION_TEXT); }
function validateDelivery(data) {
  const result = runValidation(deliverySchema, data, ['delivery_type', 'attendant', 'complications']);
  if (!result.error) result.value.newborns = result.value.newborns.map((n) => sanitizeObject(n, ['notes', 'name']));
  return result;
}
function validateAdmissionItem(data) { return runValidation(admissionItemSchema, data, ['label', 'allergy_reason']); }
function validateNewbornCare(data) { return runValidation(newbornCareSchema, data); }
function validateItemQuantity(data) { return runValidation(itemQuantitySchema, data, ['reason']); }
function validateDischarge(data) { return runValidation(dischargeSchema, data, ['disposition', 'final_diagnosis', 'instructions', 'override_reason']); }
function validateReferral(data) { return runValidation(referralSchema, data, ['facility', 'reason', 'transport', 'notes']); }
function validateClaimUpdate(data) { return runValidation(claimUpdateSchema, data); }
function validateAdmissionClaim(data) { return runValidation(admissionClaimSchema, data); }
function validateClaimStatus(data) { return runValidation(claimStatusSchema, data); }
function validateClinicOption(data) { return runValidation(clinicOptionSchema, data, ['label', 'category']); }
function validateClinicOptionUpdate(data) { return runValidation(clinicOptionUpdateSchema, data, ['label', 'category']); }
function validateSetting(key, value) {
  const rule = SETTING_RULES[key];
  if (!rule) return { error: new Error(`Unknown setting: ${key}`) };
  return rule.validate(value);
}

module.exports = {
  validatePatient,
  validateConsultation,
  validateConsultationTransaction,
  validateAdmission,
  validateAdmissionUpdate,
  validateDelivery,
  validateAdmissionItem,
  validateNewbornCare,
  validateDischarge,
  validateReferral,
  validateClaimUpdate,
  validateClaimStatus,
  validateAdmissionClaim,
  validateClinicOption,
  validateClinicOptionUpdate,
  validateSetting,
  validatePackages,
  validateMidwifeNote,
  validateVitals,
  validateReason,
  validateNoteCorrection,
  validateMedication,
  DELIVERY_PROBLEMS,
  validateItemQuantity,
  validateLaborEntry,
  validateChecklist,
  OPTION_GROUPS,
  SETTING_RULES
};