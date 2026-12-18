const express = require('express');
const router = express.Router();
const summaryService = require('../services/summaryService');
const { generateDailyReport, generateWeeklyReport, generateMonthlyCensusReport, generateCustomReport, generateTrimesterReport, generatePhilhealthReport, generateItemsReport, generateRevenueReport } = require('../services/reportService');
const { runDailyReportJob } = require('../utils/scheduler');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/role');
const { requireStaff, requireClinical } = require('../middleware/role');
const { summaryLimiter, reportGenLimiter } = require('../middleware/rateLimit');

// Summary tooling is clinic-internal — patients are not allowed.
router.use(auth, requireStaff);

/**
 * Return a friendly error message for common failures.
 */
function summaryErrorMessage(err) {
  const msg = err.message || '';
  if (err.status === 429 || msg.includes('429')) {
    return 'Too many requests. Please wait a moment and try again.';
  }
  return 'Failed to generate report. Please try again later.';
}

// Note summarization endpoint — all authenticated staff
router.post('/summarize-note', auth, summaryLimiter, async (req, res) => {
  try {
    const { rawNote, context } = req.body;
    if (!rawNote) {
      return res.status(400).json({ message: 'Raw note is required' });
    }

    const structured = await summaryService.summarizeNote(rawNote, context || {});

    res.json({ success: true, structured });
  } catch (err) {
    console.error('[summary] summarize-note error:', err.message);
    res.status(500).json({ message: summaryErrorMessage(err) });
  }
});

// Report generation endpoint (daily, weekly, monthly, custom range or trimester) — admin/doctor only
router.post('/generate-report', auth, requireClinical, summaryLimiter, reportGenLimiter, async (req, res) => {
  try {
    const { date, type = 'daily', startDate, endDate, trimester } = req.body;

    let result;
    if (['philhealth', 'items', 'revenue'].includes(type)) {
      // Operations reports take a range; a lone `date` means that single day.
      result = type === 'philhealth'
        ? await generatePhilhealthReport(startDate, endDate, date)
        : type === 'items'
          ? await generateItemsReport(startDate, endDate, date)
          : await generateRevenueReport(startDate, endDate, date);
    } else if (type === 'custom' || type === 'trimester') {
      if (!startDate || !endDate) {
        return res.status(400).json({ message: 'Start and end dates are required for this report type.' });
      }
      result = type === 'custom'
        ? await generateCustomReport(startDate, endDate)
        : await generateTrimesterReport(trimester, startDate, endDate);
    } else {
      if (!date) {
        return res.status(400).json({ message: 'Date is required' });
      }
      result =
        type === 'monthly'
          ? await generateMonthlyCensusReport(date)
          : type === 'weekly'
            ? await generateWeeklyReport(date)
            : await generateDailyReport(date);
    }

    res.json({ success: true, ...result });
  } catch (err) {
    console.error('[summary] generate-report error:', err.message);
    res.status(500).json({ message: summaryErrorMessage(err) });
  }
});

// Manually trigger the automatic end-of-day report job — admin/doctor only
router.post('/run-daily-report', auth, requireClinical, summaryLimiter, reportGenLimiter, async (req, res) => {
  try {
    const result = await runDailyReportJob();
    if (!result) {
      return res.status(500).json({ message: 'Daily report job failed' });
    }
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('[summary] run-daily-report error:', err.message);
    res.status(500).json({ message: summaryErrorMessage(err) });
  }
});

module.exports = router;
