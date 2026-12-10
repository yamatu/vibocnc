'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useCartStore } from '@/store/cart.store';

const CartSidebar = dynamic(
  () => import('./CartSidebar').then((mod) => ({ default: mod.CartSidebar })),
  { ssr: false }
);

export default function DeferredCartSidebar() {
  const isOpen = useCartStore((state) => state.isOpen);
  const [hasOpened, setHasOpened] = useState(false);

  useEffect(() => {
    if (isOpen && !hasOpened) {
      setHasOpened(true);
    }
  }, [isOpen, hasOpened]);

  if (!isOpen && !hasOpened) return null;
  return <CartSidebar />;
}
