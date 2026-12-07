// Suggested prescription/item sets per consultation type, based on standard
// clinic practice (WHO ANC iron+folate, postpartum iron+folate 6-12 weeks,
// common primary-care meds). `vitaminId` links to the clinic's priced vitamin
// list; items without one are billed as custom lines at ₱0 until priced.
// The prescriber can untick anything — these are one-tap starting points.

export const RX_PRESETS = {
  prenatal: {
    label: 'Standard prenatal set',
    items: [
      { vitaminId: 'ferrous_sulfate', label: 'Ferrous Sulfate 325mg', hint: '1 tab daily with meals' },
      { vitaminId: 'folic_acid', label: 'Folic Acid 400mcg', hint: '1 tab daily' },
      { vitaminId: 'calcium_carbonate', label: 'Calcium Carbonate 500mg', hint: '1 tab daily' },
      { vitaminId: 'multivitamin_prenatal', label: 'Prenatal Multivitamin', hint: '1 cap daily' },
      { label: 'Paracetamol 500mg', hint: '1 tab every 6 hrs PRN pain/fever', custom: true }
    ]
  },
  postnatal: {
    label: 'Standard postnatal set',
    items: [
      { vitaminId: 'ferrous_sulfate', label: 'Ferrous Sulfate 325mg', hint: '1 tab daily, continue 6-12 weeks' },
      { vitaminId: 'folic_acid', label: 'Folic Acid 400mcg', hint: '1 tab daily with iron' },
      { vitaminId: 'calcium_carbonate', label: 'Calcium Carbonate 500mg', hint: '1 tab daily if breastfeeding' },
      { vitaminId: 'vitamin_c', label: 'Vitamin C 500mg', hint: '1 tab daily' },
      { label: 'Mefenamic Acid 500mg', hint: '1 tab every 8 hrs PRN pain', custom: true },
      { label: 'Paracetamol 500mg', hint: '1 tab every 6 hrs PRN fever/pain', custom: true }
    ]
  },
  normal: {
    label: 'Common consultation set',
    items: [
      { label: 'Paracetamol 500mg', hint: '1 tab every 6 hrs PRN fever/pain', custom: true },
      { label: 'Ibuprofen 400mg', hint: '1 tab every 8 hrs PRN pain/inflammation', custom: true },
      { label: 'Amoxicillin 500mg', hint: '1 cap every 8 hrs × 7 days', custom: true },
      { label: 'Oral Rehydration Salts', hint: '1 sachet per liter of water PRN', custom: true },
      { label: 'Cetirizine 10mg', hint: '1 tab at bedtime PRN allergy', custom: true }
    ]
  }
};
