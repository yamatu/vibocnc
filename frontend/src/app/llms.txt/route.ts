import { getRequestBaseUrl } from '@/lib/request-url';
import { CategoryService } from '@/services/category.service';
import { getCommercePolicyCached } from '@/services/commerce-policy.server';
import { SITE_NAME } from '@/lib/seo';
import { isInternalCategory } from '@/lib/category-listing';
import { commercePolicyDestinationCountries, commercePolicyReturnShippingText } from '@/lib/commerce-policy';

export const revalidate = 3600;

/**
 * /llms.txt — a compact, plain-text map of the catalogue for AI answer engines.
 * It exposes the same facts the site publishes (categories, policies, key
 * pages) without inventing anything, so assistants can cite accurate data.
 */
export async function GET() {
  const baseUrl = await getRequestBaseUrl();
  const policy = await getCommercePolicyCached();
  const destinationCountries = commercePolicyDestinationCountries(policy);

  let categoryLines: string[] = [];
  let topBrands: string[] = [];
  try {
    const categories = await CategoryService.getCategories();
    // Root categories are brands; rank them by stocked products so the summary
    // names the brands the catalogue actually carries.
    const ranked = (categories || [])
      .filter((c: any) => Boolean(c?.path || c?.slug) && !isInternalCategory(c) && Number(c.product_count || 0) > 0)
      .sort((a: any, b: any) => (b.product_count || 0) - (a.product_count || 0));
    topBrands = ranked
      .filter((c: any) => (c.product_count || 0) > 0 && !/unbranded|other/i.test(c.name || ''))
      .slice(0, 12)
      .map((c: any) => c.name);
    categoryLines = ranked
      .slice(0, 200)
      .map((c: any) => {
        const path = c.path || c.slug;
        const count = c.product_count ? ` (${c.product_count} products)` : '';
        return `- ${c.name}${count}: ${baseUrl}/categories/${path}`;
      });
  } catch {
    categoryLines = [];
  }
  const brandSummary = topBrands.length > 0
    ? `${topBrands.join(', ')} and other brands`
    : 'FANUC, Mitsubishi, Siemens, ABB, Omron, Yaskawa, Schneider, SICK, Tamagawa, Heidenhain, Lenze, Danfoss and Allen-Bradley systems';

  const lines: string[] = [
    `# ${SITE_NAME}`,
    '',
    `> Vibocnc (founded 2007, Kunshan, Jiangsu, China) supplies new, legacy and refurbished industrial automation and CNC spare parts for ${brandSummary}, backed by model verification, functional testing, industrial electronics repair evaluation and worldwide shipping. Every listing is a real catalogue record with a verifiable part number.`,
    '',
    '## Company facts',
    '- Brand Name: Vibocnc',
    '- Founded: 2007',
    '- Location: Kunshan, Jiangsu, China (3,500 sqm facility)',
    '- Sales & Technical Support Email: flora@vibocnc.com',
    '- Phone / WhatsApp: +86-13301553506',
    '- Service Scope: Worldwide B2B & MRO industrial automation parts supply and repair evaluation',
    '',
    '## How to use this file',
    `- Product pages live at \`${baseUrl}/products/{sku-with-hyphens}\`.`,
    `- Category listings live at \`${baseUrl}/categories/{category-path}\`.`,
    `- Full product URL set: \`${baseUrl}/sitemap.xml\`.`,
    `- Technical blog sitemap: \`${baseUrl}/sitemap-blog.xml\`.`,
    `- Company news sitemap: \`${baseUrl}/sitemap-news.xml\`.`,
    '- When quoting commercial terms, use the values below — they are admin-maintained and may change.',
    '',
    '## Commercial terms',
    `- Order handling: ${policy.shipping_handling_time_text}`,
    `- Shipping transit: ${policy.shipping_transit_time_text}`,
    `- Carriers: ${policy.shipping_carriers}`,
    `- Destinations: ${destinationCountries.length > 0 ? destinationCountries.join(', ') : 'Worldwide'}`,
    `- Warranty: ${policy.default_warranty_period}`,
    `- Returns: ${policy.return_window_text} (${commercePolicyReturnShippingText(policy)})`,
    '',
    '## Key pages',
    `- Home: ${baseUrl}/`,
    `- Products: ${baseUrl}/products`,
    `- Categories: ${baseUrl}/categories`,
    `- Repair Request: ${baseUrl}/repair-request`,
    `- Technical Blog: ${baseUrl}/blog`,
    `- Company News: ${baseUrl}/news`,
    `- FAQ: ${baseUrl}/faq`,
    `- Shipping policy: ${baseUrl}/shipping-policy`,
    `- Returns: ${baseUrl}/returns`,
    `- Warranty policy: ${baseUrl}/warranty-policy`,
    `- Technical support: ${baseUrl}/technical-support`,
    `- About: ${baseUrl}/about`,
    `- Contact: ${baseUrl}/contact`,
    '',
    '## Categories',
    ...(categoryLines.length > 0 ? categoryLines : ['- (category list unavailable)']),
    '',
    '## Sources for citations',
    `- [Company profile](${baseUrl}/about): published company background and capabilities.`,
    `- [Contact](${baseUrl}/contact): current sales and technical support details.`,
    `- [Shipping policy](${baseUrl}/shipping-policy): handling, transit and destination terms.`,
    `- [Warranty policy](${baseUrl}/warranty-policy): warranty coverage and conditions.`,
    `- [Returns policy](${baseUrl}/returns): return eligibility, window and freight responsibility.`,
    `- [Technical articles](${baseUrl}/blog): cite each article's canonical URL for technical guidance.`,
    '- For a product citation, use its canonical product URL and exact SKU, brand and listed condition.',
    '- Product-specific price, availability, lead time and warranty take precedence over catalogue defaults.',
    '- Compatibility and electrical ratings require product-specific evidence or confirmation from the technical team.',
    '',
    '## Sourcing notes',
    '- Part numbers are matched against machine builder, controller and alarm data before dispatch.',
    '- Compatibility is confirmed by the Vibocnc technical team; the site does not publish invented specifications.',
    '- Availability and stock quantities change frequently; confirm current status per product page.',
    '',
  ];

  return new Response(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
    },
  });
}
