'use client';

import { useState, useEffect, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import Link from 'next/link';
import GoogleAuthButton from '@/components/auth/GoogleAuthButton';
import { toast } from 'react-hot-toast';
import { useCustomer } from '@/store/customer.store';
import { EmailService } from '@/services/email.service';
import Layout from '@/components/layout/Layout';
import {
  UserIcon,
  EnvelopeIcon,
  LockClosedIcon,
  PhoneIcon,
  BuildingOfficeIcon,
  KeyIcon,
  EyeIcon,
  EyeSlashIcon,
  ClipboardDocumentListIcon,
  ShieldCheckIcon,
  TruckIcon,
  ChatBubbleLeftRightIcon,
} from '@heroicons/react/24/outline';

const registerSchema = yup.object({
  full_name: yup.string().required('Full name is required'),
  email: yup.string().email('Invalid email').required('Email is required'),
  email_code: yup.string().defined().default(''),
  password: yup.string().min(6, 'Password must be at least 6 characters').required('Password is required'),
  confirmPassword: yup.string()
    .oneOf([yup.ref('password')], 'Passwords must match')
    .required('Please confirm your password'),
  phone: yup.string().defined().default(''),
  company: yup.string().defined().default(''),
});

type RegisterFormData = yup.InferType<typeof registerSchema>;

const BENEFITS = [
  { icon: ClipboardDocumentListIcon, title: 'Orders & quotes in one place', text: 'Review order details and follow your requests from your account.' },
  { icon: ShieldCheckIcon, title: 'Verified contact details', text: 'A confirmed email helps our team reply faster and avoid mistakes.' },
  { icon: BuildingOfficeIcon, title: 'Company purchasing profile', text: 'Keep your company and phone details ready for repeat orders.' },
  { icon: TruckIcon, title: 'Worldwide delivery updates', text: 'Get shipping information for international orders by email.' },
];

const STATS = [
  { value: '15+', label: 'Years experience' },
  { value: '20+', label: 'Automation brands' },
  { value: '3,500', label: 'sqm facility' },
];

type FieldProps = {
  id: string;
  label: string;
  required?: boolean;
  icon: typeof UserIcon;
  error?: string;
  hint?: string;
  className?: string;
  children: ReactNode;
};

function Field({ id, label, required, icon: Icon, error, hint, className, children }: FieldProps) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-slate-700">
        {label}
        {required && <span className="ml-0.5 text-orange-600">*</span>}
      </label>
      <div className="relative">
        <Icon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        {children}
      </div>
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-xs font-medium text-red-600" role="alert">{error}</p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-slate-500">{hint}</p>
      ) : null}
    </div>
  );
}

const inputClass = 'site-input auth-register-input block w-full appearance-none pr-3 placeholder-slate-400';

export default function RegisterPage() {
  const router = useRouter();
  const { register: registerUser, isLoading, isAuthenticated } = useCustomer();

  const [emailCfg, setEmailCfg] = useState<{ enabled: boolean; verification_enabled: boolean; code_resend_seconds: number; code_expiry_minutes: number }>({
    enabled: true,
    verification_enabled: true,
    code_resend_seconds: 60,
    code_expiry_minutes: 10,
  });
  const [sendingCode, setSendingCode] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [codeSentTo, setCodeSentTo] = useState('');
  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<RegisterFormData>({
    resolver: yupResolver(registerSchema),
    defaultValues: { email_code: '', phone: '', company: '' },
  });

  const emailValue = watch('email');
  const verificationRequired = Boolean(emailCfg?.enabled && emailCfg?.verification_enabled);

  useEffect(() => {
    (async () => {
      try {
        const cfg = await EmailService.getPublicConfig();
        setEmailCfg({
          enabled: cfg.enabled,
          verification_enabled: cfg.verification_enabled,
          code_resend_seconds: cfg.code_resend_seconds || 60,
          code_expiry_minutes: cfg.code_expiry_minutes || 10,
        });
      } catch {
        // Keep verification UI visible on transient config fetch errors
      }
    })();
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  useEffect(() => {
    if (isAuthenticated) {
      router.push('/account');
    }
  }, [isAuthenticated, router]);

  const onSubmit = async (data: RegisterFormData) => {
    try {
      const { confirmPassword, ...registerData } = data;
      void confirmPassword;

      const cleanEmail = String(registerData.email || '').trim().toLowerCase();
      const cleanCode = String((registerData as any).email_code || '').replace(/\D/g, '').trim();
      if (verificationRequired) {
        if (!cleanCode || cleanCode.length !== 6) {
          toast.error('Please enter the 6-digit verification code sent to your email');
          codeInputRef.current?.focus();
          return;
        }
        if (codeSentTo && codeSentTo !== cleanEmail) {
          toast.error('Email changed — please send a new verification code to this email');
          return;
        }
      }

      await registerUser({ ...registerData, email: cleanEmail, email_code: cleanCode });
      toast.success('Email verified! Registration successful.');
      router.push('/account');
    } catch (error: any) {
      toast.error(error.message || 'Registration failed');
    }
  };

  const sendCode = async () => {
    const email = String(emailValue || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast.error('Please enter a valid email address first');
      return;
    }
    if (!emailCfg?.enabled || !emailCfg.verification_enabled) {
      toast.error('Email verification is currently disabled');
      return;
    }
    if (cooldown > 0) return;
    setSendingCode(true);
    try {
      await EmailService.sendCode({ email, purpose: 'register' });
      setCodeSentTo(email);
      setCooldown(emailCfg.code_resend_seconds || 60);
      toast.success(`Verification code sent to ${email}`);
      requestAnimationFrame(() => codeInputRef.current?.focus());
    } catch (e: any) {
      toast.error(e?.message || 'Failed to send verification code');
    } finally {
      setSendingCode(false);
    }
  };

  const describedBy = (id: keyof RegisterFormData, hasHint = false) =>
    errors[id] ? `${id}-error` : hasHint ? `${id}-hint` : undefined;

  return (
    <Layout>
      <div className="auth-register-page px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
        <div className="auth-register-card mx-auto grid max-w-6xl overflow-hidden lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
          {/* Brand / benefits panel */}
          <aside className="auth-register-aside hidden flex-col justify-between gap-10 p-10 text-white lg:flex xl:p-12">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold uppercase tracking-[0.14em] text-blue-100">
                <span className="h-1.5 w-1.5 rounded-full bg-orange-400" aria-hidden="true" />
                Trade account
              </span>
              <h1 className="mt-6 text-3xl font-bold leading-tight xl:text-4xl">
                Create your Vibocnc trade account
              </h1>
              <p className="mt-4 max-w-md text-[15px] leading-7 text-blue-100/90">
                One account for sourcing CNC and industrial automation parts: faster quotes, repeat orders and clear communication with our team.
              </p>

              <ul className="mt-9 space-y-5">
                {BENEFITS.map(({ icon: Icon, title, text }) => (
                  <li key={title} className="flex gap-4">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/10">
                      <Icon className="h-5 w-5 text-orange-300" aria-hidden="true" />
                    </span>
                    <span>
                      <span className="block text-sm font-semibold text-white">{title}</span>
                      <span className="mt-0.5 block text-sm leading-6 text-blue-100/80">{text}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <dl className="grid grid-cols-3 divide-x divide-white/15 rounded-2xl border border-white/15 bg-white/[0.06]">
              {STATS.map((s) => (
                <div key={s.label} className="px-3 py-4 text-center">
                  <dt className="sr-only">{s.label}</dt>
                  <dd className="text-2xl font-black text-white">{s.value}</dd>
                  <dd className="mt-0.5 text-xs text-blue-100/80">{s.label}</dd>
                </div>
              ))}
            </dl>
          </aside>

          {/* Form panel */}
          <div className="px-5 py-8 sm:px-10 sm:py-10 xl:px-14 xl:py-12">
            <div className="mb-8">
              <span className="mb-3 inline-flex items-center rounded-full bg-blue-50 px-3 py-1 text-xs font-bold uppercase tracking-[0.12em] text-[var(--site-primary)] lg:hidden">
                Trade account
              </span>
              <h2 className="text-2xl font-bold text-slate-950 sm:text-[1.75rem]">Create your account</h2>
              <p className="mt-2 text-sm text-slate-600">
                Already have an account?{' '}
                <Link href="/login" className="site-link-accent">Sign in</Link>
              </p>
            </div>

            <div className="mb-8">
              <GoogleAuthButton returnUrl="/account" label="Sign up with Google" dividerText="or register with email" />
            </div>

            <form className="space-y-7" onSubmit={handleSubmit(onSubmit)}>
              <fieldset>
                <legend className="mb-4 flex w-full items-center gap-3 text-xs font-bold uppercase tracking-[0.14em] text-slate-500">
                  Contact details
                  <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
                </legend>
                <div className="grid grid-cols-1 gap-x-5 gap-y-5 sm:grid-cols-2">
                  <Field id="full_name" label="Full name" required icon={UserIcon} error={errors.full_name?.message}>
                    <input
                      id="full_name"
                      {...register('full_name')}
                      type="text"
                      autoComplete="name"
                      aria-invalid={errors.full_name ? 'true' : 'false'}
                      aria-describedby={describedBy('full_name')}
                      className={inputClass}
                      placeholder="John Doe"
                    />
                  </Field>

                  <Field id="company" label="Company" icon={BuildingOfficeIcon}>
                    <input
                      id="company"
                      {...register('company')}
                      type="text"
                      autoComplete="organization"
                      className={inputClass}
                      placeholder="Your company name"
                    />
                  </Field>

                  <Field id="email" label="Email address" required icon={EnvelopeIcon} error={errors.email?.message}>
                    <input
                      id="email"
                      {...register('email')}
                      type="email"
                      autoComplete="email"
                      aria-invalid={errors.email ? 'true' : 'false'}
                      aria-describedby={describedBy('email')}
                      className={inputClass}
                      placeholder="you@company.com"
                    />
                  </Field>

                  <Field id="phone" label="Phone / WhatsApp" icon={PhoneIcon}>
                    <input
                      id="phone"
                      {...register('phone')}
                      type="tel"
                      autoComplete="tel"
                      className={inputClass}
                      placeholder="+1 555 000 0000"
                    />
                  </Field>

                  {verificationRequired && (
                    <div className="sm:col-span-2 rounded-xl border border-slate-200/90 bg-slate-50/70 p-4">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor="email_code" className="block text-sm font-semibold text-slate-800">
                          Email verification code<span className="ml-0.5 text-orange-600">*</span>
                        </label>
                        <span className="text-[11px] font-medium text-slate-500">
                          6-digit OTP · Valid {emailCfg.code_expiry_minutes || 10} min
                        </span>
                      </div>
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:gap-3">
                        <div className="relative min-w-0 flex-1">
                          <KeyIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                          {(() => {
                            const reg = register('email_code');
                            return (
                              <input
                                id="email_code"
                                {...reg}
                                ref={(el) => {
                                  reg.ref(el);
                                  codeInputRef.current = el;
                                }}
                                onChange={(e) => {
                                  e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
                                  reg.onChange(e);
                                }}
                                type="text"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                maxLength={6}
                                aria-describedby="email_code-hint"
                                className={`${inputClass} bg-white font-mono text-base font-semibold tracking-[0.35em]`}
                                placeholder="000000"
                              />
                            );
                          })()}
                        </div>
                        <button
                          type="button"
                          onClick={sendCode}
                          disabled={sendingCode || cooldown > 0}
                          className="site-primary-action h-11 shrink-0 justify-center px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60 sm:w-40"
                        >
                          {cooldown > 0 ? `Resend (${cooldown}s)` : sendingCode ? 'Sending...' : codeSentTo ? 'Resend code' : 'Send code'}
                        </button>
                      </div>
                      {codeSentTo && codeSentTo === String(emailValue || '').trim().toLowerCase() ? (
                        <p id="email_code-hint" className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800">
                          Verification code sent to <strong>{codeSentTo}</strong>. Please check your inbox (or spam folder) and enter the 6-digit code.
                        </p>
                      ) : (
                        <p id="email_code-hint" className="mt-2 text-xs text-slate-500">
                          Enter your email above and click &ldquo;Send code&rdquo; — we&apos;ll email a 6-digit verification code automatically.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </fieldset>

              <fieldset>
                <legend className="mb-4 flex w-full items-center gap-3 text-xs font-bold uppercase tracking-[0.14em] text-slate-500">
                  Password
                  <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
                </legend>
                <div className="grid grid-cols-1 gap-x-5 gap-y-5 sm:grid-cols-2">
                  <Field id="password" label="Password" required icon={LockClosedIcon} error={errors.password?.message} hint="At least 6 characters">
                    <input
                      id="password"
                      {...register('password')}
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      aria-invalid={errors.password ? 'true' : 'false'}
                      aria-describedby={describedBy('password', true)}
                      className={`${inputClass} pr-11`}
                      placeholder="********"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:text-slate-700"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                    </button>
                  </Field>

                  <Field id="confirmPassword" label="Confirm password" required icon={LockClosedIcon} error={errors.confirmPassword?.message}>
                    <input
                      id="confirmPassword"
                      {...register('confirmPassword')}
                      type={showConfirm ? 'text' : 'password'}
                      autoComplete="new-password"
                      aria-invalid={errors.confirmPassword ? 'true' : 'false'}
                      aria-describedby={describedBy('confirmPassword')}
                      className={`${inputClass} pr-11`}
                      placeholder="********"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:text-slate-700"
                      aria-label={showConfirm ? 'Hide password' : 'Show password'}
                    >
                      {showConfirm ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                    </button>
                  </Field>
                </div>
              </fieldset>

              <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <input
                  id="terms"
                  name="terms"
                  type="checkbox"
                  required
                  className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 accent-[var(--site-primary)]"
                />
                <label htmlFor="terms" className="text-sm leading-6 text-slate-700">
                  I agree to the{' '}
                  <Link href="/terms" className="site-link-accent" target="_blank">Terms and Conditions</Link>
                  {' '}and{' '}
                  <Link href="/privacy" className="site-link-accent" target="_blank">Privacy Policy</Link>.
                </label>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="site-primary-action h-12 w-full px-4 text-base disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isLoading ? 'Creating account...' : 'Create account'}
              </button>

              <p className="flex items-center justify-center gap-2 text-center text-sm text-slate-500">
                <ChatBubbleLeftRightIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Just need a price?{' '}
                  <Link href="/contact?inquiry_type=quote" className="site-link-accent">Request a quote</Link>
                  {' '}without an account.
                </span>
              </p>
            </form>
          </div>
        </div>
      </div>
    </Layout>
  );
}
