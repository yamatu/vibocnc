'use client';

import Link from 'next/link';
import Image from 'next/image';
import { getSiteUrl } from '@/lib/url';
import {
  PhoneIcon,
  EnvelopeIcon,
  MapPinIcon,
  ClockIcon,
} from '@heroicons/react/24/outline';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { FaFacebookF, FaInstagram, FaLinkedinIn, FaXTwitter } from 'react-icons/fa6';
import PaymentMethodBadges from '@/components/common/PaymentMethodBadges';
import { queryKeys } from '@/lib/react-query';
import type { SocialMediaURLKey } from '@/lib/social-media';
import type { SocialMediaSettings } from '@/types';
import { SocialMediaService } from '@/services/social-media.service';
import { usePublicI18n } from '@/lib/i18n/PublicI18nProvider';

const footerNavigation = {
  brands: [
    { name: 'FANUC', href: '/categories/fanuc' },
    { name: 'Siemens', href: '/categories/siemens' },
    { name: 'Mitsubishi', href: '/categories/mitsubishi' },
    { name: 'Allen-Bradley', href: '/categories/ab' },
    { name: 'OMRON', href: '/categories/omron' },
    { name: 'Yaskawa', href: '/categories/yaskawa' },
    { name: 'ABB', href: '/categories/abb' },
    { name: 'SICK', href: '/categories/sick' },
    { name: 'Tamagawa', href: '/categories/tamagawa' },
  ],
  products: [
    { name: 'All Automation Parts', href: '/products' },
    { name: 'FANUC Servo Drives', href: '/categories/fanuc/fanuc-servo-amplifier-drive' },
    { name: 'Siemens HMI Panels', href: '/categories/siemens/operator-panels-hmi' },
    { name: 'Mitsubishi FX PLCs', href: '/categories/mitsubishi/fx-series' },
    { name: 'Allen-Bradley Drives', href: '/categories/ab/variable-frequency-drive' },
    { name: 'OMRON Servo Drives', href: '/categories/omron/servo-drives' },
    { name: 'Yaskawa Servo Motors', href: '/categories/yaskawa/yaskawa-servo-motor' },
    { name: 'ABB Inverters', href: '/categories/abb/variable-frequency-drives' },
    { name: 'SICK Sensors', href: '/categories/sick/sick-photoelectric-sensors' },
  ],
  company: [
    { name: 'About Vibocnc', href: '/about' },
    { name: 'Product Categories', href: '/categories' },
    { name: 'Brands We Supply', href: '/#brands-we-supply' },
    { name: 'Repair Evaluation', href: '/repair-request' },
    { name: 'News', href: '/news' },
    { name: 'Blog', href: '/blog' },
  ],
  support: [
    { name: 'Contact Us', href: '/contact' },
    { name: 'FAQ', href: '/faq' },
    { name: 'Documentation', href: '/docs' },
    { name: 'Warranty Policy', href: '/warranty-policy' },
    { name: 'Shipping Policy', href: '/shipping-policy' },
    { name: 'Technical Support', href: '/technical-support' },
    { name: 'Returns & Refunds', href: '/returns' },
  ],
};

const socialPlatforms: Array<{
  key: SocialMediaURLKey;
  name: string;
  Icon: typeof FaXTwitter;
}> = [
  { key: 'x_url', name: 'X', Icon: FaXTwitter },
  { key: 'facebook_url', name: 'Facebook', Icon: FaFacebookF },
  { key: 'instagram_url', name: 'Instagram', Icon: FaInstagram },
  { key: 'linkedin_url', name: 'LinkedIn', Icon: FaLinkedinIn },
];

export function Footer({ initialSocialSettings }: { initialSocialSettings?: SocialMediaSettings | null }) {
  const { t, href } = usePublicI18n();
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const siteUrl = getSiteUrl();
  const { data: socialSettings } = useQuery({
    queryKey: queryKeys.socialMedia.public(),
    queryFn: () => SocialMediaService.getPublic(),
    initialData: initialSocialSettings || undefined,
    initialDataUpdatedAt: initialSocialSettings ? Date.now() : undefined,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
  const socialLinks = socialPlatforms.flatMap((platform) => {
    const href = String(socialSettings?.[platform.key] || '').trim();
    return href ? [{ ...platform, href }] : [];
  });

  const handleSubscribe = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const url = new URL(siteUrl || window.location.origin);
      url.pathname = href('/contact');
      if (newsletterEmail && newsletterEmail.trim()) {
        url.searchParams.set('email', newsletterEmail.trim());
      }
      window.location.href = url.toString();
    } catch {
      // Fallback to relative navigation
      const qs = newsletterEmail && newsletterEmail.trim() ? `?email=${encodeURIComponent(newsletterEmail.trim())}` : '';
      window.location.href = href(`/contact${qs}`);
    }
  };
  return (
    <footer className="site-footer">
      {/* Main Footer Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-6">
          {/* Company Info */}
          <div className="lg:col-span-2">
            <Link prefetch={false}
              href={href('/')}
              aria-label="Vibocnc home"
              className="mb-6 flex items-center space-x-3 focus:outline-none focus:ring-2 focus:ring-orange-300"
            >
              <div className="rounded-xl bg-white px-3.5 py-2.5 shadow-[0_12px_30px_-14px_rgba(0,0,0,0.6)] transition-transform duration-300 hover:-translate-y-0.5">
                <Image
                  src="/images/vibocnc-logo-transparent.png"
                  alt="Vibocnc industrial automation parts"
                  width={150}
                  height={40}
                  className="h-9 w-auto object-contain"
                />
              </div>
              <div>
                <div className="text-xl font-bold">Vibocnc</div>
                <div className="text-sm text-slate-400">{t('header.hub')} - {t('footer.since')}</div>
              </div>
            </Link>

            <p className="text-slate-300 mb-6 max-w-md">{t('footer.description')}</p>

            {/* Contact Info */}
            <div className="space-y-3">
              <div className="flex items-center space-x-3">
                <MapPinIcon className="h-5 w-5 text-orange-300 flex-shrink-0" />
                <span className="text-slate-300">
                  {t('footer.address')}
                </span>
              </div>

              <div className="flex items-center space-x-3">
                <PhoneIcon className="h-5 w-5 text-orange-300 flex-shrink-0" />
                <span className="text-slate-300">+86 13301553506</span>
              </div>

              <div className="flex items-center space-x-3">
                <EnvelopeIcon className="h-5 w-5 text-orange-300 flex-shrink-0" />
                <span className="text-slate-300">flora@vibocnc.com</span>
              </div>

              <div className="flex items-center space-x-3">
                <ClockIcon className="h-5 w-5 text-orange-300 flex-shrink-0" />
                <span className="text-slate-300">{t('footer.hours')}</span>
              </div>
            </div>

            {socialLinks.length > 0 && (
              <div className="mt-6 flex flex-wrap gap-2" aria-label="Vibocnc social media">
                {socialLinks.map(({ name, href, Icon }) => (
                  <a
                    key={name}
                    href={href}
                    target="_blank"
                    rel="me noopener noreferrer"
                    aria-label={`Follow Vibocnc on ${name}`}
                    title={name}
                    className="site-footer-social"
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Popular Brands */}
          <nav aria-label={t('footer.popularBrands')}>
            <h3 className="site-footer-heading">{t('footer.popularBrands')}</h3>
            <ul className="space-y-2.5">
              {footerNavigation.brands.map((item) => (
                <li key={item.name}>
                  <Link prefetch={false}
                    href={href(item.href)}
                    className="site-footer-link"
                  >
                    {item.name}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {/* Products */}
          <nav aria-label={t('footer.products')}>
            <h3 className="site-footer-heading">{t('footer.products')}</h3>
            <ul className="space-y-2.5">
              {footerNavigation.products.map((item) => (
                <li key={item.name}>
                  <Link prefetch={false}
                    href={href(item.href)}
                    className="site-footer-link"
                  >
                    {item.name}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {/* Company */}
          <nav aria-label={t('footer.company')}>
            <h3 className="site-footer-heading">{t('footer.company')}</h3>
            <ul className="space-y-2.5">
              {footerNavigation.company.map((item) => (
                <li key={item.name}>
                  <Link prefetch={false}
                    href={href(item.href)}
                    className="site-footer-link"
                  >
                    {item.name === 'News' ? t('nav.news') : item.name === 'Blog' ? t('nav.blog') : item.name}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {/* Support */}
          <nav aria-label={t('footer.support')}>
            <h3 className="site-footer-heading">{t('footer.support')}</h3>
            <ul className="space-y-2.5">
              {footerNavigation.support.map((item) => (
                <li key={item.name}>
                  <Link prefetch={false}
                    href={href(item.href)}
                    className="site-footer-link"
                  >
                    {item.name}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

        </div>

        {/* Newsletter Signup */}
        <div className="mt-12 flex flex-col gap-8 border-t border-white/10 pt-8 md:flex-row md:items-end md:justify-between">
          <div className="w-full max-w-md">
            <h3 className="site-footer-heading">{t('footer.stayUpdated')}</h3>
            <p className="text-slate-300 mb-4">
              {t('footer.newsletter')}
            </p>
            <form className="flex gap-2" onSubmit={handleSubscribe}>
              <label htmlFor="footer-newsletter-email" className="sr-only">{t('footer.emailPlaceholder')}</label>
              <input
                id="footer-newsletter-email"
                type="email"
                placeholder={t('footer.emailPlaceholder')}
                value={newsletterEmail}
                onChange={(e) => setNewsletterEmail(e.target.value)}
                className="site-footer-input min-w-0 flex-1"
              />
              <button
                type="submit"
                className="site-btn site-btn-accent site-btn-sm shrink-0"
              >
                {t('footer.subscribe')}
              </button>
            </form>
          </div>
          <div className="flex shrink-0 flex-col gap-2 text-sm text-slate-300 lg:items-end">
            <span>{t('footer.weAccept')}</span>
            <PaymentMethodBadges />
            <span className="text-xs text-slate-400">{t('footer.paymentNote')}</span>
          </div>
        </div>
      </div>


      {/* Bottom Bar */}
      <div className="border-t border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="flex flex-col md:flex-row justify-between items-center">
            <div className="text-slate-400 text-sm">
              {t('footer.copyright')}
            </div>

            <div className="flex flex-wrap gap-x-6 gap-y-2 mt-4 md:mt-0">
              <Link prefetch={false}
                href={href('/privacy')}
                className="text-slate-400 hover:text-white text-sm transition-colors duration-200"
              >
                {t('footer.privacy')}
              </Link>
              <Link prefetch={false}
                href={href('/terms')}
                className="text-slate-400 hover:text-white text-sm transition-colors duration-200"
              >
                {t('footer.terms')}
              </Link>
              <Link prefetch={false}
                href="/sitemap.xml"
                className="text-slate-400 hover:text-white text-sm transition-colors duration-200"
              >
                {t('footer.sitemap')}
              </Link>
              <Link prefetch={false} href={href('/repair-request')} className="text-slate-400 hover:text-white text-sm transition-colors duration-200">
                {t('nav.repair')}
              </Link>
              <Link prefetch={false}
                href={href('/categories')}
                className="text-slate-400 hover:text-white text-sm transition-colors duration-200"
              >
                {t('footer.productCategories')}
              </Link>
            </div>
          </div>
        </div>
      </div>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a
        href="/internal-catalog-check"
        rel="nofollow"
        tabIndex={-1}
        aria-hidden="true"
        style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', opacity: 0, pointerEvents: 'none' }}
      >
        catalog-check
      </a>
    </footer>
  );
}

export default Footer;
