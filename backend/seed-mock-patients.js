// Seed realistic mock patients so the clinic's daily flow is visible in the
// live system: one completed 2026 pregnancy (delivered, PhilHealth claim
// partially reimbursed) plus three active pregnancies at different
// trimesters whose EDDs run into 2027. Also fills in baseline prices for
// items that had none (DOH/DPRI/EAMC reference prices, Oct 2025–2026).
// Run from backend/ with the dev server up:  node seed-mock-patients.js
require('dotenv').config();
const jwt = require('jsonwebtoken');

const BASE = process.env.E2E_BASE || 'http://localhost:5055/api/v1';
const SECRET = process.env.JWT_SECRET;
const TOKENS = {
  midwife: jwt.sign({ id: 1, email: 'admin@local', role: 'midwife_staff', name: 'Rovin John Mantes' }, SECRET, { expiresIn: '2h' }),
  it: jwt.sign({ id: 11, email: 'it@local', role: 'it_staff', name: 'Charles Aurelio' }, SECRET, { expiresIn: '2h' })
};

async function call(role, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKENS[role]}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const ok = (s) => [200, 201].includes(s);
const d = (ymd) => ymd; // dates already ISO yyyy-mm-dd
const iso = (ymd, hh = 9) => new Date(`${ymd}T${String(hh).padStart(2, '0')}:00:00`).toISOString();

// ── Baseline prices (PHP) — DOH Drug Price Reference Index (Oct 2025),
// East Avenue Medical Center & DJSMMC pharmacy lists, Watsons/Mercury Drug,
// and lying-in clinic package guides (ClinicFinderPH, PinoyMedical 2026).
const PRICES = {
  // items — drugs at clinic retail (above wholesale, below hospital)
  allerkid: 199,        // Allerkid cetirizine drops 60mL syrup — Watsons ₱199
  amoxicillin: 12,      // 500mg cap — DPRI ₱2–8, clinic retail ~₱12
  baby_bottle: 150,     // Nature baby bottle
  bcg_vaccine: 50,      // BCG vial ₱600/20 doses (EAMC bid) + handling per baby
  birthing_fee: 15000,  // birthing room + delivery fee — lying-in NSD ₱8k–25k mid
  cefalexin: 8,         // 500mg cap — EAMC ₱5.45–11.20
  cetirizine: 20,       // 10mg tab — Watsons ₱19.75
  chlorphenamine: 8,    // ampule ₱15 / tab ~₱5
  cotrimoxazole: 5,     // 800mg tab — Nueva Ecija ₱2.75
  eye_ointment: 150,    // newborn eye prophylaxis — CSTH ₱250 service+drug
  feeding_bottles: 200, // 3-in-1 set
  hepb_vaccine: 250,    // Hep B pediatric monodose — EAMC bid ₱233
  hyoscine: 30,         // Buscopan ampule — DOH hospitals ₱21–69
  isoxsuprine: 200,     // ampule — DOH hospitals ₱186–284
  iv_fluids: 80,        // 1L bottle — DOH hospitals ₱40–130
  mefenamic_acid: 35,   // 500mg — Watsons ₱31.25
  metoclopramide: 25,   // ampule — DOH hospitals ₱9.75–25
  nasal_saline: 80,     // Sodium Nasoclear drops
  newborn_screening: 1200, // regular ₱800 / expanded ₱1,800 — CSTH
  newborn_vitamin_k: 80,// phytomenadione ampule — ₱15–22 drug + administration
  oxytocin: 60,         // 10IU ampule — DOH hospitals ₱21–156
  pain_reliever: 10,
  paracetamol: 6,       // 500mg tab — DPRI ₱0.79–2.25, brand ~₱5
  salbutamol: 200,      // Ventolin inhaler/nebule
  sulfur_soap: 60,
  suture_set: 200,      // perineal repair set
  xylocaine_gel: 120,
  // vitamins & maternal supplements (per pack/tin as dispensed)
  ameciron: 15, anifer: 15,           // iron + folic acid strips
  auronin_ob: 45,                     // OB multivitamin strip
  bonina: 370,                        // Bonina maternal milk 350g — ~₱370
  calciv_flex: 200,                   // calcium + vit D chewable
  enfamama: 460,                      // Enfamama A+ 350g — Watsons ₱460.75
  lactum: 350,                        // Lactum maternal milk
  magnepenon: 150,                    // magnesium
  natalcare: 250,                     // Natalcare vitamins & minerals
  natalion: 200                       // Natalion
};

async function priceItems() {
  const list = await call('it', 'GET', '/clinic/options?all=1');
  const opts = list.data?.options || list.data || [];
  const byCode = new Map(opts.map((o) => [`${o.option_group}:${o.code}`, o]));
  let updated = 0, skipped = 0;
  for (const [code, price] of Object.entries(PRICES)) {
    // find across item + vitamin groups
    const hit = byCode.get(`item:${code}`) || byCode.get(`vitamin:${code}`) || byCode.get(`bundle:${code}`);
    if (!hit) { console.log(`  ! no option for ${code}`); skipped++; continue; }
    if (Number(hit.price) === price) { skipped++; continue; }
    const r = await call('it', 'PUT', `/clinic/options/${hit.id}`, { price });
    if (ok(r.status)) updated++;
    else console.log(`  ! price ${code} failed:`, r.data);
  }
  console.log(`Prices: ${updated} updated, ${skipped} already set/missing`);
}

async function prenatal(patientId, visitDate, nextVisit, vitals, note) {
  const r = await call('midwife', 'POST', '/consultations', {
    patient_id: patientId, consultation_type: 'prenatal', visit_date: visitDate,
    chief_complaint: 'Prenatal check-up',
    subjective: note, assessment: 'Pregnancy progressing normally',
    plan: 'Continue prenatal vitamins; ANC follow-up as scheduled',
    prescription: 'Ferrous sulfate + folic acid',
    prenatal_data: { visit_date: visitDate, ...vitals, danger_signs: [], counseling: 'ANC education given' },
    next_visit: nextVisit, ai_summary_used: false
  });
  if (!ok(r.status)) console.log(`  ! prenatal consult ${visitDate} failed:`, r.data);
  return r;
}

async function main() {
  console.log(`Seeding mock data → ${BASE}\n`);

  await priceItems();

  // Rename the two E2E test patients to presentable names.
  const patients = await call('midwife', 'GET', '/patients?search=Santos-E2E');
  const e2e = (patients.data?.data || patients.data || []).filter((p) => /Santos-E2E/.test(p.last_name));
  const renames = ['Anna Marie Santos', 'Rose Ann Bautista'];
  for (let i = 0; i < e2e.length; i++) {
    const [fn, ln] = renames[i % renames.length].split(' ');
    const r = await call('midwife', 'PUT', `/patients/${e2e[i].id}`, { first_name: fn, last_name: ln });
    console.log(`${ok(r.status) ? '✓' : '✗'} renamed patient ${e2e[i].id} → ${renames[i % renames.length]}`);
  }

  // ── A) Carla Mendoza — complete journey, delivered Oct 2026 ───────────
  console.log('\n— Carla Mendoza (delivered Oct 2026, PH claim partially paid) —');
  const carla = await call('midwife', 'POST', '/patients', {
    first_name: 'Carla', last_name: 'Mendoza', sex: 'Female',
    date_of_birth: '1995-03-20', age: 31, contact_number: '09171234567',
    address: '12 Mabini St., Brgy. San Roque, Quezon City'
  });
  if (!ok(carla.status)) { console.log('patient create failed', carla.data); return; }
  const cp = carla.data.id;
  await call('midwife', 'POST', `/patients/${cp}/pregnancies`, {
    lmp: '2026-01-12', edd: '2026-10-19', gp: 'G2P1', trimester: 'third', weeks: 40,
    status: 'Ongoing', ob_index: 'G2P1', blood_type: 'O+', baseline_weight_kg: 55,
    baseline_height_cm: 158, pregnancy_number: 2
  });
  const carlaVitals = [
    { bp: '108/68', temperature: 36.7, pulse_rate: 80, spo2: 99, weight_kg: 57.5, fundic_height_cm: 20, fetal_heart_tone: 150 },
    { bp: '112/72', temperature: 36.8, pulse_rate: 84, spo2: 98, weight_kg: 60.0, fundic_height_cm: 26, fetal_heart_tone: 146 },
    { bp: '118/78', temperature: 36.9, pulse_rate: 88, spo2: 98, weight_kg: 63.5, fundic_height_cm: 31, fetal_heart_tone: 144 },
    { bp: '124/82', temperature: 37.0, pulse_rate: 92, spo2: 98, weight_kg: 66.0, fundic_height_cm: 34, fetal_heart_tone: 142 }
  ];
  const carlaDates = ['2026-03-16', '2026-05-25', '2026-08-17', '2026-09-28'];
  for (let i = 0; i < 4; i++) {
    await prenatal(cp, carlaDates[i], carlaDates[i + 1] || '2026-10-05', carlaVitals[i], `ANC visit ${i + 1}`);
  }
  // Admit → deliver → discharge (dates in the past, realistic spacing)
  const adm = await call('midwife', 'POST', '/admissions', {
    patient_id: cp, medicare: 'philhealth_member', philhealth_pin: '12-104567890-3',
    philhealth_packages: ['nsdbf', '99460'], consent_signed: true, consent_by: 'Carla Mendoza',
    consent_signer_type: 'patient', chief_complaint: 'Labor pains at term',
    admitting_diagnosis: 'G2P1 40 weeks, active labor', bp: '126/84', pulse: 96,
    resp_rate: 18, temperature: 37.0, admitted_at: iso('2026-10-17', 6)
  });
  if (!ok(adm.status)) { console.log('  ! admit failed:', adm.data); }
  else {
    const aid = adm.data.id;
    await call('midwife', 'POST', `/admissions/${aid}/status`, { status: 'in_labor' });
    await call('midwife', 'POST', `/admissions/${aid}/labor`, { cervix_cm: 8, station: '+2', fetal_heart_rate: 140, membranes: 'ruptured_clear', bp_systolic: 124, bp_diastolic: 80, pulse: 94, temperature: 36.9, spo2: 98 });
    const del = await call('midwife', 'PUT', `/admissions/${aid}/delivery`, {
      delivered_at: iso('2026-10-19', 14), delivery_type: 'nsd', attendant: 'Rovin John Mantes',
      placenta: 'complete', blood_loss_ml: 350, perineum: 'tear_1', oxytocin_given: true,
      newborns: [{ name: 'Sofia Mendoza', sex: 'Female', birth_status: 'live', weight_grams: 3050, length_cm: 49, head_circumference_cm: 33, apgar_1: 8, apgar_5: 9, essential_care: ['drying', 'skin_to_skin', 'cord_care', 'breastfeeding', 'vitamin_k', 'bcg', 'hepatitis_b', 'newborn_screening', 'eye_prophylaxis'] }]
    });
    console.log(`${ok(del.status) ? '✓' : '✗'} Carla delivery recorded`);
    await call('midwife', 'PUT', `/admissions/${aid}/checklist`, {
      items: { danger_signs_checked: true, breastfeeding_started: true, selfcare_info: true, newborn_care_info: true, wounds_checked: true }, danger_signs: []
    });
    let tx = await call('midwife', 'POST', `/admissions/${aid}/transaction`, {});
    if (tx.status === 409 && tx.data?.code === 'INCOMPLETE_TOTAL') {
      tx = await call('midwife', 'POST', `/admissions/${aid}/transaction`, { confirm_incomplete: true });
    }
    console.log(`${ok(tx.status) ? '✓' : '✗'} Carla transaction sent to cashier`);
    const dis = await call('midwife', 'POST', `/admissions/${aid}/discharge`, {
      disposition: 'improved', discharged_at: iso('2026-10-20', 10),
      final_diagnosis: 'Term NSD, live female infant 3.05kg',
      instructions: 'Rest, hydrate, attend postnatal check-ups',
      mother_condition: 'improved', newborn_condition: 'well',
      follow_up_date: '2026-10-27', results: ['recovered', 'improved']
    });
    if (!ok(dis.status)) {
      // Min-stay or checklist edge — retry once with an override reason.
      const dis2 = await call('midwife', 'POST', `/admissions/${aid}/discharge`, {
        disposition: 'improved', discharged_at: iso('2026-10-20', 10),
        final_diagnosis: 'Term NSD, live female infant 3.05kg',
        instructions: 'Rest, hydrate, attend postnatal check-ups',
        mother_condition: 'improved', newborn_condition: 'well',
        follow_up_date: '2026-10-27', results: ['recovered', 'improved'],
        override_reason: 'Mock data — minimum stay waived'
      });
      console.log(`${ok(dis2.status) ? '✓' : '✗'} Carla discharged${ok(dis2.status) ? '' : ' — ' + JSON.stringify(dis2.data)}`);
    } else console.log('✓ Carla discharged');
    // Claim: filed, partially reimbursed — shows as outstanding on the roster.
    await call('midwife', 'PATCH', `/admissions/${aid}/philhealth-claim`, {
      filed_at: '2026-10-25', transmittal_no: 'CF2-2026-1187', notes: 'Filed via eClaims',
      amount_received: 8000, paid_at: '2026-11-18'
    });
    console.log('✓ Carla claim filed, ₱8,000 of ₱16,950 received (partially reimbursed)');
    // One postnatal visit after discharge.
    await call('midwife', 'POST', '/consultations', {
      patient_id: cp, consultation_type: 'postnatal', visit_date: '2026-11-03',
      chief_complaint: 'Postnatal check-up', assessment: 'Recovering well', plan: 'Continue postnatal care',
      postnatal_data: { visit_date: '2026-11-03', bp: '116/74', temperature: 36.6, pulse_rate: 78, weight_kg: 62.5, bleeding: 'none', uterus: 'firm', remarks: '6-day postpartum check' },
      ai_summary_used: false
    });
  }

  // ── B) Josephine Ramos — third trimester, EDD Feb 2027 ────────────────
  console.log('\n— Josephine Ramos (28wks, EDD Feb 2027) —');
  const jose = await call('midwife', 'POST', '/patients', {
    first_name: 'Josephine', last_name: 'Ramos', sex: 'Female',
    date_of_birth: '1992-07-08', age: 34, contact_number: '09182223344',
    address: '45 Retiro St., Brgy. Progreso, Makati'
  });
  if (ok(jose.status)) {
    const jp = jose.data.id;
    await call('midwife', 'POST', `/patients/${jp}/pregnancies`, {
      lmp: '2026-05-18', edd: '2027-02-21', gp: 'G1P0', trimester: 'third', weeks: 29,
      status: 'Ongoing', ob_index: 'G1P0', blood_type: 'A+', baseline_weight_kg: 62,
      baseline_height_cm: 160, pregnancy_number: 1
    });
    const jv = [
      { bp: '110/70', weight_kg: 64, fundic_height_cm: 18, fetal_heart_tone: 152 },
      { bp: '114/74', weight_kg: 66.5, fundic_height_cm: 24, fetal_heart_tone: 148 },
      { bp: '120/78', weight_kg: 69, fundic_height_cm: 28, fetal_heart_tone: 146 },
      { bp: '126/82', weight_kg: 71.5, fundic_height_cm: 31, fetal_heart_tone: 144 }
    ];
    const jd = ['2026-06-29', '2026-08-10', '2026-10-05', '2026-11-16'];
    for (let i = 0; i < 4; i++) await prenatal(jp, jd[i], jd[i + 1] || '2026-12-14', jv[i], `ANC visit ${i + 1}`);
    console.log('✓ Josephine: 4 prenatal consults, ~29 weeks');
  }

  // ── C) Marites Cruz — second trimester, EDD Jun 2027 ──────────────────
  console.log('\n— Marites Cruz (18wks, EDD Jun 2027) —');
  const mar = await call('midwife', 'POST', '/patients', {
    first_name: 'Marites', last_name: 'Cruz', sex: 'Female',
    date_of_birth: '1990-01-30', age: 36, contact_number: '09193334455',
    address: '8 Molave Ave., Brgy. Kamuning, Quezon City'
  });
  if (ok(mar.status)) {
    const mp = mar.data.id;
    await call('midwife', 'POST', `/patients/${mp}/pregnancies`, {
      lmp: '2026-09-02', edd: '2027-06-09', gp: 'G3P2', trimester: 'second', weeks: 18,
      status: 'Ongoing', ob_index: 'G3P2', blood_type: 'B+', baseline_weight_kg: 70,
      baseline_height_cm: 152, pregnancy_number: 3
    });
    await prenatal(mp, '2026-10-12', '2026-11-09', { bp: '116/76', weight_kg: 71, fundic_height_cm: 14, fetal_heart_tone: 150 }, 'ANC visit 1');
    await prenatal(mp, '2026-11-23', '2026-12-21', { bp: '118/78', weight_kg: 72.5, fundic_height_cm: 17, fetal_heart_tone: 148 }, 'ANC visit 2');
    console.log('✓ Marites: 2 prenatal consults, ~18 weeks');
  }

  // ── D) Liza Fernandez — first trimester, EDD Aug 2027 ─────────────────
  console.log('\n— Liza Fernandez (2wks, EDD Aug 2027) —');
  const liza = await call('midwife', 'POST', '/patients', {
    first_name: 'Liza', last_name: 'Fernandez', sex: 'Female',
    date_of_birth: '1997-11-05', age: 29, contact_number: '09184445566',
    address: '23 Acacia Rd., Brgy. Bagumbayan, Quezon City'
  });
  if (ok(liza.status)) {
    const lp = liza.data.id;
    await call('midwife', 'POST', `/patients/${lp}/pregnancies`, {
      lmp: '2026-11-20', edd: '2027-08-27', gp: 'G1P0', trimester: 'first', weeks: 2,
      status: 'Ongoing', ob_index: 'G1P0', blood_type: 'O-', baseline_weight_kg: 52,
      baseline_height_cm: 150, pregnancy_number: 1
    });
    await prenatal(lp, '2026-12-05', '2027-01-02', { bp: '104/66', weight_kg: 52.5 }, 'First ANC visit');
    console.log('✓ Liza: 1 prenatal consult, ~2 weeks');
  }

  console.log('\nDone. Mock patients are live in Patients / Pregnancy Tracking / Returning patients.');
  process.exit(0);
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
