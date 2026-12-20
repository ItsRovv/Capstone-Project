import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { canViewModule, moduleForPath } from '../lib/modules';
import { queueService } from '../services/queueService';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { Icon } from './Icon';

// Clinical consultant and owner midwife share the full clinical nav;
// the owner additionally gets Monitoring and Reports oversight.
const CLINICAL_NAV = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/patients', label: 'Patients' },
  { to: '/consultations', label: 'Consultation' },
  { to: '/transactions', label: 'Transactions' },
  { to: '/philhealth-claims', label: 'PhilHealth Claims' },
  { to: '/admissions', label: 'Admission and Discharge' },
  { to: '/reports', label: 'Reports' },
  { to: '/pregnancy-tracking', label: 'Pregnancy Tracking' }
];

const OWNER_NAV = [...CLINICAL_NAV, { to: '/monitoring', label: 'Monitoring' }];

const CLINICAL_STAFF_NAV = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/patients', label: 'Patients' },
  { to: '/consultations', label: 'Consultation' },
  { to: '/transactions', label: 'Transactions' },
  { to: '/admissions', label: 'Admission and Discharge' },
  { to: '/philhealth-claims', label: 'PhilHealth Claims' }
];

const ADMISSION_STAFF_NAV = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/patients', label: 'Patients' },
  { to: '/admissions', label: 'Admission and Discharge' },
  { to: '/transactions', label: 'Transactions' },
  { to: '/philhealth-claims', label: 'PhilHealth Claims' }
];

const IT_STAFF_NAV = [
  { to: '/admin/users', label: 'Manage Users' },
  { to: '/admin/settings', label: 'Clinic Settings' }
];

const PHILHEALTH_IT_NAV = [
  { to: '/philhealth-claims', label: 'PhilHealth Claims' }
];

function getNavItems(role) {
  if (role === 'midwife_staff') return OWNER_NAV;
  if (role === 'clinical_consultant') return CLINICAL_NAV;
  if (role === 'admission_staff') return ADMISSION_STAFF_NAV;
  if (role === 'it_staff') return IT_STAFF_NAV;
  if (role === 'philhealth_it') return PHILHEALTH_IT_NAV;
  return CLINICAL_STAFF_NAV;
}

export function Sidebar({ onClose }) {
  const { user, logout } = useAuth();
  const [queueCount, setQueueCount] = useState(0);
  const navItems = getNavItems(user?.role).filter(
    (item) => canViewModule(user, moduleForPath(item.to))
  );

  const refreshQueueCount = () => {
    if (user?.role === 'it_staff' || user?.role === 'philhealth_it') return;
    queueService.countWaiting().then((res) => {
      setQueueCount(res?.count || 0);
    }).catch(() => {});
  };
  useEffect(refreshQueueCount, [user?.role]);
  // Keep the badge live — patients served or queued on another screen update
  // it without a page refresh.
  useAutoRefresh(refreshQueueCount, 5000);

  return (
    <aside className="h-full w-60 bg-primary-900 flex flex-col">
      {onClose && (
        <div className="flex justify-end px-3 pt-3 md:hidden">
          <button
            onClick={onClose}
            className="text-primary-200 hover:text-white p-1"
            aria-label="Close menu"
          >
            <Icon.Close />
          </button>
        </div>
      )}

      <nav className="flex-1 px-2.5 py-3">
        {navItems.map((item) => {
          return (
            <div key={item.to} className="py-1 border-b border-primary-800 last:border-b-0">
            <NavLink
              to={item.to}
              end={item.end}
              onClick={onClose}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium
                 transition-colors duration-150
                 ${isActive
                    ? 'bg-primary-700 text-white'
                    : 'text-primary-100/80 hover:bg-primary-800 hover:text-white'
                 }`
              }
            >
              <span className="flex-1">{item.label}</span>
              {item.to === '/consultations' && queueCount > 0 && (
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-500 text-white text-[11px] font-bold">
                  {queueCount > 9 ? '9+' : queueCount}
                </span>
              )}
            </NavLink>
            </div>
          );
        })}
      </nav>

      <div className="px-2.5 py-3 border-t border-primary-800">
        <button
          onClick={logout}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium text-primary-100/80 hover:bg-primary-800 hover:text-white transition-colors"
        >
          <span>Sign out</span>
        </button>
      </div>
    </aside>
  );
}
