'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  ShieldCheckIcon,
  ShieldExclamationIcon,
  SparklesIcon,
  ArrowPathIcon,
  NoSymbolIcon,
  CheckCircleIcon,
  MagnifyingGlassIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import {
  BotShieldService,
  type BotShieldConfig,
  type BotShieldStatus,
  type ShieldAnomaliesReport,
} from '@/services/bot-shield.service';
import { queryKeys } from '@/lib/react-query';
import { countryFlag } from '@/components/admin/analytics/AnalyticsUtils';

interface BotShieldPanelProps {
  zh?: boolean;
  onInspectIP?: (ip: string) => void;
}

export default function BotShieldPanel({ zh = true, onInspectIP }: BotShieldPanelProps) {
  const qc = useQueryClient();
  const [cfg, setCfg] = useState<BotShieldConfig | null>(null);
  const [cfgDirty, setCfgDirty] = useState(false);
  const [manualBanIP, setManualBanIP] = useState('');
  const [newCIDR, setNewCIDR] = useState('');
  const [newCIDRReason, setNewCIDRReason] = useState('');
  const [newWhitelistIP, setNewWhitelistIP] = useState('');
  const [newWhitelistNote, setNewWhitelistNote] = useState('');

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['admin-bot-shield-status'] });
    void qc.invalidateQueries({ queryKey: ['admin-bot-shield-anomalies'] });
    void qc.invalidateQueries({ queryKey: queryKeys.analytics.all() });
  };

  const { data: status, isLoading } = useQuery<BotShieldStatus>({
    queryKey: ['admin-bot-shield-status'],
    queryFn: () => BotShieldService.getStatus(),
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
  });

  const {
    data: anomalies,
    isLoading: anomaliesLoading,
    isFetching: anomaliesFetching,
    refetch: refetchAnomalies,
  } = useQuery<ShieldAnomaliesReport>({
    queryKey: ['admin-bot-shield-anomalies', 7],
    queryFn: () => BotShieldService.getAnomalies(7),
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    if (status?.config && !cfgDirty) {
      setCfg(status.config);
    }
  }, [status, cfgDirty]);

  const patchCfg = (patch: Partial<BotShieldConfig>) => {
    setCfgDirty(true);
    setCfg((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const saveMutation = useMutation({
    mutationFn: (next: BotShieldConfig) => {
      const normalized = next.require_pow_all ? { ...next, pow_enabled: true } : next;
      return BotShieldService.updateConfig(normalized);
    },
    onSuccess: (saved) => {
      setCfg(saved);
      setCfgDirty(false);
      invalidateAll();
      toast.success(zh ? '纯代码反爬与哈希校验配置已生效' : 'BotShield configuration saved');
    },
    onError: () => toast.error(zh ? '保存配置失败' : 'Failed to save config'),
  });

  const refreshCidrMutation = useMutation({
    mutationFn: () => BotShieldService.refreshCIDRs(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-bot-shield-status'] });
      toast.success(
        zh
          ? '已同步 Google / Bing / Apple / OpenAI / Perplexity / Cloudflare 官方 IP 段'
          : 'Official crawler CIDRs refreshed'
      );
    },
    onError: () => toast.error(zh ? '同步官方 IP 段失败' : 'Failed to refresh CIDRs'),
  });

  const cleanHistoryMutation = useMutation({
    mutationFn: (days: number) => BotShieldService.cleanHistory(days),
    onSuccess: (res) => {
      invalidateAll();
      toast.success(
        zh
          ? `清洗完成：净化 ${res.sessions_cleaned} 个爬虫会话、${res.events_cleaned} 条事件、${res.visitor_logs_cleaned} 条服务端日志`
          : `Cleaned ${res.sessions_cleaned} sessions, ${res.events_cleaned} events, ${res.visitor_logs_cleaned} server logs`
      );
    },
    onError: () => toast.error(zh ? '历史清洗失败' : 'Cleanup failed'),
  });

  const blockClusterMutation = useMutation({
    mutationFn: (payload: { cidr?: string; ip?: string; ban_subnet?: boolean; ban_ip?: boolean; reason: string }) =>
      BotShieldService.markBot({
        cidr: payload.cidr,
        ip: payload.ip,
        ban_subnet: payload.ban_subnet,
        ban_ip: payload.ban_ip,
        ban_hours: 24,
        reason: payload.reason,
        days: 90,
      }),
    onSuccess: (res) => {
      invalidateAll();
      const target = res.blocked_cidr || res.banned_ip || '目标';
      toast.success(
        zh
          ? `已封禁 ${target} 并净化 ${res.sessions_marked} 条会话（含 ${res.events_marked} 条事件）`
          : `Blocked ${target} and scrubbed ${res.sessions_marked} sessions`
      );
    },
    onError: () => toast.error(zh ? '封禁清洗失败' : 'Action failed'),
  });

  const unbanMutation = useMutation({
    mutationFn: (ip: string) => BotShieldService.unbanIP(ip),
    onSuccess: () => {
      invalidateAll();
      toast.success(zh ? '已解除 IP 封禁' : 'IP unbanned');
    },
    onError: () => toast.error(zh ? '解封失败' : 'Failed to unban'),
  });

  const banMutation = useMutation({
    mutationFn: (ip: string) =>
      BotShieldService.markBot({ ip, ban_ip: true, ban_hours: 24, reason: 'manual_admin_ban', days: 90 }),
    onSuccess: (res) => {
      setManualBanIP('');
      invalidateAll();
      toast.success(
        zh
          ? `已封禁 IP（24h）并同步净化 ${res.sessions_marked} 条会话`
          : `Banned IP (24h) & scrubbed ${res.sessions_marked} sessions`
      );
    },
    onError: () => toast.error(zh ? '封禁失败' : 'Failed to ban IP'),
  });

  const addCIDRMutation = useMutation({
    mutationFn: ({ cidr, reason }: { cidr: string; reason: string }) =>
      BotShieldService.addBlockedCIDR(cidr, reason || 'admin_blocked_subnet', true),
    onSuccess: (res) => {
      setNewCIDR('');
      setNewCIDRReason('');
      invalidateAll();
      toast.success(
        zh
          ? `已封禁网段 ${res.blocked_cidr} 并净化 ${res.sessions_marked} 条会话`
          : `Blocked ${res.blocked_cidr} & scrubbed ${res.sessions_marked} sessions`
      );
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : zh ? '无效的公网 IP 或 CIDR（最小 /16）' : 'Invalid public CIDR';
      toast.error(msg);
    },
  });

  const removeCIDRMutation = useMutation({
    mutationFn: (cidr: string) => BotShieldService.removeBlockedCIDR(cidr),
    onSuccess: () => {
      invalidateAll();
      toast.success(zh ? '已移除网段封禁' : 'CIDR unblocked');
    },
    onError: () => toast.error(zh ? '移除网段失败' : 'Failed to unblock CIDR'),
  });

  const addWhitelistMutation = useMutation({
    mutationFn: ({ ip, note }: { ip: string; note: string }) =>
      BotShieldService.addWhitelistIP(ip, note || 'trusted_human'),
    onSuccess: () => {
      setNewWhitelistIP('');
      setNewWhitelistNote('');
      invalidateAll();
      toast.success(zh ? '已加入信任白名单（永久免校验、不计为爬虫）' : 'IP added to trusted whitelist');
    },
    onError: () => toast.error(zh ? '请输入有效的 IP 地址' : 'Invalid IP address'),
  });

  const removeWhitelistMutation = useMutation({
    mutationFn: (ip: string) => BotShieldService.removeWhitelistIP(ip),
    onSuccess: () => {
      invalidateAll();
      toast.success(zh ? '已移出白名单' : 'IP removed from whitelist');
    },
    onError: () => toast.error(zh ? '移除失败' : 'Failed to remove IP'),
  });

  const stats = status?.stats || {};
  const verifiedBots = status?.verified_bots || {};
  const cidrCounts = status?.cidr_counts || {};
  const totalCidrs = Object.values(cidrCounts).reduce((a, b) => a + b, 0);
  const customBlockedCIDRs = status?.custom_blocked_cidrs || [];
  const whitelistedIPs = status?.whitelisted_ips || [];
  const autoFlaggedSubnets = status?.auto_flagged_subnets || [];
  const shieldEnabled = cfg?.enabled ?? status?.config?.enabled ?? true;

  const hasAnomalies =
    (anomalies?.subnets?.length || 0) > 0 ||
    (anomalies?.flood_ips?.length || 0) > 0 ||
    (anomalies?.synthetic_fingerprint_count || 0) > 0;

  return (
    <div className="space-y-5">
      {/* Main Shield Header + KPIs */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <ShieldCheckIcon className="w-5 h-5 text-emerald-600 shrink-0" />
              <h2 className="text-base font-bold text-slate-900">
                {zh
                  ? '纯代码反爬护盾 × Analytics 联动中心'
                  : 'Pure-Code BotShield × Analytics Command Center'}
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold border ${
                  shieldEnabled
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${shieldEnabled ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`}
                />
                {shieldEnabled ? (zh ? '防护与净化运行中' : 'Active') : zh ? '已暂停' : 'Paused'}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {zh
                ? '零 Cloudflare 依赖。自动放行国内外真 SEO & AI GEO 爬虫（Google / Bing / OpenAI / Perplexity / Claude / 豆包 / DeepSeek / 百度 / Kimi / 通义等）且全部排除在人类 UV 之外；伪造 UA 直接 403；代理池与异常流量触发无感 SHA-256 哈希校验。'
                : 'Zero Cloudflare WAF dependency. Verified global & China SEO/AI GEO crawlers receive HTTP 200 while staying excluded from human UV; spoofed UAs get 403; proxy pools & suspicious hits face invisible SHA-256 PoW.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={cleanHistoryMutation.isPending}
              onClick={() => cleanHistoryMutation.mutate(30)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <SparklesIcon className={`w-3.5 h-3.5 ${cleanHistoryMutation.isPending ? 'animate-spin' : ''}`} />
              {cleanHistoryMutation.isPending
                ? zh
                  ? '清洗中…'
                  : 'Cleaning…'
                : zh
                  ? '一键回溯清洗脏数据 (30天)'
                  : 'Clean Bot History (30d)'}
            </button>
            <button
              type="button"
              disabled={refreshCidrMutation.isPending}
              onClick={() => refreshCidrMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <ArrowPathIcon className={`w-3.5 h-3.5 ${refreshCidrMutation.isPending ? 'animate-spin' : ''}`} />
              {refreshCidrMutation.isPending
                ? zh
                  ? '同步中…'
                  : 'Syncing…'
                : zh
                  ? `同步官方 IP 库 (${totalCidrs})`
                  : `Sync Official CIDRs (${totalCidrs})`}
            </button>
          </div>
        </div>

        {/* 5 Live KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/40 p-3.5">
            <div className="text-[11px] font-medium text-slate-500">
              {zh ? '真 SEO / AI GEO 放行' : 'Verified SEO/AI Allowed'}
            </div>
            <div className="mt-1 text-2xl font-extrabold text-emerald-700 tabular-nums">
              {(stats.verified_bots_allowed || 0).toLocaleString()}
            </div>
            <div className="mt-0.5 text-[11px] text-emerald-700/80">
              {zh ? '正常收录 · 不计 UV' : 'HTTP 200 · Excluded from UV'}
            </div>
          </div>
          <div className="rounded-xl border border-indigo-200/70 bg-indigo-50/40 p-3.5">
            <div className="text-[11px] font-medium text-slate-500">
              {zh ? '已排除刷量 / 虚假 UV' : 'Fake UVs Excluded'}
            </div>
            <div className="mt-1 text-2xl font-extrabold text-indigo-700 tabular-nums">
              {(stats.analytics_bots_excluded || 0).toLocaleString()}
            </div>
            <div className="mt-0.5 text-[11px] text-indigo-700/80">
              {zh ? '实时联动 Analytics 净化' : 'Auto-scrubbed in Analytics'}
            </div>
          </div>
          <div className="rounded-xl border border-rose-200/70 bg-rose-50/40 p-3.5">
            <div className="text-[11px] font-medium text-slate-500">
              {zh ? '伪造 UA / 封禁拦截 (403)' : 'Fake Bots / Bans (403)'}
            </div>
            <div className="mt-1 text-2xl font-extrabold text-rose-700 tabular-nums">
              {((stats.blocked_fake_bots || 0) + (stats.blocked_banned || 0)).toLocaleString()}
            </div>
            <div className="mt-0.5 text-[11px] text-rose-700/80">
              {zh
                ? `假爬虫 ${stats.blocked_fake_bots || 0} · 黑名单 ${stats.blocked_banned || 0}`
                : `Spoof ${stats.blocked_fake_bots || 0} · Banned ${stats.blocked_banned || 0}`}
            </div>
          </div>
          <div className="rounded-xl border border-sky-200/70 bg-sky-50/40 p-3.5">
            <div className="text-[11px] font-medium text-slate-500">
              {zh ? 'SHA-256 哈希质询 / 通过' : 'SHA-256 PoW Chal / Pass'}
            </div>
            <div className="mt-1 text-2xl font-extrabold text-sky-700 tabular-nums">
              {(stats.pow_challenged || 0).toLocaleString()}
              <span className="ml-1.5 text-xs font-semibold text-slate-500">
                / {(stats.pow_passed || 0).toLocaleString()}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-sky-700/80">
              {zh ? '通过后自动标记「已过哈希」' : 'Earns PoW Verified badge'}
            </div>
          </div>
          <div className="rounded-xl border border-amber-200/70 bg-amber-50/40 p-3.5">
            <div className="text-[11px] font-medium text-slate-500">
              {zh ? 'API 拖库拦截 / 蜜罐抓获' : 'API Blocked / Honeypot'}
            </div>
            <div className="mt-1 text-2xl font-extrabold text-amber-700 tabular-nums">
              {(stats.api_blocked || 0).toLocaleString()}
              <span className="ml-1.5 text-xs font-semibold text-slate-500">
                / {(stats.honeypot_caught || 0).toLocaleString()}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-amber-700/80">
              {zh ? '自动连坐回溯近 24h UV' : 'Retro-scrubs 24h UV'}
            </div>
          </div>
        </div>

        {/* Official CIDR & Verified Bot Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
            <div className="text-xs font-semibold text-slate-700 mb-2">
              {zh ? '已同步官方爬虫 IP 库（每 6 小时自动刷新）' : 'Official Crawler CIDR Feeds (auto-sync 6h)'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.keys(cidrCounts).length === 0 ? (
                <span className="text-xs text-slate-400">{isLoading ? '加载中…' : '初始化同步中'}</span>
              ) : (
                Object.entries(cidrCounts).map(([group, count]) => (
                  <span
                    key={group}
                    className="inline-flex items-center rounded-md bg-white border border-slate-200 px-2 py-0.5 text-xs text-slate-700"
                  >
                    {group}: <strong className="ml-1 tabular-nums">{count}</strong>
                  </span>
                ))
              )}
              <span className="inline-flex items-center rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs text-emerald-700">
                {zh ? '内置国内 AI/搜索 IP 段已启用' : 'Built-in China AI/Search CIDRs active'}
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
            <div className="text-xs font-semibold text-slate-700 mb-2">
              {zh ? '已验证放行的真实 SEO / AI GEO 爬虫分布' : 'Verified SEO & AI GEO Crawlers Allowed'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.keys(verifiedBots).length === 0 ? (
                <span className="text-xs text-slate-400">
                  {zh ? '暂无记录（等待真搜索引擎/AI 访问）' : 'Waiting for crawler visits'}
                </span>
              ) : (
                Object.entries(verifiedBots)
                  .sort((a, b) => b[1] - a[1])
                  .map(([name, count]) => (
                    <span
                      key={name}
                      className="inline-flex items-center rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs text-emerald-800"
                    >
                      {name}: <strong className="ml-1 tabular-nums">{count}</strong>
                    </span>
                  ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* NEW: Analytics <-> Shield Suspicious Cluster Radar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div className="flex items-center gap-2.5">
            {hasAnomalies ? (
              <ShieldExclamationIcon className="w-5 h-5 text-amber-600 shrink-0" />
            ) : (
              <CheckCircleIcon className="w-5 h-5 text-emerald-600 shrink-0" />
            )}
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {zh ? '疑似爬虫 / 代理农场自动巡检（近 7 天未过滤会话）' : 'Suspicious Cluster Radar (Last 7d Human Sessions)'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {zh
                  ? '实时扫描当前计入 UV 的会话，自动识别无交互 /24 云机房网段、单 IP 刷量与伪造无头指纹，支持一键封禁并回溯净化 UV'
                  : 'Continuously scans active human UV sessions to catch zero-engagement /24 farms, cookie-clearing IPs, and synthetic headless viewports.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={anomaliesFetching}
            onClick={() => void refetchAnomalies()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <ArrowPathIcon className={`w-3.5 h-3.5 ${anomaliesFetching ? 'animate-spin' : ''}`} />
            {zh ? '重新巡检' : 'Rescan'}
          </button>
        </div>

        {anomaliesLoading ? (
          <div className="h-20 rounded-xl bg-slate-50 animate-pulse" />
        ) : !hasAnomalies ? (
          <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-4 py-3.5 flex items-center justify-between gap-3 text-xs text-emerald-900">
            <div className="flex items-center gap-2">
              <CheckCircleIcon className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="font-semibold">
                {zh
                  ? '当前近 7 天访客数据非常纯净，未检测到异常 /24 代理农场、单 IP 刷量或合成无头指纹。'
                  : 'Last 7 days analytics data is clean — no suspicious /24 farms, flood IPs, or synthetic headless fingerprints detected.'}
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Synthetic Fingerprints alert */}
            {(anomalies?.synthetic_fingerprint_count || 0) > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="text-amber-900">
                  <strong>
                    {zh
                      ? `发现 ${anomalies?.synthetic_fingerprint_count} 条合成无头浏览器指纹会话`
                      : `Found ${anomalies?.synthetic_fingerprint_count} synthetic headless fingerprint sessions`}
                  </strong>
                  <span className="ml-2 text-amber-800/80">
                    {zh
                      ? '（如 0px / 800px 视口、Android+430px 伪装、直连 macOS+1366px 等）'
                      : '(0px/800px viewport, Android+430px proxy spoof, direct macOS+1366px)'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={cleanHistoryMutation.isPending}
                  onClick={() => cleanHistoryMutation.mutate(30)}
                  className="rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  {zh ? '一键清洗合成指纹' : 'Clean Fingerprints'}
                </button>
              </div>
            )}

            {/* Suspicious /24 Subnets Table */}
            {anomalies && anomalies.subnets.length > 0 && (
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2">
                  {zh ? `高危 /24 代理或机房集群 (${anomalies.subnets.length})` : `Suspicious /24 Subnets (${anomalies.subnets.length})`}
                </div>
                <div className="overflow-x-auto rounded-xl border border-slate-200/80">
                  <table className="min-w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-[11px] font-semibold text-slate-500 border-b border-slate-200/70">
                        <th className="py-2 pl-3.5 pr-2">{zh ? '/24 网段' : '/24 Subnet'}</th>
                        <th className="py-2 px-2">{zh ? '地区 / 特征' : 'Region / Fingerprint'}</th>
                        <th className="py-2 px-2 text-right">{zh ? '会话 / UV' : 'Sess / UV'}</th>
                        <th className="py-2 px-2 text-right">{zh ? '均值 PV / 停留' : 'Avg PV / Dur'}</th>
                        <th className="py-2 pl-2 pr-3.5 text-right">{zh ? '闭环处置' : 'Action'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {anomalies.subnets.map((sub) => (
                        <tr key={sub.cidr} className="hover:bg-slate-50/70">
                          <td className="py-2 pl-3.5 pr-2 font-mono font-semibold text-slate-800">
                            <div className="flex items-center gap-1.5">
                              <span>{sub.cidr}</span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  sub.risk === 'high'
                                    ? 'bg-rose-100 text-rose-700'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {sub.risk === 'high' ? (zh ? '高危' : 'HIGH') : zh ? '疑似' : 'MED'}
                              </span>
                            </div>
                          </td>
                          <td className="py-2 px-2 text-slate-600">
                            {countryFlag(sub.country_code)} {sub.country || sub.country_code || '-'} ·{' '}
                            {sub.top_os || '-'} {sub.top_screen ? `${sub.top_screen}px` : ''} · Direct{' '}
                            {Math.round(sub.direct_ratio * 100)}%
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums font-semibold text-slate-800">
                            {sub.sessions} / {sub.visitors}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums text-slate-500">
                            {sub.avg_pageviews.toFixed(1)} PV · {Math.round(sub.avg_duration_s)}s
                          </td>
                          <td className="py-2 pl-2 pr-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {onInspectIP && (
                                <button
                                  type="button"
                                  onClick={() => onInspectIP(sub.cidr.replace('.0/24', '.'))}
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                                >
                                  {zh ? '查会话' : 'Inspect'}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={blockClusterMutation.isPending}
                                onClick={() =>
                                  blockClusterMutation.mutate({
                                    cidr: sub.cidr,
                                    ban_subnet: true,
                                    reason: 'anomaly_radar_subnet_farm',
                                  })
                                }
                                className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                              >
                                {zh ? '封禁 /24 并清洗 UV' : 'Block /24 & Scrub'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Single-IP UV Flooders */}
            {anomalies && anomalies.flood_ips.length > 0 && (
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2">
                  {zh
                    ? `单 IP 多访客 ID 刷量（疑似清空 Cookie 无头爬虫：${anomalies.flood_ips.length}）`
                    : `Single-IP UV Flooders (${anomalies.flood_ips.length})`}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {anomalies.flood_ips.map((f) => (
                    <div
                      key={f.ip}
                      className="rounded-xl border border-slate-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900">{f.ip}</span>
                          <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 tabular-nums">
                            {f.visitors} UV / {f.sessions} 次
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                          {countryFlag(f.country_code)} {f.country || f.country_code || '-'} · {f.os} · {f.browser}{' '}
                          {f.screen_width ? `· ${f.screen_width}px` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onInspectIP && (
                          <button
                            type="button"
                            onClick={() => onInspectIP(f.ip)}
                            className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                          >
                            {zh ? '查' : 'View'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={blockClusterMutation.isPending}
                          onClick={() =>
                            blockClusterMutation.mutate({
                              ip: f.ip,
                              ban_ip: true,
                              reason: 'anomaly_radar_uv_flood',
                            })
                          }
                          className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          {zh ? '拉黑并清洗' : 'Ban & Scrub'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Auto-flagged /24 subnets from real-time Analytics beacon watcher */}
        {autoFlaggedSubnets.length > 0 && (
          <div className="pt-3 border-t border-slate-100">
            <div className="text-xs font-semibold text-slate-700 mb-2">
              {zh
                ? `实时自动拦截中的异常 /24 网段（未过 PoW 触发 1h 刷量保护：${autoFlaggedSubnets.length}）`
                : `Auto-Flagged /24 Subnets (${autoFlaggedSubnets.length})`}
            </div>
            <div className="flex flex-wrap gap-2">
              {autoFlaggedSubnets.map((s) => (
                <div
                  key={s.ip}
                  className="inline-flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1 text-xs text-amber-900"
                >
                  <span className="font-mono font-semibold">{s.ip}</span>
                  <span className="text-[11px] text-amber-700">
                    {s.reason} ({Math.max(1, Math.round(s.ttl_seconds / 60))}m)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      blockClusterMutation.mutate({
                        cidr: s.ip,
                        ban_subnet: true,
                        reason: 'promoted_auto_subnet_flag',
                      })
                    }
                    className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700"
                  >
                    {zh ? '升级永久封禁' : 'Hard Block'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Custom Blocked /24 CIDRs + Whitelisted Trusted IPs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Custom Blocked Subnets */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <NoSymbolIcon className="w-4 h-4 text-rose-600" />
              {zh
                ? `自定义封禁网段 (/24 CIDR · ${customBlockedCIDRs.length})`
                : `Custom Blocked /24 CIDRs (${customBlockedCIDRs.length})`}
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {zh
                ? '热生效无需重启。仍优先放行已验证官方 SEO/AI 爬虫，其他请求直接 403 且永久排除 UV。'
                : 'Live Redis rules (no restart). Official verified SEO/AI crawlers still bypass safely.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newCIDR}
              onChange={(e) => setNewCIDR(e.target.value)}
              placeholder={zh ? '如 43.173.160.0/24 或单 IP' : 'e.g. 43.173.160.0/24'}
              className="flex-1 min-w-[150px] rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono"
            />
            <input
              type="text"
              value={newCIDRReason}
              onChange={(e) => setNewCIDRReason(e.target.value)}
              placeholder={zh ? '备注（可选）' : 'Reason (optional)'}
              className="w-32 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={!newCIDR.trim() || addCIDRMutation.isPending}
              onClick={() => addCIDRMutation.mutate({ cidr: newCIDR.trim(), reason: newCIDRReason.trim() })}
              className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {zh ? '封禁并清洗' : 'Block & Scrub'}
            </button>
          </div>
          <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-100 divide-y divide-slate-100 text-xs">
            {customBlockedCIDRs.length === 0 ? (
              <div className="p-3 text-slate-400">
                {zh ? '暂无自定义封禁网段（内置新加坡云农场网段已默认生效）' : 'No custom blocked CIDRs yet'}
              </div>
            ) : (
              customBlockedCIDRs.map((c) => (
                <div key={c.cidr} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-slate-800">{c.cidr}</span>
                    {c.reason && <span className="ml-2 text-slate-500">{c.reason}</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeCIDRMutation.mutate(c.cidr)}
                    className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-600 shrink-0"
                    title={zh ? '移除' : 'Remove'}
                  >
                    <TrashIcon className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Trusted IP Whitelist */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <ShieldCheckIcon className="w-4 h-4 text-sky-600" />
              {zh
                ? `信任白名单 IP（免校验放行 · ${whitelistedIPs.length}）`
                : `Trusted IP Whitelist (${whitelistedIPs.length})`}
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {zh
                ? '适用于大客户公司出口 IP、测试机或误判访客：永久免哈希质询、不会被清洗脚本误删。'
                : 'Ideal for key customer offices or falsely flagged visitors: bypasses PoW and cleanup sweeps.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newWhitelistIP}
              onChange={(e) => setNewWhitelistIP(e.target.value)}
              placeholder={zh ? '输入信任 IP…' : 'Trusted IP…'}
              className="flex-1 min-w-[150px] rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono"
            />
            <input
              type="text"
              value={newWhitelistNote}
              onChange={(e) => setNewWhitelistNote(e.target.value)}
              placeholder={zh ? '备注（如德国客户）' : 'Note (optional)'}
              className="w-32 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={!newWhitelistIP.trim() || addWhitelistMutation.isPending}
              onClick={() =>
                addWhitelistMutation.mutate({ ip: newWhitelistIP.trim(), note: newWhitelistNote.trim() })
              }
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              {zh ? '加入白名单' : 'Whitelist'}
            </button>
          </div>
          <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-100 divide-y divide-slate-100 text-xs">
            {whitelistedIPs.length === 0 ? (
              <div className="p-3 text-slate-400">{zh ? '暂无白名单 IP' : 'No whitelisted IPs'}</div>
            ) : (
              whitelistedIPs.map((w) => (
                <div key={w.ip} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-slate-800">{w.ip}</span>
                    {w.note && <span className="ml-2 text-slate-500">{w.note}</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeWhitelistMutation.mutate(w.ip)}
                    className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-600 shrink-0"
                    title={zh ? '移除' : 'Remove'}
                  >
                    <TrashIcon className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Rules & Thresholds Configuration */}
      {cfg && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 space-y-4">
          <h3 className="text-sm font-bold text-slate-900">
            {zh ? '反爬护盾规则与哈希 PoW 参数' : 'Shield Rules & SHA-256 PoW Parameters'}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs font-medium">
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.enabled}
                onChange={(e) => patchCfg({ enabled: e.target.checked })}
                className="rounded border-slate-300 text-indigo-600"
              />
              {zh ? '启用纯代码反爬总开关' : 'Enable BotShield Master Switch'}
            </label>
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.verify_crawlers}
                onChange={(e) => patchCfg({ verify_crawlers: e.target.checked })}
                className="rounded border-slate-300 text-indigo-600"
              />
              {zh ? '真假爬虫 IP/FCrDNS 核验（假 UA 直接 403）' : 'Verify Crawler IP/FCrDNS (Block Spoof 403)'}
            </label>
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.pow_enabled || Boolean(cfg.require_pow_all)}
                onChange={(e) =>
                  patchCfg({
                    pow_enabled: e.target.checked,
                    require_pow_all: e.target.checked ? Boolean(cfg.require_pow_all) : false,
                  })
                }
                className="rounded border-slate-300 text-indigo-600"
              />
              {zh ? '启用 SHA-256 PoW 质询总开关（关闭会停用全站质询）' : 'Enable SHA-256 PoW Engine (Master)'}
            </label>
            <label className="flex items-center gap-2 text-indigo-800 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(cfg.require_pow_all)}
                onChange={(e) =>
                  patchCfg({
                    require_pow_all: e.target.checked,
                    pow_enabled: e.target.checked ? true : cfg.pow_enabled,
                  })
                }
                className="rounded border-indigo-400 text-indigo-600"
              />
              {zh ? '强制全站默认展示 PoW 质询页（仅 Google/Bing/OpenAI/Perplexity 直通）' : 'Mandatory PoW Challenge Page (Core SEO Only Exempt)'}
            </label>
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.public_api_guard}
                onChange={(e) => patchCfg({ public_api_guard: e.target.checked })}
                className="rounded border-slate-300 text-indigo-600"
              />
              {zh ? '公开 API 防裸刷保护（/public/products 等）' : 'Guard Public Catalog APIs'}
            </label>
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.honeypot_enabled}
                onChange={(e) => patchCfg({ honeypot_enabled: e.target.checked })}
                className="rounded border-slate-300 text-indigo-600"
              />
              {zh ? '启用 robots.txt 隐形蜜罐自动封禁' : 'Enable Honeypot Auto-Ban'}
            </label>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <label className="block">
              <span className="text-[11px] font-medium text-slate-500">{zh ? 'PoW 哈希难度' : 'PoW Difficulty'}</span>
              <select
                value={cfg.pow_difficulty}
                onChange={(e) => patchCfg({ pow_difficulty: Number(e.target.value) })}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs bg-white"
              >
                <option value={3}>3（极快 ~10ms）</option>
                <option value={4}>4（推荐 ~80ms）</option>
                <option value={5}>5（高强 ~800ms）</option>
              </select>
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-slate-500">{zh ? '通行证有效期(分)' : 'Cookie TTL (m)'}</span>
              <input
                type="number"
                min={10}
                max={1440}
                value={cfg.pow_cookie_ttl_minutes}
                onChange={(e) => patchCfg({ pow_cookie_ttl_minutes: Number(e.target.value) || 60 })}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-slate-500">{zh ? '公网单页最大条数' : 'Max Page Size'}</span>
              <input
                type="number"
                min={12}
                max={100}
                value={cfg.public_max_page_size}
                onChange={(e) => patchCfg({ public_max_page_size: Number(e.target.value) || 48 })}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-slate-500">{zh ? '未验证单IP/5分阈值' : 'Unverified IP/5m'}</span>
              <input
                type="number"
                min={3}
                max={500}
                value={cfg.ip_limit_per_5min}
                onChange={(e) => patchCfg({ ip_limit_per_5min: Number(e.target.value) || 25 })}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-slate-500">{zh ? '未验证/24网段/5分' : 'Unverified /24/5m'}</span>
              <input
                type="number"
                min={10}
                max={2000}
                value={cfg.subnet_limit_per_5min}
                onChange={(e) => patchCfg({ subnet_limit_per_5min: Number(e.target.value) || 120 })}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-slate-500">{zh ? '蜜罐封禁时长(时)' : 'Honeypot Ban (h)'}</span>
              <input
                type="number"
                min={1}
                max={168}
                value={cfg.honeypot_ban_hours}
                onChange={(e) => patchCfg({ honeypot_ban_hours: Number(e.target.value) || 24 })}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
            </label>
          </div>

          <button
            type="button"
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate(cfg)}
            className="inline-flex items-center rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saveMutation.isPending ? (zh ? '保存中…' : 'Saving…') : zh ? '保存反爬护盾配置' : 'Save Shield Config'}
          </button>
        </div>
      )}

      {/* Banned IPs + Recent Shield Events */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-800">
              {zh ? `当前封禁 IP（${status?.banned_ips?.length || 0}）` : `Banned IPs (${status?.banned_ips?.length || 0})`}
            </h3>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={manualBanIP}
                onChange={(e) => setManualBanIP(e.target.value)}
                placeholder={zh ? '手动封禁 IP…' : 'Ban IP…'}
                className="w-36 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-mono"
              />
              <button
                type="button"
                disabled={!manualBanIP.trim() || banMutation.isPending}
                onClick={() => banMutation.mutate(manualBanIP.trim())}
                className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {zh ? '封禁并清洗' : 'Ban'}
              </button>
            </div>
          </div>
          <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-100 divide-y divide-slate-100 text-xs">
            {!status?.banned_ips || status.banned_ips.length === 0 ? (
              <div className="p-3.5 text-slate-400">{zh ? '暂无封禁 IP' : 'No banned IPs'}</div>
            ) : (
              status.banned_ips.map((b) => (
                <div key={b.ip} className="flex items-center justify-between px-3 py-2">
                  <div className="min-w-0 truncate">
                    <span className="font-mono font-semibold text-slate-800">{b.ip}</span>
                    <span className="ml-2 text-slate-500">{b.reason}</span>
                    <span className="ml-1.5 text-slate-400">({Math.max(1, Math.round(b.ttl_seconds / 60))}m)</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {onInspectIP && (
                      <button
                        type="button"
                        onClick={() => onInspectIP(b.ip)}
                        className="text-slate-500 hover:text-indigo-600"
                        title={zh ? '在访客会话中查看' : 'Inspect in Visitor Log'}
                      >
                        <MagnifyingGlassIcon className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => unbanMutation.mutate(b.ip)}
                      className="font-medium text-indigo-600 hover:underline"
                    >
                      {zh ? '解封' : 'Unban'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="space-y-2.5">
          <h3 className="text-xs font-bold text-slate-800">
            {zh ? '最近拦截 / 哈希质询 / 自动标旗日志' : 'Recent Intercept & PoW Challenge Log'}
          </h3>
          <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-100 divide-y divide-slate-100 text-xs">
            {!status?.recent_events || status.recent_events.length === 0 ? (
              <div className="p-3.5 text-slate-400">{zh ? '暂无近期拦截记录' : 'No recent shield events'}</div>
            ) : (
              status.recent_events.slice(0, 20).map((ev, idx) => (
                <div key={`${ev.timestamp}-${idx}`} className="px-3 py-2 space-y-0.5 hover:bg-slate-50/70">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-medium text-slate-800">{ev.ip}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          ev.action.includes('block') || ev.action.includes('honeypot')
                            ? 'bg-rose-50 text-rose-700'
                            : ev.action.includes('challenge') || ev.action.includes('auto')
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {ev.action} · {ev.reason}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onInspectIP && ev.ip && !ev.ip.includes('/') && (
                        <button
                          type="button"
                          onClick={() => onInspectIP(ev.ip)}
                          className="text-[11px] text-indigo-600 hover:underline"
                        >
                          {zh ? '查会话' : 'Log'}
                        </button>
                      )}
                      {ev.ip && !ev.ip.includes('/') && !ev.action.includes('block_banned') && (
                        <button
                          type="button"
                          onClick={() => banMutation.mutate(ev.ip)}
                          className="text-[11px] text-rose-600 hover:underline"
                        >
                          {zh ? '拉黑' : 'Ban'}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="truncate text-[11px] text-slate-400">
                    {ev.path} — {ev.ua}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
