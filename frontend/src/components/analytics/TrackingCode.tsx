import DeferredTrackingScripts, { type TrackingBlock } from './DeferredTrackingScripts';

export interface PublicTrackingConfig {
  enabled?: boolean;
  code?: string;
}

/**
 * Splits administrator-supplied analytics snippets (the usual Google tag
 * snippet: external script + inline gtag setup, Clarity loader, plain JS)
 * into ordered blocks. They are executed by DeferredTrackingScripts after the
 * page has loaded instead of render-time <script> tags in <head>, so the
 * ~180 KiB gtag.js and Clarity no longer compete with the first paint.
 */
export function parseTrackingBlocks(config: PublicTrackingConfig | null): TrackingBlock[] {
  const code = config?.enabled ? String(config.code || '').trim() : '';
  if (!code) return [];

  const scripts = Array.from(code.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi));
  if (scripts.length === 0) return [{ code }];

  const blocks: TrackingBlock[] = [];
  for (const [, attributes, body] of scripts) {
    const type = attributes.match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1]?.trim().toLowerCase();
    if (type && !['text/javascript', 'application/javascript'].includes(type)) continue;
    const src = attributes.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1]?.trim();
    if (src) {
      if (/^https:\/\//i.test(src)) blocks.push({ src });
      continue;
    }
    if (body.trim()) blocks.push({ code: body });
  }
  return blocks;
}

export default function TrackingCode({ config }: { config: PublicTrackingConfig | null }) {
  const blocks = parseTrackingBlocks(config);
  if (blocks.length === 0) return null;
  return <DeferredTrackingScripts blocks={blocks} />;
}
