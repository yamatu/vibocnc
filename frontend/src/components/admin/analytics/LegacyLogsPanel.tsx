'use client';

import { useState, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { AnalyticsService, type AnalyticsFilters } from '@/services/analytics.service';
import { BotShieldService } from '@/services/bot-shield.service';
import { queryKeys } from '@/lib/react-query';
import { countryFlag, formatNumber } from './AnalyticsUtils';

interface LegacyLogsPanelProps {
  startDay: string;
  endDay: string;
  zh: boolean;
}

export default function LegacyLogsPanel({ startDay, endDay, zh }: LegacyLogsPanelProps) {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [ipFilter, setIpFilter] = useState('');
  const [countryFilter, setCountryFilter] = useState('');
  const [botFilter, setBotFilter] = useState('');
  const [skuCountry, setSkuCountry] = useState('');

  const banLegacyIPMutation = useMutation({
    mutationFn: (ip: string) =>
      BotShieldService.markBot({ ip, ban_ip: true, ban_hours: 24, reason: 'legacy_log_admin_ban', days: 90 }),
    onSuccess: (res, ip) => {
      void qc.invalidateQueries({ queryKey: queryKeys.analytics.all() });
      void qc.invalidateQueries({ queryKey: ['admin-bot-shield-status'] });
      toast.success(
        zh
          ? `已拉黑 ${ip} 并净化 ${res.sessions_marked} 条会话 / ${res.logs_marked} 条日志`
          : `Banned ${ip} & scrubbed ${res.sessions_marked} sessions`
      );
    },
    onError: () => toast.error(zh ? '拉黑失败' : 'Failed to ban IP'),
  });

  const baseFilters: AnalyticsFilters = useMemo(
    () => ({ start: startDay, end: endDay }),
    [startDay, endDay]
  );

  const { data: overview } = useQuery({
    queryKey: queryKeys.analytics.overview(baseFilters),
    queryFn: () => AnalyticsService.getOverview(baseFilters),
  });
  const { data: trends = [] } = useQuery({
    queryKey: queryKeys.analytics.trends(baseFilters),
    queryFn: () => AnalyticsService.getTrends(baseFilters),
  });
  const { data: productSKUs = [] } = useQuery({
    queryKey: queryKeys.analytics.productSKUs({ ...baseFilters, country: skuCountry || undefined, limit: 15 }),
    queryFn: () => AnalyticsService.getProductSKUs({ ...baseFilters, country: skuCountry || undefined, limit: 15 }),
  });
  const { data: countrySKUs = [] } = useQuery({
    queryKey: queryKeys.analytics.countrySKUs({ ...baseFilters, limit: 8 }),
    queryFn: () => AnalyticsService.getCountrySKUs({ ...baseFilters, limit: 8 }),
  });

  const visitorFilters: AnalyticsFilters = useMemo(
    () => ({
      ...baseFilters,
      page,
      page_size: 20,
      ip: ipFilter || undefined,
      country: countryFilter || undefined,
      is_bot: botFilter || undefined,
    }),
    [baseFilters, page, ipFilter, countryFilter, botFilter]
  );

  const { data: visitors, isLoading: visitorsLoading } = useQuery({
    queryKey: queryKeys.analytics.visitors(visitorFilters),
    queryFn: () => AnalyticsService.getVisitors(visitorFilters),
  });

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/70 px-5 py-3.5 text-xs text-indigo-900">
        <strong>{zh ? '历史与服务端请求日志（完整保留）：' : 'Preserved Historical & Server Request Logs: '}</strong>
        {zh
          ? '本视图完整保留了升级前的所有 visitor_logs 历史数据以及爬虫/API 请求日志。新版的实时真实访客分析请查看“概览 / 实时 / 访客会话”标签页。'
          : 'All pre-upgrade visitor_logs records and server-side crawler/API hits are preserved here untouched. Use Overview, Realtime, and Visitor Log tabs for real browser analytics.'}
      </div>

      {/* Legacy Overview Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4">
          <div className="text-xs text-slate-500">{zh ? '服务端请求记录' : 'Server Hits'}</div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900 tabular-nums">
            {formatNumber(overview?.total_visitors ?? 0)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4">
          <div className="text-xs text-slate-500">{zh ? '独立 IP' : 'Unique IPs'}</div>
          <div className="mt-1 text-2xl font-extrabold text-emerald-700 tabular-nums">
            {formatNumber(overview?.unique_ips ?? 0)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4">
          <div className="text-xs text-slate-500">{zh ? '爬虫占比' : 'Bot %'}</div>
          <div className="mt-1 text-2xl font-extrabold text-amber-600 tabular-nums">
            {overview ? `${overview.bot_percentage.toFixed(1)}%` : '0.0%'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4">
          <div className="text-xs text-slate-500">{zh ? '最活跃国家' : 'Top Country'}</div>
          <div className="mt-1 text-2xl font-extrabold text-indigo-700 tabular-nums">
            {overview?.top_country
              ? `${countryFlag(overview.top_country)} ${overview.top_country} (${overview.top_country_count})`
              : '—'}
          </div>
        </div>
      </div>

      {/* Legacy Trends + SKU Preferences */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-3">
            {zh ? '服务端每日请求趋势 (含爬虫)' : 'Daily Server Hits Trend (incl. Bots)'}
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trends}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#94A3B8' }} />
                <YAxis tick={{ fontSize: 11, fill: '#94A3B8' }} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="total" stroke="#4F46E5" name={zh ? '总请求' : 'Total'} dot={false} strokeWidth={2} />
                <Line type="monotone" dataKey="unique_ips" stroke="#10B981" name={zh ? '独立 IP' : 'Unique IPs'} dot={false} strokeWidth={2} />
                <Line type="monotone" dataKey="bots" stroke="#F59E0B" name={zh ? '爬虫' : 'Bots'} dot={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-bold text-slate-900">
              {zh ? '历史热门商品 SKU' : 'Historical Hot SKUs'}
            </h3>
            <input
              type="text"
              value={skuCountry}
              onChange={(e) => setSkuCountry(e.target.value.toUpperCase())}
              placeholder={zh ? '国家如 US' : 'Country e.g. US'}
              className="w-28 rounded-lg border border-slate-200 px-2.5 py-1 text-xs"
            />
          </div>
          <div className="max-h-60 overflow-y-auto">
            {productSKUs.length > 0 ? (
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-400 border-b border-slate-100">
                    <th className="pb-1.5">SKU</th>
                    <th className="pb-1.5 text-right">{zh ? '次数' : 'Hits'}</th>
                    <th className="pb-1.5 text-right">IPs</th>
                    <th className="pb-1.5 text-right">{zh ? '国家' : 'Top'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {productSKUs.map((p) => (
                    <tr key={p.sku}>
                      <td className="py-1.5 font-mono font-medium text-indigo-700 truncate max-w-[160px]" title={p.sku}>
                        {p.sku}
                      </td>
                      <td className="py-1.5 text-right font-semibold tabular-nums">{p.count}</td>
                      <td className="py-1.5 text-right text-slate-500 tabular-nums">{p.unique_ips}</td>
                      <td className="py-1.5 text-right">{p.top_country || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="py-10 text-center text-xs text-slate-400">{zh ? '暂无记录' : 'No records'}</p>
            )}
          </div>
        </div>
      </div>

      {/* Country SKU Preferences */}
      {countrySKUs.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-3">
            {zh ? '各国历史 SKU 偏好' : 'Historical Country SKU Preferences'}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {countrySKUs.map((cs) => (
              <div key={cs.country_code} className="rounded-xl border border-slate-100 bg-slate-50/50 p-3">
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-semibold text-slate-800">
                    {countryFlag(cs.country_code)} {cs.country} ({cs.country_code})
                  </span>
                  <span className="text-slate-500 tabular-nums">{cs.total_views} views</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {cs.top_skus.map((s) => (
                    <span
                      key={s.sku}
                      className="rounded-md bg-white border border-slate-200 px-2 py-0.5 font-mono text-[11px] text-indigo-700"
                    >
                      {s.sku} <span className="text-slate-400">({s.count})</span>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Raw Legacy Server Log Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        <div className="p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900">
            {zh ? '服务端原始请求日志 (visitor_logs)' : 'Raw Server & Crawler Request Log (visitor_logs)'}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder={zh ? '筛选 IP…' : 'Filter IP…'}
              value={ipFilter}
              onChange={(e) => {
                setIpFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs w-36"
            />
            <input
              type="text"
              placeholder={zh ? '国家码…' : 'Country…'}
              value={countryFilter}
              onChange={(e) => {
                setCountryFilter(e.target.value.toUpperCase());
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs w-24"
            />
            <select
              value={botFilter}
              onChange={(e) => {
                setBotFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
            >
              <option value="">{zh ? '全部流量' : 'All traffic'}</option>
              <option value="false">{zh ? '仅普通请求' : 'Human only'}</option>
              <option value="true">{zh ? '仅爬虫/机器人' : 'Bots only'}</option>
            </select>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="bg-slate-50/80 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-100">
                <th className="py-2.5 pl-5 pr-3">IP</th>
                <th className="py-2.5 px-3">{zh ? '地区' : 'Location'}</th>
                <th className="py-2.5 px-3">{zh ? '路径' : 'Path'}</th>
                <th className="py-2.5 px-3">{zh ? '类型' : 'Type'}</th>
                <th className="py-2.5 px-3 text-right">{zh ? '时间' : 'Time'}</th>
                <th className="py-2.5 pl-3 pr-5 text-right">{zh ? '护盾处置' : 'Shield'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visitorsLoading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    {zh ? '加载中…' : 'Loading…'}
                  </td>
                </tr>
              ) : visitors?.data && visitors.data.length > 0 ? (
                visitors.data.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pl-5 pr-3 font-mono text-slate-700">{v.ip_address}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {countryFlag(v.country_code)} {[v.city, v.country_code].filter(Boolean).join(', ') || '-'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 max-w-[300px] truncate" title={v.path}>
                      {v.path}
                    </td>
                    <td className="py-2.5 px-3">
                      {v.is_bot ? (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                          {v.bot_name || 'Bot'}
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                          Human
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-500 whitespace-nowrap tabular-nums">
                      {new Date(v.created_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                      {v.ip_address && (
                        <button
                          type="button"
                          disabled={banLegacyIPMutation.isPending}
                          onClick={() => banLegacyIPMutation.mutate(v.ip_address)}
                          className="rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40"
                        >
                          {zh ? '拉黑并清洗' : 'Ban & Scrub'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    {zh ? '该时间段内无历史日志' : 'No legacy records in this date range'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {visitors && visitors.total_pages > 1 && (
          <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span>
              {zh
                ? `第 ${visitors.page} / ${visitors.total_pages} 页（共 ${visitors.total} 条）`
                : `Page ${visitors.page} of ${visitors.total_pages} (${visitors.total} total)`}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={visitors.page <= 1}
                className="rounded-lg border border-slate-200 px-3 py-1 hover:bg-slate-50 disabled:opacity-40"
              >
                {zh ? '上一页' : 'Prev'}
              </button>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(visitors.total_pages, p + 1))}
                disabled={visitors.page >= visitors.total_pages}
                className="rounded-lg border border-slate-200 px-3 py-1 hover:bg-slate-50 disabled:opacity-40"
              >
                {zh ? '下一页' : 'Next'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
