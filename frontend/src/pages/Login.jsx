import { useState, useEffect } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/UI/Toast';
import { Button } from '../components/UI/Button';
import { Magnetic } from '../components/UI/Magnetic';
import { Input } from '../components/UI/Input';
import { JLMCLogo } from '../components/JLMCLogo';
import api, { apiError } from '../services/api';

const API_BASE = api.defaults.baseURL;

function GoogleIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.56c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4" />
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.77c-.98.66-2.23 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
    </svg>
  );
}

export function Login() {
  const { login, loading } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from?.pathname || '/';

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // Handle OAuth redirect errors (e.g. user denied permission)
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const error = params.get('error');
    if (error === 'oauth_denied') {
      toast.error('Sign in was cancelled. Please try again.');
      // Clean the URL
      navigate('/login', { replace: true });
    }
  }, [location.search, toast, navigate]);

  async function onSubmit(e) {
    e.preventDefault();
    try {
      await login(identifier, password);
      navigate(from || '/', { replace: true });
    } catch (err) {
      if (err?.response?.data?.code === 'EMAIL_NOT_VERIFIED') {
        const otpSent = err?.response?.data?.otpSent;
        toast.info(
          otpSent
            ? 'A verification code was sent to your Gmail. Please enter it to sign in.'
            : 'Please verify your Gmail account to continue.'
        );
        navigate('/verify-email', { state: { email: err?.response?.data?.email || identifier } });
        return;
      }
      toast.error(apiError(err, 'Login failed'));
    }
  }

  function loginWithGoogle() {
    window.location.href = `${API_BASE}/auth/google`;
  }

  return (
    <div className="min-h-[100dvh] flex flex-col lg:grid lg:grid-cols-2 bg-cream">
      {/* Clinic side */}
      <div className="hidden lg:flex flex-col justify-between p-12 bg-gradient-to-br from-primary-500 via-primary-600 to-primary-700 text-white relative overflow-hidden">
        <div className="absolute inset-0 opacity-20" aria-hidden="true">
          <svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <pattern id="dots" x="0" y="0" width="32" height="32" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="1.2" fill="white" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#dots)" />
          </svg>
        </div>
        <div className="relative z-10 flex items-center gap-3">
          <JLMCLogo size={40} className="rounded-xl flex-shrink-0" />
          <div>
            <p className="font-display font-bold text-lg">Jean Lying-in Maternity Clinic</p>
            <p className="text-primary-100 text-sm">Tughan, Juban, Sorsogon</p>
          </div>
        </div>

        <div aria-hidden="true" />

        <p className="relative z-10 text-primary-100 text-xs">
          &copy; {new Date().getFullYear()} Jean Lying-in Maternity Clinic &middot; JLMC
        </p>
      </div>

      {/* Form side — full teal-to-cream gradient on mobile, plain on desktop */}
      <div className="relative flex flex-1 flex-col items-center justify-center px-6 sm:px-10 py-8 overflow-hidden bg-gradient-to-b from-primary-600 via-primary-500/80 to-cream lg:bg-none">
        {/* Polka dots + decor, mobile only */}
        <div className="absolute inset-0 opacity-20 lg:hidden" aria-hidden="true">
          <svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <pattern id="dots-mobile" x="0" y="0" width="32" height="32" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="1.2" fill="white" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#dots-mobile)" />
          </svg>
        </div>
        <div className="absolute -right-16 -top-10 w-52 h-52 rounded-full bg-white/10 lg:hidden" aria-hidden="true" />
        <div className="absolute -left-12 bottom-10 w-36 h-36 rounded-full bg-white/10 lg:hidden" aria-hidden="true" />

        {/* Mobile brand header — same width as the card */}
        <div className="lg:hidden w-full max-w-md flex items-center gap-4 mb-7 relative z-10">
          <div className="bg-white/15 backdrop-blur-sm rounded-2xl p-2.5 border border-white/25 flex-shrink-0">
            <JLMCLogo size={52} className="rounded-xl" />
          </div>
          <div className="min-w-0">
            <p className="font-display font-bold text-xl leading-tight text-white drop-shadow-sm">Jean Lying-in Maternity Clinic</p>
            <p className="text-primary-100 text-sm mt-1">Tughan, Juban, Sorsogon</p>
          </div>
        </div>

        <div className="relative z-10 w-full max-w-md">
          <div className="bg-white rounded-2xl border border-ink-100 shadow-lg px-6 sm:px-9 py-7 sm:py-9">
            <h1 className="text-3xl font-display font-bold text-ink-900">Welcome</h1>
            <p className="text-ink-500 mt-1.5 text-sm">Sign in to your account to continue.</p>

            <form onSubmit={onSubmit} className="mt-6 space-y-4">
              <Input
                type="text"
                label="Email or Username"
                placeholder="you@clinic.local or dr.smith"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
                autoComplete="username"
              />
              {/* Password field with "Forgot password?" on the right of the label */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="login-password" className="block text-sm font-medium text-ink-700">
                    Password
                  </label>
                  <Link
                    to="/forgot-password"
                    className="text-xs text-primary-600 hover:text-primary-700 font-medium"
                  >
                    Forgot password?
                  </Link>
                </div>
                <input
                  id="login-password"
                  type="password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  className="input-base w-full"
                />
              </div>
              <Magnetic className="w-full">
                <Button type="submit" loading={loading} className="w-full" size="lg">
                  Sign in
                </Button>
              </Magnetic>
            </form>

            <div className="flex items-center gap-3 my-5">
              <div className="flex-1 h-px bg-ink-200" />
              <span className="text-xs text-ink-500 font-medium">or</span>
              <div className="flex-1 h-px bg-ink-200" />
            </div>

            <button
              type="button"
              onClick={loginWithGoogle}
              className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-md border border-ink-300 bg-white text-sm font-medium text-ink-800 hover:bg-ink-50 hover:border-ink-400 transition-colors"
            >
              <GoogleIcon className="w-5 h-5" />
              Continue with Google
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
