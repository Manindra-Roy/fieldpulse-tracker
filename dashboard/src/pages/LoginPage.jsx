import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Headphones,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Phone,
  Radio,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import BrandMark from '../components/layout/BrandMark';

export default function LoginPage() {
  const { login, requestOtp, verifyOtp } = useAuth();
  const [authMode, setAuthMode] = useState('email'); // email | phone
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // OTP state (supports work email or 10-digit Indian mobile number)
  const [otpIdentifier, setOtpIdentifier] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpMeta, setOtpMeta] = useState(null);
  const [resendSec, setResendSec] = useState(0);

  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isResendCountdownActive = resendSec > 0;
  useEffect(() => {
    if (!isResendCountdownActive) return undefined;
    const t = setInterval(() => setResendSec((s) => (s <= 1 ? 0 : s - 1)), 1000);
    return () => clearInterval(t);
  }, [isResendCountdownActive]);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await login(email, password);
    } catch (err) {
      setError(err.message || 'Sign in failed');
    } finally {
      setSubmitting(false);
    }
  }

  function isValidOtpIdentifier(val) {
    const trimmed = String(val || '').trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return true;
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) return true;
    if (digits.length === 11 && digits.startsWith('0') && /^[6-9]\d{9}$/.test(digits.slice(1))) return true;
    if (digits.length === 12 && digits.startsWith('91') && /^[6-9]\d{9}$/.test(digits.slice(2))) return true;
    return false;
  }

  async function handleRequestOtp(e) {
    if (e) e.preventDefault();
    const cleaned = otpIdentifier.trim();
    if (!isValidOtpIdentifier(cleaned)) {
      setError('Enter a valid work email or 10-digit Indian mobile number.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await requestOtp(cleaned);
      setOtpMeta(res);
      setOtpSent(true);
      setOtpCode('');
      setResendSec(res.resendAfterSec || 30);
    } catch (err) {
      setError(err.message || 'Could not send OTP');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyOtp(e) {
    e.preventDefault();
    if (otpCode.length !== 6) {
      setError('Enter the 6-digit OTP.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await verifyOtp(otpIdentifier.trim(), otpCode);
    } catch (err) {
      setError(err.message || 'OTP verification failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid min-h-dvh-screen bg-white text-slate-900 lg:grid-cols-12">
      {/* Left Sunlit Botanical Field Operations Showcase */}
      <div className="jgm-grid-bg relative hidden flex-col justify-between overflow-hidden border-r border-[#E3ECE3] bg-[#F3FAF2] p-12 lg:col-span-7 lg:flex">
        {/* Soft warm sunlight accent */}
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-amber-200/45 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-24 h-80 w-80 rounded-full bg-emerald-200/45 blur-3xl" />

        <div className="relative z-10 flex items-center gap-3">
          <BrandMark size={42} />
          <div>
            <div className="text-base font-extrabold tracking-tight text-slate-900">
              JGM Industries
            </div>
            <div className="text-xs font-semibold text-emerald-700">
              FieldForce Operations Console
            </div>
          </div>
        </div>

        <div className="relative z-10 max-w-xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-white/90 px-3.5 py-1.5 text-xs font-bold text-emerald-700 shadow-sm">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
            Live Field Telemetry &amp; Dispatch
          </div>

          <h1 className="mt-5 text-4xl font-extrabold leading-[1.12] tracking-tight text-slate-900 xl:text-[42px]">
            Real-time clarity for every{' '}
            <span className="text-[#16A34A]">JGM field representative.</span>
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            Monitor live shift routes on OpenStreetMap, dispatch 100m geo-verified client visits,
            enforce territory geofences, talk instantly over Live Voice rooms, and export
            OSRM road-snapped mileage reports in Asia/Kolkata time.
          </p>

          {/* Floating Bento Preview Cards */}
          <div className="mt-9 grid grid-cols-3 gap-3.5">
            <div className="jgm-float-slow rounded-2xl border border-emerald-100 bg-white/95 p-4 shadow-lg shadow-emerald-950/[0.05]">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-[#16A34A]">
                <Radio className="h-4 w-4" />
              </div>
              <div className="mt-3 text-sm font-extrabold text-slate-900">Live GPS</div>
              <div className="mt-0.5 text-xs text-slate-500">Anti-drift OSRM mileage</div>
            </div>

            <div className="jgm-float-slow-delayed rounded-2xl border border-orange-100 bg-white/95 p-4 shadow-lg shadow-emerald-950/[0.05]">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2571A]">
                <MapPin className="h-4 w-4" />
              </div>
              <div className="mt-3 text-sm font-extrabold text-slate-900">100m Lock</div>
              <div className="mt-0.5 text-xs text-slate-500">Live photo check-ins</div>
            </div>

            <div className="jgm-float-slow rounded-2xl border border-sky-100 bg-white/95 p-4 shadow-lg shadow-emerald-950/[0.05]">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                <Headphones className="h-4 w-4" />
              </div>
              <div className="mt-3 text-sm font-extrabold text-slate-900">Live Voice</div>
              <div className="mt-0.5 text-xs text-slate-500">Instant team audio rooms</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between border-t border-emerald-900/10 pt-6 text-xs text-slate-500">
          <span className="font-mono font-medium">track.jgmindustries.in</span>
          <a
            href="/download"
            download="jgm-agent.apk"
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3.5 py-1.5 font-semibold text-emerald-700 shadow-sm transition hover:bg-emerald-50"
          >
            <Smartphone className="h-3.5 w-3.5" />
            Download Android Partner App (.apk)
          </a>
        </div>
      </div>

      {/* Right Crisp White Sign-In Column */}
      <div className="flex flex-col justify-center bg-white px-5 py-8 sm:px-12 sm:py-12 lg:col-span-5">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <BrandMark size={38} />
            <div>
              <div className="text-sm font-extrabold text-slate-900">JGM Industries</div>
              <div className="text-xs font-medium text-emerald-700">FieldForce Operations</div>
            </div>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-bold text-emerald-700">
            <ShieldCheck className="h-3.5 w-3.5" />
            Admin &amp; Guider Portal
          </div>
          <h2 className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">
            Welcome back
          </h2>
          <p className="mt-1.5 text-xs text-slate-500">
            Sign in with your JGM work credentials or registered mobile number.
          </p>

          {/* Clean Light Segmented Auth Mode Switcher */}
          <div className="mt-6 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setAuthMode('email');
                setError('');
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                authMode === 'email'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Mail className="h-3.5 w-3.5" />
              Work Email
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('phone');
                setError('');
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                authMode === 'phone'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              OTP Login
            </button>
          </div>

          {authMode === 'email' ? (
            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Work Email
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Enter your email"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-10 pr-3.5 text-sm text-slate-900 placeholder-slate-400 transition focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-10 pr-10 text-sm text-slate-900 placeholder-slate-400 transition focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-slate-700"
                    title={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#16A34A] px-4 py-3 text-sm font-bold text-white shadow-md shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-60"
              >
                {submitting ? 'Signing in...' : 'Sign In to Dashboard'}
                {!submitting && <ArrowRight className="h-4 w-4" />}
              </button>
            </form>
          ) : !otpSent ? (
            <form onSubmit={handleRequestOtp} className="mt-6 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Registered Email or Mobile Number
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    required
                    value={otpIdentifier}
                    onChange={(e) => setOtpIdentifier(e.target.value)}
                    placeholder="Email or 10-digit mobile"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-10 pr-3.5 text-sm text-slate-900 placeholder-slate-400 transition focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-slate-400">
                  A 6-digit verification code will be sent to your registered email.
                </p>
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !isValidOtpIdentifier(otpIdentifier)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#16A34A] px-4 py-3 text-sm font-bold text-white shadow-md shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-50"
              >
                {submitting ? 'Sending OTP...' : 'Continue with OTP'}
                {!submitting && <ArrowRight className="h-4 w-4" />}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="mt-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  {otpMeta?.deliveryMode === 'email' && otpMeta?.maskedEmail ? (
                    <>
                      OTP sent to <strong className="text-slate-900">{otpMeta.maskedEmail}</strong>
                    </>
                  ) : (
                    <>
                      OTP sent to{' '}
                      <strong className="text-slate-900">
                        {otpMeta?.maskedPhone || otpIdentifier.trim()}
                      </strong>
                    </>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setOtpSent(false);
                    setOtpCode('');
                    setError('');
                  }}
                  className="font-semibold text-[#16A34A] hover:text-[#15803D]"
                >
                  Change
                </button>
              </div>

              {otpMeta?.userName && (
                <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Welcome back, {otpMeta.userName}
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  6-Digit Verification Code
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-10 pr-3.5 font-mono text-base font-bold tracking-[0.35em] text-slate-900 placeholder-slate-400 transition focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                  />
                </div>
              </div>

              {otpMeta?.devOtp && (
                <button
                  type="button"
                  onClick={() => setOtpCode(otpMeta.devOtp)}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  OTP: <span className="font-mono font-extrabold tracking-widest">{otpMeta.devOtp}</span> · Click to auto-fill
                </button>
              )}

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || otpCode.length !== 6}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#16A34A] px-4 py-3 text-sm font-bold text-white shadow-md shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-50"
              >
                {submitting ? 'Verifying...' : 'Verify & Sign In'}
                {!submitting && <ArrowRight className="h-4 w-4" />}
              </button>

              <div className="text-center text-xs text-slate-500">
                {resendSec > 0 ? (
                  <span>Resend OTP in {resendSec}s</span>
                ) : (
                  <button
                    type="button"
                    onClick={handleRequestOtp}
                    disabled={submitting}
                    className="font-semibold text-[#16A34A] hover:text-[#15803D]"
                  >
                    Resend OTP
                  </button>
                )}
              </div>
            </form>
          )}

          <div className="mt-6 lg:hidden">
            <a
              href="/download"
              download="jgm-agent.apk"
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-[#F3FAF2] px-4 py-2.5 text-xs font-bold text-emerald-800 shadow-sm transition hover:bg-emerald-100/70"
            >
              <Smartphone className="h-4 w-4 text-[#16A34A]" />
              Download Android Partner App (.apk)
            </a>
          </div>

          <div className="mt-6 border-t border-slate-100 pt-5 text-center text-[11px] text-slate-400 lg:mt-8">
            <div>Authorized JGM Industries personnel only · Asia/Kolkata (IST)</div>
            <div className="mt-1.5 text-[11px] text-slate-400">
              Architected by{' '}
              <a
                href="https://manindra.in"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-slate-600 transition hover:text-[#16A34A]"
              >
                manindra.in
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
