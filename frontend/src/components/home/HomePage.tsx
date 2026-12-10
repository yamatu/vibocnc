import { Fragment, Suspense, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import PublicLayout from '@/components/layout/PublicLayout';
import HeroSection from '@/components/home/HeroSection';
import FeaturedProducts from '@/components/home/FeaturedProducts';
import CompanyStats from '@/components/home/CompanyStats';
import WorkshopSection from '@/components/home/WorkshopSection';
import ServicesSection from '@/components/home/ServicesSection';
import SimpleContentSection from '@/components/home/SimpleContentSection';
import BrandsSection from '@/components/home/BrandsSection';
import BrandCarousel from '@/components/home/BrandCarousel';
import TemplateSection from '@/components/home/TemplateSection';
const PreviewBridge = dynamic(() => import('@/components/admin/homepage/PreviewBridge'));
import { toTemplateModel } from '@/lib/section-templates';
import { applyHomepageDrafts } from '@/lib/homepage-drafts.server';
import RepairCapabilitiesSection from '@/components/home/RepairCapabilitiesSection';
import HomeBlogSection from '@/components/home/HomeBlogSection';
import HomeBrandAuthoritySection, { HOMEPAGE_BRAND_FAQS } from '@/components/home/HomeBrandAuthoritySection';
import { generateWebsiteSchema } from '@/lib/structured-data';
import type { Article, HomepageContent } from '@/types';
import { getSiteUrl } from '@/lib/url';
import { DEFAULT_HERO_DATA } from '@/lib/homepage-defaults';
import { EDITABLE_PAGE_SECTION_KEYS } from '@/lib/page-content';
import { getPublicSocialMediaSettings } from '@/services/social-media.server';
import { translatePublicMessage } from '@/lib/i18n/messages';
import { getLocaleConfig, localizePublicPath, type PublicLocale } from '@/lib/i18n/config';
import { localizeArticleOrDefault } from '@/lib/i18n/content';
import { getHomepageFeaturedArticles, getHomepageFeaturedProducts } from '@/services/homepage.server';
import { toSlimListingProduct } from '@/lib/category-listing';
const HomepagePreviewMarker = dynamic(() => import('@/components/admin/homepage/HomepagePreviewMarker'));

const HOME_TITLE = 'Vibocnc | Industrial Automation Parts & CNC Spares';
const HOME_DESCRIPTION =
  'Vibocnc supplies current, legacy and obsolete industrial automation parts and CNC spares across 20+ brands, with inspection, repair and worldwide shipping.';

export function getHomeTitle(locale: string): string {
  if (locale === 'en') return HOME_TITLE;
  const localizedTitle = translatePublicMessage(locale as Parameters<typeof translatePublicMessage>[0], 'home.hero.title');
  return /\bvibocnc\b/i.test(localizedTitle) ? localizedTitle : `Vibocnc | ${localizedTitle}`;
}

export function getHomeDescription(locale: string): string {
  return locale === 'en'
    ? HOME_DESCRIPTION
    : translatePublicMessage(locale as Parameters<typeof translatePublicMessage>[0], 'home.hero.description');
}

const PRIMARY_HOME_SECTIONS: Array<{ key: string; defaultSort: number }> = [
  { key: 'hero_section', defaultSort: 10 },
  { key: 'brand_carousel', defaultSort: 15 },
  { key: 'company_stats', defaultSort: 20 },
  { key: 'featured_products', defaultSort: 30 },
  { key: 'brands_section', defaultSort: 40 },
  { key: 'repair_capabilities', defaultSort: 50 },
  { key: 'services_section', defaultSort: 60 },
  { key: 'home_blog', defaultSort: 70 },
  { key: 'workshop_section', defaultSort: 80 },
];

type StructuredContent = Record<string, unknown>;
type HeroSlideRecord = Record<string, unknown> & { image?: unknown };

function compactText(value: string | undefined, max: number): string {
  const text = String(value || '').trim();
  return text.length > max ? `${text.slice(0, max).trimEnd()}...` : text;
}

function isLegacyDisabledBrandsSection(content?: HomepageContent): boolean {
  if (!content || content.section_key !== 'brands_section' || content.is_active !== false) return false;
  const hasText = [content.title, content.subtitle, content.description, content.image_url, content.button_text, content.button_url]
    .some((value) => String(value || '').trim().length > 0);
  const rawData = String(content.data ?? '').trim();
  const hasData = rawData !== '' && rawData !== 'null' && rawData !== '{}';
  // Older deployments shipped a blank, disabled placeholder. Restore only
  // that placeholder so an intentionally configured section can stay hidden.
  return !hasText && !hasData;
}

function compactHomepageArticle(article: Article): Article {
  return {
    id: article.id,
    title: article.title,
    slug: article.slug,
    summary: compactText(article.summary || article.meta_description, 240),
    content: '',
    content_type: article.content_type,
    custom_path: article.custom_path,
    public_path: article.public_path,
    featured_image: article.featured_image,
    image_urls: [],
    is_published: article.is_published,
    is_featured: article.is_featured,
    meta_title: article.meta_title,
    meta_description: compactText(article.meta_description, 180),
    meta_keywords: '',
    author_id: article.author_id,
    view_count: article.view_count,
    sort_order: article.sort_order,
    published_at: article.published_at,
    created_at: article.created_at,
    updated_at: article.updated_at,
  };
}

function parseStructuredContent(data: unknown): StructuredContent | null {
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return data && typeof data === 'object' ? (data as StructuredContent) : null;
}

function isUploadedImage(image: unknown): image is string {
  return typeof image === 'string' && image.startsWith('/uploads/');
}

async function uploadedImageExists(image: string): Promise<boolean> {
  const backendUrl = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8080').replace(/\/+$/, '');
  try {
    const response = await fetch(`${backendUrl}${image}`, {
      method: 'HEAD',
      next: { revalidate: 300 },
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function sanitizeHeroContent(content?: HomepageContent): Promise<HomepageContent | undefined> {
  if (!content) return content;

  const parsed = parseStructuredContent(content.data);
  const sourceSlides: HeroSlideRecord[] = Array.isArray(parsed?.slides)
    ? parsed.slides.filter((slide): slide is HeroSlideRecord => Boolean(slide && typeof slide === 'object'))
    : [];
  const imageCandidates = [
    content.image_url,
    ...sourceSlides.map((slide) => slide.image),
  ].filter(isUploadedImage);
  const availability = new Map<string, boolean>();

  await Promise.all(
    [...new Set(imageCandidates)].map(async (image) => {
      availability.set(image, await uploadedImageExists(image));
    }),
  );

  const replaceMissingImage = (image: unknown, index: number): string => {
    if (isUploadedImage(image) && availability.get(image) === false) {
      return DEFAULT_HERO_DATA.slides[index % DEFAULT_HERO_DATA.slides.length].image;
    }
    return typeof image === 'string' && image ? image : DEFAULT_HERO_DATA.slides[index % DEFAULT_HERO_DATA.slides.length].image;
  };

  return {
    ...content,
    image_url:
      isUploadedImage(content.image_url) && availability.get(content.image_url) === false
        ? DEFAULT_HERO_DATA.slides[0].image
        : content.image_url,
    ...(parsed && sourceSlides.length > 0
      ? {
          data: {
            ...parsed,
            slides: sourceSlides.map((slide, index) => ({
              ...slide,
              image: replaceMissingImage(slide?.image, index),
            })),
          },
        }
      : {}),
  };
}

// The homepage is ISR-cached. A failed request must throw so Next keeps serving
// the last good page: resolving to [] renders the hard-coded default sections
// and images, which would then be cached as if the admin had configured them.
async function getHomepageContentList(options?: { fresh?: boolean }): Promise<HomepageContent[]> {
  const backendUrl = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8080';
  // Fetch inactive too so the public page can respect the admin "is_active" toggle (hide sections).
  const endpoint = `${backendUrl}/api/v1/public/homepage-content?include_inactive=1`;
  try {
    const res = options?.fresh
      ? await fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
      : await fetch(endpoint, { next: { revalidate: 300, tags: ['homepage-content'] }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Homepage content request failed: ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('Homepage content response is not an array');
    return data as HomepageContent[];
  } catch (error) {
    // The Docker build has no backend; a build-time render is replaced on the
    // first request because the runtime cache (cache-handler.js) starts empty.
    if (process.env.NEXT_PHASE === 'phase-production-build') return [];
    throw error;
  }
}

async function DeferredHomeBlog({ content, locale }: { content?: HomepageContent | null; locale: Parameters<typeof localizeArticleOrDefault>[1] }) {
  const articles = (await getHomepageFeaturedArticles())
    .map((article) => compactHomepageArticle(localizeArticleOrDefault(article, locale)));
  return <HomeBlogSection content={content} articles={articles} />;
}

function DeferredSectionFallback({ minHeight = 720 }: { minHeight?: number }) {
  return <div className="home-deferred-section" style={{ minHeight }} aria-hidden="true" />;
}

export default async function HomePage({
  locale,
  isAdminPreview = false,
}: {
  locale: PublicLocale;
  isAdminPreview?: boolean;
}) {
  const baseUrl = getSiteUrl();
  const [published, socialMediaSettings, rawFeaturedProducts] = await Promise.all([
    getHomepageContentList({ fresh: isAdminPreview }),
    getPublicSocialMediaSettings({ fresh: isAdminPreview }),
    getHomepageFeaturedProducts().catch(() => []),
  ]);
  const initialFeaturedProducts = rawFeaturedProducts.map((product) => toSlimListingProduct(product));
  const list = isAdminPreview ? await applyHomepageDrafts(published) : published;
  const byKey: Record<string, HomepageContent | undefined> = Object.fromEntries(
    list.map((c) => [c.section_key, c]),
  );
  // Public requests should never perform one HEAD request per hero slide.
  // Broken upload references are handled by the image fallback; the expensive
  // integrity scan is only needed for the admin preview where editors are
  // actively checking stored media.
  if (isAdminPreview) {
    byKey.hero_section = await sanitizeHeroContent(byKey.hero_section);
  }

  const renderQueue = [
    ...PRIMARY_HOME_SECTIONS.map((s) => {
      const content = byKey[s.key] as HomepageContent | undefined;
      return {
        key: s.key,
        sort: Number(content?.sort_order ?? s.defaultSort),
        isActive: content ? content.is_active !== false || isLegacyDisabledBrandsSection(content) : true,
        content: content ?? null,
      };
    }),
    ...list
      .filter((c) => !PRIMARY_HOME_SECTIONS.some((s) => s.key === c.section_key) && !EDITABLE_PAGE_SECTION_KEYS.has(c.section_key))
      .map((c) => ({
        key: c.section_key,
        sort: Number(c.sort_order ?? 999),
        isActive: c.is_active !== false,
        content: c,
      })),
  ]
    // The admin preview keeps hidden sections so they can still be edited.
    .filter((s) => s.isActive || isAdminPreview)
    .sort((a, b) => a.sort - b.sort);

  // The company profile follows the hero, after the brand strip when that sits directly below it.
  const heroIndex = renderQueue.findIndex((s) => s.key === 'hero_section');
  const authorityAnchorKey = heroIndex >= 0 && renderQueue[heroIndex + 1]?.key === 'brand_carousel'
    ? 'brand_carousel'
    : 'hero_section';

  // Organization is emitted once globally in [locale]/layout.tsx (#organization).
  const websiteSchema = generateWebsiteSchema();
  const localizedHomepagePath = localizePublicPath('/', locale);
  const homepageUrl = `${baseUrl}${localizedHomepagePath === '/' ? '' : localizedHomepagePath}`;
  const homepageSchema = {
    "@context": "https://schema.org",
    "@type": locale === 'en' ? ["WebPage", "FAQPage"] : "WebPage",
    "@id": `${homepageUrl}#webpage`,
    "url": homepageUrl,
    "name": getHomeTitle(locale),
    "description": getHomeDescription(locale),
    "inLanguage": getLocaleConfig(locale).hreflang,
    "isPartOf": { "@id": `${baseUrl}/#website` },
    "about": { "@id": `${baseUrl}/#organization` },
    "publisher": { "@id": `${baseUrl}/#organization` },
    ...(locale === 'en' ? {
      "mainEntity": HOMEPAGE_BRAND_FAQS.map((item) => ({
        "@type": "Question",
        "name": item.question,
        "acceptedAnswer": {
          "@type": "Answer",
          "text": item.answer,
        },
      })),
    } : {}),
    "speakable": {
      "@type": "SpeakableSpecification",
      "cssSelector": ["h1", "#about-vibocnc .entity-summary", "#vibocnc-faq .faq-answer"],
    },
  };

  const combinedStructuredData = {
    "@context": "https://schema.org",
    "@graph": [
      websiteSchema,
      homepageSchema,
    ]
  };
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(combinedStructuredData).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
        }}
      />
      <PublicLayout socialMediaSettings={socialMediaSettings}>
        {renderQueue.map((s) => {
          let section: ReactNode;
          if (s.key === 'hero_section') section = <HeroSection content={s.content} />;
          else if (s.key === 'brand_carousel') section = <BrandCarousel content={s.content} locale={locale} />;
          else if (s.key === 'company_stats') section = <CompanyStats content={s.content} />;
          else if (s.key === 'featured_products') {
            // Featured products fetch in the client when this section enters
            // the viewport; keeping the catalog request out of SSR improves
            // TTFB and prevents slow databases delaying the hero.
            section = <FeaturedProducts content={s.content} initialProducts={initialFeaturedProducts} />;
          } else if (s.key === 'brands_section') section = <BrandsSection content={s.content} />;
          else if (s.key === 'repair_capabilities') section = <RepairCapabilitiesSection content={s.content} />;
          else if (s.key === 'workshop_section') section = <WorkshopSection content={s.content} />;
          else if (s.key === 'services_section') section = <ServicesSection content={s.content} />;
          else if (s.key === 'home_blog') {
            section = (
              <Suspense fallback={<DeferredSectionFallback minHeight={620} />}>
                <DeferredHomeBlog content={s.content} locale={locale} />
              </Suspense>
            );
          } else {
            const model = s.content ? toTemplateModel(s.content) : null;
            section = model
              ? <TemplateSection model={model} sectionId={`section-${s.key}`} resolveHref={(path) => localizePublicPath(path, locale)} />
              : <SimpleContentSection content={s.content} />;
          }

          return (
            <Fragment key={s.key}>
              {isAdminPreview ? (
                <HomepagePreviewMarker sectionKey={s.key} label={s.content?.title || s.key} hidden={!s.isActive}>
                  {section}
                </HomepagePreviewMarker>
              ) : section}
              {s.key === authorityAnchorKey ? <HomeBrandAuthoritySection locale={locale} /> : null}
            </Fragment>
          );
        })}
        {isAdminPreview ? <PreviewBridge /> : null}
        {!renderQueue.some((section) => section.key === 'hero_section') ? (
          <HomeBrandAuthoritySection locale={locale} primaryHeading />
        ) : null}
      </PublicLayout>
    </>
  );
}
