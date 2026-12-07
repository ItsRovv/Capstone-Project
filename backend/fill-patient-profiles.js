// One-off backfill: complete patient profiles for mock patients 68-73 —
// demographics, personal_info (mother/father/emergency contact incl. test
// PhilHealth PINs), medical_info (allergies, meds, illness history), and
// obstetric history rows for multiparous patients.
// Run: node fill-patient-profiles.js
const db = require('./config/db');

const CONDITIONS = [
  'Hypertension (High Blood)', 'Diabetes', 'Heart Disease', 'Asthma',
  'Thyroid Disorder', 'Seizure Disorder', 'Tuberculosis (TB)', 'Kidney Disease',
  'Blood Disorder', 'Hepatitis B / C', 'HIV / Other STIs',
  'Other infectious diseases, specify'
];

function person(o) {
  return {
    first_name: '', last_name: '', date_of_birth: '', age: '', sex: 'Female',
    blood_type: '', civil_status: '', occupation: '', educational_attainment: '',
    birthplace: '', nationality: 'Filipino', religion: 'Catholic',
    contact_number: '', fb_messenger: '', address: '',
    employer: '', employer_address: '', employer_tel: '', philhealth_pin: '',
    ...o
  };
}

function illness(overrides = {}) {
  return CONDITIONS.map((condition) => ({
    condition,
    personal: !!overrides[condition]?.personal,
    family: !!overrides[condition]?.family,
    remarks: overrides[condition]?.remarks || ''
  }));
}

function medical({ allergies = [], meds = [], illnessOverrides = {}, smoking = null, alcohol = null, other = [] }) {
  return JSON.stringify({
    drug_food_allergies: allergies,
    medications_supplements: meds,
    illness_history: illness(illnessOverrides),
    high_risk_behavior: {
      smoking: smoking || { personal: false, family: false, remarks: '' },
      alcohol_intake: alcohol || { personal: false, family: false, remarks: '' }
    },
    other_conditions: other
  });
}

// Obstetric history rows (PatientDetail HISTORY_FIELDS keys)
function hist(delivery_date, baby_name, type = 'N', outcome = 'A', count = 'S', extras = {}) {
  return {
    delivery_date, delivery_type: type, birth_outcome: outcome, children_count: count,
    baby_name, place_of_birth: 'JLMC Lying-In Clinic',
    pregnancy_hypertension: 'N', preeclampsia: 'N', bleeding: 'N', ...extras
  };
}

const PATIENTS = {
  68: {
    first_name: 'Rose Ann', last_name: 'Bautista',
    date_of_birth: '1997-04-12', age: 29, sex: 'Female',
    address: 'Sitio Maligaya, Brgy. San Isidro, Candelaria, Quezon',
    contact_number: '09174556677', emergency_contact: 'Miguel Bautista (husband) — 09186667788',
    allergies: 'Penicillin',
    personal_info: {
      mother: person({
        first_name: 'Rose Ann', last_name: 'Bautista', date_of_birth: '1997-04-12', age: 29,
        sex: 'Female', blood_type: 'O+', civil_status: 'Married', occupation: 'Housewife',
        educational_attainment: 'College Graduate', birthplace: 'Candelaria, Quezon',
        contact_number: '09174556677', fb_messenger: 'Rose Ann Bautista',
        address: 'Sitio Maligaya, Brgy. San Isidro, Candelaria, Quezon',
        philhealth_pin: '11-234567890-1'
      }),
      father: person({
        first_name: 'Miguel', last_name: 'Bautista', date_of_birth: '1994-09-30', age: 32,
        sex: 'Male', blood_type: 'O+', civil_status: 'Married', occupation: 'Tricycle Driver',
        educational_attainment: 'High School Graduate', birthplace: 'Candelaria, Quezon',
        contact_number: '09186667788', fb_messenger: 'Miguel Bautista',
        address: 'Sitio Maligaya, Brgy. San Isidro, Candelaria, Quezon',
        philhealth_pin: '09-112233445-6'
      }),
      emergency_contact: {
        name: 'Miguel Bautista', relationship: 'Husband', birthday: '1994-09-30', age: 32,
        phone: '09186667788', fb_messenger: 'Miguel Bautista',
        address: 'Sitio Maligaya, Brgy. San Isidro, Candelaria, Quezon'
      }
    },
    medical_info: medical({
      allergies: ['Penicillin'],
      meds: ['Ferrous sulfate + Folic acid', 'Prenatal vitamins'],
      illnessOverrides: { Asthma: { family: true, remarks: 'Mother has asthma' } }
    }),
    pregnancy_history: [hist('2023-06-14', 'Andrea Bautista', 'N', 'A', 'S', { pregnancy_hypertension: 'Y', remarks: 'G2P1 → now G3P1' })]
  },
  69: {
    first_name: 'Anna Marie', last_name: 'Santos',
    date_of_birth: '1996-08-03', age: 30, sex: 'Female',
    address: 'Purok 5, Brgy. Bagong Silang, Lucena City',
    contact_number: '09285556677', emergency_contact: 'Corazon Santos (mother) — 09397778899',
    allergies: 'NKA',
    personal_info: {
      mother: person({
        first_name: 'Anna Marie', last_name: 'Santos', date_of_birth: '1996-08-03', age: 30,
        sex: 'Female', blood_type: 'A+', civil_status: 'Married', occupation: 'Market Vendor',
        educational_attainment: 'Senior High School', birthplace: 'Lucena City',
        contact_number: '09285556677', fb_messenger: 'Anna Marie Santos',
        address: 'Purok 5, Brgy. Bagong Silang, Lucena City',
        philhealth_pin: '10-987654321-3'
      }),
      father: person({
        first_name: 'Ramon', last_name: 'Santos', date_of_birth: '1993-01-15', age: 33,
        sex: 'Male', blood_type: 'A+', civil_status: 'Married', occupation: 'Construction Worker',
        educational_attainment: 'High School Graduate', birthplace: 'Lucena City',
        contact_number: '09396665544', fb_messenger: '',
        address: 'Purok 5, Brgy. Bagong Silang, Lucena City',
        philhealth_pin: '08-556677889-0'
      }),
      emergency_contact: {
        name: 'Corazon Santos', relationship: 'Mother', birthday: '1968-03-22', age: 58,
        phone: '09397778899', fb_messenger: '',
        address: 'Purok 5, Brgy. Bagong Silang, Lucena City'
      }
    },
    medical_info: medical({
      allergies: [],
      meds: ['Prenatal vitamins', 'Calcium + Vitamin D'],
      illnessOverrides: { 'Hypertension (High Blood)': { family: true, remarks: 'Father hypertensive' } }
    }),
    pregnancy_history: [hist('2021-11-02', 'Jose Santos Jr.', 'N', 'A', 'S', { remarks: 'G2P1' })]
  },
  70: {
    allergies: 'Sulfa drugs',
    personal_info: {
      mother: person({
        first_name: 'Carla', last_name: 'Mendoza', date_of_birth: '1995-03-20', age: 31,
        sex: 'Female', blood_type: 'O+', civil_status: 'Married', occupation: 'Seamstress',
        educational_attainment: 'College Graduate', birthplace: 'Quezon City',
        contact_number: '09171234567', fb_messenger: 'Carla Mendoza',
        address: '12 Mabini St., Brgy. San Roque, Quezon City',
        philhealth_pin: '12-111222333-4'
      }),
      father: person({
        first_name: 'Ramon', last_name: 'Mendoza', date_of_birth: '1992-12-05', age: 34,
        sex: 'Male', blood_type: 'O+', civil_status: 'Married', occupation: 'Electrician',
        educational_attainment: 'Technical Vocational', birthplace: 'Quezon City',
        contact_number: '09185556677', fb_messenger: 'Ramon Mendoza',
        address: '12 Mabini St., Brgy. San Roque, Quezon City',
        philhealth_pin: '07-445566778-8'
      }),
      emergency_contact: {
        name: 'Ramon Mendoza', relationship: 'Husband', birthday: '1992-12-05', age: 34,
        phone: '09185556677', fb_messenger: 'Ramon Mendoza',
        address: '12 Mabini St., Brgy. San Roque, Quezon City'
      }
    },
    medical_info: medical({
      allergies: ['Sulfa drugs'],
      meds: ['Prenatal vitamins', 'Ferrous sulfate'],
      illnessOverrides: {},
      other: ['History of anemia — resolved']
    }),
    pregnancy_history: [hist('2021-02-18', 'Paolo Mendoza', 'N', 'A', 'S', { remarks: 'G2P1' })]
  },
  71: {
    allergies: 'NKA',
    personal_info: {
      mother: person({
        first_name: 'Josephine', last_name: 'Ramos', date_of_birth: '1992-07-08', age: 34,
        sex: 'Female', blood_type: 'A+', civil_status: 'Married', occupation: 'Public School Teacher',
        educational_attainment: 'College Graduate', birthplace: 'Makati',
        contact_number: '09182223344', fb_messenger: 'Josephine Ramos',
        address: '45 Retiro St., Brgy. Progreso, Makati',
        philhealth_pin: '13-998877665-5'
      }),
      father: person({
        first_name: 'Daniel', last_name: 'Ramos', date_of_birth: '1990-04-20', age: 36,
        sex: 'Male', blood_type: 'A+', civil_status: 'Married', occupation: 'Accountant',
        educational_attainment: 'College Graduate', birthplace: 'Makati',
        contact_number: '09223334455', fb_messenger: 'Daniel Ramos',
        address: '45 Retiro St., Brgy. Progreso, Makati',
        philhealth_pin: '06-334455667-7'
      }),
      emergency_contact: {
        name: 'Pedro Ramos', relationship: 'Brother', birthday: '1995-11-30', age: 31,
        phone: '09215550287', fb_messenger: '',
        address: '7 Mabini St., Brgy. San Roque, Quezon City'
      }
    },
    medical_info: medical({
      allergies: [],
      meds: ['Prenatal vitamins'],
      illnessOverrides: { Asthma: { personal: true, remarks: 'Well-controlled with inhaler' } },
      other: ['Gestational diabetes screening — pending OGTT at 24-28 weeks']
    })
    // G1P0 — no pregnancy history
  },
  72: {
    allergies: 'Aspirin',
    personal_info: {
      mother: person({
        first_name: 'Marites', last_name: 'Cruz', date_of_birth: '1990-01-30', age: 36,
        sex: 'Female', blood_type: 'B+', civil_status: 'Married', occupation: 'Tricycle Driver',
        educational_attainment: 'High School Graduate', birthplace: 'Tayabas, Quezon',
        contact_number: '09193334455', fb_messenger: 'Marites Cruz',
        address: '8 Molave Ave., Brgy. Kamuning, Quezon City',
        philhealth_pin: '14-776655443-2'
      }),
      father: person({
        first_name: 'Eduardo', last_name: 'Cruz', date_of_birth: '1988-06-11', age: 38,
        sex: 'Male', blood_type: 'B+', civil_status: 'Married', occupation: 'Vendor',
        educational_attainment: 'High School Graduate', birthplace: 'Tayabas, Quezon',
        contact_number: '09394445566', fb_messenger: '',
        address: '8 Molave Ave., Brgy. Kamuning, Quezon City',
        philhealth_pin: '05-667788990-1'
      }),
      emergency_contact: {
        name: 'Lorna Reyes', relationship: 'Sister', birthday: '1993-05-17', age: 33,
        phone: '09375550398', fb_messenger: '',
        address: '22 Kamagong St., Brgy. Kamuning, Quezon City'
      }
    },
    medical_info: medical({
      allergies: ['Aspirin'],
      meds: ['Prenatal vitamins', 'Ferrous sulfate'],
      illnessOverrides: { Diabetes: { family: true, remarks: 'Mother diabetic' } },
      smoking: { personal: false, family: false, remarks: '' },
      alcohol: { personal: false, family: false, remarks: 'Stopped drinking on advice of previous OB' },
      other: ['G3P2 — two prior NSD, no complications']
    }),
    pregnancy_history: [
      hist('2018-09-21', 'Kurt Cruz', 'N', 'A', 'S', { remarks: 'First pregnancy, uncomplicated' }),
      hist('2021-04-08', 'Bea Cruz', 'N', 'A', 'T', { remarks: 'Second pregnancy, uncomplicated' })
    ]
  },
  73: {
    allergies: 'NKA',
    personal_info: {
      mother: person({
        first_name: 'Liza', last_name: 'Fernandez', date_of_birth: '1997-11-05', age: 29,
        sex: 'Female', blood_type: 'O-', civil_status: 'Single', occupation: 'Freelance Graphic Designer',
        educational_attainment: 'College Graduate', birthplace: 'Candelaria, Quezon',
        contact_number: '09184445566', fb_messenger: 'Liza Fernandez',
        address: '23 Acacia Rd., Brgy. Bagumbayan, Quezon City',
        philhealth_pin: '15-123456789-8'
      }),
      father: person({
        first_name: 'Paolo', last_name: 'Fernandez', date_of_birth: '1997-02-14', age: 29,
        sex: 'Male', blood_type: 'O+', civil_status: 'Single', occupation: 'Software Developer',
        educational_attainment: 'College Graduate', birthplace: 'Lucena City',
        contact_number: '09097776655', fb_messenger: 'Paolo Fernandez',
        address: '23 Acacia Rd., Brgy. Bagumbayan, Quezon City',
        philhealth_pin: '04-990011223-4'
      }),
      emergency_contact: {
        name: 'Maria Liza Fernandez-Cruz', relationship: 'Mother', birthday: '1969-07-30', age: 57,
        phone: '09135550466', fb_messenger: '',
        address: '23 Acacia Rd., Brgy. Bagumbayan, Quezon City'
      }
    },
    medical_info: medical({
      allergies: [],
      meds: ['Folic acid 5mg', 'Prenatal vitamins'],
      illnessOverrides: {},
      other: ['Rh-negative — anti-D prophylaxis to be considered at 28 weeks']
    })
    // G1P0 — first pregnancy
  }
};

async function main() {
  for (const [id, data] of Object.entries(PATIENTS)) {
    const pid = Number(id);
    const sets = [];
    const vals = [];
    const cols = ['first_name', 'last_name', 'date_of_birth', 'age', 'sex', 'address',
      'contact_number', 'emergency_contact', 'allergies'];
    for (const c of cols) {
      if (data[c] !== undefined) { sets.push(`${c} = ?`); vals.push(data[c]); }
    }
    if (data.personal_info) { sets.push('personal_info = ?'); vals.push(JSON.stringify(data.personal_info)); }
    if (data.medical_info) { sets.push('medical_info = ?'); vals.push(data.medical_info); }
    vals.push(pid);
    await db.execute(`UPDATE patients SET ${sets.join(', ')} WHERE id = ?`, vals);

    if (data.pregnancy_history) {
      await db.execute('UPDATE pregnancies SET pregnancy_history = ? WHERE patient_id = ? AND status = \'Ongoing\'',
        [JSON.stringify(data.pregnancy_history), pid]);
      // also fill on completed pregnancies so history shows everywhere
      await db.execute('UPDATE pregnancies SET pregnancy_history = ? WHERE patient_id = ? AND (pregnancy_history IS NULL OR pregnancy_history = \'[]\')',
        [JSON.stringify(data.pregnancy_history), pid]);
    }
    console.log(`patient ${pid} profile filled`);
  }
  console.log('done');
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
