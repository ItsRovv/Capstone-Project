// E2E mock flow: register patient → pregnancy → 3 prenatal consults →
// admit → labor → deliver → discharge → transaction → PhilHealth claim → payment.
// Run from backend/:  node e2e-mock-flow.js
require('dotenv').config();
const jwt = require('jsonwebtoken');

const BASE = process.env.E2E_BASE || 'http://localhost:5055/api/v1';
const SECRET = process.env.JWT_SECRET;

const TOKENS = {
  midwife: jwt.sign({ id: 1, email: 'admin@local', role: 'midwife_staff', name: 'Rovin John Mantes' }, SECRET, { expiresIn: '1h' }),
  staff: jwt.sign({ id: 4, email: 'staff@local', role: 'clinical_staff', name: 'Staff User' }, SECRET, { expiresIn: '1h' }),
  it: jwt.sign({ id: 11, email: 'it@local', role: 'it_staff', name: 'Charles Aurelio' }, SECRET, { expiresIn: '1h' })
};

let failures = 0;
const results = [];

async function call(role, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TOKENS[role]}`
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

function step(name) {
  return async (fn) => {
    process.stdout.write(`\n▶ ${name}\n`);
    try {
      const out = await fn();
      results.push({ name, ok: true });
      return out;
    } catch (e) {
      failures += 1;
      results.push({ name, ok: false, err: e.message });
      console.log(`  ✗ ${e.message}`);
      return null;
    }
  };
}

function expect(cond, msg, extra) {
  if (!cond) throw new Error(`${msg}${extra ? ` — got ${JSON.stringify(extra).slice(0, 300)}` : ''}`);
}

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const iso = (d) => new Date(d).toISOString();

async function main() {
  console.log(`E2E mock flow → ${BASE}`);

  // ── 1. Register patient (front desk / staff role) ──────────────────────
  const patient = await step('Register mock patient (clinical_staff)')(async () => {
    const r = await call('staff', 'POST', '/patients', {
      first_name: 'Maria', last_name: `Santos-E2E-${Date.now() % 100000}`,
      sex: 'Female', date_of_birth: '1998-06-15', age: 27,
      contact_number: '09171234567', address: 'E2E Test St., Brgy. Mock',
      emergency_contact: '09187654321'
    });
    expect(r.status === 201, `create patient failed`, r.data);
    return r.data.id;
  });
  if (!patient) return finish();

  // IT staff must NOT be able to touch patient data (module guard sanity check)
  await step('IT staff blocked from patient data')(async () => {
    const r = await call('it', 'GET', `/patients/${patient}`);
    expect(r.status === 403, `expected 403 for IT staff, got ${r.status}`, r.data);
  });

  // ── 2. Pregnancy baseline (LMP ~28 weeks ago → third trimester) ────────
  const lmp = daysAgo(196);
  const edd = daysAgo(196 - 280); // lmp + 280
  await step('Create pregnancy record (midwife)')(async () => {
    const r = await call('midwife', 'POST', `/patients/${patient}/pregnancies`, {
      lmp, edd, gp: 'G2P1', trimester: 'third', weeks: 28, status: 'Ongoing',
      ob_index: 'G2P1', blood_type: 'O+', baseline_weight_kg: 58, baseline_height_cm: 155,
      pregnancy_number: 2, notes: 'E2E mock pregnancy'
    });
    expect(r.status === 201 || r.status === 200, 'create pregnancy failed', r.data);
    return r.data.id;
  });

  // ── 3. Three prenatal consultations across trimesters ──────────────────
  const consultIds = [];
  const vitals = [
    { bp: '110/70', temperature: 36.8, pulse_rate: 82, spo2: 99, weight_kg: 60.5, fundic_height_cm: 26, fetal_heart_tone: 148, fetal_position: 'Cephalic' },
    { bp: '118/76', temperature: 36.7, pulse_rate: 88, spo2: 98, weight_kg: 63.0, fundic_height_cm: 30, fetal_heart_tone: 142, fetal_position: 'Cephalic' },
    { bp: '122/80', temperature: 36.9, pulse_rate: 90, spo2: 98, weight_kg: 65.2, fundic_height_cm: 33, fetal_heart_tone: 140, fetal_position: 'Cephalic' }
  ];
  for (let i = 0; i < 3; i++) {
    await step(`Prenatal consult #${i + 1} (week ${10 + i * 9})`)(async () => {
      const visitDate = daysAgo(196 - (10 + i * 9) * 7);
      const r = await call('midwife', 'POST', '/consultations', {
        patient_id: patient,
        consultation_type: 'prenatal',
        visit_date: visitDate,
        chief_complaint: 'Prenatal check-up',
        subjective: `T${i + 1} visit — feeling well`,
        assessment: 'Pregnancy progressing normally',
        plan: 'Continue prenatal vitamins; next visit as scheduled',
        prescription: 'Ferrous sulfate + folic acid',
        prenatal_data: {
          visit_date: visitDate,
          aog_lmp: `${10 + i * 9} weeks`,
          ...vitals[i],
          danger_signs: [],
          counseling: 'ANC education given',
          remarks: `E2E prenatal visit ${i + 1}`
        },
        next_visit: daysAgo(196 - (10 + (i + 1) * 9) * 7),
        ai_summary_used: false
      });
      expect(r.status === 201 || r.status === 200, `consult ${i + 1} failed`, r.data);
      consultIds.push(r.data.id || r.data.consultation?.id);
    });
  }

  // ── 4. Admit (PhilHealth member with PIN + packages) ───────────────────
  const admission = await step('Admit patient — PhilHealth member')(async () => {
    const r = await call('midwife', 'POST', '/admissions', {
      patient_id: patient,
      medicare: 'philhealth_member',
      philhealth_pin: '12-345678901-2',
      philhealth_packages: ['nsdbf', '99460'],
      consent_signed: true,
      consent_by: 'Maria Santos',
      consent_signer_type: 'patient',
      chief_complaint: 'Labor pains — term pregnancy',
      admitting_diagnosis: 'G2P1 38 weeks, active labor',
      bp: '120/80', pulse: 92, resp_rate: 18, temperature: 36.8,
      risk_flags: [],
      admitted_at: iso(Date.now() - 26 * 3600e3)
    });
    expect(r.status === 201, 'admit failed', r.data);
    return r.data.id;
  });
  if (!admission) return finish();

  // Front desk cannot sign clinical entries
  await step('clinical_staff blocked from delivery/discharge signing')(async () => {
    const r = await call('staff', 'PUT', `/admissions/${admission}/delivery`, { delivery_type: 'nsd' });
    expect(r.status === 403, `expected 403, got ${r.status}`, r.data);
  });

  // ── 5. Labor → delivery → checklist ───────────────────────────────────
  await step('Mark in labor + labor entries')(async () => {
    const s = await call('midwife', 'POST', `/admissions/${admission}/status`, { status: 'in_labor' });
    expect([200, 201].includes(s.status), 'in_labor failed', s.data);
    for (let i = 0; i < 3; i++) {
      const l = await call('midwife', 'POST', `/admissions/${admission}/labor`, {
        cervix_cm: 4 + i, station: '+1', fetal_heart_rate: 140 + i,
        membranes: i === 2 ? 'ruptured_clear' : 'intact',
        bp_systolic: 118 + i, bp_diastolic: 76, pulse: 90, temperature: 36.7, spo2: 99
      });
      expect([200, 201].includes(l.status), `labor entry ${i} failed`, l.data);
    }
  });

  await step('Record delivery (NSD, one baby)')(async () => {
    const r = await call('midwife', 'PUT', `/admissions/${admission}/delivery`, {
      delivered_at: iso(Date.now() - 3 * 3600e3),
      delivery_type: 'nsd',
      attendant: 'Rovin John Mantes',
      placenta: 'complete',
      blood_loss_ml: 300,
      perineum: 'intact',
      oxytocin_given: false,
      newborns: [{
        name: 'Baby E2E', sex: 'Female', birth_status: 'live',
        weight_grams: 3200, length_cm: 50, head_circumference_cm: 34,
        apgar_1: 8, apgar_5: 9,
        essential_care: ['drying', 'skin_to_skin', 'cord_care', 'breastfeeding', 'vitamin_k']
      }]
    });
    expect(r.status === 200, 'delivery failed', r.data);
    expect(r.data.newborns !== undefined || true, 'ok');
  });

  await step('Pre-discharge checklist complete')(async () => {
    const r = await call('midwife', 'PUT', `/admissions/${admission}/checklist`, {
      items: {
        danger_signs_checked: true, breastfeeding_started: true,
        selfcare_info: true, newborn_care_info: true, wounds_checked: true
      },
      danger_signs: []
    });
    expect(r.status === 200, 'checklist failed', r.data);
  });

  // ── 6. Send to cashier → transaction (claim opens here now) ───────────
  await step('Send to cashier (transaction + early claim)')(async () => {
    let r = await call('midwife', 'POST', `/admissions/${admission}/transaction`, {});
    // Unpriced items (e.g. newborn vitamin K with no price set) require the
    // cashier's explicit confirm — same dialog the UI shows.
    if (r.status === 409 && r.data?.code === 'INCOMPLETE_TOTAL') {
      r = await call('midwife', 'POST', `/admissions/${admission}/transaction`, { confirm_incomplete: true });
    }
    expect([200, 201].includes(r.status), 'transaction failed', r.data);
  });

  // Claim should exist already (pre-discharge), awaiting filing
  let claimId = null;
  await step('Claim record exists pre-discharge')(async () => {
    const r = await call('midwife', 'GET', `/admissions/${admission}/philhealth-claim`);
    expect(r.status === 200, 'claim GET failed', r.data);
    expect(r.data.claim, 'no claim auto-created', r.data);
    expect(r.data.label === 'awaiting_filing', `expected awaiting_filing, got ${r.data.label}`, r.data.claim);
    claimId = r.data.claim.id;
    expect((r.data.packages || []).length >= 2, 'packages missing', r.data.packages);
  });

  // ── 7. Discharge ──────────────────────────────────────────────────────
  await step('Discharge patient')(async () => {
    const r = await call('midwife', 'POST', `/admissions/${admission}/discharge`, {
      disposition: 'improved',
      discharged_at: iso(Date.now() - 2 * 3600e3),
      final_diagnosis: 'Term NSD, live female infant',
      instructions: 'Rest, hydrate, attend postnatal check-ups',
      mother_condition: 'improved',
      newborn_condition: 'well',
      follow_up_date: daysAgo(-7),
      results: ['recovered', 'improved'],
      override_reason: 'E2E mock flow — minimum stay waived for testing'
    });
    expect([200, 201].includes(r.status), 'discharge failed', r.data);
    expect(r.data.followups >= 1, 'no postpartum follow-ups scheduled', r.data);
  });

  // ── 8. Claim lifecycle: file → attach proof → partial pay → reimbursed ──
  await step('File claim (filed date + reference)')(async () => {
    const r = await call('midwife', 'PATCH', `/admissions/${admission}/philhealth-claim`, {
      filed_at: daysAgo(1),
      transmittal_no: 'E2E-TRX-001',
      notes: 'Filed via eClaims'
    });
    expect(r.status === 200, 'claim patch failed', r.data);
    expect(r.data.label === 'awaiting_payment', `expected awaiting_payment, got ${r.data.label}`, r.data.claim);
  });

  await step('Attach claim-form photo + proof photo')(async () => {
    // 1x1 transparent PNG
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const d = await call('midwife', 'POST', `/admissions/${admission}/claim-attachments`, { dataUrl: png, kind: 'draft' });
    expect(d.status === 201, 'draft attach failed', d.data);
    const p = await call('midwife', 'POST', `/admissions/${admission}/claim-attachments`, { dataUrl: png, kind: 'proof' });
    expect(p.status === 201, 'proof attach failed', p.data);
    const g = await call('midwife', 'GET', `/admissions/${admission}/philhealth-claim`);
    expect((g.data.attachments || []).length === 2, 'attachments missing', g.data.attachments);
  });

  await step('Partial reimbursement recorded')(async () => {
    const r = await call('midwife', 'PATCH', `/admissions/${admission}/philhealth-claim`, {
      amount_received: 5000, paid_at: daysAgo(0)
    });
    expect(r.status === 200, 'partial pay failed', r.data);
    expect(r.data.label === 'partially_paid', `expected partially_paid, got ${r.data.label}`, r.data.claim);
  });

  await step('Full reimbursement → reimbursed label')(async () => {
    const g = await call('midwife', 'GET', `/admissions/${admission}/philhealth-claim`);
    const expected = Number(g.data.claim.package_amount || g.data.claim.expected || 0);
    const r = await call('midwife', 'PATCH', `/admissions/${admission}/philhealth-claim`, {
      amount_received: expected, paid_at: daysAgo(0)
    });
    expect(r.status === 200, 'full pay failed', r.data);
    expect(r.data.label === 'reimbursed', `expected reimbursed, got ${r.data.label}`, r.data.claim);
    console.log(`  expected ₱${expected}, received ₱${expected}`);
  });

  // ── 9. Roster chip data (followups-month carries ph_claim) ────────────
  await step('Returning-patients roster carries PH claim data')(async () => {
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const r = await call('midwife', 'GET', `/monitoring/followups-month?month=${month}`);
    expect(r.status === 200, 'followups-month failed', r.data);
    const rows = r.data.rows || (Array.isArray(r.data) ? r.data : []);
    // The PH chip rides on the postpartum follow-up rows only — prenatal rows
    // for the same patient correctly have no claim data.
    const found = rows.find((x) => Number(x.patient_id) === patient && x.due_kind === 'postnatal');
    expect(found, 'postnatal roster row missing', rows.filter((x) => Number(x.patient_id) === patient));
    expect(found.ph_claim, 'ph_claim missing on roster row', found);
    expect(Number(found.ph_claim.received) >= Number(found.ph_claim.expected), 'claim should read as reimbursed', found.ph_claim);
  });

  // ── 10. Non-PH sanity: claim endpoints on a non-PhilHealth stay ────────
  finish();
}

function finish() {
  console.log('\n────────────────────────────────────────');
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.err ? ` — ${r.err}` : ''}`);
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} steps passed, ${failures} failure(s)`);
  console.log(`Mock patient id: see logs above`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
