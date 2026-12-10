// First-party storefront analytics tracker (v2).
// Sends lightweight beacons to POST /api/v1/public/analytics/collect.
// - No third-party cookies or PII
// - Accurate active engagement time (paused in background tabs) & scroll depth
// - 30-minute rolling sessions with preserved landing attribution (referrer + UTMs)
// - Never throws and never blocks UI rendering

const COLLECT_URL = '/api/v1/public/analytics/collect';
const VID_STORAGE_KEY = 'vc_an_vid_v1';
const SESSION_STORAGE_KEY = 'vc_an_sess_v1';
const SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes inactivity
const HEARTBEAT_INTERVAL_MS = 15 * 1000; // keep live presence & engagement fresh

interface SessionState {
  sid: string;
  nv: boolean;
  lastActivity: number;
  ref: string;
  landingQuery: string;
}

interface CollectEventPayload {
  t: 'pageview' | 'event' | 'engagement';
  id: string;
  n?: string;
  u?: string;
  ti?: string;
  e?: number;
  sc?: number;
  p?: Record<string, string | number | boolean>;
  v?: number;
}

interface CollectBody {
  v: number;
  vid: string;
  sid: string;
  nv: boolean;
  sw: number;
  sh?: number;
  aw?: number;
  ah?: number;
  iw?: number;
  ih?: number;
  ow?: number;
  oh?: number;
  tz?: string;
  gl?: string;
  hb?: boolean;
  hi?: boolean;
  io?: number;
  it?: number;
  ps?: boolean;
  tp: number;
  lang: string;
  wd: boolean;
  src: {
    r: string;
    q: string;
  };
  ev: CollectEventPayload[];
}

interface ClientIntegrity {
  sh: number;
  aw: number;
  ah: number;
  iw: number;
  ih: number;
  ow: number;
  oh: number;
  tz: string;
  gl: string;
  hb: boolean;
}

let cachedIntegrity: ClientIntegrity | null = null;
let hasHumanInput = false;
let programmaticScrollDetected = false;

function collectClientIntegrity(): ClientIntegrity {
  if (cachedIntegrity) return cachedIntegrity;
  let gl = '';
  try {
    const canvas = document.createElement('canvas');
    const ctx = (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (ctx) {
      const ext = ctx.getExtension('WEBGL_debug_renderer_info');
      const raw = ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER);
      if (typeof raw === 'string') gl = raw.slice(0, 96);
    }
  } catch {
    // ignore WebGL restrictions
  }
  let tz = '';
  try {
    tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '').slice(0, 64);
  } catch {
    // ignore Intl restrictions
  }
  const w = window as unknown as Record<string, unknown>;
  const nav = navigator as Navigator & { webdriver?: boolean };
  const hb = Boolean(
    nav.webdriver ||
      /HeadlessChrome|PhantomJS/i.test(nav.userAgent || '') ||
      w.__playwright ||
      w.__pw_manual ||
      w.__pwInitScripts ||
      w.__puppeteer ||
      w._phantom ||
      w.callPhantom ||
      w.__nightmare ||
      w.domAutomation ||
      w.domAutomationController
  );
  cachedIntegrity = {
    sh: Math.round(window.screen?.height || 0),
    aw: Math.round(window.screen?.availWidth || 0),
    ah: Math.round(window.screen?.availHeight || 0),
    iw: Math.round(window.innerWidth || 0),
    ih: Math.round(window.innerHeight || 0),
    ow: Math.round(window.outerWidth || 0),
    oh: Math.round(window.outerHeight || 0),
    tz,
    gl,
    hb,
  };
  return cachedIntegrity;
}

function measureLoadedImages(): { loaded: number; total: number } {
  if (typeof document === 'undefined' || !document.images) return { loaded: 0, total: 0 };
  let loaded = 0;
  const total = document.images.length;
  for (let i = 0; i < total; i++) {
    const img = document.images[i];
    if (img && img.complete && img.naturalWidth > 0) loaded++;
  }
  return { loaded, total };
}

let memoryVid = '';
let memorySession: SessionState | null = null;

// Active pageview engagement tracking state
let activePageUid = '';
let activePageHref = '';
let lastPageviewHref = '';
let lastPageviewAt = 0;
let engagedAccumMs = 0;
let visibleSince: number | null = null;
let maxScrollPct = 0;
let lastFlushedEngagedMs = 0;
let lastFlushedScrollPct = 0;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let listenersAttached = false;
let scrollRafPending = false;

function generateId(prefix = ''): string {
  const bytes = new Uint8Array(12);
  try {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = prefix;
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function getOrCreateVisitorId(): { vid: string; isNew: boolean } {
  if (typeof window === 'undefined') return { vid: '', isNew: false };
  try {
    const existing = window.localStorage.getItem(VID_STORAGE_KEY);
    if (existing && /^[A-Za-z0-9_-]{8,40}$/.test(existing)) {
      memoryVid = existing;
      return { vid: existing, isNew: false };
    }
    const created = generateId('v_');
    window.localStorage.setItem(VID_STORAGE_KEY, created);
    memoryVid = created;
    return { vid: created, isNew: true };
  } catch {
    if (memoryVid) return { vid: memoryVid, isNew: false };
    memoryVid = generateId('v_');
    return { vid: memoryVid, isNew: true };
  }
}

function isSameHost(urlStr: string): boolean {
  if (!urlStr || typeof window === 'undefined') return false;
  try {
    const parsed = new URL(urlStr);
    const a = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const b = window.location.hostname.toLowerCase().replace(/^www\./, '');
    return a === b;
  } catch {
    return false;
  }
}

function hasCampaignParams(search: string): boolean {
  if (!search) return false;
  return /[?&](utm_source|utm_medium|utm_campaign|gclid|gbraid|wbraid|fbclid|msclkid|ttclid)=/i.test(search);
}

function getOrCreateSession(isNewVisitorHint: boolean): SessionState {
  const now = Date.now();
  let state: SessionState | null = null;

  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SessionState>;
      if (parsed && typeof parsed.sid === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(parsed.sid)) {
        state = {
          sid: parsed.sid,
          nv: Boolean(parsed.nv),
          lastActivity: Number(parsed.lastActivity) || 0,
          ref: typeof parsed.ref === 'string' ? parsed.ref : '',
          landingQuery: typeof parsed.landingQuery === 'string' ? parsed.landingQuery : '',
        };
      }
    }
  } catch {
    state = memorySession;
  }

  const currentSearch = typeof window !== 'undefined' ? window.location.search || '' : '';
  let currentRef = typeof document !== 'undefined' ? document.referrer || '' : '';
  if (!currentRef || isSameHost(currentRef)) {
    try {
      const savedPowRef = window.sessionStorage.getItem('vc_pow_ref') || '';
      if (savedPowRef && !isSameHost(savedPowRef)) {
        currentRef = savedPowRef;
        window.sessionStorage.removeItem('vc_pow_ref');
      }
    } catch {
      // ignore storage errors
    }
  }
  const expired = !state || now - state.lastActivity > SESSION_TIMEOUT_MS;

  // Start a new session on expiration or if a fresh external campaign link lands
  const newCampaignArrival =
    !expired &&
    state !== null &&
    hasCampaignParams(currentSearch) &&
    currentSearch !== state.landingQuery &&
    currentRef !== '' &&
    !isSameHost(currentRef);

  if (expired || newCampaignArrival || !state) {
    state = {
      sid: generateId('s_'),
      nv: isNewVisitorHint,
      lastActivity: now,
      ref: currentRef && !isSameHost(currentRef) ? currentRef.slice(0, 1000) : '',
      landingQuery: currentSearch.slice(0, 1000),
    };
  } else {
    state.lastActivity = now;
  }

  memorySession = state;
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota / private mode
  }
  return state;
}

function shouldSkipCurrentPath(): boolean {
  if (typeof window === 'undefined') return true;
  const p = window.location.pathname || '/';
  return p === '/admin' || p.startsWith('/admin/');
}

function sendPayload(events: CollectEventPayload[], useBeacon = false): void {
  if (typeof window === 'undefined' || events.length === 0 || shouldSkipCurrentPath()) return;

  const { vid, isNew } = getOrCreateVisitorId();
  if (!vid) return;
  const session = getOrCreateSession(isNew);

  const integrity = collectClientIntegrity();
  const imgStats = measureLoadedImages();

  const body: CollectBody = {
    v: 1,
    vid,
    sid: session.sid,
    nv: session.nv,
    sw: Math.round(window.screen?.width || window.innerWidth || 0),
    sh: integrity.sh,
    aw: integrity.aw,
    ah: integrity.ah,
    iw: integrity.iw,
    ih: integrity.ih,
    ow: integrity.ow,
    oh: integrity.oh,
    tz: integrity.tz,
    gl: integrity.gl,
    hb: integrity.hb,
    hi: hasHumanInput,
    io: imgStats.loaded,
    it: imgStats.total,
    ps: programmaticScrollDetected,
    tp: typeof navigator !== 'undefined' ? Number(navigator.maxTouchPoints || 0) : 0,
    lang: typeof navigator !== 'undefined' ? (navigator.language || '').slice(0, 20) : '',
    wd: typeof navigator !== 'undefined' ? Boolean((navigator as Navigator & { webdriver?: boolean }).webdriver) : false,
    src: {
      r: session.ref,
      q: session.landingQuery,
    },
    ev: events,
  };

  const json = JSON.stringify(body);

  if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const blob = new Blob([json], { type: 'text/plain;charset=UTF-8' });
      if (navigator.sendBeacon(COLLECT_URL, blob)) return;
    } catch {
      // fall through to fetch keepalive
    }
  }

  try {
    void fetch(COLLECT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: json,
      credentials: 'same-origin',
      keepalive: true,
    }).catch(() => {});
  } catch {
    // ignore network errors
  }
}

function computeCurrentScrollPct(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 0;
  const docEl = document.documentElement;
  const body = document.body;
  const scrollTop = window.scrollY || docEl?.scrollTop || body?.scrollTop || 0;
  const viewportH = window.innerHeight || docEl?.clientHeight || 0;
  const docH = Math.max(
    body?.scrollHeight || 0,
    docEl?.scrollHeight || 0,
    viewportH
  );
  if (docH <= 0) return 0;
  if (docH <= viewportH + 16) return 100;
  const pct = Math.round(((scrollTop + viewportH) / docH) * 100);
  return Math.max(0, Math.min(100, pct));
}

function getLiveEngagedMs(): number {
  let total = engagedAccumMs;
  if (visibleSince !== null) {
    total += Math.max(0, Date.now() - visibleSince);
  }
  return Math.min(total, 6 * 3600 * 1000);
}

function flushEngagement(useBeacon: boolean): void {
  if (!activePageUid || shouldSkipCurrentPath()) return;
  const currentScroll = computeCurrentScrollPct();
  if (currentScroll > maxScrollPct) maxScrollPct = currentScroll;

  const engagedMs = Math.round(getLiveEngagedMs());
  const scrollPct = maxScrollPct;

  // Avoid noisy zero-delta heartbeats
  if (engagedMs - lastFlushedEngagedMs < 1000 && scrollPct <= lastFlushedScrollPct) {
    return;
  }

  lastFlushedEngagedMs = engagedMs;
  lastFlushedScrollPct = scrollPct;

  sendPayload(
    [
      {
        t: 'engagement',
        id: activePageUid,
        e: engagedMs,
        sc: scrollPct,
      },
    ],
    useBeacon
  );
}

function attachGlobalListeners(): void {
  if (listenersAttached || typeof window === 'undefined' || typeof document === 'undefined') return;
  listenersAttached = true;

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      if (visibleSince !== null) {
        engagedAccumMs += Math.max(0, Date.now() - visibleSince);
        visibleSince = null;
      }
      flushEngagement(true);
    } else if (document.visibilityState === 'visible') {
      if (visibleSince === null) {
        visibleSince = Date.now();
      }
    }
  };

  const onPageHide = () => {
    if (visibleSince !== null) {
      engagedAccumMs += Math.max(0, Date.now() - visibleSince);
      visibleSince = null;
    }
    flushEngagement(true);
  };

  const markHuman = () => {
    hasHumanInput = true;
  };
  window.addEventListener('pointerdown', markHuman, { passive: true, once: true });
  window.addEventListener('mousemove', markHuman, { passive: true, once: true });
  window.addEventListener('wheel', markHuman, { passive: true, once: true });
  window.addEventListener('keydown', markHuman, { passive: true, once: true });
  window.addEventListener('touchstart', markHuman, { passive: true, once: true });

  const onScroll = () => {
    if (scrollRafPending) return;
    scrollRafPending = true;
    window.requestAnimationFrame(() => {
      scrollRafPending = false;
      const pct = computeCurrentScrollPct();
      if (pct > maxScrollPct) maxScrollPct = pct;
      const docH = Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);
      const vpH = window.innerHeight || document.documentElement?.clientHeight || 0;
      if (!hasHumanInput && pct >= 98 && docH > vpH + 400) {
        programmaticScrollDetected = true;
      }
    });
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('scroll', onScroll, { passive: true });

  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        flushEngagement(false);
      }
    }, HEARTBEAT_INTERVAL_MS);
  }
}

/**
 * Record a storefront pageview. Flushes engagement for any previous page first.
 */
export function trackPageview(explicitUrl?: string): void {
  if (typeof window === 'undefined' || shouldSkipCurrentPath()) return;
  attachGlobalListeners();

  const href = explicitUrl || window.location.href;
  const now = Date.now();

  // Deduplicate StrictMode double-invoke or redundant re-renders on the same URL
  if (href === lastPageviewHref && now - lastPageviewAt < 800) {
    return;
  }

  const events: CollectEventPayload[] = [];

  // Bundle final engagement of the previous page in the same beacon
  if (activePageUid && activePageHref && activePageHref !== href) {
    const prevEngaged = Math.round(getLiveEngagedMs());
    const prevScroll = Math.max(maxScrollPct, computeCurrentScrollPct());
    if (prevEngaged >= 500 || prevScroll > lastFlushedScrollPct) {
      events.push({
        t: 'engagement',
        id: activePageUid,
        e: prevEngaged,
        sc: prevScroll,
      });
    }
  }

  // Start new pageview tracking window
  const uid = generateId('pv_');
  activePageUid = uid;
  activePageHref = href;
  lastPageviewHref = href;
  lastPageviewAt = now;
  engagedAccumMs = 0;
  visibleSince = document.visibilityState === 'visible' ? now : null;
  maxScrollPct = computeCurrentScrollPct();
  lastFlushedEngagedMs = 0;
  lastFlushedScrollPct = 0;

  events.push({
    t: 'pageview',
    id: uid,
    u: href,
    ti: (typeof document !== 'undefined' ? document.title : '').slice(0, 300),
  });

  sendPayload(events, false);
}

/**
 * Record a named storefront conversion or interaction event
 * (e.g. add_to_cart, begin_checkout, purchase, search).
 */
export function trackAnalyticsEvent(
  name: string,
  options?: {
    props?: Record<string, string | number | boolean | null | undefined>;
    value?: number;
    url?: string;
  }
): void {
  if (typeof window === 'undefined' || shouldSkipCurrentPath()) return;
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(name)) return;

  const cleanProps: Record<string, string | number | boolean> = {};
  if (options?.props) {
    for (const [k, val] of Object.entries(options.props)) {
      if (val === null || val === undefined || val === '') continue;
      if (!/^[a-z][a-z0-9_]{0,29}$/.test(k)) continue;
      if (typeof val === 'string') cleanProps[k] = val.slice(0, 200);
      else if (typeof val === 'number' && Number.isFinite(val)) cleanProps[k] = val;
      else if (typeof val === 'boolean') cleanProps[k] = val;
    }
  }

  const val = typeof options?.value === 'number' && Number.isFinite(options.value) && options.value > 0
    ? Math.round(options.value * 100) / 100
    : undefined;

  sendPayload(
    [
      {
        t: 'event',
        id: generateId('ev_'),
        n: name,
        u: options?.url || window.location.href,
        p: Object.keys(cleanProps).length > 0 ? cleanProps : undefined,
        v: val,
      },
    ],
    false
  );
}
