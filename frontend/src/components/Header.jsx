import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { JLMCLogo } from './JLMCLogo';
import { NotificationBell } from './NotificationBell';
import { useAuth } from '../contexts/AuthContext';

export function Header({ onOpenMenu }) {
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const signOut = async () => {
    setMenuOpen(false);
    await logout();
  };

  return (
    <header className="h-14 flex-shrink-0 bg-primary-700 border-b border-primary-800 flex items-center justify-between px-3 md:px-4 z-30">
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          onClick={onOpenMenu}
          className="md:hidden text-white/90 hover:bg-white/10 p-1.5 rounded-md flex-shrink-0"
          aria-label="Open menu"
        >
          <Icon.Menu width={20} height={20} />
        </button>
        <JLMCLogo size={30} className="flex-shrink-0 border border-white/20" />
        <div className="min-w-0 leading-tight hidden sm:block">
          <p className="text-white font-semibold text-sm truncate">
            Jean Lying-in Maternity Clinic
          </p>
          <p className="text-primary-100 text-[11px] truncate">
            Clinic Management Portal
          </p>
        </div>
      </div>

      <div className="flex items-center flex-shrink-0 gap-3">
        <div className="relative">
          <NotificationBell />
          {/* Toasts portal in here so notifications drop down beside the bell. */}
          <div
            id="app-toast-viewport"
            className="pointer-events-none absolute right-full top-1/2 -translate-y-1/2 mr-2 z-[100] flex w-max max-w-[calc(100vw-6rem)] flex-col items-end gap-2 print:hidden"
          />
        </div>
        {user?.name && (
          <div className="relative hidden md:block" ref={menuRef}>
            <button
              onClick={() => setMenuOpen((o) => !o)}
              className="text-white/90 hover:text-white text-sm font-medium whitespace-nowrap max-w-[10rem] truncate px-3 py-2 min-h-[44px] inline-flex items-center rounded-md hover:bg-white/10 transition-colors"
            >
              {user.name}
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-full mt-1 w-44 bg-white rounded-lg shadow-lg border border-slate-200 py-1 z-50">
                <div className="px-3 py-2 border-b border-slate-100">
                  <p className="text-sm font-semibold text-slate-800 truncate">{user.name}</p>
                  {user.role && (
                    <p className="text-xs text-slate-500 capitalize">{String(user.role).replace(/_/g, ' ')}</p>
                  )}
                </div>
                <button
                  onClick={signOut}
                  className="w-full text-left px-3 py-2 text-sm text-red-600 hover:bg-red-50 flex items-center gap-2"
                >
                  <Icon.Logout width={14} height={14} />
                  Sign out
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
