// Seed one realistic mock patient for the step-up referral flow:
// full profile + medical info + completed prenatal visits → admitted at
// JLMC → delivered a healthy baby → mother developed postpartum
// hemorrhage → referred to hospital (PhilHealth step-up stage 3) →
// baby stays at the clinic on her own newborn admission.
// Run from backend/ with the API server up:  node seed-stepup-referral.js
require('dotenv').config();
const jwt = require('jsonwebtoken');

const BASE = process.env.E2E_BASE || 'http://localhost:5000/api/v1';
const SECRET = process.env.JWT_SECRET;
const TOKENS = {
  midwife: jwt.sign({ id: 1, email: 'admin@local', role: 'midwife_staff', name: 'Rovin John Mantes' }, SECRET, { expiresIn: '2h' })
};

async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKENS.midwife}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const ok = (s) => [200, 201].includes(s);
const iso = (ymd, hh = 9) => new Date(`${ymd}T${String(hh).padStart(2, '0')}:00:00`).toISOString();

function person(o) {
  return {
    first_name: '', last_name: '', date_of_birth: '', age: '', sex: 'Female',
    blood_type: '', civil_status: '', occupation: '', educational_attainment: '',
    birthplace: '', nationality: 'Filipino', religion: 'Catholic',
    contact_number: '', fb_messenger: '', address: '',
    employer: '', employer_address: '', employer_tel: '', philhealth_pin: '',
    ...o
  };
}

async function main() {
  console.log(`Seeding step-up referral mock → ${BASE}\n`);

  // ── 1. Patient — full profile + medical information ──────────────────
  console.log('— Jessa Mae Villanueva (G3P2, delivered, PPH → step-up referral) —');
  const CONDITIONS = [
    'Hypertension (High Blood)', 'Diabetes', 'Heart Disease', 'Asthma',
    'Thyroid Disorder', 'Seizure Disorder', 'Tuberculosis (TB)', 'Kidney Disease',
    'Blood Disorder', 'Hepatitis B / C', 'HIV / Other STIs',
    'Other infectious diseases, specify'
  ];
  const illness = (overrides = {}) => CONDITIONS.map((condition) => ({
    condition,
    personal: !!overrides[condition]?.personal,
    family: !!overrides[condition]?.family,
    remarks: overrides[condition]?.remarks || ''
  }));

  const p = await call('POST', '/patients', {
    first_name: 'Jessa Mae', last_name: 'Villanueva', sex: 'Female',
    date_of_birth: '1999-02-14', age: 27,
    contact_number: '09287776655',
    address: '17 Dalandan St., Brgy. San Isidro, Lucena City',
    emergency_contact: 'Marco Villanueva (husband) — 09385554433',
    allergies: 'Sulfa drugs',
    personal_info: {
      mother: person({
        first_name: 'Jessa Mae', last_name: 'Villanueva', date_of_birth: '1999-02-14', age: 27,
        sex: 'Female', blood_type: 'O+', civil_status: 'Married', occupation: 'Seamstress',
        educational_attainment: 'High School Graduate', birthplace: 'Lucena City',
        contact_number: '09287776655', fb_messenger: 'Jessa Mae Villanueva',
        address: '17 Dalandan St., Brgy. San Isidro, Lucena City',
        philhealth_pin: '12-556677889-0'
      }),
      father: person({
        first_name: 'Marco', last_name: 'Villanueva', date_of_birth: '1996-11-02', age: 30,
        sex: 'Male', blood_type: 'O+', civil_status: 'Married', occupation: 'Delivery Rider',
        educational_attainment: 'High School Graduate', birthplace: 'Lucena City',
        contact_number: '09385554433', fb_messenger: 'Marco Villanueva',
        address: '17 Dalandan St., Brgy. San Isidro, Lucena City',
        philhealth_pin: '09-223344556-1'
      }),
      emergency_contact: {
        name: 'Marco Villanueva', relationship: 'Husband', birthday: '1996-11-02', age: 30,
        phone: '09385554433', fb_messenger: 'Marco Villanueva',
        address: '17 Dalandan St., Brgy. San Isidro, Lucena City'
      }
    },
    medical_info: {
      drug_food_allergies: ['Sulfa drugs'],
      medications_supplements: ['Prenatal vitamins', 'Ferrous sulfate + folic acid', 'Calcium'],
      illness_history: illness({
        'Hypertension (High Blood)': { family: true, remarks: 'Father hypertensive' },
        Asthma: { personal: true, remarks: 'Mild, well-controlled — no inhaler needed this pregnancy' }
      }),
      high_risk_behavior: {
        smoking: { personal: false, family: false, remarks: '' },
        alcohol_intake: { personal: false, family: false, remarks: 'Stopped at 8 weeks on advice of ANC' }
      },
      other_conditions: ['G3P2 — two prior NSD, no complications', 'Anemia on 2nd trimester CBC — iron supplementation advised']
    }
  });
  if (!ok(p.status)) { console.log('patient create failed', p.data); return; }
  const pid = p.data.id;
  console.log(`✓ patient ${pid} created with full profile + medical info`);

  // ── 2. Pregnancy — G3P2 with obstetric history, just delivered ────────
  const preg = await call('POST', `/patients/${pid}/pregnancies`, {
    lmp: '2026-03-02', edd: '2026-12-07', gp: 'G3P2', trimester: 'third', weeks: 40,
    status: 'Ongoing', ob_index: 'G3P2', blood_type: 'O+',
    baseline_weight_kg: 58, baseline_height_cm: 157, pregnancy_number: 3,
    pregnancy_history: [
      { delivery_date: '2022-08-19', delivery_type: 'N', birth_outcome: 'A', children_count: 'S', baby_name: 'Trisha Villanueva', place_of_birth: 'JLMC Lying-In Clinic', pregnancy_hypertension: 'N', preeclampsia: 'N', bleeding: 'N', remarks: 'First pregnancy, uncomplicated NSD' },
      { delivery_date: '2024-05-30', delivery_type: 'N', birth_outcome: 'A', children_count: 'T', baby_name: 'Marco Jr. Villanueva', place_of_birth: 'JLMC Lying-In Clinic', pregnancy_hypertension: 'N', preeclampsia: 'N', bleeding: 'N', remarks: 'Second pregnancy, uncomplicated NSD' }
    ]
  });
  if (!ok(preg.status)) console.log('  ! pregnancy failed:', preg.data);
  else console.log('✓ pregnancy G3P2 created (EDD Dec 7 — delivered yesterday)');

  // ── 3. Four completed prenatal visits ─────────────────────────────────
  const prenatalDates = ['2026-04-06', '2026-06-15', '2026-09-07', '2026-11-16'];
  const prenatalVitals = [
    { bp: '110/70', temperature: 36.6, pulse_rate: 82, spo2: 99, weight_kg: 60.5, fundic_height_cm: 18, fetal_heart_tone: 152, fetal_position: 'C' },
    { bp: '116/74', temperature: 36.7, pulse_rate: 86, spo2: 98, weight_kg: 63.0, fundic_height_cm: 24, fetal_heart_tone: 148, fetal_position: 'C' },
    { bp: '122/80', temperature: 36.8, pulse_rate: 90, spo2: 98, weight_kg: 65.8, fundic_height_cm: 30, fetal_heart_tone: 144, fetal_position: 'C' },
    { bp: '128/84', temperature: 36.9, pulse_rate: 94, spo2: 98, weight_kg: 68.5, fundic_height_cm: 34, fetal_heart_tone: 142, fetal_position: 'C' }
  ];
  for (let i = 0; i < 4; i++) {
    const r = await call('POST', '/consultations', {
      patient_id: pid, consultation_type: 'prenatal', visit_date: prenatalDates[i],
      chief_complaint: 'Prenatal check-up',
      subjective: `ANC visit ${i + 1} — mother reports feeling well`,
      assessment: 'Pregnancy progressing normally; mild physiologic anemia noted',
      plan: 'Continue prenatal vitamins + iron; ANC follow-up as scheduled',
      prescription: 'Ferrous sulfate + folic acid; prenatal vitamins',
      prenatal_data: {
        visit_date: prenatalDates[i], aog_lmp: `${10 + i * 9} weeks`,
        ...prenatalVitals[i],
        ie_done: 'Y', ie_dilation: '', ie_effacement: '', ie_station: '', ie_presentation: 'cephalic',
        ie_membranes: 'intact', ie_bleeding: 'none',
        swelling_face_hands: 'N', vaginal_bleeding: 'N', vaginal_infection: 'N',
        danger_signs: [],
        counseling: ['Pag-iwas sa alcohol, tobacco, at illegal na droga', 'Tamang nutrisyon at pag-inom ng mga prenatal vitamins', 'Danger Signs in Early Pregnancy', 'Danger Signs in Late Pregnancy and Labor', 'Kahalagahan ng panganganak sa pasilidad (facility delivery)'],
        remarks: `ANC visit ${i + 1} completed`
      },
      next_visit: prenatalDates[i + 1] || '2026-12-07',
      ai_summary_used: false
    });
    if (!ok(r.status)) console.log(`  ! prenatal ${i + 1} failed:`, r.data);
  }
  console.log('✓ 4 prenatal consultations recorded');

  // ── 4. Admit → labor → deliver ────────────────────────────────────────
  const adm = await call('POST', '/admissions', {
    patient_id: pid, medicare: 'philhealth_member', philhealth_pin: '12-556677889-0',
    philhealth_packages: ['nsdbf', '99460'],
    consent_signed: true, consent_by: 'Marco Villanueva', consent_signer_type: 'partner',
    consent_relationship: 'Spouse', consent_date: '2026-12-07',
    chief_complaint: 'Labor pains at term',
    admitting_diagnosis: 'G3P2 40 weeks, active labor',
    admission_type: 'old',
    bp: '130/86', pulse: 98, resp_rate: 20, temperature: 37.1,
    internal_exam: {
      ie_done: 'Y', ie_dilation: 5, ie_effacement: 80, ie_station: '+1',
      ie_presentation: 'cephalic', ie_membranes: 'intact', ie_bleeding: 'none',
      ie_remarks: 'Vertex presenting, membranes intact, clear liquor'
    },
    risk_flags: [],
    admitted_at: iso('2026-12-07', 18)
  });
  if (!ok(adm.status)) { console.log('  ! admit failed:', adm.data); return; }
  const aid = adm.data.id;
  console.log(`✓ admitted — admission ${aid}`);

  await call('POST', `/admissions/${aid}/status`, { status: 'in_labor' });
  for (const l of [
    { cervix_cm: 7, station: '+1', fetal_heart_rate: 140, membranes: 'intact', bp_systolic: 128, bp_diastolic: 84, pulse: 96, temperature: 37.0, spo2: 98 },
    { cervix_cm: 9, station: '+2', fetal_heart_rate: 136, membranes: 'ruptured_clear', bp_systolic: 132, bp_diastolic: 86, pulse: 100, temperature: 37.1, spo2: 97 }
  ]) {
    const r = await call('POST', `/admissions/${aid}/labor`, l);
    if (!ok(r.status)) console.log('  ! labor entry failed:', r.data);
  }
  console.log('✓ in labor, 2 labor checks recorded');

  const del = await call('PUT', `/admissions/${aid}/delivery`, {
    delivered_at: iso('2026-12-07', 23), delivery_type: 'nsd', attendant: 'Rovin John Mantes',
    placenta: 'complete', blood_loss_ml: 900, perineum: 'tear_1', oxytocin_given: true,
    problems: ['heavy_bleeding'],
    complications: 'Primary postpartum hemorrhage — estimated blood loss 900 mL, fundus boggy despite massage and oxytocin. Mother stable but needs IV fluids and possible transfusion; baby is well.',
    newborns: [{
      name: 'Andrea Mae Villanueva', sex: 'Female', birth_status: 'live',
      weight_grams: 3150, length_cm: 50, head_circumference_cm: 33,
      apgar_1: 8, apgar_5: 9,
      essential_care: ['drying', 'skin_to_skin', 'cord_care', 'breastfeeding', 'vitamin_k', 'bcg', 'hepatitis_b', 'eye_prophylaxis']
    }]
  });
  if (!ok(del.status)) { console.log('  ! delivery failed:', del.data); return; }
  // The PUT response doesn't echo the babies — read them back from the stay.
  const detailRes = await call('GET', `/admissions/${aid}`);
  const babyId = detailRes.data?.delivery?.newborns?.find((b) => b.birth_status === 'live')?.id;
  console.log('✓ delivered — healthy baby girl 3.15 kg; mother: PPH 900 mL');

  // Postpartum vitals showing the complication
  await call('POST', `/admissions/${aid}/vitals`, {
    bp_systolic: 96, bp_diastolic: 58, pulse: 118, temperature: 36.8, spo2: 97,
    phase: 'postpartum'
  }).catch(() => null);

  // Send to cashier so the claim + transaction exist
  let tx = await call('POST', `/admissions/${aid}/transaction`, {});
  if (tx.status === 409 && tx.data?.code === 'INCOMPLETE_TOTAL') {
    tx = await call('POST', `/admissions/${aid}/transaction`, { confirm_incomplete: true });
  }
  console.log(`${ok(tx.status) ? '✓' : '✗'} transaction sent to cashier`);

  // ── 5. Step-up referral: mother referred, baby stays ──────────────────
  const ref = await call('POST', `/admissions/${aid}/referral`, {
    facility: 'Biccol Medical Center',
    reason: 'Postpartum hemorrhage — needs IV transfusion and OB-GYN care beyond clinic capacity',
    transport: 'Clinic ambulance',
    notes: 'Baby Andrea Mae is well and remains under clinic care. Mother left in stable condition, accompanied by husband.',
    step_up_stage: 'stage_3'
  });
  if (!ok(ref.status)) { console.log('  ! referral failed:', ref.data); return; }
  console.log('✓ mother referred to Biccol Medical Center (step-up stage 3 — delivered here, referred after)');

  const stay = await call('POST', `/admissions/${aid}/newborn-stay`, { newborn_id: babyId });
  if (!ok(stay.status)) { console.log('  ! newborn stay failed:', stay.data); return; }
  console.log(`✓ newborn stay created — admission ${stay.admissionId || stay.id}`);

  console.log('\nDone. Open the admission to see: Discharge step → mother "Referred" card → "Baby stayed at the clinic?"');
  process.exit(0);
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
