'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import type { HomepageContent } from '@/types';
import { DEFAULT_HERO_DATA, type HeroSectionData } from '@/lib/homepage-defaults';
import { normalizeLegacyCompanyText } from '@/lib/company-facts';
import { usePublicI18n } from '@/lib/i18n/PublicI18nProvider';

type Props = { content?: HomepageContent | null };
type HeroSlide = HeroSectionData['slides'][number];

function normalizeBrandName(text: string): string {
  return text.replace(/\bvibo\s*cnc\b/gi, 'Vibocnc');
}

function ensureHomepageBrandTitle(text: string, index: number): string {
  const normalized = normalizeBrandName(text).trim();
  if (index !== 0 || /\bvibocnc\b/i.test(normalized)) return normalized;
  return `Vibocnc ${normalized}`;
}

function isLegacyFanucHero(text?: string): boolean {
  const value = String(text || '');
  return /FANUC Spare Parts Supply/i.test(value)
    || /Source FANUC CNC and robot spare parts/i.test(value);
}

function normalizeHeroData(content?: HomepageContent | null): HeroSectionData {
  const raw = content?.data;
  const parsed = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw;

  // Start from structured data if provided, otherwise defaults.
  const baseSlides = Array.isArray(parsed?.slides) && parsed.slides.length > 0 ? parsed.slides : DEFAULT_HERO_DATA.slides;
  const autoPlayMs = typeof parsed?.autoPlayMs === 'number' ? parsed.autoPlayMs : DEFAULT_HERO_DATA.autoPlayMs;

  // Backwards-compatible override: if admin only edited simple fields (title/subtitle/etc),
  // reflect those changes in the first slide even when `data` is null.
  const slides = [...baseSlides];
  if (slides.length > 0) {
    const s0 = { ...slides[0] };
    if (content?.title && !isLegacyFanucHero(content.title)) s0.title = normalizeLegacyCompanyText(content.title);
    if (content?.subtitle) s0.subtitle = normalizeLegacyCompanyText(content.subtitle);
    if (content?.description && !isLegacyFanucHero(content.description)) s0.description = normalizeLegacyCompanyText(content.description);
    if (content?.image_url) s0.image = content.image_url;
    if (content?.button_text) s0.cta = { ...(s0.cta || {}), primary: { ...(s0.cta?.primary || {}), text: content.button_text, href: content.button_url || s0.cta?.primary?.href || '/products' }, secondary: s0.cta?.secondary || { text: 'Get a Quote', href: '/contact?inquiry_type=quote' } };
    slides[0] = s0;
  }

  return {
    slides: slides.map((slide, index) => ({
      ...slide,
      title: ensureHomepageBrandTitle(normalizeLegacyCompanyText(slide.title), index),
      subtitle: normalizeLegacyCompanyText(slide.subtitle),
      description: normalizeLegacyCompanyText(slide.description),
    })),
    autoPlayMs,
  };
}

export function HeroSection({ content }: Props) {
  const { locale, t, href } = usePublicI18n();
  const heroData = normalizeHeroData(content);
  const slides = heroData.slides;
  const autoPlayMs = heroData.autoPlayMs || 6000;
  const [currentSlide, setCurrentSlide] = useState(0);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [failedImages, setFailedImages] = useState<Set<string>>(new Set());
  // Only animate the image on slide changes, never on first paint (LCP).
  const [slideChanged, setSlideChanged] = useState(false);
  const activeSlide = slides[currentSlide] || slides[0] || DEFAULT_HERO_DATA.slides[0];
  const fallbackImage =
    DEFAULT_HERO_DATA.slides[currentSlide % DEFAULT_HERO_DATA.slides.length]?.image ||
    DEFAULT_HERO_DATA.slides[0].image;
  const imageSrc = failedImages.has(activeSlide.image) ? fallbackImage : activeSlide.image;

  const localize = (slide: HeroSlide): HeroSlide => {
    const secondary = {
      ...slide.cta.secondary,
      text: t('home.hero.secondary'),
      href: '/contact?inquiry_type=quote',
    };
    if (locale === 'en') return { ...slide, cta: { ...slide.cta, secondary } };
    return {
      ...slide,
      title: ensureHomepageBrandTitle(t('home.hero.title'), 0),
      subtitle: t('home.hero.subtitle'),
      description: t('home.hero.description'),
      cta: {
        primary: { ...slide.cta.primary, text: t('home.hero.primary'), href: '/products' },
        secondary,
      },
    };
  };

  // LCP collection remains open until the first interaction. Starting the
  // carousel earlier can replace the LCP candidate at 6s.
  useEffect(() => {
    if (slides.length <= 1) return;
    const enableAutoPlay = () => setIsAutoPlaying(true);
    window.addEventListener('pointerdown', enableAutoPlay, { once: true, passive: true });
    window.addEventListener('keydown', enableAutoPlay, { once: true });
    return () => {
      window.removeEventListener('pointerdown', enableAutoPlay);
      window.removeEventListener('keydown', enableAutoPlay);
    };
  }, [slides.length]);

  useEffect(() => {
    if (!isAutoPlaying || slides.length <= 1) return;
    const interval = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % slides.length);
      setSlideChanged(true);
    }, autoPlayMs);
    return () => clearInterval(interval);
  }, [isAutoPlaying, slides.length, autoPlayMs]);

  const nextSlide = () => {
    setCurrentSlide((prev) => (prev + 1) % slides.length);
    setSlideChanged(true);
    setIsAutoPlaying(false);
  };

  const prevSlide = () => {
    setCurrentSlide((prev) => (prev - 1 + slides.length) % slides.length);
    setSlideChanged(true);
    setIsAutoPlaying(false);
  };

  const goToSlide = (index: number) => {
    setCurrentSlide(index);
    setSlideChanged(true);
    setIsAutoPlaying(false);
  };

  const trustItems = [
    { value: '15+', label: t('about.years') },
    { value: '20+', label: t('about.topSupplier') },
    { value: '3,500', label: t('about.workshop') },
  ];

  const handleImageError = () => {
    if (imageSrc === fallbackImage) return;
    setFailedImages((current) => new Set(current).add(activeSlide.image));
  };

  const controls = slides.length > 1 ? (
    <div className="flex items-center gap-3 rounded-full border border-white/15 bg-[#0b1f3f]/70 px-2 py-1.5 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.6)] backdrop-blur-md">
      <button
        type="button"
        onClick={prevSlide}
        className="rounded-full p-1.5 text-white transition-colors hover:bg-white/15"
        aria-label={t('home.hero.previous')}
      >
        <ChevronLeftIcon className="h-5 w-5" />
      </button>
      <div className="flex items-center gap-2">
        {slides.map((_, index) => (
          <button
            type="button"
            key={index}
            onClick={() => goToSlide(index)}
            className={`relative h-2.5 overflow-hidden rounded-full transition-all duration-500 ${
              index === currentSlide ? 'w-9 bg-white/25' : 'w-2.5 bg-white/40 hover:bg-white/70'
            }`}
            aria-label={t('home.hero.goTo', { number: index + 1 })}
            aria-current={index === currentSlide ? 'true' : undefined}
          >
            {index === currentSlide ? (
              <span
                key={`${currentSlide}-${isAutoPlaying ? 'play' : 'stop'}`}
                className={`absolute inset-0 rounded-full bg-[var(--site-accent)] ${isAutoPlaying ? 'hero-dot-progress' : ''}`}
                style={{ ['--hero-ms' as string]: `${autoPlayMs}ms` }}
              />
            ) : null}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={nextSlide}
        className="rounded-full p-1.5 text-white transition-colors hover:bg-white/15"
        aria-label={t('home.hero.next')}
      >
        <ChevronRightIcon className="h-5 w-5" />
      </button>
    </div>
  ) : null;

  return (
    <section className="home-hero relative w-full overflow-hidden bg-[#0b1f3f] lg:h-[clamp(540px,38vw,640px)]">
      <div className="home-hero-backdrop" aria-hidden="true">
        <span className="hero-glow left-[-8rem] top-[-8rem] h-[24rem] w-[24rem] bg-[#3b8cf6]" />
        <span className="hero-glow bottom-[-10rem] left-[28%] h-[20rem] w-[20rem] bg-[#f26b1d] opacity-25 [animation-delay:-7s]" />
      </div>

      {/* Visual: right half of the screen, edge to edge. Image is always shown complete;
          any spare space is filled by a blurred copy of the same image. */}
      <div className="relative aspect-[3/2] w-full overflow-hidden lg:absolute lg:inset-y-0 lg:right-0 lg:aspect-auto lg:w-1/2">
        <Image
          key={`bg-${imageSrc}`}
          src={imageSrc}
          alt=""
          aria-hidden="true"
          fill
          className="hero-backdrop-drift scale-110 object-cover opacity-70 blur-2xl"
          sizes="64px"
          quality={20}
          loading="lazy"
          fetchPriority="low"
          onError={handleImageError}
        />
        <Image
          key={imageSrc}
          src={imageSrc}
          alt={localize(activeSlide).title}
          fill
          className={`${slideChanged ? 'hero-image-in ' : ''}object-contain drop-shadow-[0_30px_40px_rgba(0,0,0,0.35)]`}
          sizes="(min-width: 1024px) 50vw, 100vw"
          priority={currentSlide === 0}
          loading={currentSlide === 0 ? 'eager' : 'lazy'}
          fetchPriority={currentSlide === 0 ? 'high' : 'auto'}
          quality={72}
          onError={handleImageError}
        />
        {/* soft seam between copy and image on desktop */}
        <div className="pointer-events-none absolute inset-y-0 left-0 hidden w-10 bg-gradient-to-r from-[#0d2752] to-transparent lg:block" aria-hidden="true" />
        {controls && (
          <div className="absolute bottom-4 left-1/2 z-10 -translate-x-1/2 lg:bottom-6">
            {controls}
          </div>
        )}
      </div>

      {/* Copy: all slides are stacked in one grid cell, so the block always has the
          height of the tallest slide and never jumps when slides change. */}
      <div className="relative z-10 mx-auto flex h-full w-full max-w-7xl items-center px-4 py-10 sm:px-6 sm:py-12 lg:pointer-events-none lg:px-8 lg:py-0">
        <div className="w-full lg:pointer-events-auto lg:w-1/2 lg:pr-12">
          <div className="hero-enter mb-5 inline-flex items-center gap-2 rounded-full border border-orange-300/40 bg-white/5 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-orange-100 backdrop-blur">
            <span className="relative flex h-1.5 w-1.5" aria-hidden="true"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-orange-400 opacity-60" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-orange-400" /></span>
            {t('home.hero.kicker')}
          </div>

          <div className="grid">
            {slides.map((rawSlide, index) => {
              const slide = localize(rawSlide);
              const active = index === currentSlide;
              const Heading = index === 0 ? 'h1' : 'h2';
              return (
                <div
                  key={rawSlide.id ?? index}
                  className={`[grid-area:1/1] flex flex-col transition-all duration-500 ${
                    active ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0'
                  }`}
                  aria-hidden={!active}
                  inert={!active}
                >
                  <Heading className="hero-rise mb-4 line-clamp-3 text-[2rem] font-black leading-[1.1] tracking-[-0.02em] text-white [--d:60ms] sm:text-[2.6rem] xl:text-[2.85rem]">
                    {slide.title}
                  </Heading>
                  <p className="hero-enter mb-3 line-clamp-1 text-lg font-semibold text-orange-200 [--d:140ms]">
                    {slide.subtitle}
                  </p>
                  <p className="hero-enter mb-7 line-clamp-3 max-w-xl text-base leading-7 text-slate-300 [--d:200ms] lg:line-clamp-2">
                    {slide.description}
                  </p>
                  <div className="hero-enter mt-auto flex flex-col gap-3 [--d:260ms] sm:flex-row">
                    <Link
                      href={href(slide.cta.primary.href)}
                      className="site-btn site-btn-accent"
                    >
                      {slide.cta.primary.text}
                    </Link>
                    <Link
                      href={href(slide.cta.secondary.href)}
                      className="site-btn site-btn-ghost"
                    >
                      {slide.cta.secondary.text}
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>

          <dl className="hero-enter mt-8 grid max-w-xl grid-cols-3 divide-x divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.05] backdrop-blur [--d:340ms]">
            {trustItems.map((item) => (
              <div key={item.label} className="px-3 py-3 text-center sm:px-4">
                <dt className="sr-only">{item.label}</dt>
                <dd className="text-xl font-black text-white sm:text-2xl">{item.value}</dd>
                <dd className="mt-0.5 text-[11px] leading-4 text-slate-300 sm:text-xs">{item.label}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

export default HeroSection;
