'use client';

import { useEffect } from 'react';

const SESSION_KEY = 'vibocnc_shield_ok';
const RENEW_INTERVAL_MS = 45 * 60 * 1000; // Renew silently every 45 min (cookie TTL = 60 min)

function toHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
  }
  return out;
}

/**
 * Silently solves one lightweight SHA-256 Proof-of-Work challenge in the
 * background after initial page paint (requestIdleCallback) so legitimate human
 * visitors seamlessly earn an HttpOnly `vibocnc_shield` pass cookie without
 * ever seeing a challenge screen during subsequent browsing, pagination, or search.
 */
function readWebGLRenderer(): string {
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return typeof raw === 'string' ? raw.slice(0, 64) : '';
  } catch {
    return '';
  }
}

function readHeadlessFlag(): boolean {
  try {
    const w = window as unknown as Record<string, unknown>;
    const nav = navigator as Navigator & { webdriver?: boolean };
    return Boolean(
      nav.webdriver ||
        /HeadlessChrome|PhantomJS/i.test(nav.userAgent || '') ||
        w.__playwright ||
        w.__pw_manual ||
        w._phantom ||
        w.callPhantom ||
        w.__nightmare ||
        w.domAutomation ||
        w.domAutomationController
    );
  } catch {
    return false;
  }
}

export default function ShieldBeacon() {
  useEffect(() => {
    if (typeof window === 'undefined' || !window.crypto?.subtle) return;
    if (readHeadlessFlag()) return;
    const pathname = window.location.pathname || '';
    if (pathname === '/admin' || pathname.startsWith('/admin/')) return;

    try {
      const lastOk = Number(window.sessionStorage.getItem(SESSION_KEY) || '0');
      if (lastOk > 0 && Date.now() - lastOk < RENEW_INTERVAL_MS) return;
    } catch {
      // ignore storage errors
    }

    let cancelled = false;

    const runBackgroundPow = async () => {
      try {
        const res = await fetch('/api/v1/public/shield/challenge', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as {
          success?: boolean;
          data?: { nonce: string; ts: number; difficulty: number; sig: string };
        };
        const ch = json?.data;
        if (!ch?.nonce || !ch?.sig || !ch?.difficulty || ch.difficulty > 5) return;

        const prefix = '0'.repeat(ch.difficulty);
        const enc = new TextEncoder();
        const batch = 400;
        let counter = 0;

        while (!cancelled && counter < 2_500_000) {
          const start = counter;
          const promises: Promise<ArrayBuffer>[] = [];
          for (let i = 0; i < batch; i++) {
            promises.push(window.crypto.subtle.digest('SHA-256', enc.encode(`${ch.nonce}:${start + i}`)));
          }
          const hashes = await Promise.all(promises);
          for (let j = 0; j < hashes.length; j++) {
            if (toHex(hashes[j]).startsWith(prefix)) {
              const verifyRes = await fetch('/api/v1/public/shield/verify', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  nonce: ch.nonce,
                  ts: ch.ts,
                  difficulty: ch.difficulty,
                  sig: ch.sig,
                  counter: String(start + j),
                  sw: Math.round(window.screen?.width || 0),
                  sh: Math.round(window.screen?.height || 0),
                  ow: Math.round(window.outerWidth || 0),
                  gl: readWebGLRenderer(),
                  wd: Boolean((navigator as Navigator & { webdriver?: boolean }).webdriver),
                  hb: readHeadlessFlag(),
                }),
              });
              if (verifyRes.ok) {
                try {
                  window.sessionStorage.setItem(SESSION_KEY, String(Date.now()));
                } catch {
                  // ignore
                }
              }
              return;
            }
          }
          counter += batch;
          // Yield to browser main thread between tiny batches -> zero UI jank
          await new Promise((resolve) => window.setTimeout(resolve, 4));
        }
      } catch {
        // Never disrupt user browsing on transient network error
      }
    };

    const idleWin = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    let idleId: number | undefined;
    let timerId: number | undefined;
    if (idleWin.requestIdleCallback) {
      idleId = idleWin.requestIdleCallback(() => void runBackgroundPow(), { timeout: 2500 });
    } else {
      timerId = window.setTimeout(() => void runBackgroundPow(), 800);
    }

    return () => {
      cancelled = true;
      if (idleId !== undefined) idleWin.cancelIdleCallback?.(idleId);
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, []);

  return null;
}
