'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useQuoteModalStore } from '@/store/quote-modal.store';

const QuickQuoteModal = dynamic(() => import('./QuickQuoteModal'), { ssr: false });

export default function DeferredQuickQuoteModal() {
  const isOpen = useQuoteModalStore((state) => state.isOpen);
  const [hasOpened, setHasOpened] = useState(false);

  useEffect(() => {
    if (isOpen && !hasOpened) {
      setHasOpened(true);
    }
  }, [isOpen, hasOpened]);

  if (!isOpen && !hasOpened) return null;
  return <QuickQuoteModal />;
}
