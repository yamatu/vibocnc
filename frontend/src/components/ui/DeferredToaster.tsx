'use client';

import { useEffect, useState, type ComponentType } from 'react';
import type { ToasterProps } from 'react-hot-toast';

const TOASTER_DELAY_MS = 6000;
// A toast is almost always the result of a click or key press. Loading the
// toaster at the first interaction guarantees it is mounted in time to show it.
const INTERACTION_EVENTS = ['pointerdown', 'keydown', 'touchstart'] as const;

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

const toasterProps: ToasterProps = {
  position: 'top-right',
  toastOptions: {
    duration: 4000,
    style: {
      background: '#363636',
      color: '#fff',
    },
    success: {
      duration: 3000,
      iconTheme: {
        primary: '#10B981',
        secondary: '#fff',
      },
    },
    error: {
      duration: 5000,
      iconTheme: {
        primary: '#EF4444',
        secondary: '#fff',
      },
    },
  },
};

export default function DeferredToaster() {
  const [ToasterComponent, setToasterComponent] = useState<ComponentType<ToasterProps> | null>(null);

  useEffect(() => {
    const idleWindow = window as IdleWindow;
    let idleHandle: number | undefined;
    let cancelled = false;

    let started = false;
    const removeInteractionListeners = () => {
      INTERACTION_EVENTS.forEach((eventName) => window.removeEventListener(eventName, onInteraction));
    };

    const loadToaster = async () => {
      if (started) return;
      started = true;
      removeInteractionListeners();
      const { Toaster } = await import('react-hot-toast');
      if (!cancelled) setToasterComponent(() => Toaster);
    };

    function onInteraction() {
      void loadToaster();
    }
    INTERACTION_EVENTS.forEach((eventName) =>
      window.addEventListener(eventName, onInteraction, { once: true, passive: true }),
    );

    const delayHandle = window.setTimeout(() => {
      if (idleWindow.requestIdleCallback) {
        idleHandle = idleWindow.requestIdleCallback(() => void loadToaster(), { timeout: 3000 });
      } else {
        void loadToaster();
      }
    }, TOASTER_DELAY_MS);

    return () => {
      cancelled = true;
      removeInteractionListeners();
      window.clearTimeout(delayHandle);
      if (idleHandle !== undefined) idleWindow.cancelIdleCallback?.(idleHandle);
    };
  }, []);

  return ToasterComponent ? <ToasterComponent {...toasterProps} /> : null;
}
