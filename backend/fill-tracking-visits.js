// Backfill pregnancy tracking gaps for mock patients:
//  1) Normalize trimester labels to canonical '1st/2nd/3rd Trimester'
//  2) Add next_visit to the latest prenatal consult of each ongoing mock
//     pregnancy so they appear on the Pregnancy Tracking visit schedule.
// Run: node fill-tracking-visits.js
const jwt = require('jsonwebtoken');
const db = require('./config/db');

const BASE = process.env.E2E_BASE || 'http://localhost:5000/api/v1';
const SECRET = process.env.JWT_SECRET || require('dotenv').config({ path: require('path').join(__dirname, '.env') }).parsed?.JWT_SECRET;
const TOKEN = jwt.sign({ id: 1, email: 'admin@local', role: 'midwife_staff', name: 'Rovin John Mantes' }, SECRET, { expiresIn: '1h' });

// patient_id -> { consultId, nextVisit }
const NEXT_VISITS = {
  71: { consultId: 379, nextVisit: '2026-12-14' }, // Josephine ~30w, q4wk ANC
  72: { consultId: 381, nextVisit: '2026-12-21' }, // Marites ~14w
  73: { consultId: 382, nextVisit: '2027-01-02' }  // Liza ~3w, first follow-up
};

async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}`, ...(options.headers || {}) }
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${options.method || 'GET'} ${path} → ${res.status}: ${body.message || JSON.stringify(body)}`);
  return body;
}

async function main() {
  // 1) Canonical trimester labels on all mock pregnancies
  await db.execute(
    `UPDATE pregnancies SET trimester = CASE trimester
       WHEN 'first' THEN '1st Trimester' WHEN '1' THEN '1st Trimester'
       WHEN 'second' THEN '2nd Trimester' WHEN '2' THEN '2nd Trimester'
       WHEN 'third' THEN '3rd Trimester' WHEN '3' THEN '3rd Trimester'
       ELSE trimester END
     WHERE patient_id IN (68,69,70,71,72,73)`
  );
  console.log('trimester labels normalized');

  // 2) Merge next_visit into each latest prenatal consult via the API
  for (const [pid, { consultId, nextVisit }] of Object.entries(NEXT_VISITS)) {
    const [rows] = await db.execute('SELECT prenatal_data FROM consultations WHERE id = ?', [consultId]);
    const data = typeof rows[0].prenatal_data === 'string' ? JSON.parse(rows[0].prenatal_data || '{}') : (rows[0].prenatal_data || {});
    data.next_visit = nextVisit;
    await api(`/consultations/${consultId}`, { method: 'PUT', body: JSON.stringify({ patient_id: Number(pid), prenatal_data: data }) });
    console.log(`consult ${consultId} (patient ${pid}): next_visit=${nextVisit}`);
  }

  // 3) Sanity check: what the visit schedule now returns for our patients
  const rv = await api('/monitoring/return-visits?days=60&pastDays=60');
  for (const r of rv.rows.filter((x) => [68, 69, 70, 71, 72, 73].includes(x.patient_id))) {
    console.log(`  ${r.first_name} ${r.last_name}: type=${r.latest_type} trimester=${r.trimester} weeks=${r.weeks} due=${r.due_date} (${r.due_kind})`);
  }
  console.log('done');
  process.exit(0);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
