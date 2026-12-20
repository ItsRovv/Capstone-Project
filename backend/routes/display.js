const express = require('express');
const router = express.Router();
const Queue = require('../models/Queue');
const ClinicOption = require('../models/ClinicOption');
const { routeError } = require('../utils/routeError');

// Public waiting-area TV display — no login. Shows only what a waiting
// patient may see: queue number, last name, consult type, status.
// Optional ?key= must match the clinic's `queue_display_key` setting (or the
// QUEUE_DISPLAY_KEY env var) when one is configured — set it if the URL leaks.
router.get('/queue', async (req, res) => {
  try {
    const settings = await ClinicOption.getSettingsMap().catch(() => ({}));
    const expected = String(settings.queue_display_key || process.env.QUEUE_DISPLAY_KEY || '').trim();
    if (expected && String(req.query.key || '') !== expected) {
      return res.status(403).json({ message: 'Invalid display key' });
    }
    const rows = await Queue.listToday();
    res.json(rows.map((r) => ({
      id: r.id,
      queue_number: r.queue_number,
      last_name: r.last_name,
      consultation_type: r.consultation_type || 'normal',
      status: r.status,
      priority: r.priority || 'routine',
      served_at: r.served_at || null,
      last_call_at: r.last_call_at || null
    })));
  } catch (err) {
    routeError(res, err);
  }
});

module.exports = router;
