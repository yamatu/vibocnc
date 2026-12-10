'use client';

import { useEffect } from 'react';

const CLARITY_PROJECT_ID = 't9h8f5viyl';

function isAutomatedOrLegacyBotBrowser(): boolean {
  try {
    const nav = navigator as Navigator & { webdriver?: boolean };
    if (nav.webdriver) return true;
    const ua = nav.userAgent || '';
    if (/bot|spider|crawl|headless|phantom|slimer|lighthouse|pagespeed|googleother|google-inspection|bingpreview|adidxbot|facebookexternal|meta-webindexer|bytespider|baiduspider|yandex|amazonbot/i.test(ua)) {
      return true;
    }
    const chMatch = ua.match(/Chrome\/(\d+)\./i);
    if (chMatch) {
      const major = parseInt(chMatch[1], 10);
      if (Number.isFinite(major) && major > 0 && major < 115) return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export default function Clarity() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') return;
    if (isAutomatedOrLegacyBotBrowser()) return;

    let loaded = false;
    let idleId: number | undefined;

    const inject = () => {
      if (loaded || document.querySelector('script[src*="clarity.ms"]')) return;
      loaded = true;

      const clarityWindow = window as typeof window & {
        clarity?: ((...args: unknown[]) => void) & { q?: unknown[][] };
      };
      clarityWindow.clarity =
        clarityWindow.clarity ||
        function (...args: unknown[]) {
          const queue = clarityWindow.clarity?.q || [];
          queue.push(args);
          if (clarityWindow.clarity) clarityWindow.clarity.q = queue;
        };

      const script = document.createElement('script');
      script.async = true;
      script.defer = true;
      script.src = `https://www.clarity.ms/tag/${CLARITY_PROJECT_ID}`;
      document.head.appendChild(script);
    };

    const schedule = () => {
      removeInteractionListeners();
      if ('requestIdleCallback' in window) {
        idleId = window.requestIdleCallback(inject, { timeout: 2000 });
      } else {
        inject();
      }
    };
    const interactionEvents: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];
    const removeInteractionListeners = () => {
      interactionEvents.forEach((eventName) => window.removeEventListener(eventName, schedule));
    };

    interactionEvents.forEach((eventName) =>
      window.addEventListener(eventName, schedule, { once: true, passive: true }),
    );
    const delayId = window.setTimeout(schedule, 8000);

    return () => {
      window.clearTimeout(delayId);
      removeInteractionListeners();
      if (idleId !== undefined && 'cancelIdleCallback' in window) {
        window.cancelIdleCallback(idleId);
      }
    };
  }, []);

  return null;
}
