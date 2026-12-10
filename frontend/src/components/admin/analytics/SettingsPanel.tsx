'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  AnalyticsService,
  type AnalyticsSettings,
} from '@/services/analytics.service';
import { queryKeys } from '@/lib/react-query';

interface SettingsPanelProps {
  settings?: AnalyticsSettings;
  zh: boolean;
}

export default function SettingsPanel({ settings, zh }: SettingsPanelProps) {
  const queryClient = useQueryClient();
  const [retentionDraft, setRetentionDraft] = useState(90);
  const [excludedIPsDraft, setExcludedIPsDraft] = useState('');
  const [trackingCodeDraft, setTrackingCodeDraft] = useState('');
  const [cleanupDate, setCleanupDate] = useState('');

  useEffect(() => {
    if (!settings) return;
    setRetentionDraft(settings.retention_days ?? 90);
    setExcludedIPsDraft(settings.excluded_ips || '');
    setTrackingCodeDraft(settings.tracking_code || '');
  }, [settings]);

  const updateMutation = useMutation({
    mutationFn: (
      payload: Partial<
        Pick<
          AnalyticsSettings,
          | 'retention_days'
          | 'auto_cleanup_enabled'
          | 'tracking_enabled'
          | 'tracking_code_enabled'
          | 'tracking_code'
          | 'exclude_admin'
          | 'excluded_ips'
        >
      >
    ) => AnalyticsService.updateSettings(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.analytics.all() });
      toast.success(zh ? '设置已保存并立即生效' : 'Settings saved and applied');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const cleanupMutation = useMutation({
    mutationFn: (before: string) => AnalyticsService.manualCleanup(before),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.analytics.all() });
      toast.success(
        zh
          ? `已清理 ${data.before} 之前的数据：旧日志 ${data.deleted_count} 条，事件 ${data.events_deleted ?? 0} 条，会话 ${data.sessions_deleted ?? 0} 条`
          : `Cleaned data before ${data.before}: ${data.deleted_count} legacy logs, ${data.events_deleted ?? 0} events, ${data.sessions_deleted ?? 0} sessions`
      );
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (!settings) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-6">
        <div className="h-40 rounded-xl bg-slate-100 animate-pulse" />
      </div>
    );
  }

  const addMyIP = () => {
    if (!settings.your_ip) return;
    const existing = excludedIPsDraft
      .split(/[\n,\s;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (existing.includes(settings.your_ip)) {
      toast(zh ? '你的当前 IP 已在排除列表中' : 'Your current IP is already excluded');
      return;
    }
    const next = existing.length > 0 ? `${excludedIPsDraft.trim()}\n${settings.your_ip}` : settings.your_ip;
    setExcludedIPsDraft(next);
  };

  return (
    <div className="space-y-5 max-w-4xl">
      {/* Collection & Traffic Filtering */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 space-y-5">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            {zh ? '采集与真实流量过滤' : 'Collection & Traffic Hygiene'}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {zh
              ? '确保面板中只统计真实买家流量，排除内部人员与测试 IP 干扰'
              : 'Keep your metrics clean by filtering out internal admin browsing and office IPs'}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 p-4 cursor-pointer hover:bg-slate-50">
            <div>
              <div className="text-sm font-semibold text-slate-900">
                {zh ? '启用访客统计' : 'Enable Analytics Tracking'}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {zh ? '关闭后将停止记录所有新增访问与事件' : 'Master switch for recording storefront visits and events'}
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.tracking_enabled}
              onChange={(e) => updateMutation.mutate({ tracking_enabled: e.target.checked })}
              className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
          </label>

          <label className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 p-4 cursor-pointer hover:bg-slate-50">
            <div>
              <div className="text-sm font-semibold text-slate-900">
                {zh ? '排除管理员自身访问' : 'Exclude Admin Visits'}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {zh
                  ? '已登录后台的浏览器访问前台时不会计入统计（如需自测，可暂时关闭或使用无痕窗口）'
                  : 'Drops storefront hits from browsers signed into admin (use incognito or toggle off to test)'}
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.exclude_admin}
              onChange={(e) => updateMutation.mutate({ exclude_admin: e.target.checked })}
              className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
          </label>
        </div>

        {/* Excluded IPs / CIDRs */}
        <div className="pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <label className="text-sm font-semibold text-slate-900">
              {zh ? '排除 IP / CIDR 网段' : 'Excluded IPs / CIDR Ranges'}
            </label>
            {settings.your_ip && (
              <button
                type="button"
                onClick={addMyIP}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
              >
                + {zh ? `添加当前 IP (${settings.your_ip})` : `Add my current IP (${settings.your_ip})`}
              </button>
            )}
          </div>
          <p className="text-xs text-slate-500 mb-2">
            {zh
              ? '每行或用逗号分隔一个 IP 或 CIDR（如 203.0.113.10 或 198.51.100.0/24），用于屏蔽公司/仓库/测试网络。'
              : 'One IP or CIDR per line/comma (e.g. 203.0.113.10 or 198.51.100.0/24) to ignore office or QA traffic.'}
          </p>
          <textarea
            value={excludedIPsDraft}
            onChange={(e) => setExcludedIPsDraft(e.target.value)}
            rows={3}
            placeholder="203.0.113.10&#10;198.51.100.0/24"
            className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
          <button
            type="button"
            onClick={() => updateMutation.mutate({ excluded_ips: excludedIPsDraft })}
            disabled={updateMutation.isPending}
            className="mt-2.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {updateMutation.isPending ? (zh ? '保存中…' : 'Saving…') : (zh ? '保存排除 IP 列表' : 'Save Excluded IPs')}
          </button>
        </div>
      </div>

      {/* Data Retention & Cleanup */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 space-y-4">
        <h3 className="text-base font-bold text-slate-900">
          {zh ? '数据保留与清理' : 'Data Retention & Cleanup'}
        </h3>
        <div className="flex flex-wrap items-center gap-5">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settings.auto_cleanup_enabled}
              onChange={(e) => updateMutation.mutate({ auto_cleanup_enabled: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600"
            />
            {zh ? '自动定时清理过期记录' : 'Auto-cleanup expired data'}
          </label>
          <div className="flex items-center gap-2 text-sm text-slate-700">
            <span>{zh ? '保留天数：' : 'Retention:'}</span>
            <input
              type="number"
              min={1}
              max={3650}
              value={retentionDraft}
              onChange={(e) => setRetentionDraft(Number(e.target.value))}
              className="w-20 rounded-lg border border-slate-200 px-2.5 py-1 text-sm"
            />
            <span>{zh ? '天' : 'days'}</span>
            <button
              type="button"
              onClick={() => {
                if (retentionDraft >= 1 && retentionDraft <= 3650) {
                  updateMutation.mutate({ retention_days: retentionDraft });
                }
              }}
              className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {zh ? '应用' : 'Apply'}
            </button>
          </div>
        </div>
        {settings.last_cleanup_at && (
          <p className="text-xs text-slate-400">
            {zh ? '上次自动清理时间：' : 'Last auto-cleanup: '}
            {new Date(settings.last_cleanup_at).toLocaleString()}
          </p>
        )}

        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {zh ? '手动清理指定日期之前的数据（同时清理 V2 与旧日志）' : 'Manual cleanup: delete analytics records before'}
            </label>
            <input
              type="date"
              value={cleanupDate}
              onChange={(e) => setCleanupDate(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              if (!cleanupDate) {
                toast.error(zh ? '请先选择日期' : 'Select a date first');
                return;
              }
              if (
                confirm(
                  zh
                    ? `确定要永久删除 ${cleanupDate} 之前的所有访客统计记录吗？`
                    : `Permanently delete all visitor analytics records before ${cleanupDate}?`
                )
              ) {
                cleanupMutation.mutate(cleanupDate);
              }
            }}
            disabled={!cleanupDate || cleanupMutation.isPending}
            className="rounded-lg bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-40"
          >
            {cleanupMutation.isPending ? (zh ? '清理中…' : 'Deleting…') : (zh ? '执行清理' : 'Delete Records')}
          </button>
        </div>
      </div>

      {/* External Website Tracking Code (GA4 / GTM / etc.) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {zh ? '第三方统计代码 (Google Tag / Pixel)' : 'External Website Tracking Code'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {zh
                ? '启用后将自动注入到前台页面 <head> 中（与站内原生实时统计独立运行）'
                : 'Injected into public storefront <head> when enabled (runs alongside built-in first-party analytics)'}
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.tracking_code_enabled}
              onChange={(e) => updateMutation.mutate({ tracking_code_enabled: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600"
            />
            {zh ? '启用注入' : 'Enabled'}
          </label>
        </div>
        <textarea
          value={trackingCodeDraft}
          onChange={(e) => setTrackingCodeDraft(e.target.value)}
          placeholder={'<!-- Google tag (gtag.js) -->\n<script async src="https://www.googletagmanager.com/gtag/js?id=G-XXXXXXXXXX"></script>'}
          rows={6}
          spellCheck={false}
          className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
        />
        <button
          type="button"
          onClick={() => updateMutation.mutate({ tracking_code: trackingCodeDraft })}
          disabled={updateMutation.isPending}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {updateMutation.isPending ? (zh ? '保存中…' : 'Saving…') : (zh ? '保存统计代码' : 'Save Tracking Code')}
        </button>
      </div>
    </div>
  );
}
