'use client';

import { useEffect, useState } from 'react';

interface GoogleAuthButtonProps {
  /** Same-site path to land on after a successful sign-in. */
  returnUrl?: string;
  label?: string;
  /** Text shown in the divider below the button. Pass null to hide it. */
  dividerText?: string | null;
}

let cachedEnabled: boolean | null = null;

function safeReturnUrl(value?: string): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/account';
  return value;
}

export default function GoogleAuthButton({
  returnUrl,
  label = 'Continue with Google',
  dividerText = 'or use your email',
}: GoogleAuthButtonProps) {
  const [enabled, setEnabled] = useState<boolean | null>(cachedEnabled);
  const [redirecting, setRedirecting] = useState(false);

  useEffect(() => {
    if (cachedEnabled !== null) return;
    let alive = true;
    fetch('/api/v1/customer/google/config', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        cachedEnabled = Boolean(json?.data?.enabled);
        if (alive) setEnabled(cachedEnabled);
      })
      .catch(() => {
        if (alive) setEnabled(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!enabled) return null;

  const href = `/api/v1/customer/google/start?returnUrl=${encodeURIComponent(safeReturnUrl(returnUrl))}`;

  return (
    <div>
      <a
        href={href}
        onClick={() => setRedirecting(true)}
        aria-busy={redirecting}
        className="group flex w-full items-center justify-center gap-3 rounded-full border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-sm transition hover:-translate-y-0.5 hover:border-slate-400 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
      >
        {redirecting ? (
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-blue-600" />
        ) : (
          <svg className="h-5 w-5" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
            <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
            <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
            <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
          </svg>
        )}
        <span>{redirecting ? 'Redirecting to Google…' : label}</span>
      </a>
      {dividerText !== null && (
        <div className="relative my-6">
          <div className="absolute inset-0 flex items-center" aria-hidden="true">
            <div className="w-full border-t border-slate-200" />
          </div>
          <div className="relative flex justify-center text-xs uppercase tracking-wider">
            <span className="bg-white px-3 text-slate-500">{dividerText}</span>
          </div>
        </div>
      )}
    </div>
  );
}
