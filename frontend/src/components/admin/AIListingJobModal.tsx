'use client';

import { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { SparklesIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { AIListingService, type AIListingJobOptions } from '@/services/ai-listing.service';
import { AIAgentService, type AIAgentSEOJob } from '@/services/ai-agent.service';
import { getErrorMessage } from '@/lib/errors';

export interface AIListingJobFilters {
  category_id?: number;
  include_descendants?: boolean;
  brand?: string;
  search?: string;
  status?: 'active' | 'inactive' | 'all';
  featured?: 'true' | 'false';
  ai_seo_status?: 'optimized' | 'not_optimized' | 'running' | 'failed';
  seo_noindex?: 'true' | 'false';
  price_status?: 'priced' | 'inquiry';
}

interface AIListingJobModalProps {
  open: boolean;
  locale: string;
  isAdmin: boolean;
  selectedIds: number[];
  selectAllResults: boolean;
  totalProducts: number;
  filters: AIListingJobFilters;
  automatic?: boolean;
  onClose: () => void;
  onStarted: (job: AIAgentSEOJob) => void;
}

type Scope = 'selected' | 'filtered' | 'failed';
type Mode = 'full' | 'category' | 'content' | 'seo' | 'audit' | 'specs' | 'auto_content';

export default function AIListingJobModal({ open, locale, isAdmin, selectedIds, selectAllResults, totalProducts, filters, automatic = false, onClose, onStarted }: AIListingJobModalProps) {
  const zh = locale === 'zh';
  const hasSelection = !selectAllResults && selectedIds.length > 0;
  const [scope, setScope] = useState<Scope>('filtered');
  const [mode, setMode] = useState<Mode>('content');
  const [skipGood, setSkipGood] = useState(true);
  const [useWebSearch, setUseWebSearch] = useState(true);
  const [createCategories, setCreateCategories] = useState(true);
  const [activateResolved, setActivateResolved] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [starting, setStarting] = useState(false);
  const [limit, setLimit] = useState(100);
  const [ignoreSEOFilter, setIgnoreSEOFilter] = useState(true);

  useEffect(() => {
    if (open) {
      setScope(automatic ? 'filtered' : hasSelection ? 'selected' : 'filtered');
      setMode(automatic ? 'auto_content' : 'content');
      setLimit(automatic ? 0 : 100);
    }
  }, [open, hasSelection, automatic]);

  if (!open) return null;

  const start = async () => {
    setStarting(true);
    try {
      const explicit = scope === 'selected';
      const jobFilters = { ...filters, ai_seo_status: mode === 'auto_content' || ignoreSEOFilter ? undefined : filters.ai_seo_status };
      let job: AIAgentSEOJob;
      if (mode === 'category') {
        job = await AIAgentService.startCategoryOptimizationJob({
          product_ids: explicit ? selectedIds.slice(0, limit || selectedIds.length) : undefined,
          limit,
          ...(explicit ? {} : jobFilters),
          status: explicit ? 'all' : filters.status || 'all',
          include_inactive: true,
          ai_seo_status: !explicit ? (scope === 'failed' ? 'failed' : jobFilters.ai_seo_status) : undefined,
          use_web_search: useWebSearch,
          create_missing_categories: createCategories,
          activate_resolved: activateResolved,
          use_llm_fallback: true,
        });
      } else if (mode === 'specs') {
        if (scope === 'failed') throw new Error(zh ? '参数研究请选择已勾选或当前筛选范围' : 'Select checked or filtered scope for research');
        if (limit > 500 || limit === 0) throw new Error(zh ? '参数研究每批请选择 20、100 或 500 个' : 'Research supports batches of 20, 100 or 500');
        job = await AIAgentService.startSpecResearchJob({
          product_ids: explicit ? selectedIds.slice(0, limit) : undefined,
          limit,
          category_id: explicit ? undefined : filters.category_id,
          include_descendants: filters.include_descendants,
          brand: explicit ? undefined : filters.brand,
          search: explicit ? undefined : filters.search,
          include_inactive: filters.status !== 'active', only_missing: true, use_ai: true,
        });
      } else {
        const options: AIListingJobOptions = {
          mode,
          limit,
          product_ids: explicit ? selectedIds.slice(0, limit || selectedIds.length) : undefined,
          ...(explicit ? {} : jobFilters),
          failed_only: scope === 'failed',
          force: mode === 'auto_content' || !skipGood,
          use_web_search: mode === 'auto_content' || useWebSearch,
          create_categories: mode === 'full' && createCategories,
          activate_resolved: mode === 'full' && activateResolved,
          instruction: instruction.trim() || undefined,
        };
        job = await AIListingService.startJob(options);
      }
      toast.success(zh ? `AI 任务已创建：${job.total.toLocaleString()} 个产品，后台处理中` : `AI job started for ${job.total.toLocaleString()} products`);
      onStarted(job);
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, zh ? '创建 AI 任务失败' : 'Unable to start the AI job'));
    } finally {
      setStarting(false);
    }
  };

  const scopeOption = (value: Scope, title: string, detail: string, disabled = false) => (
    <label className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${scope === value ? 'border-violet-400 bg-violet-50 text-violet-950 ring-1 ring-violet-200' : 'border-gray-200 text-gray-700'} ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
      <input type="radio" name="ai-listing-scope" checked={scope === value} disabled={disabled} onChange={() => setScope(value)} className="mt-0.5 border-gray-300 text-violet-600" />
      <span><strong className="block font-semibold">{title}</strong><span className="text-xs">{detail}</span></span>
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-gray-200 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900"><SparklesIcon className="h-5 w-5 text-violet-600" />{zh ? 'AI 智能优化' : 'AI smart optimization'}</h2>
            <p className="mt-1 text-sm text-gray-600">
              {zh
                ? '统一整合原厂型号规则解码、Datasheets.com 规格检索与联网搜索，自动补全原产地、技术参数与高质量 SEO 文案及分类。'
                : 'Unified pipeline combining OEM catalog decoding, Datasheets.com lookup, and live web search to optimize SEO copy, origin country, specs, and categories.'}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={starting} className="rounded-md p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-50" aria-label={zh ? '关闭' : 'Close'}><XMarkIcon className="h-5 w-5" /></button>
        </div>
        <div className="space-y-5 px-5 py-5">
          <fieldset>
            <legend className="text-sm font-medium text-gray-800">{zh ? '处理范围' : 'Scope'}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {scopeOption('selected', zh ? '已勾选' : 'Checked', zh ? `${selectedIds.length.toLocaleString()} 个产品` : `${selectedIds.length.toLocaleString()} products`, !hasSelection)}
              {scopeOption('filtered', zh ? '当前筛选全部' : 'All filtered', zh ? `${totalProducts.toLocaleString()} 个产品` : `${totalProducts.toLocaleString()} products`)}
              {scopeOption('failed', zh ? '重试失败／待补充' : 'Retry failed / needs facts', zh ? '描述模式按最近检测结果选择' : 'Uses latest description results')}
            </div>
          </fieldset>
          <fieldset>
            <legend className="text-sm font-medium text-gray-800">{zh ? '优化内容' : 'What to optimize'}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {([
                ['auto_content', zh ? '自动重写描述（无需审核）' : 'Automatic description rewrite', zh ? '逐个重写并直接保存，包含 SEO 已优化商品，自动重试失败请求' : 'Rewrite every product, save directly and retry failed requests'],
                ['content', zh ? '仅完善产品描述（推荐）' : 'Improve descriptions (recommended)', zh ? '检查长短描述、Markdown 格式和已核实参数表' : 'Audit copy, Markdown and saved technical parameters'],
                ['audit', zh ? '只检测描述质量' : 'Audit descriptions only', zh ? '记录缺少参数、格式和描述问题' : 'Report missing facts, format and copy issues'],
                ['seo', zh ? '仅优化 SEO' : 'SEO only', zh ? '优化标题、摘要及关键词' : 'Optimize metadata and keywords'],
                ['specs', zh ? '研究缺失技术参数' : 'Research missing specifications', zh ? '生成带来源的参数草稿，审核保存后可用于描述' : 'Create sourced specification drafts for review'],
              ] as const).map(([value, title, detail]) => (
                <label key={value} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${mode === value ? 'border-violet-400 bg-violet-50 ring-1 ring-violet-200' : 'border-gray-200'}`}>
                  <input type="radio" name="ai-listing-mode" checked={mode === value} onChange={() => setMode(value)} className="mt-0.5 text-violet-600" />
                  <span><strong className="block font-semibold">{title}</strong><span className="text-xs text-gray-600">{detail}</span></span>
                </label>
              ))}
              <label className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${mode === 'full' ? 'border-violet-400 bg-violet-50 ring-1 ring-violet-200' : 'border-gray-200'}`}>
                <input type="radio" name="ai-listing-mode" checked={mode === 'full'} onChange={() => setMode('full')} className="mt-0.5 border-gray-300 text-violet-600" />
                <span><strong className="block font-semibold">{zh ? '全字段优化' : 'Full listing'}</strong><span className="text-xs text-gray-600">{zh ? '名称、型号、零件号、品牌、描述、SEO、分类、空白的重量/质保/交期' : 'Name, identity, description, SEO, category and blank commerce fields'}</span></span>
              </label>
              <label className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${mode === 'category' ? 'border-violet-400 bg-violet-50 ring-1 ring-violet-200' : 'border-gray-200'} ${isAdmin ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}>
                <input type="radio" name="ai-listing-mode" checked={mode === 'category'} disabled={!isAdmin} onChange={() => setMode('category')} className="mt-0.5 border-gray-300 text-violet-600" />
                <span><strong className="block font-semibold">{zh ? '仅重新分类' : 'Category only'}</strong><span className="text-xs text-gray-600">{zh ? '只按品牌 > 类型校正分类，不改文字（需管理员）' : 'Only fix categories (admin)'}</span></span>
              </label>
            </div>
          </fieldset>
          {mode === 'auto_content' && <p className="rounded-lg bg-violet-50 px-3 py-3 text-sm text-violet-950">{zh ? '将覆盖所选范围的长短描述，并保存原文快照。后台逐个处理，关闭页面后继续，可暂停、继续或结束。可引用的参数自动写入 Markdown 表格，缺少的数值自动留空。' : 'Overwrites descriptions with original-copy snapshots. Processing continues in the background and can be paused, resumed or ended. Available technical facts are included; unknown values are omitted.'}</p>}
          <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-3 text-sm text-gray-700">
            {['full', 'content', 'seo'].includes(mode) && (
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={skipGood} onChange={(event) => setSkipGood(event.target.checked)} className="mt-0.5 rounded border-gray-300 text-violet-600" />
                <span>{zh ? '仅跳过当前优化范围内质检合格的商品，描述会单独检查参数及格式（取消勾选可强制重写）' : 'Skip products that pass checks for the selected mode'}</span>
              </label>
            )}
            <label className="block">
              <span>{zh ? '本次数量' : 'Batch size'}</span>
              <select value={limit} onChange={(event) => setLimit(Number(event.target.value))} className="ml-3 rounded border border-gray-300 bg-white px-2 py-1">
                {[20, 100, 500, 1000, 0].map((count) => <option key={count} value={count}>{count === 0 ? (zh ? '全部' : 'All') : count}</option>)}
              </select>
            </label>
            {mode !== 'auto_content' && <label className="flex items-start gap-2">
              <input type="checkbox" checked={ignoreSEOFilter} onChange={(event) => setIgnoreSEOFilter(event.target.checked)} className="mt-0.5 rounded border-gray-300 text-violet-600" />
              <span>{zh ? '包含 SEO 已优化商品，忽略列表 AI SEO 状态筛选' : 'Include SEO-optimized products and ignore list AI SEO status filter'}</span>
            </label>}
            {(mode === 'full' || mode === 'category' || mode === 'seo') && <>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={useWebSearch} onChange={(event) => setUseWebSearch(event.target.checked)} className="mt-0.5 rounded border-gray-300 text-violet-600" />
              <span>{zh ? '联网 + Datasheets.com + 原厂型号规则联合检索' : 'Research online via Web + Datasheets.com + OEM rules'}</span>
            </label>
            {mode !== 'seo' && <>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={createCategories} onChange={(event) => setCreateCategories(event.target.checked)} className="mt-0.5 rounded border-gray-300 text-violet-600" />
              <span>{zh ? 'AI 读取全部分类判断；没有合适分类时自动创建（品牌 > 品牌类目 > 产品类型）' : 'Create missing Brand > product line > type categories'}</span>
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={activateResolved} onChange={(event) => setActivateResolved(event.target.checked)} className="mt-0.5 rounded border-gray-300 text-violet-600" />
              <span>{zh ? '优化并归类成功后，自动上架当前停用的产品' : 'Publish inactive products once optimized'}</span>
            </label>
            </>}
            </>}
            {(mode === 'content' || mode === 'audit' || mode === 'specs') && <p className="text-xs text-gray-600">{zh ? '描述使用已核实参数。缺参商品可先研究参数，在参数审核中保存后再优化描述。' : 'Research and approve missing specifications before optimizing descriptions.'}</p>}
          </div>
          <p className="text-xs text-amber-700">{zh ? 'API 请求失败会记录到对应商品，任务继续处理下一款。可在任务详情中手动暂停。' : 'API failures are recorded per product and the queue continues. You can pause manually in task details.'}</p>
          {['full', 'content', 'seo', 'auto_content'].includes(mode) && (
            <label className="block text-sm font-medium text-gray-800">
              {zh ? '补充说明（可选）' : 'Extra instruction (optional)'}
              <textarea value={instruction} onChange={(event) => setInstruction(event.target.value)} maxLength={1000} rows={3} placeholder={zh ? '例如：重点说明已有接口和供电参数，适配信息使用已核实资料' : 'e.g. these are refurbished units'} className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-100" />
            </label>
          )}
        </div>
        <div className="flex flex-col-reverse gap-2 border-t border-gray-200 px-5 py-4 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={starting} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">{zh ? '取消' : 'Cancel'}</button>
          <button type="button" onClick={() => void start()} disabled={starting || (scope === 'selected' && !hasSelection)} className="inline-flex items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
            <SparklesIcon className={`h-4 w-4 ${starting ? 'animate-spin' : ''}`} />
            {starting ? (zh ? '正在创建…' : 'Starting…') : (mode === 'auto_content' ? (zh ? '开始自动重写并保存' : 'Rewrite and save automatically') : (zh ? '开始优化' : 'Start'))}
          </button>
        </div>
      </div>
    </div>
  );
}
