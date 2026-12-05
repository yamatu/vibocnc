import Link from 'next/link';
import { localizePublicPath } from '@/lib/i18n/config';
import type { Metadata } from 'next';
import PublicLayout from '@/components/layout/PublicLayout';
import { buildStaticPageMetadata } from '@/lib/seo';
import { buildPublicRobots, getLocalizedMetadataPaths, isIndexablePublicLocale, resolveRouteLocale, type LocaleRouteParams } from '@/lib/i18n/server';
import { translatePublicMessage } from '@/lib/i18n/messages';

export async function generateMetadata({ params }: { params: LocaleRouteParams }): Promise<Metadata> {
  const { locale, canonical, languages } = await getLocalizedMetadataPaths(await resolveRouteLocale(params), '/docs');
  const title = translatePublicMessage(locale, 'docs.title');
  const metadata = buildStaticPageMetadata('/docs', title, 'Documentation and technical resources for Vibocnc industrial automation products.', 'industrial automation documentation, CNC manuals, PLC HMI servo drive resources, product documents, Vibocnc docs');
  const isIndexable = isIndexablePublicLocale(locale);
  return { ...metadata, robots: buildPublicRobots(locale, true), alternates: { canonical, ...(isIndexable ? { languages } : {}) }, openGraph: metadata.openGraph ? { ...metadata.openGraph, url: canonical } : undefined };
}

export default async function DocsPage({ params }: { params: LocaleRouteParams }) {
  const locale = await resolveRouteLocale(params);
  return (
    <PublicLayout>
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <h1 className="text-3xl font-bold mb-6">{translatePublicMessage(locale, 'docs.title')}</h1>
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Find specifications for your part</h2>
          <p className="text-gray-700">Search the complete part number printed on the nameplate, including suffixes and revision codes. Product pages provide available specifications, product images and inquiry options.</p>
          <Link href={localizePublicPath('/products', locale)} className="inline-block text-blue-800 underline">Search product specifications</Link>
        </section>
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Request a manual or datasheet</h2>
          <p className="text-gray-700">Send the manufacturer, full part number, equipment model and the document you need. Include the hardware or software revision when available. Our team will check available documentation for that model.</p>
          <Link href={localizePublicPath('/contact', locale)} className="inline-block text-blue-800 underline">Request technical documentation</Link>
        </section>
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Check replacement compatibility</h2>
          <p className="text-gray-700">Compare the complete part number, electrical ratings, connector configuration and revision against your equipment documentation. Include nameplate photos and alarm codes with your technical inquiry.</p>
          <Link href={localizePublicPath('/technical-support', locale)} className="inline-block text-blue-800 underline">Get technical support</Link>
        </section>
        <nav aria-label="Product service policies" className="flex flex-wrap gap-6 border-t pt-6">
          <Link href={localizePublicPath('/shipping-policy', locale)} className="underline">Shipping</Link>
          <Link href={localizePublicPath('/warranty-policy', locale)} className="underline">Warranty</Link>
          <Link href={localizePublicPath('/returns', locale)} className="underline">Returns</Link>
        </nav>
      </main>
    </PublicLayout>
  );
}
