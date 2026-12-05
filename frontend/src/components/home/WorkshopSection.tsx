'use client';

import { useState } from 'react';
import Image from 'next/image';
import type { HomepageContent } from '@/types';
import { 
  CheckCircleIcon, 
  CogIcon, 
  ShieldCheckIcon, 
  TruckIcon,
  WrenchScrewdriverIcon,
  BeakerIcon,
  ArchiveBoxIcon,
  ClipboardDocumentCheckIcon
} from '@heroicons/react/24/outline';
import { DEFAULT_WORKSHOP_SECTION_DATA, type WorkshopSectionData } from '@/lib/homepage-defaults';
import { usePublicI18n } from '@/lib/i18n/PublicI18nProvider';
import { normalizeLegacyCompanyText } from '@/lib/company-facts';

type Props = { content?: HomepageContent | null };

const ICONS: Record<string, any> = {
  beaker: BeakerIcon,
  archive: ArchiveBoxIcon,
  wrench: WrenchScrewdriverIcon,
  shield: ShieldCheckIcon,
  cog: CogIcon,
  clipboard: ClipboardDocumentCheckIcon,
  truck: TruckIcon,
  check: CheckCircleIcon,
};

function normalizeWorkshopData(input: any): WorkshopSectionData {
  if (!input) return DEFAULT_WORKSHOP_SECTION_DATA;
  const data = typeof input === 'string' ? (() => { try { return JSON.parse(input); } catch { return null; } })() : input;
  const facilities = Array.isArray(data?.facilities) && data.facilities.length > 0 ? data.facilities : DEFAULT_WORKSHOP_SECTION_DATA.facilities;
  const capabilities = Array.isArray(data?.capabilities) && data.capabilities.length > 0 ? data.capabilities : DEFAULT_WORKSHOP_SECTION_DATA.capabilities;
  return {
    headerTitle: normalizeLegacyCompanyText(data?.headerTitle || DEFAULT_WORKSHOP_SECTION_DATA.headerTitle),
    headerDescription: normalizeLegacyCompanyText(data?.headerDescription || DEFAULT_WORKSHOP_SECTION_DATA.headerDescription),
    facilities,
    capabilities,
    statsBlock: {
      ...(data?.statsBlock || DEFAULT_WORKSHOP_SECTION_DATA.statsBlock),
      items: (data?.statsBlock?.items || DEFAULT_WORKSHOP_SECTION_DATA.statsBlock.items).map((item: any) => ({
        ...item,
        value: normalizeLegacyCompanyText(item.value),
        title: normalizeLegacyCompanyText(item.title),
        subtitle: normalizeLegacyCompanyText(item.subtitle),
      })),
    },
  };
}

export function WorkshopSection({ content }: Props) {
  const { locale, t, href } = usePublicI18n();
  const [activeTab, setActiveTab] = useState(0);
  const base = normalizeWorkshopData((content as any)?.data);
  const data: WorkshopSectionData = {
    ...base,
    headerTitle: content?.title ? normalizeLegacyCompanyText(content.title) : base.headerTitle,
    headerDescription: content?.description ? normalizeLegacyCompanyText(content.description) : base.headerDescription,
  };
  const activeFacility = data.facilities[activeTab] || data.facilities[0];

  return (
    <section className="home-deferred-section py-20 lg:py-24 bg-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="site-section-head text-center mb-14">
          <h2 className="site-section-title mb-4">
            {locale === 'en' ? data.headerTitle : t('home.workshop.title')}
          </h2>
          <p className="site-section-lead max-w-3xl mx-auto">
            {locale === 'en' ? data.headerDescription : t('home.workshop.description')}
          </p>
        </div>

        {/* Facility Tabs */}
        <div className="mb-16">
          {/* Tab Navigation: equal-width segments */}
          <div
            role="tablist"
            aria-label={locale === 'en' ? data.headerTitle : t('home.workshop.title')}
            className="mx-auto mb-8 grid max-w-4xl grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-2 md:grid-cols-4"
          >
            {data.facilities.map((facility: any, index: number) => {
              const TabIcon = ICONS[String(facility.icon)] || BeakerIcon;
              const selected = activeTab === index;
              return (
                <button
                  key={facility.id}
                  type="button"
                  role="tab"
                  id={`facility-tab-${facility.id}`}
                  aria-selected={selected}
                  aria-controls={`facility-panel-${facility.id}`}
                  onClick={() => setActiveTab(index)}
                  className={`flex items-center justify-center gap-2 rounded-xl px-3 py-3 text-sm font-semibold transition-all duration-200 ${
                    selected
                      ? 'bg-white text-[var(--site-primary)] shadow-md ring-1 ring-blue-100'
                      : 'text-slate-600 hover:bg-white/70 hover:text-[var(--site-primary)]'
                  }`}
                >
                  <TabIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span className="text-center leading-tight">{facility.title}</span>
                </button>
              );
            })}
          </div>

          {/* Tab Content */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg">
            {activeFacility ? (
              <div
                key={activeFacility.id}
                role="tabpanel"
                id={`facility-panel-${activeFacility.id}`}
                aria-labelledby={`facility-tab-${activeFacility.id}`}
                className="grid grid-cols-1 lg:grid-cols-2"
              >
                {/* Image (3:2 illustration / photo) */}
                <div className="relative aspect-[3/2] bg-slate-100 lg:aspect-auto lg:h-full lg:min-h-[27rem]">
                  <Image
                    src={activeFacility.image}
                    alt={activeFacility.title}
                    fill
                    sizes="(min-width: 1280px) 620px, (min-width: 1024px) 50vw, 100vw"
                    className="object-cover"
                    loading="lazy"
                  />
                </div>

                {/* Content */}
                <div className="flex flex-col justify-center p-8 lg:p-12">
                  <div className="mb-6 flex items-center">
                    <div className="mr-4 flex h-14 w-14 items-center justify-center rounded-xl bg-blue-50">
                      {(() => {
                        const Icon = ICONS[String(activeFacility.icon)] || BeakerIcon;
                        return <Icon className="h-7 w-7 text-[var(--site-primary)]" />;
                      })()}
                    </div>
                    <h3 className="text-2xl font-bold text-slate-950">
                      {activeFacility.title}
                    </h3>
                  </div>

                  <p className="mb-8 text-lg leading-relaxed text-slate-600">
                    {activeFacility.description}
                  </p>

                  <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {(activeFacility.features || []).map((feature: any, featureIndex: number) => (
                      <li key={featureIndex} className="flex items-center rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5">
                        <CheckCircleIcon className="mr-2.5 h-5 w-5 flex-shrink-0 text-green-600" />
                        <span className="text-sm text-slate-700">{feature}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* Capabilities Grid */}
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4 lg:gap-8 mb-16">
          {data.capabilities.map((capability: any, index: number) => (
            <div
              key={index}
              className="site-card h-full p-6 text-center"
            >
              <div className="bg-blue-50 p-4 rounded-lg w-16 h-16 mx-auto mb-4 flex items-center justify-center">
                {(() => {
                  const Icon = ICONS[String(capability.icon)] || CogIcon;
                  return <Icon className="h-8 w-8 text-[var(--site-primary)]" />;
                })()}
              </div>
              <h3 className="text-lg font-semibold text-slate-950 mb-2">
                {capability.title}
              </h3>
              <p className="text-slate-600 text-sm">
                {capability.description}
              </p>
            </div>
          ))}
        </div>

        {/* Statistics */}
        <div className="bg-slate-950 rounded-lg p-8 md:p-12 text-white">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 text-center">
            {(data.statsBlock?.items || []).slice(0, 3).map((item: any, idx: number) => (
              <div key={idx}>
                <div className="text-4xl md:text-5xl font-bold mb-2">{item.value}</div>
                <div className="text-orange-100 text-lg">{item.title}</div>
                <div className="text-slate-300 text-sm mt-1">{item.subtitle}</div>
              </div>
            ))}
          </div>

          <div className="text-center mt-12">
            <h3 className="text-2xl font-bold mb-4">
              {data.statsBlock?.ctaTitle || DEFAULT_WORKSHOP_SECTION_DATA.statsBlock.ctaTitle}
            </h3>
            <p className="text-slate-300 mb-6 max-w-2xl mx-auto">
              {data.statsBlock?.ctaDescription || DEFAULT_WORKSHOP_SECTION_DATA.statsBlock.ctaDescription}
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <a
                href={href(data.statsBlock?.ctaPrimary?.href || '/contact')}
                className="site-btn site-btn-accent"
              >
                {locale === 'en' ? data.statsBlock?.ctaPrimary?.text || t('common.contactUs') : t('common.contactUs')}
              </a>
              <a
                href={href(data.statsBlock?.ctaSecondary?.href || '/about')}
                className="site-btn site-btn-ghost"
              >
                {locale === 'en' ? 'View Workshop Details' : `${t('home.workshop.title')} · ${t('common.learnMore')}`}
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default WorkshopSection;
