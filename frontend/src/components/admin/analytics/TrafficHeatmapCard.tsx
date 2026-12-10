'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FireIcon } from '@heroicons/react/24/outline';
import { AnalyticsService, type V2BaseQuery, type V2HeatmapCell } from '@/services/analytics.service';
import { queryKeys } from '@/lib/react-query';
import { formatNumber } from './AnalyticsUtils';

interface TrafficHeatmapCardProps {
  query: V2BaseQuery;
  zh: boolean;
}

const DAY_LABELS_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_LABELS_ZH = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function cellTone(visits: number, maxVisits: number): string {
  if (visits <= 0 || maxVisits <= 0) return 'bg-slate-100/90 hover:ring-slate-300';
  const ratio = visits / maxVisits;
  if (ratio >= 0.78) return 'bg-indigo-600 text-white hover:ring-indigo-400';
  if (ratio >= 0.52) return 'bg-indigo-500 text-white hover:ring-indigo-300';
  if (ratio >= 0.28) return 'bg-indigo-300 text-indigo-950 hover:ring-indigo-300';
  return 'bg-indigo-100 text-indigo-900 hover:ring-indigo-200';
}

export default function TrafficHeatmapCard({ query, zh }: TrafficHeatmapCardProps) {
  const [hovered, setHovered] = useState<V2HeatmapCell | null>(null);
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
    queryKey: queryKeys.analytics.v2Heatmap(query),
    queryFn: () => AnalyticsService.getV2Heatmap(query),
    enabled: visible,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

  const grid = useMemo(() => {
    const matrix: V2HeatmapCell[][] = Array.from({ length: 7 }, (_, d) =>
      Array.from({ length: 24 }, (_, h) => ({ day: d, hour: h, visits: 0, visitors: 0 }))
    );
    for (const c of data?.cells || []) {
      if (c.day >= 0 && c.day < 7 && c.hour >= 0 && c.hour < 24) {
        matrix[c.day][c.hour] = c;
      }
    }
    return matrix;
  }, [data?.cells]);

  const maxVisits = data?.max_visits ?? 0;
  const dayLabels = zh ? DAY_LABELS_ZH : DAY_LABELS_EN;
  const peakLabel =
    maxVisits > 0 && data
      ? `${dayLabels[data.peak_day] || ''} ${String(data.peak_hour).padStart(2, '0')}:00 (${formatNumber(maxVisits)})`
      : null;

  return (
    <div ref={containerRef} className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            {zh ? '访问高峰热力图 (星期 × 小时)' : 'Traffic Peak Heatmap (Day × Hour)'}
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            {zh
              ? '按当前本地时区统计各时段访问密度，帮助安排客服在线与广告投放时段'
              : 'Hourly visit intensity in your local timezone to optimize ads & support coverage'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hovered ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 tabular-nums">
              <span>
                {dayLabels[hovered.day]} {String(hovered.hour).padStart(2, '0')}:00–
                {String((hovered.hour + 1) % 24).padStart(2, '0')}:00
              </span>
              <span>·</span>
              <span>
                {formatNumber(hovered.visits)} {zh ? '次访问' : 'visits'}
              </span>
              <span>·</span>
              <span>
                {formatNumber(hovered.visitors)} {zh ? '访客' : 'visitors'}
              </span>
            </span>
          ) : peakLabel ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 tabular-nums">
              <FireIcon className="w-3.5 h-3.5 text-amber-500" />
              <span>{zh ? `高峰时段：${peakLabel}` : `Peak: ${peakLabel}`}</span>
            </span>
          ) : null}
        </div>
      </div>

      {isLoading ? (
        <div className="h-48 rounded-xl bg-slate-50 animate-pulse" />
      ) : (
        <div className="overflow-x-auto pb-1">
          <div className="min-w-[640px]">
            {/* Hour header */}
            <div className="grid grid-cols-[44px_repeat(24,minmax(0,1fr))] gap-1 mb-1.5">
              <div />
              {Array.from({ length: 24 }, (_, h) => (
                <div
                  key={h}
                  className="text-center text-[10px] font-medium text-slate-400 tabular-nums"
                >
                  {h % 2 === 0 ? String(h).padStart(2, '0') : ''}
                </div>
              ))}
            </div>

            {/* 7 rows x 24 hours */}
            <div className="space-y-1">
              {grid.map((row, dayIdx) => (
                <div key={dayIdx} className="grid grid-cols-[44px_repeat(24,minmax(0,1fr))] gap-1 items-center">
                  <div className="text-[11px] font-semibold text-slate-500 pr-1.5 text-right">
                    {dayLabels[dayIdx]}
                  </div>
                  {row.map((cell) => (
                    <div
                      key={cell.hour}
                      onMouseEnter={() => setHovered(cell)}
                      onMouseLeave={() => setHovered(null)}
                      title={`${dayLabels[cell.day]} ${String(cell.hour).padStart(2, '0')}:00 — ${cell.visits} ${zh ? '次访问' : 'visits'} (${cell.visitors} ${zh ? '独立访客' : 'visitors'})`}
                      className={`h-6 rounded-md transition-all cursor-default flex items-center justify-center text-[10px] font-semibold tabular-nums hover:ring-2 ${cellTone(
                        cell.visits,
                        maxVisits
                      )}`}
                    >
                      {cell.visits > 0 && maxVisits <= 99 ? cell.visits : ''}
                    </div>
                  ))}
                </div>
              ))}
            </div>

            {/* Legend */}
            <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400">
              <span>
                {zh
                  ? `统计周期内共 ${formatNumber(data?.total ?? 0)} 次有效会话`
                  : `${formatNumber(data?.total ?? 0)} sessions mapped in period`}
              </span>
              <div className="flex items-center gap-1.5">
                <span>{zh ? '低' : 'Low'}</span>
                <span className="h-3 w-3 rounded-xs bg-slate-100 border border-slate-200/70" />
                <span className="h-3 w-3 rounded-xs bg-indigo-100" />
                <span className="h-3 w-3 rounded-xs bg-indigo-300" />
                <span className="h-3 w-3 rounded-xs bg-indigo-500" />
                <span className="h-3 w-3 rounded-xs bg-indigo-600" />
                <span>{zh ? '高' : 'High'}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
