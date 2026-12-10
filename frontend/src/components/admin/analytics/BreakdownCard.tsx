'use client';

import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { XMarkIcon, ArrowsPointingOutIcon } from '@heroicons/react/24/outline';
import {
  AnalyticsService,
  type V2BaseQuery,
  type V2BreakdownDim,
  type V2BreakdownRow,
  type V2FilterKey,
} from '@/services/analytics.service';
import { queryKeys } from '@/lib/react-query';
import { countryFlag, formatDuration, formatNumber } from './AnalyticsUtils';

export interface BreakdownTabSpec {
  dim: V2BreakdownDim;
  filterKey?: V2FilterKey;
  labelEn: string;
  labelZh: string;
}

interface BreakdownCardProps {
  titleEn: string;
  titleZh: string;
  tabs: BreakdownTabSpec[];
  query: V2BaseQuery;
  activeFilters: Partial<Record<V2FilterKey, string>>;
  onApplyFilter: (key: V2FilterKey, value: string) => void;
  zh: boolean;
  limit?: number;
  showPageMetrics?: boolean;
}

function formatKeyDisplay(dim: V2BreakdownDim, row: V2BreakdownRow, zh: boolean): { primary: string; secondary?: string; icon?: string } {
  if (!row.key) {
    return { primary: zh ? '(直接 / 无)' : '(none)' };
  }
  if (dim === 'country') {
    return {
      icon: countryFlag(row.key),
      primary: row.label2 || row.key,
      secondary: row.key,
    };
  }
  if (dim === 'region' || dim === 'city') {
    return {
      icon: row.label2 ? countryFlag(row.label2) : undefined,
      primary: row.key,
      secondary: row.label2 || undefined,
    };
  }
  if (dim === 'visitor_type') {
    return {
      primary: row.key === 'new' ? (zh ? '新访客' : 'New Visitor') : (zh ? '回访客' : 'Returning Visitor'),
    };
  }
  if (dim === 'device') {
    const labelMap: Record<string, [string, string, string]> = {
      desktop: ['Desktop', '桌面端', '💻'],
      mobile: ['Mobile', '移动端', '📱'],
      tablet: ['Tablet', '平板端', '📟'],
    };
    const m = labelMap[row.key];
    return m ? { icon: m[2], primary: zh ? m[1] : m[0] } : { primary: row.key };
  }
  if (dim === 'page') {
    return {
      primary: row.key,
      secondary: row.label2 && row.label2 !== row.key ? row.label2 : undefined,
    };
  }
  return { primary: row.key, secondary: row.label2 || undefined };
}

export default function BreakdownCard({
  titleEn,
  titleZh,
  tabs,
  query,
  activeFilters,
  onApplyFilter,
  zh,
  limit = 8,
  showPageMetrics = false,
}: BreakdownCardProps) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [expanded, setExpanded] = useState(false);

  const tab = tabs[activeIdx] || tabs[0];
  const { data: rows = [], isLoading } = useQuery({
    queryKey: queryKeys.analytics.v2Breakdown(query, tab.dim, limit),
    queryFn: () => AnalyticsService.getV2Breakdown(query, tab.dim, limit),
    staleTime: 25_000,
    placeholderData: keepPreviousData,
  });

  const { data: fullRows = [], isLoading: fullLoading } = useQuery({
    queryKey: queryKeys.analytics.v2Breakdown(query, tab.dim, 100),
    queryFn: () => AnalyticsService.getV2Breakdown(query, tab.dim, 100),
    enabled: expanded,
    staleTime: 25_000,
    placeholderData: keepPreviousData,
  });

  const renderRows = (list: V2BreakdownRow[], isModal: boolean) => {
    const maxVal = Math.max(1, ...list.map((r) => (showPageMetrics ? r.pageviews : r.visitors) || 0));
    const totalVisitors = list.reduce((sum, r) => sum + (r.visitors || 0), 0);

    if (list.length === 0) {
      return (
        <div className="py-10 text-center text-xs text-slate-400">
          {zh ? '当前时间范围内暂无数据' : 'No data in this period'}
        </div>
      );
    }

    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400 border-b border-slate-100">
          <span>{zh ? tab.labelZh : tab.labelEn}</span>
          <div className="flex items-center gap-4">
            {showPageMetrics && isModal && (
              <>
                <span className="w-14 text-right">{zh ? '停留' : 'Time'}</span>
                <span className="w-12 text-right">{zh ? '滚动' : 'Scroll'}</span>
              </>
            )}
            {!showPageMetrics && isModal && (
              <>
                <span className="w-14 text-right">{zh ? '跳出率' : 'Bounce'}</span>
                <span className="w-14 text-right">{zh ? '加购' : 'Carts'}</span>
              </>
            )}
            <span className="w-16 text-right">{showPageMetrics ? (zh ? '浏览量' : 'Views') : (zh ? '访客' : 'Visitors')}</span>
            {!isModal && <span className="w-11 text-right">%</span>}
          </div>
        </div>
        {list.map((row, idx) => {
          const metric = showPageMetrics ? row.pageviews : row.visitors;
          const barPct = Math.max(3, Math.round((metric / maxVal) * 100));
          const sharePct = totalVisitors > 0 ? Math.round((row.visitors / totalVisitors) * 100) : 0;
          const display = formatKeyDisplay(tab.dim, row, zh);
          const filterValue = row.key === '' ? '(none)' : row.key;
          const isSelected = Boolean(tab.filterKey && activeFilters[tab.filterKey] === filterValue);

          return (
            <button
              key={`${row.key}-${row.label2}-${idx}`}
              type="button"
              onClick={() => {
                if (tab.filterKey) {
                  onApplyFilter(tab.filterKey, filterValue);
                  if (isModal) setExpanded(false);
                }
              }}
              className={`group relative w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-all overflow-hidden ${
                isSelected
                  ? 'ring-1 ring-indigo-500 bg-indigo-50/70'
                  : tab.filterKey
                    ? 'hover:bg-slate-50 cursor-pointer'
                    : 'cursor-default'
              }`}
            >
              <div
                className={`absolute inset-y-0 left-0 rounded-lg transition-all ${
                  isSelected ? 'bg-indigo-200/50' : 'bg-indigo-50/80 group-hover:bg-indigo-100/70'
                }`}
                style={{ width: `${barPct}%` }}
              />
              <div className="relative z-10 min-w-0 flex-1 flex items-center gap-2">
                {display.icon && <span className="shrink-0 text-sm leading-none">{display.icon}</span>}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-slate-800" title={display.primary}>
                    {display.primary}
                  </div>
                  {display.secondary && (
                    <div className="truncate text-[11px] text-slate-400" title={display.secondary}>
                      {display.secondary}
                    </div>
                  )}
                </div>
              </div>
              <div className="relative z-10 shrink-0 flex items-center gap-4 tabular-nums">
                {showPageMetrics && isModal && (
                  <>
                    <span className="w-14 text-right text-slate-500">
                      {row.avg_time > 0 ? formatDuration(row.avg_time) : '-'}
                    </span>
                    <span className="w-12 text-right text-slate-500">
                      {row.avg_scroll > 0 ? `${Math.round(row.avg_scroll)}%` : '-'}
                    </span>
                  </>
                )}
                {!showPageMetrics && isModal && (
                  <>
                    <span className="w-14 text-right text-slate-500">{row.bounce_rate.toFixed(0)}%</span>
                    <span className="w-14 text-right text-emerald-700 font-medium">{row.carts > 0 ? row.carts : '-'}</span>
                  </>
                )}
                <span className="w-16 text-right font-semibold text-slate-900">{formatNumber(metric)}</span>
                {!isModal && <span className="w-11 text-right text-[11px] text-slate-500">{sharePct}%</span>}
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <>
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-sm font-bold text-slate-900">{zh ? titleZh : titleEn}</h3>
          <div className="flex items-center gap-1 flex-wrap">
            {tabs.map((t, idx) => (
              <button
                key={t.dim}
                type="button"
                onClick={() => setActiveIdx(idx)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                  idx === activeIdx
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                }`}
              >
                {zh ? t.labelZh : t.labelEn}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1">
          {isLoading ? (
            <div className="space-y-2 py-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-8 rounded-lg bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : (
            renderRows(rows, false)
          )}
        </div>

        {rows.length >= limit && (
          <div className="mt-3 pt-2.5 border-t border-slate-100 flex justify-center">
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
            >
              <ArrowsPointingOutIcon className="w-3.5 h-3.5" />
              {zh ? '查看全部详情' : 'View details'}
            </button>
          </div>
        )}
      </div>

      {expanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          onClick={() => setExpanded(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h4 className="text-base font-bold text-slate-900">
                  {zh ? `${titleZh} · ${tab.labelZh}` : `${titleEn} · ${tab.labelEn}`}
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  {zh ? '点击任意一项即可按该维度筛选整个面板' : 'Click any row to filter the entire dashboard'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              {fullLoading ? (
                <div className="space-y-2">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="h-9 rounded-lg bg-slate-100 animate-pulse" />
                  ))}
                </div>
              ) : (
                renderRows(fullRows, true)
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
