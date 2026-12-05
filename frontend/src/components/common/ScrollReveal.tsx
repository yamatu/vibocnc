'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

const STAGGER_MS = 70;
const MAX_STAGGER_ITEMS = 12;
const SETTLE_MS = 1000 + MAX_STAGGER_ITEMS * STAGGER_MS;

/**
 * Fades page sections in as they scroll into view.
 *
 * - Only sections that start below the fold are hidden, so nothing visible on
 *   load ever flickers and the hero / LCP is untouched.
 * - Classes are removed after the transition, so no transform is left behind
 *   (a lingering transform would break position:fixed descendants).
 * - Does nothing without IntersectionObserver or with reduced motion.
 */
export default function ScrollReveal() {
  const pathname = usePathname();

  useEffect(() => {
    if (typeof window === 'undefined' || !('IntersectionObserver' in window)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const main = document.getElementById('main-content');
    if (!main) return;

    const groups = new Map<Element, HTMLElement[]>();
    const timers: number[] = [];
    const foldLine = window.innerHeight * 0.92;

    main.querySelectorAll<HTMLElement>('section').forEach((section) => {
      if (section.parentElement?.closest('section')) return;
      if (section.matches('.home-hero, .site-page-hero, [data-no-reveal]')) return;
      if (section.getBoundingClientRect().top < foldLine) return;

      const items: HTMLElement[] = [];
      Array.from(section.children).forEach((child) => {
        if (child instanceof HTMLElement) items.push(child);
      });
      const grid = section.querySelector<HTMLElement>('.grid');
      if (grid) {
        Array.from(grid.children)
          .slice(0, MAX_STAGGER_ITEMS)
          .forEach((child, index) => {
            if (!(child instanceof HTMLElement)) return;
            child.style.setProperty('--reveal-delay', `${120 + index * STAGGER_MS}ms`);
            items.push(child);
          });
      }
      if (items.length === 0) return;
      items.forEach((el) => el.classList.add('reveal-pending'));
      groups.set(section, items);
    });

    if (groups.size === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          observer.unobserve(entry.target);
          const items = groups.get(entry.target) || [];
          groups.delete(entry.target);
          items.forEach((el) => {
            el.classList.add('reveal-in');
            el.classList.remove('reveal-pending');
          });
          timers.push(
            window.setTimeout(() => {
              items.forEach((el) => {
                el.classList.remove('reveal-in');
                el.style.removeProperty('--reveal-delay');
              });
            }, SETTLE_MS),
          );
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.04 },
    );

    groups.forEach((_, section) => observer.observe(section));

    return () => {
      observer.disconnect();
      timers.forEach((id) => window.clearTimeout(id));
      groups.forEach((items) => items.forEach((el) => el.classList.remove('reveal-pending')));
      main.querySelectorAll('.reveal-in').forEach((el) => el.classList.remove('reveal-in'));
    };
  }, [pathname]);

  return null;
}
