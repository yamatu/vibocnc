// Edge-compatible WebCrypto utilities for the pure-code Anti-Crawler Shield.
// Signing derivation matches backend/services/bot_shield.go byte-for-byte so
// valid `vibocnc_shield` cookies verify in <0.1ms at the edge with zero backend hops.

export const SHIELD_COOKIE_NAME = 'vibocnc_shield';
export const SHIELD_INTERNAL_HEADER = 'X-Vibocnc-Internal';
export const SHIELD_HONEYPOT_PATH = '/internal-catalog-check';

export interface ShieldPowChallenge {
  nonce: string;
  ts: number;
  difficulty: number;
  sig: string;
}

const encoder = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function getBaseSecret(): string {
  return (
    process.env.REVALIDATE_SECRET?.trim() ||
    process.env.BOT_SHIELD_SECRET?.trim() ||
    'vibocnc-default-shield-fallback'
  );
}

let cachedPowKeyPromise: Promise<CryptoKey> | null = null;
let cachedInternalTokenPromise: Promise<string> | null = null;

async function getPowHmacKey(): Promise<CryptoKey> {
  if (!cachedPowKeyPromise) {
    cachedPowKeyPromise = (async () => {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        encoder.encode(`vibocnc-pow-v1:${getBaseSecret()}`),
      );
      return crypto.subtle.importKey(
        'raw',
        digest,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
    })();
  }
  return cachedPowKeyPromise;
}

export async function getInternalSSRToken(): Promise<string> {
  if (!cachedInternalTokenPromise) {
    cachedInternalTokenPromise = (async () => {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        encoder.encode(`vibocnc-ssr-v1:${getBaseSecret()}`),
      );
      return toHex(digest).slice(0, 32);
    })();
  }
  return cachedInternalTokenPromise;
}

export function normalizeIPSubnetEdge(rawIP: string): string {
  let ip = (rawIP || '').trim();
  if (!ip) return 'unknown';
  // Strip IPv4-mapped IPv6 prefix if present
  if (ip.toLowerCase().startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  // IPv4
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::\d+)?$/);
  if (v4) {
    return `${Number(v4[1])}.${Number(v4[2])}.${Number(v4[3])}.0/24`;
  }
  // IPv6: normalize to /48 (first 3 groups)
  if (ip.includes(':')) {
    const clean = ip.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
    const parts = clean.split(':');
    const prefix = parts.slice(0, 3).map((p) => p || '0').join(':');
    return `${prefix}::/48`;
  }
  return 'unknown';
}

export function isPrivateOrInternalIP(rawIP: string): boolean {
  let ip = (rawIP || '').trim().toLowerCase();
  if (!ip) return true;
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1' || ip === 'localhost' || ip === '127.0.0.1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  const m172 = ip.match(/^172\.(\d+)\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

async function hmacHex(payload: string): Promise<string> {
  const key = await getPowHmacKey();
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return toHex(sig);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verifies a `vibocnc_shield` HMAC-SHA256 pass cookie locally in Edge runtime (<0.1ms).
 * Format: v1.<ts>.<ipSubnetHash12>.<uaHash12>.<hmac32>
 */
export async function verifyShieldCookieEdge(
  cookieVal: string | undefined,
  ip: string,
  ua: string,
  maxAgeSeconds = 18000,
): Promise<boolean> {
  if (!cookieVal) return false;
  const parts = cookieVal.split('.');
  if (parts.length !== 5 || parts[0] !== 'v1') return false;
  const ts = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(ts)) return false;
  const age = Math.floor(Date.now() / 1000) - ts;
  if (age < -60 || age > maxAgeSeconds) return false;

  try {
    const [expectedIPHash, expectedUAHash, expectedSig] = await Promise.all([
      hmacHex(`ip|${normalizeIPSubnetEdge(ip)}`).then((h) => h.slice(0, 12)),
      hmacHex(`ua|${(ua || '').trim()}`).then((h) => h.slice(0, 12)),
      hmacHex(parts.slice(0, 4).join('.')).then((h) => h.slice(0, 32)),
    ]);
    return (
      timingSafeEqual(parts[2], expectedIPHash) &&
      timingSafeEqual(parts[3], expectedUAHash) &&
      timingSafeEqual(parts[4], expectedSig)
    );
  } catch {
    return false;
  }
}

/**
 * Renders a minimal (~3KB), zero-dependency branded SHA-256 Proof-of-Work challenge page.
 * Real modern browsers solve difficulty 4 in ~50-120ms via WebCrypto and reload automatically.
 */
export function renderPowChallengeHtml(challenge: ShieldPowChallenge): string {
  const payloadJson = JSON.stringify({
    nonce: challenge.nonce,
    ts: challenge.ts,
    difficulty: challenge.difficulty,
    sig: challenge.sig,
  }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="robots" content="noindex,nofollow,noarchive" />
<title>Verifying your browser | Vibocnc</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:24px}
  .card{width:100%;max-width:420px;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px 28px;text-align:center;box-shadow:0 10px 30px -15px rgba(15,23,42,.12)}
  .brand{font-size:20px;font-weight:800;letter-spacing:-.02em;color:#0b3e75;margin-bottom:20px}
  .brand span{color:#f26b1d}
  .spinner{width:36px;height:36px;margin:0 auto 18px;border:3px solid #e2e8f0;border-top-color:#0b3e75;border-radius:50%;animation:spin .8s linear infinite}
  .spinner.stopped{animation:none;border-color:#fecaca;border-top-color:#dc2626}
  @keyframes spin{to{transform:rotate(360deg)}}
  h1{font-size:17px;font-weight:700;margin:0 0 8px}
  p{font-size:13px;line-height:1.5;color:#64748b;margin:0}
  .bar{width:100%;height:5px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin-top:16px}
  .bar-fill{width:28%;height:100%;background:linear-gradient(90deg,#0b3e75,#f26b1d);border-radius:999px;transition:width .25s ease}
  .status{margin-top:12px;font-size:12px;color:#0b3e75;font-weight:600}
  .status.err{color:#b91c1c}
  noscript{display:block;margin-top:16px;font-size:13px;color:#b91c1c}
</style>
</head>
<body>
<div class="card">
  <div class="brand">Vibo<span>cnc</span></div>
  <div class="spinner" id="sp"></div>
  <h1>Checking your browser...</h1>
  <p>This automatic security check protects our industrial automation catalog from automated scraping and takes less than a second.</p>
  <div class="bar"><div class="bar-fill" id="bf"></div></div>
  <div class="status" id="st">Verifying browser &amp; computing SHA-256 proof...</div>
  <noscript>Please enable JavaScript and cookies in your browser to continue.</noscript>
</div>
<script>
(function(){
  var ch = ${payloadJson};
  var st = document.getElementById('st');
  var sp = document.getElementById('sp');
  var bf = document.getElementById('bf');
  var prefix = '';
  for (var i = 0; i < ch.difficulty; i++) prefix += '0';
  var enc = new TextEncoder();

  function setProg(pct, msg, isErr){
    if (bf) bf.style.width = pct + '%';
    if (st) {
      st.textContent = msg;
      if (isErr) st.className = 'status err';
    }
    if (isErr && sp) sp.className = 'spinner stopped';
  }

  function toHex(buf){
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
    return s;
  }

  function getGLInfo(){
    try {
      var c = document.createElement('canvas');
      var g = c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!g) return { r: '', v: '' };
      var e = g.getExtension('WEBGL_debug_renderer_info');
      var r = e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER);
      var v = e ? g.getParameter(e.UNMASKED_VENDOR_WEBGL) : g.getParameter(g.VENDOR);
      return {
        r: typeof r === 'string' ? r.slice(0, 96) : '',
        v: typeof v === 'string' ? v.slice(0, 64) : ''
      };
    } catch(err){ return { r: '', v: '' }; }
  }

  function isHB(){
    try {
      if (navigator.webdriver || /HeadlessChrome|PhantomJS/i.test(navigator.userAgent || '')) return true;
      if (window.__playwright || window.__pw_manual || window.__pwInitScripts || window.__puppeteer || window._phantom || window.callPhantom || window.__nightmare || window.domAutomation || window.domAutomationController || window.callSelenium || window._Selenium_IDE_Recorder) return true;
      var keys = Object.getOwnPropertyNames(window);
      for (var i = 0; i < keys.length; i++) {
        if (/^(?:cdc_|__webdriver|__driver_|__selenium_|__fxdriver_)/i.test(keys[i])) return true;
      }
      if (document && document.$cdc_asdjflasutopfhvcZLmcfl_) return true;
      return false;
    } catch(err){ return false; }
  }

  function checkBadge(){
    return new Promise(function(resolve){
      var done = false;
      try {
        var img = new Image();
        var timer = setTimeout(function(){ if (!done){ done = true; resolve(0); } }, 2200);
        img.onload = function(){ if (!done){ done = true; clearTimeout(timer); resolve(img.naturalWidth > 0 ? 1 : 0); } };
        img.onerror = function(){ if (!done){ done = true; clearTimeout(timer); resolve(0); } };
        img.src = '/api/v1/public/shield/badge?n=' + encodeURIComponent(ch.nonce);
      } catch(e){ if (!done){ done = true; resolve(0); } }
    });
  }

  function checkNotifTrap(){
    return new Promise(function(resolve){
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'denied' && navigator.permissions && typeof navigator.permissions.query === 'function') {
          var timer = setTimeout(function(){ resolve(0); }, 400);
          navigator.permissions.query({ name: 'notifications' }).then(function(res){
            clearTimeout(timer);
            resolve(res && res.state === 'prompt' ? 1 : 0);
          }).catch(function(){ clearTimeout(timer); resolve(0); });
          return;
        }
      } catch(e){}
      resolve(0);
    });
  }

  function waitFrames(){
    return new Promise(function(resolve){
      if (typeof window.requestAnimationFrame !== 'function') { setTimeout(resolve, 120); return; }
      window.requestAnimationFrame(function(){ window.requestAnimationFrame(resolve); });
    });
  }

  function getTZ(){
    try {
      return (Intl.DateTimeFormat().resolvedOptions().timeZone || '').slice(0, 64);
    } catch(e){ return ''; }
  }

  function getPointerMask(){
    try {
      var m = 0;
      if (window.matchMedia && window.matchMedia('(any-pointer: fine)').matches) m |= 1;
      if (window.matchMedia && window.matchMedia('(any-hover: hover)').matches) m |= 2;
      return m;
    } catch(e){ return 3; }
  }

  async function solve(){
    if (!window.crypto || !window.crypto.subtle) {
      setProg(100, 'Modern browser with WebCrypto required.', true);
      return;
    }
    var t0 = Date.now();
    var badgeP = checkBadge();
    var notifP = checkNotifTrap();
    var framesP = waitFrames();
    var counter = 0;
    var batch = 1000;
    while (counter < 4000000) {
      var tasks = [];
      var start = counter;
      for (var i = 0; i < batch; i++) {
        tasks.push(window.crypto.subtle.digest('SHA-256', enc.encode(ch.nonce + ':' + (start + i))));
      }
      var hashes = await Promise.all(tasks);
      for (var j = 0; j < hashes.length; j++) {
        if (toHex(hashes[j]).startsWith(prefix)) {
          var solved = String(start + j);
          setProg(75, 'Validating browser integrity...', false);
          var extRef = 0;
          try {
            if (document.referrer && document.referrer.indexOf(window.location.host) === -1) {
              extRef = 1;
              sessionStorage.setItem('vc_pow_ref', document.referrer.slice(0, 1000));
            }
          } catch(e){}
          var imgOk = await badgeP;
          var notifTrap = await notifP;
          await framesP;
          var glInfo = getGLInfo();
          var res = await fetch('/api/v1/public/shield/verify', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              nonce: ch.nonce,
              ts: ch.ts,
              difficulty: ch.difficulty,
              sig: ch.sig,
              counter: solved,
              sw: Math.round((window.screen && window.screen.width) || 0),
              sh: Math.round((window.screen && window.screen.height) || 0),
              aw: Math.round((window.screen && window.screen.availWidth) || 0),
              ah: Math.round((window.screen && window.screen.availHeight) || 0),
              iw: Math.round(window.innerWidth || 0),
              ih: Math.round(window.innerHeight || 0),
              ow: Math.round(window.outerWidth || 0),
              oh: Math.round(window.outerHeight || 0),
              dpr: Number(window.devicePixelRatio || 1),
              hc: Number(navigator.hardwareConcurrency || 0),
              dm: Number(navigator.deviceMemory || 0),
              tz: getTZ(),
              pl: navigator.plugins ? navigator.plugins.length : -1,
              lg: navigator.languages ? navigator.languages.length : 0,
              pf: String(navigator.platform || '').slice(0, 48),
              gl: glInfo.r,
              glv: glInfo.v,
              np: notifTrap,
              fp: getPointerMask(),
              chr: typeof window.chrome === 'object' && window.chrome !== null ? 1 : 0,
              img: imgOk,
              ms: Math.max(0, Date.now() - t0),
              ext_ref: extRef,
              wd: Boolean(navigator.webdriver),
              hb: isHB()
            })
          });
          if (res.ok) {
            setProg(100, 'Verified! Redirecting...', false);
            try { sessionStorage.setItem('vibocnc_shield_ok', String(Date.now())); } catch(e){}
            var remain = Math.max(0, 320 - (Date.now() - t0));
            setTimeout(function(){ window.location.reload(); }, remain);
            return;
          }
          if (res.status === 403) {
            setProg(100, 'Security verification failed. Automated access is blocked.', true);
            return;
          }
          setProg(50, 'Verification expired, retrying...', false);
          setTimeout(function(){ window.location.reload(); }, 400);
          return;
        }
      }
      counter += batch;
      await new Promise(function(r){ setTimeout(r, 0); });
    }
    setProg(100, 'Could not complete check. Please refresh.', true);
  }
  solve().catch(function(){ setProg(100, 'Verification error. Please refresh.', true); });
})();
</script>
</body>
</html>`;
}
