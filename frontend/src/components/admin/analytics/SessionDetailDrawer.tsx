'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  XMarkIcon,
  GlobeAltIcon,
  ComputerDesktopIcon,
  ClockIcon,
  UserIcon,
  SparklesIcon,
  ShieldCheckIcon,
  NoSymbolIcon,
  CheckCircleIcon,
  MagnifyingGlassIcon,
} from '@heroicons/react/24/outline';
import { AnalyticsService } from '@/services/analytics.service';
import { BotShieldService, ipToSubnet24, shieldBadgeMeta } from '@/services/bot-shield.service';
import { queryKeys } from '@/lib/react-query';
import {
  channelBadgeClass,
  countryFlag,
  eventBadgeClass,
  eventLabel,
  formatDuration,
  formatMoney,
  formatMs,
} from './AnalyticsUtils';
import { keywordBasisMeta } from './InboundKeywordsCard';

interface SessionDetailDrawerProps {
  sessionId: string | null;
  onClose: () => void;
  onSelectSession: (sessionId: string) => void;
  zh: boolean;
}

function parsePropsSafe(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    return null;
  } catch {
    return null;
  }
}

export default function SessionDetailDrawer({
  sessionId,
  onClose,
  onSelectSession,
  zh,
}: SessionDetailDrawerProps) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: queryKeys.analytics.v2SessionDetail(sessionId || ''),
    queryFn: () => AnalyticsService.getV2SessionDetail(sessionId!),
    enabled: Boolean(sessionId),
    staleTime: 5_000,
  });

  const invalidateAfterShield = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.analytics.all() });
    if (sessionId) {
      void qc.invalidateQueries({ queryKey: queryKeys.analytics.v2SessionDetail(sessionId) });
    }
    void qc.invalidateQueries({ queryKey: ['admin-bot-shield-status'] });
    void qc.invalidateQueries({ queryKey: ['admin-bot-shield-anomalies'] });
  };

  const markBotMutation = useMutation({
    mutationFn: (opts: { banIP: boolean; banSubnet: boolean }) =>
      BotShieldService.markBot({
        session_id: data?.session?.session_id,
        ip: data?.session?.ip_address,
        ban_ip: opts.banIP,
        ban_subnet: opts.banSubnet,
        ban_hours: 24,
        reason: opts.banSubnet
          ? 'session_drawer_block_subnet'
          : opts.banIP
            ? 'session_drawer_ban_ip'
            : 'session_drawer_mark_bot',
        days: 90,
      }),
    onSuccess: (res, vars) => {
      invalidateAfterShield();
      const actionLabel = vars.banSubnet
        ? zh
          ? `已封禁网段 ${res.blocked_cidr || ''}`
          : `Blocked ${res.blocked_cidr || 'subnet'}`
        : vars.banIP
          ? zh
            ? `已拉黑 IP ${res.banned_ip || ''} (24h)`
            : `Banned ${res.banned_ip || 'IP'} (24h)`
          : zh
            ? '已标记为爬虫'
            : 'Marked as bot';
      toast.success(
        zh
          ? `${actionLabel}，并同步净化 ${res.sessions_marked} 条会话（${res.events_marked} 条事件）`
          : `${actionLabel} & scrubbed ${res.sessions_marked} sessions`
      );
    },
    onError: () => toast.error(zh ? '操作失败，请稍后重试' : 'Shield action failed'),
  });

  const markHumanMutation = useMutation({
    mutationFn: (whitelist: boolean) =>
      BotShieldService.markHuman({
        session_id: data?.session?.session_id,
        ip: data?.session?.ip_address,
        unban: true,
        whitelist,
        note: 'restored_from_analytics_drawer',
      }),
    onSuccess: (res, whitelist) => {
      invalidateAfterShield();
      toast.success(
        zh
          ? `已恢复 ${res.sessions_restored} 条会话为真实访客${whitelist ? '并加入护盾白名单' : ''}`
          : `Restored ${res.sessions_restored} sessions as human${whitelist ? ' & whitelisted' : ''}`
      );
    },
    onError: () => toast.error(zh ? '恢复失败' : 'Failed to restore human'),
  });

  if (!sessionId) return null;

  const s = data?.session;
  const events = data?.events || [];
  const others = data?.other_sessions || [];
  const shieldBadge = shieldBadgeMeta(s?.shield_status, zh);
  const subnet24 = ipToSubnet24(s?.ip_address);
  const busy = markBotMutation.isPending || markHumanMutation.isPending;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl h-full bg-white shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">
                {zh ? '访客会话轨迹详情' : 'Visitor Session Journey'}
              </h3>
              {s?.is_live && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  LIVE
                </span>
              )}
              {s?.is_bot && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  BOT
                </span>
              )}
              {shieldBadge && (
                <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${shieldBadge.className}`}>
                  {shieldBadge.label}
                </span>
              )}
            </div>
            <p className="text-xs font-mono text-slate-500 mt-0.5">{sessionId}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {isLoading ? (
            <div className="space-y-3">
              <div className="h-28 rounded-xl bg-slate-100 animate-pulse" />
              <div className="h-64 rounded-xl bg-slate-100 animate-pulse" />
            </div>
          ) : error || !s ? (
            <div className="py-12 text-center text-sm text-red-500">
              {zh ? '无法加载会话详情' : 'Could not load session detail'}
            </div>
          ) : (
            <>
              {/* Summary Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                  <div className="text-[11px] text-slate-500">{zh ? '页面浏览' : 'Pageviews'}</div>
                  <div className="mt-0.5 text-lg font-extrabold text-slate-900 tabular-nums">{s.pageviews}</div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                  <div className="text-[11px] text-slate-500">{zh ? '交互事件' : 'Events'}</div>
                  <div className="mt-0.5 text-lg font-extrabold text-slate-900 tabular-nums">{s.events}</div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                  <div className="text-[11px] text-slate-500">{zh ? '会话时长' : 'Duration'}</div>
                  <div className="mt-0.5 text-lg font-extrabold text-slate-900 tabular-nums">{formatDuration(s.duration)}</div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                  <div className="text-[11px] text-slate-500">{zh ? '累计来访' : 'Total Visits'}</div>
                  <div className="mt-0.5 text-lg font-extrabold text-indigo-700 tabular-nums">{s.visit_count || 1}</div>
                </div>
              </div>

              {/* Visitor Metadata */}
              <div className="rounded-xl border border-slate-200/80 p-4 space-y-2.5 text-xs">
                <div className="flex items-start gap-2.5">
                  <UserIcon className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <span className="text-slate-500">{zh ? '访客身份：' : 'Visitor: '}</span>
                    {s.customer_email ? (
                      <span className="font-semibold text-indigo-700">
                        {s.customer_name ? `${s.customer_name} (${s.customer_email})` : s.customer_email}
                      </span>
                    ) : (
                      <span className="font-medium text-slate-800">
                        {s.is_new_visitor ? (zh ? '新访客' : 'New Visitor') : (zh ? '回访客' : 'Returning Visitor')}
                      </span>
                    )}
                    <span className="ml-2 font-mono text-[11px] text-slate-400">{s.ip_address}</span>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <GlobeAltIcon className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <span className="text-slate-500">{zh ? '地区与来源：' : 'Location & Source: '}</span>
                    <span className="font-medium text-slate-800">
                      {countryFlag(s.country_code)}{' '}
                      {[s.city, s.region, s.country || s.country_code].filter(Boolean).join(', ') || (zh ? '未知' : 'Unknown')}
                    </span>
                    <span className={`ml-2 inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${channelBadgeClass(s.channel)}`}>
                      {s.channel || 'Direct'}
                    </span>
                    {s.referrer_host && (
                      <span className="ml-1.5 text-slate-500">via {s.referrer_host}</span>
                    )}
                  </div>
                </div>

                {s.inferred_keyword && (() => {
                  const km = keywordBasisMeta(s.keyword_basis, zh);
                  return (
                    <div className="flex items-start gap-2.5 rounded-lg bg-indigo-50/50 border border-indigo-100 px-3 py-2">
                      <MagnifyingGlassIcon className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-slate-500">{zh ? '可能搜索词：' : 'Probable Keyword: '}</span>
                          <span className="font-bold text-slate-900">{s.inferred_keyword}</span>
                          <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${km.className}`}>
                            {km.label}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {s.keyword_detail ? `${s.keyword_detail} · ` : ''}
                          {km.hint}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {(s.utm_source || s.utm_medium || s.utm_campaign) && (
                  <div className="flex items-start gap-2.5">
                    <SparklesIcon className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <div className="flex flex-wrap gap-1.5">
                      {s.utm_source && <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px]">utm_source={s.utm_source}</span>}
                      {s.utm_medium && <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px]">utm_medium={s.utm_medium}</span>}
                      {s.utm_campaign && <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px]">utm_campaign={s.utm_campaign}</span>}
                    </div>
                  </div>
                )}

                <div className="flex items-start gap-2.5">
                  <ComputerDesktopIcon className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div className="text-slate-700">
                    {[s.device, s.browser, s.os, s.screen_width ? `${s.screen_width}px` : '', s.language]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <ClockIcon className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div className="text-slate-600">
                    {zh ? '开始：' : 'Started: '}
                    <span className="font-medium text-slate-800">{new Date(s.started_at).toLocaleString()}</span>
                    {data.visitor_first_seen && (
                      <span className="ml-3 text-slate-400">
                        ({zh ? '首次来访：' : 'First seen: '}
                        {new Date(data.visitor_first_seen).toLocaleDateString()})
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* BotShield Live Status & Closed-Loop Actions */}
              {s.ip_address && (
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <ShieldCheckIcon className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span className="font-bold text-slate-800">
                        {zh ? '反爬护盾联防处置' : 'BotShield Linkage & Actions'}
                      </span>
                      {shieldBadge ? (
                        <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${shieldBadge.className}`}>
                          {shieldBadge.label}
                        </span>
                      ) : (
                        <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          {zh ? '常规访客（未触发拦截）' : 'Standard (No Flag)'}
                        </span>
                      )}
                      {s.shield_reason && (
                        <span className="font-mono text-[11px] text-slate-400">{s.shield_reason}</span>
                      )}
                    </div>
                    {subnet24 && (
                      <span className="font-mono text-[11px] text-slate-500">
                        {zh ? '所属网段：' : 'Subnet: '}
                        {subnet24}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!s.is_bot && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => markBotMutation.mutate({ banIP: false, banSubnet: false })}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                        >
                          {zh ? '标记为爬虫并排除 UV' : 'Mark Bot & Scrub UV'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => markBotMutation.mutate({ banIP: true, banSubnet: false })}
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          <NoSymbolIcon className="w-3.5 h-3.5" />
                          {zh ? '拉黑此 IP (24h) + 清洗 UV' : 'Ban IP (24h) & Scrub'}
                        </button>
                        {subnet24.endsWith('/24') && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => markBotMutation.mutate({ banIP: false, banSubnet: true })}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                          >
                            {zh ? `封禁 ${subnet24} + 清洗` : `Block ${subnet24}`}
                          </button>
                        )}
                      </>
                    )}
                    {(s.is_bot ||
                      s.shield_status === 'banned' ||
                      s.shield_status === 'flagged' ||
                      s.shield_status === 'subnet_blocked') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => markHumanMutation.mutate(true)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircleIcon className="w-3.5 h-3.5" />
                        {zh ? '误判？恢复真人 + 加入白名单' : 'False Positive? Restore & Whitelist'}
                      </button>
                    )}
                    {!s.is_bot && s.shield_status !== 'whitelisted' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => markHumanMutation.mutate(true)}
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50"
                      >
                        {zh ? '设为信任白名单 IP' : 'Whitelist IP'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Chronological Clickstream Timeline */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                  {zh ? `行为时间线 (${events.length})` : `Activity Timeline (${events.length})`}
                </h4>
                <div className="relative pl-5 space-y-3 before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200">
                  {events.map((ev) => {
                    const parsedProps = parsePropsSafe(ev.props);
                    return (
                      <div key={ev.id} className="relative rounded-xl border border-slate-200/80 bg-white p-3 shadow-2xs">
                        <span
                          className={`absolute -left-[18px] top-4 h-2.5 w-2.5 rounded-full ring-2 ring-white ${
                            ev.type === 'event'
                              ? ev.name === 'purchase'
                                ? 'bg-emerald-500'
                                : ev.name === 'add_to_cart'
                                  ? 'bg-blue-500'
                                  : 'bg-amber-500'
                              : 'bg-indigo-500'
                          }`}
                        />
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              {ev.type === 'event' ? (
                                <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${eventBadgeClass(ev.name)}`}>
                                  {eventLabel(ev.name, zh)}
                                  {ev.value > 0 ? ` · ${formatMoney(ev.value)}` : ''}
                                </span>
                              ) : (
                                <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 uppercase">
                                  PV
                                </span>
                              )}
                              <span className="font-mono text-xs font-semibold text-slate-800 break-all">
                                {ev.path || '/'}
                              </span>
                            </div>
                            {ev.title && (
                              <div className="text-[11px] text-slate-500 mt-0.5 truncate" title={ev.title}>
                                {ev.title}
                              </div>
                            )}
                          </div>
                          <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                            {new Date(ev.created_at).toLocaleTimeString()}
                          </span>
                        </div>

                        {ev.type === 'pageview' && (ev.engaged_ms > 0 || ev.scroll_pct > 0) && (
                          <div className="mt-2 pt-2 border-t border-slate-100 flex items-center gap-4 text-[11px] text-slate-500">
                            <span>
                              {zh ? '有效停留：' : 'Engaged: '}
                              <strong className="text-slate-700">{formatMs(ev.engaged_ms)}</strong>
                            </span>
                            <div className="flex items-center gap-1.5 flex-1 max-w-[160px]">
                              <span>{zh ? '滚动' : 'Scroll'}</span>
                              <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-indigo-500"
                                  style={{ width: `${Math.min(100, ev.scroll_pct)}%` }}
                                />
                              </div>
                              <strong className="text-slate-700 tabular-nums">{ev.scroll_pct}%</strong>
                            </div>
                          </div>
                        )}

                        {parsedProps && Object.keys(parsedProps).length > 0 && (
                          <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
                            {Object.entries(parsedProps).map(([k, v]) => (
                              <span
                                key={k}
                                className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600"
                              >
                                {k}: {String(v)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Other sessions from same visitor */}
              {others.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5">
                    {zh ? `该访客的历史访问 (${others.length})` : `Other Visits by This Visitor (${others.length})`}
                  </h4>
                  <div className="space-y-1.5">
                    {others.map((o) => (
                      <button
                        key={o.session_id}
                        type="button"
                        onClick={() => onSelectSession(o.session_id)}
                        className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 px-3.5 py-2.5 text-left text-xs hover:bg-indigo-50/50 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-medium text-slate-800 truncate">{o.entry_path || '/'}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {new Date(o.started_at).toLocaleString()} · {o.channel || 'Direct'}
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums text-slate-600">
                          <div className="font-semibold">{o.pageviews} PV</div>
                          <div className="text-[11px] text-slate-400">{formatDuration(o.duration)}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
