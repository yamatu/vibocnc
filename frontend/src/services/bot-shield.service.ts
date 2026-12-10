import { apiClient } from '@/lib/api';
import type { APIResponse } from '@/types';

export type ShieldTrustStatus =
  | 'whitelisted'
  | 'banned'
  | 'subnet_blocked'
  | 'flagged'
  | 'verified_human'
  | 'normal';

export interface BotShieldConfig {
  enabled: boolean;
  verify_crawlers: boolean;
  pow_enabled: boolean;
  require_pow_all: boolean;
  pow_difficulty: number;
  pow_cookie_ttl_minutes: number;
  public_api_guard: boolean;
  public_max_page_size: number;
  honeypot_enabled: boolean;
  honeypot_ban_hours: number;
  ip_limit_per_5min: number;
  subnet_limit_per_5min: number;
}

export interface BannedIPEntry {
  ip: string;
  reason: string;
  ttl_seconds: number;
}

export interface CustomCIDREntry {
  cidr: string;
  reason: string;
  created_at: string;
}

export interface WhitelistedIPEntry {
  ip: string;
  note: string;
  created_at: string;
}

export interface ShieldEvent {
  timestamp: string;
  action: string;
  ip: string;
  path: string;
  reason: string;
  ua: string;
}

export interface BotShieldStatus {
  config: BotShieldConfig;
  stats: Record<string, number>;
  verified_bots: Record<string, number>;
  cidr_counts: Record<string, number>;
  cidr_updated_at: string;
  banned_ips: BannedIPEntry[];
  custom_blocked_cidrs?: CustomCIDREntry[];
  whitelisted_ips?: WhitelistedIPEntry[];
  auto_flagged_subnets?: BannedIPEntry[];
  recent_events: ShieldEvent[];
}

export interface AnomalySubnetCluster {
  cidr: string;
  sessions: number;
  visitors: number;
  avg_pageviews: number;
  avg_duration_s: number;
  direct_ratio: number;
  country_code: string;
  country: string;
  top_os: string;
  top_screen: number;
  sample_ip: string;
  last_seen_at: string;
  risk: 'high' | 'medium';
  already_banned: boolean;
}

export interface AnomalyFloodIP {
  ip: string;
  cidr: string;
  sessions: number;
  visitors: number;
  country_code: string;
  country: string;
  os: string;
  browser: string;
  screen_width: number;
  last_seen_at: string;
}

export interface ShieldAnomaliesReport {
  scanned_days: number;
  total_suspect_sessions: number;
  total_suspect_visitors: number;
  synthetic_fingerprint_count: number;
  subnets: AnomalySubnetCluster[];
  flood_ips: AnomalyFloodIP[];
}

export interface MarkBotPayload {
  session_id?: string;
  ip?: string;
  cidr?: string;
  ban_ip?: boolean;
  ban_subnet?: boolean;
  ban_hours?: number;
  reason?: string;
  days?: number;
}

export interface MarkBotResult {
  sessions_marked: number;
  events_marked: number;
  logs_marked: number;
  banned_ip?: string;
  blocked_cidr?: string;
}

export interface MarkHumanPayload {
  session_id?: string;
  ip?: string;
  unban?: boolean;
  whitelist?: boolean;
  note?: string;
}

export interface MarkHumanResult {
  sessions_restored: number;
  events_restored: number;
  whitelisted_ip?: string;
}

export interface CleanHistoryResult {
  days: number;
  sessions_cleaned: number;
  events_cleaned: number;
  visitor_logs_cleaned: number;
}

export function ipToSubnet24(ip?: string): string {
  if (!ip) return '';
  const parts = ip.trim().split('.');
  if (parts.length === 4) {
    return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
  }
  return ip;
}

export function shieldBadgeMeta(
  status: ShieldTrustStatus | undefined,
  zh: boolean
): { label: string; className: string } | null {
  switch (status) {
    case 'verified_human':
      return {
        label: zh ? '已过哈希' : 'PoW Verified',
        className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'whitelisted':
      return {
        label: zh ? '白名单' : 'Trusted',
        className: 'bg-sky-50 text-sky-700 border-sky-200',
      };
    case 'banned':
      return {
        label: zh ? '护盾封禁' : 'Banned',
        className: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    case 'subnet_blocked':
      return {
        label: zh ? '网段封禁' : 'CIDR Blocked',
        className: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    case 'flagged':
      return {
        label: zh ? '护盾疑似' : 'Flagged',
        className: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    default:
      return null;
  }
}

export class BotShieldService {
  static async getStatus(): Promise<BotShieldStatus> {
    const res = await apiClient.get<APIResponse<BotShieldStatus>>('/admin/shield/status');
    if (res.data.success && res.data.data) return res.data.data;
    throw new Error(res.data.message || 'Failed to load shield status');
  }

  static async updateConfig(cfg: BotShieldConfig): Promise<BotShieldConfig> {
    const res = await apiClient.put<APIResponse<BotShieldConfig>>('/admin/shield/config', cfg);
    if (res.data.success && res.data.data) return res.data.data;
    throw new Error(res.data.message || 'Failed to update shield config');
  }

  static async refreshCIDRs(): Promise<Record<string, number>> {
    const res = await apiClient.post<APIResponse<Record<string, number>>>('/admin/shield/refresh-cidrs');
    if (res.data.success && res.data.data) return res.data.data;
    throw new Error(res.data.message || 'Failed to refresh CIDRs');
  }

  static async banIP(ip: string, reason = 'manual_admin_ban', hours = 24): Promise<void> {
    await apiClient.post('/admin/shield/ban', { ip, reason, hours });
  }

  static async unbanIP(ip: string): Promise<void> {
    await apiClient.post('/admin/shield/unban', { ip });
  }

  static async getAnomalies(days = 7): Promise<ShieldAnomaliesReport> {
    const res = await apiClient.get<APIResponse<ShieldAnomaliesReport>>(`/admin/shield/anomalies?days=${days}`);
    if (res.data.success && res.data.data) return res.data.data;
    throw new Error(res.data.message || 'Failed to scan anomalies');
  }

  static async markBot(payload: MarkBotPayload): Promise<MarkBotResult> {
    const res = await apiClient.post<APIResponse<MarkBotResult>>('/admin/shield/mark-bot', payload);
    if (res.data.success && res.data.data) return res.data.data;
    throw new Error(res.data.message || 'Failed to mark bot');
  }

  static async markHuman(payload: MarkHumanPayload): Promise<MarkHumanResult> {
    const res = await apiClient.post<APIResponse<MarkHumanResult>>('/admin/shield/mark-human', payload);
    if (res.data.success && res.data.data) return res.data.data;
    throw new Error(res.data.message || 'Failed to restore human');
  }

  static async cleanHistory(days = 30): Promise<CleanHistoryResult> {
    const res = await apiClient.post<APIResponse<CleanHistoryResult>>('/admin/shield/clean-history', { days });
    if (res.data.success && res.data.data) return res.data.data;
    throw new Error(res.data.message || 'Failed to clean history');
  }

  static async addBlockedCIDR(cidr: string, reason = 'admin_blocked_subnet', scrub = true): Promise<MarkBotResult> {
    const res = await apiClient.post<APIResponse<MarkBotResult>>('/admin/shield/blocked-cidrs', {
      cidr,
      reason,
      scrub,
    });
    if (res.data.success && res.data.data) return res.data.data;
    throw new Error(res.data.message || 'Failed to block CIDR');
  }

  static async removeBlockedCIDR(cidr: string): Promise<void> {
    await apiClient.delete(`/admin/shield/blocked-cidrs?cidr=${encodeURIComponent(cidr)}`);
  }

  static async addWhitelistIP(ip: string, note = 'trusted_human'): Promise<void> {
    await apiClient.post('/admin/shield/whitelist', { ip, note });
  }

  static async removeWhitelistIP(ip: string): Promise<void> {
    await apiClient.delete(`/admin/shield/whitelist?ip=${encodeURIComponent(ip)}`);
  }
}

export default BotShieldService;
