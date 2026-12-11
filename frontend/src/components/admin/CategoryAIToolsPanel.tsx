'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
  BoltIcon,
  CheckCircleIcon,
  SparklesIcon,
  StopIcon,
  TrashIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { CategoryService } from '@/services';
import type {
  CategoryCleanupOptions,
  CategoryCleanupPlan,
  CategoryCleanupResult,
  RuleReclassifyResult,
} from '@/services/category.service';
import { AIAgentService } from '@/services/ai-agent.service';
import { queryKeys } from '@/lib/react-query';
import { useAdminI18n } from '@/lib/admin-i18n';
import { useAuth } from '@/hooks/useAuth';

const OEM_RULE_BRANDS = [
  'Siemens',
  'Allen-Bradley',
  'Schneider Electric',
  'ABB',
  'FANUC',
  'SICK',
  'Honeywell',
  'Bosch Rexroth',
  'General Electric',
  'Festo',
  'Balluff',
  'Phoenix Contact',
  'Danfoss',
  'KEYENCE',
  'Turck',
  'Parker Hannifin',
  'Bently Nevada',
  'Eaton',
  'Mitsubishi',
  'Yaskawa',
  'OMRON',
  'Lenze',
  'Leuze',
  'ifm',
  'Pepperl+Fuchs',
  'Beckhoff',
  'B&R',
  'Pilz',
  'Yokogawa',
  'Fuji Electric',
  'Heidenhain',
  'Kollmorgen',
];

function errorText(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export default function CategoryAIToolsPanel(props: { selectedBrandName?: string }) {
  const { selectedBrandName } = props;
  const { locale } = useAdminI18n();
  const zh = locale === 'zh';
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [cleanupOptions, setCleanupOptions] = useState<Required<CategoryCleanupOptions>>({
    merge_duplicates: true,
    delete_empty: true,
    delete_empty_active: false,
  });
  const [cleanupPlan, setCleanupPlan] = useState<CategoryCleanupPlan | null>(null);
  const [cleanupResult, setCleanupResult] = useState<CategoryCleanupResult | null>(null);
  const [cleanupModalOpen, setCleanupModalOpen] = useState(false);
  const [previewingCleanup, setPreviewingCleanup] = useState(false);
  const [applyingCleanup, setApplyingCleanup] = useState(false);

  const [categorySeoRunning, setCategorySeoRunning] = useState(false);
  const [categorySeoProgress, setCategorySeoProgress] = useState<{ processed: number; updated: number } | null>(null);

  const [ruleBrand, setRuleBrand] = useState('');
  const [onlyOtherParts, setOnlyOtherParts] = useState(true);
  const [previewingRules, setPreviewingRules] = useState(false);
  const [applyingRules, setApplyingRules] = useState(false);
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [ruleResult, setRuleResult] = useState<RuleReclassifyResult | null>(null);
  const [ruleProgress, setRuleProgress] = useState<{
    processed: number;
    matched: number;
    moved: number;
    origin_fixed: number;
    specs_filled: number;
    batches: number;
  } | null>(null);
  const ruleStopRef = useRef(false);

  // Sync brand selector if user picked a supported brand in the explorer (only when modal closed)
  useEffect(() => {
    if (!ruleModalOpen && selectedBrandName) {
      const matched = OEM_RULE_BRANDS.find((b) => b.toLowerCase() === selectedBrandName.toLowerCase());
      if (matched) setRuleBrand(matched);
    }
  }, [selectedBrandName, ruleModalOpen]);

  const invalidateCategoryData = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.categories.lists() });
    queryClient.invalidateQueries({ queryKey: queryKeys.categories.tree() });
    queryClient.invalidateQueries({ queryKey: queryKeys.products.lists() });
  };

  const previewCleanup = async () => {
    setPreviewingCleanup(true);
    setCleanupResult(null);
    try {
      const plan = await CategoryService.previewCleanup(cleanupOptions);
      setCleanupPlan(plan);
      setCleanupModalOpen(true);
      if (plan.merges.length === 0 && plan.deletions.length === 0) {
        toast.success(zh ? '没有发现重复或空分类，分类树很干净！' : 'No duplicate or empty categories found — the tree is clean!');
      }
    } catch (error: unknown) {
      toast.error(errorText(error, zh ? '分类检查失败' : 'Category scan failed'));
    } finally {
      setPreviewingCleanup(false);
    }
  };

  const applyCleanup = async () => {
    if (!cleanupPlan) return;
    const summary = zh
      ? `确认执行清理？将合并 ${cleanupPlan.merges.length} 个重复分类、删除 ${cleanupPlan.deletions.length} 个空分类。产品会被移动到保留的分类，此操作不可撤销。`
      : `Apply cleanup? ${cleanupPlan.merges.length} duplicates will be merged and ${cleanupPlan.deletions.length} empty categories deleted.`;
    if (!window.confirm(summary)) return;
    setApplyingCleanup(true);
    try {
      const result = await CategoryService.applyCleanup(cleanupOptions);
      setCleanupResult(result);
      setCleanupPlan(result.plan);
      invalidateCategoryData();
      toast.success(zh
        ? `清理完成：合并 ${result.merged_count} 个、删除 ${result.deleted_count} 个分类，移动 ${result.moved_products} 个产品`
        : `Cleanup done: ${result.merged_count} merged, ${result.deleted_count} deleted, ${result.moved_products} products moved`);
    } catch (error: unknown) {
      toast.error(errorText(error, zh ? '分类清理失败' : 'Category cleanup failed'));
    } finally {
      setApplyingCleanup(false);
    }
  };

  const previewRuleReclassify = async () => {
    setPreviewingRules(true);
    try {
      const res = await CategoryService.reclassifyByRules({
        apply: false,
        brand: ruleBrand || undefined,
        only_other_parts: onlyOtherParts,
        limit: 2000,
        after_id: 0,
      });
      setRuleResult(res);
      setRuleModalOpen(true);
      if (res.matched === 0) {
        toast.success(zh ? '首轮 2000 条中暂无符合规则的待重分类产品' : 'No matching products found in the first 2,000 scanned');
      }
    } catch (error: unknown) {
      toast.error(errorText(error, zh ? '规则预览失败' : 'Rule preview failed'));
    } finally {
      setPreviewingRules(false);
    }
  };

  const applyRuleReclassify = async () => {
    const confirmMsg = zh
      ? `确定按原厂型号规则批量重分类${ruleBrand ? ` (${ruleBrand})` : ''}？将自动迁移分类、校正原产国并补全解码技术参数。`
      : `Run deterministic OEM rule reclassification${ruleBrand ? ` for ${ruleBrand}` : ''}?`;
    if (!window.confirm(confirmMsg)) return;

    ruleStopRef.current = false;
    setApplyingRules(true);
    setRuleModalOpen(false);
    const totals = { processed: 0, matched: 0, moved: 0, origin_fixed: 0, specs_filled: 0, batches: 0 };
    const breakdownMap = new Map<string, number>();
    let lastSamples: RuleReclassifyResult['samples'] = [];
    setRuleProgress({ ...totals });

    try {
      let afterId = 0;
      for (let batch = 0; batch < 400; batch++) {
        if (ruleStopRef.current) break;
        const res = await CategoryService.reclassifyByRules({
          apply: true,
          brand: ruleBrand || undefined,
          only_other_parts: onlyOtherParts,
          limit: 2000,
          after_id: afterId,
        });
        totals.processed += res.processed;
        totals.matched += res.matched;
        totals.moved += res.moved;
        totals.origin_fixed += res.origin_fixed;
        totals.specs_filled += res.specs_filled;
        totals.batches = batch + 1;
        for (const item of res.breakdown || []) {
          breakdownMap.set(item.target_path, (breakdownMap.get(item.target_path) || 0) + item.count);
        }
        if (lastSamples.length === 0 && (res.samples?.length || 0) > 0) {
          lastSamples = res.samples;
        }
        setRuleProgress({ ...totals });
        if (!res.has_more || !res.next_after_id || res.next_after_id <= afterId) break;
        afterId = res.next_after_id;
      }

      const sortedBreakdown = Array.from(breakdownMap.entries())
        .map(([target_path, count]) => ({ target_path, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 60);

      setRuleResult({
        apply: true,
        processed: totals.processed,
        matched: totals.matched,
        moved: totals.moved,
        origin_fixed: totals.origin_fixed,
        specs_filled: totals.specs_filled,
        next_after_id: 0,
        has_more: false,
        breakdown: sortedBreakdown,
        samples: lastSamples,
      });

      invalidateCategoryData();
      toast.success(
        zh
          ? `规则重分类完成：扫描 ${totals.processed.toLocaleString()}，命中 ${totals.matched.toLocaleString()}，迁移 ${totals.moved.toLocaleString()} 个产品`
          : `Reclassified ${totals.moved.toLocaleString()} products (${totals.matched.toLocaleString()} matched)`
      );
    } catch (error: unknown) {
      toast.error(errorText(error, zh ? '规则批量重分类失败' : 'Rule reclassification failed'));
    } finally {
      setApplyingRules(false);
    }
  };

  const runCategorySeo = async () => {
    const message = zh
      ? '为所有描述缺失或过于简单的分类生成 SEO 描述？AI 会按「品牌 + 类型 + 示例型号」生成 2-3 句介绍文案，已有完整描述的分类自动跳过。'
      : 'Generate SEO descriptions for categories with missing or thin descriptions? Complete descriptions are skipped.';
    if (!window.confirm(message)) return;
    setCategorySeoRunning(true);
    setCategorySeoProgress({ processed: 0, updated: 0 });
    try {
      let afterId = 0;
      let processed = 0;
      let updated = 0;
      for (let batch = 0; batch < 300; batch++) {
        const result = await AIAgentService.optimizeCategorySEO({ limit: 8, after_id: afterId });
        processed += result.processed;
        updated += result.updated;
        setCategorySeoProgress({ processed, updated });
        if (!result.has_more || !result.next_after_id || result.next_after_id <= afterId) break;
        afterId = result.next_after_id;
      }
      invalidateCategoryData();
      toast.success(zh
        ? `分类 SEO 完成：检查 ${processed} 个分类，更新 ${updated} 个描述`
        : `Category SEO done: ${processed} categories checked, ${updated} descriptions updated`);
    } catch (error: unknown) {
      toast.error(errorText(error, zh ? '分类 SEO 生成失败' : 'Category SEO generation failed'));
    } finally {
      setCategorySeoRunning(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200/80 bg-white shadow-sm">
      <div className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
            <SparklesIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                {zh ? '分类整理与规则重分类工具栏' : 'Taxonomy Cleanup & OEM Rule Engine'}
              </h2>
              {!isAdmin && (
                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 border border-amber-200">
                  {zh ? '需管理员权限' : 'Admin only'}
                </span>
              )}
            </div>
            <p className="truncate text-xs text-slate-500">
              {zh
                ? '按 32 个原厂型号规则拆分 Other Parts 杂项桶、合并重复/空分类或补全分类页 SEO 描述'
                : 'Rescue products from Other Parts across 32 OEM rule sets, clean duplicates/empty nodes, or generate category SEO'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!isAdmin || applyingRules}
            onClick={() => setRuleModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <BoltIcon className="h-3.5 w-3.5 text-amber-400" />
            {zh ? '原厂规则极速重分类' : 'OEM Rule Reclassify'}
          </button>

          <button
            type="button"
            disabled={!isAdmin || previewingCleanup || applyingCleanup}
            onClick={() => {
              setCleanupModalOpen(true);
              if (!cleanupPlan) void previewCleanup();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
          >
            {previewingCleanup ? (
              <ArrowPathIcon className="h-3.5 w-3.5 animate-spin text-slate-500" />
            ) : (
              <TrashIcon className="h-3.5 w-3.5 text-rose-500" />
            )}
            {zh ? '清理重复 / 空分类' : 'Clean Duplicates / Empty'}
          </button>

          <button
            type="button"
            disabled={!isAdmin || categorySeoRunning}
            onClick={() => void runCategorySeo()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
          >
            {categorySeoRunning ? (
              <ArrowPathIcon className="h-3.5 w-3.5 animate-spin text-teal-600" />
            ) : (
              <SparklesIcon className="h-3.5 w-3.5 text-teal-600" />
            )}
            {categorySeoRunning && categorySeoProgress
              ? (zh ? `SEO 生成中 ${categorySeoProgress.updated}/${categorySeoProgress.processed}` : `SEO ${categorySeoProgress.updated}/${categorySeoProgress.processed}`)
              : (zh ? '补全分类 SEO 文案' : 'Generate Category SEO')}
          </button>

          <Link
            href="/admin/products"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <span>{zh ? '产品 AI 优化' : 'Product AI'}</span>
            <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 text-slate-400" />
          </Link>
        </div>
      </div>

      {/* Live running progress strip */}
      {(applyingRules || categorySeoRunning) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/80 px-4 py-2 text-xs">
          {applyingRules && ruleProgress && (
            <div className="flex flex-wrap items-center gap-3 text-slate-700">
              <span className="inline-flex items-center gap-1.5 font-medium text-violet-700">
                <ArrowPathIcon className="h-3.5 w-3.5 animate-spin" />
                {zh ? `原厂规则重分类进行中（第 ${ruleProgress.batches} 批）` : `Reclassifying (batch ${ruleProgress.batches})`}
              </span>
              <span className="tabular-nums">
                {zh ? '扫描' : 'Scanned'}: <strong>{ruleProgress.processed.toLocaleString()}</strong>
              </span>
              <span className="tabular-nums text-emerald-700">
                {zh ? '迁移' : 'Moved'}: <strong>{ruleProgress.moved.toLocaleString()}</strong>
              </span>
              <span className="tabular-nums text-slate-500">
                {zh ? '产地修复' : 'Origins'}: {ruleProgress.origin_fixed.toLocaleString()}
              </span>
              <button
                type="button"
                onClick={() => { ruleStopRef.current = true; }}
                className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                <StopIcon className="h-3 w-3" />
                {zh ? '停止' : 'Stop'}
              </button>
            </div>
          )}
          {categorySeoRunning && categorySeoProgress && (
            <span className="inline-flex items-center gap-1.5 font-medium text-teal-700">
              <ArrowPathIcon className="h-3.5 w-3.5 animate-spin" />
              {zh
                ? `分类 SEO 生成中：已检查 ${categorySeoProgress.processed} 个，已更新 ${categorySeoProgress.updated} 个`
                : `Generating category SEO: ${categorySeoProgress.processed} checked, ${categorySeoProgress.updated} updated`}
            </span>
          )}
        </div>
      )}

      {/* OEM Rule Reclassify Modal */}
      {ruleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {zh ? '原厂型号规则极速重分类（零 AI 费用）' : 'OEM Catalog Rule Reclassification'}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  {zh
                    ? '按 Siemens / AB / Schneider / FANUC / ABB / SICK 等 32 个品牌原厂编号规律，精准迁移产品并校正产地与参数'
                    : 'Deterministic part-number decoding across 32 OEM brands — moves items cleanly and fills origin & specs'}
                </p>
              </div>
              <button type="button" onClick={() => setRuleModalOpen(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>

            <div className="border-b border-slate-100 bg-slate-50 px-5 py-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="flex items-center gap-2 text-slate-700">
                  <span className="font-medium">{zh ? '目标品牌' : 'Brand'}:</span>
                  <select
                    value={ruleBrand}
                    onChange={(e) => setRuleBrand(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-500 focus:outline-none"
                  >
                    <option value="">{zh ? '全部 32 个支持品牌' : 'All 32 supported brands'}</option>
                    {OEM_RULE_BRANDS.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </label>

                <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyOtherParts}
                    onChange={(e) => setOnlyOtherParts(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                  />
                  {zh ? '只扫描 Other Parts 杂项桶（推荐）' : 'Only scan Other Parts buckets (recommended)'}
                </label>

                <button
                  type="button"
                  disabled={previewingRules}
                  onClick={() => void previewRuleReclassify()}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  {previewingRules && <ArrowPathIcon className="h-3.5 w-3.5 animate-spin" />}
                  {zh ? '预览前 2,000 条' : 'Preview First 2,000'}
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {!ruleResult ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 p-8 text-center text-xs text-slate-500">
                  {zh
                    ? '点击「预览前 2,000 条」查看命中分类分布，或直接点击右下角「全量执行规则重分类」。'
                    : 'Click "Preview First 2,000" to inspect matches, or run full batch reclassification directly.'}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="text-[11px] text-slate-500">{zh ? '扫描产品' : 'Scanned'}</div>
                      <div className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{ruleResult.processed.toLocaleString()}</div>
                    </div>
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                      <div className="text-[11px] text-emerald-700">{zh ? '命中规则' : 'Matched'}</div>
                      <div className="mt-1 text-lg font-semibold tabular-nums text-emerald-900">{ruleResult.matched.toLocaleString()}</div>
                    </div>
                    <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
                      <div className="text-[11px] text-blue-700">{zh ? '原产国校正' : 'Origin Fixed'}</div>
                      <div className="mt-1 text-lg font-semibold tabular-nums text-blue-900">{ruleResult.origin_fixed.toLocaleString()}</div>
                    </div>
                    <div className="rounded-lg border border-violet-200 bg-violet-50 p-3">
                      <div className="text-[11px] text-violet-700">{zh ? '解码参数填充' : 'Specs Filled'}</div>
                      <div className="mt-1 text-lg font-semibold tabular-nums text-violet-900">{ruleResult.specs_filled.toLocaleString()}</div>
                    </div>
                  </div>

                  {ruleResult.breakdown && ruleResult.breakdown.length > 0 && (
                    <div>
                      <h4 className="mb-2 text-xs font-semibold text-slate-600">{zh ? '目标分类分布' : 'Target Category Breakdown'}</h4>
                      <div className="flex flex-wrap gap-1.5">
                        {ruleResult.breakdown.slice(0, 30).map((b) => (
                          <span key={b.target_path} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700">
                            <span>{b.target_path}</span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-900">{b.count}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {ruleResult.samples && ruleResult.samples.length > 0 && (
                    <div>
                      <h4 className="mb-2 text-xs font-semibold text-slate-600">{zh ? '迁移样本' : 'Sample Matches'}</h4>
                      <div className="overflow-hidden rounded-lg border border-slate-200">
                        <table className="min-w-full divide-y divide-slate-200 text-xs">
                          <thead className="bg-slate-50 text-left text-slate-500">
                            <tr>
                              <th className="px-3 py-2">SKU</th>
                              <th className="px-3 py-2">{zh ? '原分类' : 'From'}</th>
                              <th className="px-3 py-2">{zh ? '目标分类' : 'Target'}</th>
                              <th className="px-3 py-2">{zh ? '产地' : 'Origin'}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {ruleResult.samples.slice(0, 40).map((s) => (
                              <tr key={s.product_id}>
                                <td className="px-3 py-1.5 font-mono text-slate-800">{s.sku}</td>
                                <td className="px-3 py-1.5 text-slate-500">{s.current_category}</td>
                                <td className="px-3 py-1.5 font-medium text-emerald-700">{s.target_path}</td>
                                <td className="px-3 py-1.5 text-slate-600">{s.origin_country || '-'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setRuleModalOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {zh ? '关闭' : 'Close'}
              </button>
              <button
                type="button"
                disabled={!isAdmin || applyingRules}
                onClick={() => void applyRuleReclassify()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <BoltIcon className="h-3.5 w-3.5 text-amber-400" />
                {zh ? '全量执行规则重分类' : 'Apply Rule Reclassification'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cleanup Preview / Apply Modal */}
      {cleanupModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {zh ? '清理重复与空分类' : 'Clean Up Duplicate & Empty Categories'}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  {cleanupPlan
                    ? (zh
                        ? `共扫描 ${cleanupPlan.total_categories.toLocaleString()} 个分类 · 待合并 ${cleanupPlan.merges.length} 个 · 待删除 ${cleanupPlan.deletions.length} 个`
                        : `Scanned ${cleanupPlan.total_categories.toLocaleString()} categories · ${cleanupPlan.merges.length} merges · ${cleanupPlan.deletions.length} deletions`)
                    : (zh ? '选择清理规则后点击重新扫描' : 'Choose cleanup options and scan')}
                </p>
              </div>
              <button type="button" onClick={() => setCleanupModalOpen(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>

            <div className="border-b border-slate-100 bg-slate-50 px-5 py-3">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cleanupOptions.merge_duplicates}
                    onChange={(e) => setCleanupOptions((c) => ({ ...c, merge_duplicates: e.target.checked }))}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                  />
                  {zh ? '合并同级重复分类' : 'Merge duplicate siblings'}
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cleanupOptions.delete_empty}
                    onChange={(e) => setCleanupOptions((c) => ({ ...c, delete_empty: e.target.checked }))}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                  />
                  {zh ? '删除隐藏的空分类' : 'Delete hidden empty categories'}
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cleanupOptions.delete_empty_active}
                    disabled={!cleanupOptions.delete_empty}
                    onChange={(e) => setCleanupOptions((c) => ({ ...c, delete_empty_active: e.target.checked }))}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-500 disabled:opacity-40"
                  />
                  {zh ? '同时删除前台可见的空分类' : 'Also delete active empty categories'}
                </label>
                <button
                  type="button"
                  disabled={previewingCleanup}
                  onClick={() => void previewCleanup()}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  {previewingCleanup && <ArrowPathIcon className="h-3.5 w-3.5 animate-spin" />}
                  {zh ? '重新扫描' : 'Rescan'}
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {cleanupResult && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
                  <CheckCircleIcon className="h-4 w-4 shrink-0" />
                  {zh
                    ? `已完成清理：合并 ${cleanupResult.merged_count} 个，删除 ${cleanupResult.deleted_count} 个，移动 ${cleanupResult.moved_products} 个产品。`
                    : `Done: ${cleanupResult.merged_count} merged, ${cleanupResult.deleted_count} deleted, ${cleanupResult.moved_products} products moved.`}
                </div>
              )}

              {previewingCleanup ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  <ArrowPathIcon className="mx-auto mb-2 h-6 w-6 animate-spin text-slate-400" />
                  {zh ? '正在扫描分类树…' : 'Scanning taxonomy…'}
                </div>
              ) : cleanupPlan && cleanupPlan.merges.length === 0 && cleanupPlan.deletions.length === 0 ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-6 text-center text-sm text-emerald-800">
                  {zh ? '没有发现重复分类或符合条件的空分类，分类结构非常干净。' : 'No duplicates or empty categories found.'}
                </div>
              ) : cleanupPlan ? (
                <>
                  {cleanupPlan.merges.length > 0 && (
                    <div>
                      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        {zh ? `将合并的重复分类 (${cleanupPlan.merges.length})` : `Duplicate Merges (${cleanupPlan.merges.length})`}
                      </h4>
                      <div className="max-h-56 overflow-auto rounded-lg border border-slate-200">
                        <table className="min-w-full divide-y divide-slate-200 text-xs">
                          <thead className="bg-slate-50 text-left text-slate-500">
                            <tr>
                              <th className="px-3 py-2">{zh ? '移除分类' : 'Remove'}</th>
                              <th className="px-3 py-2">{zh ? '合并入' : 'Merge Into'}</th>
                              <th className="px-3 py-2 text-right">{zh ? '迁移产品' : 'Products'}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {cleanupPlan.merges.map((m) => (
                              <tr key={`${m.source_id}-${m.target_id}`}>
                                <td className="px-3 py-2 text-rose-700">{m.source_path || m.source_name}</td>
                                <td className="px-3 py-2 font-medium text-emerald-700">{m.target_path || m.target_name}</td>
                                <td className="px-3 py-2 text-right tabular-nums text-slate-600">{m.product_count}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {cleanupPlan.deletions.length > 0 && (
                    <div>
                      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        {zh ? `将删除的空分类 (${cleanupPlan.deletions.length})` : `Empty Deletions (${cleanupPlan.deletions.length})`}
                      </h4>
                      <div className="max-h-56 overflow-auto rounded-lg border border-slate-200">
                        <table className="min-w-full divide-y divide-slate-200 text-xs">
                          <thead className="bg-slate-50 text-left text-slate-500">
                            <tr>
                              <th className="px-3 py-2">{zh ? '分类路径' : 'Path'}</th>
                              <th className="px-3 py-2">{zh ? '状态' : 'Status'}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {cleanupPlan.deletions.slice(0, 200).map((d) => (
                              <tr key={d.id}>
                                <td className="px-3 py-1.5 text-slate-800">{d.path || d.name}</td>
                                <td className="px-3 py-1.5 text-slate-500">{d.is_active ? (zh ? '前台可见' : 'Active') : (zh ? '已隐藏' : 'Hidden')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setCleanupModalOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {zh ? '关闭' : 'Close'}
              </button>
              <button
                type="button"
                disabled={
                  !isAdmin ||
                  applyingCleanup ||
                  !cleanupPlan ||
                  (cleanupPlan.merges.length === 0 && cleanupPlan.deletions.length === 0)
                }
                onClick={() => void applyCleanup()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {applyingCleanup && <ArrowPathIcon className="h-3.5 w-3.5 animate-spin" />}
                {zh ? '确认执行清理' : 'Apply Cleanup'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
