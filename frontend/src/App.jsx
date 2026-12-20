import { Routes, Route, Navigate } from 'react-router-dom';
import { ProtectedRoute, PublicOnly } from './components/ProtectedRoute';
import { Layout } from './components/Layout';
import { CLINIC_APP_ROLES, STAFF_ROLES, CLINICAL_ROLES, IT_STAFF_ROLE } from './lib/roles';
import { Login } from './pages/Login';
import { ForgotPassword } from './pages/ForgotPassword';
import { VerifyEmail } from './pages/VerifyEmail';
import { Dashboard } from './pages/Dashboard';
import { Patients } from './pages/Patients';
import { PatientDetail } from './pages/PatientDetail';
import { ConsultationTransactions } from './pages/ConsultationTransactions';
import { DoctorConsultations } from './pages/DoctorConsultations';
import { Reports } from './pages/Reports';
import { PregnancyTrackingForm } from './pages/PregnancyTrackingForm';
import { ManageUsers } from './pages/ManageUsers';
import { Admissions } from './pages/Admissions';
import { AdmissionDetail } from './pages/AdmissionDetail';
import { ClinicSettings } from './pages/ClinicSettings';
import { Monitoring } from './pages/Monitoring';
import { PhilHealthClaims } from './pages/PhilHealthClaims';
import { PartographPrint } from './pages/PartographPrint';
import { QueueDisplay } from './pages/QueueDisplay';
import { NotFound } from './pages/NotFound';

export default function App() {
  return (
    <Routes>
      {/* ── Auth ── */}
      <Route
        path="/login"
        element={
          <PublicOnly>
            <Login />
          </PublicOnly>
        }
      />
      <Route path="/register" element={<Navigate to="/login" replace />} />
      <Route
        path="/forgot-password"
        element={
          <PublicOnly>
            <ForgotPassword />
          </PublicOnly>
        }
      />
      <Route
        path="/verify-email"
        element={
          <PublicOnly>
            <VerifyEmail />
          </PublicOnly>
        }
      />

      {/* ── Clinic staff area (admin/doctor/nurse/staff) ── */}
      <Route
        path="/"
        element={
          <ProtectedRoute roles={CLINIC_APP_ROLES}>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<ProtectedRoute roles={STAFF_ROLES}><Dashboard /></ProtectedRoute>} />
        <Route path="dashboard" element={<Navigate to="/" replace />} />
        <Route path="patients" element={<ProtectedRoute roles={STAFF_ROLES}><Patients /></ProtectedRoute>} />
        <Route path="patients/:id" element={<ProtectedRoute roles={STAFF_ROLES}><PatientDetail /></ProtectedRoute>} />
        <Route path="consultations" element={<ProtectedRoute roles={['clinical_staff', 'clinical_consultant', 'midwife_staff']}><DoctorConsultations /></ProtectedRoute>} />
        <Route path="doctor/consultations" element={<Navigate to="/consultations" replace />} />
        <Route path="transactions" element={<ProtectedRoute roles={[...CLINICAL_ROLES, 'clinical_staff', 'admission_staff']}><ConsultationTransactions /></ProtectedRoute>} />
        <Route path="philhealth-claims" element={<ProtectedRoute roles={[...STAFF_ROLES, 'philhealth_it']}><PhilHealthClaims /></ProtectedRoute>} />
        <Route path="consultation-transactions" element={<Navigate to="/transactions" replace />} />
        <Route
          path="reports"
          element={
            <ProtectedRoute roles={CLINICAL_ROLES}>
              <Reports />
            </ProtectedRoute>
          }
        />
        <Route path="pregnancy-tracking" element={<ProtectedRoute roles={CLINICAL_ROLES}><PregnancyTrackingForm /></ProtectedRoute>} />
        <Route path="monitoring" element={<ProtectedRoute roles={['midwife_staff']}><Monitoring /></ProtectedRoute>} />
        <Route path="admissions" element={<ProtectedRoute roles={STAFF_ROLES}><Admissions /></ProtectedRoute>} />
        <Route path="admissions/:id" element={<ProtectedRoute roles={STAFF_ROLES}><AdmissionDetail /></ProtectedRoute>} />
        <Route path="admissions/:id/partograph" element={<ProtectedRoute roles={STAFF_ROLES}><PartographPrint /></ProtectedRoute>} />
        <Route
          path="admin/settings"
          element={
            <ProtectedRoute roles={[IT_STAFF_ROLE]}>
              <ClinicSettings />
            </ProtectedRoute>
          }
        />
        <Route
          path="admin/users"
          element={
            <ProtectedRoute roles={[IT_STAFF_ROLE]}>
              <ManageUsers />
            </ProtectedRoute>
          }
        />
      </Route>

      {/* ── Public waiting-area TV queue display (no login) ── */}
      <Route path="/display" element={<QueueDisplay />} />

      <Route path="/404" element={<NotFound />} />
      <Route path="*" element={<Navigate to="/404" replace />} />
    </Routes>
  );
}
