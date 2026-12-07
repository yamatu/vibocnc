'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import {
  ShoppingCartIcon,
  CheckCircleIcon,
  XMarkIcon,
  ArrowRightIcon,
} from '@heroicons/react/24/outline';
import { useCartStore } from '@/store/cart.store';
import { formatCurrency, getDefaultProductImageWithSku, getProductImageUrl } from '@/lib/utils';

/** "Added to cart" events older than this are ignored (e.g. still in memory after navigating). */
const EVENT_FRESH_MS = 2500;
/** A tap/click this recent is treated as the origin of the fly-to-cart animation. */
const POINTER_FRESH_MS = 1500;

/** Hidden on checkout and admin, also behind a locale prefix (/zh/checkout). */
function isHiddenPath(pathname: string) {
  const parts = pathname.split('/').filter(Boolean).slice(0, 2);
  return parts.some((p) => p === 'checkout' || p === 'admin');
}

/**
 * Floating cart button (bottom-right on every public page, mobile and desktop).
 * - Badge with item count; on desktop hover it expands to show the subtotal.
 * - After add-to-cart: a dot "flies" from the tapped button into the cart,
 *   then a small card confirms the add with "View cart" / "Checkout" actions.
 */
export default function FloatingCart() {
  const pathname = usePathname() || '';
  const itemCount = useCartStore((s) => s.itemCount);
  const total = useCartStore((s) => s.total);
  const isOpen = useCartStore((s) => s.isOpen);
  const lastAdded = useCartStore((s) => s.lastAdded);
  const openCart = useCartStore((s) => s.openCart);
  const clearLastAdded = useCartStore((s) => s.clearLastAdded);

  const [mounted, setMounted] = useState(false);
  const fabRef = useRef<HTMLButtonElement>(null);
  const pointerRef = useRef<{ x: number; y: number; t: number } | null>(null);

  const hidden = isHiddenPath(pathname);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Let sibling floating buttons (WhatsApp, quick quote) stack above the cart button.
  useEffect(() => {
    if (!mounted || hidden) return;
    const root = document.documentElement;
    root.dataset.cartFab = 'on';
    return () => {
      delete root.dataset.cartFab;
    };
  }, [mounted, hidden]);

  // Remember the last tap/click position as the fly animation origin.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      pointerRef.current = { x: e.clientX, y: e.clientY, t: performance.now() };
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);

  const bump = useCallback(() => {
    const fab = fabRef.current;
    if (!fab || typeof fab.animate !== 'function') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    fab.animate(
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.16)' },
        { transform: 'scale(0.94)' },
        { transform: 'scale(1)' },
      ],
      { duration: 520, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }, []);

  const flyToCart = useCallback(() => {
    const fab = fabRef.current;
    const p = pointerRef.current;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!fab || !p || reduce || performance.now() - p.t > POINTER_FRESH_MS) {
      bump();
      return;
    }
    const r = fab.getBoundingClientRect();
    const dx = r.left + r.width / 2 - p.x;
    const dy = r.top + r.height / 2 - p.y;
    const dot = document.createElement('div');
    dot.className = 'cart-fly-dot';
    dot.setAttribute('aria-hidden', 'true');
    dot.style.left = `${p.x}px`;
    dot.style.top = `${p.y}px`;
    document.body.appendChild(dot);
    const lift = Math.min(160, Math.max(60, Math.abs(dy) * 0.35));
    const anim = dot.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.6)', opacity: 0.9 },
        {
          transform: `translate(calc(-50% + ${dx * 0.42}px), calc(-50% + ${dy * 0.42 - lift}px)) scale(1.15)`,
          opacity: 1,
          offset: 0.45,
        },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.3)`, opacity: 0.5 },
      ],
      { duration: 720, easing: 'cubic-bezier(0.45, 0, 0.55, 1)' },
    );
    anim.onfinish = () => {
      dot.remove();
      bump();
    };
    anim.oncancel = () => dot.remove();
  }, [bump]);

  // React to add-to-cart events.
  const lastAt = lastAdded?.at;
  useEffect(() => {
    if (!lastAt) return;
    if (hidden || Date.now() - lastAt > EVENT_FRESH_MS) {
      clearLastAdded();
      return;
    }
    flyToCart();
  }, [lastAt, hidden, clearLastAdded, flyToCart]);

  // Esc closes the confirmation card.
  useEffect(() => {
    if (!lastAt) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearLastAdded();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lastAt, clearLastAdded]);

  if (!mounted || hidden) return null;

  const showCard = Boolean(lastAdded) && !isOpen;
  const countLabel = itemCount > 99 ? '99+' : String(itemCount);
  const product = lastAdded?.product;
  const thumb = product
    ? getProductImageUrl(product.image_urls || [], getDefaultProductImageWithSku(product.sku, '/images/default-product.svg'))
    : '';

  return (
    <>
      <button
        ref={fabRef}
        type="button"
        onClick={openCart}
        className={`cart-fab ${isOpen ? 'is-hidden' : ''} ${itemCount > 0 ? 'has-items' : ''}`}
        aria-label={itemCount > 0 ? `Open cart, ${itemCount} item${itemCount === 1 ? '' : 's'}, ${formatCurrency(total)}` : 'Open cart (empty)'}
        tabIndex={isOpen ? -1 : 0}
      >
        <span className="cart-fab-label" aria-hidden="true">
          <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-white/55">
            {itemCount > 0 ? 'Your cart' : 'Cart'}
          </span>
          <span className="text-sm font-bold tabular-nums text-white">
            {itemCount > 0 ? formatCurrency(total) : 'Empty'}
          </span>
        </span>
        <span className="cart-fab-icon" aria-hidden="true">
          <ShoppingCartIcon className="h-6 w-6" />
          {itemCount > 0 && (
            <span key={itemCount} className="cart-fab-badge cart-badge-pop">
              {countLabel}
            </span>
          )}
        </span>
      </button>

      {showCard && lastAdded && product ? (
        <div key={lastAdded.at} role="status" aria-live="polite" className="cart-added-card">
          <div className="flex items-start gap-3">
            <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
              {thumb ? (
                <Image src={thumb} alt="" width={56} height={56} className="h-full w-full object-contain p-1" />
              ) : null}
              <span className="absolute -bottom-px -right-px flex h-5 min-w-5 items-center justify-center rounded-tl-lg bg-[var(--site-navy)] px-1 text-[10px] font-bold text-[var(--site-accent)]">
                ×{lastAdded.quantity}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-600">
                <CheckCircleIcon className="h-4 w-4" aria-hidden="true" />
                Added to cart
              </p>
              <p className="mt-0.5 line-clamp-2 text-sm font-semibold leading-snug text-slate-900">{product.name}</p>
              <p className="mt-0.5 truncate text-xs text-slate-500">
                <span className="font-mono">{product.sku}</span>
                {' · '}
                {formatCurrency(product.price)} each
              </p>
            </div>
            <button
              type="button"
              onClick={clearLastAdded}
              className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
              aria-label="Close"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs">
            <span className="text-slate-500">
              {itemCount} item{itemCount === 1 ? '' : 's'} in cart
            </span>
            <span className="font-semibold text-slate-900">
              Subtotal <span className="tabular-nums">{formatCurrency(total)}</span>
            </span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={openCart}
              className="inline-flex h-10 items-center justify-center rounded-full border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 transition hover:border-[var(--site-navy)] hover:text-[var(--site-navy)]"
            >
              View cart
            </button>
            <Link
              prefetch={false}
              href="/checkout/guest"
              onClick={clearLastAdded}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--site-accent)] px-3 text-sm font-bold text-white transition hover:bg-[var(--site-accent-strong)]"
            >
              Checkout
              <ArrowRightIcon className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          {/* Auto-dismiss timer; pauses while hovered/focused (CSS). */}
          <span className="cart-added-progress" aria-hidden="true" onAnimationEnd={clearLastAdded} />
        </div>
      ) : null}
    </>
  );
}
