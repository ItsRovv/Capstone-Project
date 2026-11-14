// Mock the models, DB, and summary service so no real connections are needed.
jest.mock('../config/db');
jest.mock('../models/Consultation');
jest.mock('../models/Report');
jest.mock('../services/summaryService');
jest.mock('../models/Pregnancy');

const db = require('../config/db');
const Consultation = require('../models/Consultation');
const Report = require('../models/Report');
const summaryService = require('../services/summaryService');
const Pregnancy = require('../models/Pregnancy');
const { generateDailyReport, generateWeeklyReport, generateCustomReport, generateTrimesterReport } = require('../services/reportService');

beforeEach(() => {
  jest.clearAllMocks();
  summaryService.generateReport.mockResolvedValue('Daily summary text');
  Report.save.mockResolvedValue(42);
  db.query.mockResolvedValue([[]]);
  Pregnancy.findActive.mockResolvedValue([]);
  Pregnancy.findByDate.mockResolvedValue([]);
  Pregnancy.findByDateRange.mockResolvedValue([]);
});

describe('generateDailyReport', () => {
  test('builds a daily report and persists it', async () => {
    Consultation.findByDate.mockResolvedValue([
      { id: 1, diagnosis: 'UTI', chief_complaint: 'burning urination' },
      { id: 2, diagnosis: 'Fever', chief_complaint: 'high fever 3d' }
    ]);

    const result = await generateDailyReport('2026-06-15');

    expect(Consultation.findByDate).toHaveBeenCalledWith('2026-06-15');
    expect(summaryService.generateReport).toHaveBeenCalled();
    expect(Report.save).toHaveBeenCalled();
    expect(result).toMatchObject({
      id: 42,
      total_patients: 2,
      report_type: 'daily',
      date: '2026-06-15'
    });
  });

  test('works with zero consultations', async () => {
    Consultation.findByDate.mockResolvedValue([]);

    const result = await generateDailyReport('2026-06-16');

    expect(result.total_patients).toBe(0);
    expect(Report.save).toHaveBeenCalled();
  });
});

describe('generateWeeklyReport', () => {
  test('queries a 7-day inclusive window and persists the report', async () => {
    Consultation.findByDateRange.mockResolvedValue([
      { id: 1, diagnosis: 'Hypertension', chief_complaint: 'headache' }
    ]);

    const result = await generateWeeklyReport('2026-06-14');

    expect(Consultation.findByDateRange).toHaveBeenCalledWith('2026-06-08', '2026-06-14');
    expect(result.report_type).toBe('weekly');
    expect(result.range).toEqual({ start: '2026-06-08', end: '2026-06-14' });
  });
});

describe('generateCustomReport', () => {
  test('queries the given range and persists a custom report', async () => {
    Consultation.findByDateRange.mockResolvedValue([
      { id: 1, patient_id: 5, diagnosis: 'Anemia', chief_complaint: 'fatigue' }
    ]);

    const result = await generateCustomReport('2026-06-01', '2026-06-15');

    expect(Consultation.findByDateRange).toHaveBeenCalledWith('2026-06-01', '2026-06-15');
    expect(Report.save).toHaveBeenCalledWith(
      expect.objectContaining({ report_type: 'custom', date: '2026-06-15' })
    );
    expect(result).toMatchObject({
      report_type: 'custom',
      total_patients: 1,
      range: { start: '2026-06-01', end: '2026-06-15' }
    });
  });

  test('rejects inverted or malformed dates', async () => {
    await expect(generateCustomReport('2026-06-15', '2026-06-01')).rejects.toThrow('Start date');
    await expect(generateCustomReport('not-a-date', '2026-06-01')).rejects.toThrow('YYYY-MM-DD');
  });
});

describe('generateTrimesterReport', () => {
  test('scopes consultations and pregnancy stats to the selected trimester', async () => {
    Pregnancy.findActive.mockResolvedValue([
      { patient_id: 1, trimester: 2, status: 'Ongoing', edd: '2027-01-01' },
      { patient_id: 2, trimester: 1, status: 'Ongoing', edd: '2027-03-01' }
    ]);
    Pregnancy.findByDateRange.mockResolvedValue([
      { patient_id: 1, trimester: 2, status: 'Ongoing' }
    ]);
    Consultation.findByPatientsInDateRange.mockResolvedValue([
      { id: 9, patient_id: 1, diagnosis: 'GDM', chief_complaint: 'polyuria' }
    ]);

    const result = await generateTrimesterReport(2, '2026-06-01', '2026-06-30');

    expect(Consultation.findByPatientsInDateRange).toHaveBeenCalledWith([1], '2026-06-01', '2026-06-30');
    expect(Report.save).toHaveBeenCalledWith(
      expect.objectContaining({ report_type: 'trimester', date: '2026-06-30' })
    );
    expect(result.report_type).toBe('trimester');
    expect(result.trimester).toBe(2);
    expect(result.metrics.pregnancy.activeTotal).toBe(1);
    expect(result.metrics.pregnancy.byTrimester).toEqual({ 1: 0, 2: 1, 3: 0 });
  });

  test('rejects invalid trimester values', async () => {
    await expect(generateTrimesterReport(4, '2026-06-01', '2026-06-30')).rejects.toThrow('Trimester');
    await expect(generateTrimesterReport('x', '2026-06-01', '2026-06-30')).rejects.toThrow('Trimester');
  });
});
