'use client';

import { useEffect } from 'react';

export interface TrackingBlock {
  src?: string;
  code?: string;
}

// Analytics must not compete with the LCP image, fonts and hydration. Inject
// the administrator's tracking snippets (gtag.js, Clarity, …) only after the
// page has loaded and gone idle, or at the visitor's first interaction,
// whichever comes first. gtag/clarity queue calls, so no events are lost.
const AFTER_LOAD_DELAY_MS = 4000;
const INTERACTION_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll'] as const;

type TrackingWindow = Window & {
  __vibocncTrackingLoaded?: boolean;
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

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

export default function DeferredTrackingScripts({ blocks }: { blocks: TrackingBlock[] }) {
  useEffect(() => {
    const w = window as TrackingWindow;
    if (!blocks.length || w.__vibocncTrackingLoaded) return;
    if (isAutomatedOrLegacyBotBrowser()) return;

    let delayHandle: number | undefined;
    let idleHandle: number | undefined;

    const removeListeners = () => {
      INTERACTION_EVENTS.forEach((eventName) => window.removeEventListener(eventName, inject));
      window.removeEventListener('load', scheduleAfterLoad);
    };

    function inject() {
      if (w.__vibocncTrackingLoaded) return;
      w.__vibocncTrackingLoaded = true;
      removeListeners();
      if (delayHandle !== undefined) window.clearTimeout(delayHandle);

      for (const block of blocks) {
        const script = document.createElement('script');
        if (block.src) {
          script.async = true;
          script.src = block.src;
        } else if (block.code) {
          script.text = block.code;
        } else {
          continue;
        }
        document.head.appendChild(script);
      }
    }

    function scheduleAfterLoad() {
      delayHandle = window.setTimeout(() => {
        if (w.requestIdleCallback) {
          idleHandle = w.requestIdleCallback(inject, { timeout: 2000 });
        } else {
          inject();
        }
      }, AFTER_LOAD_DELAY_MS);
    }

    INTERACTION_EVENTS.forEach((eventName) =>
      window.addEventListener(eventName, inject, { once: true, passive: true }),
    );
    if (document.readyState === 'complete') {
      scheduleAfterLoad();
    } else {
      window.addEventListener('load', scheduleAfterLoad, { once: true });
    }

    return () => {
      removeListeners();
      if (delayHandle !== undefined) window.clearTimeout(delayHandle);
      if (idleHandle !== undefined) w.cancelIdleCallback?.(idleHandle);
    };
  }, [blocks]);

  return null;
}
