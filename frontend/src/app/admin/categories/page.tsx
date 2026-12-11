'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  PlusIcon,
  MagnifyingGlassIcon,
  PencilIcon,
  TrashIcon,
  TagIcon,
  XMarkIcon,
  ExclamationTriangleIcon,
  Squares2X2Icon,
  TableCellsIcon,
  ArrowsUpDownIcon,
  ArrowTopRightOnSquareIcon,
  FolderPlusIcon,
  EyeIcon,
  EyeSlashIcon,
} from '@heroicons/react/24/outline';
import AdminLayout from '@/components/admin/AdminLayout';
import CategoryHierarchyEditor from '@/components/admin/CategoryHierarchyEditor';
import CategoryCombobox from '@/components/admin/CategoryCombobox';
import CategoryAIToolsPanel from '@/components/admin/CategoryAIToolsPanel';
import { CategoryService } from '@/services';
import { queryKeys } from '@/lib/react-query';
import { useAdminI18n } from '@/lib/admin-i18n';
import type { CategoryDeletionImpact } from '@/services/category.service';
import type { Category, CategoryCreateRequest } from '@/types';
import { getErrorMessage } from '@/lib/errors';

type ViewMode = 'visual' | 'table' | 'drag';
type QuickFilter = 'all' | 'roots' | 'other_parts' | 'empty' | 'hidden';
type RootSort = 'products' | 'children' | 'name';

const BAR_COLORS = [
  'bg-blue-500',
  'bg-indigo-500',
  'bg-teal-500',
  'bg-sky-500',
  'bg-violet-500',
  'bg-slate-400',
];

function isOtherPartsName(name?: string) {
  return /other\s*parts/i.test(name || '');
}

export default function AdminCategoriesPage() {
  const { locale, t } = useAdminI18n();
  const zh = locale === 'zh';
  const queryClient = useQueryClient();

  const [viewMode, setViewMode] = useState<ViewMode>('visual');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');

  // Visual Explorer state
  const [rootSearch, setRootSearch] = useState('');
  const [rootSort, setRootSort] = useState<RootSort>('products');
  const [selectedRootId, setSelectedRootId] = useState<number | null>(null);
  const [subSearch, setSubSearch] = useState('');
  const [subFilter, setSubFilter] = useState<'all' | 'non_empty' | 'other_parts' | 'empty' | 'hidden'>('all');

  // Table view state
  const [tableSearch, setTableSearch] = useState('');
  const [tableStatus, setTableStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [tableBrand, setTableBrand] = useState('');
  const [tableSort, setTableSort] = useState<'products' | 'sort_order' | 'name'>('products');
  const [listPage, setListPage] = useState(1);
  const [listPageSize, setListPageSize] = useState(50);

  // Drawer & deletion state
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [deletionCategory, setDeletionCategory] = useState<Category | null>(null);
  const [deletionTargetId, setDeletionTargetId] = useState('');
  const [togglingId, setTogglingId] = useState<number | null>(null);

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    parent_id: '',
    sort_order: 0,
    is_active: true,
  });

  const { data: categories = [], isLoading, error } = useQuery({
    queryKey: queryKeys.categories.lists(),
    queryFn: () => CategoryService.getAdminCategories(),
    staleTime: 60_000,
    retry: 1,
  });

  const categoriesData: Category[] = Array.isArray(categories) ? categories : [];

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.categories.lists() });
    queryClient.invalidateQueries({ queryKey: queryKeys.categories.tree() });
  };

  const createCategoryMutation = useMutation({
    mutationFn: (data: CategoryCreateRequest) => CategoryService.createCategory(data),
    onSuccess: () => {
      toast.success(t('categories.toast.created', zh ? '分类已创建' : 'Category created!'));
      invalidateAll();
      closeDrawer();
    },
    onError: (err: unknown) => {
      toast.error(getErrorMessage(err, t('categories.toast.createFailed', zh ? '创建分类失败' : 'Failed to create category')));
    },
  });

  const updateCategoryMutation = useMutation({
    mutationFn: (payload: { id: number; data: Partial<CategoryCreateRequest> }) =>
      CategoryService.updateCategory(payload.id, payload.data),
    onSuccess: () => {
      toast.success(t('categories.toast.updated', zh ? '分类已更新' : 'Category updated!'));
      invalidateAll();
      closeDrawer();
    },
    onError: (err: unknown) => {
      toast.error(getErrorMessage(err, t('categories.toast.updateFailed', zh ? '更新分类失败' : 'Failed to update category')));
    },
  });

  const quickToggleMutation = useMutation({
    mutationFn: (payload: { id: number; is_active: boolean }) =>
      CategoryService.updateCategory(payload.id, { is_active: payload.is_active }),
    onMutate: ({ id }) => setTogglingId(id),
    onSuccess: (_data, vars) => {
      toast.success(vars.is_active ? (zh ? '已启用前台展示' : 'Category activated') : (zh ? '已隐藏分类' : 'Category hidden'));
      invalidateAll();
    },
    onError: (err: unknown) => {
      toast.error(getErrorMessage(err, zh ? '状态切换失败' : 'Failed to update status'));
    },
    onSettled: () => setTogglingId(null),
  });

  const deleteCategoryMutation = useMutation({
    mutationFn: (payload: { id: number; replacementId?: number | null }) =>
      CategoryService.reassignAndDeleteCategory(payload.id, payload.replacementId),
    onSuccess: () => {
      toast.success(t('categories.toast.deleted', zh ? '分类已删除' : 'Category deleted!'));
      invalidateAll();
      queryClient.invalidateQueries({ queryKey: queryKeys.products.lists() });
      setDeletionCategory(null);
      setDeletionTargetId('');
    },
    onError: (err: unknown) => {
      toast.error(getErrorMessage(err, t('categories.toast.deleteFailed', zh ? '删除分类失败' : 'Failed to delete category')));
    },
  });

  const deletionImpactQuery = useQuery<CategoryDeletionImpact>({
    queryKey: ['categories', 'deletion-impact', deletionCategory?.id],
    queryFn: () => CategoryService.getDeletionImpact(Number(deletionCategory?.id)),
    enabled: Boolean(deletionCategory?.id),
    retry: 1,
  });

  useEffect(() => {
    const impact = deletionImpactQuery.data;
    if (!impact || deletionTargetId) return;
    if (impact.parent?.id) {
      setDeletionTargetId(String(impact.parent.id));
    } else if (impact.product_count > 0 && impact.replacement_categories[0]?.id) {
      setDeletionTargetId(String(impact.replacement_categories[0].id));
    }
  }, [deletionImpactQuery.data, deletionTargetId]);

  useEffect(() => {
    if (editingCategory) {
      setFormData({
        name: editingCategory.name || '',
        description: editingCategory.description || '',
        parent_id: editingCategory.parent_id ? String(editingCategory.parent_id) : '',
        sort_order: editingCategory.sort_order ?? 0,
        is_active: Boolean(editingCategory.is_active),
      });
    }
  }, [editingCategory]);

  const openCreate = (presetParentId?: number | null) => {
    setEditingCategory(null);
    setFormData({
      name: '',
      description: '',
      parent_id: presetParentId ? String(presetParentId) : '',
      sort_order: 0,
      is_active: true,
    });
    setDrawerOpen(true);
  };

  const openEdit = (category: Category) => {
    setEditingCategory(category);
    setDrawerOpen(true);
  };

  const closeDrawer = () => {
    setDrawerOpen(false);
    setEditingCategory(null);
    setFormData({ name: '', description: '', parent_id: '', sort_order: 0, is_active: true });
  };

  const {
    categoryById,
    childrenByParentId,
    rootNameById,
    descendantsByRootId,
    roots,
    taxonomyStats,
    brandNames,
    pathLabelById,
  } = useMemo(() => {
    const byId = new Map<number, Category>();
    const children = new Map<number, Category[]>();
    for (const c of categoriesData) {
      const id = Number(c.id);
      byId.set(id, c);
      const pid = c.parent_id ? Number(c.parent_id) : 0;
      const arr = children.get(pid);
      if (arr) arr.push(c);
      else children.set(pid, [c]);
    }

    const rName = new Map<number, string>();
    const pLabel = new Map<number, string>();
    const descByRoot = new Map<number, Category[]>();

    let rootCount = 0;
    let otherPartsCount = 0;
    let otherPartsProducts = 0;
    let emptyCount = 0;
    let hiddenCount = 0;

    for (const c of categoriesData) {
      const id = Number(c.id);
      const chain: string[] = [c.name];
      const seen = new Set<number>([id]);
      let curr: Category = c;
      while (curr.parent_id && !seen.has(Number(curr.parent_id))) {
        seen.add(Number(curr.parent_id));
        const p = byId.get(Number(curr.parent_id));
        if (!p) break;
        chain.unshift(p.name);
        curr = p;
      }
      const rootId = Number(curr.id);
      rName.set(id, curr.name || c.name || '');
      pLabel.set(id, chain.join(' / '));

      if (id !== rootId) {
        const dArr = descByRoot.get(rootId);
        if (dArr) dArr.push(c);
        else descByRoot.set(rootId, [c]);
      } else {
        rootCount++;
      }

      const cnt = Number(c.product_count ?? 0);
      if (isOtherPartsName(c.name)) {
        otherPartsCount++;
        otherPartsProducts += cnt;
      }
      if (cnt === 0) emptyCount++;
      if (!c.is_active) hiddenCount++;
    }

    const rootList = children.get(0) || [];
    const brands = rootList
      .map((r) => r.name)
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, zh ? 'zh' : 'en'));

    return {
      categoryById: byId,
      childrenByParentId: children,
      rootNameById: rName,
      descendantsByRootId: descByRoot,
      roots: rootList,
      taxonomyStats: {
        total: categoriesData.length,
        roots: rootCount,
        otherParts: otherPartsCount,
        otherPartsProducts,
        empty: emptyCount,
        hidden: hiddenCount,
      },
      brandNames: brands,
      pathLabelById: pLabel,
    };
  }, [categoriesData, zh]);

  const excludedParentIds = useMemo(() => {
    if (!editingCategory) return undefined;
    const excluded = new Set<number>();
    const stack: number[] = [Number(editingCategory.id)];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (excluded.has(cur)) continue;
      excluded.add(cur);
      const kids = childrenByParentId.get(cur) || [];
      for (const k of kids) stack.push(Number(k.id));
    }
    return excluded;
  }, [editingCategory, childrenByParentId]);

  const filteredRoots = useMemo(() => {
    const q = rootSearch.trim().toLowerCase();
    const list = roots.filter((root) => {
      const rid = Number(root.id);
      const descendants = descendantsByRootId.get(rid) || [];
      const allInBrand = [root, ...descendants];

      if (quickFilter === 'other_parts' && !allInBrand.some((c) => isOtherPartsName(c.name))) return false;
      if (quickFilter === 'empty' && !allInBrand.some((c) => Number(c.product_count ?? 0) === 0)) return false;
      if (quickFilter === 'hidden' && !allInBrand.some((c) => !c.is_active)) return false;

      if (!q) return true;
      return allInBrand.some(
        (c) =>
          c.name?.toLowerCase().includes(q) ||
          c.slug?.toLowerCase().includes(q) ||
          (c.path && String(c.path).toLowerCase().includes(q))
      );
    });

    list.sort((a, b) => {
      if (rootSort === 'products') {
        const diff = Number(b.product_count ?? 0) - Number(a.product_count ?? 0);
        if (diff !== 0) return diff;
      } else if (rootSort === 'children') {
        const ac = (descendantsByRootId.get(Number(a.id)) || []).length;
        const bc = (descendantsByRootId.get(Number(b.id)) || []).length;
        if (bc !== ac) return bc - ac;
      }
      return String(a.name || '').localeCompare(String(b.name || ''), zh ? 'zh' : 'en');
    });
    return list;
  }, [roots, descendantsByRootId, rootSearch, rootSort, quickFilter, zh]);

  const maxRootProducts = useMemo(() => {
    let m = 1;
    for (const r of roots) {
      const cnt = Number(r.product_count ?? 0);
      if (cnt > m) m = cnt;
    }
    return m;
  }, [roots]);

  useEffect(() => {
    if (filteredRoots.length === 0) {
      setSelectedRootId(null);
      return;
    }
    if (!selectedRootId || !filteredRoots.some((r) => Number(r.id) === selectedRootId)) {
      setSelectedRootId(Number(filteredRoots[0].id));
    }
  }, [filteredRoots, selectedRootId]);

  const selectedRoot = useMemo(
    () => (selectedRootId ? categoryById.get(selectedRootId) || null : null),
    [selectedRootId, categoryById]
  );

  const selectedBrandChildren = useMemo(() => {
    if (!selectedRoot) return [];
    const direct = [...(childrenByParentId.get(Number(selectedRoot.id)) || [])];
    direct.sort((a, b) => {
      const diff = Number(b.product_count ?? 0) - Number(a.product_count ?? 0);
      if (diff !== 0) return diff;
      return String(a.name || '').localeCompare(String(b.name || ''), zh ? 'zh' : 'en');
    });
    return direct;
  }, [selectedRoot, childrenByParentId, zh]);

  const visibleBrandChildren = useMemo(() => {
    const q = (subSearch.trim() || rootSearch.trim()).toLowerCase();
    const rootMatchesQuery = Boolean(
      q &&
      selectedRoot &&
      (selectedRoot.name?.toLowerCase().includes(q) || selectedRoot.slug?.toLowerCase().includes(q))
    );

    return selectedBrandChildren.filter((child) => {
      const cnt = Number(child.product_count ?? 0);
      const grandKids = childrenByParentId.get(Number(child.id)) || [];
      if (subFilter === 'non_empty' && cnt === 0) return false;
      if (subFilter === 'empty' && cnt > 0) return false;
      if (subFilter === 'other_parts' && !isOtherPartsName(child.name)) return false;
      if (subFilter === 'hidden' && child.is_active) return false;

      if (!q || (rootMatchesQuery && !subSearch.trim())) return true;
      return (
        child.name?.toLowerCase().includes(q) ||
        child.slug?.toLowerCase().includes(q) ||
        grandKids.some((gk) => gk.name?.toLowerCase().includes(q) || gk.slug?.toLowerCase().includes(q))
      );
    });
  }, [selectedBrandChildren, childrenByParentId, subFilter, subSearch, rootSearch, selectedRoot]);

  const brandDistribution = useMemo(() => {
    if (!selectedRoot) return { total: 0, segments: [] as Array<{ id: number; name: string; count: number; pct: number; isOther: boolean; color: string }> };
    const total = Number(selectedRoot.product_count ?? 0);
    if (total <= 0 || selectedBrandChildren.length === 0) return { total, segments: [] };
    const nonEmpty = selectedBrandChildren.filter((c) => Number(c.product_count ?? 0) > 0);
    const top = nonEmpty.slice(0, 5);
    const restCount = nonEmpty.slice(5).reduce((sum, c) => sum + Number(c.product_count ?? 0), 0);
    const segments = top.map((c, idx) => {
      const count = Number(c.product_count ?? 0);
      const isOther = isOtherPartsName(c.name);
      return {
        id: Number(c.id),
        name: c.name,
        count,
        pct: Math.round((count / total) * 1000) / 10,
        isOther,
        color: isOther ? 'bg-amber-400' : BAR_COLORS[idx % BAR_COLORS.length],
      };
    });
    if (restCount > 0) {
      segments.push({
        id: -1,
        name: zh ? `其余 ${nonEmpty.length - 5} 个子分类` : `${nonEmpty.length - 5} other subcategories`,
        count: restCount,
        pct: Math.round((restCount / total) * 1000) / 10,
        isOther: false,
        color: 'bg-slate-300',
      });
    }
    return { total, segments };
  }, [selectedRoot, selectedBrandChildren, zh]);

  const filteredTableCategories = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    const list = categoriesData.filter((c) => {
      if (tableStatus === 'active' && !c.is_active) return false;
      if (tableStatus === 'inactive' && c.is_active) return false;
      if (tableBrand && (rootNameById.get(Number(c.id)) || '') !== tableBrand) return false;
      const cnt = Number(c.product_count ?? 0);
      if (quickFilter === 'roots' && c.parent_id) return false;
      if (quickFilter === 'other_parts' && !isOtherPartsName(c.name)) return false;
      if (quickFilter === 'empty' && cnt > 0) return false;
      if (quickFilter === 'hidden' && c.is_active) return false;
      if (!q) return true;
      return (
        c.name?.toLowerCase().includes(q) ||
        c.slug?.toLowerCase().includes(q) ||
        c.description?.toLowerCase().includes(q) ||
        (c.path && String(c.path).toLowerCase().includes(q))
      );
    });
    list.sort((a, b) => {
      if (tableSort === 'products') {
        const diff = Number(b.product_count ?? 0) - Number(a.product_count ?? 0);
        if (diff !== 0) return diff;
      } else if (tableSort === 'sort_order') {
        const diff = Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0);
        if (diff !== 0) return diff;
      }
      return String(a.name || '').localeCompare(String(b.name || ''), zh ? 'zh' : 'en');
    });
    return list;
  }, [categoriesData, tableSearch, tableStatus, tableBrand, quickFilter, tableSort, rootNameById, zh]);

  useEffect(() => {
    setListPage(1);
  }, [tableSearch, tableStatus, tableBrand, quickFilter, tableSort]);

  const listTotalPages = Math.max(1, Math.ceil(filteredTableCategories.length / listPageSize));
  const pagedTableCategories = useMemo(() => {
    const start = (listPage - 1) * listPageSize;
    return filteredTableCategories.slice(start, start + listPageSize);
  }, [filteredTableCategories, listPage, listPageSize]);

  const handleQuickFilterClick = (next: QuickFilter) => {
    const resolved = quickFilter === next && next !== 'all' ? 'all' : next;
    setQuickFilter(resolved);
    if (viewMode === 'visual') {
      if (resolved === 'other_parts') setSubFilter('other_parts');
      else if (resolved === 'empty') setSubFilter('empty');
      else if (resolved === 'hidden') setSubFilter('hidden');
      else setSubFilter('all');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      toast.error(t('categories.toast.nameRequired', zh ? '请填写分类名称' : 'Category name is required'));
      return;
    }
    const payload: CategoryCreateRequest = {
      name: formData.name.trim(),
      description: formData.description,
      image_url: editingCategory?.image_url || '',
      parent_id: formData.parent_id ? Number(formData.parent_id) : undefined,
      sort_order: Number(formData.sort_order) || 0,
      is_active: formData.is_active,
    };
    if (editingCategory) {
      updateCategoryMutation.mutate({
        id: Number(editingCategory.id),
        data: { ...payload, parent_id: formData.parent_id ? Number(formData.parent_id) : null },
      });
    } else {
      createCategoryMutation.mutate(payload);
    }
  };

  const handleConfirmDelete = () => {
    if (!deletionCategory) return;
    const impact = deletionImpactQuery.data;
    const needsReplacement = Boolean(impact && impact.product_count > 0);
    const replacementId = deletionTargetId ? Number(deletionTargetId) : null;
    if (needsReplacement && !replacementId) {
      toast.error(zh ? '请先选择一个目标分类接收产品' : 'Select a replacement category for the products first');
      return;
    }
    deleteCategoryMutation.mutate({ id: Number(deletionCategory.id), replacementId });
  };

  const brandStats = useMemo(() => {
    if (!selectedRoot) return { subs: 0, empty: 0, otherPartsCount: 0, otherPartsProducts: 0 };
    const descendants = descendantsByRootId.get(Number(selectedRoot.id)) || [];
    let empty = 0;
    let otherPartsCount = 0;
    let otherPartsProducts = 0;
    for (const d of descendants) {
      const cnt = Number(d.product_count ?? 0);
      if (cnt === 0) empty++;
      if (isOtherPartsName(d.name)) {
        otherPartsCount++;
        otherPartsProducts += cnt;
      }
    }
    return { subs: descendants.length, empty, otherPartsCount, otherPartsProducts };
  }, [selectedRoot, descendantsByRootId]);

  return (
    <AdminLayout>
      <div className="space-y-4">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              {t('categories.title', zh ? '分类管理' : 'Categories')}
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              {zh
                ? '按品牌与产品线可视化浏览、管理层级、快速排查 Other Parts 与空分类'
                : 'Visually browse brands & product lines, manage hierarchy, and audit Other Parts & empty nodes'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('visual')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                  viewMode === 'visual' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Squares2X2Icon className="h-3.5 w-3.5" />
                {zh ? '可视化品牌树' : 'Visual Explorer'}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                  viewMode === 'table' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <TableCellsIcon className="h-3.5 w-3.5" />
                {zh ? '分页列表' : 'Table'}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('drag')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                  viewMode === 'drag' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ArrowsUpDownIcon className="h-3.5 w-3.5" />
                {zh ? '拖拽调层级' : 'Drag & Drop'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => openCreate(null)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white shadow-sm hover:bg-blue-700"
            >
              <PlusIcon className="h-4 w-4" />
              {t('categories.add', zh ? '新增分类' : 'Add Category')}
            </button>
          </div>
        </div>

        {/* Clickable Taxonomy Health Strip */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
          {[
            {
              key: 'all' as QuickFilter,
              label: zh ? '全部分类' : 'Total Categories',
              value: taxonomyStats.total.toLocaleString(),
              sub: zh ? '点击显示全部' : 'Click to show all',
              tone: 'slate',
            },
            {
              key: 'roots' as QuickFilter,
              label: zh ? '顶级品牌' : 'Root Brands',
              value: taxonomyStats.roots.toLocaleString(),
              sub: zh ? '一级品牌节点' : 'Top-level brands',
              tone: 'blue',
            },
            {
              key: 'other_parts' as QuickFilter,
              label: zh ? 'Other Parts 桶' : 'Other Parts Buckets',
              value: taxonomyStats.otherParts.toLocaleString(),
              sub: zh
                ? `含 ${taxonomyStats.otherPartsProducts.toLocaleString()} 个产品`
                : `${taxonomyStats.otherPartsProducts.toLocaleString()} products`,
              tone: taxonomyStats.otherParts > 0 ? 'amber' : 'slate',
            },
            {
              key: 'empty' as QuickFilter,
              label: zh ? '空分类 (0 产品)' : 'Empty (0 Products)',
              value: taxonomyStats.empty.toLocaleString(),
              sub: zh ? '可清理或归并' : 'Candidates to clean',
              tone: 'slate',
            },
            {
              key: 'hidden' as QuickFilter,
              label: zh ? '已隐藏' : 'Hidden',
              value: taxonomyStats.hidden.toLocaleString(),
              sub: zh ? '前台不可见' : 'Inactive on storefront',
              tone: 'slate',
            },
          ].map((item) => {
            const active = quickFilter === item.key;
            const ringClass = active
              ? item.tone === 'amber'
                ? 'border-amber-400 bg-amber-50/70 ring-1 ring-amber-400'
                : 'border-slate-900 bg-slate-50 ring-1 ring-slate-900'
              : 'border-slate-200/80 bg-white hover:border-slate-300';
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleQuickFilterClick(item.key)}
                className={`rounded-xl border px-3.5 py-2.5 text-left transition ${ringClass}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-500">{item.label}</span>
                  {active && <span className="h-1.5 w-1.5 rounded-full bg-slate-900" />}
                </div>
                <div className={`mt-1 text-lg font-semibold tabular-nums ${item.tone === 'amber' ? 'text-amber-700' : 'text-slate-900'}`}>
                  {item.value}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-slate-400">{item.sub}</div>
              </button>
            );
          })}
        </div>

        {/* Sleek Smart Tools Bar (synced with currently selected brand) */}
        <CategoryAIToolsPanel selectedBrandName={selectedRoot?.name} />

        {/* Loading / Error */}
        {isLoading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            {zh ? '正在加载分类树…' : 'Loading taxonomy…'}
          </div>
        ) : error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
            {zh ? '加载分类失败，请刷新重试。' : 'Failed to load categories.'}
          </div>
        ) : viewMode === 'visual' ? (
          /* ================= VISUAL TWO-PANE BRAND EXPLORER ================= */
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left Pane: Brand List */}
            <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-sm lg:col-span-4 xl:col-span-3">
              <div className="space-y-2 border-b border-slate-200 p-3">
                <div className="relative">
                  <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={rootSearch}
                    onChange={(e) => setRootSearch(e.target.value)}
                    placeholder={zh ? '搜索品牌或子分类…' : 'Search brands or subcategories…'}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 py-1.5 pl-8 pr-7 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                  />
                  {rootSearch && (
                    <button
                      type="button"
                      onClick={() => setRootSearch('')}
                      className="absolute right-2 top-1.5 rounded p-0.5 text-slate-400 hover:text-slate-600"
                    >
                      <XMarkIcon className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>{zh ? `${filteredRoots.length} 个品牌` : `${filteredRoots.length} brands`}</span>
                  <div className="inline-flex items-center gap-1">
                    {([
                      ['products', zh ? '产品数' : 'Products'],
                      ['children', zh ? '子类数' : 'Subs'],
                      ['name', 'A-Z'],
                    ] as Array<[RootSort, string]>).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setRootSort(key)}
                        className={`rounded px-1.5 py-0.5 font-medium transition ${
                          rootSort === key
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="max-h-[68vh] divide-y divide-slate-100 overflow-y-auto">
                {filteredRoots.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    {zh ? '没有匹配的品牌' : 'No matching brands'}
                  </div>
                ) : (
                  filteredRoots.map((root) => {
                    const rid = Number(root.id);
                    const isSelected = rid === selectedRootId;
                    const count = Number(root.product_count ?? 0);
                    const childCount = (descendantsByRootId.get(rid) || []).length;
                    const barPct = count > 0 ? Math.max(3, Math.round(Math.pow(count / maxRootProducts, 0.45) * 100)) : 0;
                    const hasOtherParts = (descendantsByRootId.get(rid) || []).some((d) => isOtherPartsName(d.name) && Number(d.product_count ?? 0) > 0);
                    return (
                      <button
                        key={rid}
                        type="button"
                        onClick={() => {
                          setSelectedRootId(rid);
                          setSubSearch('');
                        }}
                        className={`w-full px-3 py-2.5 text-left transition ${
                          isSelected ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className={`truncate text-xs font-medium ${isSelected ? 'text-blue-900' : 'text-slate-900'}`}>
                              {root.name}
                            </span>
                            {!root.is_active && (
                              <span className="shrink-0 rounded bg-slate-200 px-1 py-0.2 text-[10px] text-slate-600">
                                {zh ? '隐' : 'Off'}
                              </span>
                            )}
                            {hasOtherParts && (
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" title="Other Parts" />
                            )}
                          </div>
                          <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-700">
                            {count.toLocaleString()}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${isSelected ? 'bg-blue-600' : 'bg-slate-400/70'}`}
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                          <span className="shrink-0 text-[10px] tabular-nums text-slate-400">
                            {childCount} {zh ? '类' : 'sub'}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Pane: Selected Brand Visual Dashboard */}
            <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-sm lg:col-span-8 xl:col-span-9">
              {!selectedRoot ? (
                <div className="flex flex-1 items-center justify-center p-12 text-sm text-slate-400">
                  {zh ? '请在左侧选择一个品牌查看可视化分类分布' : 'Select a brand on the left to explore its taxonomy'}
                </div>
              ) : (
                <>
                  <div className="border-b border-slate-200 p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-lg font-semibold text-slate-900">{selectedRoot.name}</h2>
                          <button
                            type="button"
                            disabled={togglingId === Number(selectedRoot.id)}
                            onClick={() =>
                              quickToggleMutation.mutate({
                                id: Number(selectedRoot.id),
                                is_active: !selectedRoot.is_active,
                              })
                            }
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                              selectedRoot.is_active
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                                : 'bg-slate-100 text-slate-600 border border-slate-200 hover:bg-slate-200'
                            }`}
                          >
                            {selectedRoot.is_active ? <EyeIcon className="h-3 w-3" /> : <EyeSlashIcon className="h-3 w-3" />}
                            {selectedRoot.is_active ? (zh ? '前台可见' : 'Active') : (zh ? '已隐藏' : 'Hidden')}
                          </button>
                          <span className="font-mono text-[11px] text-slate-400">/{selectedRoot.slug}</span>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span>
                            {zh ? '总产品' : 'Products'}:{' '}
                            <strong className="tabular-nums text-slate-900">
                              {Number(selectedRoot.product_count ?? 0).toLocaleString()}
                            </strong>
                          </span>
                          <span>
                            {zh ? '子分类' : 'Subcategories'}:{' '}
                            <strong className="tabular-nums text-slate-900">{brandStats.subs}</strong>
                          </span>
                          <span>
                            {zh ? '空分类' : 'Empty'}:{' '}
                            <strong className="tabular-nums text-slate-700">{brandStats.empty}</strong>
                          </span>
                          {brandStats.otherPartsProducts > 0 && (
                            <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 border border-amber-200">
                              Other Parts: {brandStats.otherPartsProducts.toLocaleString()}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/admin/products?category=${selectedRoot.id}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <span>{zh ? '查看产品' : 'Products'}</span>
                          <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 text-slate-400" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => openCreate(Number(selectedRoot.id))}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                        >
                          <FolderPlusIcon className="h-3.5 w-3.5" />
                          {zh ? '新增子分类' : 'Add Sub'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(selectedRoot)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                          title={zh ? '编辑品牌分类' : 'Edit'}
                        >
                          <PencilIcon className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => { setDeletionCategory(selectedRoot); setDeletionTargetId(''); }}
                          className="rounded-lg border border-slate-200 p-1.5 text-rose-600 hover:bg-rose-50"
                          title={zh ? '删除品牌分类' : 'Delete'}
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {brandDistribution.segments.length > 0 && (
                      <div className="mt-3.5 space-y-2">
                        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                          {brandDistribution.segments.map((seg) => (
                            <div
                              key={seg.id}
                              style={{ width: `${Math.max(seg.pct, 1.5)}%` }}
                              className={`${seg.color} transition-all`}
                              title={`${seg.name}: ${seg.count.toLocaleString()} (${seg.pct}%)`}
                            />
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                          {brandDistribution.segments.map((seg) => (
                            <span key={seg.id} className="inline-flex items-center gap-1.5">
                              <span className={`h-2 w-2 rounded-full ${seg.color}`} />
                              <span className="max-w-[160px] truncate">{seg.name}</span>
                              <span className="tabular-nums text-slate-400">{seg.pct}%</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Subcategory Filter Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1">
                      {([
                        ['all', zh ? `全部 (${selectedBrandChildren.length})` : `All (${selectedBrandChildren.length})`],
                        ['non_empty', zh ? '有产品' : 'Has Products'],
                        ['other_parts', 'Other Parts'],
                        ['empty', zh ? '空分类' : 'Empty'],
                        ['hidden', zh ? '已隐藏' : 'Hidden'],
                      ] as Array<[typeof subFilter, string]>).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setSubFilter(k)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                            subFilter === k
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="relative w-full sm:w-52">
                      <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 top-1.5 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        value={subSearch}
                        onChange={(e) => setSubSearch(e.target.value)}
                        placeholder={zh ? '筛选当前品牌子分类…' : 'Filter subcategories…'}
                        className="w-full rounded-md border border-slate-200 bg-white py-1 pl-7 pr-2.5 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Subcategory Rows */}
                  <div className="max-h-[54vh] divide-y divide-slate-100 overflow-y-auto">
                    {visibleBrandChildren.length === 0 ? (
                      <div className="p-10 text-center">
                        <TagIcon className="mx-auto h-8 w-8 text-slate-300" />
                        <p className="mt-2 text-xs text-slate-500">
                          {selectedBrandChildren.length === 0
                            ? (zh ? '该品牌下暂无子分类，点击右上角「新增子分类」添加。' : 'No subcategories under this brand yet.')
                            : (zh ? '当前筛选条件下没有匹配的子分类。' : 'No subcategories match the current filter.')}
                        </p>
                      </div>
                    ) : (
                      visibleBrandChildren.map((sub) => {
                        const subId = Number(sub.id);
                        const count = Number(sub.product_count ?? 0);
                        const rootTotal = Math.max(1, Number(selectedRoot.product_count ?? 0));
                        const pct = count > 0 ? Math.round((count / rootTotal) * 1000) / 10 : 0;
                        const isOther = isOtherPartsName(sub.name);
                        const grandKids = childrenByParentId.get(subId) || [];
                        return (
                          <div key={subId} className="group px-4 py-3 hover:bg-slate-50/70 transition">
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-medium text-slate-900">{sub.name}</span>
                                  {isOther && (
                                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                      Other Parts
                                    </span>
                                  )}
                                  {!sub.is_active && (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                      {zh ? '已隐藏' : 'Hidden'}
                                    </span>
                                  )}
                                  <span className="font-mono text-[11px] text-slate-400">/{sub.slug}</span>
                                </div>

                                <div className="mt-1.5 flex items-center gap-2.5">
                                  <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-slate-100">
                                    <div
                                      className={`h-full rounded-full ${
                                        isOther ? 'bg-amber-400' : count === 0 ? 'bg-slate-200' : 'bg-blue-500'
                                      }`}
                                      style={{ width: `${count > 0 ? Math.max(2, pct) : 0}%` }}
                                    />
                                  </div>
                                  <span className="text-[11px] tabular-nums text-slate-500">{pct}%</span>
                                </div>

                                {grandKids.length > 0 && (
                                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                    {grandKids.map((gk) => (
                                      <button
                                        key={gk.id}
                                        type="button"
                                        onClick={() => openEdit(gk)}
                                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 hover:border-blue-300 hover:bg-blue-50/50"
                                      >
                                        <span>{gk.name}</span>
                                        <span className="tabular-nums text-slate-400">
                                          {Number(gk.product_count ?? 0).toLocaleString()}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>

                              <div className="flex shrink-0 items-center gap-2">
                                <Link
                                  href={`/admin/products?category=${subId}`}
                                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold tabular-nums transition ${
                                    count > 0
                                      ? 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                                      : 'bg-slate-100 text-slate-400 hover:bg-slate-200'
                                  }`}
                                >
                                  {count.toLocaleString()}
                                  <ArrowTopRightOnSquareIcon className="h-3 w-3 opacity-60" />
                                </Link>

                                <button
                                  type="button"
                                  disabled={togglingId === subId}
                                  onClick={() => quickToggleMutation.mutate({ id: subId, is_active: !sub.is_active })}
                                  className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                                    sub.is_active
                                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-100'
                                      : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100'
                                  }`}
                                >
                                  {sub.is_active ? (zh ? '显示' : 'On') : (zh ? '隐藏' : 'Off')}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => openCreate(subId)}
                                  className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                  title={zh ? '添加下级分类' : 'Add child'}
                                >
                                  <FolderPlusIcon className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEdit(sub)}
                                  className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-blue-600"
                                  title={zh ? '编辑' : 'Edit'}
                                >
                                  <PencilIcon className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setDeletionCategory(sub); setDeletionTargetId(''); }}
                                  className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                  title={zh ? '删除' : 'Delete'}
                                >
                                  <TrashIcon className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        ) : viewMode === 'table' ? (
          /* ================= PAGINATED TABLE VIEW (50/PAGE) ================= */
          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-sm">
            <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-200 p-3.5">
              <div className="relative min-w-[200px] flex-1">
                <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  placeholder={zh ? '搜索分类名称、路径或描述…' : 'Search name, path, or description…'}
                  className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              <select
                value={tableBrand}
                onChange={(e) => setTableBrand(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="">{zh ? '全部品牌' : 'All Brands'}</option>
                {brandNames.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>

              <select
                value={tableStatus}
                onChange={(e) => setTableStatus(e.target.value as 'all' | 'active' | 'inactive')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">{zh ? '全部状态' : 'All Status'}</option>
                <option value="active">{zh ? '前台可见' : 'Active'}</option>
                <option value="inactive">{zh ? '已隐藏' : 'Hidden'}</option>
              </select>

              <select
                value={tableSort}
                onChange={(e) => setTableSort(e.target.value as 'products' | 'sort_order' | 'name')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="products">{zh ? '按产品数降序' : 'Most Products'}</option>
                <option value="name">{zh ? '按名称 A-Z' : 'Name A-Z'}</option>
                <option value="sort_order">{zh ? '按排序值' : 'Sort Order'}</option>
              </select>

              <select
                value={listPageSize}
                onChange={(e) => { setListPageSize(Number(e.target.value)); setListPage(1); }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value={50}>{zh ? '50 / 页' : '50 / page'}</option>
                <option value={100}>{zh ? '100 / 页' : '100 / page'}</option>
                <option value={200}>{zh ? '200 / 页' : '200 / page'}</option>
              </select>

              <span className="ml-auto text-xs text-slate-500 tabular-nums">
                {zh ? `共 ${filteredTableCategories.length.toLocaleString()} 个分类` : `${filteredTableCategories.length.toLocaleString()} categories`}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">{zh ? '分类名称 / 层级路径' : 'Category / Path'}</th>
                    <th className="px-4 py-2.5 font-medium text-right">{zh ? '产品数' : 'Products'}</th>
                    <th className="px-4 py-2.5 font-medium">{zh ? '状态' : 'Status'}</th>
                    <th className="px-4 py-2.5 font-medium text-right">{zh ? '操作' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedTableCategories.map((cat) => {
                    const id = Number(cat.id);
                    const count = Number(cat.product_count ?? 0);
                    return (
                      <tr key={id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-slate-900">{cat.name}</span>
                            {!cat.parent_id && (
                              <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                                {zh ? '品牌' : 'Root'}
                              </span>
                            )}
                            {isOtherPartsName(cat.name) && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                Other Parts
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400">
                            {pathLabelById.get(id) || cat.name}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <Link
                            href={`/admin/products?category=${id}`}
                            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-semibold tabular-nums ${
                              count > 0 ? 'bg-blue-50 text-blue-700 hover:bg-blue-100' : 'text-slate-400'
                            }`}
                          >
                            {count.toLocaleString()}
                          </Link>
                        </td>
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            disabled={togglingId === id}
                            onClick={() => quickToggleMutation.mutate({ id, is_active: !cat.is_active })}
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              cat.is_active
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-slate-100 text-slate-500 border border-slate-200'
                            }`}
                          >
                            {cat.is_active ? (zh ? '显示' : 'Active') : (zh ? '隐藏' : 'Hidden')}
                          </button>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openCreate(id)}
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              title={zh ? '新增子分类' : 'Add child'}
                            >
                              <FolderPlusIcon className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEdit(cat)}
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-blue-600"
                              title={zh ? '编辑' : 'Edit'}
                            >
                              <PencilIcon className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => { setDeletionCategory(cat); setDeletionTargetId(''); }}
                              className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title={zh ? '删除' : 'Delete'}
                            >
                              <TrashIcon className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {listTotalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600">
                <span className="tabular-nums">
                  {zh ? `第 ${listPage} / ${listTotalPages} 页` : `Page ${listPage} of ${listTotalPages}`}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={listPage <= 1}
                    onClick={() => setListPage((p) => Math.max(1, p - 1))}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 hover:bg-slate-100 disabled:opacity-40"
                  >
                    {zh ? '上一页' : 'Prev'}
                  </button>
                  <button
                    type="button"
                    disabled={listPage >= listTotalPages}
                    onClick={() => setListPage((p) => Math.min(listTotalPages, p + 1))}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 hover:bg-slate-100 disabled:opacity-40"
                  >
                    {zh ? '下一页' : 'Next'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* ================= LAZY DRAG & DROP EDITOR ================= */
          <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm">
            <CategoryHierarchyEditor categories={categoriesData} onUpdated={invalidateAll} />
          </div>
        )}

        {/* Create / Edit Slide-over Drawer */}
        {drawerOpen && (
          <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
            <div className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <h3 className="text-base font-semibold text-slate-900">
                  {editingCategory
                    ? (zh ? '编辑分类' : 'Edit Category')
                    : (zh ? '新增分类' : 'Add Category')}
                </h3>
                <button type="button" onClick={closeDrawer} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
                  <XMarkIcon className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSubmit} className="flex flex-1 flex-col justify-between overflow-y-auto p-5">
                <div className="space-y-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      {zh ? '分类名称 *' : 'Category Name *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={formData.name}
                      onChange={(e) => setFormData((f) => ({ ...f, name: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                      placeholder={zh ? '例如：Servo Drives' : 'e.g. Servo Drives'}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      {zh ? '父级分类（留空为顶级品牌）' : 'Parent Category (blank = Root Brand)'}
                    </label>
                    <CategoryCombobox
                      categories={categoriesData}
                      value={formData.parent_id}
                      onChange={(id) => setFormData((f) => ({ ...f, parent_id: id ? String(id) : '' }))}
                      allowEmpty
                      emptyLabel={zh ? '（顶级分类 / 品牌）' : '(Root category / brand)'}
                      excludeIds={excludedParentIds}
                      showCount
                      showSelectedHint={false}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      {zh ? '分类描述（用于分类页 SEO）' : 'Description (SEO copy)'}
                    </label>
                    <textarea
                      rows={4}
                      value={formData.description}
                      onChange={(e) => setFormData((f) => ({ ...f, description: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                      placeholder={zh ? '简述该分类覆盖的品牌与产品系列…' : 'Describe this category for storefront SEO…'}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        {zh ? '排序权重' : 'Sort Order'}
                      </label>
                      <input
                        type="number"
                        value={formData.sort_order}
                        onChange={(e) => setFormData((f) => ({ ...f, sort_order: Number(e.target.value) || 0 }))}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={formData.is_active}
                          onChange={(e) => setFormData((f) => ({ ...f, is_active: e.target.checked }))}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        {zh ? '前台可见' : 'Active on storefront'}
                      </label>
                    </div>
                  </div>
                </div>

                <div className="mt-6 flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                  <button
                    type="button"
                    onClick={closeDrawer}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {zh ? '取消' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={createCategoryMutation.isPending || updateCategoryMutation.isPending}
                    className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {editingCategory ? (zh ? '保存更改' : 'Save Changes') : (zh ? '创建分类' : 'Create Category')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Safe Delete & Reassign Modal */}
        {deletionCategory && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-lg overflow-hidden rounded-xl bg-white shadow-2xl">
              <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600">
                  <ExclamationTriangleIcon className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {zh ? `删除分类「${deletionCategory.name}」` : `Delete "${deletionCategory.name}"`}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {zh ? '检查关联产品与子分类后再安全移除' : 'Review products and subcategories before deleting'}
                  </p>
                </div>
              </div>

              <div className="space-y-3 p-5 text-xs text-slate-700">
                {deletionImpactQuery.isLoading ? (
                  <p className="text-slate-500">{zh ? '正在检查影响范围…' : 'Checking deletion impact…'}</p>
                ) : deletionImpactQuery.data ? (
                  <>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                      <div>
                        {zh ? '关联产品数：' : 'Products: '}
                        <strong className="text-slate-900">{deletionImpactQuery.data.product_count.toLocaleString()}</strong>
                      </div>
                      <div>
                        {zh ? '下级子分类数：' : 'Subcategories: '}
                        <strong className="text-slate-900">{deletionImpactQuery.data.descendant_count}</strong>
                      </div>
                    </div>

                    {deletionImpactQuery.data.product_count > 0 && (
                      <div>
                        <label className="mb-1 block font-medium text-slate-700">
                          {zh ? '将产品转移至目标分类 *' : 'Reassign products to *'}
                        </label>
                        <select
                          value={deletionTargetId}
                          onChange={(e) => setDeletionTargetId(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-500 focus:outline-none"
                        >
                          <option value="">{zh ? '请选择目标分类…' : 'Select replacement…'}</option>
                          {deletionImpactQuery.data.parent && (
                            <option value={String(deletionImpactQuery.data.parent.id)}>
                              {zh ? `父分类：${deletionImpactQuery.data.parent.name}` : `Parent: ${deletionImpactQuery.data.parent.name}`}
                            </option>
                          )}
                          {deletionImpactQuery.data.replacement_categories.map((rc) => (
                            <option key={rc.id} value={String(rc.id)}>
                              {rc.name} ({rc.product_count ?? 0})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </>
                ) : null}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
                <button
                  type="button"
                  onClick={() => { setDeletionCategory(null); setDeletionTargetId(''); }}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  {zh ? '取消' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={deleteCategoryMutation.isPending || deletionImpactQuery.isLoading}
                  onClick={handleConfirmDelete}
                  className="rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {deleteCategoryMutation.isPending ? (zh ? '删除中…' : 'Deleting…') : (zh ? '确认删除' : 'Confirm Delete')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
