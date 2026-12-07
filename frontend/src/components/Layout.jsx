import { useState } from 'react';
import { Outlet, useLocation, Navigate } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { DbStatusBanner } from './DbStatusBanner';
import { ApiStatusBanner } from './ApiStatusBanner';
import { useAuth } from '../contexts/AuthContext';
import { MODULES, canViewModule, canEditModule, moduleForPath, firstAvailableModule } from '../lib/modules';

// Read-only modules: swallow clicks (mouse and keyboard) on any button unless it
// sits inside an element marked data-readonly-ok (e.g. "show more" toggles).
function blockReadOnlyClick(e) {
  const btn = e.target.closest?.('button, [role="button"]');
  if (btn && !btn.closest('[data-readonly-ok]')) {
    e.preventDefault();
    e.stopPropagation();
  }
}

export function Layout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user } = useAuth();
  const location = useLocation();
  const modKey = moduleForPath(location.pathname);
  const blocked = modKey ? !canViewModule(user, modKey) : false;
  const readOnly = modKey ? canViewModule(user, modKey) && !canEditModule(user, modKey) : false;
  const modLabel = MODULES.find((m) => m.key === modKey)?.label || 'this module';

  return (
    <div className="h-screen supports-[height:100dvh]:h-dvh flex flex-col overflow-hidden bg-cream print:h-auto print:overflow-visible">
      <div className="print:hidden">
        <Header onOpenMenu={() => setMobileOpen(true)} />
      </div>

      <div className="flex-1 min-h-0 flex overflow-hidden print:block print:overflow-visible">
        {/* Desktop sidebar */}
        <div className="hidden md:block flex-shrink-0 h-full overflow-hidden print:hidden">
          <Sidebar />
        </div>

        {/* Mobile drawer */}
        {mobileOpen && (
          <div className="md:hidden fixed inset-0 z-40 flex">
            <div
              className="absolute inset-0 bg-ink-900/40"
              onClick={() => setMobileOpen(false)}
              aria-hidden="true"
            />
            <div className="relative animate-slide-up">
              <Sidebar onClose={() => setMobileOpen(false)} />
            </div>
          </div>
        )}

        <div
          className={`flex-1 min-w-0 h-full min-h-0 flex flex-col overflow-hidden print:block print:overflow-visible ${readOnly ? 'module-readonly' : ''}`}
          onClickCapture={readOnly ? blockReadOnlyClick : undefined}
          onSubmitCapture={readOnly ? (e) => e.preventDefault() : undefined}
        >
          <DbStatusBanner />
          <ApiStatusBanner />
          {readOnly && !blocked && (
            <div className="print:hidden flex-shrink-0 bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-xs text-amber-800 text-center">
              Read-only access — you can view {modLabel} but not make changes.
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-y-auto print:h-auto print:overflow-visible">
            {blocked ? (
              firstAvailableModule(user) ? (
                <Navigate to={firstAvailableModule(user)} replace />
              ) : (
                <div className="flex items-center justify-center h-full p-8">
                  <div className="max-w-sm text-center">
                    <p className="text-lg font-bold text-ink-800">No access</p>
                    <p className="text-sm text-ink-500 mt-2">
                      Your account doesn't have access to any module. Ask an administrator to enable one in Manage Users.
                    </p>
                  </div>
                </div>
              )
            ) : (
              <Outlet context={{ onOpenMenu: () => setMobileOpen(true) }} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
