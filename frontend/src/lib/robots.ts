export const PUBLIC_CONTENT_SIGNAL_POLICY = 'search=yes, ai-input=yes, ai-train=yes, use=reference';

// Paths that must never be crawled: admin, authentication, account, checkout
// and API endpoints. These routes already send noindex headers, but without a
// robots.txt entry crawlers still spend budget on URLs that can only return a
// private form or a redirect. Assets and product images are untouched.
export const PRIVATE_ROBOTS_PATHS = [
  '/admin',
  '/api/',
  '/account',
  '/cart',
  '/checkout',
  '/login',
  '/register',
  '/forgot-password',
  '/track-order',
  '/orders/track',
  '/internal-catalog-check',
] as const;

// Faceted search & sort query parameters generate infinite duplicate crawl URLs
// without unique search intent. Blocking them focuses Googlebot crawl budget on
// canonical product, category, and technical article pages.
export const CRAWL_TRAP_QUERY_PATTERNS = [
  '/*?search=',
  '/*&search=',
  '/*?sort=',
  '/*&sort=',
  '/*?price_min=',
  '/*?price_max=',
] as const;

export const AI_SEARCH_CRAWLERS = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'PerplexityBot',
  'ClaudeBot',
  'Google-Extended',
] as const;

export function buildRobotsTxt(siteUrl: string): string {
  const site = siteUrl.replace(/\/+$/, '');
  const sharedDisallows = [
    ...PRIVATE_ROBOTS_PATHS.map((path) => `Disallow: ${path}`),
    ...CRAWL_TRAP_QUERY_PATTERNS.map((pattern) => `Disallow: ${pattern}`),
  ];
  const aiBlocks = AI_SEARCH_CRAWLERS.flatMap((bot) => [
    `User-agent: ${bot}`,
    'Allow: /',
    'Allow: /llms.txt',
    ...PRIVATE_ROBOTS_PATHS.map((path) => `Disallow: ${path}`),
    '',
  ]);
  return [
    'User-agent: *',
    'Allow: /',
    ...sharedDisallows,
    '',
    ...aiBlocks,
    `Sitemap: ${site}/sitemap.xml`,
  ].join('\n') + '\n';
}
