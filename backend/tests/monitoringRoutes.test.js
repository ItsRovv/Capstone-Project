const request = require('supertest');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'test-secret';

jest.mock('../config/db');
jest.mock('../models/Admission');
jest.mock('../models/Consultation');
jest.mock('../models/User');
jest.mock('../models/AuditLog');

const db = require('../config/db');
const Admission = require('../models/Admission');
const Consultation = require('../models/Consultation');
const app = require('../server');

const token = (role = 'clinical_consultant') => `Bearer ${jwt.sign({ id: 5, role, name: role }, 'test-secret')}`;
const get = (url) => request(app).get(`/api/v1${url}`).set('Authorization', token());

const isoDays = (offset) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

const patientRow = (over = {}) => ({
  patient_id: 1,
  consultation_type: 'normal',
  visit_date: new Date(),
  first_name: 'Maria',
  last_name: 'Santos',
  trimester: null,
  weeks: null,
  ...over
});

beforeEach(() => {
  jest.resetAllMocks();
  Admission.listFollowups.mockResolvedValue([]);
  Consultation.findLatestByType.mockResolvedValue([]);
  db.execute.mockResolvedValue([[]]);
});

describe('GET /monitoring/return-visits', () => {
  test('requires authentication', async () => {
    const res = await request(app).get('/api/v1/monitoring/return-visits');
    expect(res.status).toBe(401);
  });

  test('clinical roles can read the schedule', async () => {
    const res = await get('/monitoring/return-visits');
    expect(res.status).toBe(200);
  });

  test('front-desk roles cannot read monitoring routes', async () => {
    const res = await request(app).get('/api/v1/monitoring/missed-followups').set('Authorization', token('clinical_staff'));
    expect(res.status).toBe(403);
  });

  test('surfaces a pending postpartum follow-up as a postnatal due date', async () => {
    db.execute.mockResolvedValue([[patientRow({ consultation_type: 'postnatal', patient_id: 7 })]]);
    Admission.listFollowups.mockResolvedValue([
      { patient_id: 7, first_name: 'Maria', last_name: 'Santos', due_at: isoDays(3) }
    ]);

    const res = await get('/monitoring/return-visits');
    expect(res.status).toBe(200);
    const row = res.body.rows.find((r) => r.patient_id === 7);
    expect(row.due_kind).toBe('postnatal');
    expect(row.due_date).toBe(isoDays(3));
    expect(row.days_until).toBe(3);
  });

  test('surfaces the next_visit recorded on the latest prenatal consultation', async () => {
    db.execute.mockResolvedValue([[patientRow({ consultation_type: 'prenatal', patient_id: 9 })]]);
    Consultation.findLatestByType.mockImplementation((type) =>
      Promise.resolve(type === 'prenatal'
        ? [{
            patient_id: 9,
            patient_first_name: 'Ana',
            patient_last_name: 'Reyes',
            prenatal_data: { next_visit: isoDays(7) }
          }]
        : [])
    );

    const res = await get('/monitoring/return-visits');
    const row = res.body.rows.find((r) => r.patient_id === 9);
    expect(row.due_kind).toBe('prenatal');
    expect(row.due_date).toBe(isoDays(7));
    expect(row.days_until).toBe(7);
  });

  test('overdue follow-ups report negative days_until', async () => {
    db.execute.mockResolvedValue([[patientRow({ consultation_type: 'postnatal', patient_id: 3 })]]);
    Admission.listFollowups.mockResolvedValue([
      { patient_id: 3, first_name: 'Maria', last_name: 'Santos', due_at: isoDays(-5) }
    ]);

    const res = await get('/monitoring/return-visits');
    const row = res.body.rows.find((r) => r.patient_id === 3);
    expect(row.days_until).toBe(-5);
  });

  test('normal-consult patients show last visit and no due date; stale ones are excluded', async () => {
    db.execute.mockResolvedValue([[
      patientRow({ patient_id: 1, consultation_type: 'normal', visit_date: new Date() }),
      patientRow({ patient_id: 2, consultation_type: 'normal', visit_date: isoDays(-60) })
    ]]);

    const res = await get('/monitoring/return-visits');
    const ids = res.body.rows.map((r) => r.patient_id);
    expect(ids).toContain(1);
    expect(ids).not.toContain(2);
    const row = res.body.rows.find((r) => r.patient_id === 1);
    expect(row.due_date).toBeNull();
    expect(row.latest_type).toBe('normal');
  });

  test('normal-consult next_visit becomes a scheduled return', async () => {
    db.execute.mockResolvedValue([[patientRow({ consultation_type: 'normal', patient_id: 6 })]]);
    Consultation.findLatestByType.mockImplementation((type) =>
      Promise.resolve(type === 'normal'
        ? [{ patient_id: 6, patient_first_name: 'Maria', patient_last_name: 'Santos', next_visit: isoDays(14) }]
        : [])
    );

    const res = await get('/monitoring/return-visits');
    const row = res.body.rows.find((r) => r.patient_id === 6);
    expect(row.due_kind).toBe('normal');
    expect(row.due_date).toBe(isoDays(14));
    expect(row.days_until).toBe(14);
  });

  test('dedupes a patient with multiple due sources, keeping the earliest', async () => {
    db.execute.mockResolvedValue([[patientRow({ consultation_type: 'prenatal', patient_id: 4 })]]);
    Admission.listFollowups.mockResolvedValue([
      { patient_id: 4, first_name: 'Maria', last_name: 'Santos', due_at: isoDays(10) }
    ]);
    Consultation.findLatestByType.mockImplementation((type) =>
      Promise.resolve(type === 'prenatal'
        ? [{ patient_id: 4, patient_first_name: 'Maria', patient_last_name: 'Santos', prenatal_data: { next_visit: isoDays(4) } }]
        : [])
    );

    const res = await get('/monitoring/return-visits');
    const rows = res.body.rows.filter((r) => r.patient_id === 4);
    expect(rows).toHaveLength(1);
    expect(rows[0].due_date).toBe(isoDays(4));
    expect(rows[0].due_kind).toBe('prenatal');
  });
});
