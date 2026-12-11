'use client';

import { useState, useMemo, useCallback } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient, useIsFetching } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { toast } from 'react-hot-toast';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  ArrowPathIcon,
  ArrowDownTrayIcon,
  XMarkIcon,
  FunnelIcon,
  ChartBarIcon,
  BoltIcon,
  QueueListIcon,
  ServerStackIcon,
  Cog6ToothIcon,
  ArrowTrendingUpIcon,
  ArrowTrendingDownIcon,
  InformationCircleIcon,
  ShieldCheckIcon,
  ShieldExclamationIcon,
  SparklesIcon,
} from '@heroicons/react/24/outline';
import AdminLayout from '@/components/admin/AdminLayout';
import BotShieldPanel from '@/components/admin/BotShieldPanel';
import { useAdminI18n } from '@/lib/admin-i18n';
import { queryKeys } from '@/lib/react-query';
import {
  AnalyticsService,
  type V2BaseQuery,
  type V2DimensionFilters,
  type V2FilterKey,
} from '@/services/analytics.service';
import { BotShieldService } from '@/services/bot-shield.service';
import {
  calcDelta,
  computeDateRange,
  filterDimensionLabel,
  formatDuration,
  formatMoney,
  formatNumber,
  getBrowserTzOffsetMinutes,
  toLocalDateInputValue,
  type DatePreset,
} from '@/components/admin/analytics/AnalyticsUtils';
import BreakdownCard from '@/components/admin/analytics/BreakdownCard';
import FunnelAndProducts from '@/components/admin/analytics/FunnelAndProducts';
import TrafficHeatmapCard from '@/components/admin/analytics/TrafficHeatmapCard';
import InboundKeywordsCard from '@/components/admin/analytics/InboundKeywordsCard';
import EventsAndSearchCard from '@/components/admin/analytics/EventsAndSearchCard';
import RealtimePanel from '@/components/admin/analytics/RealtimePanel';
import SessionLogPanel from '@/components/admin/analytics/SessionLogPanel';
import SessionDetailDrawer from '@/components/admin/analytics/SessionDetailDrawer';
import LegacyLogsPanel from '@/components/admin/analytics/LegacyLogsPanel';
import SettingsPanel from '@/components/admin/analytics/SettingsPanel';
import type { WorldMapCountryEntry } from '@/components/admin/analytics/WorldMap';

const WorldMap = dynamic(() => import('@/components/admin/analytics/WorldMap'), {
  ssr: false,
  loading: () => (
    <div className="h-60 flex items-center justify-center rounded-xl bg-slate-50 text-xs text-slate-400">
      Loading world map…
    </div>
  ),
});

type MainTab = 'overview' | 'realtime' | 'sessions' | 'shield' | 'legacy' | 'settings';
type ChartMetric = 'visitors' | 'visits' | 'pageviews' | 'bounce_rate' | 'avg_duration';

export default function AnalyticsPage() {
  const { locale } = useAdminI18n();
  const zh = locale === 'zh';
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<MainTab>('overview');
  const [preset, setPreset] = useState<DatePreset>('7d');
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return toLocalDateInputValue(d);
  });
  const [customEnd, setCustomEnd] = useState(() => toLocalDateInputValue(new Date()));
  const [rangeAnchor, setRangeAnchor] = useState(() => new Date());

  const [includeBots, setIncludeBots] = useState(false);
  const [comparePrev, setComparePrev] = useState(true);
  const [chartMetric, setChartMetric] = useState<ChartMetric>('visitors');
  const [intervalMode, setIntervalMode] = useState<'auto' | 'hour' | 'day'>('auto');
  const [filters, setFilters] = useState<V2DimensionFilters>({});
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [sessionSearchSeed, setSessionSearchSeed] = useState<string>('');
  const [exportingCsv, setExportingCsv] = useState(false);

  const tz = useMemo(() => getBrowserTzOffsetMinutes(), []);

  const range = useMemo(
    () => computeDateRange(preset, customStart, customEnd, rangeAnchor),
    [preset, customStart, customEnd, rangeAnchor]
  );

  const baseQuery: V2BaseQuery = useMemo(
    () => ({
      from: range.from,
      to: range.to,
      tz,
      bots: includeBots,
      filters,
    }),
    [range.from, range.to, tz, includeBots, filters]
  );

  const activeFilterEntries = useMemo(
    () =>
      (Object.entries(filters) as Array<[V2FilterKey, string | undefined]>).filter(
        ([, v]) => v !== undefined && v !== ''
      ) as Array<[V2FilterKey, string]>,
    [filters]
  );

  const toggleFilter = useCallback((key: V2FilterKey, value: string) => {
    setFilters((prev) => {
      const next = { ...prev };
      if (next[key] === value) {
        delete next[key];
      } else {
        next[key] = value;
      }
      return next;
    });
  }, []);

  const removeFilter = useCallback((key: V2FilterKey) => {
    setFilters((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const clearAllFilters = useCallback(() => setFilters({}), []);

  // Core queries (throttled polling, paused when tab hidden, keepPreviousData for zero-flicker filter changes)
  const { data: summary, isLoading: summaryLoading } = useQuery({
    queryKey: queryKeys.analytics.v2Summary(baseQuery),
    queryFn: () => AnalyticsService.getV2Summary(baseQuery),
    staleTime: 25_000,
    refetchInterval: activeTab === 'overview' ? 60_000 : false,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });

  const { data: timeseries, isLoading: seriesLoading } = useQuery({
    queryKey: queryKeys.analytics.v2Timeseries(baseQuery, intervalMode),
    queryFn: () => AnalyticsService.getV2Timeseries(baseQuery, intervalMode),
    enabled: activeTab === 'overview',
    staleTime: 25_000,
    placeholderData: keepPreviousData,
  });

  const { data: countryRows = [] } = useQuery({
    queryKey: queryKeys.analytics.v2Breakdown(baseQuery, 'country', 200),
    queryFn: () => AnalyticsService.getV2Breakdown(baseQuery, 'country', 200),
    enabled: activeTab === 'overview',
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

  const {
    data: realtime,
    isLoading: realtimeLoading,
    isFetching: realtimeFetching,
    refetch: refetchRealtime,
  } = useQuery({
    queryKey: queryKeys.analytics.v2Realtime(),
    queryFn: () => AnalyticsService.getV2Realtime(),
    refetchInterval: activeTab === 'realtime' ? 10_000 : activeTab === 'overview' ? 30_000 : false,
    refetchIntervalInBackground: false,
    staleTime: 5_000,
    placeholderData: keepPreviousData,
  });

  const { data: settings } = useQuery({
    queryKey: queryKeys.analytics.settings(),
    queryFn: () => AnalyticsService.getSettings(),
    enabled: activeTab === 'settings',
  });

  const { data: shieldStatus } = useQuery({
    queryKey: ['admin-bot-shield-status'],
    queryFn: () => BotShieldService.getStatus(),
    staleTime: 20_000,
    refetchInterval: activeTab === 'overview' || activeTab === 'shield' ? 30_000 : false,
    refetchIntervalInBackground: false,
  });

  const { data: shieldAnomalies } = useQuery({
    queryKey: ['admin-bot-shield-anomalies', 7],
    queryFn: () => BotShieldService.getAnomalies(7),
    staleTime: 60_000,
    enabled: activeTab === 'overview' || activeTab === 'shield',
  });

  const quickCleanHistoryMutation = useMutation({
    mutationFn: () => BotShieldService.cleanHistory(30),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.analytics.all() });
      void queryClient.invalidateQueries({ queryKey: ['admin-bot-shield-status'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-bot-shield-anomalies'] });
      toast.success(
        zh
          ? `护盾清洗完成：净化 ${res.sessions_cleaned} 条爬虫会话、${res.events_cleaned} 条事件`
          : `Cleaned ${res.sessions_cleaned} bot sessions & ${res.events_cleaned} events`
      );
    },
    onError: () => toast.error(zh ? '清洗失败' : 'Cleanup failed'),
  });

  const handleInspectIPFromShield = useCallback((ip: string) => {
    setSessionSearchSeed(ip);
    setIncludeBots(true);
    setActiveTab('sessions');
  }, []);

  const isAnyFetching = useIsFetching({ queryKey: queryKeys.analytics.all() }) > 0;

  const handleManualRefresh = useCallback(() => {
    setRangeAnchor(new Date());
    void queryClient.invalidateQueries({ queryKey: queryKeys.analytics.all() });
    void queryClient.invalidateQueries({ queryKey: ['admin-bot-shield-status'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-bot-shield-anomalies'] });
  }, [queryClient]);

  const handleExportOverviewCsv = useCallback(async () => {
    if (exportingCsv) return;
    setExportingCsv(true);
    try {
      await AnalyticsService.exportV2SessionsCSV(baseQuery);
    } catch {
      // handled silently
    } finally {
      setExportingCsv(false);
    }
  }, [baseQuery, exportingCsv]);

  // World map dataset
  const mapCountryData = useMemo(() => {
    const map: Record<string, WorldMapCountryEntry> = {};
    for (const row of countryRows) {
      if (!row.key) continue;
      map[row.key.toUpperCase()] = {
        count: row.visitors,
        visits: row.visits,
        pageviews: row.pageviews,
        name: row.label2 || row.key,
      };
    }
    return map;
  }, [countryRows]);

  // Merged timeseries for chart (aligns current & previous by index)
  const chartData = useMemo(() => {
    const cur = timeseries?.current || [];
    const prev = timeseries?.previous || [];
    const isHourly = timeseries?.interval === 'hour';
    return cur.map((pt, idx) => {
      const prevPt = prev[idx];
      const shortLabel = isHourly ? pt.bucket.slice(5) : pt.bucket.slice(5);
      return {
        bucket: pt.bucket,
        label: shortLabel,
        current: pt[chartMetric] ?? 0,
        previous: prevPt ? (prevPt[chartMetric] ?? 0) : 0,
        prevBucket: prevPt?.bucket || '',
      };
    });
  }, [timeseries, chartMetric]);

  const cur = summary?.current;
  const prev = summary?.previous;

  const metricMeta: Record<ChartMetric, { label: string; color: string; format: (v: number) => string }> = {
    visitors: {
      label: zh ? '独立访客' : 'Unique Visitors',
      color: '#4F46E5',
      format: (v) => formatNumber(v),
    },
    visits: {
      label: zh ? '总访问次数' : 'Total Visits',
      color: '#0EA5E9',
      format: (v) => formatNumber(v),
    },
    pageviews: {
      label: zh ? '页面浏览量' : 'Pageviews',
      color: '#8B5CF6',
      format: (v) => formatNumber(v),
    },
    bounce_rate: {
      label: zh ? '跳出率' : 'Bounce Rate',
      color: '#F59E0B',
      format: (v) => `${Number(v).toFixed(1)}%`,
    },
    avg_duration: {
      label: zh ? '平均停留' : 'Avg. Duration',
      color: '#10B981',
      format: (v) => formatDuration(v),
    },
  };

  const presetButtons: Array<{ key: DatePreset; en: string; zh: string }> = [
    { key: 'today', en: 'Today', zh: '今天' },
    { key: '24h', en: '24h', zh: '近24h' },
    { key: '7d', en: '7D', zh: '近7天' },
    { key: '30d', en: '30D', zh: '近30天' },
    { key: '90d', en: '90D', zh: '近90天' },
    { key: 'month', en: 'MTD', zh: '本月' },
    { key: 'custom', en: 'Custom', zh: '自定义' },
  ];

  const shieldAnomalyCount =
    (shieldAnomalies?.subnets?.length || 0) +
    (shieldAnomalies?.flood_ips?.length || 0) +
    ((shieldAnomalies?.synthetic_fingerprint_count || 0) > 0 ? 1 : 0);

  const tabs: Array<{ key: MainTab; en: string; zh: string; icon: typeof ChartBarIcon; badge?: string | number }> = [
    { key: 'overview', en: 'Overview', zh: '数据概览', icon: ChartBarIcon },
    { key: 'realtime', en: 'Realtime', zh: '实时监控', icon: BoltIcon, badge: realtime?.online ?? 0 },
    { key: 'sessions', en: 'Visitor Log', zh: '访客会话', icon: QueueListIcon },
    {
      key: 'shield',
      en: 'Bot Shield',
      zh: '反爬护盾',
      icon: ShieldCheckIcon,
      badge:
        shieldAnomalyCount > 0
          ? zh
            ? `${shieldAnomalyCount} 告警`
            : `${shieldAnomalyCount} alert`
          : shieldStatus?.config?.enabled
            ? zh
              ? '运行中'
              : 'ON'
            : undefined,
    },
    {
      key: 'legacy',
      en: 'Legacy & Server Logs',
      zh: '历史与服务端日志',
      icon: ServerStackIcon,
      badge: summary?.legacy_visitor_logs_count,
    },
    { key: 'settings', en: 'Settings', zh: '采集设置', icon: Cog6ToothIcon },
  ];

  return (
    <AdminLayout>
      <div className="space-y-5">
        {/* Top Header */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
                {zh ? '访客数据分析' : 'Visitor Analytics'}
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                {zh
                  ? '基于真实浏览器执行的实时流量、渠道归因、转化漏斗与单客轨迹分析'
                  : 'Real-time browser telemetry, channel attribution, conversion funnel & clickstream journeys'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('realtime')}
              className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 transition-colors"
            >
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <span className="tabular-nums">{formatNumber(realtime?.online ?? 0)}</span>
              <span>{zh ? '人在线' : 'online now'}</span>
            </button>
          </div>

          {/* Date Range & Global Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
              {presetButtons.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => {
                    setPreset(p.key);
                    setRangeAnchor(new Date());
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    preset === p.key
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {zh ? p.zh : p.en}
                </button>
              ))}
            </div>

            {preset === 'custom' && (
              <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="border-0 bg-transparent p-0.5 text-xs text-slate-800 focus:outline-none"
                />
                <span className="text-slate-400">→</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="border-0 bg-transparent p-0.5 text-xs text-slate-800 focus:outline-none"
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => setComparePrev((v) => !v)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                comparePrev
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {zh ? '环比对比' : 'Compare'}
            </button>

            <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 cursor-pointer hover:bg-slate-50">
              <input
                type="checkbox"
                checked={includeBots}
                onChange={(e) => setIncludeBots(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
              />
              {zh ? '含爬虫' : 'Bots'}
            </label>

            <button
              type="button"
              onClick={() => void handleExportOverviewCsv()}
              disabled={exportingCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <ArrowDownTrayIcon className={`w-3.5 h-3.5 ${exportingCsv ? 'animate-bounce' : ''}`} />
              {exportingCsv ? (zh ? '导出中…' : 'Exporting…') : (zh ? '导出 CSV' : 'Export CSV')}
            </button>

            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isAnyFetching}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <ArrowPathIcon className={`w-3.5 h-3.5 ${isAnyFetching ? 'animate-spin' : ''}`} />
              {zh ? '刷新' : 'Refresh'}
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200 pb-px">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key)}
                className={`inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-xs font-bold transition-colors ${
                  active
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{zh ? t.zh : t.en}</span>
                {t.badge !== undefined && t.badge !== null && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                      t.key === 'realtime' && Number(t.badge) > 0
                        ? 'bg-emerald-100 text-emerald-700'
                        : t.key === 'shield' && shieldAnomalyCount > 0
                          ? 'bg-amber-100 text-amber-800'
                          : t.key === 'shield'
                            ? 'bg-emerald-50 text-emerald-700'
                            : active
                              ? 'bg-indigo-100 text-indigo-700'
                              : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Active Dimension Filter Bar */}
        {activeFilterEntries.length > 0 && (activeTab === 'overview' || activeTab === 'sessions') && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-xs">
            <span className="inline-flex items-center gap-1 font-bold text-indigo-900">
              <FunnelIcon className="w-3.5 h-3.5" />
              {zh ? '当前筛选：' : 'Active filters:'}
            </span>
            {activeFilterEntries.map(([k, v]) => (
              <span
                key={k}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-indigo-200 px-2.5 py-1 font-medium text-indigo-900 shadow-2xs"
              >
                <span className="text-indigo-500">{filterDimensionLabel(k, zh)}:</span>
                <span className="font-mono font-semibold">{v}</span>
                <button
                  type="button"
                  onClick={() => removeFilter(k)}
                  className="text-indigo-400 hover:text-indigo-700"
                >
                  <XMarkIcon className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={clearAllFilters}
              className="ml-auto font-semibold text-indigo-700 hover:text-indigo-900 underline"
            >
              {zh ? '清除全部' : 'Clear all'}
            </button>
          </div>
        )}

        {/* Helpful Hygiene Notice when V2 just started collecting */}
        {activeTab === 'overview' && !summaryLoading && summary && summary.current.visits === 0 && activeFilterEntries.length === 0 && (
          <div className="rounded-2xl border border-sky-200 bg-sky-50/80 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-sky-950">
            <div className="flex items-start gap-2.5">
              <InformationCircleIcon className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">
                  {zh
                    ? '新版实时浏览器统计已就绪，正在等待新访客进入'
                    : 'Upgraded real-time browser analytics is live and ready'}
                </div>
                <p className="mt-0.5 text-sky-800/90">
                  {summary.exclude_admin
                    ? zh
                      ? '当前已开启“排除管理员自身访问”，你自己在已登录后台的浏览器里打开前台不会被计入。使用无痕窗口访问前台（或在“采集设置”中临时关闭该项）即可 1 秒内看到实时数据；升级前的历史日志均保留在“历史与服务端日志”中。'
                      : 'Exclude Admin Visits is currently ON, so your own signed-in browser won’t inflate metrics. Open an incognito window (or toggle it off in Settings) to see live hits within ~1s. All pre-upgrade visitor_logs remain safely preserved in Legacy & Server Logs.'
                    : zh
                      ? '访问任意前台页面后约 1 秒内即可看到实时会话与指标。升级前的历史日志均保留在“历史与服务端日志”中。'
                      : 'Visit any storefront page to see live sessions appear within ~1s. Pre-upgrade history is safely preserved under Legacy & Server Logs.'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('legacy')}
                className="rounded-lg bg-white border border-sky-200 px-3 py-1.5 font-semibold text-sky-900 hover:bg-sky-100"
              >
                {zh ? `查看历史日志 (${summary.legacy_visitor_logs_count ?? 0})` : `View Legacy Logs (${summary.legacy_visitor_logs_count ?? 0})`}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="rounded-lg bg-sky-700 px-3 py-1.5 font-semibold text-white hover:bg-sky-800"
              >
                {zh ? '采集设置' : 'Settings'}
              </button>
            </div>
          </div>
        )}

        {/* ======================== TAB: OVERVIEW ======================== */}
        {activeTab === 'overview' && (
          <div className="space-y-5">
            {/* Compact BotShield Data Hygiene & Purification Strip */}
            {shieldStatus && (
              <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <div className="inline-flex items-center gap-1.5 font-bold text-slate-800">
                    {shieldAnomalyCount > 0 ? (
                      <ShieldExclamationIcon className="w-4 h-4 text-amber-600" />
                    ) : (
                      <ShieldCheckIcon className="w-4 h-4 text-emerald-600" />
                    )}
                    <span>
                      {shieldStatus.config?.enabled
                        ? zh
                          ? '反爬护盾联防净化中'
                          : 'BotShield Hygiene Active'
                        : zh
                          ? '反爬护盾已暂停'
                          : 'BotShield Paused'}
                    </span>
                  </div>
                  <span className="text-slate-600">
                    {zh ? '本周期已自动过滤 ' : 'Excluded in range: '}
                    <strong className="text-indigo-700 tabular-nums">
                      {formatNumber(summary?.bot_sessions ?? 0)}
                    </strong>
                    {zh ? ' 次爬虫会话（净化 ' : ' bot visits ('}
                    <strong className="text-indigo-700 tabular-nums">
                      {formatNumber(summary?.bot_visitors ?? 0)}
                    </strong>
                    {zh ? ' 虚假 UV）' : ' fake UVs)'}
                  </span>
                  <span className="hidden xl:inline text-slate-400">|</span>
                  <span className="text-slate-500">
                    {zh ? '放行真 SEO/AI：' : 'Verified SEO/AI: '}
                    <strong className="text-emerald-700 tabular-nums">
                      {formatNumber(shieldStatus.stats?.verified_bots_allowed ?? 0)}
                    </strong>
                    <span className="mx-1.5 text-slate-300">·</span>
                    {zh ? '拦截假爬虫/API：' : 'Blocked: '}
                    <strong className="text-rose-600 tabular-nums">
                      {formatNumber(
                        (shieldStatus.stats?.blocked_fake_bots ?? 0) +
                          (shieldStatus.stats?.blocked_banned ?? 0) +
                          (shieldStatus.stats?.api_blocked ?? 0)
                      )}
                    </strong>
                    <span className="mx-1.5 text-slate-300">·</span>
                    {zh ? '哈希通过：' : 'PoW Passed: '}
                    <strong className="text-sky-700 tabular-nums">
                      {formatNumber(shieldStatus.stats?.pow_passed ?? 0)}
                    </strong>
                  </span>
                  {shieldAnomalyCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('shield')}
                      className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-200 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 hover:bg-amber-200/70"
                    >
                      {zh
                        ? `发现 ${shieldAnomalyCount} 项疑似刷量异常`
                        : `${shieldAnomalyCount} suspect cluster(s)`}
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={quickCleanHistoryMutation.isPending}
                    onClick={() => quickCleanHistoryMutation.mutate()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    <SparklesIcon
                      className={`w-3.5 h-3.5 text-indigo-600 ${quickCleanHistoryMutation.isPending ? 'animate-spin' : ''}`}
                    />
                    {quickCleanHistoryMutation.isPending
                      ? zh
                        ? '清洗中…'
                        : 'Cleaning…'
                      : zh
                        ? '一键清洗脏数据'
                        : 'Quick Clean'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('shield')}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                  >
                    {zh ? '进入反爬护盾 →' : 'Open Shield →'}
                  </button>
                </div>
              </div>
            )}

            {/* 6-Card KPI Strip */}
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
              <KpiCard
                label={zh ? '独立访客' : 'Unique Visitors'}
                value={formatNumber(cur?.visitors ?? 0)}
                sub={zh ? `新访客 ${(cur?.new_visitor_rate ?? 0).toFixed(0)}%` : `${(cur?.new_visitor_rate ?? 0).toFixed(0)}% new`}
                delta={comparePrev && cur && prev ? calcDelta(cur.visitors, prev.visitors) : undefined}
                active={chartMetric === 'visitors'}
                onClick={() => setChartMetric('visitors')}
                loading={summaryLoading}
              />
              <KpiCard
                label={zh ? '访问次数' : 'Total Visits'}
                value={formatNumber(cur?.visits ?? 0)}
                sub={zh ? `页/次 ${(cur?.views_per_visit ?? 0).toFixed(2)}` : `${(cur?.views_per_visit ?? 0).toFixed(2)} views/visit`}
                delta={comparePrev && cur && prev ? calcDelta(cur.visits, prev.visits) : undefined}
                active={chartMetric === 'visits'}
                onClick={() => setChartMetric('visits')}
                loading={summaryLoading}
              />
              <KpiCard
                label={zh ? '页面浏览量' : 'Pageviews'}
                value={formatNumber(cur?.pageviews ?? 0)}
                sub={zh ? `商品浏览会话 ${formatNumber(cur?.product_visits ?? 0)}` : `${formatNumber(cur?.product_visits ?? 0)} product visits`}
                delta={comparePrev && cur && prev ? calcDelta(cur.pageviews, prev.pageviews) : undefined}
                active={chartMetric === 'pageviews'}
                onClick={() => setChartMetric('pageviews')}
                loading={summaryLoading}
              />
              <KpiCard
                label={zh ? '跳出率' : 'Bounce Rate'}
                value={`${(cur?.bounce_rate ?? 0).toFixed(1)}%`}
                sub={zh ? 'GA4 口径：单页 <10s 无交互' : 'GA4 std: 1-page <10s, no event'}
                delta={comparePrev && cur && prev ? calcDelta(cur.bounce_rate, prev.bounce_rate) : undefined}
                invertDelta
                active={chartMetric === 'bounce_rate'}
                onClick={() => setChartMetric('bounce_rate')}
                loading={summaryLoading}
              />
              <KpiCard
                label={zh ? '平均停留时长' : 'Avg. Duration'}
                value={formatDuration(cur?.avg_duration ?? 0)}
                sub={zh ? '单次会话有效时长' : 'Per session'}
                delta={comparePrev && cur && prev ? calcDelta(cur.avg_duration, prev.avg_duration) : undefined}
                active={chartMetric === 'avg_duration'}
                onClick={() => setChartMetric('avg_duration')}
                loading={summaryLoading}
              />
              <KpiCard
                label={zh ? '订单与营收' : 'Orders & Revenue'}
                value={summary?.orders_available === false ? '—' : formatMoney(cur?.revenue ?? 0)}
                sub={
                  summary?.orders_available === false
                    ? zh
                      ? `转化 ${(cur?.conversion_rate ?? 0).toFixed(2)}%`
                      : `CVR ${(cur?.conversion_rate ?? 0).toFixed(2)}%`
                    : zh
                      ? `${formatNumber(cur?.orders ?? 0)} 单 · 转化 ${(cur?.conversion_rate ?? 0).toFixed(2)}%`
                      : `${formatNumber(cur?.orders ?? 0)} orders · ${(cur?.conversion_rate ?? 0).toFixed(2)}% CVR`
                }
                delta={
                  comparePrev && cur && prev && summary?.orders_available !== false
                    ? calcDelta(cur.revenue, prev.revenue)
                    : undefined
                }
                accent="emerald"
                loading={summaryLoading}
              />
            </div>

            {/* Main Trend Chart */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <span>{metricMeta[chartMetric].label}</span>
                    <span className="text-xs font-normal text-slate-400">
                      ({timeseries?.interval === 'hour' ? (zh ? '按小时' : 'Hourly') : (zh ? '按天' : 'Daily')})
                    </span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {zh ? '点击上方任意指标卡片切换趋势曲线' : 'Click any KPI card above to switch the trend metric'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {comparePrev && (
                    <div className="hidden sm:flex items-center gap-3 mr-2 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: metricMeta[chartMetric].color }} />
                        {zh ? '当前周期' : 'Current'}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-0.5 w-3.5 border-t-2 border-dashed border-slate-400" />
                        {zh ? '上一周期' : 'Previous'}
                      </span>
                    </div>
                  )}
                  <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-[11px]">
                    {(['auto', 'hour', 'day'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setIntervalMode(m)}
                        className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                          intervalMode === m ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {m === 'auto' ? (zh ? '自动' : 'Auto') : m === 'hour' ? (zh ? '按时' : 'Hour') : (zh ? '按日' : 'Day')}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="h-72">
                {seriesLoading ? (
                  <div className="h-full rounded-xl bg-slate-50 animate-pulse" />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                      <defs>
                        <linearGradient id="vcAnalyticsFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={metricMeta[chartMetric].color} stopOpacity={0.22} />
                          <stop offset="95%" stopColor={metricMeta[chartMetric].color} stopOpacity={0.01} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: '#94A3B8' }}
                        axisLine={false}
                        tickLine={false}
                        minTickGap={24}
                      />
                      <YAxis
                        allowDecimals={chartMetric === 'bounce_rate'}
                        tick={{ fontSize: 11, fill: '#94A3B8' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          borderRadius: '12px',
                          border: '1px solid #E2E8F0',
                          boxShadow: '0 10px 25px -5px rgba(15,23,42,0.1)',
                          fontSize: '12px',
                        }}
                        labelFormatter={(_, payload) => {
                          const p = payload?.[0]?.payload as { bucket?: string; prevBucket?: string } | undefined;
                          if (!p) return '';
                          return comparePrev && p.prevBucket ? `${p.bucket}  vs  ${p.prevBucket}` : p.bucket || '';
                        }}
                        formatter={(val: unknown, name: unknown) => [
                          metricMeta[chartMetric].format(Number(val) || 0),
                          name === 'current' ? (zh ? '当前周期' : 'Current') : (zh ? '上一周期' : 'Previous'),
                        ]}
                      />
                      {comparePrev && (
                        <Area
                          type="monotone"
                          dataKey="previous"
                          stroke="#94A3B8"
                          strokeWidth={1.75}
                          strokeDasharray="4 4"
                          fill="none"
                          dot={false}
                        />
                      )}
                      <Area
                        type="monotone"
                        dataKey="current"
                        stroke={metricMeta[chartMetric].color}
                        strokeWidth={2.5}
                        fill="url(#vcAnalyticsFill)"
                        dot={false}
                        activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* E-commerce Conversion Funnel & Hot Products */}
            <FunnelAndProducts
              metrics={cur}
              ordersAvailable={summary?.orders_available !== false}
              query={baseQuery}
              onFilterPage={(path) => toggleFilter('page', path)}
              zh={zh}
            />

            {/* Sources & Pages Breakdowns */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <BreakdownCard
                titleEn="Traffic Acquisition"
                titleZh="流量来源与归因"
                tabs={[
                  { dim: 'channel', filterKey: 'channel', labelEn: 'Channels', labelZh: '渠道' },
                  { dim: 'referrer', filterKey: 'referrer', labelEn: 'Referrers', labelZh: '来源域名' },
                  { dim: 'utm_source', filterKey: 'utm_source', labelEn: 'UTM Source', labelZh: 'UTM来源' },
                  { dim: 'utm_medium', filterKey: 'utm_medium', labelEn: 'Medium', labelZh: '媒介' },
                  { dim: 'utm_campaign', filterKey: 'utm_campaign', labelEn: 'Campaign', labelZh: '活动' },
                ]}
                query={baseQuery}
                activeFilters={filters}
                onApplyFilter={toggleFilter}
                zh={zh}
              />
              <BreakdownCard
                titleEn="Pages & Content"
                titleZh="受访页面与着陆分析"
                tabs={[
                  { dim: 'page', filterKey: 'page', labelEn: 'Top Pages', labelZh: '热门页面' },
                  { dim: 'entry', filterKey: 'entry', labelEn: 'Entry Pages', labelZh: '着陆页' },
                  { dim: 'exit', filterKey: 'exit', labelEn: 'Exit Pages', labelZh: '退出页' },
                ]}
                query={baseQuery}
                activeFilters={filters}
                onApplyFilter={toggleFilter}
                zh={zh}
                showPageMetrics
              />
            </div>

            {/* Inbound Human Search Keyword Intelligence */}
            <InboundKeywordsCard
              query={baseQuery}
              onFilterEntry={(path) => toggleFilter('entry', path)}
              zh={zh}
            />

            {/* Geography Map + Countries/Regions/Cities */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              <div className="xl:col-span-7 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {zh ? '全球访客地理分布' : 'Global Visitor Geography'}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {zh ? '点击地图上任意高亮国家即可按国家联动筛选整个面板' : 'Click any highlighted country to filter the entire dashboard'}
                    </p>
                  </div>
                  {filters.country && (
                    <button
                      type="button"
                      onClick={() => removeFilter('country')}
                      className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 underline"
                    >
                      {zh ? `取消筛选 (${filters.country})` : `Clear (${filters.country})`}
                    </button>
                  )}
                </div>
                <WorldMap
                  countryData={mapCountryData}
                  selectedCountry={filters.country || null}
                  onCountryClick={(code) => toggleFilter('country', code)}
                  zh={zh}
                />
              </div>

              <div className="xl:col-span-5">
                <BreakdownCard
                  titleEn="Locations"
                  titleZh="国家 / 地区 / 城市"
                  tabs={[
                    { dim: 'country', filterKey: 'country', labelEn: 'Countries', labelZh: '国家' },
                    { dim: 'region', filterKey: 'region', labelEn: 'Regions', labelZh: '省/州' },
                    { dim: 'city', filterKey: 'city', labelEn: 'Cities', labelZh: '城市' },
                  ]}
                  query={baseQuery}
                  activeFilters={filters}
                  onApplyFilter={toggleFilter}
                  zh={zh}
                />
              </div>
            </div>

            {/* Devices / Browsers / OS & Audience */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <BreakdownCard
                titleEn="Devices & Technology"
                titleZh="设备与技术环境"
                tabs={[
                  { dim: 'device', filterKey: 'device', labelEn: 'Device', labelZh: '设备类型' },
                  { dim: 'browser', filterKey: 'browser', labelEn: 'Browser', labelZh: '浏览器' },
                  { dim: 'os', filterKey: 'os', labelEn: 'OS', labelZh: '操作系统' },
                ]}
                query={baseQuery}
                activeFilters={filters}
                onApplyFilter={toggleFilter}
                zh={zh}
              />
              <BreakdownCard
                titleEn="Audience Profile"
                titleZh="受众特征"
                tabs={[
                  { dim: 'visitor_type', filterKey: 'visitor_type', labelEn: 'New vs Returning', labelZh: '新老访客' },
                  { dim: 'language', filterKey: 'language', labelEn: 'Languages', labelZh: '浏览器语言' },
                ]}
                query={baseQuery}
                activeFilters={filters}
                onApplyFilter={toggleFilter}
                zh={zh}
              />
            </div>

            {/* Peak Traffic Heatmap (7x24) */}
            <TrafficHeatmapCard query={baseQuery} zh={zh} />

            {/* Custom Conversion Events & Site Search Keywords */}
            <EventsAndSearchCard query={baseQuery} zh={zh} />

            {/* Embedded Live Visitor Log Preview on Overview */}
            <SessionLogPanel
              query={baseQuery}
              onSelectSession={(sid) => setSelectedSessionId(sid)}
              zh={zh}
            />
          </div>
        )}

        {/* ======================== TAB: REALTIME ======================== */}
        {activeTab === 'realtime' && (
          <RealtimePanel
            data={realtime}
            isLoading={realtimeLoading}
            isFetching={realtimeFetching}
            onRefresh={() => void refetchRealtime()}
            onSelectSession={(sid) => setSelectedSessionId(sid)}
            zh={zh}
          />
        )}

        {/* ======================== TAB: VISITOR LOG ======================== */}
        {activeTab === 'sessions' && (
          <SessionLogPanel
            query={baseQuery}
            onSelectSession={(sid) => setSelectedSessionId(sid)}
            zh={zh}
            externalSearch={sessionSearchSeed}
          />
        )}

        {/* ======================== TAB: BOT SHIELD ======================== */}
        {activeTab === 'shield' && (
          <BotShieldPanel zh={zh} onInspectIP={handleInspectIPFromShield} />
        )}

        {/* ======================== TAB: LEGACY SERVER LOGS ======================== */}
        {activeTab === 'legacy' && (
          <LegacyLogsPanel startDay={range.startDay} endDay={range.endDay} zh={zh} />
        )}

        {/* ======================== TAB: SETTINGS ======================== */}
        {activeTab === 'settings' && <SettingsPanel settings={settings} zh={zh} />}
      </div>

      {/* Session Journey Slide-Over Drawer */}
      <SessionDetailDrawer
        sessionId={selectedSessionId}
        onClose={() => setSelectedSessionId(null)}
        onSelectSession={(sid) => setSelectedSessionId(sid)}
        zh={zh}
      />
    </AdminLayout>
  );
}

function KpiCard({
  label,
  value,
  sub,
  delta,
  invertDelta = false,
  active = false,
  accent,
  onClick,
  loading,
}: {
  label: string;
  value: string;
  sub?: string;
  delta?: { pct: number | null; direction: 'up' | 'down' | 'flat' };
  invertDelta?: boolean;
  active?: boolean;
  accent?: 'emerald';
  onClick?: () => void;
  loading?: boolean;
}) {
  const isGood =
    delta && delta.direction !== 'flat'
      ? invertDelta
        ? delta.direction === 'down'
        : delta.direction === 'up'
      : null;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={`text-left rounded-2xl border p-4 transition-all ${
        active
          ? 'border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-500/40 shadow-xs'
          : accent === 'emerald'
            ? 'border-emerald-200/80 bg-emerald-50/40 hover:border-emerald-300'
            : 'border-slate-200/80 bg-white hover:border-slate-300 shadow-2xs'
      } ${onClick ? 'cursor-pointer' : 'cursor-default'}`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 truncate">
          {label}
        </span>
        {delta && delta.direction !== 'flat' && (
          <span
            className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
              isGood ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
            }`}
          >
            {delta.direction === 'up' ? (
              <ArrowTrendingUpIcon className="w-3 h-3" />
            ) : (
              <ArrowTrendingDownIcon className="w-3 h-3" />
            )}
            {delta.pct === null ? 'NEW' : `${Math.abs(delta.pct)}%`}
          </span>
        )}
      </div>
      <div className="mt-1.5 text-xl font-extrabold tracking-tight text-slate-900 tabular-nums truncate">
        {loading ? (
          <span className="inline-block h-6 w-20 rounded bg-slate-200 animate-pulse" />
        ) : (
          value
        )}
      </div>
      {sub && <div className="mt-1 text-[11px] text-slate-500 truncate">{sub}</div>}
    </button>
  );
}
