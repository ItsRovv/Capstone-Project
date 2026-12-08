// Allergy / medication safety matching.
// Compares picked item/medication labels against the allergies recorded on the
// patient's profile (medical_info.drug_food_allergies). Deliberately keyword-
// based and non-blocking: it warns, staff decide. A full drug-interaction
// database is out of scope for now.

const norm = (s) => String(s || '').toLowerCase();

// Common allergen groups → keywords that appear in item labels.
const ALLERGEN_KEYWORDS = {
  penicillin: ['penicillin', 'ampicillin', 'amoxicillin', 'ampiclox', 'cloxacillin', 'peniclav', 'augmentin', 'amoxil'],
  sulfa: ['sulfa', 'sulfamethoxazole', 'bactrim', 'cotrimoxazole', 'sulfadiazine'],
  aspirin: ['aspirin', 'acetylsalicylic', 'asa '],
  ibuprofen: ['ibuprofen', 'brufen', 'advil', 'motrin', 'mefenamic', 'ponstan', 'mefenamate'],
  paracetamol: ['paracetamol', 'acetaminophen', 'biogesic', 'calpol', 'tempra', 'panadol'],
  latex: ['latex', 'rubber gloves'],
  iodine: ['iodine', 'betadine', 'povidone'],
  seafood: ['shrimp', 'prawn', 'crab', 'shellfish', 'fish'],
  nuts: ['peanut', 'nut', 'almond', 'cashew'],
  egg: ['egg'],
  milk: ['milk', 'lactose', 'dairy'],
  dust: ['dust'],
  pollen: ['pollen', 'flowers'],
  bee: ['bee', 'wasp', 'insect sting', 'honeybee']
};

// Expand each recorded allergy string into the set of item keywords it covers.
function allergyKeywords(allergies) {
  const out = new Set();
  for (const allergy of allergies || []) {
    const text = norm(allergy);
    if (!text.trim()) continue;
    // The allergy text itself may name the drug (e.g. "Penicillin - rash").
    for (const word of text.split(/[^a-z]+/).filter((w) => w.length >= 4)) out.add(word);
    for (const [group, keywords] of Object.entries(ALLERGEN_KEYWORDS)) {
      if (text.includes(group) || keywords.some((k) => text.includes(k))) {
        keywords.forEach((k) => out.add(k));
      }
    }
  }
  return [...out].filter((k) => k.length >= 3);
}

// Returns array of human-readable warnings for one item label.
export function allergyWarningsForItem(itemLabel, patient) {
  const allergies = patient?.medical_info?.drug_food_allergies || [];
  if (!allergies.length || !itemLabel) return [];
  const haystack = norm(itemLabel);
  const matched = allergyKeywords(allergies).filter((k) => haystack.includes(k));
  if (!matched.length) return [];
  // Show the original allergy entries that plausibly relate.
  const related = allergies.filter((a) => {
    const t = norm(a);
    return matched.some((k) => t.includes(k));
  });
  const shown = related.length ? related : allergies;
  return shown.map((a) => `Possible allergy on file: ${a}`);
}

// Returns warnings for a list of picked items [{label}] or strings.
export function allergyWarningsForItems(items, patient) {
  const warnings = new Map(); // allergy text -> Set of item labels
  for (const item of items || []) {
    const label = typeof item === 'string' ? item : item?.label || item?.name || '';
    for (const w of allergyWarningsForItem(label, patient)) {
      const key = w.replace('Possible allergy on file: ', '');
      if (!warnings.has(key)) warnings.set(key, new Set());
      warnings.get(key).add(label);
    }
  }
  return [...warnings.entries()].map(([allergy, labels]) => ({
    allergy,
    items: [...labels],
    message: `⚠ Allergy on file: ${allergy} — picked: ${[...labels].join(', ')}`
  }));
}
