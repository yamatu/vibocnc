'use client';

import { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bars3Icon,
  XMarkIcon,
  ShoppingCartIcon,
  MagnifyingGlassIcon,
  PhoneIcon,
  EnvelopeIcon,
  UserCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  TruckIcon,
  WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline';
import { useCart } from '@/store/cart.store';
import { useCustomer } from '@/store/customer.store';
import { cn, formatCurrency, hasProductPrice, getProductImageUrl, getDefaultProductImageWithSku, toProductPathId } from '@/lib/utils';
import type { Category, Product } from '@/types';
import { CategoryService } from '@/services/category.service';
import { ProductService } from '@/services/product.service';
import { queryKeys } from '@/lib/react-query';
import LanguageSelector from './LanguageSelector';
import { usePublicI18n } from '@/lib/i18n/PublicI18nProvider';
import { trackAnalyticsEvent } from '@/lib/analytics-tracker';
import { localizeCategoryContent, localizeProductContent } from '@/lib/i18n/content';

const navigation = [
  { key: 'nav.home', href: '/' },
  { key: 'nav.products', href: '/products' },
  { key: 'nav.categories', href: '/categories' },
  { key: 'nav.repair', href: '/repair-request' },
  { key: 'nav.news', href: '/news' },
  { key: 'nav.blog', href: '/blog' },
  { key: 'nav.about', href: '/about' },
  { key: 'nav.contact', href: '/contact' },
];

function stripTrailingSlash(path: string): string {
  const clean = path.split(/[?#]/)[0].replace(/\/+$/, '');
  return clean || '/';
}

export function Header() {
  const { locale, t, href } = usePublicI18n();
  const pathname = usePathname() || '/';
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [suggestions, setSuggestions] = useState<Product[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const searchDropdownRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const mobileSearchDropdownRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();
  const prefetchedRoutesRef = useRef<Set<string>>(new Set());
  const prefetchRoute = useCallback((target: string) => {
    if (!target || prefetchedRoutesRef.current.has(target)) return;
    prefetchedRoutesRef.current.add(target);
    try {
      router.prefetch(target);
    } catch {
      // ignore prefetch errors
    }
  }, [router]);
  const { itemCount, toggleCart } = useCart();
  const { isAuthenticated, customer, logout } = useCustomer();

  const isActive = useCallback((path: string) => {
    const current = stripTrailingSlash(pathname);
    const target = stripTrailingSlash(href(path));
    if (path === '/') return current === target;
    return current === target || current.startsWith(`${target}/`);
  }, [pathname, href]);

  // Elevate the header once the page scrolls. Only the shadow/background
  // change, never the height, so content below does not jump.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Close menus after navigation.
  useEffect(() => {
    setMobileMenuOpen(false);
    setUserMenuOpen(false);
    setSearchOpen(false);
  }, [pathname]);

  const handleLogout = () => {
    logout();
    setUserMenuOpen(false);
    router.push(href('/'));
  };

  const fetchSuggestions = useCallback((query: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!query.trim() || query.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    setSuggestionsLoading(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await ProductService.searchProducts(query.trim(), { page_size: 3 });
        setSuggestions((res.data || []).map((product) => localizeProductContent(product, locale)));
      } catch {
        setSuggestions([]);
      } finally {
        setSuggestionsLoading(false);
      }
    }, 300);
  }, [locale]);

  const handleSearchInput = (value: string) => {
    setSearchQuery(value);
    setSearchOpen(value.trim().length >= 2);
    fetchSuggestions(value);
  };

  // Close desktop search / user dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const inDesktopSearch = searchDropdownRef.current?.contains(target);
      const inMobileSearch = mobileSearchDropdownRef.current?.contains(target);
      if (!inDesktopSearch && !inMobileSearch) {
        setSearchOpen(false);
        setSuggestions([]);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(target)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      const q = searchQuery.trim();
      trackAnalyticsEvent('search', { props: { query: q } });
      router.push(href(`/products?search=${encodeURIComponent(q)}`));
      setSearchOpen(false);
      setSearchQuery('');
      setSuggestions([]);
      setMobileMenuOpen(false);
    }
  };

  const handleSuggestionClick = () => {
    setSearchOpen(false);
    setSearchQuery('');
    setSuggestions([]);
    setMobileMenuOpen(false);
  };

  const renderSuggestions = () => {
    if (!searchQuery.trim() || searchQuery.trim().length < 2) return null;
    return (
      <div className="mt-3 border-t border-slate-100 pt-3">
        {suggestionsLoading ? (
          <div className="flex items-center justify-center py-4">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--site-primary)] border-t-transparent" />
          </div>
        ) : suggestions.length > 0 ? (
          <div className="space-y-1">
            {suggestions.map((p) => {
              const imgSrc = getProductImageUrl(
                (p.image_urls && p.image_urls.length > 0) ? p.image_urls : (p.images || []),
                getDefaultProductImageWithSku(p.sku)
              );
              return (
                <Link prefetch={false}
                  key={p.id}
                  href={href(`/products/${toProductPathId(p.sku)}`)}
                  onClick={handleSuggestionClick}
                  className="group flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-[var(--site-primary-soft)]"
                >
                  <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-lg border border-slate-100 bg-white">
                    <Image
                      src={imgSrc}
                      alt={p.name}
                      width={48}
                      height={48}
                      className="h-full w-full object-contain transition-transform duration-300 group-hover:scale-105"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-900 group-hover:text-[var(--site-primary)]">{p.name}</p>
                    <p className="text-xs text-slate-500">SKU: {p.sku}</p>
                  </div>
                  <div className="max-w-28 shrink-0 text-right text-sm font-bold text-[var(--site-primary)]">
                    {hasProductPrice(p) ? formatCurrency(p.price) : t('products.contactForQuote')}
                  </div>
                </Link>
              );
            })}
            <Link prefetch={false}
              href={href(`/products?search=${encodeURIComponent(searchQuery.trim())}`)}
              onClick={handleSuggestionClick}
              className="site-arrow-link w-full justify-center py-2 text-sm"
            >
              {t('header.viewResults')} <span aria-hidden="true">→</span>
            </Link>
          </div>
        ) : (
          <p className="py-3 text-center text-sm text-slate-500">{t('header.noProducts')}</p>
        )}
      </div>
    );
  };

  return (
    <header className="site-header" data-scrolled={scrolled ? 'true' : 'false'}>
      {/* Top Bar */}
      <div className="site-topbar">
        <div className="site-container">
          <div className="flex h-9 items-center justify-between gap-3 text-[11px] min-[360px]:text-xs sm:text-[13px]">
            <div className="flex min-w-0 flex-1 items-center justify-between gap-2 sm:justify-start sm:gap-6">
              <a href="tel:+8613301553506" className="flex min-w-0 items-center gap-1.5">
                <PhoneIcon className="h-3.5 w-3.5 shrink-0 text-orange-300" />
                <span className="whitespace-nowrap" suppressHydrationWarning>+86 13301553506</span>
              </a>
              <a href="mailto:flora@vibocnc.com" className="flex min-w-0 items-center gap-1.5">
                <EnvelopeIcon className="h-3.5 w-3.5 shrink-0 text-orange-300" />
                <span className="whitespace-nowrap" suppressHydrationWarning>flora@vibocnc.com</span>
              </a>
            </div>
            <div className="hidden min-w-0 items-center gap-4 md:flex">
              <span className="hidden max-w-[34rem] truncate text-slate-300 xl:block" suppressHydrationWarning>
                {t('header.supply')}
              </span>
              <LanguageSelector variant="topbar" />
            </div>
          </div>
        </div>
      </div>

      {/* Main Header Row 1: Logo + Wide Expanded Search Bar + Account/Cart Actions */}
      <div className="site-container">
        <div className="flex h-16 items-center justify-between gap-3 sm:h-[4.25rem] sm:gap-5">
          {/* Logo */}
          <Link href={href('/')} onMouseEnter={() => prefetchRoute(href('/'))} className="group flex flex-shrink-0 items-center" aria-label="Vibocnc">
            {/* Keep the only high-priority image on the homepage reserved for the Hero LCP. */}
            <Image
              src="/images/vibocnc-logo-transparent.png"
              alt="Vibocnc"
              width={179}
              height={40}
              loading="eager"
              fetchPriority="low"
              className="h-7 w-auto object-contain transition-transform duration-300 group-hover:scale-[1.03] min-[360px]:h-8 sm:h-9"
            />
          </Link>

          {/* Centered Expanded Desktop Search Bar */}
          <div className="relative hidden min-w-0 flex-1 max-w-2xl md:block" ref={searchDropdownRef}>
            <form
              onSubmit={handleSearch}
              className="flex w-full items-center overflow-hidden rounded-full border border-slate-200/90 bg-slate-50/90 pl-4 pr-1.5 py-1 shadow-xs transition-all focus-within:border-[var(--site-primary)] focus-within:bg-white focus-within:ring-2 focus-within:ring-[var(--site-primary)]/15"
            >
              <MagnifyingGlassIcon className="mr-2.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              <input
                type="text"
                aria-label={t('header.searchProducts')}
                placeholder={t('header.searchProducts')}
                value={searchQuery}
                onFocus={() => {
                  if (searchQuery.trim().length >= 2) setSearchOpen(true);
                }}
                onChange={(e) => handleSearchInput(e.target.value)}
                className="min-w-0 flex-1 bg-transparent text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="submit"
                className="ml-2 inline-flex h-8 shrink-0 items-center rounded-full bg-[var(--site-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--site-primary-hover)]"
              >
                {t('header.search')}
              </button>
            </form>

            {searchOpen && searchQuery.trim().length >= 2 && (
              <div className="site-popover absolute left-0 right-0 top-full z-50 mt-2 p-3">
                {renderSuggestions()}
              </div>
            )}
          </div>

          {/* Right Side Actions */}
          <div className="flex flex-shrink-0 items-center gap-1 sm:gap-1.5">
            {/* Track order (desktop) */}
            <Link prefetch={false}
              href={href('/track-order')}
              aria-label={t('header.trackOrder')}
              title={t('header.trackOrder')}
              className="site-icon-btn !hidden md:!inline-flex"
            >
              <TruckIcon className="h-[1.35rem] w-[1.35rem]" />
            </Link>

            {/* Cart */}
            <button
              type="button"
              onClick={toggleCart}
              aria-label={itemCount > 0 ? `${t('header.cart')} (${itemCount})` : t('header.cart')}
              className="site-icon-btn"
            >
              <ShoppingCartIcon className="h-[1.35rem] w-[1.35rem]" />
              {itemCount > 0 && (
                <span key={itemCount} className="site-badge" aria-hidden="true">
                  {itemCount}
                </span>
              )}
            </button>

            {/* User Menu */}
            {isAuthenticated && customer ? (
              <div className="relative" ref={userMenuRef}>
                <button
                  type="button"
                  onClick={() => setUserMenuOpen(!userMenuOpen)}
                  aria-expanded={userMenuOpen}
                  className="flex h-10 items-center gap-2 rounded-full pl-1 pr-1 text-slate-600 transition-colors hover:bg-[var(--site-primary-soft)] hover:text-[var(--site-primary)] lg:pr-3"
                >
                  <UserCircleIcon className="h-7 w-7" />
                  <span className="hidden max-w-[9rem] truncate whitespace-nowrap text-sm font-semibold lg:inline">{customer.full_name}</span>
                  <ChevronDownIcon className={cn('hidden h-4 w-4 transition-transform duration-300 lg:block', userMenuOpen && 'rotate-180')} />
                </button>

                {userMenuOpen && (
                  <div className="site-popover absolute right-0 top-full z-50 mt-3 w-56 p-1.5">
                    <Link prefetch={false} href="/account" onClick={() => setUserMenuOpen(false)} className="site-menu-item">
                      {t('header.myAccount')}
                    </Link>
                    <Link prefetch={false} href="/account/orders" onClick={() => setUserMenuOpen(false)} className="site-menu-item">
                      {t('header.myOrders')}
                    </Link>
                    <Link prefetch={false} href="/account/tickets" onClick={() => setUserMenuOpen(false)} className="site-menu-item">
                      {t('header.supportTickets')}
                    </Link>
                    <Link prefetch={false} href={href('/track-order')} onClick={() => setUserMenuOpen(false)} className="site-menu-item">
                      {t('header.trackOrder')}
                    </Link>
                    <hr className="my-1.5 border-slate-100" />
                    <button type="button" onClick={handleLogout} className="site-menu-item !text-red-600 hover:!bg-red-50">
                      {t('header.logout')}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <Link prefetch={false}
                  href="/login"
                  aria-label={t('header.login')}
                  title={t('header.login')}
                  className="site-icon-btn !hidden md:!inline-flex lg:!hidden"
                >
                  <UserCircleIcon className="h-[1.45rem] w-[1.45rem]" />
                </Link>
                <div className="hidden items-center gap-1.5 lg:flex">
                  <span className="mx-1 h-5 w-px bg-slate-200" aria-hidden="true" />
                  <Link href="/login" onMouseEnter={() => prefetchRoute('/login')} className="site-nav-link">
                    {t('header.login')}
                  </Link>
                  <Link href="/register" onMouseEnter={() => prefetchRoute('/register')} className="site-btn site-btn-primary site-btn-sm">
                    {t('header.register')}
                  </Link>
                </div>
              </>
            )}

            {/* Mobile menu button (only shown below desktop lg breakpoint) */}
            <button
              type="button"
              aria-label={mobileMenuOpen ? t('header.closeMenu') : t('header.openMenu')}
              aria-controls="responsive-navigation"
              aria-expanded={mobileMenuOpen}
              className="site-icon-btn lg:!hidden"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            >
              {mobileMenuOpen ? (
                <XMarkIcon className="h-6 w-6" />
              ) : (
                <Bars3Icon className="h-6 w-6" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Main Header Row 2: Spacious Desktop Navigation Bar */}
      <div className="hidden border-t border-slate-100 bg-white/95 lg:block">
        <div className="site-container">
          <nav className="flex h-11 items-center justify-between gap-4" aria-label={t('header.primaryNavigation')}>
            <div className="flex items-center gap-1">
              {navigation
                .filter((item) => item.key !== 'nav.repair')
                .map((item) => {
                  if (item.key === 'nav.categories') {
                    return <CategoriesDropdown key={item.key} active={isActive(item.href)} />;
                  }
                  return (
                    <Link
                      key={item.key}
                      href={href(item.href)}
                      onMouseEnter={() => prefetchRoute(href(item.href))}
                      onFocus={() => prefetchRoute(href(item.href))}
                      className="site-nav-link"
                      aria-current={isActive(item.href) ? 'page' : undefined}
                    >
                      {t(item.key)}
                    </Link>
                  );
                })}
            </div>
            {navigation
              .filter((item) => item.key === 'nav.repair')
              .map((item) => (
                <Link key={item.key} href={href(item.href)} onMouseEnter={() => prefetchRoute(href(item.href))} onFocus={() => prefetchRoute(href(item.href))} className="site-nav-cta !py-1.5 text-xs sm:text-sm" aria-current={isActive(item.href) ? 'page' : undefined}>
                  <WrenchScrewdriverIcon className="h-4 w-4" aria-hidden="true" />
                  {t(item.key)}
                </Link>
              ))}
          </nav>
        </div>
      </div>

      {/* Always-expanded search strip on mobile screens */}
      <div className="border-t border-slate-100 bg-white/95 py-2 md:hidden" ref={mobileSearchDropdownRef}>
        <div className="site-container">
          <form onSubmit={handleSearch} className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                type="text"
                aria-label={t('header.searchProducts')}
                placeholder={t('header.searchProducts')}
                value={searchQuery}
                onFocus={() => {
                  if (searchQuery.trim().length >= 2) setSearchOpen(true);
                }}
                onChange={(e) => handleSearchInput(e.target.value)}
                className="w-full rounded-full border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[var(--site-primary)] focus:bg-white focus:outline-none"
              />
            </div>
            <button type="submit" className="site-btn site-btn-primary site-btn-sm shrink-0 rounded-full">
              {t('header.search')}
            </button>
          </form>
          {searchOpen && searchQuery.trim().length >= 2 && (
            <div className="mt-2 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
              {renderSuggestions()}
            </div>
          )}
        </div>
      </div>

      {/* Mobile Navigation */}
      {mobileMenuOpen && (
        <nav
          id="responsive-navigation"
          className="site-mobile-nav max-h-[calc(100dvh-6.25rem)] overflow-y-auto overscroll-contain border-t border-slate-200/80 bg-white lg:hidden"
          aria-label={t('header.mobileNavigation')}
        >
          <div className="site-container space-y-1 py-4">

            {navigation.map((item) => {
              if (item.key === 'nav.categories') {
                return <MobileCategoriesMenu key={item.key} onNavigate={() => setMobileMenuOpen(false)} />;
              }
              const repair = item.key === 'nav.repair';
              return (
                <Link prefetch={false}
                  key={item.key}
                  href={href(item.href)}
                  className={cn('site-mobile-link', repair && '!text-[var(--site-accent-strong)]')}
                  aria-current={isActive(item.href) ? 'page' : undefined}
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <span className="flex items-center gap-2">
                    {repair ? <WrenchScrewdriverIcon className="h-4 w-4" aria-hidden="true" /> : null}
                    {t(item.key)}
                  </span>
                  <ChevronRightIcon className="h-4 w-4 text-slate-300" aria-hidden="true" />
                </Link>
              );
            })}

            <div className="grid gap-2 border-t border-slate-100 pt-4">
              <Link prefetch={false}
                href={href('/track-order')}
                className="site-btn site-btn-outline site-btn-sm w-full"
                onClick={() => setMobileMenuOpen(false)}
              >
                <TruckIcon className="h-4 w-4" aria-hidden="true" />
                {t('header.trackOrder')}
              </Link>
              {!isAuthenticated && (
                <div className="grid grid-cols-2 gap-2">
                  <Link prefetch={false}
                    href="/login"
                    className="site-btn site-btn-outline site-btn-sm"
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    {t('header.login')}
                  </Link>
                  <Link prefetch={false}
                    href="/register"
                    className="site-btn site-btn-primary site-btn-sm"
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    {t('header.register')}
                  </Link>
                </div>
              )}
            </div>
          </div>
        </nav>
      )}

      {/* Dim the page while the search popover is open on tablet widths */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-[-2] bg-slate-950/30 backdrop-blur-[2px] xl:hidden"
          onClick={() => setSearchOpen(false)}
        />
      )}
    </header>
  );
}

export default Header;

// --- Categories Dropdown (desktop) ---
function CategoriesDropdown({ active = false }: { active?: boolean }) {
  const { locale, t, href } = usePublicI18n();
  const [shouldLoad, setShouldLoad] = useState(false);
  const { data: fetchedCategories = [] } = useQuery<Category[]>({
    queryKey: queryKeys.categories.tree(),
    queryFn: () => CategoryService.getCategoriesLite(),
    enabled: shouldLoad,
    staleTime: 5 * 60 * 1000,
  });
  const categories = useMemo(
    () => fetchedCategories.map((item) => localizeCategoryContent(item, locale)),
    [fetchedCategories, locale],
  );

  const [hoverPath, setHoverPath] = useState<number[]>([]);
  const [categorySearch, setCategorySearch] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const columnContainer = useRef<HTMLDivElement>(null);

  const byId = useMemo(() => {
    const m = new Map<number, Category>();
    const walk = (nodes: Category[]) => {
      for (const n of nodes) {
        m.set(n.id, n);
        if (Array.isArray(n.children) && n.children.length > 0) walk(n.children);
      }
    };
    walk(categories);
    return m;
  }, [categories]);

  const matches = useMemo(() => {
    const query = categorySearch.trim().toLowerCase();
    return query ? [...byId.values()].filter((category) => `${category.name} ${category.path || ''}`.toLowerCase().includes(query)) : [];
  }, [byId, categorySearch]);

  useEffect(() => {
    const panel = columnContainer.current;
    if (panel) panel.scrollLeft = panel.scrollWidth;
  }, [hoverPath.length]);

  const columns = useMemo(() => {
    const out: Category[][] = [];
    if (Array.isArray(categories) && categories.length > 0) out.push(categories);
    for (const id of hoverPath) {
      const node = byId.get(id);
      if (!node || !Array.isArray(node.children) || node.children.length === 0) break;
      out.push(node.children);
    }
    return out;
  }, [categories, byId, hoverPath]);

  const setHoverAtLevel = (level: number, id: number) => {
    setHoverPath((prev) => [...prev.slice(0, level), id]);
  };

  return (
    <div
      className="relative"
      onMouseEnter={() => { setShouldLoad(true); setMenuOpen(true); }}
      onMouseLeave={() => setMenuOpen(false)}
      onFocusCapture={() => { setShouldLoad(true); setMenuOpen(true); }}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false); }}
      onKeyDown={(event) => { if (event.key === 'Escape') { setMenuOpen(false); event.stopPropagation(); } }}
    >
      <Link
        href={href('/categories')}
        aria-expanded={menuOpen}
        aria-controls="desktop-category-menu"
        aria-current={active ? 'page' : undefined}
        data-open={menuOpen ? 'true' : undefined}
        className="site-nav-link"
      >
        {t('nav.categories')}
        <ChevronDownIcon className={cn('h-3.5 w-3.5 transition-transform duration-300', menuOpen && 'rotate-180')} aria-hidden="true" />
      </Link>
      {/* Invisible bridge to prevent hover gap */}
      <div className="absolute left-0 top-full h-3 w-full bg-transparent"></div>
      {/* Dropdown Panel */}
      {Array.isArray(categories) && categories.length > 0 && (
        <div
          id="desktop-category-menu"
          hidden={!menuOpen}
          className="site-popover absolute left-0 top-full z-50 mt-2 w-[min(780px,65vw)] overflow-hidden p-4"
        >
          <div className="mb-3 flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h3 className="site-kicker">{t('header.productCategories')}</h3>
            <div className="relative w-56">
              <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input type="search" value={categorySearch} onChange={(event) => setCategorySearch(event.target.value)} aria-label={t('header.searchCategories')} placeholder={t('header.searchCategories')} className="site-search-input !h-9 !pl-9 text-sm" />
            </div>
          </div>
          {categorySearch.trim() ? (
            <ul className="h-[min(480px,60vh)] space-y-1 overflow-y-auto overscroll-contain">
              {matches.map((category) => <li key={category.id}><Link prefetch={false} href={href(`/categories/${category.path || category.slug}`)} onClick={() => setMenuOpen(false)} className="block rounded-lg px-3 py-2 text-sm text-slate-800 transition-colors hover:bg-[var(--site-primary-soft)]"><span className="block font-semibold">{category.name}</span><span className="block break-words text-xs text-slate-500">{category.path}</span></Link></li>)}
              {matches.length === 0 && <li className="p-3 text-sm text-slate-500">{t('header.noCategories')}</li>}
            </ul>
          ) : <div ref={columnContainer} className="flex gap-3 overflow-x-auto overscroll-contain">
            {columns.map((col, level) => (
              <div key={`${level}-${hoverPath[level - 1] || 'root'}`} data-category-level={level} className="site-mobile-nav h-[min(480px,60vh)] w-60 shrink-0 overflow-y-auto overscroll-contain border-r border-slate-100 pr-2 last:border-0">
                <ul className="space-y-0.5">
                  {col.map((cat) => {
                    const hasChildren = Array.isArray(cat.children) && cat.children.length > 0;
                    const isActive = hoverPath[level] === cat.id;
                    return (
                      <li key={cat.id}>
                        <Link
                          href={href(`/categories/${cat.path || cat.slug}`)}
                          onMouseEnter={() => setHoverAtLevel(level, cat.id)}
                          onFocus={() => setHoverAtLevel(level, cat.id)}
                          onClick={() => setMenuOpen(false)}
                          prefetch={false}
                          scroll={false}
                          className={cn(
                            'flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                            isActive ? 'bg-[var(--site-primary-soft)] text-[var(--site-primary)]' : 'text-slate-800 hover:bg-slate-50 hover:text-[var(--site-primary)]'
                          )}
                        >
                          <span className="min-w-0 flex-1 truncate">{cat.name}</span>
                          {hasChildren ? <ChevronRightIcon className={cn('h-4 w-4 transition-transform', isActive ? 'translate-x-0.5 text-[var(--site-primary)]' : 'text-slate-400')} /> : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>}
        </div>
      )}
    </div>
  );
}

function MobileCategoriesMenu({ onNavigate }: { onNavigate: () => void }) {
  const { locale, t } = usePublicI18n();
  const [open, setOpen] = useState(false);
  const { data: fetchedCategories = [] } = useQuery<Category[]>({
    queryKey: queryKeys.categories.tree(),
    queryFn: () => CategoryService.getCategoriesLite(),
    enabled: open,
    staleTime: 5 * 60 * 1000,
  });
  const categories = useMemo(
    () => fetchedCategories.map((item) => localizeCategoryContent(item, locale)),
    [fetchedCategories, locale],
  );

  const [openIds, setOpenIds] = useState<Set<number>>(new Set());
  const toggle = (id: number) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div>
      <button
        type="button"
        className="site-mobile-link"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{t('nav.categories')}</span>
        <ChevronDownIcon className={cn('h-4 w-4 text-slate-400 transition-transform duration-300', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && Array.isArray(categories) && categories.length > 0 && (
        <div className="site-mobile-nav ml-3 mt-1 space-y-1 border-l-2 border-[var(--site-primary-soft)] pl-2">
          <MobileCategoryTree categories={categories} level={0} onNavigate={onNavigate} openIds={openIds} onToggle={toggle} />
        </div>
      )}
    </div>
  );
}

function MobileCategoryTree({
  categories,
  level,
  onNavigate,
  openIds,
  onToggle,
}: {
  categories: Category[];
  level: number;
  onNavigate: () => void;
  openIds: Set<number>;
  onToggle: (id: number) => void;
}) {
  const { href } = usePublicI18n();
  return (
    <div className="space-y-0.5">
      {categories.map((cat) => (
        <div key={cat.id}>
          <div className="flex items-center gap-2 py-0.5" style={{ paddingLeft: level * 12 }}>
            {Array.isArray(cat.children) && cat.children.length > 0 ? (
              <button
                type="button"
                onClick={() => onToggle(cat.id)}
                className="rounded-md p-1 text-slate-500 transition-colors hover:bg-[var(--site-primary-soft)] hover:text-[var(--site-primary)]"
                aria-label={openIds.has(cat.id) ? 'Collapse' : 'Expand'}
              >
                <ChevronRightIcon className={cn('h-4 w-4 transition-transform duration-200', openIds.has(cat.id) && 'rotate-90')} />
              </button>
            ) : (
              <span className="w-6" />
            )}

            <Link prefetch={false}
              href={href(`/categories/${cat.path || cat.slug}`)}
              className="block rounded-md px-1.5 py-1 text-sm text-slate-700 transition-colors hover:text-[var(--site-primary)]"
              onClick={onNavigate}
              scroll={false}
            >
              {cat.name}
            </Link>
          </div>

          {Array.isArray(cat.children) && cat.children.length > 0 && openIds.has(cat.id) && (
            <MobileCategoryTree
              categories={cat.children}
              level={level + 1}
              onNavigate={onNavigate}
              openIds={openIds}
              onToggle={onToggle}
            />
          )}
        </div>
      ))}
    </div>
  );
}
