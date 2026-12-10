import type { V2FilterKey } from '@/services/analytics.service';

export type DatePreset = 'today' | '24h' | '7d' | '30d' | '90d' | 'month' | 'custom';

export function getBrowserTzOffsetMinutes(): number {
  return -new Date().getTimezoneOffset();
}

export function toLocalDateInputValue(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computeDateRange(
  preset: DatePreset,
  customStart: string,
  customEnd: string,
  nowRef?: Date
): { from: string; to: string; startDay: string; endDay: string } {
  const now = nowRef ? new Date(nowRef.getTime()) : new Date();
  let start: Date;
  let end: Date = now;

  switch (preset) {
    case 'today': {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      break;
    }
    case '24h': {
      start = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      break;
    }
    case '7d': {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
      break;
    }
    case '30d': {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29, 0, 0, 0, 0);
      break;
    }
    case '90d': {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89, 0, 0, 0, 0);
      break;
    }
    case 'month': {
      start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      break;
    }
    case 'custom': {
      const sParts = customStart.split('-').map(Number);
      const eParts = customEnd.split('-').map(Number);
      start =
        sParts.length === 3 && !sParts.some(Number.isNaN)
          ? new Date(sParts[0], sParts[1] - 1, sParts[2], 0, 0, 0, 0)
          : new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
      const endOfDay =
        eParts.length === 3 && !eParts.some(Number.isNaN)
          ? new Date(eParts[0], eParts[1] - 1, eParts[2], 23, 59, 59, 999)
          : now;
      end = endOfDay > now ? now : endOfDay;
      if (start >= end) {
        start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
      }
      break;
    }
  }

  // Ensure strictly from < to even at 00:00:00.000
  if (end.getTime() <= start.getTime()) {
    end = new Date(start.getTime() + 60 * 1000);
  }

  return {
    from: start.toISOString(),
    to: end.toISOString(),
    startDay: toLocalDateInputValue(start),
    endDay: toLocalDateInputValue(end),
  };
}

export function formatDuration(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
}

export function formatMs(ms: number | null | undefined): string {
  const val = Math.max(0, Number(ms) || 0);
  if (val < 1000) return '<1s';
  return formatDuration(Math.round(val / 1000));
}

export function formatNumber(n: number | null | undefined): string {
  return (Number(n) || 0).toLocaleString();
}

export function formatMoney(n: number | null | undefined): string {
  const val = Number(n) || 0;
  return `$${val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function calcDelta(current: number, previous: number): { pct: number | null; direction: 'up' | 'down' | 'flat' } {
  const c = Number(current) || 0;
  const p = Number(previous) || 0;
  if (p === 0) {
    if (c === 0) return { pct: 0, direction: 'flat' };
    return { pct: null, direction: 'up' };
  }
  const pct = ((c - p) / Math.abs(p)) * 100;
  const rounded = Math.round(pct * 10) / 10;
  if (rounded > 0) return { pct: rounded, direction: 'up' };
  if (rounded < 0) return { pct: rounded, direction: 'down' };
  return { pct: 0, direction: 'flat' };
}

export function countryFlag(code: string | null | undefined): string {
  const c = (code || '').trim().toUpperCase();
  if (c.length !== 2 || !/^[A-Z]{2}$/.test(c)) return '🌐';
  const offset = 127397;
  return String.fromCodePoint(c.charCodeAt(0) + offset, c.charCodeAt(1) + offset);
}

export function formatRelativeTime(iso: string | null | undefined, zh: boolean): string {
  if (!iso) return '-';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 10) return zh ? '刚刚' : 'just now';
  if (diffSec < 60) return zh ? `${diffSec}秒前` : `${diffSec}s ago`;
  const m = Math.floor(diffSec / 60);
  if (m < 60) return zh ? `${m}分钟前` : `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return zh ? `${h}小时前` : `${h}h ago`;
  const d = Math.floor(h / 24);
  return zh ? `${d}天前` : `${d}d ago`;
}

export function channelBadgeClass(channel: string): string {
  switch (channel) {
    case 'Organic Search':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Paid':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'AI Assistants':
      return 'bg-violet-50 text-violet-700 border-violet-200';
    case 'Organic Social':
      return 'bg-pink-50 text-pink-700 border-pink-200';
    case 'Email':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'Referral':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'Campaign':
      return 'bg-orange-50 text-orange-700 border-orange-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function eventLabel(name: string, zh: boolean): string {
  switch (name) {
    case 'add_to_cart':
      return zh ? '加入购物车' : 'Add to Cart';
    case 'begin_checkout':
      return zh ? '开始结账' : 'Begin Checkout';
    case 'purchase':
      return zh ? '完成购买' : 'Purchase';
    case 'search':
      return zh ? '站内搜索' : 'Site Search';
    case 'whatsapp_click':
      return zh ? 'WhatsApp 咨询' : 'WhatsApp Inquiry';
    case 'manual_download':
      return zh ? '手册 PDF 下载/预览' : 'Manual PDF';
    case 'quote_email':
      return zh ? '邮件询价' : 'Quote Email';
    case 'share':
      return zh ? '内容分享' : 'Content Share';
    default:
      return name;
  }
}

export function eventBadgeClass(name: string): string {
  switch (name) {
    case 'purchase':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'begin_checkout':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'add_to_cart':
      return 'bg-blue-100 text-blue-800 border-blue-200';
    case 'whatsapp_click':
      return 'bg-green-100 text-green-800 border-green-200';
    case 'search':
      return 'bg-cyan-100 text-cyan-800 border-cyan-200';
    case 'manual_download':
      return 'bg-violet-100 text-violet-800 border-violet-200';
    case 'quote_email':
      return 'bg-sky-100 text-sky-800 border-sky-200';
    case 'share':
      return 'bg-pink-100 text-pink-800 border-pink-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function filterDimensionLabel(key: V2FilterKey, zh: boolean): string {
  const map: Record<V2FilterKey, [string, string]> = {
    channel: ['Channel', '渠道'],
    referrer: ['Referrer', '来源域名'],
    utm_source: ['UTM Source', 'UTM 来源'],
    utm_medium: ['UTM Medium', 'UTM 媒介'],
    utm_campaign: ['UTM Campaign', 'UTM 活动'],
    country: ['Country', '国家/地区'],
    region: ['Region', '省/州'],
    city: ['City', '城市'],
    device: ['Device', '设备'],
    browser: ['Browser', '浏览器'],
    os: ['OS', '操作系统'],
    language: ['Language', '语言'],
    entry: ['Entry Page', '着陆页'],
    exit: ['Exit Page', '退出页'],
    visitor_type: ['Visitor Type', '访客类型'],
    page: ['Page', '页面'],
  };
  return zh ? map[key][1] : map[key][0];
}

export function downloadCSV(filename: string, headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>): void {
  const escapeCell = (v: string | number | boolean | null | undefined) => {
    const s = v === null || v === undefined ? '' : String(v);
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lines = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
