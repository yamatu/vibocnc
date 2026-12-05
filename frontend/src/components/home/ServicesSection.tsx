'use client';

import Link from 'next/link';
import type { HomepageContent } from '@/types';
import { 
  CogIcon, 
  WrenchScrewdriverIcon, 
  PhoneIcon, 
  TruckIcon,
  ShieldCheckIcon,
  AcademicCapIcon,
  ClockIcon,
  GlobeAltIcon,
  MagnifyingGlassIcon
} from '@heroicons/react/24/outline';
import { DEFAULT_SERVICES_SECTION_DATA, type ServicesSectionData } from '@/lib/homepage-defaults';
import { usePublicI18n } from '@/lib/i18n/PublicI18nProvider';

type Props = { content?: HomepageContent | null };

const ICONS: Record<string, any> = {
  cog: CogIcon,
  wrench: WrenchScrewdriverIcon,
  phone: PhoneIcon,
  truck: TruckIcon,
  shield: ShieldCheckIcon,
  cap: AcademicCapIcon,
  search: MagnifyingGlassIcon,
};

function normalizeServicesData(input: any): ServicesSectionData {
  if (!input) return DEFAULT_SERVICES_SECTION_DATA;
  const data = typeof input === 'string' ? (() => { try { return JSON.parse(input); } catch { return null; } })() : input;
  const hasLegacyServiceDefaults = data?.headerTitle === 'Comprehensive CNC Parts Services'
    && Array.isArray(data?.services)
    && (data.services.some((service: any) => service?.title === 'Training & Education') || data.services.length === 6);
  const services = !hasLegacyServiceDefaults && Array.isArray(data?.services) && data.services.length > 0
    ? data.services
    : DEFAULT_SERVICES_SECTION_DATA.services;
  const processSteps = !hasLegacyServiceDefaults && Array.isArray(data?.processSteps) && data.processSteps.length > 0
    ? data.processSteps
    : DEFAULT_SERVICES_SECTION_DATA.processSteps;
  return {
    headerTitle: hasLegacyServiceDefaults ? DEFAULT_SERVICES_SECTION_DATA.headerTitle : data?.headerTitle || DEFAULT_SERVICES_SECTION_DATA.headerTitle,
    headerDescription: hasLegacyServiceDefaults ? DEFAULT_SERVICES_SECTION_DATA.headerDescription : data?.headerDescription || DEFAULT_SERVICES_SECTION_DATA.headerDescription,
    services,
    processTitle: hasLegacyServiceDefaults ? DEFAULT_SERVICES_SECTION_DATA.processTitle : data?.processTitle || DEFAULT_SERVICES_SECTION_DATA.processTitle,
    processDescription: hasLegacyServiceDefaults ? DEFAULT_SERVICES_SECTION_DATA.processDescription : data?.processDescription || DEFAULT_SERVICES_SECTION_DATA.processDescription,
    processSteps,
    ctaTitle: hasLegacyServiceDefaults ? DEFAULT_SERVICES_SECTION_DATA.ctaTitle : data?.ctaTitle || DEFAULT_SERVICES_SECTION_DATA.ctaTitle,
    ctaDescription: hasLegacyServiceDefaults ? DEFAULT_SERVICES_SECTION_DATA.ctaDescription : data?.ctaDescription || DEFAULT_SERVICES_SECTION_DATA.ctaDescription,
    ctaPrimary: hasLegacyServiceDefaults ? DEFAULT_SERVICES_SECTION_DATA.ctaPrimary : data?.ctaPrimary || DEFAULT_SERVICES_SECTION_DATA.ctaPrimary,
    ctaSecondary: hasLegacyServiceDefaults ? DEFAULT_SERVICES_SECTION_DATA.ctaSecondary : data?.ctaSecondary || DEFAULT_SERVICES_SECTION_DATA.ctaSecondary,
    ctaBadges: !hasLegacyServiceDefaults && Array.isArray(data?.ctaBadges) ? data.ctaBadges : DEFAULT_SERVICES_SECTION_DATA.ctaBadges,
  };
}

export function ServicesSection({ content }: Props) {
  const { locale, t, href } = usePublicI18n();
  const base = normalizeServicesData((content as any)?.data);
  const data: ServicesSectionData = {
    ...base,
    headerTitle: content?.title || base.headerTitle,
    headerDescription: content?.description || base.headerDescription,
    ctaPrimary: content?.button_text
      ? { text: content.button_text, href: content.button_url || base.ctaPrimary.href }
      : base.ctaPrimary,
  };
  return (
    <section className="home-deferred-section py-20 lg:py-24 bg-[var(--site-surface-alt)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="site-section-head text-center mb-14">
          <h2 className="site-section-title mb-4">
            {locale === 'en' ? data.headerTitle : t('home.services.title')}
          </h2>
          <p className="site-section-lead max-w-3xl mx-auto">
            {locale === 'en' ? data.headerDescription : t('home.services.description')}
          </p>
        </div>

        {/* Services Grid: 3 x 2, equal-height cards */}
        <div className="mb-20 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3 lg:gap-8">
          {data.services.map((service: any, serviceIndex: number) => {
            const Icon = ICONS[String(service.icon)] || CogIcon;
            const accent = serviceIndex % 2 === 0;
            return (
              <div
                key={service.id}
                className="home-service-card site-card group flex h-full flex-col overflow-hidden"
              >
                <div className="flex flex-1 flex-col p-7 lg:p-8">
                  <div className="mb-6 flex items-center justify-between">
                    <div
                      className={`flex h-14 w-14 items-center justify-center rounded-xl text-white shadow-md transition-transform duration-300 group-hover:scale-105 ${
                        accent ? 'bg-[var(--site-primary)] shadow-blue-900/20' : 'bg-orange-600 shadow-orange-900/20'
                      }`}
                    >
                      <Icon className="h-7 w-7" />
                    </div>
                    <span className="text-3xl font-black text-slate-100 transition-colors group-hover:text-blue-100" aria-hidden="true">
                      {String(serviceIndex + 1).padStart(2, '0')}
                    </span>
                  </div>

                  <h3 className="mb-3 text-xl font-bold text-slate-950">
                    {service.title}
                  </h3>

                  <p className="mb-6 leading-relaxed text-slate-600">
                    {service.description}
                  </p>

                  <ul className="mb-6 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                    {(service.features || []).map((feature: any, index: number) => (
                      <li key={index} className="flex items-start text-sm text-slate-600">
                        <span className="mr-2.5 mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-orange-500" />
                        {feature}
                      </li>
                    ))}
                  </ul>

                  <Link
                    href={href(service.href || '/contact')}
                    className="mt-auto flex items-center border-t border-slate-100 pt-5 text-sm font-semibold text-[var(--site-primary)]"
                  >
                    {locale === 'en' ? `View ${service.title}` : `${service.title} · ${t('common.learnMore')}`}
                    <svg className="ml-2 h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </Link>
                </div>
              </div>
            );
          })}
        </div>

        {/* Process Section */}
        <div className="bg-white rounded-lg border border-slate-200 p-8 md:p-12">
          <div className="text-center mb-12">
            <h3 className="text-2xl md:text-3xl font-bold text-slate-950 mb-4">
              {data.processTitle}
            </h3>
            <p className="text-slate-600 max-w-2xl mx-auto">
              {data.processDescription}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-5">
            {data.processSteps.map((step: any, index: number) => (
              <div key={index} className="text-center relative">
                {/* Step Number */}
                <div className="bg-slate-950 text-white w-16 h-16 rounded-lg flex items-center justify-center text-xl font-bold mx-auto mb-4">
                  {step.step}
                </div>

                {/* Connector Line */}
                {index < data.processSteps.length - 1 && (
                  <div className="hidden lg:block absolute top-8 left-1/2 w-full h-0.5 bg-blue-100 transform translate-x-8"></div>
                )}

                <h4 className="text-lg font-semibold text-slate-950 mb-2">
                  {step.title}
                </h4>

                <p className="text-slate-600 text-sm leading-relaxed">
                  {step.description}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* CTA Section */}
        <div className="text-center mt-16">
          <div className="bg-slate-950 rounded-lg p-8 md:p-12 text-white">
            <div className="max-w-3xl mx-auto">
              <h3 className="text-2xl md:text-3xl font-bold mb-4">
                {data.ctaTitle}
              </h3>
              <p className="text-slate-300 mb-8 text-lg">
                {data.ctaDescription}
              </p>

              <div className="flex flex-col sm:flex-row gap-4 justify-center">
                <Link
                  href={href(data.ctaPrimary?.href || '/contact')}
                  className="bg-orange-700 text-white hover:bg-[var(--site-primary)] px-8 py-4 rounded-md font-semibold transition-colors duration-300 flex items-center justify-center"
                >
                  <PhoneIcon className="h-5 w-5 mr-2" />
                  {locale === 'en' ? data.ctaPrimary?.text || t('common.contactUs') : t('common.contactUs')}
                </Link>

                <Link
                  href={href(data.ctaSecondary?.href || '/products')}
                  className="border border-white/60 text-white hover:bg-white hover:text-slate-950 px-8 py-4 rounded-md font-semibold transition-colors duration-300 flex items-center justify-center"
                >
                  <CogIcon className="h-5 w-5 mr-2" />
                  {locale === 'en' ? data.ctaSecondary?.text || t('home.stats.browse') : t('home.stats.browse')}
                </Link>
              </div>

              {/* Contact Info */}
              <div className="flex flex-col md:flex-row justify-center items-center space-y-4 md:space-y-0 md:space-x-8 mt-8 pt-8 border-t border-white/15">
                {(data.ctaBadges || []).slice(0, 3).map((txt: any, idx: number) => {
                  const Icon = idx === 0 ? ClockIcon : idx === 1 ? GlobeAltIcon : ShieldCheckIcon;
                  return (
                    <div key={idx} className="flex items-center text-orange-100">
                      <Icon className="h-5 w-5 mr-2" />
                      <span>{txt}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default ServicesSection;
