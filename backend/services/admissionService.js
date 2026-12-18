// Pure business rules for admission, delivery and discharge.
// Kept free of database access so they are easy to test and to change.
const { THRESHOLDS, REQUIRED_VITALS } = require('../config/clinicalThresholds');

const ACTIVE_STATUSES = ['admitted', 'in_labor', 'delivered'];

// status -> statuses it may move to
const TRANSITIONS = {
  admitted: ['in_labor', 'delivered', 'discharged', 'referred'],
  in_labor: ['delivered', 'referred'],
  delivered: ['discharged', 'referred'],
  discharged: [],
  referred: []
};

function canTransition(from, to) {
  return (TRANSITIONS[from] || []).includes(to);
}

function isActiveStatus(status) {
  return ACTIVE_STATUSES.includes(status);
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

const isVoided = (item) => Boolean(item.voided_at);

// A voided line or a "not charged" item (for example diapers) adds nothing to the total.
function lineTotal(item) {
  if (isVoided(item) || item.charged === false) return 0;
  return round2(Number(item.unit_price || 0) * Number(item.quantity || 0));
}

const ITEM_UNITS = ['pc', 'pair', 'ampule', 'vial', 'bottle', 'pack', 'box', 'set'];
const LARGE_QUANTITY = 20;

// Quantities are whole numbers above zero. An unusually large one needs a confirmation.
function checkQuantity(quantity, { confirmLarge = false } = {}) {
  const q = Number(quantity);
  if (!Number.isFinite(q) || q <= 0 || !Number.isInteger(q)) {
    return { ok: false, code: 'BAD_QUANTITY', message: 'Quantity must be a whole number greater than zero.' };
  }
  if (q > LARGE_QUANTITY && !confirmLarge) {
    return { ok: false, code: 'LARGE_QUANTITY', message: `${q} is a lot. Confirm the quantity is correct.` };
  }
  return { ok: true };
}

// True while any charged line has no price, or the bed has no price: the total is not final.
function incompleteTotal(items = [], bed = null) {
  const unpriced = items.filter((it) => !isVoided(it) && it.charged !== false && it.price_missing);
  const bedUnpriced = Boolean(bed && bed.number && !bed.priceSet);
  return { incomplete: unpriced.length > 0 || bedUnpriced, unpricedLabels: unpriced.map((it) => it.label), bedUnpriced };
}

// A patient who is allergic to a drug class must not get the item without a recorded reason.
// Allergy words are matched against the item's name and its class tags (for example aspirin ~ NSAID).
const ALLERGY_ALIASES = {
  aspirin: ['aspirin', 'nsaid'],
  nsaid: ['nsaid', 'aspirin'],
  nsaids: ['nsaid', 'aspirin'],
  ibuprofen: ['nsaid'],
  mefenamic: ['nsaid', 'mefenamic'],
  penicillin: ['penicillin', 'amoxicillin', 'ampicillin'],
  amoxicillin: ['penicillin', 'amoxicillin'],
  sulfa: ['sulfa', 'cotrimoxazole'],
  sulfonamide: ['sulfa', 'cotrimoxazole']
};

function allergyConflict(allergies, item) {
  const terms = String(allergies || '').toLowerCase().split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  if (!terms.length) return null;
  const haystack = [
    String(item.label || '').toLowerCase(),
    ...String(item.allergy_tags || '').toLowerCase().split(',').map((s) => s.trim())
  ].filter(Boolean);
  for (const term of terms) {
    const wanted = [term, ...(ALLERGY_ALIASES[term.replace(/s$/, '')] || ALLERGY_ALIASES[term] || [])];
    if (wanted.some((w) => haystack.some((h) => h === w || h.includes(w)))) return term;
  }
  return null;
}

function itemsTotal(items = []) {
  return round2(items.reduce((sum, it) => sum + lineTotal(it), 0));
}

// Reminder (not a block): has the patient stayed long enough since delivery/admission?
function checkMinStay(startedAt, minHours, now = new Date()) {
  const hours = (now.getTime() - new Date(startedAt).getTime()) / 3600000;
  const required = Number(minHours) || 0;
  return { ok: hours >= required, hoursStayed: Math.max(0, Math.floor(hours)), requiredHours: required };
}

// "72,168" -> [72, 168]
function parseOffsets(value) {
  return String(value || '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function followupDueDates(dischargedAt, offsetsHours) {
  const base = new Date(dischargedAt).getTime();
  return offsetsHours.map((h) => new Date(base + h * 3600000));
}

// Calendar nights in Philippine time (UTC+8): arriving 11 pm and leaving 7 am
// is 1 night; staying 2 midnights is 2 nights. Never less than 1.
const PH_OFFSET_MS = 8 * 3600000;
const phDay = (d) => Math.floor((new Date(d).getTime() + PH_OFFSET_MS) / 86400000);

function countNights(start, end) {
  return Math.max(1, phDay(end) - phDay(start));
}

// Automatic bed charge: price per night was saved on the stay when it began.
function bedCharge({ bedNumber, pricePerNight, start, end }) {
  const price = pricePerNight === null || pricePerNight === undefined || pricePerNight === '' ? null : Number(pricePerNight);
  const nights = countNights(start, end);
  return {
    number: bedNumber ?? null,
    nights,
    pricePerNight: price,
    priceSet: price !== null,
    amount: bedNumber && price !== null ? round2(price * nights) : 0
  };
}

// Lowest free bed number, or null when the ward is full.
function firstFreeBed(totalBeds, takenBeds) {
  const taken = new Set(takenBeds.map(Number));
  for (let n = 1; n <= totalBeds; n++) if (!taken.has(n)) return n;
  return null;
}

// Split items into clinic-charged lines and PhilHealth package reference for Transactions.
// Every non-voided item is listed so the front desk sees what was used during the stay;
// "not charged" and "no price" items show at 0 with their own flags.
function buildTransactionPayload({ items, packages: packageList = [], bed }) {
  const vitamins = items
    .filter((it) => !isVoided(it))
    .map((it) => ({
      id: it.option_id ? `item_${it.option_id}` : `custom_${it.id}`,
      label: it.label,
      quantity: Number(it.quantity) || 1,
      price: it.charged !== false ? Number(it.unit_price || 0) : 0,
      charged: it.charged !== false,
      no_price: Boolean(it.price_missing),
      custom: !it.option_id
    }));
  const packages = packageList.map((p) => ({ code: String(p.code).toUpperCase().slice(0, 30), label: p.label, amount: round2(p.amount || 0) }));
  if (bed && bed.number && bed.nights > 0) {
    vitamins.unshift({
      id: 'bed_charge',
      label: `Bed ${bed.number}`,
      quantity: bed.nights,
      price: bed.priceSet ? Number(bed.pricePerNight) : round2((bed.amount || 0) / bed.nights),
      charged: true,
      no_price: !bed.priceSet && !(bed.amount > 0),
      custom: true
    });
  }
  return {
    vitamins,
    packages,
    total_amount: round2(itemsTotal(items) + (bed ? bed.amount : 0)),
    philhealth_total: packages.reduce((s, p) => s + p.amount, 0)
  };
}


// ── Admission and Discharge Record (auto-filled from the patient profile) ────
const ADMISSION_TYPES = ['new', 'old', 'former_opd'];

// Whole years between a birth date and today; falls back to the age saved on the profile.
function ageFromBirthDate(birthDate, savedAge = null, now = new Date()) {
  if (!birthDate) return savedAge === undefined || savedAge === '' ? null : savedAge;
  const b = new Date(birthDate);
  if (Number.isNaN(b.getTime())) return savedAge ?? null;
  let age = now.getFullYear() - b.getFullYear();
  const beforeBirthday = now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate());
  if (beforeBirthday) age -= 1;
  return age < 0 ? null : age;
}

const fullName = (first, last) => [first, last].map((s) => String(s || '').trim()).filter(Boolean).join(' ');

// The read-only part of the record: nothing here is typed again by the midwife.
function buildPatientRecord(patient, now = new Date()) {
  if (!patient) return null;
  const info = patient.personal_info && typeof patient.personal_info === 'object' ? patient.personal_info : {};
  const medInfo = patient.medical_info && typeof patient.medical_info === 'object' ? patient.medical_info : {};
  const mother = info.mother || info.mommy || {};
  const father = info.father || info.daddy || {};
  const allergyList = [
    ...(String(patient.allergies || '').split(',').map((s) => s.trim())),
    ...(Array.isArray(medInfo.drug_food_allergies) ? medInfo.drug_food_allergies : [])
  ].filter(Boolean);
  const birthDate = patient.date_of_birth || mother.date_of_birth || null;
  return {
    patient_id: patient.id,
    last_name: patient.last_name || mother.last_name || null,
    first_name: patient.first_name || mother.first_name || null,
    birth_date: birthDate,
    age: ageFromBirthDate(birthDate, patient.age ?? mother.age ?? null, now),
    birthplace: mother.birthplace || null,
    address: patient.address || mother.address || null,
    contact_number: patient.contact_number || mother.contact_number || null,
    sex: patient.sex || mother.sex || null,
    civil_status: mother.civil_status || null,
    nationality: mother.nationality || null,
    religion: mother.religion || null,
    mother_name: fullName(patient.first_name || mother.first_name, patient.last_name || mother.last_name) || null,
    father_name: fullName(father.first_name, father.last_name) || father.name || null,
    occupation: mother.occupation || null,
    employer: mother.employer || null,
    employer_address: mother.employer_address || null,
    employer_tel: mother.employer_tel || null,
    philhealth_pin: mother.philhealth_pin || null,
    mother_tel: mother.contact_number || null,
    father_address: father.address || null,
    father_tel: father.contact_number || null,
    allergies: allergyList.join(', ') || null,
    medications: (Array.isArray(medInfo.medications_supplements) ? medInfo.medications_supplements : [])
      .map((m) => (typeof m === 'string' ? m : m?.name || m?.medication || '')).map((s) => String(s).trim()).filter(Boolean).join(', ') || null,
    illnesses: (Array.isArray(medInfo.illness_history) ? medInfo.illness_history : [])
      .filter((r) => r && r.personal)
      .map((r) => String(r.condition || '').trim()).filter(Boolean).join(', ') || null
  };
}

// New = nothing on file yet. Old = she has been here before (an earlier stay or a check-up).
function suggestAdmissionType({ priorAdmissions = 0, consultations = 0 } = {}) {
  return priorAdmissions > 0 || consultations > 0 ? 'old' : 'new';
}

// Auto-check the admission "warning signs — from her history" group from what
// is already on file: illness_history on the profile and pregnancy_history rows
// on past pregnancies. Returns flag codes; staff can still untick any of them.
function suggestRiskFlags(patient, pregnancies = []) {
  const flags = new Set();
  const medInfo = patient?.medical_info && typeof patient.medical_info === 'object' ? patient.medical_info : {};
  const illnesses = Array.isArray(medInfo.illness_history) ? medInfo.illness_history : [];
  for (const row of illnesses) {
    if (!row?.personal) continue;
    const c = String(row.condition || '').toLowerCase();
    const remarks = String(row.remarks || '').toLowerCase();
    if (c.includes('diabetes')) flags.add('diabetes');
    if (c.includes('heart')) flags.add('heart_disease');
    if (c.includes('anemia') || (c.includes('blood disorder') && /anemia|low blood/.test(remarks))) flags.add('severe_anemia');
  }
  let miscarriages = 0;
  let stillbirths = 0;
  const histRows = (p) => {
    let h = p?.pregnancy_history;
    if (typeof h === 'string') { try { h = JSON.parse(h); } catch { h = []; } }
    return Array.isArray(h) ? h : [];
  };
  for (const p of pregnancies || []) {
    for (const r of histRows(p)) {
      if (String(r.delivery_type || '').toUpperCase() === 'CS') flags.add('previous_cs');
      if (['PE', 'E'].includes(String(r.preeclampsia || '').toUpperCase())) flags.add('preeclampsia_history');
      if (String(r.birth_outcome || '').toUpperCase() === 'S') stillbirths += 1;
      if (String(r.birth_outcome || '').toUpperCase() === 'M') miscarriages += 1;
    }
  }
  if (stillbirths > 0 || miscarriages >= 3) flags.add('stillbirth_history');
  return [...flags];
}

// ── Midwives' Notes ──────────────────────────────────────────────────────────
// "Maria Santos" -> "MS". The initials are only for accountability; the author is the logged-in user.
function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// The paper sheet uses ink colours per shift: blue 0600-1200, black 1200-1800, red 1800-0600 (Philippine time).
function shiftOf(date) {
  const hour = Math.floor(((new Date(date).getTime() + PH_OFFSET_MS) % 86400000) / 3600000);
  if (hour >= 6 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  return 'evening';
}

// ── Vital signs: early warning score ─────────────────────────────────────────
// Simplified from the All-Wales Maternity Early Warning Score (the usual colour-coded chart in
// maternity wards). Each reading gets 0 (normal), 1 (watch) or 2 (act) per sign. This is a
// reminder for the midwife, not a diagnosis: the clinic's doctor should confirm the limits.
const inRange = (v, lo, hi) => v >= lo && v <= hi;

const SIGN_RULES = {
  resp_rate: (v) => (v >= 25 || v <= 6 ? 2 : v >= 22 || v <= 8 ? 1 : 0),
  spo2: (v) => (v <= 92 ? 2 : v <= 94 ? 1 : 0),
  temperature: (v) => (v >= 37.5 || v <= 35.6 ? 2 : v >= 37.3 || v <= 36.1 ? 1 : 0),
  pulse: (v) => (v >= 122 || v <= 62 ? 2 : v >= 113 || v <= 70 ? 1 : 0),
  bp_systolic: (v) => (v >= 145 || v <= 93 ? 2 : v >= 136 || v <= 100 ? 1 : 0),
  bp_diastolic: (v) => (v >= 97 || v <= 56 ? 2 : v >= 89 || v <= 61 ? 1 : 0)
};

// Newborn observations use neonatal ranges (DOH ENC / newborn nursery norms):
// heart rate 120–160, breathing 40–60, temperature 36.5–37.5 °C, SpO2 ≥90%.
// The maternal rules would flag a normal newborn heart rate of 140 as urgent.
const NEWBORN_SIGN_RULES = {
  resp_rate: (v) => (v >= 70 || v <= 15 ? 2 : v > 60 || v < 30 ? 1 : 0),
  spo2: (v) => (v <= 90 ? 2 : v <= 93 ? 1 : 0),
  temperature: (v) => (v >= 38.5 || v <= 35 ? 2 : v >= 38 || v <= 35.5 ? 1 : 0),
  pulse: (v) => (v >= 190 || v <= 80 ? 2 : v >= 170 || v <= 110 ? 1 : 0)
};

const isBlank = (v) => v === null || v === undefined || v === '' || Number.isNaN(Number(v));

// Required readings that are missing (labels, in form order). Newborns have no
// routine BP in this clinic — heart rate, breathing and temperature are the set.
function missingVitals(reading = {}, { newborn = false } = {}) {
  const required = newborn
    ? [{ key: 'pulse', label: 'heart rate' }, { key: 'resp_rate', label: 'breathing' }, { key: 'temperature', label: 'temperature' }]
    : REQUIRED_VITALS;
  return required.filter((r) => isBlank(reading[r.key])).map((r) => r.label);
}

function scoreVitals(reading = {}, { newborn = false } = {}) {
  const rules = newborn ? NEWBORN_SIGN_RULES : SIGN_RULES;
  const signs = {};
  let total = 0;
  for (const [sign, rule] of Object.entries(rules)) {
    const raw = reading[sign];
    if (isBlank(raw)) continue;
    const points = rule(Number(raw));
    signs[sign] = points;
    total += points;
  }
  const fhr = newborn ? null : reading.fetal_heart_rate;
  const fhrLimits = THRESHOLDS.fetalHeartRate;
  const fetalAlert = !isBlank(fhr) && !inRange(Number(fhr), fhrLimits.min, fhrLimits.max);
  const anyRed = Object.values(signs).includes(2);
  const missing = missingVitals(reading, { newborn });
  let level = anyRed || total >= 4 || fetalAlert ? 'urgent' : total >= 1 ? 'watch' : 'normal';
  // A reading with required signs missing must never be shown as "all normal".
  if (level === 'normal' && missing.length) level = 'incomplete';
  return { signs, total, fetalAlert, level, missing };
}

// Red readings that should prompt a referral (severe BP, high pulse/breathing/fever, low SpO2, baby's heartbeat).
function vitalsReferralReasons(reading = {}, { newborn = false } = {}) {
  const t = THRESHOLDS;
  const reasons = [];
  const num = (k) => (isBlank(reading[k]) ? null : Number(reading[k]));
  if (newborn) {
    const hr = num('pulse');
    const rr = num('resp_rate');
    const temp = num('temperature');
    const o2 = num('spo2');
    if (hr !== null && (hr >= 190 || hr <= 90)) reasons.push('Heartbeat outside the safe range');
    if (rr !== null && rr > 65) reasons.push('Very fast breathing');
    if (temp !== null && temp >= 38) reasons.push('Fever');
    if (temp !== null && temp <= 35) reasons.push('Too cold (hypothermia)');
    if (o2 !== null && o2 < 90) reasons.push('Low oxygen level');
    return reasons;
  }
  const sys = num('bp_systolic');
  const dia = num('bp_diastolic');
  if ((sys !== null && sys >= t.bloodPressure.severeSystolic) || (dia !== null && dia >= t.bloodPressure.severeDiastolic)) {
    reasons.push('Severe high blood pressure');
  }
  if (num('pulse') !== null && num('pulse') > t.pulse.actHigh) reasons.push('Very fast pulse');
  if (num('resp_rate') !== null && num('resp_rate') > t.breathing.actHigh) reasons.push('Very fast breathing');
  if (num('temperature') !== null && num('temperature') >= t.temperature.fever) reasons.push('Fever');
  if (num('spo2') !== null && num('spo2') < t.spo2.actBelow) reasons.push('Low oxygen level');
  if (num('fetal_heart_rate') !== null && !inRange(num('fetal_heart_rate'), t.fetalHeartRate.min, t.fetalHeartRate.max)) {
    reasons.push("Baby's heartbeat outside the normal range");
  }
  return reasons;
}

// ── The module's fixed lists ────────────────────────────────────────────
// These belong to the Admission and Discharge module itself: they used to be editable
// from Clinic Settings, now they live here so the two modules are independent.
const DISCHARGE_REASONS = [
  { code: 'improved', label: 'Improved - went home well' },
  { code: 'transferred', label: 'Transferred to another facility' },
  { code: 'hama', label: 'Went home against medical advice' },
  { code: 'absconded', label: 'Left without notice' },
  { code: 'expired', label: 'Passed away' },
  { code: 'well_baby', label: 'Well baby - discharged with mother' }
];

const DELIVERY_TYPES = [
  { code: 'nsd', label: 'Normal delivery' },
  { code: 'assisted', label: 'Assisted delivery' },
  { code: 'other', label: 'Other' }
];

// group: "history" = from her past, "today" = found at this admission.
const RISK_FLAGS = [
  { code: 'previous_cs', label: 'Previous cesarean section', group: 'history' },
  { code: 'preeclampsia_history', label: 'Past pre-eclampsia or eclampsia', group: 'history' },
  { code: 'stillbirth_history', label: 'Past stillbirth or 3 or more miscarriages', group: 'history' },
  { code: 'diabetes', label: 'Diabetes', group: 'history' },
  { code: 'heart_disease', label: 'Heart disease', group: 'history' },
  { code: 'severe_anemia', label: 'Severe anemia', group: 'history' },
  { code: 'multiple_pregnancy', label: 'Twins or more', group: 'today' },
  { code: 'placenta_previa', label: 'Placenta covering the cervix (placenta previa)', group: 'today' },
  { code: 'hypertension', label: 'High blood pressure', group: 'today' },
  { code: 'bleeding', label: 'Heavy bleeding', group: 'today' },
  { code: 'breech', label: 'Breech or abnormal presentation', group: 'today' },
  { code: 'preterm', label: 'Preterm (under 37 weeks)', group: 'today' },
  { code: 'reduced_fetal_movement', label: 'Reduced baby movement', group: 'today' },
  { code: 'severe_headache', label: 'Severe headache or blurred vision', group: 'today' },
  { code: 'fever', label: 'Fever', group: 'today' },
  { code: 'prolonged_rupture', label: 'Waters broke a long time ago', group: 'today' }
];

// A normal birth here is not appropriate when any of these is present: refer, or record a reason.
const REFERRAL_LEVEL_FLAGS = ['placenta_previa', 'previous_cs', 'multiple_pregnancy', 'breech', 'preterm'];

const flagLabel = (code) => RISK_FLAGS.find((f) => f.code === code)?.label || code;

function referralLevelFlags(riskFlags = []) {
  return (riskFlags || []).filter((c) => REFERRAL_LEVEL_FLAGS.includes(c));
}

// Blocks saving a normal delivery while a referral-level flag is active, unless a reason was recorded.
function deliveryRiskConflict({ riskFlags, ackReason, deliveryType }) {
  const active = referralLevelFlags(riskFlags);
  if (!active.length || String(ackReason || '').trim()) return null;
  if (deliveryType && deliveryType !== 'nsd') return null;
  return { flags: active, labels: active.map(flagLabel) };
}

// What still stops a routine discharge. Each item has a code so the screen can explain it.
function dischargeBlockers({ delivery, riskFlags, riskAckReason, disposition, hasOverride }) {
  const blockers = [];
  const routine = !CHECKLIST_EXEMPT_DISPOSITIONS.includes(disposition);
  if (routine && delivery && !(delivery.newborns || []).length && !hasOverride) {
    blockers.push({ code: 'NO_BABY', message: 'Save the baby details first, or add a reason to discharge without them.' });
  }
  const unresolved = referralLevelFlags(riskFlags);
  if (routine && unresolved.length && !String(riskAckReason || '').trim()) {
    blockers.push({
      code: 'RISK_UNRESOLVED',
      message: `Unresolved warning sign: ${unresolved.map(flagLabel).join(', ')}. Refer the patient, or record a reason to continue at the clinic.`
    });
  }
  return blockers;
}

// Discharge condition rules: a death needs who, cause and time; impossible combinations are refused.
function dischargeConditionProblem(d = {}) {
  const died = d.disposition === 'expired';
  if (died) {
    if (!d.death_of) return 'Say who died: the mother or the newborn.';
    if (!String(d.death_cause || '').trim()) return 'Record the cause of death.';
    if (!d.death_at) return 'Record the time of death.';
    if (d.death_of === 'mother' && ['improved', 'unchanged'].includes(d.mother_condition)) {
      return 'The mother cannot be "improved" or "unchanged" when she died.';
    }
    if (d.death_of === 'newborn' && ['well', 'needs_monitoring'].includes(d.newborn_condition)) {
      return 'The newborn cannot be "well" when the newborn died.';
    }
  } else {
    if (d.death_of || d.death_cause || d.death_at) return 'Death details only apply when the discharge type is "Passed away".';
    if (d.newborn_condition === 'died') return 'Choose "Passed away" as the discharge type to record a newborn death.';
  }
  return null;
}

// Birth time cannot be in the future (small clock difference allowed) or before the admission.
function checkDeliveryTime(deliveredAt, admittedAt, now = new Date()) {
  if (!deliveredAt) return null;
  const t = new Date(deliveredAt).getTime();
  if (t > now.getTime() + 5 * 60000) return { code: 'FUTURE_BIRTH', message: 'The birth time cannot be in the future.' };
  if (admittedAt && t < new Date(admittedAt).getTime()) return { code: 'BIRTH_BEFORE_ADMISSION', message: 'The birth time cannot be before the patient was admitted.' };
  return null;
}

// Newborn alerts: low birth weight or low 5-minute APGAR should prompt a newborn referral.
function newbornReferralReasons(baby = {}) {
  const reasons = [];
  const w = Number(baby.weight_grams);
  const a5 = Number(baby.apgar_5);
  if (!isBlank(baby.weight_grams) && w < THRESHOLDS.newborn.lowBirthWeightGrams) reasons.push('Low birth weight');
  if (!isBlank(baby.apgar_5) && a5 < THRESHOLDS.newborn.lowApgar5) reasons.push('Low 5-minute APGAR');
  return reasons;
}

const NEWBORN_CARE = [
  { code: 'drying', label: 'Dried and wrapped right away' },
  { code: 'skin_to_skin', label: 'Skin-to-skin with mother' },
  { code: 'cord_care', label: 'Cord clamped and cared for' },
  { code: 'breastfeeding', label: 'Breastfeeding started' },
  { code: 'vitamin_k', label: 'Vitamin K injection given' },
  { code: 'bcg', label: 'BCG vaccine given' },
  { code: 'hepatitis_b', label: 'Hepatitis B vaccine given' },
  { code: 'newborn_screening', label: 'Newborn screening done' },
  { code: 'eye_prophylaxis', label: 'Eye ointment given' }
];

// Newborn care recorded on the Baby step -> the item it uses. Recorded once; the matching
// usage line is created from it (never typed twice, never counted twice).
const NEWBORN_ITEM_MAP = {
  vitamin_k: 'newborn_vitamin_k',
  bcg: 'bcg_vaccine',
  hepatitis_b: 'hepb_vaccine',
  newborn_screening: 'newborn_screening',
  eye_prophylaxis: 'eye_ointment'
};

// What usage lines the babies' care calls for, keyed so a re-save updates instead of duplicating.
function newbornItemRefs(newborns = []) {
  const refs = [];
  newborns.forEach((baby, i) => {
    for (const care of baby.essential_care || []) {
      if (NEWBORN_ITEM_MAP[care]) {
        refs.push({ ref_key: `baby${i + 1}:${care}`, item_code: NEWBORN_ITEM_MAP[care], used_for: `baby_${i + 1}` });
      }
    }
  });
  return refs;
}

// The labor chart writes its own narrative: a labor entry without handwritten
// notes still leaves a readable midwife-note summary, so the diary stays filled
// without a second typing step.
const MEMBRANE_NOTE_LABELS = {
  intact: 'water bag intact',
  ruptured_clear: 'water bag ruptured, clear',
  ruptured_meconium: 'water bag ruptured, meconium-stained',
  ruptured_bloody: 'water bag ruptured, bloody',
  ruptured: 'water bag ruptured',
  unknown: 'water bag not known'
};

function laborNoteSummary(v = {}) {
  const seg = [];
  if (v.contraction_freq != null || v.contraction_secs != null || v.contractions) {
    const bits = [];
    if (v.contraction_freq != null) bits.push(`${v.contraction_freq} per 10 min`);
    if (v.contraction_secs != null) bits.push(`${v.contraction_secs} sec each`);
    seg.push(`contractions${bits.length ? ` ${bits.join(', ')}` : ''}${v.contractions ? ` (${v.contractions})` : ''}`);
  }
  if (v.cervix_cm != null) seg.push(`cervix ${v.cervix_cm} cm`);
  if (v.station) seg.push(`station ${v.station}`);
  if (v.fetal_heart_rate != null) seg.push(`baby heartbeat ${v.fetal_heart_rate}`);
  if (MEMBRANE_NOTE_LABELS[v.membranes]) seg.push(MEMBRANE_NOTE_LABELS[v.membranes]);
  let text = seg.length ? `Labor check: ${seg.join('; ')}.` : 'Labor check recorded.';
  const mother = [];
  if (v.bp_systolic != null || v.bp_diastolic != null) mother.push(`BP ${v.bp_systolic ?? '—'}/${v.bp_diastolic ?? '—'}`);
  if (v.pulse != null) mother.push(`pulse ${v.pulse}`);
  if (v.resp_rate != null) mother.push(`breathing ${v.resp_rate}`);
  if (v.temperature != null) mother.push(`temp ${v.temperature}°C`);
  if (v.spo2 != null) mother.push(`SpO2 ${v.spo2}%`);
  if (mother.length) text += ` Mother: ${mother.join(', ')}.`;
  return text;
}

// -- Pre-discharge checklist --------------------------------------------------
// From the clinic's checklist, column "Within 24 hours and before discharge".
const CHECKLIST_ITEMS = [
  { code: 'danger_signs_checked', label: 'Observed for danger signs', requiresDelivery: false },
  { code: 'breastfeeding_started', label: 'Started breastfeeding within one hour after birth', requiresDelivery: true },
  { code: 'selfcare_info', label: 'Gave information on self-care after childbirth', requiresDelivery: true },
  { code: 'newborn_care_info', label: 'Gave information on newborn care', requiresDelivery: true },
  { code: 'wounds_checked', label: 'Checked for any birth-related wounds', requiresDelivery: true }
];

// If any of these is present the patient must be referred to the hospital, not sent home.
const DANGER_SIGNS = [
  { code: 'difficulty_breathing', label: 'Difficulty breathing' },
  { code: 'weakness_fatigue', label: 'Weakness or fatigue' },
  { code: 'fever', label: 'Fever' },
  { code: 'severe_abdominal_pain', label: 'Severe lower abdominal pain' },
  { code: 'foul_discharge', label: 'Foul-smelling vaginal discharge' },
  { code: 'excessive_bleeding', label: 'Excessive bleeding' },
  { code: 'severe_headache', label: 'Severe headache or blurred vision' },
  { code: 'leg_pain_swelling', label: 'Calf pain, swelling or chest pain' }
];

// Baby stays get their own checklist: neonatal danger signs (matching the
// newborn discharge instructions), not the mother's postpartum signs.
const NEWBORN_CHECKLIST_ITEMS = [
  { code: 'danger_signs_checked', label: 'Observed the baby for danger signs', requiresDelivery: false },
  { code: 'newborn_care_info', label: 'Gave caregiver information on newborn care and warning signs', requiresDelivery: false },
  { code: 'followup_info', label: 'Gave the follow-up check-up date', requiresDelivery: false }
];

// Same DOH ENC codes the frontend uses for newborn_assessment.danger_signs
// (AdmissionFields.jsx NEWBORN_DANGER_SIGNS) so codes stay consistent.
const NEWBORN_DANGER_SIGNS = [
  { code: 'poor_feeding', label: 'Poor feeding or refusing feeds' },
  { code: 'lethargy', label: 'Lethargy / hard to wake' },
  { code: 'breathing', label: 'Breathing too fast or too slow' },
  { code: 'fever_cold', label: 'Fever or feels cold to touch' },
  { code: 'convulsions', label: 'Convulsions / seizures' },
  { code: 'cord', label: 'Cord redness, swelling or bleeding' },
  { code: 'vomiting', label: 'Vomiting everything / unable to keep feeds' }
];

// The "RESULTS" box at the bottom of the paper form. The 24h/48h entries only make
// sense together with "died", and autopsy choices the same — the UI groups them.
const DISCHARGE_RESULTS = [
  { code: 'recovered', label: 'Recovered' },
  { code: 'died', label: 'Died' },
  { code: 'died_24h', label: 'Within 24 hours' },
  { code: 'died_48h', label: 'Within 48 hours' },
  { code: 'improved', label: 'Improved' },
  { code: 'unimproved', label: 'Unimproved' },
  { code: 'autopsy', label: 'Autopsy' },
  { code: 'no_autopsy', label: 'No autopsy' }
];

// Leaving against advice, absconding, a transfer or a death cannot go through the normal checklist.
const CHECKLIST_EXEMPT_DISPOSITIONS = ['transferred', 'hama', 'absconded', 'expired'];

const CHECKLIST_DEFINITION = { items: CHECKLIST_ITEMS, dangerSigns: DANGER_SIGNS };
const NEWBORN_CHECKLIST_DEFINITION = { items: NEWBORN_CHECKLIST_ITEMS, dangerSigns: NEWBORN_DANGER_SIGNS };

const checklistDefinitionFor = (stayKind) =>
  (stayKind === 'newborn' ? NEWBORN_CHECKLIST_DEFINITION : CHECKLIST_DEFINITION);

function checklistStatus({ checklist, hasDelivery, newborn = false }) {
  const def = newborn ? NEWBORN_CHECKLIST_DEFINITION : CHECKLIST_DEFINITION;
  const items = (checklist && checklist.items) || {};
  const required = def.items.filter((i) => hasDelivery || !i.requiresDelivery);
  const missing = required.filter((i) => items[i.code] !== true).map((i) => i.code);
  const knownSigns = new Set([...DANGER_SIGNS, ...NEWBORN_DANGER_SIGNS].map((d) => d.code));
  const dangerPresent = ((checklist && checklist.danger_signs) || []).filter((c) => knownSigns.has(c));
  return { complete: missing.length === 0, missing, dangerPresent, requiredCodes: required.map((i) => i.code) };
}

// Front-desk staff see who is admitted, the status and the billing items, but not clinical content.
const CLINICAL_ADMISSION_FIELDS = [
  'chief_complaint', 'admitting_diagnosis', 'bp', 'pulse', 'resp_rate', 'temperature',
  'labor_notes', 'risk_flags', 'notes', 'consent_by',
  'referred_by', 'informant_name', 'informant_address', 'informant_relationship'
];

function redactAdmission(a) {
  if (!a) return a;
  const out = { ...a };
  for (const f of CLINICAL_ADMISSION_FIELDS) delete out[f];
  return out;
}

function redactBundle(bundle) {
  return {
    ...bundle,
    admission: redactAdmission(bundle.admission),
    delivery: bundle.delivery && { id: bundle.delivery.id, delivered_at: bundle.delivery.delivered_at, babies: bundle.delivery.newborns?.length ?? 0 },
    discharge: bundle.discharge && { id: bundle.discharge.id, discharged_at: bundle.discharge.discharged_at, disposition: bundle.discharge.disposition },
    referral: bundle.referral && { id: bundle.referral.id, facility: bundle.referral.facility, referred_at: bundle.referral.referred_at },
    followups: (bundle.followups || []).map(({ notes, ...rest }) => rest),
    record: null,
    pregnancy: null,
    checklist: null,
    birth: null,
    warnings: []
  };
}

module.exports = {
  ACTIVE_STATUSES,
  TRANSITIONS,
  canTransition,
  isActiveStatus,
  lineTotal,
  itemsTotal,
  ITEM_UNITS,
  NEWBORN_ITEM_MAP,
  newbornItemRefs,
  laborNoteSummary,
  checkQuantity,
  incompleteTotal,
  allergyConflict,
  countNights,
  bedCharge,
  firstFreeBed,
  checkMinStay,
  parseOffsets,
  followupDueDates,
  buildTransactionPayload,
  ADMISSION_TYPES,
  initialsOf,
  shiftOf,
  scoreVitals,
  missingVitals,
  vitalsReferralReasons,
  REFERRAL_LEVEL_FLAGS,
  referralLevelFlags,
  deliveryRiskConflict,
  dischargeBlockers,
  newbornReferralReasons,
  checkDeliveryTime,
  dischargeConditionProblem,
  CHECKLIST_ITEMS,
  DANGER_SIGNS,
  NEWBORN_CHECKLIST_ITEMS,
  NEWBORN_DANGER_SIGNS,
  CHECKLIST_EXEMPT_DISPOSITIONS,
  CHECKLIST_DEFINITION,
  NEWBORN_CHECKLIST_DEFINITION,
  checklistDefinitionFor,
  DISCHARGE_RESULTS,
  DISCHARGE_REASONS,
  DELIVERY_TYPES,
  RISK_FLAGS,
  NEWBORN_CARE,
  checklistStatus,
  ageFromBirthDate,
  buildPatientRecord,
  suggestAdmissionType,
  suggestRiskFlags,
  CLINICAL_ADMISSION_FIELDS,
  redactAdmission,
  redactBundle
};
