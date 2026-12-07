'use client';

import { useMemo, useState, useCallback, type ComponentType, type SVGProps } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  CubeIcon,
  ShoppingBagIcon,
  UsersIcon,
  CurrencyDollarIcon,
  PhotoIcon,
  ChartBarIcon,
  ArrowPathIcon,
  PlusIcon,
  ArrowUpRightIcon,
  SparklesIcon,
  ClipboardDocumentListIcon,
  TagIcon,
  ClockIcon,
  CheckCircleIcon,
  BoltIcon,
  ServerStackIcon,
} from '@heroicons/react/24/outline';
import AdminLayout from '@/components/admin/AdminLayout';
import { DashboardService } from '@/services';
import { queryKeys } from '@/lib/react-query';
import { formatCurrency } from '@/lib/utils';
import { useAdminI18n } from '@/lib/admin-i18n';
import { useAuth } from '@/hooks/useAuth';

const DashboardRevenueChart = dynamic(
  () => import('@/components/admin/DashboardRevenueChart'),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[270px] w-full items-end gap-2 px-2 pb-2 pt-8">
        {[35, 58, 42, 70, 52, 85, 63, 76, 48, 90, 68, 82].map((h, idx) => (
          <div
            key={idx}
            className="admin-shimmer flex-1 rounded-t-md"
            style={{ height: `${h}%` }}
          />
        ))}
      </div>
    ),
  }
);

const emptyStats = {
  total_products: 0,
  active_products: 0,
  featured_products: 0,
  total_categories: 0,
  total_orders: 0,
  pending_orders: 0,
  completed_orders: 0,
  monthly_orders: 0,
  total_revenue: 0,
  monthly_revenue: 0,
  total_users: 0,
  active_users: 0,
  total_banners: 0,
  total_purchase_links: 0,
};

type IconType = ComponentType<SVGProps<SVGSVGElement>>;

interface KpiCardProps {
  title: string;
  value: string;
  subtitle: string;
  badgeText: string;
  badgeTone: 'blue' | 'emerald' | 'amber' | 'violet';
  icon: IconType;
  accentGradient: string;
  href: string;
  loading?: boolean;
  progress?: number;
  onHover?: () => void;
}

const BADGE_STYLES: Record<KpiCardProps['badgeTone'], string> = {
  blue: 'bg-blue-50 text-blue-700 ring-blue-600/15',
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',
  amber: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  violet: 'bg-indigo-50 text-indigo-700 ring-indigo-600/15',
};

function KpiCard({
  title,
  value,
  subtitle,
  badgeText,
  badgeTone,
  icon: Icon,
  accentGradient,
  href,
  loading,
  progress,
  onHover,
}: KpiCardProps) {
  return (
    <Link
      href={href}
      prefetch={false}
      onMouseEnter={onHover}
      onFocus={onHover}
      className="group relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-200/90 hover:shadow-lg hover:shadow-slate-900/5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            {title}
          </p>
          {loading ? (
            <div className="admin-shimmer mt-2.5 h-8 w-28 rounded-lg" />
          ) : (
            <p className="mt-2 truncate text-2xl font-bold tracking-tight tabular-nums text-slate-900 sm:text-[26px]">
              {value}
            </p>
          )}
        </div>
        <div
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm ${accentGradient}`}
        >
          <Icon className="h-5 w-5" />
        </div>
      </div>

      {typeof progress === 'number' && !loading && (
        <div className="mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${accentGradient}`}
            style={{ width: `${Math.min(100, Math.max(4, progress))}%` }}
          />
        </div>
      )}

      <div className="mt-3.5 flex items-center justify-between gap-2 text-xs">
        {loading ? (
          <div className="admin-shimmer h-4 w-36 rounded" />
        ) : (
          <>
            <span className="truncate text-slate-500">{subtitle}</span>
            <span
              className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${BADGE_STYLES[badgeTone]}`}
            >
              {badgeText}
            </span>
          </>
        )}
      </div>

      <ArrowUpRightIcon className="pointer-events-none absolute right-3.5 bottom-3.5 h-3.5 w-3.5 text-slate-300 opacity-0 transition-all duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-blue-500 group-hover:opacity-100" />
    </Link>
  );
}

export default function AdminDashboard() {
  const { locale, t } = useAdminI18n();
  const { user } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [revenuePeriod, setRevenuePeriod] = useState<'week' | 'month' | 'year'>('month');
  const [chartMetric, setChartMetric] = useState<'revenue' | 'orders'>('revenue');
  const [includePendingOrders, setIncludePendingOrders] = useState(false);
  const [topProductsDays, setTopProductsDays] = useState<30 | 0>(30);
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);

  const prefetch = useCallback(
    (href: string) => {
      try {
        router.prefetch(href);
      } catch {
        // ignore
      }
    },
    [router]
  );

  // Dashboard statistics
  const {
    data: dashboardData,
    isLoading: isStatsLoading,
    isFetching: isStatsFetching,
    dataUpdatedAt,
  } = useQuery({
    queryKey: queryKeys.dashboard.stats(),
    queryFn: () => DashboardService.getDashboardStats(false),
    staleTime: 20_000,
    placeholderData: (prev) => prev,
  });

  // Revenue trend chart series
  const {
    data: revenueSeries,
    isLoading: isRevenueLoading,
    isFetching: isRevenueFetching,
  } = useQuery({
    queryKey: queryKeys.dashboard.revenue(revenuePeriod),
    queryFn: () => DashboardService.getRevenueData(revenuePeriod, false),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });

  // Recent orders
  const {
    data: ordersData,
    isLoading: isRecentOrdersLoading,
    error: recentOrdersError,
  } = useQuery({
    queryKey: ['dashboard', 'recent-orders', { includePending: includePendingOrders }],
    queryFn: () => DashboardService.getRecentOrders(6, includePendingOrders),
    staleTime: 20_000,
    placeholderData: (prev) => prev,
  });

  // Top products
  const {
    data: productsData,
    isLoading: isTopProductsLoading,
    error: topProductsError,
  } = useQuery({
    queryKey: ['dashboard', 'top-products', topProductsDays],
    queryFn: () => DashboardService.getTopProducts(5, topProductsDays),
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });

  const stats = dashboardData ?? emptyStats;
  const revenuePoints = useMemo(() => revenueSeries ?? [], [revenueSeries]);
  const recentOrders = ordersData ?? [];
  const topProducts = productsData ?? [];

  const handleManualRefresh = async () => {
    if (isManualRefreshing) return;
    setIsManualRefreshing(true);
    try {
      const [freshStats, freshRevenue] = await Promise.all([
        DashboardService.getDashboardStats(true),
        DashboardService.getRevenueData(revenuePeriod, true),
      ]);
      queryClient.setQueryData(queryKeys.dashboard.stats(), freshStats);
      queryClient.setQueryData(queryKeys.dashboard.revenue(revenuePeriod), freshRevenue);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'recent-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'top-products'] }),
      ]);
    } finally {
      setIsManualRefreshing(false);
    }
  };

  // Real derived KPI metrics (replaces old hardcoded percentages).
  const activeProductRate =
    stats.total_products > 0 ? Math.round((stats.active_products / stats.total_products) * 1000) / 10 : 0;
  const featuredProductRate =
    stats.active_products > 0 ? Math.round((stats.featured_products / stats.active_products) * 1000) / 10 : 0;
  const monthlyRevenueShare =
    stats.total_revenue > 0 ? Math.round((stats.monthly_revenue / stats.total_revenue) * 1000) / 10 : 0;
  const paidOrderRatio =
    stats.total_orders + stats.pending_orders > 0
      ? Math.round((stats.total_orders / (stats.total_orders + stats.pending_orders)) * 1000) / 10
      : 100;

  const periodTotals = useMemo(() => {
    const rev = revenuePoints.reduce((acc, p) => acc + (p.revenue || 0), 0);
    const ord = revenuePoints.reduce((acc, p) => acc + (p.orders || 0), 0);
    const aov = ord > 0 ? rev / ord : 0;
    return { rev, ord, aov };
  }, [revenuePoints]);

  const topProductMaxRevenue = useMemo(() => {
    return topProducts.reduce((max, item) => Math.max(max, item.revenue || 0), 0);
  }, [topProducts]);

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (locale === 'zh') {
      if (hour < 12) return '早上好';
      if (hour < 18) return '下午好';
      return '晚上好';
    }
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }, [locale]);

  const formattedUpdatedTime = useMemo(() => {
    if (!dataUpdatedAt) return '';
    return new Date(dataUpdatedAt).toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }, [dataUpdatedAt, locale]);

  const getOrderStatusBadge = (status: string) => {
    const s = String(status || '').toLowerCase();
    if (s === 'delivered' || s === 'completed') {
      return {
        label: t('orders.status.delivered', locale === 'zh' ? '已送达' : 'Delivered'),
        cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
        dot: 'bg-emerald-500',
      };
    }
    if (s === 'shipped') {
      return {
        label: t('orders.status.shipped', locale === 'zh' ? '已发货' : 'Shipped'),
        cls: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20',
        dot: 'bg-indigo-500',
      };
    }
    if (s === 'processing' || s === 'confirmed') {
      return {
        label: t('orders.status.processing', locale === 'zh' ? '处理中' : 'Processing'),
        cls: 'bg-blue-50 text-blue-700 ring-blue-600/20',
        dot: 'bg-blue-500',
      };
    }
    if (s === 'cancelled') {
      return {
        label: t('orders.status.cancelled', locale === 'zh' ? '已取消' : 'Cancelled'),
        cls: 'bg-red-50 text-red-700 ring-red-600/20',
        dot: 'bg-red-500',
      };
    }
    return {
      label: t('orders.status.pending', locale === 'zh' ? '待处理' : 'Pending'),
      cls: 'bg-amber-50 text-amber-700 ring-amber-600/20',
      dot: 'bg-amber-500',
    };
  };

  const formatShortDate = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(locale === 'zh' ? 'zh-CN' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const quickActions = [
    {
      href: '/admin/products/new',
      title: locale === 'zh' ? '新增产品' : 'Add Product',
      desc: locale === 'zh' ? '快速上架 CNC 备件与型号参数' : 'Create a new CNC part listing',
      icon: PlusIcon,
      tone: 'bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white',
    },
    {
      href: '/admin/orders',
      title: t('nav.orders', locale === 'zh' ? '订单管理' : 'Orders'),
      desc: locale === 'zh' ? '核验付款、发货追踪与订单处理' : 'Fulfill and track customer orders',
      icon: ShoppingBagIcon,
      tone: 'bg-emerald-50 text-emerald-600 group-hover:bg-emerald-600 group-hover:text-white',
    },
    {
      href: '/admin/ebay-import-drafts',
      title: t('nav.ebayDrafts', locale === 'zh' ? 'eBay 采集草稿' : 'eBay Drafts'),
      desc: locale === 'zh' ? '审核导入草稿并一键发布上架' : 'Review scraped listings & publish',
      icon: ClipboardDocumentListIcon,
      tone: 'bg-orange-50 text-orange-600 group-hover:bg-orange-600 group-hover:text-white',
    },
    {
      href: '/admin/media',
      title: t('nav.media', locale === 'zh' ? '媒体库' : 'Media Library'),
      desc: locale === 'zh' ? '哈希去重图库与水印统一管理' : 'Deduplicated assets & watermarks',
      icon: PhotoIcon,
      tone: 'bg-violet-50 text-violet-600 group-hover:bg-violet-600 group-hover:text-white',
    },
    {
      href: '/admin/analytics',
      title: t('nav.analytics', locale === 'zh' ? '访客分析' : 'Visitor Analytics'),
      desc: locale === 'zh' ? '全球流量分布与热门 SKU 访问' : 'Global traffic map & top SKUs',
      icon: ChartBarIcon,
      tone: 'bg-cyan-50 text-cyan-600 group-hover:bg-cyan-600 group-hover:text-white',
    },
    {
      href: '/admin/ai-seo',
      title: t('nav.aiSeo', locale === 'zh' ? 'AI SEO 任务' : 'AI SEO Jobs'),
      desc: locale === 'zh' ? '批量生成多语言 SEO 与智能分类' : 'Bulk multilingual SEO & taxonomy',
      icon: SparklesIcon,
      tone: 'bg-indigo-50 text-indigo-600 group-hover:bg-indigo-600 group-hover:text-white',
    },
  ];

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Hero Control Header */}
        <section className="relative overflow-hidden rounded-2xl border border-slate-800/90 bg-gradient-to-br from-[#0b162c] via-[#102447] to-[#153a7a] px-6 py-6 text-white shadow-lg shadow-slate-900/15 sm:px-7">
          {/* Architectural technical grid accent */}
          <div
            className="pointer-events-none absolute inset-0 opacity-20"
            style={{
              backgroundImage:
                'linear-gradient(rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.08) 1px, transparent 1px)',
              backgroundSize: '32px 32px',
            }}
          />
          <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-blue-500/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 right-24 h-56 w-56 rounded-full bg-orange-500/15 blur-3xl" />

          <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold tracking-wide text-blue-100 backdrop-blur-xs">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>
                  {locale === 'zh' ? 'Vibocnc 智能控制中心' : 'Vibocnc Operations Console'}
                </span>
                {formattedUpdatedTime && (
                  <span className="text-blue-200/70">· {formattedUpdatedTime}</span>
                )}
              </div>
              <h2 className="mt-3 text-2xl font-bold tracking-tight text-white sm:text-[28px]">
                {greeting}, {user?.full_name || user?.username || 'Admin'}
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-blue-100/80">
                {t(
                  'dashboard.welcome',
                  locale === 'zh'
                    ? '实时掌握站点营收走势、订单履约与商品目录健康度。按 Ctrl+K 可秒速跳转任意模块。'
                    : 'Live revenue pulse, order queue, and catalog health at a glance. Press Ctrl+K anytime to jump anywhere.'
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={isManualRefreshing || isStatsFetching}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur-xs hover:bg-white/20 disabled:opacity-60 transition-colors"
              >
                <ArrowPathIcon
                  className={`h-4 w-4 ${isManualRefreshing || isStatsFetching ? 'animate-spin' : ''}`}
                />
                <span>{locale === 'zh' ? '实时刷新' : 'Refresh'}</span>
              </button>

              <Link
                href="/admin/orders"
                prefetch={false}
                onMouseEnter={() => prefetch('/admin/orders')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur-xs hover:bg-white/20 transition-colors"
              >
                <ShoppingBagIcon className="h-4 w-4" />
                <span>{locale === 'zh' ? '订单中心' : 'Orders'}</span>
              </Link>

              <Link
                href="/admin/products/new"
                prefetch={false}
                onMouseEnter={() => prefetch('/admin/products/new')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#f26b1d] to-[#f97316] px-4 py-2 text-xs font-semibold text-white shadow-md shadow-orange-950/30 hover:brightness-110 transition-all"
              >
                <PlusIcon className="h-4 w-4 stroke-[2.5]" />
                <span>{locale === 'zh' ? '新增产品' : 'New Product'}</span>
              </Link>
            </div>
          </div>
        </section>

        {/* Primary 4 KPI Cards (Real Computed Insights, Zero Fake Percentages) */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            title={t('dashboard.card.totalRevenue', locale === 'zh' ? '累计营收' : 'Total Revenue')}
            value={formatCurrency(stats.total_revenue)}
            subtitle={
              locale === 'zh'
                ? `本月营收 ${formatCurrency(stats.monthly_revenue)}`
                : `This month: ${formatCurrency(stats.monthly_revenue)}`
            }
            badgeText={
              locale === 'zh' ? `本月占 ${monthlyRevenueShare}%` : `${monthlyRevenueShare}% MTD`
            }
            badgeTone="emerald"
            icon={CurrencyDollarIcon}
            accentGradient="from-emerald-500 to-teal-600"
            href="/admin/orders"
            loading={isStatsLoading && !dashboardData}
            onHover={() => prefetch('/admin/orders')}
          />

          <KpiCard
            title={t('dashboard.card.totalOrders', locale === 'zh' ? '已付订单' : 'Paid Orders')}
            value={stats.total_orders.toLocaleString()}
            subtitle={
              locale === 'zh'
                ? `本月新增 ${stats.monthly_orders.toLocaleString()} 单`
                : `${stats.monthly_orders.toLocaleString()} orders this month`
            }
            badgeText={
              locale === 'zh'
                ? `待处理 ${stats.pending_orders}`
                : `${stats.pending_orders} pending`
            }
            badgeTone={stats.pending_orders > 0 ? 'amber' : 'blue'}
            icon={ShoppingBagIcon}
            accentGradient="from-blue-600 to-indigo-600"
            href="/admin/orders"
            loading={isStatsLoading && !dashboardData}
            progress={paidOrderRatio}
            onHover={() => prefetch('/admin/orders')}
          />

          <KpiCard
            title={t('dashboard.card.activeProducts', locale === 'zh' ? '在售产品' : 'Active Products')}
            value={stats.active_products.toLocaleString()}
            subtitle={
              locale === 'zh'
                ? `总商品 ${stats.total_products.toLocaleString()} · 精选 ${stats.featured_products}`
                : `of ${stats.total_products.toLocaleString()} total · ${stats.featured_products} featured`
            }
            badgeText={`${activeProductRate}%`}
            badgeTone="blue"
            icon={CubeIcon}
            accentGradient="from-indigo-500 to-violet-600"
            href="/admin/products"
            loading={isStatsLoading && !dashboardData}
            progress={activeProductRate}
            onHover={() => prefetch('/admin/products')}
          />

          <KpiCard
            title={t('dashboard.card.totalCategories', locale === 'zh' ? '分类与团队' : 'Catalog & Team')}
            value={stats.total_categories.toLocaleString()}
            subtitle={
              locale === 'zh'
                ? `30天活跃管理员 ${stats.active_users}/${stats.total_users}`
                : `${stats.active_users}/${stats.total_users} active admins (30d)`
            }
            badgeText={
              locale === 'zh'
                ? `${stats.total_banners} 横幅`
                : `${stats.total_banners} banners`
            }
            badgeTone="violet"
            icon={TagIcon}
            accentGradient="from-orange-500 to-amber-500"
            href="/admin/categories"
            loading={isStatsLoading && !dashboardData}
            onHover={() => prefetch('/admin/categories')}
          />
        </section>

        {/* Interactive Revenue Analytics + Store Health Pulse */}
        <section className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          {/* Revenue & Order Trend Chart */}
          <div className="xl:col-span-2 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-semibold text-slate-900">
                    {locale === 'zh' ? '营收与订单趋势' : 'Revenue & Order Velocity'}
                  </h3>
                  {isRevenueFetching && (
                    <span className="h-2 w-2 rounded-full bg-blue-500 animate-pulse" />
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {locale === 'zh'
                    ? '基于已支付订单的实时聚合数据'
                    : 'Live aggregated trend from confirmed paid orders'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Metric Toggle */}
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setChartMetric('revenue')}
                    className={`rounded-lg px-2.5 py-1 transition-all ${
                      chartMetric === 'revenue'
                        ? 'bg-white text-blue-600 shadow-2xs font-semibold'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {locale === 'zh' ? '营收' : 'Revenue'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMetric('orders')}
                    className={`rounded-lg px-2.5 py-1 transition-all ${
                      chartMetric === 'orders'
                        ? 'bg-white text-orange-600 shadow-2xs font-semibold'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {locale === 'zh' ? '订单量' : 'Orders'}
                  </button>
                </div>

                {/* Period Switcher */}
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium">
                  {(
                    [
                      { id: 'week', en: '7D', zh: '近7天' },
                      { id: 'month', en: '30D', zh: '近30天' },
                      { id: 'year', en: '12M', zh: '近12月' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setRevenuePeriod(p.id)}
                      className={`rounded-lg px-2.5 py-1 transition-all ${
                        revenuePeriod === p.id
                          ? 'bg-slate-900 text-white shadow-2xs font-semibold'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {locale === 'zh' ? p.zh : p.en}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Period Summary Strip */}
            <div className="mt-4 grid grid-cols-3 gap-3 rounded-xl border border-slate-100 bg-slate-50/75 p-3">
              <div>
                <p className="text-[11px] font-medium text-slate-400">
                  {locale === 'zh' ? '周期营收' : 'Period Revenue'}
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900 sm:text-base">
                  {formatCurrency(periodTotals.rev)}
                </p>
              </div>
              <div className="border-l border-slate-200/80 pl-3">
                <p className="text-[11px] font-medium text-slate-400">
                  {locale === 'zh' ? '周期订单' : 'Period Orders'}
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900 sm:text-base">
                  {periodTotals.ord.toLocaleString()}
                </p>
              </div>
              <div className="border-l border-slate-200/80 pl-3">
                <p className="text-[11px] font-medium text-slate-400">
                  {locale === 'zh' ? '客单价 (AOV)' : 'Avg Order Value'}
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900 sm:text-base">
                  {formatCurrency(periodTotals.aov)}
                </p>
              </div>
            </div>

            {/* Chart Canvas */}
            <div className="mt-4">
              {isRevenueLoading && revenuePoints.length === 0 ? (
                <div className="flex h-[270px] items-end gap-2 px-2 pb-2 pt-8">
                  {[30, 50, 40, 68, 55, 82, 60, 74, 48, 86, 65, 78].map((h, i) => (
                    <div
                      key={i}
                      className="admin-shimmer flex-1 rounded-t-md"
                      style={{ height: `${h}%` }}
                    />
                  ))}
                </div>
              ) : (
                <DashboardRevenueChart
                  data={revenuePoints}
                  locale={locale}
                  metric={chartMetric}
                />
              )}
            </div>
          </div>

          {/* Store Health & System Pulse Card */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900">
                  {locale === 'zh' ? '运营健康度' : 'Operations Health'}
                </h3>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  <BoltIcon className="h-3.5 w-3.5" />
                  {locale === 'zh' ? '运行正常' : 'Optimal'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                {locale === 'zh' ? '关键库存与订单转化指标快照' : 'Catalog readiness & order conversion'}
              </p>

              <div className="mt-5 space-y-4">
                {/* Catalog Active Ratio */}
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-600">
                      {locale === 'zh' ? '商品上架率' : 'Catalog Active Rate'}
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900">
                      {activeProductRate}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-600 transition-all duration-500"
                      style={{ width: `${Math.min(100, activeProductRate)}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {stats.active_products.toLocaleString()} / {stats.total_products.toLocaleString()}{' '}
                    {locale === 'zh' ? '个商品处于启用状态' : 'products active'}
                  </p>
                </div>

                {/* Paid Conversion Ratio */}
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-600">
                      {locale === 'zh' ? '订单支付转化' : 'Paid Order Ratio'}
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900">
                      {paidOrderRatio}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-500"
                      style={{ width: `${Math.min(100, paidOrderRatio)}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {stats.total_orders.toLocaleString()} {locale === 'zh' ? '已支付' : 'paid'} ·{' '}
                    {stats.pending_orders.toLocaleString()} {locale === 'zh' ? '待支付' : 'pending'}
                  </p>
                </div>

                {/* Featured Coverage */}
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-600">
                      {locale === 'zh' ? '精选推荐覆盖' : 'Featured Coverage'}
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900">
                      {featuredProductRate}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-orange-400 to-amber-500 transition-all duration-500"
                      style={{ width: `${Math.min(100, Math.max(featuredProductRate, stats.featured_products > 0 ? 4 : 0))}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {stats.featured_products.toLocaleString()}{' '}
                    {locale === 'zh' ? '个商品展示在精选位' : 'featured storefront items'}
                  </p>
                </div>
              </div>
            </div>

            {/* Compact System Shortcuts */}
            <div className="mt-6 grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-4">
              <Link
                href="/admin/cache"
                prefetch={false}
                onMouseEnter={() => prefetch('/admin/cache')}
                className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 text-xs font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50/40 hover:text-blue-700 transition-colors"
              >
                <ServerStackIcon className="h-4 w-4 text-blue-500" />
                <span className="truncate">{locale === 'zh' ? '缓存与 CDN' : 'Cache & CDN'}</span>
              </Link>
              <Link
                href="/admin/users"
                prefetch={false}
                onMouseEnter={() => prefetch('/admin/users')}
                className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 text-xs font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50/40 hover:text-blue-700 transition-colors"
              >
                <UsersIcon className="h-4 w-4 text-indigo-500" />
                <span className="truncate">{locale === 'zh' ? '团队权限' : 'Team Roles'}</span>
              </Link>
            </div>
          </div>
        </section>

        {/* Recent Orders & Top Products */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Recent Orders */}
          <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4 sm:px-6">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {t('dashboard.recentOrders', locale === 'zh' ? '最近订单' : 'Recent Orders')}
                </h3>
                <p className="text-xs text-slate-400">
                  {includePendingOrders
                    ? locale === 'zh'
                      ? '包含未付款订单'
                      : 'Showing paid & pending orders'
                    : locale === 'zh'
                      ? '仅展示已确认付款订单'
                      : 'Confirmed paid orders only'}
                </p>
              </div>
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setIncludePendingOrders(false)}
                  className={`rounded-lg px-2.5 py-1 transition-all ${
                    !includePendingOrders
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {locale === 'zh' ? '已付款' : 'Paid'}
                </button>
                <button
                  type="button"
                  onClick={() => setIncludePendingOrders(true)}
                  className={`rounded-lg px-2.5 py-1 transition-all ${
                    includePendingOrders
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {locale === 'zh' ? '全部' : 'All'}
                </button>
              </div>
            </div>

            <div className="flex-1">
              {isRecentOrdersLoading && recentOrders.length === 0 ? (
                <div className="divide-y divide-slate-100 px-5 py-2 sm:px-6">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="flex items-center justify-between py-3.5">
                      <div className="space-y-2">
                        <div className="admin-shimmer h-4 w-32 rounded" />
                        <div className="admin-shimmer h-3 w-48 rounded" />
                      </div>
                      <div className="admin-shimmer h-6 w-20 rounded-full" />
                    </div>
                  ))}
                </div>
              ) : recentOrdersError ? (
                <div className="p-6 text-sm text-red-600">
                  {t(
                    'dashboard.recentOrdersFailed',
                    locale === 'zh' ? '加载最近订单失败。' : 'Failed to load recent orders.'
                  )}
                </div>
              ) : recentOrders.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                  <ClockIcon className="h-9 w-9 text-slate-300" />
                  <p className="mt-2 text-sm font-medium text-slate-600">
                    {t(
                      'dashboard.recentOrdersEmpty',
                      locale === 'zh' ? '暂无符合条件的订单' : 'No recent orders yet'
                    )}
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {recentOrders.map((order) => {
                    const badge = getOrderStatusBadge(order.status);
                    return (
                      <li key={order.id}>
                        <Link
                          href={`/admin/orders/${order.id}`}
                          prefetch={false}
                          onMouseEnter={() => prefetch(`/admin/orders/${order.id}`)}
                          className="group flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-blue-50/40 transition-colors sm:px-6"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-mono text-xs font-semibold text-slate-900 group-hover:text-blue-600">
                                {order.order_number}
                              </span>
                              <span className="hidden sm:inline text-[11px] text-slate-400">
                                {formatShortDate(order.created_at)}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-xs text-slate-500">
                              {order.customer_name} · {order.customer_email}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-3">
                            <div className="text-right">
                              <p className="text-sm font-semibold tabular-nums text-slate-900">
                                {formatCurrency(order.total_amount)}
                              </p>
                              <span
                                className={`mt-0.5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${badge.cls}`}
                              >
                                <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                                {badge.label}
                              </span>
                            </div>
                            <ArrowUpRightIcon className="h-4 w-4 text-slate-300 group-hover:text-blue-500 transition-colors" />
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-3 sm:px-6">
              <Link
                href="/admin/orders"
                prefetch={false}
                onMouseEnter={() => prefetch('/admin/orders')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                {t('dashboard.viewAllOrders', locale === 'zh' ? '查看全部订单 →' : 'View all orders →')}
              </Link>
            </div>
          </div>

          {/* Top Products */}
          <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4 sm:px-6">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {t('dashboard.topProducts', locale === 'zh' ? '热销产品排行' : 'Top Selling Products')}
                </h3>
                <p className="text-xs text-slate-400">
                  {topProductsDays === 30
                    ? locale === 'zh'
                      ? '近 30 天实际成交排名'
                      : 'Ranked by confirmed sales in last 30 days'
                    : locale === 'zh'
                      ? '历史累计成交排名'
                      : 'All-time confirmed sales ranking'}
                </p>
              </div>
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setTopProductsDays(30)}
                  className={`rounded-lg px-2.5 py-1 transition-all ${
                    topProductsDays === 30
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {locale === 'zh' ? '近30天' : '30D'}
                </button>
                <button
                  type="button"
                  onClick={() => setTopProductsDays(0)}
                  className={`rounded-lg px-2.5 py-1 transition-all ${
                    topProductsDays === 0
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {locale === 'zh' ? '全部' : 'All'}
                </button>
              </div>
            </div>

            <div className="flex-1">
              {isTopProductsLoading && topProducts.length === 0 ? (
                <div className="divide-y divide-slate-100 px-5 py-2 sm:px-6">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="flex items-center justify-between py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="admin-shimmer h-8 w-8 rounded-lg" />
                        <div className="space-y-2">
                          <div className="admin-shimmer h-4 w-40 rounded" />
                          <div className="admin-shimmer h-3 w-24 rounded" />
                        </div>
                      </div>
                      <div className="admin-shimmer h-5 w-16 rounded" />
                    </div>
                  ))}
                </div>
              ) : topProductsError ? (
                <div className="p-6 text-sm text-red-600">
                  {t(
                    'dashboard.topProductsFailed',
                    locale === 'zh' ? '加载热销产品失败。' : 'Failed to load top products.'
                  )}
                </div>
              ) : topProducts.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                  <CheckCircleIcon className="h-9 w-9 text-slate-300" />
                  <p className="mt-2 text-sm font-medium text-slate-600">
                    {t(
                      'dashboard.topProductsEmpty',
                      locale === 'zh' ? '该周期暂无销量数据' : 'No sales data for this range'
                    )}
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {topProducts.map((item, index) => {
                    const rankCls =
                      index === 0
                        ? 'bg-amber-100 text-amber-800 ring-amber-300/60'
                        : index === 1
                          ? 'bg-slate-200/80 text-slate-700 ring-slate-300/60'
                          : index === 2
                            ? 'bg-orange-100 text-orange-800 ring-orange-300/60'
                            : 'bg-slate-100 text-slate-500 ring-slate-200';
                    const sharePct =
                      topProductMaxRevenue > 0
                        ? Math.max(6, Math.round(((item.revenue || 0) / topProductMaxRevenue) * 100))
                        : 0;

                    return (
                      <li key={item.id || index}>
                        <Link
                          href={item.id ? `/admin/products/${item.id}` : '/admin/products'}
                          prefetch={false}
                          onMouseEnter={() =>
                            prefetch(item.id ? `/admin/products/${item.id}` : '/admin/products')
                          }
                          className="group block px-5 py-3.5 hover:bg-blue-50/40 transition-colors sm:px-6"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-3">
                              <span
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ring-1 ring-inset ${rankCls}`}
                              >
                                #{index + 1}
                              </span>
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-slate-900 group-hover:text-blue-600">
                                  {item.name}
                                </p>
                                <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                                  {item.sku}
                                </p>
                              </div>
                            </div>

                            <div className="shrink-0 text-right">
                              <p className="text-sm font-semibold tabular-nums text-slate-900">
                                {formatCurrency(item.revenue || 0)}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {t(
                                  'dashboard.soldCount',
                                  locale === 'zh' ? '已售 {count}' : '{count} sold',
                                  { count: item.total_sold || 0 }
                                )}
                              </p>
                            </div>
                          </div>
                          {sharePct > 0 && (
                            <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-500"
                                style={{ width: `${sharePct}%` }}
                              />
                            </div>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-3 sm:px-6">
              <Link
                href="/admin/products"
                prefetch={false}
                onMouseEnter={() => prefetch('/admin/products')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                {t(
                  'dashboard.viewAllProducts',
                  locale === 'zh' ? '查看全部产品 →' : 'View all products →'
                )}
              </Link>
            </div>
          </div>
        </section>

        {/* Quick Operations Launcher */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                {t('dashboard.quickActions', locale === 'zh' ? '高频工作流' : 'Quick Workflows')}
              </h3>
              <p className="text-xs text-slate-400">
                {locale === 'zh' ? '常用后台模块直达入口' : 'Jump straight into daily store operations'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {quickActions.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={false}
                  onMouseEnter={() => prefetch(item.href)}
                  onFocus={() => prefetch(item.href)}
                  className="group flex items-start gap-3.5 rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 transition-all duration-150 hover:-translate-y-0.5 hover:border-blue-300/80 hover:bg-white hover:shadow-md hover:shadow-slate-900/5"
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors duration-150 ${item.tone}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="truncate text-sm font-semibold text-slate-900 group-hover:text-blue-700">
                        {item.title}
                      </h4>
                      <ArrowUpRightIcon className="h-4 w-4 shrink-0 text-slate-300 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-blue-500" />
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-500">{item.desc}</p>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      </div>
    </AdminLayout>
  );
}
