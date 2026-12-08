// Newborn growth classification — simplified INTERGROWTH-21st weight-for-
// gestational-age bands (P10 / P90, grams) by completed gestational week.
// Used to label a baby SGA / AGA / LGA at birth. Values are approximate and
// unisex-adjusted; treat the badge as "estimated", not a diagnostic chart.

// [week, P10 g, P90 g] — term anchor ~40w: P10 3150 / P90 3750.
export const WEIGHT_FOR_GA = [
  [24, 550, 850], [25, 650, 950], [26, 750, 1100], [27, 850, 1250],
  [28, 950, 1400], [29, 1050, 1550], [30, 1200, 1700], [31, 1350, 1900],
  [32, 1500, 2050], [33, 1650, 2250], [34, 1850, 2450], [35, 2050, 2700],
  [36, 2300, 2950], [37, 2550, 3200], [38, 2750, 3400], [39, 2950, 3600],
  [40, 3150, 3750], [41, 3300, 3900], [42, 3400, 4000]
];

export const LBW_G = 2500;          // low birth weight
export const VLBW_G = 1500;         // very low birth weight
export const MACROSOMIA_G = 4000;   // ≥4.0 kg

// Rough expected ranges for the other birth measurements at term — shown as
// entry hints only; the measurements themselves are always taken by staff.
export const TERM_MEASUREMENT_HINTS = {
  length_cm: 'Typical term length ~46–53 cm',
  head_circumference_cm: 'Typical term HC ~30–35 cm',
  chest_circumference_cm: 'Typical term CC ~30–34 cm',
  abdominal_circumference_cm: 'Typical term AC ~29–35 cm'
};

const clampWeek = (days) => Math.min(42, Math.max(24, Math.floor(Number(days) / 7)));

// Sex offset approximates INTERGROWTH-21st male/female difference (~100 g).
export function weightBand(gaDays, sex) {
  const week = clampWeek(gaDays);
  const row = WEIGHT_FOR_GA.find(([w]) => w === week) || WEIGHT_FOR_GA[WEIGHT_FOR_GA.length - 1];
  const offset = String(sex).toLowerCase() === 'male' ? 100 : String(sex).toLowerCase() === 'female' ? -100 : 0;
  return { week, p10: row[1] + offset, p90: row[2] + offset };
}

// Returns { sizeClass, alerts } — sizeClass is null when GA or weight unknown.
export function classifyNewborn({ weightGrams, gaDays, sex }) {
  const grams = Number(weightGrams);
  const alerts = [];
  if (!Number.isFinite(grams) || grams <= 0) return { sizeClass: null, alerts };
  if (grams < VLBW_G) alerts.push('Very low birth weight (<1.5 kg)');
  else if (grams < LBW_G) alerts.push('Low birth weight (<2.5 kg)');
  if (grams >= MACROSOMIA_G) alerts.push('Macrosomia (≥4.0 kg)');

  let sizeClass = null;
  if (gaDays != null && Number.isFinite(Number(gaDays))) {
    const { p10, p90 } = weightBand(gaDays, sex);
    sizeClass = grams < p10 ? 'SGA' : grams > p90 ? 'LGA' : 'AGA';
  }
  return { sizeClass, alerts, p10: gaDays != null ? weightBand(gaDays, sex).p10 : null, p90: gaDays != null ? weightBand(gaDays, sex).p90 : null };
}
