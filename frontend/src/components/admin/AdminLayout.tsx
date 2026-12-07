'use client';

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  ReactNode,
  useMemo,
  useCallback,
  type ComponentType,
  type SVGProps,
} from 'react';
import Link from 'next/link';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bars3Icon,
  XMarkIcon,
  HomeIcon,
  CubeIcon,
  TagIcon,
  ShoppingBagIcon,
  UsersIcon,
  PhotoIcon,
  DocumentTextIcon,
  ArrowRightOnRectangleIcon,
  BellIcon,
  UserCircleIcon,
  EnvelopeIcon,
  PaperAirplaneIcon,
  TicketIcon,
  ChatBubbleLeftRightIcon,
  ArrowDownTrayIcon,
  ArrowPathIcon,
  CreditCardIcon,
  TruckIcon,
  ChartBarIcon,
  NewspaperIcon,
  ClipboardDocumentListIcon,
  ShareIcon,
  SparklesIcon,
  ScaleIcon,
  StarIcon,
  ShieldCheckIcon,
  KeyIcon,
  MagnifyingGlassIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ArrowTopRightOnSquareIcon,
  PlusIcon,
  CommandLineIcon,
  LanguageIcon,
  CheckIcon,
} from '@heroicons/react/24/outline';
import { useQuery } from '@tanstack/react-query';
import { useAuth, useLogout } from '@/hooks/useAuth';
import AuthGuard from '@/components/auth/AuthGuard';
import { useAdminI18n } from '@/lib/admin-i18n';
import { queryKeys } from '@/lib/react-query';
import { Order } from '@/types';
import { OrderService } from '@/services';
import { formatCurrency } from '@/lib/utils';

// Lazy-load the floating AI assistant so its markdown/tool bundle never slows
// down initial admin hydration, while staying persistently mounted across pages.
const AIAgentAssistant = dynamic(
  () => import('@/components/admin/AIAgentAssistant'),
  { ssr: false }
);

type NavIcon = ComponentType<SVGProps<SVGSVGElement>>;

interface NavItem {
  key: string;
  name: string;
  zhFallback: string;
  href: string;
  icon: NavIcon;
  keywords?: string;
}

interface NavGroup {
  id: string;
  en: string;
  zh: string;
  items: NavItem[];
}

const NAVIGATION_GROUPS: NavGroup[] = [
  {
    id: 'overview',
    en: 'Overview',
    zh: '概览分析',
    items: [
      { key: 'nav.dashboard', name: 'Dashboard', zhFallback: '控制面板', href: '/admin', icon: HomeIcon, keywords: 'home stats overview kpi 首页 仪表盘 概览' },
      { key: 'nav.analytics', name: 'Visitor Analytics', zhFallback: '访客分析', href: '/admin/analytics', icon: ChartBarIcon, keywords: 'traffic visitors map countries 流量 统计 访客' },
    ],
  },
  {
    id: 'catalog',
    en: 'Catalog',
    zh: '商品目录',
    items: [
      { key: 'nav.products', name: 'Products', zhFallback: '产品管理', href: '/admin/products', icon: CubeIcon, keywords: 'sku inventory items fanuc 产品 商品 库存' },
      { key: 'nav.categories', name: 'Categories', zhFallback: '分类管理', href: '/admin/categories', icon: TagIcon, keywords: 'taxonomy tree 分类 目录' },
      { key: 'nav.ebayDrafts', name: 'eBay Drafts', zhFallback: 'eBay 采集草稿', href: '/admin/ebay-import-drafts', icon: ClipboardDocumentListIcon, keywords: 'ebay import drafts market 采集 草稿' },
      { key: 'nav.media', name: 'Media Library', zhFallback: '媒体库', href: '/admin/media', icon: PhotoIcon, keywords: 'images photos upload watermark 图片 媒体' },
      { key: 'nav.reviews', name: 'Product Reviews', zhFallback: '产品评价', href: '/admin/reviews', icon: StarIcon, keywords: 'ratings feedback 评论 评价' },
      { key: 'nav.specDrafts', name: 'Spec Drafts', zhFallback: '规格草稿', href: '/admin/spec-drafts', icon: ClipboardDocumentListIcon, keywords: 'specs draft parameters 规格 参数' },
    ],
  },
  {
    id: 'commerce',
    en: 'Commerce',
    zh: '订单与交易',
    items: [
      { key: 'nav.orders', name: 'Orders', zhFallback: '订单管理', href: '/admin/orders', icon: ShoppingBagIcon, keywords: 'sales checkout fulfillment 订单 交易' },
      { key: 'nav.customers', name: 'Customers', zhFallback: '客户管理', href: '/admin/customers', icon: UserCircleIcon, keywords: 'buyers clients accounts 客户 买家' },
      { key: 'nav.tickets', name: 'Support Tickets', zhFallback: '工单支持', href: '/admin/tickets', icon: ChatBubbleLeftRightIcon, keywords: 'helpdesk support 售后 工单' },
      { key: 'nav.coupons', name: 'Coupon Management', zhFallback: '优惠券', href: '/admin/coupons', icon: TicketIcon, keywords: 'discount promo code 折扣 优惠券' },
      { key: 'nav.shipping', name: 'Shipping Rates', zhFallback: '运费模板', href: '/admin/shipping-rates', icon: TruckIcon, keywords: 'freight dhl fedex weight 物流 运费' },
      { key: 'nav.commercePolicy', name: 'Commerce Policy', zhFallback: '商务政策', href: '/admin/commerce-policy', icon: ScaleIcon, keywords: 'warranty lead time return 质保 政策' },
    ],
  },
  {
    id: 'content',
    en: 'Content & CRM',
    zh: '内容与营销',
    items: [
      { key: 'nav.homepage', name: 'Homepage Content', zhFallback: '首页装修', href: '/admin/homepage', icon: DocumentTextIcon, keywords: 'hero banner visual editor 首页 内容 装修' },
      { key: 'nav.news', name: 'News & Articles', zhFallback: '新闻与文章', href: '/admin/news', icon: NewspaperIcon, keywords: 'blog posts articles 新闻 博客 文章' },
      { key: 'nav.sitePages', name: 'Site Pages', zhFallback: '站点页面', href: '/admin/site-pages', icon: DocumentTextIcon, keywords: 'about contact faq policy 页面' },
      { key: 'nav.socialMedia', name: 'Social Media', zhFallback: '社交媒体', href: '/admin/social-media', icon: ShareIcon, keywords: 'youtube linkedin facebook 社交' },
      { key: 'nav.contacts', name: 'Contact Messages', zhFallback: '客户询盘', href: '/admin/contacts', icon: EnvelopeIcon, keywords: 'inquiry rfq quote messages 留言 询盘' },
      { key: 'nav.email', name: 'Email', zhFallback: '邮件设置', href: '/admin/email', icon: PaperAirplaneIcon, keywords: 'smtp resend notifications 邮件' },
    ],
  },
  {
    id: 'ai-seo',
    en: 'AI & SEO',
    zh: '智能与 SEO',
    items: [
      { key: 'nav.aiAssistant', name: 'AI Assistant', zhFallback: 'AI 智能助手', href: '/admin/ai-assistant', icon: SparklesIcon, keywords: 'agent llm prompt model 智能 助手' },
      { key: 'nav.aiSeo', name: 'AI SEO Records', zhFallback: 'AI SEO 任务', href: '/admin/ai-seo', icon: SparklesIcon, keywords: 'seo jobs optimization translation 优化' },
      { key: 'nav.indexnow', name: 'IndexNow / Bing', zhFallback: 'IndexNow 推送', href: '/admin/indexnow', icon: BellIcon, keywords: 'bing search indexing sitemap 索引 推送' },
    ],
  },
  {
    id: 'system',
    en: 'System',
    zh: '系统与安全',
    items: [
      { key: 'nav.users', name: 'All Users', zhFallback: '管理员用户', href: '/admin/users', icon: UsersIcon, keywords: 'admins roles permissions 用户 权限' },
      { key: 'nav.paypal', name: 'PayPal', zhFallback: 'PayPal 支付', href: '/admin/paypal', icon: CreditCardIcon, keywords: 'payment gateway checkout 支付' },
      { key: 'nav.turnstile', name: 'Human Verification', zhFallback: '人机验证', href: '/admin/turnstile', icon: ShieldCheckIcon, keywords: 'cloudflare captcha security 安全 验证' },
      { key: 'nav.googleLogin', name: 'Google Sign-in', zhFallback: 'Google 登录', href: '/admin/google-login', icon: KeyIcon, keywords: 'google oauth login sso client id secret 谷歌 登录 注册' },
      { key: 'nav.cache', name: 'Cache & CDN', zhFallback: '缓存与 CDN', href: '/admin/cache', icon: ArrowPathIcon, keywords: 'redis revalidate cloudflare 缓存 清理' },
      { key: 'nav.backup', name: 'Backup & Restore', zhFallback: '备份与恢复', href: '/admin/backup', icon: ArrowDownTrayIcon, keywords: 'mysql dump export restore 备份 恢复' },
    ],
  },
];

const FLAT_NAVIGATION: Array<NavItem & { groupId: string; groupEn: string; groupZh: string }> =
  NAVIGATION_GROUPS.flatMap((group) =>
    group.items.map((item) => ({
      ...item,
      groupId: group.id,
      groupEn: group.en,
      groupZh: group.zh,
    }))
  );

const LAST_SEEN_ORDER_ID_KEY = 'fanuc_admin_last_seen_order_id';
const SIDEBAR_COLLAPSED_KEY = 'vibocnc_admin_sidebar_collapsed';
const COLLAPSED_GROUPS_KEY = 'vibocnc_admin_collapsed_groups';

// Context flag so AdminLayout inside individual pages becomes a zero-cost
// passthrough when AdminPersistentShell is already mounted in AdminProviders.
const AdminShellContext = createContext(false);

interface AdminLayoutProps {
  children: ReactNode;
}

function getInitials(name?: string | null): string {
  if (!name) return 'AD';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function AdminShellInner({ children }: AdminLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [sidebarQuery, setSidebarQuery] = useState('');
  const [isNotificationOpen, setIsNotificationOpen] = useState(false);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [commandIndex, setCommandIndex] = useState(0);
  const [lastSeenOrderId, setLastSeenOrderId] = useState<number | null>(null);
  const [notificationStateReady, setNotificationStateReady] = useState(false);
  const [isNavigating, setIsNavigating] = useState(false);

  const pathname = usePathname();
  const router = useRouter();
  const { user } = useAuth();
  const logoutMutation = useLogout();
  const { locale, setLocale, t } = useAdminI18n();

  const mainRef = useRef<HTMLElement | null>(null);
  const notificationPanelRef = useRef<HTMLDivElement | null>(null);
  const commandInputRef = useRef<HTMLInputElement | null>(null);
  const prefetchedRoutesRef = useRef<Set<string>>(new Set());

  // Restore persisted sidebar preferences once.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1') {
        setSidebarCollapsed(true);
      }
      const rawGroups = window.localStorage.getItem(COLLAPSED_GROUPS_KEY);
      if (rawGroups) {
        const parsed = JSON.parse(rawGroups) as Record<string, boolean>;
        if (parsed && typeof parsed === 'object') {
          setCollapsedGroups(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const toggleGroup = useCallback((groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      try {
        window.localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Hover/focus prefetching so sidebar clicks feel instant without flooding
  // the network on initial mount.
  const handlePrefetch = useCallback(
    (href: string) => {
      if (prefetchedRoutesRef.current.has(href)) return;
      prefetchedRoutesRef.current.add(href);
      try {
        router.prefetch(href);
      } catch {
        // ignore
      }
    },
    [router]
  );

  // Stop the slim top transition progress bar as soon as pathname settles.
  useEffect(() => {
    setIsNavigating(false);
    setSidebarOpen(false);
  }, [pathname]);

  const startNavigationFeedback = useCallback(
    (href: string) => {
      if (href !== pathname) {
        setIsNavigating(true);
      }
    },
    [pathname]
  );

  // Determine active navigation item (longest prefix match handles nested routes).
  const activeNav = useMemo(() => {
    return [...FLAT_NAVIGATION]
      .sort((a, b) => b.href.length - a.href.length)
      .find((item) => pathname === item.href || pathname.startsWith(item.href + '/'));
  }, [pathname]);

  // Global Cmd+K / Ctrl+K shortcut for Command Palette.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandOpen((prev) => {
          const next = !prev;
          if (next) {
            setCommandQuery('');
            setCommandIndex(0);
          }
          return next;
        });
      } else if (e.key === 'Escape' && isCommandOpen) {
        setIsCommandOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCommandOpen]);

  useEffect(() => {
    if (isCommandOpen) {
      requestAnimationFrame(() => commandInputRef.current?.focus());
    }
  }, [isCommandOpen]);

  const handleLogout = () => {
    logoutMutation.mutate();
  };

  // Optimized order notifications polling: avoids hammering API on every route switch.
  const { data: recentOrdersData, isFetching: isRecentOrdersFetching } = useQuery({
    queryKey: queryKeys.orders.recent(),
    queryFn: () => OrderService.getOrders({ page: 1, page_size: 20 }),
    enabled: !!user,
    refetchInterval: 45000,
    refetchIntervalInBackground: false,
    staleTime: 30000,
    placeholderData: (prev) => prev,
  });

  const recentOrders = useMemo<Order[]>(() => recentOrdersData?.data ?? [], [recentOrdersData]);

  const persistLastSeenOrderId = useCallback((orderId: number) => {
    setLastSeenOrderId(orderId);
    try {
      window.localStorage.setItem(LAST_SEEN_ORDER_ID_KEY, String(orderId));
    } catch {
      // ignore
    }
  }, []);

  const markOrderNotificationsAsRead = useCallback(() => {
    if (!notificationStateReady || recentOrders.length === 0) return;
    const newestOrderId = recentOrders[0].id;
    if (!Number.isFinite(newestOrderId) || newestOrderId <= 0) return;
    if (lastSeenOrderId !== null && newestOrderId <= lastSeenOrderId) return;
    persistLastSeenOrderId(newestOrderId);
  }, [notificationStateReady, recentOrders, lastSeenOrderId, persistLastSeenOrderId]);

  const closeNotificationPanel = useCallback(() => {
    setIsNotificationOpen(false);
    markOrderNotificationsAsRead();
  }, [markOrderNotificationsAsRead]);

  const handleNotificationToggle = useCallback(() => {
    setIsNotificationOpen((prev) => {
      if (prev) {
        markOrderNotificationsAsRead();
        return false;
      }
      return true;
    });
  }, [markOrderNotificationsAsRead]);

  const newOrders = useMemo<Order[]>(() => {
    if (!notificationStateReady || lastSeenOrderId === null) return [];
    return recentOrders.filter((order) => order.id > lastSeenOrderId);
  }, [notificationStateReady, lastSeenOrderId, recentOrders]);

  const unreadOrderCount = newOrders.length;

  const formatNotificationTime = useCallback(
    (createdAt: string) => {
      const date = new Date(createdAt);
      if (Number.isNaN(date.getTime())) return createdAt;
      return date.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    },
    [locale]
  );

  // Persist and restore main scroll position per route.
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const key = `admin-scroll:${pathname}`;

    try {
      const raw = window.sessionStorage.getItem(key);
      const y = raw ? Number(raw) : 0;
      if (Number.isFinite(y) && y > 0) {
        requestAnimationFrame(() => {
          el.scrollTop = y;
        });
      } else {
        el.scrollTop = 0;
      }
    } catch {
      el.scrollTop = 0;
    }

    const onScroll = () => {
      try {
        window.sessionStorage.setItem(key, String(el.scrollTop || 0));
      } catch {
        // ignore
      }
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      try {
        window.sessionStorage.setItem(key, String(el.scrollTop || 0));
      } catch {
        // ignore
      }
    };
  }, [pathname]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(LAST_SEEN_ORDER_ID_KEY);
      if (raw !== null) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          setLastSeenOrderId(parsed);
        }
      }
    } catch {
      // ignore
    } finally {
      setNotificationStateReady(true);
    }
  }, []);

  useEffect(() => {
    if (!notificationStateReady || lastSeenOrderId !== null || recentOrders.length === 0) return;
    const newestOrderId = recentOrders[0].id;
    if (!Number.isFinite(newestOrderId) || newestOrderId <= 0) return;
    persistLastSeenOrderId(newestOrderId);
  }, [notificationStateReady, lastSeenOrderId, recentOrders, persistLastSeenOrderId]);

  useEffect(() => {
    if (!isNotificationOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (!notificationPanelRef.current) return;
      if (notificationPanelRef.current.contains(event.target as Node)) return;
      closeNotificationPanel();
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeNotificationPanel();
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isNotificationOpen, closeNotificationPanel]);

  const getItemLabel = useCallback(
    (item: NavItem) => t(item.key, locale === 'zh' ? item.zhFallback : item.name),
    [locale, t]
  );

  // Filter sidebar groups when user types in sidebar filter box.
  const filteredGroups = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    if (!q) return NAVIGATION_GROUPS;
    return NAVIGATION_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        const label = getItemLabel(item).toLowerCase();
        return (
          label.includes(q) ||
          item.name.toLowerCase().includes(q) ||
          item.zhFallback.toLowerCase().includes(q) ||
          (item.keywords && item.keywords.toLowerCase().includes(q))
        );
      }),
    })).filter((g) => g.items.length > 0);
  }, [sidebarQuery, getItemLabel]);

  // Command palette entries (routes + quick actions).
  interface PaletteEntry {
    id: string;
    label: string;
    sublabel: string;
    icon: NavIcon;
    href?: string;
    action?: () => void;
    badge?: string;
  }

  const commandEntries = useMemo<PaletteEntry[]>(() => {
    const q = commandQuery.trim().toLowerCase();
    const quickActions: PaletteEntry[] = [
      {
        id: 'action-new-product',
        label: locale === 'zh' ? '新增产品' : 'Create New Product',
        sublabel: locale === 'zh' ? '快捷操作 · 跳转到新建商品页面' : 'Quick Action · Add a product to inventory',
        icon: PlusIcon,
        href: '/admin/products/new',
        badge: locale === 'zh' ? '快捷' : 'Action',
      },
      {
        id: 'action-storefront',
        label: locale === 'zh' ? '打开前台站点 (vibocnc.com)' : 'Open Live Storefront',
        sublabel: locale === 'zh' ? '在新标签页预览前台网站' : 'Preview public storefront in a new tab',
        icon: ArrowTopRightOnSquareIcon,
        action: () => window.open('/', '_blank', 'noopener,noreferrer'),
        badge: locale === 'zh' ? '外链' : 'Site',
      },
      {
        id: 'action-toggle-locale',
        label: locale === 'zh' ? '切换界面语言为 English' : 'Switch Interface Language to 中文',
        sublabel: locale === 'zh' ? '即时切换后台中英文界面' : 'Toggle admin panel language instantly',
        icon: LanguageIcon,
        action: () => setLocale(locale === 'zh' ? 'en' : 'zh'),
        badge: locale === 'zh' ? 'EN' : '中文',
      },
      {
        id: 'action-toggle-sidebar',
        label: sidebarCollapsed
          ? locale === 'zh'
            ? '展开左侧导航栏'
            : 'Expand Sidebar'
          : locale === 'zh'
            ? '收起左侧导航栏（极简图标模式）'
            : 'Collapse Sidebar to Compact Rail',
        sublabel: locale === 'zh' ? '为宽数据表格腾出更多水平空间' : 'Maximize workspace width for data tables',
        icon: CommandLineIcon,
        action: toggleSidebarCollapsed,
        badge: locale === 'zh' ? '视图' : 'View',
      },
    ];

    const navEntries: PaletteEntry[] = FLAT_NAVIGATION.map((item) => ({
      id: `nav-${item.href}`,
      label: getItemLabel(item),
      sublabel: locale === 'zh' ? `${item.groupZh} · ${item.href}` : `${item.groupEn} · ${item.href}`,
      icon: item.icon,
      href: item.href,
      badge: locale === 'zh' ? item.groupZh : item.groupEn,
    }));

    const all = [...quickActions, ...navEntries];
    if (!q) return all.slice(0, 12);

    return all.filter((entry) => {
      const navMatch = FLAT_NAVIGATION.find((n) => `nav-${n.href}` === entry.id);
      const haystack = [
        entry.label,
        entry.sublabel,
        navMatch?.name || '',
        navMatch?.zhFallback || '',
        navMatch?.keywords || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [commandQuery, locale, sidebarCollapsed, setLocale, toggleSidebarCollapsed, getItemLabel]);

  const executePaletteEntry = useCallback(
    (entry: PaletteEntry) => {
      setIsCommandOpen(false);
      if (entry.action) {
        entry.action();
      } else if (entry.href) {
        startNavigationFeedback(entry.href);
        router.push(entry.href);
      }
    },
    [router, startNavigationFeedback]
  );

  const handleCommandKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCommandIndex((prev) => (commandEntries.length > 0 ? (prev + 1) % commandEntries.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCommandIndex((prev) =>
        commandEntries.length > 0 ? (prev - 1 + commandEntries.length) % commandEntries.length : 0
      );
    } else if (e.key === 'Enter' && commandEntries[commandIndex]) {
      e.preventDefault();
      executePaletteEntry(commandEntries[commandIndex]);
    }
  };

  useEffect(() => {
    setCommandIndex(0);
  }, [commandQuery]);

  const displayName = user?.full_name || user?.username || 'Admin';
  const initials = getInitials(displayName);
  const currentTitle = activeNav
    ? getItemLabel(activeNav)
    : t('admin.panel', locale === 'zh' ? '管理后台' : 'Admin Panel');
  const currentGroupTitle = activeNav
    ? locale === 'zh'
      ? activeNav.groupZh
      : activeNav.groupEn
    : locale === 'zh'
      ? '控制台'
      : 'Console';

  return (
    <AdminShellContext.Provider value={true}>
      <div className="admin-shell flex h-screen h-dvh overflow-hidden bg-[#f3f6fb] text-slate-900">
        {/* Mobile sidebar backdrop */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-xs transition-opacity lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        {/* Precision Dark Sidebar */}
        <aside
          className={`fixed inset-y-0 left-0 z-50 flex h-screen h-dvh flex-col bg-[#0b1222] text-slate-300 border-r border-slate-800/80 shadow-2xl shadow-slate-950/30 transition-[width,transform] duration-200 ease-out lg:static lg:translate-x-0 ${
            sidebarCollapsed ? 'lg:w-[76px] w-[264px]' : 'w-[264px]'
          } ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}
        >
          {/* Brand Header */}
          <div className="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
            <Link
              href="/admin"
              onClick={() => startNavigationFeedback('/admin')}
              onMouseEnter={() => handlePrefetch('/admin')}
              className={`flex items-center gap-2.5 min-w-0 ${sidebarCollapsed ? 'lg:justify-center lg:w-full' : ''}`}
            >
              {sidebarCollapsed ? (
                <div className="hidden lg:flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white font-bold text-sm shadow-md shadow-blue-600/30">
                  V
                </div>
              ) : null}
              <div className={`flex items-center gap-2.5 min-w-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                <div className="flex items-center rounded-lg bg-white/95 px-2 py-1 shadow-xs">
                  <Image
                    src="/images/vibocnc-logo-transparent.png"
                    alt="Vibocnc"
                    width={96}
                    height={22}
                    className="h-5 w-auto object-contain"
                    priority
                  />
                </div>
                <span className="inline-flex items-center rounded-md bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-blue-300 ring-1 ring-inset ring-blue-400/25">
                  Pro
                </span>
              </div>
            </Link>
            <button
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close sidebar"
            >
              <XMarkIcon className="h-5 w-5" />
            </button>
          </div>

          {/* Quick Sidebar Filter (Expanded Mode) */}
          {!sidebarCollapsed ? (
            <div className="px-3 pt-3 pb-2 shrink-0">
              <div className="relative">
                <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={sidebarQuery}
                  onChange={(e) => setSidebarQuery(e.target.value)}
                  placeholder={locale === 'zh' ? '筛选功能菜单...' : 'Filter navigation...'}
                  className="w-full rounded-lg border border-white/[0.08] bg-white/[0.04] py-1.5 pl-8 pr-7 text-xs text-slate-200 placeholder:text-slate-500 focus:border-blue-500/60 focus:bg-white/[0.07] focus:outline-none transition-colors"
                />
                {sidebarQuery && (
                  <button
                    type="button"
                    onClick={() => setSidebarQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                    aria-label="Clear filter"
                  >
                    <XMarkIcon className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="hidden lg:flex justify-center pt-3 pb-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsCommandOpen(true);
                  setCommandQuery('');
                }}
                title={locale === 'zh' ? '快速搜索 (Ctrl+K)' : 'Quick Search (Ctrl+K)'}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-400 hover:bg-white/[0.09] hover:text-white transition-colors"
              >
                <MagnifyingGlassIcon className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Categorized Navigation */}
          <nav className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2 space-y-4 admin-dark-scroll">
            {filteredGroups.map((group) => {
              const hasActiveItem = group.items.some((item) => activeNav?.href === item.href);
              const isGroupCollapsed =
                !sidebarQuery && !sidebarCollapsed && Boolean(collapsedGroups[group.id]) && !hasActiveItem;

              return (
                <div key={group.id}>
                  {!sidebarCollapsed ? (
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.id)}
                      className="mb-1 flex w-full items-center justify-between px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 hover:text-slate-300 transition-colors"
                    >
                      <span>{locale === 'zh' ? group.zh : group.en}</span>
                      <ChevronDownIcon
                        className={`h-3.5 w-3.5 transition-transform duration-150 ${
                          isGroupCollapsed ? '-rotate-90' : ''
                        }`}
                      />
                    </button>
                  ) : (
                    <div className="my-2 mx-2 h-px bg-white/[0.07] first:hidden" />
                  )}

                  {!isGroupCollapsed && (
                    <div className="space-y-0.5">
                      {group.items.map((item) => {
                        const isActive = activeNav?.href === item.href;
                        const label = getItemLabel(item);
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            prefetch={false}
                            title={sidebarCollapsed ? label : undefined}
                            onMouseEnter={() => handlePrefetch(item.href)}
                            onFocus={() => handlePrefetch(item.href)}
                            onClick={() => startNavigationFeedback(item.href)}
                            className={`group relative flex items-center rounded-lg text-[13px] font-medium transition-all duration-150 ${
                              sidebarCollapsed ? 'lg:justify-center lg:px-0 px-3 py-2' : 'px-3 py-2'
                            } ${
                              isActive
                                ? 'bg-gradient-to-r from-blue-600/90 to-blue-500/80 text-white shadow-md shadow-blue-950/40'
                                : 'text-slate-300/90 hover:bg-white/[0.06] hover:text-white'
                            }`}
                          >
                            {isActive && (
                              <span className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full bg-orange-400" />
                            )}
                            <item.icon
                              className={`h-[18px] w-[18px] shrink-0 transition-colors ${
                                sidebarCollapsed ? 'lg:mr-0 mr-3' : 'mr-2.5'
                              } ${
                                isActive
                                  ? 'text-white'
                                  : 'text-slate-400 group-hover:text-blue-300'
                              }`}
                            />
                            <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                              {label}
                            </span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {filteredGroups.length === 0 && (
              <div className="px-3 py-8 text-center text-xs text-slate-500">
                {locale === 'zh' ? '没有匹配的菜单项' : 'No matching sections'}
              </div>
            )}
          </nav>

          {/* Sidebar Footer: Collapse + User Info */}
          <div className="shrink-0 border-t border-white/[0.08] bg-[#080e1b]/90 p-3">
            <div className={`flex items-center gap-2.5 ${sidebarCollapsed ? 'lg:justify-center' : ''}`}>
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-xs font-bold text-white shadow-sm">
                {initials}
              </div>
              <div className={`min-w-0 flex-1 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                <p className="truncate text-xs font-semibold text-white">{displayName}</p>
                <p className="truncate text-[11px] uppercase tracking-wider text-slate-400">
                  {user?.role || 'admin'}
                </p>
              </div>
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                title={
                  sidebarCollapsed
                    ? locale === 'zh'
                      ? '展开侧边栏'
                      : 'Expand sidebar'
                    : locale === 'zh'
                      ? '收起侧边栏'
                      : 'Collapse sidebar'
                }
                className="hidden lg:inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-400 hover:bg-white/[0.1] hover:text-white transition-colors"
              >
                {sidebarCollapsed ? (
                  <ChevronRightIcon className="h-4 w-4" />
                ) : (
                  <ChevronLeftIcon className="h-4 w-4" />
                )}
              </button>
            </div>
            {!sidebarCollapsed && (
              <button
                onClick={handleLogout}
                className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-300 transition-colors"
              >
                <ArrowRightOnRectangleIcon className="h-4 w-4" />
                {t('action.signOut', locale === 'zh' ? '退出登录' : 'Sign out')}
              </button>
            )}
          </div>
        </aside>

        {/* Main Workspace */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {/* Ultra-slim Route Transition Progress Indicator */}
          {isNavigating && (
            <div className="pointer-events-none absolute inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-blue-100">
              <div className="admin-progress-bar h-full w-1/2 bg-gradient-to-r from-blue-500 via-indigo-500 to-orange-500" />
            </div>
          )}

          {/* Glassmorphic Topbar */}
          <header className="sticky top-0 z-30 shrink-0 border-b border-slate-200/80 bg-white/85 backdrop-blur-md">
            <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
              {/* Left: Mobile menu + Breadcrumb Title */}
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <button
                  className="-ml-1 shrink-0 rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 lg:hidden"
                  onClick={() => setSidebarOpen(true)}
                  aria-label={t('admin.menu', 'Menu')}
                >
                  <Bars3Icon className="h-5 w-5" />
                </button>

                <div className="min-w-0">
                  <div className="hidden sm:flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                    <span>Vibocnc</span>
                    <span>/</span>
                    <span>{currentGroupTitle}</span>
                  </div>
                  <h1 className="truncate text-base font-semibold tracking-tight text-slate-900 sm:text-lg">
                    {currentTitle}
                  </h1>
                </div>
              </div>

              {/* Center/Right: Command Trigger + Quick Utilities */}
              <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
                {/* Command Palette Trigger */}
                <button
                  type="button"
                  onClick={() => {
                    setIsCommandOpen(true);
                    setCommandQuery('');
                  }}
                  className="group flex items-center gap-2 rounded-xl border border-slate-200/90 bg-slate-50/90 px-2.5 py-1.5 text-xs text-slate-500 hover:border-blue-300 hover:bg-white hover:text-slate-800 transition-all sm:px-3"
                  title={locale === 'zh' ? '快速跳转 (Ctrl+K)' : 'Quick Jump (Ctrl+K)'}
                >
                  <MagnifyingGlassIcon className="h-4 w-4 text-slate-400 group-hover:text-blue-600" />
                  <span className="hidden md:inline">
                    {locale === 'zh' ? '快速跳转或搜索...' : 'Quick jump...'}
                  </span>
                  <kbd className="hidden sm:inline-flex items-center rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-400 shadow-2xs">
                    ⌘K
                  </kbd>
                </button>

                {/* Open Live Storefront */}
                <a
                  href="/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hidden xl:inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-blue-300 hover:text-blue-600 transition-colors"
                >
                  <span>{locale === 'zh' ? '访问前台' : 'Storefront'}</span>
                  <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
                </a>

                {/* Segmented Language Switcher */}
                <div
                  className="inline-flex items-center rounded-xl border border-slate-200/90 bg-slate-100/80 p-0.5 text-xs font-medium"
                  role="group"
                  aria-label="Language"
                >
                  <button
                    type="button"
                    onClick={() => setLocale('en')}
                    className={`rounded-lg px-2 py-1 transition-all ${
                      locale === 'en'
                        ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    onClick={() => setLocale('zh')}
                    className={`rounded-lg px-2 py-1 transition-all ${
                      locale === 'zh'
                        ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    中文
                  </button>
                </div>

                {/* Notifications */}
                <div className="relative" ref={notificationPanelRef}>
                  <button
                    onClick={handleNotificationToggle}
                    className={`relative flex h-9 w-9 items-center justify-center rounded-xl border transition-colors ${
                      isNotificationOpen
                        ? 'border-blue-200 bg-blue-50 text-blue-600'
                        : 'border-slate-200/90 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-800'
                    }`}
                    aria-haspopup="menu"
                    aria-expanded={isNotificationOpen}
                    aria-label={t('orders.notice.button', locale === 'zh' ? '订单提醒' : 'Order notifications')}
                    title={t('orders.notice.button', locale === 'zh' ? '订单提醒' : 'Order notifications')}
                  >
                    <BellIcon className="h-[18px] w-[18px]" />
                    {unreadOrderCount > 0 && (
                      <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white ring-2 ring-white">
                        {unreadOrderCount > 99 ? '99+' : unreadOrderCount}
                      </span>
                    )}
                  </button>

                  {isNotificationOpen && (
                    <div className="fixed inset-x-3 top-16 z-50 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/15 sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96">
                      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-3">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">
                            {t('orders.notice.title', locale === 'zh' ? '新订单提醒' : 'New Order Alerts')}
                          </h3>
                          {unreadOrderCount > 0 && (
                            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-600">
                              {unreadOrderCount}
                            </span>
                          )}
                        </div>
                        {isRecentOrdersFetching && (
                          <span className="text-[11px] text-slate-400">
                            {t('orders.notice.refreshing', locale === 'zh' ? '同步中...' : 'Syncing...')}
                          </span>
                        )}
                      </div>

                      <div className="max-h-80 overflow-y-auto">
                        {newOrders.length > 0 ? (
                          <ul className="divide-y divide-slate-100">
                            {newOrders.slice(0, 10).map((order) => (
                              <li key={order.id}>
                                <Link
                                  href={`/admin/orders/${order.id}`}
                                  prefetch={false}
                                  onClick={() => {
                                    startNavigationFeedback(`/admin/orders/${order.id}`);
                                    closeNotificationPanel();
                                  }}
                                  className="block px-4 py-3 hover:bg-blue-50/50 transition-colors"
                                >
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                      <p className="truncate font-mono text-xs font-semibold text-slate-900">
                                        #{order.order_number || order.id}
                                      </p>
                                      <p className="mt-0.5 truncate text-xs text-slate-500">
                                        {order.customer_name || order.customer_email}
                                      </p>
                                    </div>
                                    <p className="whitespace-nowrap font-semibold tabular-nums text-xs text-emerald-600">
                                      {formatCurrency(order.total_amount || 0, order.currency || 'USD')}
                                    </p>
                                  </div>
                                  <p className="mt-1 text-[11px] text-slate-400">
                                    {formatNotificationTime(order.created_at)}
                                  </p>
                                </Link>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
                            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                              <CheckIcon className="h-5 w-5" />
                            </div>
                            <p className="mt-2.5 text-sm font-medium text-slate-700">
                              {t('orders.notice.empty', locale === 'zh' ? '全部订单提醒已处理' : "You're all caught up")}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-400">
                              {locale === 'zh' ? '有新订单时将自动在此提示' : 'New orders will appear here automatically'}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/80 px-4 py-2.5">
                        <Link
                          href="/admin/orders"
                          prefetch={false}
                          onClick={() => {
                            startNavigationFeedback('/admin/orders');
                            closeNotificationPanel();
                          }}
                          className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                        >
                          {t('orders.notice.viewAll', locale === 'zh' ? '查看全部订单 →' : 'View all orders →')}
                        </Link>
                        {newOrders.length > 0 && (
                          <button
                            onClick={closeNotificationPanel}
                            className="text-xs font-medium text-slate-500 hover:text-slate-800"
                          >
                            {t('orders.notice.markRead', locale === 'zh' ? '全部标为已读' : 'Mark all read')}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* User Chip + Quick Logout */}
                <div className="hidden sm:flex items-center gap-2 rounded-xl border border-slate-200/90 bg-white pl-1.5 pr-2 py-1">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-[11px] font-bold text-white">
                    {initials}
                  </div>
                  <div className="hidden md:block leading-tight pr-1">
                    <p className="text-xs font-semibold text-slate-800 max-w-[110px] truncate">{displayName}</p>
                    <p className="text-[10px] uppercase tracking-wider text-slate-400">{user?.role}</p>
                  </div>
                  <button
                    onClick={handleLogout}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                    title={t('action.signOut', locale === 'zh' ? '退出登录' : 'Sign out')}
                  >
                    <ArrowRightOnRectangleIcon className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          </header>

          {/* Main Scrollable Content Area */}
          <main ref={mainRef} className="admin-main min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-[1600px] p-4 sm:p-6 lg:p-8">{children}</div>
          </main>

          {/* Persistent Lazy-Loaded AI Assistant */}
          <AIAgentAssistant />
        </div>

        {/* Command Palette Modal (Cmd+K / Ctrl+K) */}
        {isCommandOpen && (
          <div
            className="fixed inset-0 z-[70] flex items-start justify-center bg-slate-950/55 backdrop-blur-xs px-4 pt-[12vh]"
            onClick={() => setIsCommandOpen(false)}
          >
            <div
              className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl shadow-slate-950/30"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5">
                <MagnifyingGlassIcon className="h-5 w-5 shrink-0 text-blue-600" />
                <input
                  ref={commandInputRef}
                  type="text"
                  value={commandQuery}
                  onChange={(e) => setCommandQuery(e.target.value)}
                  onKeyDown={handleCommandKeyDown}
                  placeholder={
                    locale === 'zh'
                      ? '输入页面名称、功能关键词（如 订单 / SKU / SEO / 缓存）...'
                      : 'Jump to page or action (e.g. orders, sku, seo, cache)...'
                  }
                  className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                />
                <kbd className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  ESC
                </kbd>
              </div>

              <div className="max-h-[360px] overflow-y-auto p-2">
                {commandEntries.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-400">
                    {locale === 'zh' ? '未找到匹配的功能或页面' : 'No matching pages or actions'}
                  </div>
                ) : (
                  <ul className="space-y-0.5">
                    {commandEntries.map((entry, idx) => {
                      const active = idx === commandIndex;
                      const Icon = entry.icon;
                      return (
                        <li key={entry.id}>
                          <button
                            type="button"
                            onMouseEnter={() => {
                              setCommandIndex(idx);
                              if (entry.href) handlePrefetch(entry.href);
                            }}
                            onClick={() => executePaletteEntry(entry)}
                            className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                              active ? 'bg-blue-50 text-blue-900' : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <div
                                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                                  active ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'
                                }`}
                              >
                                <Icon className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium">{entry.label}</p>
                                <p className="truncate text-xs text-slate-400">{entry.sublabel}</p>
                              </div>
                            </div>
                            {entry.badge && (
                              <span
                                className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                                  active
                                    ? 'bg-blue-100 text-blue-700'
                                    : 'bg-slate-100 text-slate-500'
                                }`}
                              >
                                {entry.badge}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-400">
                <div className="flex items-center gap-3">
                  <span>↑↓ {locale === 'zh' ? '选择' : 'Navigate'}</span>
                  <span>↵ {locale === 'zh' ? '打开' : 'Open'}</span>
                </div>
                <span>Vibocnc Command Palette</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminShellContext.Provider>
  );
}

/**
 * Persistent shell mounted once in AdminProviders so sidebar, topbar,
 * notifications, command palette, and AI assistant stay alive across route switches.
 */
export function AdminPersistentShell({ children }: AdminLayoutProps) {
  return (
    <AuthGuard>
      <AdminShellInner>{children}</AdminShellInner>
    </AuthGuard>
  );
}

/**
 * Backwards-compatible wrapper used by all existing /admin/* page components.
 * When already mounted inside AdminPersistentShell, renders children directly
 * with zero extra wrapper or remount cost.
 */
export function AdminLayout({ children }: AdminLayoutProps) {
  const insidePersistentShell = useContext(AdminShellContext);
  if (insidePersistentShell) {
    return <>{children}</>;
  }
  return <AdminPersistentShell>{children}</AdminPersistentShell>;
}

export default AdminLayout;
