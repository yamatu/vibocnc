import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  DEFAULT_PUBLIC_LOCALE,
  PUBLIC_LOCALE_COOKIE,
  PUBLIC_LOCALE_SELECTION_PARAM,
  getLocaleFromPathname,
  isPublicLocale,
  isLocalizablePublicPath,
  localizePublicPath,
  stripLocaleFromPathname,
} from '@/lib/i18n/config';
import { PUBLIC_CONTENT_SIGNAL_POLICY } from '@/lib/robots';
import { hasTranslationForLocale } from '@/lib/i18n/content';
import { toProductPathId } from '@/lib/utils';
import type { Product } from '@/types';
import {
  SHIELD_COOKIE_NAME,
  SHIELD_HONEYPOT_PATH,
  SHIELD_INTERNAL_HEADER,
  getInternalSSRToken,
  isPrivateOrInternalIP,
  renderPowChallengeHtml,
  verifyShieldCookieEdge,
  type ShieldPowChallenge,
} from '@/lib/bot-shield';

// Define protected routes
const protectedRoutes = ['/admin'];
const authRoutes = ['/admin/login', '/admin/forgot-password'];

function saveLocalePreference(response: NextResponse, request: NextRequest, locale: string): void {
  response.cookies.set(PUBLIC_LOCALE_COOKIE, locale, {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
    secure: request.nextUrl.protocol === 'https:',
  });
}

function preventLocaleRedirectCaching(response: NextResponse): void {
  response.headers.set('Cache-Control', 'private, no-store, no-cache, max-age=0, must-revalidate');
  response.headers.set('Pragma', 'no-cache');
  response.headers.set('Vary', 'Accept-Language, Cookie');
}

function getBackendBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://backend:8080').replace(/\/+$/, '');
}

function getRequestHostname(request: NextRequest): string {
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0].trim();
  const incomingHost = forwardedHost || request.headers.get('host') || request.nextUrl.host;
  try {
    return new URL(`http://${incomingHost}`).hostname.toLowerCase();
  } catch {
    return request.nextUrl.hostname.toLowerCase();
  }
}

function getCanonicalHostname(): string {
  const configured = process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://vibocnc.com';
  try {
    return new URL(configured).hostname.toLowerCase();
  } catch {
    return 'vibocnc.com';
  }
}

// decodeJwtExpiryMs reads the exp claim without verifying the signature —
// verification stays on the backend; this only improves routing so an
// expired cookie is treated as "not logged in" instead of bouncing the user
// between the login page and a 401-storming admin page.
function decodeJwtExpiryMs(token: string): number | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(normalized));
    return typeof claims.exp === 'number' ? claims.exp * 1000 : null;
  } catch {
    return null;
  }
}

function isAdminTokenUsable(token: string | undefined): boolean {
  if (!token) return false;
  const expiry = decodeJwtExpiryMs(token);
  // Unparseable tokens are treated as expired so the user reaches the login form.
  if (expiry === null) return false;
  return expiry > Date.now();
}

// The admin UI mirrors the session into two JS-readable cookies
// (`auth_session` / `auth_token_expires`, set from src/lib/api.ts on login and
// refresh) so client-side guards can decide what to render. This replicates
// authUtils.isAuthenticated() on the server: when it returns false while the
// HttpOnly admin_token is still usable, the two layers disagree about being
// logged in — the exact mismatch that bounces the browser between /admin and
// /admin/login forever, so treat it as a broken half-session.
function hasClientAdminSession(request: NextRequest): boolean {
  const expiresRaw = request.cookies.get('auth_token_expires')?.value;
  if (expiresRaw) {
    let expiresValue = expiresRaw;
    try {
      expiresValue = decodeURIComponent(expiresRaw);
    } catch {
      // Keep the raw value; Date.parse below decides.
    }
    const expiresAt = Date.parse(expiresValue);
    if (!Number.isNaN(expiresAt)) return expiresAt > Date.now();
  }
  return request.cookies.get('auth_session')?.value === '1';
}

const INTERNAL_PREVIEW_REWRITE_HEADER = 'x-vibocnc-preview-rewrite';
const HOMEPAGE_PREVIEW_PATH = '/homepage-preview';
const PAGE_PREVIEW_PATH = '/page-preview';
// Pages edited in the admin homepage editor (see lib/page-content.ts).
const EDITABLE_PAGE_PATHS = new Set(['/about', '/contact']);

// Unprefixed public URLs are mapped to app/[locale] with locale "en" by the
// rewrites in next.config.ts, not here: Next only treats a request as ISR when
// the rewrite is a config rewrite (middleware rewrites always render dynamically).

function getMiddlewareClientIP(request: NextRequest): string {
  const xReal = request.headers.get('x-real-ip')?.trim();
  if (xReal) return xReal;
  const xff = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return xff;
  return '';
}

function shouldEvaluateBotShield(pathname: string, method: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (
    pathname.startsWith('/admin') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/images') ||
    pathname.startsWith('/uploads') ||
    pathname.startsWith('/media-thumb') ||
    pathname.startsWith('/account') ||
    pathname.startsWith('/checkout') ||
    pathname.startsWith('/orders') ||
    pathname.startsWith('/sitemap') ||
    pathname === '/robots.txt' ||
    pathname === '/llms.txt' ||
    pathname === '/merchant-feed.xml' ||
    pathname === '/site.webmanifest' ||
    pathname === '/favicon.ico' ||
    /\.(?:png|jpg|jpeg|webp|svg|ico|css|js|woff2?|txt|xml|json)$/i.test(pathname)
  ) {
    return false;
  }
  return true;
}

export async function middleware(request: NextRequest) {
  const rawPathname = request.nextUrl.pathname;
  // Defensive: never re-process the preview URL this middleware rewrote.
  if (request.headers.get(INTERNAL_PREVIEW_REWRITE_HEADER) === '1' && (rawPathname.endsWith(HOMEPAGE_PREVIEW_PATH) || rawPathname.includes(`${PAGE_PREVIEW_PATH}/`))) {
    return NextResponse.next();
  }
  if (rawPathname === '/en' || rawPathname.startsWith('/en/')) {
    const url = request.nextUrl.clone();
    url.pathname = rawPathname.slice(3) || '/';
    return NextResponse.redirect(url, 308);
  }
  const pathLocale = getLocaleFromPathname(rawPathname);
  const pathname = stripLocaleFromPathname(rawPathname);
  const locale = pathLocale || DEFAULT_PUBLIC_LOCALE;

  // The preview route is uncached; only reachable via `/?admin_preview=1`.
  if (pathname === PAGE_PREVIEW_PATH || pathname.startsWith(`${PAGE_PREVIEW_PATH}/`)) {
    const url = request.nextUrl.clone();
    const target = pathname.slice(PAGE_PREVIEW_PATH.length) || '/';
    url.pathname = localizePublicPath(EDITABLE_PAGE_PATHS.has(target) ? target : '/', locale);
    return NextResponse.redirect(url, 307);
  }
  if (pathname === HOMEPAGE_PREVIEW_PATH || pathname.startsWith(`${HOMEPAGE_PREVIEW_PATH}/`)) {
    const url = request.nextUrl.clone();
    url.pathname = localizePublicPath('/', locale);
    return NextResponse.redirect(url, 307);
  }
  // The admin session JWT lives in an HttpOnly cookie. Next middleware runs on
  // the server and can still read it, so route protection keeps working even
  // though client-side JavaScript can no longer see the token.
  const rawToken = request.cookies.get('admin_token')?.value;
  const token = isAdminTokenUsable(rawToken) ? rawToken : undefined;

  const requestedLocale = request.nextUrl.searchParams.get(PUBLIC_LOCALE_SELECTION_PARAM);
  if (isPublicLocale(requestedLocale) && isLocalizablePublicPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = localizePublicPath(pathname, requestedLocale);
    url.searchParams.delete(PUBLIC_LOCALE_SELECTION_PARAM);
    const response = NextResponse.redirect(url, 307);
    saveLocalePreference(response, request, requestedLocale);
    preventLocaleRedirectCaching(response);
    return response;
  }

  if (pathLocale && !isLocalizablePublicPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = pathname;
    return NextResponse.redirect(url, 308);
  }


  // Unprefixed public routes always serve the canonical English storefront.
  // Visitors who prefer another UI language switch explicitly via the header
  // or mobile language selector (`?site_locale=<locale>` or `/<locale>/...`).

  const requestHostname = getRequestHostname(request);
  const canonicalHostname = getCanonicalHostname();
  const alternateHostname = canonicalHostname.startsWith('www.')
    ? canonicalHostname.slice(4)
    : `www.${canonicalHostname}`;
  if (requestHostname === alternateHostname) {
    const canonicalUrl = request.nextUrl.clone();
    canonicalUrl.protocol = 'https';
    canonicalUrl.hostname = canonicalHostname;
    canonicalUrl.port = '';
    return NextResponse.redirect(canonicalUrl, 301);
  }

  const indexNowKeyMatch = pathname.match(/^\/([A-Za-z0-9_-]{8,128})\.txt$/);
  if (indexNowKeyMatch) {
    const requestedKey = indexNowKeyMatch[1];
    try {
      const res = await fetch(`${getBackendBaseUrl()}/api/v1/public/indexnow/key`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        return new NextResponse('Not Found', {
          status: 404,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'Pragma': 'no-cache',
            'Expires': '0',
          },
        });
      }

      const json = await res.json();
      const configuredKey = String(json?.data?.key || '').trim();
      if (!configuredKey || configuredKey !== requestedKey) {
        return new NextResponse('Not Found', {
          status: 404,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'Pragma': 'no-cache',
            'Expires': '0',
          },
        });
      }

      return new NextResponse(configuredKey, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0',
        },
      });
    } catch {
      return new NextResponse('Not Found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0',
        },
      });
    }
  }

  // Redirect legacy product sitemap URLs:
  // /sitemap-products-1.xml -> /sitemap-products/1.xml
  const legacySitemapMatch = pathname.match(/^\/sitemap-products-(\d+)\.xml$/);
  if (legacySitemapMatch) {
    const url = request.nextUrl.clone();
    url.pathname = `/sitemap-products/${legacySitemapMatch[1]}.xml`;
    return NextResponse.redirect(url, 301);
  }

  // Serve /sitemap-products/:page.xml by rewriting to an internal route
  // /sitemap-products/1.xml -> /sitemap-products/1 (keeps .xml in the URL)
  const productsSitemapMatch = pathname.match(/^\/sitemap-products\/(\d+)\.xml$/);
  if (productsSitemapMatch) {
    const url = request.nextUrl.clone();
    url.pathname = `/sitemap-products/${productsSitemapMatch[1]}`;
    return NextResponse.rewrite(url);
  }

  // Resolve untranslated product redirects before page rendering. Cold ISR
  // redirects in Next 15 can send duplicate Location headers on the first visit.
  if (pathLocale && pathLocale !== DEFAULT_PUBLIC_LOCALE && /^\/products\/[^/]+$/.test(pathname)) {
    try {
      const slug = decodeURIComponent(pathname.slice('/products/'.length));
      const sku = slug.trim().replace(/^fanuc[\-\s]*/i, '').replace(/[\/\\]+/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-').toUpperCase();
      const query = new URLSearchParams({ sku });
      const productResponse = await fetch(`${getBackendBaseUrl()}/api/v1/public/products/sku?${query}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      if (productResponse.ok) {
        const payload = await productResponse.json() as { success?: boolean; data?: Product };
        const product = payload.success ? payload.data : undefined;
        if (product && !hasTranslationForLocale(product.translations, pathLocale)) {
          const target = request.nextUrl.clone();
          target.pathname = `/products/${toProductPathId(product.sku)}`;
          return NextResponse.redirect(target, 308);
        }
      } else if (productResponse.status !== 404) {
        return new NextResponse('Product temporarily unavailable', {
          status: 503,
          headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' },
        });
      }
    } catch {
      return new NextResponse('Product temporarily unavailable', {
        status: 503,
        headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' },
      });
    }
  }

  // Handle product URL redirects for SEO-friendly URLs
  // Redirect old format /products/[sku] to new format /products/[sku]-[slug]
  if (pathname.match(/^\/products\/[A-Z0-9][A-Z0-9\-._]*$/i) && !pathname.includes('-')) {
    // This looks like an old SKU-only URL, but we need to check if it exists first
    // For now, let the route handler deal with it to avoid complexity here
  }

  // Canonicalize legacy FANUC-prefixed product URLs to the shared product slug rule.
  if (/^\/products\/FANUC-/i.test(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = localizePublicPath(pathname.replace(/^\/products\/FANUC-/i, '/products/'), locale);
    return NextResponse.redirect(url, 301);
  }

  // Check if the current path is a protected route
  const isProtectedRoute = protectedRoutes.some(route =>
    pathname.startsWith(route) && !authRoutes.some(authRoute => pathname.startsWith(authRoute))
  );

  // Check if the current path is an auth route
  const isAuthRoute = authRoutes.some(route => pathname.startsWith(route));

  // Broken half-session: the HttpOnly admin_token is still usable but the
  // JS-visible mirror is gone/expired, so the client treats the visit as
  // "logged out" while this middleware keeps treating it as "logged in".
  // That mismatch ping-pongs the browser between /admin and /admin/login —
  // normalise it below by clearing the stale cookies instead of bouncing.
  const isBrokenAdminSession = Boolean(token) && !hasClientAdminSession(request);

  // If accessing a protected route without a usable token — or in the broken
  // half-session state — redirect to login and drop the stale cookies so the
  // login page is reachable immediately.
  if (isProtectedRoute && (!token || isBrokenAdminSession)) {
    const loginUrl = new URL('/admin/login', request.url);
    loginUrl.searchParams.set('redirect', pathname);
    const redirectResponse = NextResponse.redirect(loginUrl);
    if (rawToken) {
      redirectResponse.cookies.delete('admin_token');
      redirectResponse.cookies.delete('auth_session');
      redirectResponse.cookies.delete('auth_token_expires');
    }
    return redirectResponse;
  }

  // If accessing auth route with a token and an agreeing client session,
  // redirect to admin dashboard. In the broken half-session case fall through
  // instead so the login page renders (stale cookies are cleared below).
  if (isAuthRoute && token && !isBrokenAdminSession) {
    return NextResponse.redirect(new URL('/admin', request.url));
  }

  // Pure-code Honeypot Trap (explicitly Disallowed in robots.txt; real SEO/GEO bots never visit)
  if (pathname === SHIELD_HONEYPOT_PATH || pathname.startsWith(`${SHIELD_HONEYPOT_PATH}/`)) {
    const trapIP = getMiddlewareClientIP(request);
    const trapUA = request.headers.get('user-agent') || '';
    try {
      const internalToken = await getInternalSSRToken();
      await fetch(`${getBackendBaseUrl()}/api/v1/public/shield/trap?path=${encodeURIComponent(rawPathname)}`, {
        method: 'GET',
        headers: {
          [SHIELD_INTERNAL_HEADER]: internalToken,
          'X-Real-IP': trapIP,
          'X-Forwarded-For': trapIP,
          'User-Agent': trapUA,
        },
        signal: AbortSignal.timeout(1000),
        cache: 'no-store',
      });
    } catch {
      // ignore trap reporting errors
    }
    return new NextResponse('Forbidden', {
      status: 403,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'private, no-store, max-age=0',
        'X-Robots-Tag': 'noindex, nofollow, noarchive',
      },
    });
  }

  const isHomepagePreview = pathname === '/' && request.nextUrl.searchParams.get('admin_preview') === '1';
  const isAdminPreviewReq = request.nextUrl.searchParams.get('admin_preview') === '1';

  // Pure-code Anti-Crawler Shield (Zero Cloudflare WAF dependency):
  // - Verified cookie passes locally in <0.1ms with zero backend round-trip (preserves ISR HIT).
  // - Unverified requests check official SEO/AI GEO CIDRs + FCrDNS, block spoofed bots (403),
  //   and issue invisible SHA-256 PoW challenges to suspicious/proxy-pool scrapers.
  if (!isAdminPreviewReq && shouldEvaluateBotShield(pathname, request.method)) {
    const clientIP = getMiddlewareClientIP(request);
    const ua = request.headers.get('user-agent') || '';
    if (clientIP && !isPrivateOrInternalIP(clientIP)) {
      const shieldCookie = request.cookies.get(SHIELD_COOKIE_NAME)?.value;
      const referer = request.headers.get('referer') || '';
      const rawPageParam = Number.parseInt(request.nextUrl.searchParams.get('page') || '0', 10);
      const isColdDeepPage =
        Number.isFinite(rawPageParam) &&
        rawPageParam >= 25 &&
        !referer.toLowerCase().includes(canonicalHostname);
      const cookieValid = isColdDeepPage
        ? false
        : await verifyShieldCookieEdge(shieldCookie, clientIP, ua);
      if (!cookieValid) {
        const isRSC = request.headers.get('rsc') === '1' || request.headers.has('next-router-prefetch');
        try {
          const internalToken = await getInternalSSRToken();
          const evalRes = await fetch(`${getBackendBaseUrl()}/api/v1/internal/shield/evaluate`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              [SHIELD_INTERNAL_HEADER]: internalToken,
            },
            body: JSON.stringify({
              ip: clientIP,
              ua,
              path: pathname,
              query: request.nextUrl.search.replace(/^\?/, ''),
              referer,
              sec_fetch_mode: request.headers.get('sec-fetch-mode') || '',
              sec_fetch_site: request.headers.get('sec-fetch-site') || '',
              sec_ch_ua: request.headers.get('sec-ch-ua') || '',
              accept_language: request.headers.get('accept-language') || '',
              shield_cookie: shieldCookie || '',
              is_rsc: isRSC,
            }),
            signal: AbortSignal.timeout(1200),
            cache: 'no-store',
          });
          if (evalRes.ok) {
            const payload = (await evalRes.json()) as {
              success?: boolean;
              data?: { action?: string; reason?: string; challenge?: ShieldPowChallenge };
            };
            const action = payload?.data?.action;
            if (action === 'block_fake_bot' || action === 'block_banned') {
              return new NextResponse('Forbidden', {
                status: 403,
                headers: {
                  'Content-Type': 'text/plain; charset=utf-8',
                  'Cache-Control': 'private, no-store, max-age=0',
                  'X-Robots-Tag': 'noindex, nofollow, noarchive',
                },
              });
            }
            if (action === 'challenge_pow' && payload?.data?.challenge) {
              if (isRSC) {
                return NextResponse.json(
                  { success: false, error: 'shield_verification_required' },
                  {
                    status: 429,
                    headers: {
                      'Cache-Control': 'private, no-store, max-age=0',
                      'Retry-After': '2',
                      'X-Robots-Tag': 'noindex, nofollow, noarchive',
                    },
                  },
                );
              }
              return new NextResponse(renderPowChallengeHtml(payload.data.challenge), {
                status: 429,
                headers: {
                  'Content-Type': 'text/html; charset=utf-8',
                  'Cache-Control': 'private, no-store, no-cache, max-age=0, must-revalidate',
                  'Retry-After': '2',
                  'X-Robots-Tag': 'noindex, nofollow, noarchive',
                },
              });
            }
          }
        } catch {
          // Fail open on transient backend/timeout error so real visitors & SEO are never disrupted.
        }
      }
    }
  }
  const editablePagePreview = request.nextUrl.searchParams.get('admin_preview') === '1' && EDITABLE_PAGE_PATHS.has(pathname) ? pathname : null;
  let response: NextResponse;
  if (isHomepagePreview || editablePagePreview) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(INTERNAL_PREVIEW_REWRITE_HEADER, '1');
    const url = request.nextUrl.clone();
    url.pathname = editablePagePreview
      ? `/${locale}${PAGE_PREVIEW_PATH}${editablePagePreview}`
      : `/${locale}${HOMEPAGE_PREVIEW_PATH}`;
    response = NextResponse.rewrite(url, { request: { headers: requestHeaders } });
  } else {
    response = NextResponse.next();
  }

  // The broken half-session reached the login page: clear the stale HttpOnly
  // cookie on this response so the next login starts from a clean slate.
  if (isAuthRoute && isBrokenAdminSession) {
    response.cookies.delete('admin_token');
    response.cookies.delete('auth_session');
    response.cookies.delete('auth_token_expires');
  }

  // Explicit language selection is persisted by useLocaleNavigation and the
  // site_locale redirect above. Plain locale URL requests do not need Set-Cookie;
  // keeping them cookie-free allows shared CDN caching.

  // Do not vary cache policy by user agent. Serving the same cacheable HTML to
  // users and crawlers keeps rendering fast and avoids crawler-only behavior.

  // Add security headers
  // Allow the public homepage to render inside the same-origin admin preview.
  response.headers.set('X-Frame-Options', 'SAMEORIGIN');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  response.headers.set(
    'Content-Security-Policy',
    "base-uri 'self'; frame-ancestors 'self'; object-src 'none'"
  );

  // Order lookups can contain customer data and must never enter a search index.
  if (pathname.startsWith('/orders/track/')) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
  }

  if (
    pathname.startsWith('/admin') ||
    pathname.startsWith('/account') ||
    pathname.startsWith('/checkout') ||
    pathname === '/register' ||
    pathname === '/forgot-password'
  ) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
  }

  if (isHomepagePreview || request.nextUrl.searchParams.get('admin_preview') === '1') {
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }

  if (isLocalizablePublicPath(pathname) && !response.headers.has('X-Robots-Tag')) {
    response.headers.set('Content-Signal', PUBLIC_CONTENT_SIGNAL_POLICY);
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - api (API routes)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder
     */
    '/((?!api|_next/static|_next/image|favicon.ico|public).*)',
  ],
};
