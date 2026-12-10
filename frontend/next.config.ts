import path from 'node:path';
import type { NextConfig } from "next";
import { PUBLIC_LOCALES } from './src/lib/i18n/config';

// First path segments that are not English public pages: explicit locale
// prefixes plus admin, API, proxied media and the paged product sitemaps.
const NON_DEFAULT_LOCALE_SEGMENTS = [
  ...PUBLIC_LOCALES.map((locale) => locale.code),
  'admin',
  'api',
  '_next',
  'uploads',
  'media-thumb',
  'images',
  'sitemap-products',
].join('|');

const nextConfig: NextConfig = {
  output: 'standalone',

  // ISR pages and the fetch Data Cache live in a bounded in-memory LRU instead
  // of being written to .next/ on disk forever (see cache-handler.js). Size via
  // NEXT_CACHE_MAX_MB. Next's own memory cache is disabled so entries are not
  // held twice.
  cacheHandler: path.join(__dirname, 'cache-handler.js'),
  cacheMaxMemorySize: 0,
  compress: true,
  generateEtags: true,
  poweredByHeader: false,

  experimental: {
    optimizePackageImports: ['@heroicons/react', 'lucide-react', 'react-icons', '@headlessui/react'],
    // Keep client-side App Router cache warm during storefront browsing so
    // switching back and forth between visited catalog/article pages is 0ms.
    staleTimes: {
      dynamic: 30,
      static: 180,
    },
    // inlineCss was turned off: it repeated ~205 KB of CSS inside every HTML
    // response (500k+ product pages), which browsers and crawlers cannot cache.
  },

  // Resolve metadata before streaming for every user agent, so <title>,
  // description, canonical and robots always land inside <head>. Without this,
  // uncached renders streamed them into <body> for non-listed crawlers.
  htmlLimitedBots: /.*/,

  // Silence workspace root inference warning when monorepo-like structure exists
  outputFileTracingRoot: path.join(__dirname, '..'),

  // 确保环境变量正确注入
  env: {
    NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  },

  // API 重写配置，开发环境代理到后端
  async rewrites() {
    const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8080';

    return {
      beforeFiles: [
        {
          source: '/:indexnowKey([A-Za-z0-9_-]{8,128}).txt',
          destination: '/api/indexnow-key?key=:indexnowKey',
        },
      ],
      afterFiles: [
        // Serve /sitemap-products/:page.xml from an internal route without the ".xml" segment.
        // This avoids Next route segment edge cases and keeps the public URL stable.
        {
          source: '/sitemap-products/:page.xml',
          destination: '/sitemap-products/:page',
        },
        // When you run without an external Nginx (directly hitting Next on :3000),
        // proxy /uploads/* to the backend so uploaded images keep working.
        {
          source: '/uploads/:path*',
          destination: `${apiBase}/uploads/:path*`,
        },
        {
          source: '/media-thumb/:path*',
          destination: `${apiBase}/media-thumb/:path*`,
        },
        {
          source: '/api/:path*',
          destination: `${apiBase}/api/:path*`,
        },
        // Unprefixed public URLs are the English pages under app/[locale].
        // afterFiles runs after static routes and public/ files have been
        // matched, so /robots.txt, /sitemap.xml, favicons etc. are untouched.
        // This must be a config rewrite: Next only serves ISR for rewrites it
        // can replay itself; middleware rewrites always render dynamically.
        { source: '/', destination: '/en' },
        {
          source: `/:first((?!(?:${NON_DEFAULT_LOCALE_SEGMENTS})(?:/|$))[^/]+)/:rest*`,
          destination: '/en/:first/:rest*',
        },
      ],
    };
  },

  eslint: {
    // Lint failures are still surfaced by `npm run lint` in CI/local runs, but
    // a lint error should not silently ship an unbuildable bundle. Keep the
    // build strict unless explicitly opted out.
    ignoreDuringBuilds: process.env.NEXT_IGNORE_LINT_ERRORS === 'true',
  },
  typescript: {
    // Type errors must fail the build: `ignoreBuildErrors` previously let
    // type-broken code reach production. `npx tsc --noEmit` is clean, so this
    // is safe to enforce.
    ignoreBuildErrors: process.env.NEXT_IGNORE_TS_ERRORS === 'true',
  },

  async headers() {
    return [
      {
        source: '/:indexnowKey([A-Za-z0-9_-]{8,128}).txt',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, proxy-revalidate' },
          { key: 'Pragma', value: 'no-cache' },
          { key: 'Expires', value: '0' },
        ],
      },
      // SEO-friendly caching for static assets
      {
        source: '/images/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      // Public pages and sitemap handlers declare their own revalidation and
      // Cache-Control policy. Defining them again here creates duplicate cache
      // headers, which makes CDN behaviour inconsistent.
    ];
  },

  images: {
    deviceSizes: [640, 750, 828, 1080, 1200],
    imageSizes: [64, 128, 256, 384],
    // Cache generated responsive variants so the Hero LCP is not reprocessed
    // on every deployment request or repeat crawl.
    minimumCacheTTL: 2592000,
    // Only hosts that are genuinely used are allowed. `remotePatterns` is an
    // allowlist for the image optimizer, so every extra entry is an SSRF-ish
    // surface plus wasted optimizer cache space.
    remotePatterns: [
      { protocol: 'https', hostname: 'dz.yamatu.xyz' },
      // Development-only origins (local backend uploads, throwaway placeholders).
      ...(process.env.NODE_ENV === 'production'
        ? []
        : [
            { protocol: 'https' as const, hostname: 'localhost' },
            { protocol: 'http' as const, hostname: 'localhost' },
            { protocol: 'http' as const, hostname: '127.0.0.1' },
          ]),
    ],
  },
};

export default nextConfig;
