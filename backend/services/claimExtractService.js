// Reads a PhilHealth claim photo (claim form draft or proof of submission)
// with a vision model and pulls out the fields staff would otherwise type:
// filed date, reference/transmittal number, amount paid, paid date.
// Best-effort — returns null when no API key is set or the read fails, so a
// photo upload never breaks because extraction did.
const Anthropic = require('@anthropic-ai/sdk');

const MODEL = process.env.CLAIM_OCR_MODEL || 'claude-haiku-4-5';
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // vision APIs reject very large images

let client = null;
function getClient() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return client;
}

const PROMPT = `This is a photo of a Philippine PhilHealth claim document or a screenshot proving a claim was filed/paid (e.g. a CF2 claim form, transmittal advice, or eClaims confirmation).

Extract only what is clearly legible and return STRICT JSON with these keys:
{
  "filed_at": "YYYY-MM-DD" or null,        // date the claim was filed/submitted to PhilHealth
  "transmittal_no": string or null,        // claim/reference/transmittal number
  "amount_received": number or null,       // amount PhilHealth paid/approved ( pesos, digits only )
  "paid_at": "YYYY-MM-DD" or null,         // date payment was received/approved
  "patient_name": string or null
}
Use null for anything not visible. Do not guess. Return only the JSON object.`;

function toIsoDate(v) {
  if (!v || typeof v !== 'string') return null;
  const m = v.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

async function extractClaimFields({ mime, data }) {
  const c = getClient();
  if (!c || !Buffer.isBuffer(data) || !data.length || data.length > MAX_IMAGE_BYTES) return null;
  try {
    const res = await c.messages.create({
      model: MODEL,
      max_tokens: 400,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mime, data: data.toString('base64') } },
          { type: 'text', text: PROMPT }
        ]
      }]
    });
    const text = res.content?.[0]?.text || '';
    const json = JSON.parse(text.replace(/```(?:json)?/g, '').trim());
    const amount = Number(json.amount_received);
    return {
      filed_at: toIsoDate(json.filed_at),
      transmittal_no: json.transmittal_no ? String(json.transmittal_no).trim().slice(0, 100) : null,
      amount_received: Number.isFinite(amount) && amount > 0 ? amount : null,
      paid_at: toIsoDate(json.paid_at),
      patient_name: json.patient_name ? String(json.patient_name).trim().slice(0, 150) : null
    };
  } catch (err) {
    console.warn('[claim-ocr] extraction failed:', err.message);
    return null;
  }
}

module.exports = { extractClaimFields };
