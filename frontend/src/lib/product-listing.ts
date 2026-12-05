export const PRODUCT_PAGE_SIZES = [12, 24, 36, 48, 96] as const;
export type ProductPageSize = (typeof PRODUCT_PAGE_SIZES)[number];
export const DEFAULT_PRODUCT_PAGE_SIZE = 12;
type ListingParams = Record<string, string | string[] | undefined>;

export function normalizeProductPageSize(value: unknown): ProductPageSize {
  const size = Number(Array.isArray(value) ? value[0] : value);
  return PRODUCT_PAGE_SIZES.find((option) => option === size) ?? DEFAULT_PRODUCT_PAGE_SIZE;
}

export function buildProductListingPath(params: ListingParams, updates: Record<string, string | number | undefined> = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first) query.set(key, first);
  }
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined || value === '') query.delete(key);
    else query.set(key, String(value));
  }
  const pageSize = normalizeProductPageSize(query.get('page_size'));
  if (pageSize === DEFAULT_PRODUCT_PAGE_SIZE) query.delete('page_size');
  else query.set('page_size', String(pageSize));
  if (query.get('page') === '1') query.delete('page');
  return `/products${query.size ? `?${query.toString()}` : ''}`;
}

export const PRODUCT_SORT_OPTIONS: Record<string, { sort_by: 'name' | 'price' | 'created_at' | 'stock_quantity' | 'is_featured'; sort_dir: 'asc' | 'desc' }> = {
  name: { sort_by: 'name', sort_dir: 'asc' },
  name_desc: { sort_by: 'name', sort_dir: 'desc' },
  price_asc: { sort_by: 'price', sort_dir: 'asc' },
  price_desc: { sort_by: 'price', sort_dir: 'desc' },
  created_at: { sort_by: 'created_at', sort_dir: 'desc' },
  stock_desc: { sort_by: 'stock_quantity', sort_dir: 'desc' },
  featured: { sort_by: 'is_featured', sort_dir: 'desc' },
};

export function resolveProductSort(params: ListingParams): string {
  const column = Array.isArray(params.sort_by) ? params.sort_by[0] : params.sort_by;
  const direction = Array.isArray(params.sort_dir) ? params.sort_dir[0] : params.sort_dir;
  return Object.entries(PRODUCT_SORT_OPTIONS).find(([, option]) => option.sort_by === column && option.sort_dir === direction)?.[0] ?? 'name';
}

export function normalizeProductPage(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const page = Number(raw ?? 1);
  return Number.isSafeInteger(page) && page > 0 && page <= 1000000 ? page : 1;
}

export function normalizeProductPrice(value: unknown): number | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined || raw === null || raw === '') return undefined;
  const price = Number(raw);
  return Number.isFinite(price) && price >= 0 ? price : undefined;
}
