'use client';

import { useState } from 'react';
import { MinusIcon, PlusIcon } from '@heroicons/react/24/outline';
import { CART_MAX_QUANTITY } from '@/store/cart.store';

interface QuantityPickerProps {
  value: number;
  onChange: (next: number) => void;
  label?: string;
  className?: string;
}

/** Large, touch-friendly −/input/+ stepper (product page). Clamped to 1..CART_MAX_QUANTITY. */
export default function QuantityPicker({ value, onChange, label = 'Quantity', className = '' }: QuantityPickerProps) {
  return <QuantityPickerInner key={value} value={value} onChange={onChange} label={label} className={className} />;
}

function QuantityPickerInner({ value, onChange, label, className }: Required<QuantityPickerProps>) {
  const [draft, setDraft] = useState(String(value));

  const set = (n: number) => onChange(Math.min(CART_MAX_QUANTITY, Math.max(1, n)));

  const commit = () => {
    const n = parseInt(draft, 10);
    if (!Number.isFinite(n) || n < 1) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(CART_MAX_QUANTITY, n);
    setDraft(String(clamped));
    if (clamped !== value) onChange(clamped);
  };

  return (
    <div className={`cart-qty pdp-qty ${className}`} role="group" aria-label={label}>
      <button
        type="button"
        className="cart-qty-btn"
        onClick={() => set(value - 1)}
        disabled={value <= 1}
        aria-label="Decrease quantity"
      >
        <MinusIcon className="h-4 w-4" aria-hidden="true" />
      </button>
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        className="cart-qty-input"
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            (e.target as HTMLInputElement).blur();
          }
        }}
        aria-label={label}
      />
      <button
        type="button"
        className="cart-qty-btn"
        onClick={() => set(value + 1)}
        disabled={value >= CART_MAX_QUANTITY}
        aria-label="Increase quantity"
      >
        <PlusIcon className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
