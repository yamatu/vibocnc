import type { Metadata } from 'next';
import { getSiteUrl } from '@/lib/url';
import { SITE_NAME, withSiteName, withoutSiteNameSuffix } from '@/lib/seo';
import { NewsService } from '@/services/news.service';
import { getArticleBySlug } from '@/services/news.server';
import ArticleDetailClient from '@/app/[locale]/news/[slug]/ArticleDetailClient';
import { getLocalizedMetadataPaths, isIndexablePublicLocale, resolveRouteLocale } from '@/lib/i18n/server';
import {
  getAvailableTranslationLocales,
  hasTranslationForLocale,
  localizeArticleContent,
} from '@/lib/i18n/content';
import { localizePublicPath } from '@/lib/i18n/config';
import { translatePublicMessage } from '@/lib/i18n/messages';
import type { Article } from '@/types';

export const revalidate = 900;

export async function generateStaticParams() {
  return [];
}

async function loadArticle(slug: string) {
  return getArticleBySlug(slug, 'blog');
}

async function loadRelatedArticles(article: Article, locale: Awaited<ReturnType<typeof resolveRouteLocale>>) {
  try {
    const result = await NewsService.getArticles({ page: 1, page_size: 8, content_type: 'blog' });
    return (result.data || [])
      .filter((candidate) => candidate.id !== article.id)
      .map((candidate) => hasTranslationForLocale(candidate.translations, locale)
        ? localizeArticleContent(candidate, locale)
        : candidate)
      .slice(0, 3);
  } catch {
    return [];
  }
}

function stripMarkup(value?: string): string {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/[#*_>`~\[\]()!-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function wordCount(value?: string): number {
  const text = stripMarkup(value);
  return text ? text.split(/\s+/).length : 0;
}

function extractFaqPairs(markdown?: string): Array<{ question: string; answer: string }> {
  const src = String(markdown || '').replace(/\r\n/g, '\n');
  const faqStart = src.search(/^##\s+(?:Frequently Asked Questions|FAQ)\b/im);
  if (faqStart < 0) return [];
  const faqSection = src.slice(faqStart);
  const blocks = faqSection.split(/^###\s+/m).slice(1);
  const pairs: Array<{ question: string; answer: string }> = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const question = stripMarkup(lines[0] || '');
    const bodyLines: string[] = [];
    for (const line of lines.slice(1)) {
      if (/^##\s+/.test(line)) break;
      bodyLines.push(line);
    }
    const answer = stripMarkup(bodyLines.join(' '));
    if (question.length >= 8 && answer.length >= 20) {
      pairs.push({ question, answer });
    }
  }
  return pairs.slice(0, 10);
}

function detectMentionedOems(text: string): Array<{ '@type': string; name: string }> {
  const lower = text.toLowerCase();
  const candidates: Array<[RegExp, string]> = [
    [/\bfanuc\b/, 'FANUC'],
    [/\bsiemens\b|\bsimatic\b|\bsinamics\b/, 'Siemens'],
    [/\bgeneral electric\b|\bmark vi\b|\bis200\b|\bds200\b/, 'General Electric'],
    [/\bwoodward\b|\bmicronet\b|\bnetcon\b/, 'Woodward'],
    [/\bmitsubishi\b|\bmelsec\b|\bmelservo\b/, 'Mitsubishi Electric'],
    [/\babb\b/, 'ABB'],
    [/\ballen[\s-]?bradley\b|\brockwell\b|\bpowerflex\b/, 'Allen-Bradley'],
    [/\bomron\b/, 'OMRON'],
    [/\btamagawa\b/, 'Tamagawa Seiki'],
    [/\bschneider\b/, 'Schneider Electric'],
    [/\byaskawa\b/, 'Yaskawa'],
    [/\beaton\b|\bcutler[\s-]?hammer\b/, 'Eaton'],
    [/\bbently nevada\b/, 'Bently Nevada'],
  ];
  return candidates
    .filter(([pattern]) => pattern.test(lower))
    .map(([, name]) => ({ '@type': 'Organization', name }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string; slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const locale = await resolveRouteLocale(params);
  const sourceArticle = await loadArticle(slug);
  const hasRequestedTranslation = hasTranslationForLocale(sourceArticle.translations, locale);
  const article = localizeArticleContent(sourceArticle, locale);
  const { canonical: canonicalUrl, languages } = await getLocalizedMetadataPaths(
    locale,
    article.public_path || `/blog/${article.slug}`,
    getAvailableTranslationLocales(sourceArticle.translations),
  );
  const title = withoutSiteNameSuffix(article.meta_title?.trim() || article.title);
  const description = article.meta_description?.trim() || article.summary || `${article.title} - Vibocnc industrial automation guide.`;
  const images = article.featured_image ? [article.featured_image] : [];
  const indexable = isIndexablePublicLocale(locale) && hasRequestedTranslation;
  const canonical = canonicalUrl;
  return {
    title,
    description,
    keywords: article.meta_keywords || [article.title, 'industrial automation', 'CNC guide'].join(', '),
    robots: { index: indexable, follow: true, 'max-image-preview': 'large' },
    alternates: { canonical, ...(indexable ? { languages } : {}) },
    openGraph: { title: withSiteName(title), description, type: 'article', url: canonical, images, publishedTime: article.published_at || article.created_at, modifiedTime: article.updated_at },
    twitter: { card: 'summary_large_image', title: withSiteName(title), description, images },
  };
}

export default async function BlogArticlePage({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { slug } = await params;
  const locale = await resolveRouteLocale(params);
  const sourceArticle = await loadArticle(slug);
  const hasRequestedTranslation = hasTranslationForLocale(sourceArticle.translations, locale);
  const article = localizeArticleContent(sourceArticle, locale);
  const relatedArticles = await loadRelatedArticles(sourceArticle, locale);
  const baseUrl = getSiteUrl();
  const articleUrl = `${baseUrl}${localizePublicPath(article.public_path || `/blog/${article.slug}`, hasRequestedTranslation ? locale : 'en')}`;
  const faqPairs = extractFaqPairs(article.content);
  const mentionedOems = detectMentionedOems(`${article.title} ${article.meta_keywords || ''} ${article.summary || ''}`);
  const structuredData = {
    '@context': 'https://schema.org',
    '@type': ['TechArticle', 'BlogPosting'],
    headline: article.title,
    description: article.summary || article.meta_description || '',
    image: article.featured_image || `${baseUrl}/images/vibocnc-logo-transparent.png`,
    datePublished: article.published_at || article.created_at,
    dateModified: article.updated_at || article.published_at || article.created_at,
    url: articleUrl,
    author: article.author?.full_name
      ? { '@type': 'Person', name: article.author.full_name, worksFor: { '@id': `${baseUrl}/#organization` } }
      : { '@type': 'Organization', name: 'Vibocnc Industrial Automation Engineering Team', url: `${baseUrl}/about` },
    reviewedBy: {
      '@type': 'Organization',
      name: 'Vibocnc Industrial Automation Engineering Team',
      url: `${baseUrl}/about`,
    },
    publisher: { '@type': 'Organization', '@id': `${baseUrl}/#organization`, name: SITE_NAME, url: baseUrl },
    mainEntityOfPage: { '@type': 'WebPage', '@id': articleUrl },
    inLanguage: hasRequestedTranslation ? (locale === 'zh' ? 'zh-CN' : locale) : 'en',
    articleSection: translatePublicMessage(locale, 'nav.blog'),
    proficiencyLevel: 'Expert',
    wordCount: wordCount(article.content),
    isAccessibleForFree: true,
    keywords: article.meta_keywords || undefined,
    ...(mentionedOems.length > 0 ? { about: mentionedOems } : {}),
    speakable: {
      '@type': 'SpeakableSpecification',
      cssSelector: ['h1', '.geo-quick-answer', '.article-body h2'],
    },
  };
  const faqSchema = faqPairs.length > 0
    ? {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: faqPairs.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.answer,
          },
        })),
      }
    : null;
  const breadcrumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: translatePublicMessage(locale, 'common.home'), item: `${baseUrl}${localizePublicPath('/', locale)}` },
    { '@type': 'ListItem', position: 2, name: translatePublicMessage(locale, 'nav.blog'), item: `${baseUrl}${localizePublicPath('/blog', locale)}` },
    { '@type': 'ListItem', position: 3, name: article.title, item: articleUrl },
  ] };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }} />
      {faqSchema && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema).replace(/</g, '\\u003c') }} />
      )}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs).replace(/</g, '\\u003c') }} />
      <ArticleDetailClient article={article} relatedArticles={relatedArticles} contentLocale={hasRequestedTranslation ? locale : 'en'} />
    </>
  );
}
