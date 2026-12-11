'use client';

import { useMemo } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { ArrowPathIcon, BoltIcon, UsersIcon } from '@heroicons/react/24/outline';
import type { V2RealtimeResponse } from '@/services/analytics.service';
import { shieldBadgeMeta } from '@/services/bot-shield.service';
import {
  channelBadgeClass,
  countryFlag,
  eventBadgeClass,
  eventLabel,
  formatDuration,
  formatMoney,
  formatNumber,
  formatRelativeTime,
} from './AnalyticsUtils';
import { keywordBasisMeta } from './InboundKeywordsCard';

interface RealtimePanelProps {
  data?: V2RealtimeResponse;
  isLoading: boolean;
  isFetching: boolean;
  onRefresh: () => void;
  onSelectSession: (sessionId: string) => void;
  zh: boolean;
}

export default function RealtimePanel({
  data,
  isLoading,
  isFetching,
  onRefresh,
  onSelectSession,
  zh,
}: RealtimePanelProps) {
  const chartData = useMemo(() => {
    if (!data?.minutes) return [];
    return data.minutes.map((m) => ({
      label: m.minutes_ago === 0 ? (zh ? '现在' : 'Now') : `-${m.minutes_ago}m`,
      pageviews: m.pageviews,
      visitors: m.visitors,
    }));
  }, [data?.minutes, zh]);

  const total30mViews = useMemo(
    () => (data?.minutes || []).reduce((s, m) => s + m.pageviews, 0),
    [data?.minutes]
  );

  return (
    <div className="space-y-5">
      {/* Top Realtime Hero + 30-Minute Activity Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-4 rounded-2xl bg-zinc-900 text-white p-6 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-1 text-xs font-semibold text-emerald-300">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                </span>
                {zh ? '每 5 秒自动刷新' : 'Live · refreshes every 5s'}
              </span>
              <button
                type="button"
                onClick={onRefresh}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                title={zh ? '立即刷新' : 'Refresh now'}
              >
                <ArrowPathIcon className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <p className="mt-5 text-xs font-medium uppercase tracking-wider text-slate-400">
              {zh ? '当前在线访客 (近 5 分钟)' : 'Active Visitors (Last 5 min)'}
            </p>
            <p className="mt-1 text-5xl font-extrabold tracking-tight tabular-nums">
              {isLoading ? '—' : formatNumber(data?.online ?? 0)}
            </p>
          </div>
          <div className="mt-6 pt-4 border-t border-white/10 flex items-center justify-between text-xs text-slate-300">
            <span>{zh ? '近 30 分钟浏览量' : 'Pageviews (last 30m)'}</span>
            <span className="font-bold text-white tabular-nums">{formatNumber(total30mViews)}</span>
          </div>
        </div>

        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {zh ? '近 30 分钟每分钟活跃趋势' : 'Pageviews Per Minute (Last 30 Minutes)'}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {zh ? '真实浏览器实时心跳与页面访问（约 0.4 秒内极速入库）' : 'Real browser beacons & engagement heartbeats (~0.4s flush latency)'}
              </p>
            </div>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 6, right: 8, left: -24, bottom: 0 }}>
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: '#94A3B8' }}
                  interval={4}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 10, fill: '#94A3B8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: '10px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                />
                <Bar
                  dataKey="pageviews"
                  name={zh ? '浏览量' : 'Pageviews'}
                  fill="#4F46E5"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={18}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Top Active Pages / Sources / Countries (Last 30m) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
            {zh ? '活跃页面 (30m)' : 'Active Pages (30m)'}
          </h4>
          {data?.top_pages && data.top_pages.length > 0 ? (
            <div className="space-y-1.5">
              {data.top_pages.map((p, idx) => (
                <div key={`${p.key}-${idx}`} className="flex items-center justify-between gap-2 text-xs py-1">
                  <span className="truncate font-medium text-slate-700" title={p.key}>
                    {p.key}
                  </span>
                  <span className="shrink-0 rounded-md bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700 tabular-nums">
                    {p.visitors}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-6 text-center text-xs text-slate-400">{zh ? '暂无活跃页面' : 'No active pages'}</p>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
            {zh ? '实时流量渠道 (30m)' : 'Active Channels (30m)'}
          </h4>
          {data?.top_sources && data.top_sources.length > 0 ? (
            <div className="space-y-1.5">
              {data.top_sources.map((s, idx) => (
                <div key={`${s.key}-${idx}`} className="flex items-center justify-between gap-2 text-xs py-1">
                  <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${channelBadgeClass(s.key)}`}>
                    {s.key || 'Direct'}
                  </span>
                  <span className="shrink-0 font-semibold text-slate-800 tabular-nums">{s.visitors}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-6 text-center text-xs text-slate-400">{zh ? '暂无实时渠道' : 'No active channels'}</p>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
            {zh ? '实时国家/地区 (30m)' : 'Active Countries (30m)'}
          </h4>
          {data?.top_countries && data.top_countries.length > 0 ? (
            <div className="space-y-1.5">
              {data.top_countries.map((c, idx) => (
                <div key={`${c.key}-${idx}`} className="flex items-center justify-between gap-2 text-xs py-1">
                  <span className="truncate font-medium text-slate-700">
                    {countryFlag(c.key)} {c.label2 || c.key || (zh ? '未知' : 'Unknown')}
                  </span>
                  <span className="shrink-0 font-semibold text-slate-800 tabular-nums">{c.visitors}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-6 text-center text-xs text-slate-400">{zh ? '暂无地区数据' : 'No active countries'}</p>
          )}
        </div>
      </div>

      {/* Online Right Now Active Visitors List (Last 5m) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UsersIcon className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">
              {zh ? '当前在线访客名单 (近 5 分钟活跃)' : 'Online Visitors Right Now (Last 5 Minutes)'}
            </h3>
            <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-700 tabular-nums">
              {data?.active_sessions?.length ?? 0}
            </span>
          </div>
          <span className="text-xs text-slate-400">
            {zh ? '点击访客行查看实时浏览轨迹' : 'Click any visitor to inspect live clickstream'}
          </span>
        </div>
        {data?.active_sessions && data.active_sessions.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="bg-slate-50/80 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-100">
                  <th className="py-2.5 pl-5 pr-3">{zh ? '地区 / 身份' : 'Location / Visitor'}</th>
                  <th className="py-2.5 px-3">{zh ? '当前所在页面' : 'Current Page'}</th>
                  <th className="py-2.5 px-3">{zh ? '来源渠道' : 'Channel'}</th>
                  <th className="py-2.5 px-3">{zh ? '设备环境' : 'Device'}</th>
                  <th className="py-2.5 px-3 text-right">{zh ? '页数 / 停留' : 'PV / Dwell'}</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">{zh ? '最后心跳' : 'Last Beat'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.active_sessions.map((s) => {
                  const dwellSec = Math.max(
                    0,
                    Math.round((new Date(s.last_seen_at).getTime() - new Date(s.started_at).getTime()) / 1000)
                  );
                  return (
                    <tr
                      key={s.session_id}
                      onClick={() => onSelectSession(s.session_id)}
                      className="hover:bg-emerald-50/40 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 pl-5 pr-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                          <span className="text-sm leading-none">{countryFlag(s.country_code)}</span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-800">
                                {[s.city, s.country || s.country_code].filter(Boolean).join(', ') ||
                                  (zh ? '未知地点' : 'Unknown')}
                              </span>
                              {s.is_new_visitor && (
                                <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                                  {zh ? '新' : 'NEW'}
                                </span>
                              )}
                              {(() => {
                                const b = shieldBadgeMeta(s.shield_status, zh);
                                if (!b) return null;
                                return (
                                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${b.className}`}>
                                    {b.label}
                                  </span>
                                );
                              })()}
                            </div>
                            {s.customer_email && (
                              <div className="text-[11px] font-medium text-indigo-600 truncate max-w-[180px]">
                                {s.customer_email}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 max-w-[240px]">
                        <span className="font-mono text-slate-800 truncate block" title={s.exit_path}>
                          {s.exit_path || '/'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${channelBadgeClass(
                              s.channel
                            )}`}
                          >
                            {s.channel || 'Direct'}
                          </span>
                          {s.referrer_host && (
                            <span className="text-[11px] text-slate-400">{s.referrer_host}</span>
                          )}
                        </div>
                        {s.inferred_keyword && (() => {
                          const km = keywordBasisMeta(s.keyword_basis, zh);
                          return (
                            <div className="mt-1 flex items-center gap-1 max-w-[200px]" title={`${km.label}: ${s.inferred_keyword}`}>
                              <span className={`shrink-0 rounded border px-1 text-[9px] font-bold leading-4 ${km.className}`}>
                                {km.shortLabel}
                              </span>
                              <span className="truncate text-[11px] font-semibold text-slate-700">
                                {s.inferred_keyword}
                              </span>
                            </div>
                          );
                        })()}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                        <span className="capitalize font-medium">{s.device || 'desktop'}</span>
                        <span className="text-slate-400"> · {[s.browser, s.os].filter(Boolean).join(' / ')}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap tabular-nums">
                        <span className="font-bold text-slate-900">{s.pageviews} PV</span>
                        <span className="text-slate-400"> · {formatDuration(dwellSec)}</span>
                      </td>
                      <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap text-emerald-700 font-semibold">
                        {formatRelativeTime(s.last_seen_at, zh)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-8 text-center text-xs text-slate-400">
            {zh
              ? '近 5 分钟暂无在线访客（使用无痕窗口打开前台即可 0.5 秒内在此看到实时在线会话）'
              : 'No visitors active in the last 5 minutes'}
          </div>
        )}
      </div>

      {/* Live Event Stream */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BoltIcon className="w-4 h-4 text-amber-500" />
            <h3 className="text-sm font-bold text-slate-900">
              {zh ? '实时访客行为流 (近 30 分钟)' : 'Live Activity Feed (Last 30 Minutes)'}
            </h3>
          </div>
          <span className="text-xs text-slate-400">
            {zh ? '点击任意记录查看完整访客轨迹' : 'Click any event to inspect full session journey'}
          </span>
        </div>
        <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
          {data?.feed && data.feed.length > 0 ? (
            data.feed.map((ev, idx) => (
              <button
                key={`${ev.session_id}-${ev.created_at}-${idx}`}
                type="button"
                onClick={() => onSelectSession(ev.session_id)}
                className="w-full px-5 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 text-left hover:bg-indigo-50/40 transition-colors"
              >
                <div className="min-w-0 flex-1 flex items-center gap-3">
                  <span className="text-base leading-none shrink-0" title={ev.country_code}>
                    {countryFlag(ev.country_code)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      {ev.type === 'event' ? (
                        <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${eventBadgeClass(ev.name)}`}>
                          {eventLabel(ev.name, zh)}
                          {ev.value > 0 ? ` · ${formatMoney(ev.value)}` : ''}
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          {zh ? '浏览页面' : 'Pageview'}
                        </span>
                      )}
                      <span className="truncate font-mono text-xs font-medium text-slate-800" title={ev.path}>
                        {ev.path || '/'}
                      </span>
                      {ev.is_new_visitor && (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                          {zh ? '新访客' : 'NEW'}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400 flex-wrap">
                      <span>{[ev.city, ev.country_code].filter(Boolean).join(', ') || (zh ? '未知地点' : 'Unknown')}</span>
                      <span>·</span>
                      <span>{ev.channel || 'Direct'}{ev.referrer_host ? ` (${ev.referrer_host})` : ''}</span>
                      <span>·</span>
                      <span>{[ev.device, ev.browser, ev.os].filter(Boolean).join(' / ')}</span>
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-xs font-medium text-slate-600">{formatRelativeTime(ev.created_at, zh)}</div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    {new Date(ev.created_at).toLocaleTimeString()}
                  </div>
                </div>
              </button>
            ))
          ) : (
            <div className="py-12 text-center text-xs text-slate-400">
              {zh
                ? '近 30 分钟暂无前台访客事件（提示：管理员自己浏览时若开启“排除管理员”将不会计入）'
                : 'No storefront events in the last 30 minutes (Note: admin visits are excluded when Exclude Admin is enabled)'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
