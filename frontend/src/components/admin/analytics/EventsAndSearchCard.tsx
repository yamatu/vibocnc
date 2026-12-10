'use client';

import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  MagnifyingGlassIcon,
  SparklesIcon,
  ExclamationTriangleIcon,
} from '@heroicons/react/24/outline';
import { AnalyticsService, type V2BaseQuery } from '@/services/analytics.service';
import { queryKeys } from '@/lib/react-query';
import { eventBadgeClass, eventLabel, formatMoney, formatNumber } from './AnalyticsUtils';

interface EventsAndSearchCardProps {
  query: V2BaseQuery;
  zh: boolean;
}

export default function EventsAndSearchCard({ query, zh }: EventsAndSearchCardProps) {
  const [visible, setVisible] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '240px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.analytics.v2Events(query),
    queryFn: () => AnalyticsService.getV2Events(query),
    enabled: visible,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

  const events = data?.events || [];
  const searches = data?.searches || [];
  const maxEventCount = Math.max(1, ...events.map((e) => e.count));
  const maxSearchCount = Math.max(1, ...searches.map((s) => s.searches));

  return (
    <div ref={containerRef} className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* Left: Custom Conversion & Engagement Events */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <SparklesIcon className="w-4 h-4 text-indigo-600" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {zh ? '高意向交互与自定义事件' : 'Conversion & Custom Events'}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {zh
                  ? '加购、结账、购买、WhatsApp 咨询、手册 PDF 下载与站内搜索汇总'
                  : 'Add-to-cart, checkout, WhatsApp inquiries, manual downloads & site searches'}
              </p>
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="space-y-2.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-9 rounded-lg bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : events.length === 0 ? (
          <div className="flex-1 flex items-center justify-center py-10 text-xs text-slate-400 text-center">
            {zh
              ? '当前周期暂无交互事件记录（访客加购、点击 WhatsApp、下载手册或搜索后将自动统计）'
              : 'No custom events recorded yet in this period'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {events.map((ev) => {
              const pct = Math.max(6, Math.round((ev.count / maxEventCount) * 100));
              return (
                <div
                  key={ev.name}
                  className="relative overflow-hidden rounded-xl border border-slate-100 bg-slate-50/40 px-3.5 py-2.5"
                >
                  <div
                    className="pointer-events-none absolute inset-y-0 left-0 bg-indigo-50/70 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                  <div className="relative flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold shrink-0 ${eventBadgeClass(
                          ev.name
                        )}`}
                      >
                        {eventLabel(ev.name, zh)}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 truncate hidden sm:inline">
                        {ev.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 tabular-nums">
                      {ev.total_value > 0 && (
                        <span className="font-semibold text-emerald-700">
                          {formatMoney(ev.total_value)}
                        </span>
                      )}
                      <span className="text-slate-500">
                        {formatNumber(ev.visitors)} {zh ? '人' : 'users'}
                      </span>
                      <span className="font-bold text-slate-900 w-10 text-right">
                        {formatNumber(ev.count)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Right: Top Site Search Keywords & Zero-Result Demand Gaps */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <MagnifyingGlassIcon className="w-4 h-4 text-cyan-600" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {zh ? '站内搜索热词与缺货需求洞察' : 'Site Search Keywords & Demand Gaps'}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {zh
                  ? '查看客户最常搜索的型号与关键词，标红项代表搜索无结果（可考虑上架或补充关键词）'
                  : 'What buyers search for in your store; red badges highlight zero-result demand gaps'}
              </p>
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="space-y-2.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-9 rounded-lg bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : searches.length === 0 ? (
          <div className="flex-1 flex items-center justify-center py-10 text-xs text-slate-400 text-center">
            {zh
              ? '当前周期暂无站内搜索记录（新版本已启用搜索热词追踪，访客在前台搜索后将实时展示）'
              : 'No site searches recorded in this period yet'}
          </div>
        ) : (
          <div className="space-y-2">
            {searches.map((kw) => {
              const pct = Math.max(6, Math.round((kw.searches / maxSearchCount) * 100));
              return (
                <div
                  key={kw.query}
                  className="relative overflow-hidden rounded-xl border border-slate-100 bg-slate-50/40 px-3.5 py-2"
                >
                  <div
                    className="pointer-events-none absolute inset-y-0 left-0 bg-cyan-50/75 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                  <div className="relative flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-semibold text-slate-800 truncate" title={kw.query}>
                        {kw.query}
                      </span>
                      {kw.zero_results > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 shrink-0">
                          <ExclamationTriangleIcon className="w-3 h-3" />
                          {zh ? `无结果 ${kw.zero_results}` : `${kw.zero_results} zero-res`}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0 tabular-nums">
                      <span className="text-slate-500">
                        {formatNumber(kw.visitors)} {zh ? '人' : 'users'}
                      </span>
                      <span className="font-bold text-slate-900 w-10 text-right">
                        {formatNumber(kw.searches)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
