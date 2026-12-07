'use client';

import { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useForm } from 'react-hook-form';
import {
  EyeIcon,
  EyeSlashIcon,
  LockClosedIcon,
  UserIcon,
  ShieldCheckIcon,
} from '@heroicons/react/24/outline';
import { useLogin } from '@/hooks/useAuth';
import { LoginRequest } from '@/types';
import { useAdminI18n } from '@/lib/admin-i18n';

export default function AdminLoginPage() {
  const { locale, setLocale, t } = useAdminI18n();
  const [showPassword, setShowPassword] = useState(false);
  const loginMutation = useLogin();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginRequest>();

  const onSubmit = async (data: LoginRequest) => {
    try {
      await loginMutation.mutateAsync(data);
    } catch (error) {
      console.error('Login failed:', error);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#081020] px-4 py-12 sm:px-6 lg:px-8">
      {/* Precision architectural background */}
      <div
        className="pointer-events-none absolute inset-0 opacity-25"
        style={{
          backgroundImage:
            'linear-gradient(rgba(148,163,184,0.14) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.14) 1px, transparent 1px)',
          backgroundSize: '40px 40px',
        }}
      />
      <div className="pointer-events-none absolute -top-32 left-1/4 h-96 w-96 rounded-full bg-blue-600/25 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 right-1/4 h-96 w-96 rounded-full bg-orange-500/15 blur-3xl" />

      {/* Top right language switcher */}
      <div className="absolute right-5 top-5 z-10 inline-flex items-center rounded-xl border border-white/15 bg-white/10 p-0.5 text-xs font-medium backdrop-blur-md">
        <button
          type="button"
          onClick={() => setLocale('en')}
          className={`rounded-lg px-2.5 py-1 transition-all ${
            locale === 'en' ? 'bg-white text-slate-900 font-semibold' : 'text-slate-300 hover:text-white'
          }`}
        >
          EN
        </button>
        <button
          type="button"
          onClick={() => setLocale('zh')}
          className={`rounded-lg px-2.5 py-1 transition-all ${
            locale === 'zh' ? 'bg-white text-slate-900 font-semibold' : 'text-slate-300 hover:text-white'
          }`}
        >
          中文
        </button>
      </div>

      <div className="relative z-10 w-full max-w-md space-y-6">
        {/* Brand Header */}
        <div className="text-center">
          <div className="mb-5 flex justify-center">
            <div className="inline-flex items-center gap-3 rounded-2xl bg-white/95 px-5 py-2.5 shadow-xl shadow-slate-950/30 ring-1 ring-white/20">
              <Image
                src="/images/vibocnc-logo-transparent.png"
                alt="Vibocnc"
                width={126}
                height={28}
                className="h-7 w-auto object-contain"
                priority
              />
              <span className="rounded-md bg-blue-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                Admin
              </span>
            </div>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            {t('admin.login.title', locale === 'zh' ? '管理后台登录' : 'Admin Control Center')}
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            {t(
              'admin.login.subtitle',
              locale === 'zh'
                ? '安全登录 Vibocnc 运营与库存管理控制台'
                : 'Sign in to access your Vibocnc operations console'
            )}
          </p>
        </div>

        {/* Glass Card */}
        <div className="rounded-2xl border border-white/15 bg-white/95 p-7 shadow-2xl shadow-slate-950/50 backdrop-blur-xl sm:p-8">
          <form className="space-y-5" onSubmit={handleSubmit(onSubmit)}>
            {/* Username Field */}
            <div>
              <label htmlFor="username" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-600">
                {t('admin.login.username', locale === 'zh' ? '管理员账号' : 'Username')}
              </label>
              <div className="relative">
                <UserIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="username"
                  autoComplete="username"
                  {...register('username', {
                    required: t('admin.login.usernameRequired', 'Username is required'),
                    minLength: {
                      value: 3,
                      message: t('admin.login.usernameMin', 'Username must be at least 3 characters'),
                    },
                  })}
                  type="text"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-3 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/15 transition-all"
                  placeholder={t('admin.login.usernamePlaceholder', locale === 'zh' ? '请输入用户名' : 'Enter your username')}
                />
              </div>
              {errors.username && (
                <p className="mt-1.5 text-xs font-medium text-red-600">{errors.username.message}</p>
              )}
            </div>

            {/* Password Field */}
            <div>
              <label htmlFor="password" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-600">
                {t('admin.login.password', locale === 'zh' ? '登录密码' : 'Password')}
              </label>
              <div className="relative">
                <LockClosedIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="password"
                  autoComplete="current-password"
                  {...register('password', {
                    required: t('admin.login.passwordRequired', 'Password is required'),
                    minLength: {
                      value: 6,
                      message: t('admin.login.passwordMin', 'Password must be at least 6 characters'),
                    },
                  })}
                  type={showPassword ? 'text' : 'password'}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-3 pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-500/15 transition-all"
                  placeholder={t('admin.login.passwordPlaceholder', locale === 'zh' ? '请输入密码' : 'Enter your password')}
                />
                <button
                  type="button"
                  className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-slate-400 hover:text-slate-600"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? (
                    <EyeSlashIcon className="h-5 w-5" />
                  ) : (
                    <EyeIcon className="h-5 w-5" />
                  )}
                </button>
              </div>
              {errors.password && (
                <p className="mt-1.5 text-xs font-medium text-red-600">{errors.password.message}</p>
              )}
            </div>

            {/* Remember Me + Forgot */}
            <div className="flex items-center justify-between pt-0.5">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
                <input
                  id="remember-me"
                  name="remember-me"
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>{t('admin.login.remember', locale === 'zh' ? '保持登录' : 'Remember me')}</span>
              </label>

              <Link
                href="/admin/forgot-password"
                className="text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                {t('admin.login.forgot', locale === 'zh' ? '忘记密码？' : 'Forgot password?')}
              </Link>
            </div>

            {/* Submit */}
            <button
              type="submit"
              disabled={isSubmitting || loginMutation.isPending}
              className="flex w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#1559c8] to-[#2563eb] px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/25 hover:brightness-110 focus:outline-none focus:ring-4 focus:ring-blue-500/25 disabled:cursor-not-allowed disabled:opacity-60 transition-all"
            >
              {isSubmitting || loginMutation.isPending ? (
                <span className="flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  {String(t('admin.login.signingIn', locale === 'zh' ? '正在验证...' : 'Signing in...'))}
                </span>
              ) : (
                String(t('admin.login.signIn', locale === 'zh' ? '进入控制台' : 'Sign in'))
              )}
            </button>
          </form>

          {Boolean(loginMutation.error) && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3">
              <p className="text-xs font-medium text-red-700">
                {loginMutation.error instanceof Error
                  ? String(loginMutation.error.message)
                  : String(t('admin.login.failed', 'Login failed. Please try again.'))}
              </p>
            </div>
          )}
        </div>

        {/* Security Footer */}
        <div className="flex items-center justify-center gap-2 text-xs text-slate-400">
          <ShieldCheckIcon className="h-4 w-4 text-blue-400" />
          <span>{t('admin.login.footer', '© Vibocnc. Protected Admin Session.')}</span>
        </div>
      </div>
    </div>
  );
}
