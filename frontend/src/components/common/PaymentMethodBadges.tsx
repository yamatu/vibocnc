import type { ReactNode } from 'react';

/**
 * Payment method marks accepted through PayPal checkout
 * (PayPal wallet + guest debit/credit card). Pure inline SVG, no external
 * assets, so it renders instantly in the footer and checkout.
 */

type BadgeSize = 'sm' | 'md';

const METHODS: { id: string; label: string; art: ReactNode }[] = [
  {
    id: 'paypal',
    label: 'PayPal',
    art: (
      <>
        <rect width="48" height="30" rx="4" fill="#fff" />
        <text x="24" y="19.5" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontSize="11" fontWeight="700" fontStyle="italic">
          <tspan fill="#003087">Pay</tspan>
          <tspan fill="#009cde">Pal</tspan>
        </text>
      </>
    ),
  },
  {
    id: 'visa',
    label: 'Visa',
    art: (
      <>
        <rect width="48" height="30" rx="4" fill="#fff" />
        <text x="24" y="20" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontSize="13" fontWeight="800" fontStyle="italic" fill="#1a1f71" letterSpacing="0.5">
          VISA
        </text>
      </>
    ),
  },
  {
    id: 'mastercard',
    label: 'Mastercard',
    art: (
      <>
        <rect width="48" height="30" rx="4" fill="#fff" />
        <circle cx="19.5" cy="15" r="8.5" fill="#eb001b" />
        <circle cx="28.5" cy="15" r="8.5" fill="#f79e1b" />
        <path d="M24 7.8a8.5 8.5 0 0 1 0 14.4 8.5 8.5 0 0 1 0-14.4z" fill="#ff5f00" />
      </>
    ),
  },
  {
    id: 'amex',
    label: 'American Express',
    art: (
      <>
        <rect width="48" height="30" rx="4" fill="#2e77bc" />
        <text x="24" y="19" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontSize="9.5" fontWeight="800" fill="#fff" letterSpacing="0.6">
          AMEX
        </text>
      </>
    ),
  },
  {
    id: 'discover',
    label: 'Discover',
    art: (
      <>
        <rect width="48" height="30" rx="4" fill="#fff" />
        <text x="5" y="18" fontFamily="Arial, Helvetica, sans-serif" fontSize="6.6" fontWeight="700" fill="#231f20">
          DISC
        </text>
        <circle cx="26.6" cy="15.7" r="3.3" fill="#f58220" />
        <text x="30.4" y="18" fontFamily="Arial, Helvetica, sans-serif" fontSize="6.6" fontWeight="700" fill="#231f20">
          VER
        </text>
      </>
    ),
  },
];

export const PAYMENT_METHOD_LABELS = METHODS.map((m) => m.label);

interface PaymentMethodBadgesProps {
  size?: BadgeSize;
  className?: string;
  /** Adds a subtle outline, useful on white backgrounds. */
  outlined?: boolean;
}

export default function PaymentMethodBadges({ size = 'md', className = '', outlined = false }: PaymentMethodBadgesProps) {
  const dims = size === 'sm' ? 'h-6 w-[38px]' : 'h-8 w-[51px]';
  return (
    <ul
      className={`flex flex-wrap items-center gap-2 ${className}`}
      aria-label={`Accepted payment methods: ${PAYMENT_METHOD_LABELS.join(', ')}`}
    >
      {METHODS.map((m) => (
        <li key={m.id} className="leading-none">
          <svg
            viewBox="0 0 48 30"
            role="img"
            aria-label={m.label}
            className={`${dims} rounded-[5px] shadow-[0_6px_16px_-10px_rgba(0,0,0,0.55)] transition-transform duration-200 hover:-translate-y-0.5 ${
              outlined ? 'ring-1 ring-slate-200' : ''
            }`}
          >
            <title>{m.label}</title>
            {m.art}
          </svg>
        </li>
      ))}
    </ul>
  );
}
