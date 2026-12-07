// PhilHealth maternity packages (Expanded Maternity Care Benefits,
// PhilHealth Circular 2026-0006). Rates are bundled per trimester / series,
// not per visit — ANV03's ₱3,750 covers all five 3rd-trimester visits.
// `items` are the covered services/supplements auto-added to the consult at
// ₱0 for the patient; anything else picked stays OOP.
// Matching is by label keyword so catalog items (e.g. Ferrous Sulfate) and
// custom entries (e.g. "Ultrasound") are both recognized.

const SUPPLEMENTS = [
  { label: 'Ferrous Sulfate 325mg', hint: '1 tab daily with meals', match: /ferrous|iron supplement/i },
  { label: 'Folic Acid 400mcg', hint: '1 tab daily', match: /folic/i },
  { label: 'Calcium Carbonate 500mg', hint: '1 tab daily', match: /calcium/i },
  { label: 'Prenatal Multivitamin (IFA/MMS)', hint: '1 cap daily', match: /multivitamin|prenatal vitamin|ifa|mms|multimicronutrient/i },
  { label: 'Deworming (Mebendazole 500mg)', hint: 'Single dose', match: /deworm|mebendazole/i }
];

const ANC_LABS = [
  { label: 'Pregnancy test', match: /pregnancy test|upt|hcg/i },
  { label: 'Blood typing & Rh', match: /blood typ|rh factor|rhesus/i },
  { label: 'CBC / Hemoglobin', match: /cbc|complete blood count|hemoglobin|hgb/i },
  { label: 'Urinalysis', match: /urinalysis|urine test/i },
  { label: 'Hepatitis B screening', match: /hepatitis/i },
  { label: 'HIV screening', match: /\bhiv\b/i },
  { label: 'Syphilis screening', match: /syphilis|sti/i },
  { label: 'OGTT (75g glucose tolerance)', match: /ogtt|glucose tolerance|sugar test/i },
  { label: 'Ultrasound (obstetric)', match: /ultrasound|obscan|sono|anatomi/i }
];

const TDAP_VACCINE = { label: 'TDAP Vaccine (Tetanus-Diphtheria-Pertussis)', hint: 'IM injection', match: /tdap|tetanus|td vaccine|boostrix|adacel/i };

const POSTNATAL_CARE = [
  { label: 'Postpartum consultation', match: /postpartum|post-natal|postnatal consult/i },
  { label: 'Lactation & nutrition counseling', match: /lactation|breastfeeding|nutrition coun/i },
  { label: 'Family planning counseling', match: /family planning/i },
  { label: 'Mental health screening', match: /mental health|postpartum depression|epds/i }
];

function itemsFor(supplementList, extra = []) {
  return [...supplementList, ...ANC_LABS, ...extra];
}

export const PHILHEALTH_PACKAGES = {
  ANV01: {
    code: 'ANV01',
    label: 'Antenatal Care — 1st Trimester',
    short: 'ANV01',
    rate: 1100,
    visits: '1+ visits',
    types: ['prenatal'],
    trimester: '1',
    items: itemsFor(SUPPLEMENTS, [TDAP_VACCINE])
  },
  ANV02: {
    code: 'ANV02',
    label: 'Antenatal Care — 2nd Trimester',
    short: 'ANV02',
    rate: 1500,
    visits: '2 visits',
    types: ['prenatal'],
    trimester: '2',
    items: itemsFor(SUPPLEMENTS, [TDAP_VACCINE])
  },
  ANV03: {
    code: 'ANV03',
    label: 'Antenatal Care — 3rd Trimester',
    short: 'ANV03',
    rate: 3750,
    visits: '5 visits',
    types: ['prenatal'],
    trimester: '3',
    items: itemsFor(SUPPLEMENTS, [TDAP_VACCINE])
  },
  PPC01: {
    code: 'PPC01',
    label: 'Postpartum Care (3 visits)',
    short: 'PPC01',
    rate: 1350,
    visits: '3 visits',
    types: ['postnatal'],
    items: [...SUPPLEMENTS.slice(0, 4), ...POSTNATAL_CARE]
  },
  TDAP1: {
    code: 'TDAP1',
    label: 'TDAP Vaccine — 1st Dose',
    short: 'TDAP1',
    rate: 150,
    visits: '1 dose',
    types: ['prenatal', 'postnatal'],
    items: [TDAP_VACCINE]
  },
  TDAP2: {
    code: 'TDAP2',
    label: 'TDAP Vaccine — 2nd Dose',
    short: 'TDAP2',
    rate: 150,
    visits: '1 dose',
    types: ['prenatal', 'postnatal'],
    items: [TDAP_VACCINE]
  }
};

export function packagesForConsultation(consultationType, trimester) {
  return Object.values(PHILHEALTH_PACKAGES).filter((p) => {
    if (!p.types.includes(consultationType)) return false;
    // ANV packages belong to their trimester; suggest the matching one first.
    if (p.trimester && trimester && String(trimester) !== p.trimester) return false;
    return true;
  });
}

// All ANC packages regardless of trimester — used when the visit's trimester
// isn't known yet so staff can still pick the right package.
export function ancPackagesForConsultation(consultationType) {
  return Object.values(PHILHEALTH_PACKAGES).filter((p) => p.types.includes(consultationType));
}

// Does this picked item label match something the package covers?
export function isCoveredByPackage(label, pkg) {
  if (!pkg) return false;
  const text = String(label || '');
  return pkg.items.some((i) => i.match.test(text));
}

export function packageByCode(code) {
  return PHILHEALTH_PACKAGES[code] || null;
}
