'use client';

import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  MagnifyingGlassCircleIcon,
  InformationCircleIcon,
} from '@heroicons/react/24/outline';
import {
  AnalyticsService,
  type V2BaseQuery,
  type V2KeywordBasis,
} from '@/services/analytics.service';
import { queryKeys } from '@/lib/react-query';
import { channelBadgeClass, formatDuration, formatNumber } from './AnalyticsUtils';

type KeywordTab = 'search' | 'product_sku' | 'exact' | 'ai' | 'all';

interface InboundKeywordsCardProps {
  query: V2BaseQuery;
  onFilterEntry?: (entryPath: string) => void;
  zh: boolean;
}

export function keywordBasisMeta(
  basis: V2KeywordBasis | undefined,
  zh: boolean
): { label: string; shortLabel: string; className: string; hint: string } {
  switch (basis) {
    case 'exact':
      return {
        label: zh ? '实测搜索词' : 'Exact Query',
        shortLabel: zh ? '实测' : 'Exact',
        className: 'border-emerald-200 bg-emerald-50 text-emerald-700',
        hint: zh
          ? '直接从搜索引擎来源参数或广告 utm_term 捕获'
          : 'Captured directly from search referrer query or utm_term',
      };
    case 'site_search':
      return {
        label: zh ? '站内搜索' : 'Site Search',
        shortLabel: zh ? '站内搜' : 'Search',
        className: 'border-cyan-200 bg-cyan-50 text-cyan-700',
        hint: zh
          ? '该访客进入后在站内搜索框主动输入的真实查询词'
          : 'Actual search term typed into storefront search by this visitor',
      };
    case 'product_sku':
      return {
        label: zh ? '搜索型号推测' : 'Inferred SKU',
        shortLabel: zh ? '型号推测' : 'SKU',
        className: 'border-indigo-200 bg-indigo-50 text-indigo-700',
        hint: zh
          ? '来自 Google/Bing/AI 搜索并精准落地到该型号商品页（高置信度）'
          : 'High-confidence: Organic/AI search visitor landed directly on this part SKU page',
      };
    case 'category':
      return {
        label: zh ? '类目词推测' : 'Category Topic',
        shortLabel: zh ? '类目推测' : 'Category',
        className: 'border-sky-200 bg-sky-50 text-sky-700',
        hint: zh
          ? '来自搜索/AI 并落地到对应分类或目录页（中置信度）'
          : 'Medium-confidence: Organic/AI visitor landed on this category page',
      };
    case 'article':
      return {
        label: zh ? '文章主题推测' : 'Article Topic',
        shortLabel: zh ? '文章推测' : 'Article',
        className: 'border-violet-200 bg-violet-50 text-violet-700',
        hint: zh
          ? '来自搜索/AI 并落地到对应技术文章或指南页'
          : 'Medium-confidence: Organic/AI visitor landed on this guide/article',
      };
    case 'brand':
      return {
        label: zh ? '品牌词推测' : 'Brand Search',
        shortLabel: zh ? '品牌词' : 'Brand',
        className: 'border-amber-200 bg-amber-50 text-amber-700',
        hint: zh
          ? '来自搜索/AI 并落地到首页，大概率直接搜索了品牌名或域名'
          : 'Organic/AI search landing on homepage (likely brand or domain query)',
      };
    case 'direct_product':
    default:
      return {
        label: zh ? '直达型号意向' : 'Direct Part Hit',
        shortLabel: zh ? '直达型号' : 'Direct SKU',
        className: 'border-slate-200 bg-slate-100 text-slate-600',
        hint: zh
          ? '直接落地到该商品页（常见于手机端 Google/Bing/隐私浏览器隐藏来源头的搜索点击）'
          : 'Landed directly on this product page (often mobile/privacy search with stripped referrer)',
      };
  }
}

export default function InboundKeywordsCard({
  query,
  onFilterEntry,
  zh,
}: InboundKeywordsCardProps) {
  const [tab, setTab] = useState<KeywordTab>('search');

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.analytics.v2Keywords(query),
    queryFn: () => AnalyticsService.getV2Keywords(query),
    staleTime: 25_000,
    placeholderData: keepPreviousData,
  });

  const allRows = data?.keywords || [];
  const summary = data?.summary;

  const filtered = useMemo(() => {
    switch (tab) {
      case 'search':
        return allRows.filter((r) => r.basis !== 'direct_product');
      case 'product_sku':
        return allRows.filter((r) => r.basis === 'product_sku');
      case 'exact':
        return allRows.filter((r) => r.basis === 'exact' || r.basis === 'site_search');
      case 'ai':
        return allRows.filter((r) => r.top_channel === 'AI Assistants');
      case 'all':
      default:
        return allRows;
    }
  }, [allRows, tab]);

  const maxVisitors = Math.max(1, ...filtered.map((r) => r.visitors));

  const tabs: Array<{ key: KeywordTab; zh: string; en: string }> = [
    { key: 'search', zh: '搜索与 AI 词', en: 'Search & AI' },
    { key: 'product_sku', zh: '型号精准推测', en: 'SKU Match' },
    { key: 'exact', zh: '实测/站内搜', en: 'Exact / Site' },
    { key: 'ai', zh: 'AI 助手', en: 'AI Assistants' },
    { key: 'all', zh: '全部 (含直达型号)', en: 'All (+Direct SKU)' },
  ];

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <MagnifyingGlassCircleIcon className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-slate-900">
                {zh ? '人类访客可能来源关键词洞察' : 'Probable Inbound Search Keywords (Humans)'}
              </h3>
              {summary && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700 tabular-nums">
                    {zh ? '搜索推测' : 'Search Inferred'} {formatNumber(summary.search_inferred_visits)}
                  </span>
                  {summary.exact_visits > 0 && (
                    <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 tabular-nums">
                      {zh ? '实测词' : 'Exact'} {formatNumber(summary.exact_visits)}
                    </span>
                  )}
                  {summary.ai_visits > 0 && (
                    <span className="rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 font-semibold text-violet-700 tabular-nums">
                      AI {formatNumber(summary.ai_visits)}
                    </span>
                  )}
                  {summary.direct_product_visits > 0 && (
                    <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-600 tabular-nums">
                      {zh ? '直达型号' : 'Direct SKU'} {formatNumber(summary.direct_product_visits)}
                    </span>
                  )}
                </div>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {zh
                ? '结合来源实测词、站内搜索词与搜索/AI 落地商品型号（Brand + SKU）精准还原人类访客可能的搜索意图；点击任意词可按着陆页联动筛选'
                : 'Combines exact referrer/UTM/site queries with high-confidence landing SKU/Brand attribution; click any row to filter by landing page'}
            </p>
          </div>
        </div>

        {/* Instant Filter Tabs */}
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-50/70 p-0.5 text-[11px]">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                tab === t.key
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {zh ? t.zh : t.en}
            </button>
          ))}
        </div>
      </div>

      {/* Rows */}
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-10 rounded-xl bg-slate-100 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400">
          {tab === 'search' && allRows.length > 0
            ? zh
              ? '当前周期暂无明确搜索引擎来源词，可切换到「全部 (含直达型号)」查看直接访问商品型号页的人类访客意向。'
              : 'No organic/AI search landings in this range. Switch to "All (+Direct SKU)" to inspect direct part-page landings.'
            : zh
              ? '当前筛选条件下暂无可识别的访客关键词数据。'
              : 'No inbound keyword signals found in this date range.'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[680px] space-y-1.5">
            <div className="grid grid-cols-12 gap-2 px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              <div className="col-span-5">{zh ? '可能搜索关键词 / 型号' : 'Probable Keyword / Part'}</div>
              <div className="col-span-2">{zh ? '识别依据' : 'Basis'}</div>
              <div className="col-span-2">{zh ? '主要引擎 / 渠道' : 'Engine / Channel'}</div>
              <div className="col-span-1 text-right">{zh ? '访客' : 'Users'}</div>
              <div className="col-span-1 text-right">{zh ? '访问' : 'Visits'}</div>
              <div className="col-span-1 text-right">{zh ? '停留' : 'Dwell'}</div>
            </div>

            {filtered.slice(0, 20).map((row, idx) => {
              const pct = Math.max(5, Math.round((row.visitors / maxVisitors) * 100));
              const meta = keywordBasisMeta(row.basis, zh);
              return (
                <button
                  key={`${row.basis}-${row.keyword}-${idx}`}
                  type="button"
                  onClick={() => onFilterEntry && row.entry_path && onFilterEntry(row.entry_path)}
                  className="w-full text-left relative overflow-hidden rounded-xl border border-slate-100 bg-slate-50/35 hover:border-indigo-200 hover:bg-indigo-50/30 px-3 py-2 transition-colors"
                >
                  <div
                    className="pointer-events-none absolute inset-y-0 left-0 bg-indigo-50/60"
                    style={{ width: `${pct}%` }}
                  />
                  <div className="relative grid grid-cols-12 gap-2 items-center text-xs">
                    <div className="col-span-5 min-w-0">
                      <div className="font-bold text-slate-900 truncate" title={row.keyword}>
                        {row.keyword}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate" title={row.detail || row.entry_path}>
                        {row.detail ? `${row.detail} · ${row.entry_path}` : row.entry_path}
                      </div>
                    </div>

                    <div className="col-span-2">
                      <span
                        title={meta.hint}
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}
                      >
                        {meta.label}
                      </span>
                    </div>

                    <div className="col-span-2 min-w-0">
                      <span
                        className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${channelBadgeClass(
                          row.top_channel
                        )}`}
                      >
                        {row.top_referrer || row.top_channel || 'Direct'}
                      </span>
                    </div>

                    <div className="col-span-1 text-right font-bold text-slate-900 tabular-nums">
                      {formatNumber(row.visitors)}
                    </div>
                    <div className="col-span-1 text-right text-slate-600 tabular-nums">
                      {formatNumber(row.visits)}
                      {row.events > 0 && (
                        <span className="ml-1 text-[10px] font-semibold text-emerald-600" title="Events">
                          +{row.events}
                        </span>
                      )}
                    </div>
                    <div className="col-span-1 text-right text-slate-500 tabular-nums">
                      {formatDuration(row.avg_duration)}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Honest HTTPS Privacy Footnote */}
      <div className="flex items-start gap-1.5 rounded-xl bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
        <InformationCircleIcon className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
        <span>
          {zh
            ? '说明：由于 Google / Bing 等搜索引擎在 HTTPS 下默认隐藏原始搜索参数（not provided），除带参来源、utm_term 与站内搜索为「实测词」外，工业备件自然搜索落地到具体型号页时会自动匹配商品库 Brand + SKU 还原高置信度搜索词。'
            : 'Note: Google & Bing encrypt search query strings over HTTPS. Exact referrer/UTM/site queries are tagged "Exact", while Organic/AI landings on specific part pages are attributed via catalog Brand + SKU.'}
        </span>
      </div>
    </div>
  );
}
