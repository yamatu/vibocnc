import { apiClient } from '@/lib/api';
import { APIResponse } from '@/types';
import type { ShieldTrustStatus } from '@/services/bot-shield.service';

// ---------------------------------------------------------------------------
// Legacy V1 Types (preserved for historical server/bot logs)
// ---------------------------------------------------------------------------

export interface AnalyticsOverview {
  total_visitors: number;
  unique_ips: number;
  total_bots: number;
  bot_percentage: number;
  top_country: string;
  top_country_count: number;
}

export interface VisitorLog {
  id: number;
  ip_address: string;
  country: string;
  country_code: string;
  region: string;
  city: string;
  latitude: number;
  longitude: number;
  path: string;
  method: string;
  status_code: number;
  user_agent: string;
  is_bot: boolean;
  bot_name: string;
  referer: string;
  created_at: string;
}

export interface VisitorListResponse {
  data: VisitorLog[];
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
}

export interface CountryData {
  country: string;
  country_code: string;
  count: number;
}

export interface PageData {
  path: string;
  count: number;
}

export interface TrendData {
  date: string;
  total: number;
  unique_ips: number;
  bots: number;
}

export interface AnalyticsSettings {
  id: number;
  retention_days: number;
  auto_cleanup_enabled: boolean;
  tracking_enabled: boolean;
  tracking_code_enabled: boolean;
  tracking_code: string;
  exclude_admin: boolean;
  excluded_ips: string;
  last_cleanup_at: string | null;
  created_at: string;
  updated_at: string;
  your_ip?: string;
}

export interface AnalyticsFilters {
  start?: string;
  end?: string;
  country?: string;
  is_bot?: string;
  ip?: string;
  page?: number;
  page_size?: number;
  limit?: number;
}

export interface CountryVisitorRow {
  ip_address: string;
  city: string;
  region: string;
  visit_count: number;
  last_visit: string;
}

export interface CountryVisitorsResponse {
  country: string;
  data: CountryVisitorRow[];
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
}

export interface ProductSKUData {
  sku: string;
  path: string;
  count: number;
  unique_ips: number;
  top_country: string;
}

export interface SKUHit {
  sku: string;
  path: string;
  count: number;
}

export interface CountrySKUData {
  country_code: string;
  country: string;
  total_views: number;
  top_skus: SKUHit[];
}

// ---------------------------------------------------------------------------
// Analytics V2 Types (Real Browser Sessions, Funnel, Realtime, Breakdowns)
// ---------------------------------------------------------------------------

export type V2FilterKey =
  | 'channel'
  | 'referrer'
  | 'utm_source'
  | 'utm_medium'
  | 'utm_campaign'
  | 'country'
  | 'region'
  | 'city'
  | 'device'
  | 'browser'
  | 'os'
  | 'language'
  | 'entry'
  | 'exit'
  | 'visitor_type'
  | 'page';

export type V2BreakdownDim = V2FilterKey | 'product';

export type V2DimensionFilters = Partial<Record<V2FilterKey, string>>;

export interface V2BaseQuery {
  from: string; // RFC3339 UTC
  to: string; // RFC3339 UTC
  tz: number; // minutes east of UTC (e.g. +480 for UTC+8)
  bots?: boolean;
  filters?: V2DimensionFilters;
}

export interface V2Metrics {
  visitors: number;
  visits: number;
  pageviews: number;
  views_per_visit: number;
  bounce_rate: number;
  avg_duration: number;
  new_visitor_rate: number;
  product_visits: number;
  cart_visits: number;
  checkout_visits: number;
  purchase_visits: number;
  conversion_rate: number;
  cart_rate: number;
  orders: number;
  revenue: number;
}

export interface V2SummaryResponse {
  current: V2Metrics;
  previous: V2Metrics;
  orders_available: boolean;
  tracking_since: string | null;
  legacy_visitor_logs_count?: number;
  exclude_admin?: boolean;
  tracking_enabled?: boolean;
  bot_sessions?: number;
  bot_visitors?: number;
}

export interface V2SeriesPoint {
  bucket: string;
  visitors: number;
  visits: number;
  pageviews: number;
  bounce_rate: number;
  avg_duration: number;
}

export interface V2TimeseriesResponse {
  interval: 'hour' | 'day';
  current: V2SeriesPoint[];
  previous: V2SeriesPoint[];
}

export interface V2BreakdownRow {
  key: string;
  label2: string;
  visitors: number;
  visits: number;
  pageviews: number;
  bounce_rate: number;
  avg_duration: number;
  avg_time: number;
  avg_scroll: number;
  carts: number;
  purchases: number;
  product_id?: number;
  product_name?: string;
  product_sku?: string;
  product_slug?: string;
  product_image?: string;
  product_price?: number;
  adds?: number;
}

export interface V2RealtimeMinute {
  minutes_ago: number;
  pageviews: number;
  visitors: number;
}

export interface V2RealtimeKV {
  key: string;
  label2: string;
  visitors: number;
}

export interface V2RealtimeFeedItem {
  created_at: string;
  type: 'pageview' | 'event';
  name: string;
  path: string;
  title: string;
  value: number;
  session_id: string;
  country_code: string;
  city: string;
  device: string;
  browser: string;
  os: string;
  channel: string;
  referrer_host: string;
  is_new_visitor: boolean;
}

export interface V2RealtimeActiveSession {
  session_id: string;
  ip_address?: string;
  country_code: string;
  country: string;
  city: string;
  device: string;
  browser: string;
  os: string;
  channel: string;
  referrer_host: string;
  exit_path: string;
  pageviews: number;
  events: number;
  is_new_visitor: boolean;
  customer_email: string;
  started_at: string;
  last_seen_at: string;
  shield_status?: ShieldTrustStatus;
  inferred_keyword?: string;
  keyword_basis?: V2KeywordBasis;
  keyword_confidence?: 'high' | 'medium' | 'low';
}

export interface V2RealtimeResponse {
  online: number;
  server_time: string;
  minutes: V2RealtimeMinute[];
  top_pages: V2RealtimeKV[];
  top_sources: V2RealtimeKV[];
  top_countries: V2RealtimeKV[];
  feed: V2RealtimeFeedItem[];
  active_sessions?: V2RealtimeActiveSession[];
}

export interface V2HeatmapCell {
  day: number; // 0=Mon .. 6=Sun
  hour: number; // 0..23
  visits: number;
  visitors: number;
}

export interface V2HeatmapResponse {
  cells: V2HeatmapCell[];
  max_visits: number;
  peak_day: number;
  peak_hour: number;
  total: number;
}

export interface V2EventSummaryRow {
  name: string;
  count: number;
  visitors: number;
  sessions: number;
  total_value: number;
}

export interface V2SearchKeywordRow {
  query: string;
  searches: number;
  visitors: number;
  zero_results: number;
}

export interface V2EventsResponse {
  events: V2EventSummaryRow[];
  searches: V2SearchKeywordRow[];
}

export type V2KeywordBasis =
  | 'exact'
  | 'site_search'
  | 'product_sku'
  | 'category'
  | 'article'
  | 'brand'
  | 'direct_product';

export interface V2InboundKeywordRow {
  keyword: string;
  detail?: string;
  basis: V2KeywordBasis;
  confidence: 'high' | 'medium' | 'low';
  top_channel: string;
  top_referrer: string;
  entry_path: string;
  visitors: number;
  visits: number;
  pageviews: number;
  avg_duration: number;
  events: number;
}

export interface V2InboundKeywordsResponse {
  keywords: V2InboundKeywordRow[];
  summary: {
    total_sessions: number;
    exact_visits: number;
    search_inferred_visits: number;
    ai_visits: number;
    direct_product_visits: number;
  };
}

export interface V2SessionRow {
  session_id: string;
  visitor_id: string;
  is_new_visitor: boolean;
  customer_id: number | null;
  ip_address: string;
  country_code: string;
  country: string;
  region: string;
  city: string;
  channel: string;
  referrer_host: string;
  referrer: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  search_keyword?: string;
  device: string;
  browser: string;
  os: string;
  screen_width: number;
  language: string;
  entry_path: string;
  exit_path: string;
  pageviews: number;
  events: number;
  is_bot: boolean;
  started_at: string;
  last_seen_at: string;
  duration: number;
  is_live: boolean;
  customer_email: string;
  customer_name: string;
  event_names: string[];
  visit_count: number;
  shield_status?: ShieldTrustStatus;
  shield_reason?: string;
  inferred_keyword?: string;
  keyword_basis?: V2KeywordBasis;
  keyword_confidence?: 'high' | 'medium' | 'low';
  keyword_detail?: string;
}

export interface V2SessionsResponse {
  data: V2SessionRow[];
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
}

export interface V2AnalyticsEvent {
  id: number;
  event_uid: string;
  session_id: string;
  visitor_id: string;
  type: 'pageview' | 'event';
  name: string;
  path: string;
  title: string;
  product_slug: string;
  engaged_ms: number;
  scroll_pct: number;
  props: string;
  value: number;
  is_bot: boolean;
  created_at: string;
}

export interface V2OtherSession {
  session_id: string;
  started_at: string;
  pageviews: number;
  channel: string;
  entry_path: string;
  duration: number;
}

export interface V2SessionDetailResponse {
  session: V2SessionRow;
  events: V2AnalyticsEvent[];
  other_sessions: V2OtherSession[];
  visitor_first_seen: string | null;
}

function buildV2Params(q: V2BaseQuery, extra?: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  params.set('from', q.from);
  params.set('to', q.to);
  params.set('tz', String(q.tz));
  if (q.bots) params.set('bots', '1');
  if (q.filters) {
    for (const [k, v] of Object.entries(q.filters)) {
      if (v !== undefined && v !== '') {
        params.set(`f_${k}`, v);
      }
    }
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined && v !== '') {
        params.set(k, String(v));
      }
    }
  }
  return params.toString();
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export class AnalyticsService {
  // ---- V2 Browser Analytics ----

  static async getV2Summary(query: V2BaseQuery): Promise<V2SummaryResponse> {
    const qs = buildV2Params(query);
    const response = await apiClient.get<APIResponse<V2SummaryResponse>>(`/admin/analytics/v2/summary?${qs}`);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch analytics summary');
  }

  static async getV2Timeseries(
    query: V2BaseQuery,
    interval: 'auto' | 'hour' | 'day' = 'auto'
  ): Promise<V2TimeseriesResponse> {
    const qs = buildV2Params(query, { interval });
    const response = await apiClient.get<APIResponse<V2TimeseriesResponse>>(`/admin/analytics/v2/timeseries?${qs}`);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch timeseries');
  }

  static async getV2Breakdown(
    query: V2BaseQuery,
    dim: V2BreakdownDim,
    limit = 10
  ): Promise<V2BreakdownRow[]> {
    const qs = buildV2Params(query, { dim, limit });
    const response = await apiClient.get<APIResponse<V2BreakdownRow[]>>(`/admin/analytics/v2/breakdown?${qs}`);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch breakdown');
  }

  static async getV2Realtime(): Promise<V2RealtimeResponse> {
    const response = await apiClient.get<APIResponse<V2RealtimeResponse>>('/admin/analytics/v2/realtime');
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch realtime analytics');
  }

  static async getV2Heatmap(query: V2BaseQuery): Promise<V2HeatmapResponse> {
    const qs = buildV2Params(query);
    const response = await apiClient.get<APIResponse<V2HeatmapResponse>>(`/admin/analytics/v2/heatmap?${qs}`);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch traffic heatmap');
  }

  static async getV2Events(query: V2BaseQuery): Promise<V2EventsResponse> {
    const qs = buildV2Params(query);
    const response = await apiClient.get<APIResponse<V2EventsResponse>>(`/admin/analytics/v2/events?${qs}`);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch custom events');
  }

  static async getV2Keywords(query: V2BaseQuery): Promise<V2InboundKeywordsResponse> {
    const qs = buildV2Params(query);
    const response = await apiClient.get<APIResponse<V2InboundKeywordsResponse>>(`/admin/analytics/v2/keywords?${qs}`);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch inbound keywords');
  }

  static async exportV2SessionsCSV(
    query: V2BaseQuery,
    opts?: {
      q?: string;
      has?: '' | 'live' | 'engaged' | 'add_to_cart' | 'begin_checkout' | 'purchase' | 'customer';
    }
  ): Promise<void> {
    const qs = buildV2Params(query, {
      q: opts?.q || undefined,
      has: opts?.has || undefined,
    });
    const response = await apiClient.get<Blob>(`/admin/analytics/v2/export?${qs}`, {
      responseType: 'blob',
    });
    const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vibocnc-analytics-sessions-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  static async getV2Sessions(
    query: V2BaseQuery,
    opts?: {
      page?: number;
      page_size?: number;
      q?: string;
      has?: '' | 'live' | 'engaged' | 'add_to_cart' | 'begin_checkout' | 'purchase' | 'customer';
    }
  ): Promise<V2SessionsResponse> {
    const qs = buildV2Params(query, {
      page: opts?.page ?? 1,
      page_size: opts?.page_size ?? 25,
      q: opts?.q || undefined,
      has: opts?.has || undefined,
    });
    const response = await apiClient.get<APIResponse<V2SessionsResponse>>(`/admin/analytics/v2/sessions?${qs}`);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch visitor sessions');
  }

  static async getV2SessionDetail(sessionId: string): Promise<V2SessionDetailResponse> {
    const response = await apiClient.get<APIResponse<V2SessionDetailResponse>>(
      `/admin/analytics/v2/sessions/${encodeURIComponent(sessionId)}`
    );
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch session detail');
  }

  // ---- Legacy V1 Server Request Analytics (Preserved) ----

  static async getOverview(filters?: AnalyticsFilters): Promise<AnalyticsOverview> {
    const params = new URLSearchParams();
    if (filters?.start) params.set('start', filters.start);
    if (filters?.end) params.set('end', filters.end);
    const qs = params.toString();
    const url = `/admin/analytics/overview${qs ? '?' + qs : ''}`;
    const response = await apiClient.get<APIResponse<AnalyticsOverview>>(url);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch analytics overview');
  }

  static async getVisitors(filters?: AnalyticsFilters): Promise<VisitorListResponse> {
    const params = new URLSearchParams();
    if (filters?.start) params.set('start', filters.start);
    if (filters?.end) params.set('end', filters.end);
    if (filters?.country) params.set('country', filters.country);
    if (filters?.is_bot !== undefined) params.set('is_bot', filters.is_bot);
    if (filters?.ip) params.set('ip', filters.ip);
    if (filters?.page) params.set('page', String(filters.page));
    if (filters?.page_size) params.set('page_size', String(filters.page_size));
    const qs = params.toString();
    const url = `/admin/analytics/visitors${qs ? '?' + qs : ''}`;
    const response = await apiClient.get<APIResponse<VisitorListResponse>>(url);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch visitors');
  }

  static async getCountries(filters?: AnalyticsFilters): Promise<CountryData[]> {
    const params = new URLSearchParams();
    if (filters?.start) params.set('start', filters.start);
    if (filters?.end) params.set('end', filters.end);
    if (filters?.is_bot !== undefined) params.set('is_bot', filters.is_bot);
    const qs = params.toString();
    const url = `/admin/analytics/countries${qs ? '?' + qs : ''}`;
    const response = await apiClient.get<APIResponse<CountryData[]>>(url);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch countries');
  }

  static async getPages(filters?: AnalyticsFilters): Promise<PageData[]> {
    const params = new URLSearchParams();
    if (filters?.start) params.set('start', filters.start);
    if (filters?.end) params.set('end', filters.end);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const qs = params.toString();
    const url = `/admin/analytics/pages${qs ? '?' + qs : ''}`;
    const response = await apiClient.get<APIResponse<PageData[]>>(url);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch pages');
  }

  static async getTrends(filters?: AnalyticsFilters): Promise<TrendData[]> {
    const params = new URLSearchParams();
    if (filters?.start) params.set('start', filters.start);
    if (filters?.end) params.set('end', filters.end);
    const qs = params.toString();
    const url = `/admin/analytics/trends${qs ? '?' + qs : ''}`;
    const response = await apiClient.get<APIResponse<TrendData[]>>(url);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch trends');
  }

  static async getSettings(): Promise<AnalyticsSettings> {
    const response = await apiClient.get<APIResponse<AnalyticsSettings>>('/admin/analytics/settings');
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch analytics settings');
  }

  static async updateSettings(
    data: Partial<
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
  ): Promise<AnalyticsSettings> {
    const response = await apiClient.put<APIResponse<AnalyticsSettings>>('/admin/analytics/settings', data);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to update analytics settings');
  }

  static async manualCleanup(
    before: string
  ): Promise<{ deleted_count: number; events_deleted?: number; sessions_deleted?: number; before: string }> {
    const response = await apiClient.delete<
      APIResponse<{ deleted_count: number; events_deleted?: number; sessions_deleted?: number; before: string }>
    >(`/admin/analytics/cleanup?before=${encodeURIComponent(before)}`);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to cleanup data');
  }

  static async getCountryVisitors(filters?: AnalyticsFilters): Promise<CountryVisitorsResponse> {
    const params = new URLSearchParams();
    if (filters?.country) params.set('country', filters.country);
    if (filters?.start) params.set('start', filters.start);
    if (filters?.end) params.set('end', filters.end);
    if (filters?.page) params.set('page', String(filters.page));
    if (filters?.page_size) params.set('page_size', String(filters.page_size));
    const qs = params.toString();
    const url = `/admin/analytics/country-visitors${qs ? '?' + qs : ''}`;
    const response = await apiClient.get<APIResponse<CountryVisitorsResponse>>(url);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch country visitors');
  }

  static async getProductSKUs(filters?: AnalyticsFilters): Promise<ProductSKUData[]> {
    const params = new URLSearchParams();
    if (filters?.start) params.set('start', filters.start);
    if (filters?.end) params.set('end', filters.end);
    if (filters?.country) params.set('country', filters.country);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const qs = params.toString();
    const url = `/admin/analytics/product-skus${qs ? '?' + qs : ''}`;
    const response = await apiClient.get<APIResponse<ProductSKUData[]>>(url);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch product SKUs');
  }

  static async getCountrySKUs(filters?: AnalyticsFilters): Promise<CountrySKUData[]> {
    const params = new URLSearchParams();
    if (filters?.start) params.set('start', filters.start);
    if (filters?.end) params.set('end', filters.end);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const qs = params.toString();
    const url = `/admin/analytics/country-skus${qs ? '?' + qs : ''}`;
    const response = await apiClient.get<APIResponse<CountrySKUData[]>>(url);
    if (response.data.success && response.data.data) return response.data.data;
    throw new Error(response.data.message || 'Failed to fetch country SKUs');
  }
}

export default AnalyticsService;
