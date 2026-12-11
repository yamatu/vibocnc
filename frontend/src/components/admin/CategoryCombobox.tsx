'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDownIcon, XMarkIcon } from '@heroicons/react/24/outline';

import type { Category } from '@/types';
import { useAdminI18n } from '@/lib/admin-i18n';

export type CategoryLike = Pick<Category, 'id' | 'name' | 'slug' | 'path' | 'description'> & {
	product_count?: number;
	parent_id?: number | null;
	is_active?: boolean;
};

type IndexedCategory = {
	category: CategoryLike;
	label: string;
	nameNorm: string;
	slugNorm: string;
	pathNorm: string;
	labelNorm: string;
	searchable: string;
	compactSearchable: string;
	index: number;
};

const MAX_RENDERED_OPTIONS = 60;

function categoryLabel(c: CategoryLike): string {
	return (c.path && String(c.path).trim()) || c.name;
}

function normalizeSearchText(value: unknown): string {
	return String(value || '')
		.normalize('NFKC')
		.toLocaleLowerCase()
		.replace(/[>›»/\\|_.:：()[\]{}-]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

function scoreIndexed(item: IndexedCategory, query: string, compactQuery: string, tokens: string[]): number {
	if (!query) return 1;
	if (item.nameNorm === query || item.slugNorm === query || item.pathNorm === query) return 1000;
	if (item.nameNorm.startsWith(query) || item.labelNorm.startsWith(query)) return 800;
	if (item.searchable.includes(query)) return 600;
	if (compactQuery && item.compactSearchable.includes(compactQuery)) return 500;

	if (tokens.length > 0 && tokens.every((token) => item.searchable.includes(token) || item.compactSearchable.includes(token))) {
		return 350;
	}
	return 0;
}

export default function CategoryCombobox(props: {
	categories: CategoryLike[];
	value?: number | string | null;
	onChange: (categoryId: number) => void;
	placeholder?: string;
	className?: string;
	allowEmpty?: boolean;
	emptyLabel?: string;
	excludeIds?: Set<number>;
	showCount?: boolean;
	showSelectedHint?: boolean;
	compact?: boolean;
}) {
	const {
		categories,
		value,
		onChange,
		placeholder,
		className,
		allowEmpty = false,
		emptyLabel,
		excludeIds,
		showCount = false,
		showSelectedHint = true,
		compact = false,
	} = props;
	const { locale, t } = useAdminI18n();

	const rootRef = useRef<HTMLDivElement | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);

	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState('');
	const [activeIndex, setActiveIndex] = useState(0);

	const selectedId = value == null || value === '' ? 0 : Number(value);

	const indexed = useMemo<IndexedCategory[]>(() => {
		if (!Array.isArray(categories)) return [];
		const out: IndexedCategory[] = [];
		for (let i = 0; i < categories.length; i++) {
			const c = categories[i];
			if (excludeIds && excludeIds.has(Number(c.id))) continue;
			const label = categoryLabel(c);
			const nameNorm = normalizeSearchText(c.name);
			const slugNorm = normalizeSearchText(c.slug);
			const pathNorm = normalizeSearchText(c.path);
			const labelNorm = normalizeSearchText(label);
			const searchable = `${nameNorm} ${slugNorm} ${pathNorm} ${labelNorm}`;
			out.push({
				category: c,
				label,
				nameNorm,
				slugNorm,
				pathNorm,
				labelNorm,
				searchable,
				compactSearchable: searchable.replace(/\s/g, ''),
				index: i,
			});
		}
		return out;
	}, [categories, excludeIds]);

	const selected = useMemo(() => {
		if (!selectedId || !Array.isArray(categories)) return undefined;
		return categories.find((c) => Number(c.id) === selectedId);
	}, [categories, selectedId]);

	useEffect(() => {
		if (!open) {
			setQuery(selected ? categoryLabel(selected) : '');
		}
	}, [open, selected]);

	const normalizedQuery = useMemo(() => normalizeSearchText(query), [query]);

	const { matches, totalMatches } = useMemo(() => {
		if (!normalizedQuery) {
			const base = showCount
				? [...indexed].sort((a, b) => Number(b.category.product_count ?? 0) - Number(a.category.product_count ?? 0) || a.index - b.index)
				: indexed;
			return {
				matches: base.slice(0, MAX_RENDERED_OPTIONS).map((x) => x.category),
				totalMatches: base.length,
			};
		}
		const compactQuery = normalizedQuery.replace(/\s/g, '');
		const tokens = normalizedQuery.split(' ').filter(Boolean);
		const scored: Array<{ category: CategoryLike; score: number; count: number; index: number }> = [];
		for (let i = 0; i < indexed.length; i++) {
			const item = indexed[i];
			const score = scoreIndexed(item, normalizedQuery, compactQuery, tokens);
			if (score > 0) {
				scored.push({
					category: item.category,
					score,
					count: Number(item.category.product_count ?? 0),
					index: item.index,
				});
			}
		}
		scored.sort((a, b) => b.score - a.score || b.count - a.count || a.index - b.index);
		return {
			matches: scored.slice(0, MAX_RENDERED_OPTIONS).map((x) => x.category),
			totalMatches: scored.length,
		};
	}, [indexed, normalizedQuery, showCount]);

	useEffect(() => {
		if (!open) return;
		setActiveIndex(0);
	}, [normalizedQuery, open]);

	useEffect(() => {
		const onDocPointerDown = (e: MouseEvent) => {
			const root = rootRef.current;
			if (!root) return;
			if (root.contains(e.target as Node)) return;
			setOpen(false);
		};
		document.addEventListener('mousedown', onDocPointerDown);
		return () => document.removeEventListener('mousedown', onDocPointerDown);
	}, []);

	const selectCategory = (cat: CategoryLike | null) => {
		if (!cat) {
			onChange(0);
			setQuery('');
			setOpen(false);
			return;
		}
		onChange(Number(cat.id));
		setQuery(categoryLabel(cat));
		setOpen(false);
	};

	const resolvedEmptyLabel =
		emptyLabel || (locale === 'zh' ? '全部分类' : 'All Categories');
	const resolvedPlaceholder =
		placeholder ||
		(allowEmpty
			? resolvedEmptyLabel
			: t('categories.combobox.placeholder', locale === 'zh' ? '输入关键词搜索分类' : 'Type to search categories'));

	const optionCount = (allowEmpty ? 1 : 0) + matches.length;

	return (
		<div ref={rootRef} className={className}>
			<div className="relative">
				<input
					ref={inputRef}
					type="text"
					value={query}
					onFocus={(e) => {
						setOpen(true);
						if (selected) {
							e.currentTarget.select();
						}
					}}
					onChange={(e) => {
						const next = e.target.value;
						setQuery(next);
						setOpen(true);
						if (allowEmpty && next.trim() === '' && selectedId !== 0) {
							onChange(0);
						}
					}}
					onKeyDown={(e) => {
						if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
							setOpen(true);
							return;
						}
						if (e.key === 'Escape') {
							setOpen(false);
							return;
						}
						if (!open) return;
						if (e.key === 'ArrowDown') {
							e.preventDefault();
							setActiveIndex((i) => Math.min(i + 1, Math.max(0, optionCount - 1)));
							return;
						}
						if (e.key === 'ArrowUp') {
							e.preventDefault();
							setActiveIndex((i) => Math.max(0, i - 1));
							return;
						}
						if (e.key === 'Enter') {
							e.preventDefault();
							if (allowEmpty && activeIndex === 0) {
								selectCategory(null);
								return;
							}
							const matchIdx = allowEmpty ? activeIndex - 1 : activeIndex;
							const hit = matches[matchIdx];
							if (hit) selectCategory(hit);
						}
					}}
					className={
						'block w-full rounded-md border border-gray-300 bg-white pr-14 text-sm text-gray-900 placeholder-gray-400 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 ' +
						(compact ? 'px-3 py-2' : 'px-3 py-2')
					}
					placeholder={resolvedPlaceholder}
					autoComplete="off"
				/>

				<div className="absolute inset-y-0 right-0 flex items-center pr-2 gap-0.5">
					{allowEmpty && (selectedId > 0 || query) && (
						<button
							type="button"
							onMouseDown={(e) => {
								e.preventDefault();
								selectCategory(null);
								inputRef.current?.focus();
							}}
							className="rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
							title={locale === 'zh' ? '清除分类' : 'Clear category'}
						>
							<XMarkIcon className="h-4 w-4" />
						</button>
					)}
					<button
						type="button"
						tabIndex={-1}
						onMouseDown={(e) => {
							e.preventDefault();
							setOpen((prev) => !prev);
							if (!open) inputRef.current?.focus();
						}}
						className="rounded p-0.5 text-gray-400 hover:text-gray-600"
						aria-label={locale === 'zh' ? '展开分类列表' : 'Toggle category list'}
					>
						<ChevronDownIcon className={'h-4 w-4 transition-transform ' + (open ? 'rotate-180' : '')} />
					</button>
				</div>

				{open ? (
					<div className="absolute z-50 mt-1 w-full min-w-[260px] rounded-lg border border-gray-200 bg-white shadow-xl">
						<div className="max-h-72 overflow-auto py-1">
							{allowEmpty && (
								<div
									role="option"
									aria-selected={selectedId === 0}
									onMouseEnter={() => setActiveIndex(0)}
									onMouseDown={(e) => {
										e.preventDefault();
										selectCategory(null);
									}}
									className={
										'flex cursor-pointer items-center justify-between px-3 py-2 text-sm ' +
										(activeIndex === 0 ? 'bg-blue-50 text-blue-900' : 'text-gray-700')
									}
								>
									<span className={selectedId === 0 ? 'font-semibold' : 'font-normal'}>{resolvedEmptyLabel}</span>
									<span className="text-[11px] text-gray-400">
										{indexed.length.toLocaleString()}
									</span>
								</div>
							)}
							{matches.length === 0 ? (
								<div className="px-3 py-3 text-center text-xs text-gray-500">
									{t(
										'categories.combobox.noMatch',
										locale === 'zh' ? '没有匹配的分类："{query}"' : 'No categories match "{query}"',
										{ query }
									)}
								</div>
							) : (
								matches.map((c, idx) => {
									const rowIdx = allowEmpty ? idx + 1 : idx;
									const isActive = rowIdx === activeIndex;
									const isSelected = Boolean(selectedId && Number(c.id) === selectedId);
									const count = Number(c.product_count ?? 0);
									return (
										<div
											key={c.id}
											role="option"
											aria-selected={isSelected}
											onMouseEnter={() => setActiveIndex(rowIdx)}
											onMouseDown={(e) => {
												e.preventDefault();
												selectCategory(c);
											}}
											className={
												'flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-sm ' +
												(isActive ? 'bg-blue-50 text-gray-900' : 'text-gray-700')
											}
										>
											<span className={'truncate ' + (isSelected ? 'font-semibold text-blue-700' : 'font-normal')}>
												{categoryLabel(c)}
											</span>
											{showCount && (
												<span className="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[11px] tabular-nums text-gray-600">
													{count.toLocaleString()}
												</span>
											)}
										</div>
									);
								})
							)}
						</div>
						{totalMatches > MAX_RENDERED_OPTIONS && (
							<div className="border-t border-gray-100 bg-gray-50 px-3 py-1.5 text-[11px] text-gray-500">
								{locale === 'zh'
									? `显示前 ${MAX_RENDERED_OPTIONS} 项（共 ${totalMatches.toLocaleString()} 个匹配），输入关键词快速定位`
									: `Showing first ${MAX_RENDERED_OPTIONS} of ${totalMatches.toLocaleString()} — type to narrow down`}
							</div>
						)}
					</div>
				) : null}
			</div>
			{showSelectedHint && selected ? (
				<p className="mt-1 text-xs text-gray-500">
					{t('common.selected', locale === 'zh' ? '已选择' : 'Selected')}: {categoryLabel(selected)}
				</p>
			) : null}
		</div>
	);
}
