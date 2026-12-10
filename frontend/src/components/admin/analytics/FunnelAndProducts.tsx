'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  AnalyticsService,
  type V2BaseQuery,
  type V2Metrics,
} from '@/services/analytics.service';
import { queryKeys } from '@/lib/react-query';
import { formatDuration, formatMoney, formatNumber } from './AnalyticsUtils';
import { getProductImageUrl } from '@/lib/utils';

interface FunnelAndProductsProps {
  metrics?: V2Metrics;
  ordersAvailable: boolean;
  query: V2BaseQuery;
  onFilterPage: (path: string) => void;
  zh: boolean;
}

export default function FunnelAndProducts({
  metrics,
  ordersAvailable,
  query,
  onFilterPage,
  zh,
}: FunnelAndProductsProps) {
  const { data: products = [], isLoading: productsLoading } = useQuery({
    queryKey: queryKeys.analytics.v2Breakdown(query, 'product', 12),
    queryFn: () => AnalyticsService.getV2Breakdown(query, 'product', 12),
    staleTime: 25_000,
    placeholderData: keepPreviousData,
  });

  const visits = metrics?.visits ?? 0;
  const steps = [
    {
      key: 'visits',
      label: zh ? '全部访问' : 'All Visits',
      count: visits,
      color: 'from-indigo-500 to-indigo-600',
    },
    {
      key: 'product',
      label: zh ? '浏览商品详情' : 'Viewed Product',
      count: metrics?.product_visits ?? 0,
      color: 'from-blue-500 to-blue-600',
    },
    {
      key: 'cart',
      label: zh ? '加入购物车' : 'Added to Cart',
      count: metrics?.cart_visits ?? 0,
      color: 'from-cyan-500 to-teal-500',
    },
    {
      key: 'checkout',
      label: zh ? '进入结账' : 'Began Checkout',
      count: metrics?.checkout_visits ?? 0,
      color: 'from-amber-500 to-orange-500',
    },
    {
      key: 'purchase',
      label: zh ? '完成支付' : 'Purchased',
      count: metrics?.purchase_visits ?? 0,
      color: 'from-emerald-500 to-emerald-600',
    },
  ];

  const baseCount = Math.max(1, visits);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      {/* E-commerce Conversion Funnel */}
      <div className="xl:col-span-5 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {zh ? '电商转化漏斗' : 'E-commerce Conversion Funnel'}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {zh ? '按独立会话统计各环节转化率' : 'Unique sessions reaching each shopping stage'}
              </p>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-slate-400">{zh ? '整体转化率' : 'Overall CVR'}</div>
              <div className="text-base font-extrabold text-emerald-600 tabular-nums">
                {(metrics?.conversion_rate ?? 0).toFixed(2)}%
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {steps.map((step, idx) => {
              const pctOfAll = visits > 0 ? (step.count / baseCount) * 100 : 0;
              const prevCount = idx > 0 ? steps[idx - 1].count : step.count;
              const stepRate = idx > 0 && prevCount > 0 ? (step.count / prevCount) * 100 : null;
              const barW = step.count > 0 ? Math.max(4, Math.min(100, pctOfAll)) : 0;

              return (
                <div key={step.key}>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">
                        {idx + 1}
                      </span>
                      <span className="font-semibold text-slate-800">{step.label}</span>
                    </div>
                    <div className="flex items-center gap-2.5 tabular-nums">
                      {stepRate !== null && (
                        <span className="text-[11px] text-slate-400">
                          {zh ? '步转化 ' : 'step '}
                          <strong className="text-slate-600">{stepRate.toFixed(1)}%</strong>
                        </span>
                      )}
                      <span className="font-bold text-slate-900 w-14 text-right">{formatNumber(step.count)}</span>
                    </div>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${step.color} transition-all duration-300`}
                      style={{ width: `${barW}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="mt-5 pt-4 border-t border-slate-100 grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500">{zh ? '加购率 (Cart Rate)' : 'Add-to-Cart Rate'}</div>
            <div className="mt-0.5 text-lg font-extrabold text-slate-900 tabular-nums">
              {(metrics?.cart_rate ?? 0).toFixed(2)}%
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50/70 px-3.5 py-2.5">
            <div className="text-[11px] text-emerald-700">
              {ordersAvailable
                ? zh
                  ? '实付订单 / 净营收'
                  : 'Paid Orders / Net Revenue'
                : zh
                  ? '取消筛选后查看营收'
                  : 'Clear filters for revenue'}
            </div>
            <div className="mt-0.5 text-lg font-extrabold text-emerald-800 tabular-nums">
              {ordersAvailable
                ? `${formatNumber(metrics?.orders ?? 0)} · ${formatMoney(metrics?.revenue ?? 0)}`
                : '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Top Products Merchandising Report */}
      <div className="xl:col-span-7 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              {zh ? '热门商品表现 (浏览 & 加购)' : 'Top Products (Views & Add-to-Cart)'}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {zh ? '真实商品页浏览、平均停留与加购转化情况' : 'Real PDP engagement, time on page, and cart conversion'}
            </p>
          </div>
        </div>

        {productsLoading ? (
          <div className="space-y-2 py-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-11 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : products.length === 0 ? (
          <div className="flex-1 flex items-center justify-center py-12 text-xs text-slate-400">
            {zh ? '当前时间范围内暂无商品详情页访问数据' : 'No product detail page views recorded in this period'}
          </div>
        ) : (
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-slate-400 border-b border-slate-100">
                  <th className="pb-2 pr-3">{zh ? '商品' : 'Product'}</th>
                  <th className="pb-2 px-2 text-right">{zh ? '浏览' : 'Views'}</th>
                  <th className="pb-2 px-2 text-right">{zh ? '访客' : 'Visitors'}</th>
                  <th className="pb-2 px-2 text-right">{zh ? '停留' : 'Avg Time'}</th>
                  <th className="pb-2 px-2 text-right">{zh ? '加购' : 'Carts'}</th>
                  <th className="pb-2 pl-2 text-right">{zh ? '加购率' : 'ATC %'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p, idx) => {
                  const atcRate = p.visits > 0 ? (p.carts / p.visits) * 100 : 0;
                  const imgSrc = p.product_image ? getProductImageUrl(p.product_image) : '';
                  const slugPath = `/products/${p.product_slug || p.key}`;
                  return (
                    <tr
                      key={`${p.key}-${idx}`}
                      className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                      onClick={() => onFilterPage(slugPath)}
                    >
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {imgSrc ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={imgSrc}
                              alt={p.product_name || p.key}
                              className="h-9 w-9 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-50"
                            />
                          ) : (
                            <div className="h-9 w-9 rounded-lg bg-slate-100 border border-slate-200 shrink-0 flex items-center justify-center text-[10px] font-bold text-slate-400">
                              SKU
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800 truncate max-w-[240px]" title={p.product_name || p.key}>
                              {p.product_name || p.key}
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-slate-400">
                              {p.product_sku && <span className="font-mono">{p.product_sku}</span>}
                              {p.product_price ? <span>{formatMoney(p.product_price)}</span> : null}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-slate-900 tabular-nums">
                        {formatNumber(p.pageviews)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-600 tabular-nums">
                        {formatNumber(p.visitors)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-600 tabular-nums">
                        {p.avg_time > 0 ? formatDuration(p.avg_time) : '-'}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums">
                        {p.carts > 0 ? (
                          <span className="inline-flex items-center rounded-md bg-blue-50 px-1.5 py-0.5 font-semibold text-blue-700">
                            {p.carts}
                          </span>
                        ) : (
                          <span className="text-slate-300">0</span>
                        )}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-semibold tabular-nums">
                        <span className={atcRate >= 5 ? 'text-emerald-600' : atcRate > 0 ? 'text-blue-600' : 'text-slate-400'}>
                          {atcRate.toFixed(1)}%
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
