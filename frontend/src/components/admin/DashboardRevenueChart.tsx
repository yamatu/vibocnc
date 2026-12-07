'use client';

import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import type { RevenueData } from '@/services/dashboard.service';
import { formatCurrency } from '@/lib/utils';

interface DashboardRevenueChartProps {
  data: RevenueData[];
  locale: 'en' | 'zh';
  metric: 'revenue' | 'orders';
}

export default function DashboardRevenueChart({
  data,
  locale,
  metric,
}: DashboardRevenueChartProps) {
  const isRevenue = metric === 'revenue';
  const strokeColor = isRevenue ? '#2563eb' : '#f26b1d';
  const gradientId = isRevenue ? 'viboRevGrad' : 'viboOrdGrad';

  return (
    <div className="h-[270px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={strokeColor} stopOpacity={0.28} />
              <stop offset="95%" stopColor={strokeColor} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
          <XAxis
            dataKey="month"
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 11, fill: '#64748b' }}
            minTickGap={22}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 11, fill: '#64748b' }}
            allowDecimals={false}
            tickFormatter={(val: number) => {
              if (!isRevenue) return String(val);
              if (val >= 1000000) return `$${(val / 1000000).toFixed(1)}M`;
              if (val >= 1000) return `$${(val / 1000).toFixed(val >= 10000 ? 0 : 1)}k`;
              return `$${val}`;
            }}
          />
          <Tooltip
            cursor={{ stroke: strokeColor, strokeWidth: 1, strokeDasharray: '4 4' }}
            content={({ active, payload, label }) => {
              if (!active || !payload || payload.length === 0) return null;
              const point = payload[0]?.payload as RevenueData | undefined;
              if (!point) return null;
              return (
                <div className="rounded-xl border border-slate-700/80 bg-slate-900/95 px-3.5 py-2.5 text-xs text-white shadow-xl backdrop-blur-md">
                  <p className="mb-1.5 font-semibold text-slate-300">{label}</p>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-5">
                      <span className="flex items-center gap-1.5 text-slate-400">
                        <span className="h-2 w-2 rounded-full bg-blue-400" />
                        {locale === 'zh' ? '营收' : 'Revenue'}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-white">
                        {formatCurrency(point.revenue || 0)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-5">
                      <span className="flex items-center gap-1.5 text-slate-400">
                        <span className="h-2 w-2 rounded-full bg-orange-400" />
                        {locale === 'zh' ? '订单数' : 'Orders'}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-white">
                        {point.orders || 0}
                      </span>
                    </div>
                  </div>
                </div>
              );
            }}
          />
          <Area
            type="monotone"
            dataKey={isRevenue ? 'revenue' : 'orders'}
            stroke={strokeColor}
            strokeWidth={2.5}
            fillOpacity={1}
            fill={`url(#${gradientId})`}
            activeDot={{ r: 5, strokeWidth: 2, stroke: '#ffffff', fill: strokeColor }}
            animationDuration={450}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
