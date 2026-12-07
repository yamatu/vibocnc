'use client';

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  ArrowPathIcon,
  BoltIcon,
  CheckCircleIcon,
  DocumentMagnifyingGlassIcon,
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

export default function CategoryAIToolsPanel() {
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
      : `Apply cleanup? ${cleanupPlan.merges.length} duplicates will be merged and ${cleanupPlan.deletions.length} empty categories deleted. Products move to the surviving category; this cannot be undone.`;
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
      : `Run deterministic OEM catalog rule reclassification${ruleBrand ? ` for ${ruleBrand}` : ''}? Matching products move cleanly into Brand > Product Type categories with verified origin countries and specs.`;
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
          : `Reclassified ${totals.moved.toLocaleString()} products (${totals.matched.toLocaleString()} matched out of ${totals.processed.toLocaleString()})`
      );
    } catch (error: unknown) {
      toast.error(errorText(error, zh ? '规则批量重分类失败' : 'Rule reclassification failed'));
    } finally {
      setApplyingRules(false);
    }
  };

  const runCategorySeo = async () => {
    const message = zh
      ? '为所有描述缺失或过于简单的分类生成 SEO 描述？AI 会按「品牌 + 类型 + 示例型号」为每个分类页写 2-3 句自然的介绍文案，已有完整描述的分类会跳过。'
      : 'Generate SEO descriptions for categories with missing or thin descriptions? The AI writes 2-3 natural sentences per category page from the brand, type, and sample models; complete descriptions are kept.';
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
    <div className="overflow-hidden rounded-lg bg-white shadow">
      <div className="flex items-start gap-3 border-b border-gray-200 px-6 py-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
          <SparklesIcon className="h-5 w-5" />
        </span>
        <div>
          <h2 className="text-lg font-semibold text-gray-900">{zh ? '分类整理与规则重分类引擎' : 'Taxonomy Cleanup & OEM Rule Reclassification'}</h2>
          <p className="mt-0.5 text-sm text-gray-500">
            {zh
              ? '按各大原厂（Siemens / AB / Schneider / SICK / FANUC / Honeywell / Bosch Rexroth / Festo 等 30+ 品牌）型号命名规律极速拆分「Other Parts」杂项桶，合并重复分类、删除空分类并生成分类 SEO 文案。'
              : 'Decode OEM catalog numbers across 30+ automation brands to rescue products out of Other Parts buckets, merge duplicates, delete empty nodes, and generate category SEO copy.'}
          </p>
        </div>
      </div>
      {!isAdmin && (
        <p className="border-b border-amber-100 bg-amber-50 px-6 py-2.5 text-xs text-amber-800">
          {zh ? '以下操作需要管理员权限。' : 'These actions require administrator access.'}
        </p>
      )}

      <div className="grid gap-4 p-6 md:grid-cols-2 xl:grid-cols-3">
        {/* Cleanup card */}
        <div className="flex flex-col rounded-lg border border-gray-200 p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
            <TrashIcon className="h-4 w-4 text-red-500" />
            {zh ? '清理混乱分类' : 'Clean up categories'}
          </h3>
          <p className="mt-1 flex-1 text-xs leading-5 text-gray-500">
            {zh
              ? '合并同级重复分类（如 “Servo Drive” 与 “Servo Drives”），产品自动移入保留的分类；删除整棵无产品的空分类。'
              : 'Merges duplicate siblings (e.g. "Servo Drive" vs "Servo Drives") moving products into the survivor, and deletes empty subtrees.'}
          </p>
          <div className="mt-3 space-y-1.5 text-xs text-gray-700">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={cleanupOptions.merge_duplicates} onChange={(event) => setCleanupOptions((current) => ({ ...current, merge_duplicates: event.target.checked }))} className="rounded border-gray-300 text-violet-600 focus:ring-violet-500" />
              {zh ? '合并重复分类' : 'Merge duplicates'}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={cleanupOptions.delete_empty} onChange={(event) => setCleanupOptions((current) => ({ ...current, delete_empty: event.target.checked }))} className="rounded border-gray-300 text-violet-600 focus:ring-violet-500" />
              {zh ? '删除隐藏的空分类' : 'Delete hidden empty categories'}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={cleanupOptions.delete_empty_active} disabled={!cleanupOptions.delete_empty} onChange={(event) => setCleanupOptions((current) => ({ ...current, delete_empty_active: event.target.checked }))} className="rounded border-gray-300 text-violet-600 focus:ring-violet-500 disabled:opacity-40" />
              {zh ? '空分类即使前台可见也删除' : 'Also delete visible empty categories'}
            </label>
          </div>
          <button
            onClick={previewCleanup}
            disabled={!isAdmin || previewingCleanup || (!cleanupOptions.merge_duplicates && !cleanupOptions.delete_empty)}
            className="mt-3 inline-flex items-center justify-center gap-2 rounded-md bg-gray-900 px-3 py-2 text-sm font-semibold text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {previewingCleanup ? <ArrowPathIcon className="h-4 w-4 animate-spin" /> : <DocumentMagnifyingGlassIcon className="h-4 w-4" />}
            {zh ? '扫描并预览' : 'Scan & preview'}
          </button>
        </div>

        {/* OEM Catalog Rule Reclassification Card */}
        <div className="flex flex-col rounded-lg border border-blue-200 bg-blue-50/40 p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
            <BoltIcon className="h-4 w-4 text-blue-600" />
            {zh ? 'OEM 型号规则极速重分类' : 'Fast OEM Catalog Rule Reclassify'}
          </h3>
          <p className="mt-1 text-xs leading-5 text-gray-600">
            {zh
              ? '基于原厂产品手册前缀规则（6ES7/3RT/20G/1756/ATV/WLG/ACS/R90 等），毫秒级识别并迁移杂项桶产品，同时修正原产国与参数。'
              : 'Reclassifies messy Other Parts items offline using official OEM part-number prefixes (e.g. 6ES7, 20G, 1756, ATV, ACS) and fixes origin country + decoded specs.'}
          </p>
          <div className="mt-3 space-y-2 text-xs">
            <div>
              <label className="mb-1 block font-medium text-gray-700">{zh ? '限定品牌（可选）' : 'Brand scope'}</label>
              <select
                value={ruleBrand}
                onChange={(e) => setRuleBrand(e.target.value)}
                disabled={applyingRules}
                className="w-full rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-900 focus:border-blue-500 focus:outline-none"
              >
                <option value="">{zh ? '全部支持品牌（30+ OEM）' : 'All Supported OEM Brands (30+)'}</option>
                {OEM_RULE_BRANDS.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-gray-700">
              <input
                type="checkbox"
                checked={onlyOtherParts}
                disabled={applyingRules}
                onChange={(e) => setOnlyOtherParts(e.target.checked)}
                className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              {zh ? '仅扫描 Other Parts / 根分类下的产品' : 'Only scan Other Parts / root buckets'}
            </label>
          </div>
          {ruleProgress && (
            <div className="mt-2.5 rounded-md border border-blue-200 bg-white px-2.5 py-2 text-[11px] text-blue-900">
              <div className="font-semibold">
                {zh
                  ? `第 ${ruleProgress.batches} 批：已扫 ${ruleProgress.processed.toLocaleString()} · 命中 ${ruleProgress.matched.toLocaleString()} · 已移类 ${ruleProgress.moved.toLocaleString()}`
                  : `Batch ${ruleProgress.batches}: ${ruleProgress.processed.toLocaleString()} scanned · ${ruleProgress.matched.toLocaleString()} matched · ${ruleProgress.moved.toLocaleString()} moved`}
              </div>
              <div className="mt-0.5 text-gray-600">
                {zh
                  ? `原产地修正 ${ruleProgress.origin_fixed.toLocaleString()} · 参数补全 ${ruleProgress.specs_filled.toLocaleString()}`
                  : `Origin fixed ${ruleProgress.origin_fixed.toLocaleString()} · Specs filled ${ruleProgress.specs_filled.toLocaleString()}`}
              </div>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={previewRuleReclassify}
              disabled={!isAdmin || previewingRules || applyingRules}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {previewingRules ? <ArrowPathIcon className="h-4 w-4 animate-spin" /> : <DocumentMagnifyingGlassIcon className="h-4 w-4" />}
              {zh ? '预览命中' : 'Preview'}
            </button>
            {applyingRules ? (
              <button
                type="button"
                onClick={() => { ruleStopRef.current = true; }}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                <StopIcon className="h-4 w-4" />
                {zh ? '停止' : 'Stop'}
              </button>
            ) : (
              <button
                type="button"
                onClick={applyRuleReclassify}
                disabled={!isAdmin || previewingRules}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CheckCircleIcon className="h-4 w-4" />
                {zh ? '一键批量重分类' : 'Reclassify all'}
              </button>
            )}
          </div>
        </div>

        {/* Category SEO descriptions card */}
        <div className="flex flex-col rounded-lg border border-gray-200 p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
            <DocumentMagnifyingGlassIcon className="h-4 w-4 text-teal-600" />
            {zh ? '分类页 SEO 描述' : 'Category page SEO'}
          </h3>
          <p className="mt-1 flex-1 text-xs leading-5 text-gray-500">
            {zh
              ? '为描述缺失或过于简单的分类页批量生成 SEO 介绍文案（品牌 + 类型 + 示例型号），已有完整描述的分类保持不变。'
              : 'Batch-writes SEO descriptions for category pages with missing or thin copy, built from the brand, type, and sample models. Complete descriptions are kept.'}
          </p>
          {categorySeoProgress && (
            <p className="mt-2 text-xs font-medium text-teal-700">
              {zh ? `进度：已检查 ${categorySeoProgress.processed}，已更新 ${categorySeoProgress.updated}` : `Progress: ${categorySeoProgress.processed} checked, ${categorySeoProgress.updated} updated`}
            </p>
          )}
          <button
            onClick={runCategorySeo}
            disabled={!isAdmin || categorySeoRunning}
            className="mt-3 inline-flex items-center justify-center gap-2 rounded-md bg-teal-600 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {categorySeoRunning ? <ArrowPathIcon className="h-4 w-4 animate-spin" /> : <SparklesIcon className="h-4 w-4" />}
            {zh ? '生成分类描述' : 'Generate descriptions'}
          </button>
        </div>
      </div>

      {/* Cleanup preview modal */}
      {cleanupModalOpen && cleanupPlan ? (
        <div className="fixed inset-0 z-[70] overflow-y-auto" role="dialog" aria-modal="true">
          <div className="flex min-h-screen items-center justify-center px-4 py-8">
            <div className="fixed inset-0 bg-gray-900/60" onClick={() => !applyingCleanup && setCleanupModalOpen(false)} />
            <div className="relative flex max-h-[85vh] w-full max-w-3xl flex-col rounded-lg bg-white shadow-xl">
              <div className="flex items-start justify-between gap-4 border-b border-gray-200 px-6 py-4">
                <div>
                  <h2 className="text-lg font-semibold text-gray-900">{zh ? '分类清理预览' : 'Cleanup preview'}</h2>
                  <p className="mt-0.5 text-sm text-gray-500">
                    {zh
                      ? `共 ${cleanupPlan.total_categories} 个分类：${cleanupPlan.merges.length} 个重复待合并，${cleanupPlan.deletions.length} 个空分类待删除`
                      : `${cleanupPlan.total_categories} categories: ${cleanupPlan.merges.length} duplicates to merge, ${cleanupPlan.deletions.length} empty to delete`}
                  </p>
                </div>
                <button onClick={() => setCleanupModalOpen(false)} disabled={applyingCleanup} className="rounded-md p-2 text-gray-500 hover:bg-gray-50">
                  <XMarkIcon className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
                {cleanupResult && (
                  <div className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">
                    {zh
                      ? `已执行：合并 ${cleanupResult.merged_count} 个、删除 ${cleanupResult.deleted_count} 个，移动 ${cleanupResult.moved_products} 个产品。`
                      : `Applied: ${cleanupResult.merged_count} merged, ${cleanupResult.deleted_count} deleted, ${cleanupResult.moved_products} products moved.`}
                  </div>
                )}
                {cleanupPlan.merges.length > 0 && (
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900">{zh ? '将合并的重复分类' : 'Duplicates to merge'}</h3>
                    <div className="mt-2 max-h-64 divide-y divide-gray-100 overflow-y-auto rounded-md border border-gray-200">
                      {cleanupPlan.merges.map((merge) => (
                        <div key={`${merge.source_id}-${merge.target_id}`} className="px-3 py-2 text-sm">
                          <div className="flex flex-wrap items-center gap-1.5 text-gray-800">
                            <span className="font-medium text-red-700 line-through decoration-red-300">{merge.source_path}</span>
                            <span className="text-gray-400">→</span>
                            <span className="font-medium text-emerald-700">{merge.target_path}</span>
                          </div>
                          <div className="mt-0.5 text-xs text-gray-500">
                            {zh
                              ? `${merge.product_count} 个产品、${merge.child_count} 个子分类将移入保留的分类（${merge.reason === 'duplicate slug' ? '重复链接' : '重复名称'}）`
                              : `${merge.product_count} products and ${merge.child_count} children move to the survivor (${merge.reason})`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {cleanupPlan.deletions.length > 0 && (
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900">{zh ? '将删除的空分类' : 'Empty categories to delete'}</h3>
                    <div className="mt-2 max-h-64 divide-y divide-gray-100 overflow-y-auto rounded-md border border-gray-200">
                      {cleanupPlan.deletions.map((deletion) => (
                        <div key={deletion.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                          <span className="min-w-0 truncate text-gray-800">{deletion.path}</span>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${deletion.is_active ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-600'}`}>
                            {deletion.is_active ? (zh ? '前台可见' : 'Visible') : (zh ? '已隐藏' : 'Hidden')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {cleanupPlan.merges.length === 0 && cleanupPlan.deletions.length === 0 && (
                  <p className="rounded-md bg-green-50 p-4 text-sm text-green-700">
                    {zh ? '没有发现需要清理的分类，分类树已经很干净。' : 'Nothing to clean up — the category tree is already tidy.'}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap justify-end gap-3 border-t border-gray-200 px-6 py-4">
                <button onClick={() => setCleanupModalOpen(false)} disabled={applyingCleanup} className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                  {zh ? '关闭' : 'Close'}
                </button>
                {(cleanupPlan.merges.length > 0 || cleanupPlan.deletions.length > 0) && !cleanupResult && (
                  <button onClick={applyCleanup} disabled={applyingCleanup} className="inline-flex items-center gap-2 rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50">
                    {applyingCleanup ? <ArrowPathIcon className="h-4 w-4 animate-spin" /> : <TrashIcon className="h-4 w-4" />}
                    {applyingCleanup ? (zh ? '正在清理…' : 'Cleaning…') : (zh ? '确认执行清理' : 'Apply cleanup')}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* OEM Rule Reclassification Preview Modal */}
      {ruleModalOpen && ruleResult ? (
        <div className="fixed inset-0 z-[70] overflow-y-auto" role="dialog" aria-modal="true">
          <div className="flex min-h-screen items-center justify-center px-4 py-8">
            <div className="fixed inset-0 bg-gray-900/60" onClick={() => setRuleModalOpen(false)} />
            <div className="relative flex max-h-[85vh] w-full max-w-4xl flex-col rounded-lg bg-white shadow-xl">
              <div className="flex items-start justify-between gap-4 border-b border-gray-200 px-6 py-4">
                <div>
                  <h2 className="text-lg font-semibold text-gray-900">{zh ? 'OEM 型号规则重分类预览' : 'OEM Rule Reclassification Preview'}</h2>
                  <p className="mt-0.5 text-sm text-gray-500">
                    {zh
                      ? `本批扫描 ${ruleResult.processed.toLocaleString()} 个产品，规则命中 ${ruleResult.matched.toLocaleString()} 个${ruleResult.has_more ? '（后台全部应用时将自动连续扫描剩余批次）' : ''}`
                      : `Scanned ${ruleResult.processed.toLocaleString()} items, ${ruleResult.matched.toLocaleString()} matched${ruleResult.has_more ? ' (Apply scans all remaining batches automatically)' : ''}`}
                  </p>
                </div>
                <button onClick={() => setRuleModalOpen(false)} className="rounded-md p-2 text-gray-500 hover:bg-gray-50">
                  <XMarkIcon className="h-5 w-5" />
                </button>
              </div>
              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-4">
                {ruleResult.breakdown.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">{zh ? '目标分类分布' : 'Target Category Breakdown'}</h3>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {ruleResult.breakdown.slice(0, 24).map((b) => (
                        <span key={b.target_path} className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs text-blue-900">
                          <span className="font-medium">{b.target_path}</span>
                          <span className="rounded-full bg-white px-1.5 py-0.5 text-[11px] font-semibold text-blue-700">{b.count}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {ruleResult.samples.length > 0 ? (
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">{zh ? '命中样本（前 40 条）' : 'Matched Samples (up to 40)'}</h3>
                    <div className="mt-2 divide-y divide-gray-100 rounded-md border border-gray-200">
                      {ruleResult.samples.map((s) => (
                        <div key={s.product_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                          <div className="min-w-0">
                            <span className="font-mono font-semibold text-gray-900">{s.sku}</span>
                            <span className="ml-2 text-gray-500">({s.brand || 'OEM'}{s.origin_country ? ` · ${s.origin_country}` : ''})</span>
                            <div className="mt-0.5 text-gray-500">
                              <span className="line-through">{s.current_category || 'Uncategorized'}</span>
                              <span className="mx-1.5 text-gray-400">→</span>
                              <span className="font-semibold text-emerald-700">{s.target_path}</span>
                            </div>
                          </div>
                          <span className="rounded bg-gray-100 px-2 py-0.5 font-mono text-[11px] text-gray-600">{s.match_rule}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="rounded-md bg-gray-50 p-4 text-sm text-gray-600">
                    {zh ? '当前范围没有可由规则重分类的产品。' : 'No products matched the rule filter in this scan.'}
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-3 border-t border-gray-200 px-6 py-4">
                <button onClick={() => setRuleModalOpen(false)} className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
                  {zh ? '关闭' : 'Close'}
                </button>
                {ruleResult.matched > 0 && (
                  <button
                    onClick={applyRuleReclassify}
                    disabled={applyingRules}
                    className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <CheckCircleIcon className="h-4 w-4" />
                    {zh ? '开始批量执行重分类' : 'Run Batch Reclassification'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
