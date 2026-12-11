'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  MagnifyingGlassIcon,
  ArrowPathIcon,
  ArrowDownTrayIcon,
  NoSymbolIcon,
  CheckCircleIcon,
} from '@heroicons/react/24/outline';
import {
  AnalyticsService,
  type V2BaseQuery,
} from '@/services/analytics.service';
import { BotShieldService, shieldBadgeMeta } from '@/services/bot-shield.service';
import { queryKeys } from '@/lib/react-query';
import {
  channelBadgeClass,
  countryFlag,
  eventBadgeClass,
  eventLabel,
  formatDuration,
  formatNumber,
  formatRelativeTime,
} from './AnalyticsUtils';
import { keywordBasisMeta } from './InboundKeywordsCard';

type SessionQuickFilter = '' | 'live' | 'engaged' | 'add_to_cart' | 'begin_checkout' | 'purchase' | 'customer';

interface SessionLogPanelProps {
  query: V2BaseQuery;
  onSelectSession: (sessionId: string) => void;
  zh: boolean;
  externalSearch?: string;
}

export default function SessionLogPanel({
  query,
  onSelectSession,
  zh,
  externalSearch,
}: SessionLogPanelProps) {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState(externalSearch || '');
  const [searchTerm, setSearchTerm] = useState(externalSearch || '');
  const [hasFilter, setHasFilter] = useState<SessionQuickFilter>('');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (externalSearch !== undefined && externalSearch !== '') {
      setSearchInput(externalSearch);
      setSearchTerm(externalSearch);
      setPage(1);
    }
  }, [externalSearch]);

  const quickBanMutation = useMutation({
    mutationFn: (payload: { ip: string; sessionId: string }) =>
      BotShieldService.markBot({
        ip: payload.ip,
        session_id: payload.sessionId,
        ban_ip: true,
        ban_hours: 24,
        reason: 'session_log_quick_ban',
        days: 90,
      }),
    onSuccess: (res, vars) => {
      void qc.invalidateQueries({ queryKey: queryKeys.analytics.all() });
      void qc.invalidateQueries({ queryKey: ['admin-bot-shield-status'] });
      void qc.invalidateQueries({ queryKey: ['admin-bot-shield-anomalies'] });
      toast.success(
        zh
          ? `已拉黑 ${vars.ip} 并清洗 ${res.sessions_marked} 条会话`
          : `Banned ${vars.ip} & scrubbed ${res.sessions_marked} sessions`
      );
    },
    onError: () => toast.error(zh ? '拉黑失败' : 'Failed to ban IP'),
  });

  const quickRestoreMutation = useMutation({
    mutationFn: (payload: { ip: string; sessionId: string }) =>
      BotShieldService.markHuman({
        ip: payload.ip,
        session_id: payload.sessionId,
        unban: true,
        whitelist: true,
        note: 'session_log_restore_human',
      }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: queryKeys.analytics.all() });
      void qc.invalidateQueries({ queryKey: ['admin-bot-shield-status'] });
      void qc.invalidateQueries({ queryKey: ['admin-bot-shield-anomalies'] });
      toast.success(
        zh
          ? `已恢复 ${res.sessions_restored} 条会话为真人并加入白名单`
          : `Restored ${res.sessions_restored} sessions & whitelisted`
      );
    },
    onError: () => toast.error(zh ? '恢复失败' : 'Failed to restore'),
  });

  const opts = {
    page,
    page_size: 25,
    q: searchTerm || undefined,
    has: hasFilter || undefined,
  };

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: queryKeys.analytics.v2Sessions(query, opts),
    queryFn: () => AnalyticsService.getV2Sessions(query, opts),
    refetchInterval: 25_000,
    refetchIntervalInBackground: false,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  });

  const chips: Array<{ key: SessionQuickFilter; en: string; zh: string }> = [
    { key: '', en: 'All Visits', zh: '全部访问' },
    { key: 'live', en: 'Live Now', zh: '当前在线' },
    { key: 'engaged', en: 'Engaged', zh: '深度浏览' },
    { key: 'add_to_cart', en: 'Added to Cart', zh: '已加购' },
    { key: 'begin_checkout', en: 'Checkout', zh: '已结账' },
    { key: 'purchase', en: 'Purchased', zh: '已购买' },
    { key: 'customer', en: 'Customers', zh: '登录客户' },
  ];

  const handleExportCSV = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await AnalyticsService.exportV2SessionsCSV(query, {
        q: searchTerm || undefined,
        has: hasFilter || undefined,
      });
    } catch {
      // keep silent in UI, browser network log records any auth/network error
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
      {/* Toolbar */}
      <div className="p-5 border-b border-slate-100 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">
                {zh ? '实时访客会话日志 (Visitor Log)' : 'Real-Time Visitor Session Log'}
              </h3>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {zh ? '每 10 秒同步' : 'Auto-sync 10s'}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {zh
                ? '每次真实浏览器访问实时聚合为一条会话；点击任意行查看完整点击轨迹与停留深度'
                : 'Each real browser visit aggregated in near real-time; click any row for full clickstream journey'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportCSV()}
              disabled={exporting || !data?.total}
              title={zh ? '导出当前筛选范围内的全部会话（最多 5,000 条，Excel 兼容 UTF-8）' : 'Export up to 5,000 filtered sessions as Excel-friendly CSV'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <ArrowDownTrayIcon className={`w-3.5 h-3.5 ${exporting ? 'animate-bounce' : ''}`} />
              {exporting ? (zh ? '导出中…' : 'Exporting…') : (zh ? '导出全量 CSV' : 'Export CSV')}
            </button>
            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <ArrowPathIcon className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              {zh ? '刷新' : 'Refresh'}
            </button>
          </div>
        </div>

        {/* Search + Quick Chips */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {chips.map((c) => (
              <button
                key={c.key || 'all'}
                type="button"
                onClick={() => {
                  setHasFilter(c.key);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  hasFilter === c.key
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
                }`}
              >
                {zh ? c.zh : c.en}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSearchTerm(searchInput.trim());
              setPage(1);
            }}
            className="flex items-center gap-2"
          >
            <div className="relative">
              <MagnifyingGlassIcon className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={zh ? '搜索 IP / 关键词 / 城市 / 页面 / 来源 / 邮箱…' : 'Search IP, keyword, city, path, referrer, email…'}
                className="w-64 sm:w-72 rounded-lg border border-slate-200 pl-8 pr-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              {zh ? '搜索' : 'Search'}
            </button>
            {searchTerm && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSearchTerm('');
                  setPage(1);
                }}
                className="text-xs text-slate-500 hover:text-slate-800 underline"
              >
                {zh ? '清除' : 'Clear'}
              </button>
            )}
          </form>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead>
            <tr className="bg-slate-50/80 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-200/70">
              <th className="py-3 pl-5 pr-3">{zh ? '访客 / IP' : 'Visitor / IP'}</th>
              <th className="py-3 px-3">{zh ? '地区' : 'Location'}</th>
              <th className="py-3 px-3">{zh ? '流量来源' : 'Source'}</th>
              <th className="py-3 px-3">{zh ? '着陆页 → 退出页' : 'Entry → Exit'}</th>
              <th className="py-3 px-3">{zh ? '设备环境' : 'Device'}</th>
              <th className="py-3 px-3 text-right">{zh ? '页数 / 时长' : 'PV / Dur'}</th>
              <th className="py-3 px-3">{zh ? '转化事件' : 'Events'}</th>
              <th className="py-3 pl-3 pr-5 text-right">{zh ? '最近活跃 / 护盾' : 'Last Active / Shield'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {isLoading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={i}>
                  <td colSpan={8} className="px-5 py-3">
                    <div className="h-8 rounded-lg bg-slate-100 animate-pulse" />
                  </td>
                </tr>
              ))
            ) : data?.data && data.data.length > 0 ? (
              data.data.map((row) => (
                <tr
                  key={row.session_id}
                  onClick={() => onSelectSession(row.session_id)}
                  className="hover:bg-indigo-50/40 cursor-pointer transition-colors"
                >
                  <td className="py-3 pl-5 pr-3">
                    <div className="flex items-center gap-2">
                      {row.is_live ? (
                        <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0 animate-pulse" title="Live" />
                      ) : (
                        <span className="h-2 w-2 rounded-full bg-slate-300 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {row.customer_email ? (
                            <span className="font-semibold text-indigo-700 truncate max-w-[160px]" title={row.customer_email}>
                              {row.customer_name || row.customer_email}
                            </span>
                          ) : (
                            <span className="font-mono text-slate-800">{row.ip_address || '-'}</span>
                          )}
                          {row.is_new_visitor ? (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                              {zh ? '新' : 'NEW'}
                            </span>
                          ) : row.visit_count > 1 ? (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              ×{row.visit_count}
                            </span>
                          ) : null}
                          {row.is_bot && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                              BOT
                            </span>
                          )}
                          {(() => {
                            const badge = shieldBadgeMeta(row.shield_status, zh);
                            if (!badge) return null;
                            return (
                              <span
                                title={row.shield_reason || badge.label}
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            );
                          })()}
                        </div>
                        {row.customer_email && (
                          <div className="font-mono text-[11px] text-slate-400">{row.ip_address}</div>
                        )}
                      </div>
                    </div>
                  </td>

                  <td className="py-3 px-3 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm leading-none">{countryFlag(row.country_code)}</span>
                      <div>
                        <div className="font-medium text-slate-800">
                          {row.country || row.country_code || (zh ? '未知' : 'Unknown')}
                        </div>
                        {row.city && <div className="text-[11px] text-slate-400">{row.city}</div>}
                      </div>
                    </div>
                  </td>

                  <td className="py-3 px-3">
                    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${channelBadgeClass(row.channel)}`}>
                      {row.channel || 'Direct'}
                    </span>
                    {(row.referrer_host || row.utm_source) && (
                      <div className="mt-0.5 text-[11px] text-slate-400 truncate max-w-[160px]" title={row.referrer_host || row.utm_source}>
                        {row.referrer_host || row.utm_source}
                      </div>
                    )}
                    {row.inferred_keyword && (() => {
                      const km = keywordBasisMeta(row.keyword_basis, zh);
                      return (
                        <div
                          className="mt-1 flex items-center gap-1 max-w-[200px]"
                          title={`${km.label}: ${row.inferred_keyword}${row.keyword_detail ? ` (${row.keyword_detail})` : ''} — ${km.hint}`}
                        >
                          <span className={`shrink-0 rounded border px-1 py-0 text-[9px] font-bold leading-4 ${km.className}`}>
                            {km.shortLabel}
                          </span>
                          <span className="truncate text-[11px] font-semibold text-slate-700">
                            {row.inferred_keyword}
                          </span>
                        </div>
                      );
                    })()}
                  </td>

                  <td className="py-3 px-3 max-w-[240px]">
                    <div className="font-mono text-slate-800 truncate" title={row.entry_path}>
                      {row.entry_path || '/'}
                    </div>
                    {row.exit_path && row.exit_path !== row.entry_path && (
                      <div className="font-mono text-[11px] text-slate-400 truncate" title={row.exit_path}>
                        → {row.exit_path}
                      </div>
                    )}
                  </td>

                  <td className="py-3 px-3 whitespace-nowrap text-slate-600">
                    <div className="font-medium capitalize">{row.device || 'desktop'}</div>
                    <div className="text-[11px] text-slate-400">
                      {[row.browser, row.os].filter(Boolean).join(' · ')}
                    </div>
                  </td>

                  <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums">
                    <div className="font-bold text-slate-900">{row.pageviews} PV</div>
                    <div className="text-[11px] text-slate-400">{formatDuration(row.duration)}</div>
                  </td>

                  <td className="py-3 px-3">
                    {row.event_names && row.event_names.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {row.event_names.map((ev) => (
                          <span
                            key={ev}
                            className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${eventBadgeClass(ev)}`}
                          >
                            {eventLabel(ev, zh)}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>

                  <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                    <div className="flex items-center justify-end gap-2">
                      <div>
                        <div className="font-medium text-slate-700">{formatRelativeTime(row.last_seen_at, zh)}</div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {new Date(row.last_seen_at).toLocaleTimeString()}
                        </div>
                      </div>
                      {row.ip_address && (
                        row.is_bot ? (
                          <button
                            type="button"
                            disabled={quickRestoreMutation.isPending}
                            onClick={(e) => {
                              e.stopPropagation();
                              quickRestoreMutation.mutate({ ip: row.ip_address, sessionId: row.session_id });
                            }}
                            title={zh ? '误判？恢复为真人并加入白名单' : 'Restore as human & whitelist'}
                            className="p-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
                          >
                            <CheckCircleIcon className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={quickBanMutation.isPending}
                            onClick={(e) => {
                              e.stopPropagation();
                              quickBanMutation.mutate({ ip: row.ip_address, sessionId: row.session_id });
                            }}
                            title={zh ? '标为爬虫、拉黑 IP (24h) 并清洗 UV' : 'Ban IP (24h) & scrub UV'}
                            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                          >
                            <NoSymbolIcon className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={8} className="py-14 text-center text-slate-400">
                  {zh
                    ? '当前筛选条件下暂无会话记录。打开无痕窗口访问前台页面，1 秒内即可在此看到实时轨迹。'
                    : 'No visitor sessions match your filters yet. Visit the storefront in an incognito tab to see a live session within ~1s.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {data && data.total > 0 && (
        <div className="px-5 py-3.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>
            {zh
              ? `第 ${data.page} / ${Math.max(1, data.total_pages)} 页 · 共 ${formatNumber(data.total)} 条会话`
              : `Page ${data.page} of ${Math.max(1, data.total_pages)} · ${formatNumber(data.total)} total sessions`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={data.page <= 1}
              className="rounded-lg border border-slate-200 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              {zh ? '上一页' : 'Prev'}
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(data.total_pages, p + 1))}
              disabled={data.page >= data.total_pages}
              className="rounded-lg border border-slate-200 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              {zh ? '下一页' : 'Next'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
