'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Dialog, Transition } from '@headlessui/react';
import {
  XMarkIcon,
  MinusIcon,
  PlusIcon,
  TrashIcon,
  ShoppingCartIcon,
  ShieldCheckIcon,
  LockClosedIcon,
  TruckIcon,
  ArrowUturnLeftIcon,
  ArrowRightIcon,
} from '@heroicons/react/24/outline';
import Link from 'next/link';
import Image from 'next/image';
import { useCart, CART_MAX_QUANTITY } from '@/store/cart.store';
import type { CartItem } from '@/types';
import { formatCurrency, getDefaultProductImageWithSku, getProductImageUrl, toProductPathId } from '@/lib/utils';

const UNDO_TIMEOUT_MS = 6000;

type RemovedLine = { item: CartItem; index: number };

/**
 * Quantity stepper with a directly editable number field.
 * Remounted (via `key`) whenever the stored quantity changes, so the draft never goes stale.
 */
function QtyStepper({
  value,
  label,
  onChange,
}: {
  value: number;
  label: string;
  onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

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
    <div className="cart-qty" role="group" aria-label={`Quantity for ${label}`}>
      <button
        type="button"
        className="cart-qty-btn"
        onClick={() => onChange(value - 1)}
        disabled={value <= 1}
        aria-label="Decrease quantity"
      >
        <MinusIcon className="h-3.5 w-3.5" aria-hidden="true" />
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
        aria-label="Quantity"
      />
      <button
        type="button"
        className="cart-qty-btn"
        onClick={() => onChange(value + 1)}
        disabled={value >= CART_MAX_QUANTITY}
        aria-label="Increase quantity"
      >
        <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

export function CartSidebar() {
  const {
    isOpen,
    closeCart,
    items,
    total,
    itemCount,
    updateQuantity,
    removeItem,
    restoreItem,
    clearCart,
  } = useCart();

  const [removed, setRemoved] = useState<RemovedLine | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearUndoTimer = useCallback(() => {
    if (undoTimer.current) {
      clearTimeout(undoTimer.current);
      undoTimer.current = null;
    }
  }, []);

  useEffect(() => clearUndoTimer, [clearUndoTimer]);

  const handleRemove = (productId: number) => {
    const index = items.findIndex((i) => i.product.id === productId);
    if (index < 0) return;
    const item = items[index];
    removeItem(productId);
    setRemoved({ item, index });
    clearUndoTimer();
    undoTimer.current = setTimeout(() => setRemoved(null), UNDO_TIMEOUT_MS);
  };

  const handleUndo = () => {
    if (!removed) return;
    restoreItem(removed.item, removed.index);
    setRemoved(null);
    clearUndoTimer();
  };

  const handleClear = () => {
    clearCart();
    setConfirmClear(false);
    setRemoved(null);
    clearUndoTimer();
  };

  const hasItems = items.length > 0;

  return (
    <Transition.Root show={isOpen} as={Fragment}>
      <Dialog as="div" className="relative z-[70]" onClose={closeCart}>
        <Transition.Child
          as={Fragment}
          enter="ease-out duration-300"
          enterFrom="opacity-0"
          enterTo="opacity-100"
          leave="ease-in duration-200"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <div className="fixed inset-0 bg-[#0b1f3f]/55 backdrop-blur-[2px]" aria-hidden="true" />
        </Transition.Child>

        <div className="fixed inset-0 overflow-hidden">
          <div className="pointer-events-none fixed inset-y-0 right-0 flex max-w-full pl-6 sm:pl-10">
            <Transition.Child
              as={Fragment}
              enter="transform transition ease-[cubic-bezier(0.22,1,0.36,1)] duration-500"
              enterFrom="translate-x-full"
              enterTo="translate-x-0"
              leave="transform transition ease-in duration-300"
              leaveFrom="translate-x-0"
              leaveTo="translate-x-full"
            >
              <Dialog.Panel className="pointer-events-auto w-screen max-w-md">
                <div className="flex h-full flex-col bg-white shadow-2xl">
                  {/* Header */}
                  <div className="relative shrink-0 border-b border-slate-100 px-5 pb-4 pt-5 sm:px-6">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--site-navy)] text-[var(--site-accent)]">
                          <ShoppingCartIcon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <div>
                          <Dialog.Title className="text-lg font-bold tracking-tight text-slate-900">
                            Your Cart
                          </Dialog.Title>
                          <p className="text-xs font-medium text-slate-500">
                            {itemCount} {itemCount === 1 ? 'item' : 'items'}
                            {hasItems ? ` · ${items.length} ${items.length === 1 ? 'part number' : 'part numbers'}` : ''}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                        onClick={closeCart}
                      >
                        <span className="sr-only">Close cart</span>
                        <XMarkIcon className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>
                    <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-[var(--site-accent)]/70 to-transparent" />
                  </div>

                  {/* Undo bar */}
                  {removed && (
                    <div className="cart-undo shrink-0 border-b border-amber-100 bg-amber-50 px-5 py-2.5 sm:px-6" role="status">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <p className="min-w-0 truncate text-amber-900">
                          Removed <span className="font-semibold">{removed.item.product.sku || removed.item.product.name}</span>
                        </p>
                        <button
                          type="button"
                          onClick={handleUndo}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-bold text-amber-900 shadow-sm ring-1 ring-amber-200 transition hover:bg-amber-100"
                        >
                          <ArrowUturnLeftIcon className="h-3.5 w-3.5" aria-hidden="true" />
                          Undo
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Body */}
                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
                    {!hasItems ? (
                      <div className="flex h-full flex-col items-center justify-center py-12 text-center">
                        <span className="relative flex h-20 w-20 items-center justify-center rounded-full bg-[var(--site-primary-soft)] ring-8 ring-[var(--site-primary-soft)]/60">
                          <ShoppingCartIcon className="h-9 w-9 text-[var(--site-primary)]" aria-hidden="true" />
                        </span>
                        <h3 className="mt-6 text-lg font-bold text-slate-900">Your cart is empty</h3>
                        <p className="mt-2 max-w-xs text-sm leading-relaxed text-slate-500">
                          Search by part number or browse our catalog of tested CNC drives, motors and boards.
                        </p>
                        <div className="mt-6 flex flex-wrap justify-center gap-3">
                          <Link
                            href="/products"
                            onClick={closeCart}
                            className="inline-flex items-center gap-2 rounded-full bg-[var(--site-accent)] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-[var(--site-accent-strong)]"
                          >
                            Browse Products
                            <ArrowRightIcon className="h-4 w-4" aria-hidden="true" />
                          </Link>
                          <Link
                            href="/categories"
                            onClick={closeCart}
                            className="inline-flex items-center rounded-full border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-[var(--site-navy)] hover:text-[var(--site-navy)]"
                          >
                            View Categories
                          </Link>
                        </div>
                      </div>
                    ) : (
                      <ul role="list" className="space-y-3">
                        {items.map((item, idx) => {
                          const href = `/products/${toProductPathId(item.product.sku)}`;
                          const lineTotal = item.product.price * item.quantity;
                          return (
                            <li
                              key={item.product.id}
                              className="cart-line group flex gap-4 rounded-2xl border border-slate-100 bg-white p-3 transition hover:border-slate-200 hover:shadow-[0_8px_24px_-16px_rgba(15,23,42,0.35)]"
                              style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                            >
                              <Link
                                href={href}
                                onClick={closeCart}
                                className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-slate-100 bg-slate-50"
                              >
                                <Image
                                  src={getProductImageUrl(item.product.image_urls || [], getDefaultProductImageWithSku(item.product.sku, '/images/default-product.svg'))}
                                  alt={`${item.product.name} - ${item.product.sku} industrial automation part`}
                                  width={80}
                                  height={80}
                                  className="h-full w-full object-contain p-1 transition duration-500 group-hover:scale-105"
                                  loading="lazy"
                                />
                              </Link>

                              <div className="flex min-w-0 flex-1 flex-col">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <Link
                                      href={href}
                                      onClick={closeCart}
                                      className="line-clamp-2 text-sm font-semibold leading-snug text-slate-900 transition hover:text-[var(--site-primary)]"
                                    >
                                      {item.product.name}
                                    </Link>
                                    <p className="mt-1 inline-flex rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                                      {item.product.sku}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleRemove(item.product.id)}
                                    className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                                    aria-label={`Remove ${item.product.sku} from cart`}
                                  >
                                    <TrashIcon className="h-4 w-4" aria-hidden="true" />
                                  </button>
                                </div>

                                <div className="mt-auto flex items-end justify-between gap-2 pt-3">
                                  <QtyStepper
                                    key={`${item.product.id}-${item.quantity}`}
                                    value={item.quantity}
                                    label={item.product.sku}
                                    onChange={(q) => updateQuantity(item.product.id, q)}
                                  />
                                  <div className="text-right">
                                    <p className="text-sm font-bold tabular-nums text-slate-900">{formatCurrency(lineTotal)}</p>
                                    {item.quantity > 1 && (
                                      <p className="text-[11px] tabular-nums text-slate-500">
                                        {formatCurrency(item.product.price)} each
                                      </p>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {/* Footer (always visible) */}
                  {hasItems && (
                    <div className="shrink-0 border-t border-slate-100 bg-slate-50/80 px-5 pb-5 pt-4 backdrop-blur sm:px-6">
                      <div className="flex items-center justify-between">
                        {confirmClear ? (
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-medium text-slate-600">Remove all items?</span>
                            <button
                              type="button"
                              onClick={handleClear}
                              className="rounded-full bg-red-600 px-2.5 py-1 font-bold text-white transition hover:bg-red-700"
                            >
                              Clear
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmClear(false)}
                              className="rounded-full px-2.5 py-1 font-semibold text-slate-600 transition hover:bg-slate-200"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmClear(true)}
                            className="text-xs font-semibold text-slate-500 underline-offset-4 transition hover:text-red-600 hover:underline"
                          >
                            Clear cart
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={closeCart}
                          className="text-xs font-semibold text-slate-500 underline-offset-4 transition hover:text-slate-900 hover:underline"
                        >
                          Continue shopping
                        </button>
                      </div>

                      <div className="mt-4 flex items-baseline justify-between">
                        <p className="text-sm font-medium text-slate-600">Subtotal</p>
                        <p className="text-2xl font-black tabular-nums tracking-tight text-slate-900">{formatCurrency(total)}</p>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">Shipping and taxes are calculated at checkout.</p>

                      <div className="mt-4 grid gap-2.5">
                        <Link
                          href="/checkout/guest"
                          onClick={closeCart}
                          className="group/btn relative flex items-center justify-center gap-2 overflow-hidden rounded-full bg-[var(--site-accent)] px-6 py-3.5 text-base font-bold text-white shadow-[0_10px_24px_-12px_rgba(242,107,29,0.9)] transition hover:-translate-y-0.5 hover:bg-[var(--site-accent-strong)]"
                        >
                          <LockClosedIcon className="h-4 w-4" aria-hidden="true" />
                          Buy Now
                          <ArrowRightIcon className="h-4 w-4 transition group-hover/btn:translate-x-1" aria-hidden="true" />
                        </Link>
                        <Link
                          href="/checkout"
                          onClick={closeCart}
                          className="flex items-center justify-center rounded-full border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-slate-800 transition hover:border-[var(--site-navy)] hover:text-[var(--site-navy)]"
                        >
                          Checkout with Account
                        </Link>
                      </div>

                      <ul className="mt-4 grid grid-cols-3 gap-2 text-center text-[11px] font-medium leading-tight text-slate-500">
                        <li className="flex flex-col items-center gap-1">
                          <LockClosedIcon className="h-4 w-4 text-[var(--site-primary)]" aria-hidden="true" />
                          Secure PayPal checkout
                        </li>
                        <li className="flex flex-col items-center gap-1">
                          <ShieldCheckIcon className="h-4 w-4 text-[var(--site-primary)]" aria-hidden="true" />
                          12-month warranty
                        </li>
                        <li className="flex flex-col items-center gap-1">
                          <TruckIcon className="h-4 w-4 text-[var(--site-primary)]" aria-hidden="true" />
                          Worldwide shipping
                        </li>
                      </ul>
                    </div>
                  )}
                </div>
              </Dialog.Panel>
            </Transition.Child>
          </div>
        </div>
      </Dialog>
    </Transition.Root>
  );
}

export default CartSidebar;
