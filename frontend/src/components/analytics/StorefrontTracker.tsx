'use client';

import { useEffect, Suspense } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { trackPageview } from '@/lib/analytics-tracker';

function StorefrontTrackerInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchKey = searchParams?.toString() || '';

  useEffect(() => {
    if (!pathname || pathname === '/admin' || pathname.startsWith('/admin/')) return;
    // Wait one tick so Next.js finishes updating document.title after soft navigation.
    const timer = window.setTimeout(() => {
      trackPageview();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [pathname, searchKey]);

  return null;
}

export default function StorefrontTracker() {
  return (
    <Suspense fallback={null}>
      <StorefrontTrackerInner />
    </Suspense>
  );
}
