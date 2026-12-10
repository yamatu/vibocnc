'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  PaperAirplaneIcon,
  PauseIcon,
  PlayIcon,
  TrashIcon,
  XMarkIcon,
  DevicePhoneMobileIcon,
  ComputerDesktopIcon,
  CheckCircleIcon,
  ShieldCheckIcon,
  EyeIcon,
  SparklesIcon,
  UserGroupIcon,
  NoSymbolIcon,
  ArrowPathIcon,
} from '@heroicons/react/24/outline';
import {
  EmailService,
  type EmailCampaign,
} from '@/services/email.service';
import { getErrorMessage } from '@/lib/errors';

interface PresetTemplate {
  id: string;
  zh: string;
  en: string;
  subject: string;
  preheader: string;
  html: string;
}

const PRESET_TEMPLATES: PresetTemplate[] = [
  {
    id: 'restock',
    zh: '现货新品上新',
    en: 'In-Stock CNC Spares',
    subject: 'New In-Stock FANUC, Siemens & GE Mark VIe Spares — Ready to Ship',
    preheader: 'Tested industrial automation spares in stock with 12-month warranty and worldwide DHL/FedEx dispatch.',
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">
<tr><td style="padding:22px 28px;background:#09090b;color:#ffffff;">
<span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;">Vibocnc</span>
<span style="font-size:12px;color:#a1a1aa;margin-left:10px;">Industrial Automation Supply</span>
</td></tr>
<tr><td style="padding:28px;">
<p style="margin:0 0 12px 0;font-size:14px;color:#52525b;">Hello {{full_name}},</p>
<h1 style="margin:0 0 14px 0;font-size:22px;font-weight:700;line-height:1.3;color:#09090b;">Fresh OEM Stock Ready for Immediate Dispatch</h1>
<p style="margin:0 0 18px 0;font-size:14px;line-height:1.65;color:#3f3f46;">We just restocked high-demand CNC, PLC, and turbine control spares across <strong>FANUC</strong>, <strong>Siemens SINAMICS/SIMATIC</strong>, <strong>Mitsubishi</strong>, <strong>GE Mark VI/VIe (IS200/DS200)</strong>, and <strong>Woodward</strong>.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;border:1px solid #e4e4e7;border-radius:8px;background:#fafafa;">
<tr><td style="padding:14px 18px;font-size:13px;line-height:1.8;color:#27272a;">
• <strong>100% Quality Tested</strong> on dedicated load-test benches<br/>
• <strong>12-Month Warranty</strong> on new &amp; refurbished units<br/>
• <strong>Fast Global Shipping</strong> via DHL / FedEx / UPS (3–5 days)
</td></tr></table>
<div style="margin:24px 0;">
<a href="{{site_url}}/products" style="display:inline-block;background:#09090b;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:8px;">Browse In-Stock Parts →</a>
</div>
<p style="margin:0;font-size:13px;color:#52525b;">Looking for an obsolete or urgent part number? Simply reply to this email with your SKU list for a same-day quotation.</p>
</td></tr></table></td></tr></table></body></html>`,
  },
  {
    id: 'promo',
    zh: '季度促销优惠',
    en: 'Seasonal B2B Discount',
    subject: 'Exclusive Trade Offer for {{full_name}} — Save on Bulk CNC & PLC Spares',
    preheader: 'Special B2B trade pricing on FANUC servo amplifiers, motors, power supplies, and PLC modules.',
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">
<tr><td style="padding:22px 28px;background:#09090b;color:#ffffff;">
<span style="font-size:18px;font-weight:700;">Vibocnc</span>
<span style="font-size:11px;background:#27272a;color:#e4e4e7;padding:3px 8px;border-radius:999px;margin-left:10px;">TRADE OFFER</span>
</td></tr>
<tr><td style="padding:28px;">
<p style="margin:0 0 12px 0;font-size:14px;color:#52525b;">Hi {{full_name}},</p>
<h1 style="margin:0 0 14px 0;font-size:22px;font-weight:700;color:#09090b;">Preferred Pricing on Maintenance &amp; Backup Spares</h1>
<p style="margin:0 0 18px 0;font-size:14px;line-height:1.65;color:#3f3f46;">Prepare your production line for uninterrupted operation. For a limited time, registered Vibocnc trade partners receive priority stock allocation and tiered volume savings on multi-unit orders.</p>
<div style="margin:20px 0;padding:16px 20px;border:1px solid #e4e4e7;border-radius:10px;background:#fafafa;">
<div style="font-size:13px;font-weight:600;color:#09090b;margin-bottom:6px;">How to claim your trade discount:</div>
<div style="font-size:13px;color:#52525b;line-height:1.6;">Reply with your required part numbers &amp; quantities, or submit a quick quote online for an updated proforma invoice within 2 business hours.</div>
</div>
<div style="margin:24px 0;">
<a href="{{site_url}}/repair-request" style="display:inline-block;background:#09090b;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:8px;">Request Priority Quote →</a>
</div>
</td></tr></table></td></tr></table></body></html>`,
  },
  {
    id: 'guide',
    zh: '技术干货简报',
    en: 'Engineering Guide Digest',
    subject: 'CNC Maintenance Guides: FANUC Servo Alarms, Overheating & GE Mark VIe Spares',
    preheader: 'Practical troubleshooting workflows from the Vibocnc automation engineering team.',
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">
<tr><td style="padding:22px 28px;background:#09090b;color:#ffffff;">
<span style="font-size:18px;font-weight:700;">Vibocnc Engineering</span>
<span style="font-size:12px;color:#a1a1aa;margin-left:10px;">Technical Digest</span>
</td></tr>
<tr><td style="padding:28px;">
<p style="margin:0 0 12px 0;font-size:14px;color:#52525b;">Hello {{full_name}},</p>
<h1 style="margin:0 0 14px 0;font-size:21px;font-weight:700;color:#09090b;">Reduce Unplanned CNC Downtime With Our Field Guides</h1>
<p style="margin:0 0 18px 0;font-size:14px;line-height:1.65;color:#3f3f46;">Our repair engineers published updated step-by-step troubleshooting checklists for common drive and control failures:</p>
<ul style="margin:0 0 22px 0;padding-left:18px;font-size:14px;line-height:1.8;color:#18181b;">
<li><a href="{{site_url}}/blog/fanuc-servo-motor-overheating-causes" style="color:#09090b;font-weight:600;">FANUC Servo Motor Overheating (SV0400 / SV0430) — 5-Step Diagnosis</a></li>
<li><a href="{{site_url}}/blog/fanuc-spindle-amplifier-alarm-troubleshooting-guide" style="color:#09090b;font-weight:600;">FANUC Spindle Amplifier Alarm Field Troubleshooting</a></li>
<li><a href="{{site_url}}/blog/ge-mark-vi-vie-is200-woodward-turbine-control-spares-guide" style="color:#09090b;font-weight:600;">GE Mark VI/VIe (IS200/DS200) &amp; Woodward Turbine Spares Guide</a></li>
</ul>
<a href="{{site_url}}/blog" style="display:inline-block;background:#09090b;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 22px;border-radius:8px;">Read All Guides →</a>
</td></tr></table></td></tr></table></body></html>`,
  },
  {
    id: 'followup',
    zh: 'B2B 客户回访信',
    en: 'Personal RFQ Follow-Up',
    subject: 'Quick check-in from Vibocnc — Any upcoming CNC or PLC spare needs?',
    preheader: 'Direct line to our sourcing desk for hard-to-find OEM automation parts.',
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
<div style="max-width:580px;margin:0 auto;font-size:14px;line-height:1.7;color:#27272a;">
<p>Hi {{full_name}},</p>
<p>I hope your production lines are running smoothly.</p>
<p>I am reaching out from the <strong>Vibocnc</strong> sourcing team to let you know we have expanded our ready-to-ship warehouse inventory for <strong>FANUC, Siemens, Mitsubishi, Allen-Bradley, GE Mark VIe, and Woodward</strong> spares — all load-tested with a 12-month warranty.</p>
<p>If your maintenance team has any upcoming preventive maintenance or urgent breakdown part numbers, feel free to reply directly to this email with the SKU list and we will turn around pricing &amp; lead times right away.</p>
<p>Best regards,<br/><strong>Vibocnc Sales &amp; Engineering Team</strong><br/><a href="{{site_url}}" style="color:#09090b;">{{site_url}}</a></p>
</div></body></html>`,
  },
];

const AUDIENCE_OPTIONS = [
  { id: 'all_contacts_and_customers', zh: '全部注册客户 + 询盘线索（去重）', en: 'All Customers + Inquiry Leads (Deduplicated)' },
  { id: 'customers_all', zh: '全部注册客户', en: 'All Registered Customers' },
  { id: 'customers_ordered', zh: '已下单成交客户', en: 'Customers With Orders' },
  { id: 'customers_no_order', zh: '已注册未下单客户', en: 'Registered Without Orders' },
  { id: 'leads_contacts', zh: '仅站内联系/询盘线索', en: 'Contact & Quote Leads Only' },
  { id: 'selected_customers', zh: '手动勾选指定客户', en: 'Select Specific Customers' },
  { id: 'custom_emails', zh: '手动粘贴自定义邮箱列表', en: 'Paste Custom Email List' },
] as const;

export default function EmailMarketingPanel({
  canSendMarketing,
  locale,
}: {
  canSendMarketing: boolean;
  locale: string;
}) {
  const zh = locale === 'zh';
  const qc = useQueryClient();

  const [subTab, setSubTab] = useState<'compose' | 'campaigns' | 'unsubscribes'>('compose');
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop');

  const [name, setName] = useState('');
  const [subject, setSubject] = useState(PRESET_TEMPLATES[0].subject);
  const [preheader, setPreheader] = useState(PRESET_TEMPLATES[0].preheader);
  const [htmlContent, setHtmlContent] = useState(PRESET_TEMPLATES[0].html);
  const [textContent, setTextContent] = useState('');
  const [audienceType, setAudienceType] = useState<string>('all_contacts_and_customers');
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<number[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [customEmailsRaw, setCustomEmailsRaw] = useState('');
  const [ratePerMinute, setRatePerMinute] = useState(30);
  const [testTo, setTestTo] = useState('');

  const [inspectId, setInspectId] = useState<number | null>(null);
  const [recipientStatusFilter, setRecipientStatusFilter] = useState('');

  const [newUnsubEmail, setNewUnsubEmail] = useState('');
  const [newUnsubReason, setNewUnsubReason] = useState('');

  const audienceQuery = useQuery({
    queryKey: ['email', 'marketing', 'audience'],
    queryFn: () => EmailService.getMarketingAudienceStats(),
    staleTime: 30_000,
  });

  const campaignsQuery = useQuery({
    queryKey: ['email', 'marketing', 'campaigns'],
    queryFn: () => EmailService.listMarketingCampaigns(),
    refetchInterval: (q) => {
      const list = q.state.data || [];
      return list.some((c) => c.status === 'sending') ? 5_000 : false;
    },
    refetchIntervalInBackground: false,
  });

  const detailQuery = useQuery({
    queryKey: ['email', 'marketing', 'campaign-detail', inspectId, recipientStatusFilter],
    queryFn: () => EmailService.getMarketingCampaignDetail(inspectId!, recipientStatusFilter || undefined),
    enabled: inspectId !== null,
    refetchInterval: (q) => (q.state.data?.campaign?.status === 'sending' ? 5_000 : false),
    refetchIntervalInBackground: false,
  });

  const unsubQuery = useQuery({
    queryKey: ['email', 'marketing', 'unsubscribes'],
    queryFn: () => EmailService.listUnsubscribes(),
    enabled: subTab === 'unsubscribes',
  });

  const parsedCustomEmails = useMemo(
    () =>
      customEmailsRaw
        .split(/[\n,;]+/)
        .map((x) => x.trim())
        .filter(Boolean),
    [customEmailsRaw]
  );

  const estimatedRecipients = useMemo(() => {
    const segs = audienceQuery.data?.segments;
    if (audienceType === 'selected_customers') return selectedCustomerIds.length;
    if (audienceType === 'custom_emails') return parsedCustomEmails.length;
    if (!segs) return 0;
    return segs[audienceType as keyof typeof segs] ?? 0;
  }, [audienceQuery.data, audienceType, selectedCustomerIds.length, parsedCustomEmails.length]);

  const filteredCustomers = useMemo(() => {
    const list = audienceQuery.data?.customers || [];
    const q = customerSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.email.toLowerCase().includes(q) ||
        (c.full_name || '').toLowerCase().includes(q) ||
        (c.company || '').toLowerCase().includes(q)
    );
  }, [audienceQuery.data, customerSearch]);

  const previewHtml = useMemo(() => {
    return htmlContent
      .replaceAll('{{full_name}}', 'Alex Chen')
      .replaceAll('{{name}}', 'Alex Chen')
      .replaceAll('{{company}}', 'Precision CNC Corp')
      .replaceAll('{{email}}', 'alex@precision-cnc.com')
      .replaceAll('{{site_url}}', 'https://vibocnc.com')
      .replaceAll('{{unsubscribe_url}}', '#unsubscribe-preview');
  }, [htmlContent]);

  const testSendMutation = useMutation({
    mutationFn: async () => {
      if (!testTo.trim()) throw new Error(zh ? '请先输入测试接收邮箱' : 'Enter a test email address first');
      if (!subject.trim() || !htmlContent.trim()) throw new Error(zh ? '请填写主题和正文 HTML' : 'Subject and HTML are required');
      return EmailService.createMarketingCampaign({
        subject: subject.trim(),
        preheader: preheader.trim(),
        html_content: htmlContent,
        text_content: textContent,
        test_to: testTo.trim(),
      });
    },
    onSuccess: () => toast.success(zh ? `测试邮件已发送到 ${testTo.trim()}` : `Test email sent to ${testTo.trim()}`),
    onError: (e: unknown) => toast.error(getErrorMessage(e, zh ? '测试发送失败' : 'Test send failed')),
  });

  const createCampaignMutation = useMutation({
    mutationFn: async (sendNow: boolean) => {
      if (!subject.trim() || !htmlContent.trim()) throw new Error(zh ? '请填写主题和正文 HTML' : 'Subject and HTML are required');
      if (sendNow && !canSendMarketing) throw new Error(zh ? '请先在设置中启用邮件与营销邮件功能' : 'Enable Email and Marketing in Settings first');
      if (sendNow && estimatedRecipients === 0) throw new Error(zh ? '当前受众分组暂无可发送收件人' : 'No eligible recipients in selected segment');
      return EmailService.createMarketingCampaign({
        name: name.trim() || subject.trim().slice(0, 80),
        subject: subject.trim(),
        preheader: preheader.trim(),
        html_content: htmlContent,
        text_content: textContent,
        audience_type: audienceType,
        customer_ids: audienceType === 'selected_customers' ? selectedCustomerIds : undefined,
        custom_emails: audienceType === 'custom_emails' ? parsedCustomEmails : undefined,
        rate_per_minute: ratePerMinute,
        send_now: sendNow,
      });
    },
    onSuccess: (camp, sendNow) => {
      toast.success(
        sendNow
          ? zh
            ? `营销活动已启动后台队列发送（目标 ${camp.total_recipients} 人）`
            : `Campaign queued for ${camp.total_recipients} recipients`
          : zh
            ? '草稿已保存'
            : 'Draft saved'
      );
      qc.invalidateQueries({ queryKey: ['email', 'marketing', 'campaigns'] });
      setSubTab('campaigns');
      if (camp?.id) setInspectId(camp.id);
    },
    onError: (e: unknown) => toast.error(getErrorMessage(e, zh ? '操作失败' : 'Failed')),
  });

  const actionMutation = useMutation({
    mutationFn: async ({ id, action }: { id: number; action: 'send' | 'pause' | 'cancel' | 'delete' }) => {
      if (action === 'send') return EmailService.sendMarketingCampaign(id);
      if (action === 'pause') return EmailService.pauseMarketingCampaign(id);
      if (action === 'cancel') return EmailService.cancelMarketingCampaign(id);
      return EmailService.deleteMarketingCampaign(id);
    },
    onSuccess: (_, vars) => {
      toast.success(zh ? '操作已生效' : 'Updated');
      if (vars.action === 'delete' && inspectId === vars.id) setInspectId(null);
      qc.invalidateQueries({ queryKey: ['email', 'marketing', 'campaigns'] });
      if (inspectId) qc.invalidateQueries({ queryKey: ['email', 'marketing', 'campaign-detail'] });
    },
    onError: (e: unknown) => toast.error(getErrorMessage(e, zh ? '操作失败' : 'Action failed')),
  });

  const addUnsubMutation = useMutation({
    mutationFn: () => EmailService.addUnsubscribe({ email: newUnsubEmail.trim(), reason: newUnsubReason.trim() }),
    onSuccess: () => {
      setNewUnsubEmail('');
      setNewUnsubReason('');
      toast.success(zh ? '已加入退订屏蔽名单' : 'Added to suppression list');
      qc.invalidateQueries({ queryKey: ['email', 'marketing', 'unsubscribes'] });
      qc.invalidateQueries({ queryKey: ['email', 'marketing', 'audience'] });
    },
    onError: (e: unknown) => toast.error(getErrorMessage(e, zh ? '添加失败' : 'Failed')),
  });

  const removeUnsubMutation = useMutation({
    mutationFn: (id: number) => EmailService.deleteUnsubscribe(id),
    onSuccess: () => {
      toast.success(zh ? '已移除屏蔽' : 'Removed');
      qc.invalidateQueries({ queryKey: ['email', 'marketing', 'unsubscribes'] });
      qc.invalidateQueries({ queryKey: ['email', 'marketing', 'audience'] });
    },
    onError: (e: unknown) => toast.error(getErrorMessage(e, zh ? '移除失败' : 'Failed')),
  });

  const applyPreset = (tpl: PresetTemplate) => {
    setSubject(tpl.subject);
    setPreheader(tpl.preheader);
    setHtmlContent(tpl.html);
    toast.success(zh ? `已加载模板：${tpl.zh}` : `Loaded template: ${tpl.en}`);
  };

  const insertTag = (tag: string) => {
    setHtmlContent((prev) => prev + tag);
  };

  const statusBadge = (status: EmailCampaign['status']) => {
    const map: Record<string, string> = {
      draft: 'bg-zinc-100 text-zinc-700 border-zinc-200',
      sending: 'bg-blue-50 text-blue-700 border-blue-200',
      paused: 'bg-amber-50 text-amber-700 border-amber-200',
      completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      cancelled: 'bg-zinc-100 text-zinc-500 border-zinc-200',
      failed: 'bg-red-50 text-red-700 border-red-200',
    };
    const labelMap: Record<string, [string, string]> = {
      draft: ['草稿', 'Draft'],
      sending: ['发送中', 'Sending'],
      paused: ['已暂停', 'Paused'],
      completed: ['已完成', 'Completed'],
      cancelled: ['已取消', 'Cancelled'],
      failed: ['失败', 'Failed'],
    };
    const [lzh, len] = labelMap[status] || [status, status];
    return (
      <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${map[status] || map.draft}`}>
        {zh ? lzh : len}
      </span>
    );
  };

  const segs = audienceQuery.data?.segments;

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-zinc-200/80 bg-white p-4">
          <div className="text-xs font-medium text-zinc-500">{zh ? '总可触达联系人' : 'Reachable Audience'}</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-zinc-950">
            {segs?.all_contacts_and_customers ?? '-'}
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-400">{zh ? '已自动去重并过滤退订' : 'Deduplicated & suppressed'}</div>
        </div>
        <div className="rounded-xl border border-zinc-200/80 bg-white p-4">
          <div className="text-xs font-medium text-zinc-500">{zh ? '注册客户' : 'Registered Customers'}</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-zinc-950">
            {segs?.customers_all ?? '-'}
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-400">
            {zh ? `含已下单 ${segs?.customers_ordered ?? 0} 位` : `${segs?.customers_ordered ?? 0} with orders`}
          </div>
        </div>
        <div className="rounded-xl border border-zinc-200/80 bg-white p-4">
          <div className="text-xs font-medium text-zinc-500">{zh ? '询盘/联系线索' : 'Inquiry Leads'}</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-zinc-950">
            {segs?.leads_contacts ?? '-'}
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-400">{zh ? '来自站内询价与联系表单' : 'From quotes & contact forms'}</div>
        </div>
        <div className="rounded-xl border border-zinc-200/80 bg-white p-4">
          <div className="text-xs font-medium text-zinc-500">{zh ? '退订屏蔽名单' : 'Suppressed / Unsub'}</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-zinc-950">
            {audienceQuery.data?.unsubscribed_count ?? 0}
          </div>
          <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-emerald-600">
            <ShieldCheckIcon className="h-3.5 w-3.5" />
            <span>RFC 8058 · CAN-SPAM</span>
          </div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/80 pb-3">
        <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => setSubTab('compose')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${
              subTab === 'compose' ? 'bg-white text-zinc-950 shadow-xs font-semibold' : 'text-zinc-500 hover:text-zinc-900'
            }`}
          >
            <SparklesIcon className="h-3.5 w-3.5" />
            <span>{zh ? '新建营销邮件' : 'Compose Campaign'}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('campaigns')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${
              subTab === 'campaigns' ? 'bg-white text-zinc-950 shadow-xs font-semibold' : 'text-zinc-500 hover:text-zinc-900'
            }`}
          >
            <UserGroupIcon className="h-3.5 w-3.5" />
            <span>{zh ? `发送记录与打开率 (${campaignsQuery.data?.length ?? 0})` : `Campaigns (${campaignsQuery.data?.length ?? 0})`}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('unsubscribes')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${
              subTab === 'unsubscribes' ? 'bg-white text-zinc-950 shadow-xs font-semibold' : 'text-zinc-500 hover:text-zinc-900'
            }`}
          >
            <NoSymbolIcon className="h-3.5 w-3.5" />
            <span>{zh ? '退订屏蔽管理' : 'Suppressions'}</span>
          </button>
        </div>

        {!canSendMarketing && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700">
            {zh ? '请先在「设置」标签开启：启用邮件 + 营销邮件' : 'Enable Email + Marketing in Settings first'}
          </div>
        )}
      </div>

      {/* COMPOSE */}
      {subTab === 'compose' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="space-y-5 xl:col-span-7">
            <div className="rounded-xl border border-zinc-200/80 bg-white p-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-zinc-900">
                  {zh ? '1. 工业 B2B 营销模板（一键套用）' : '1. Industrial B2B Templates'}
                </h3>
                <span className="text-[11px] text-zinc-400">{zh ? '自动附带合规退订页脚与打开追踪' : 'Auto-injects unsubscribe footer & open tracking'}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {PRESET_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyPreset(tpl)}
                    className="rounded-lg border border-zinc-200 bg-zinc-50/70 px-3 py-2 text-left text-xs font-medium text-zinc-700 hover:border-zinc-900 hover:bg-white hover:text-zinc-950 transition-colors"
                  >
                    {zh ? tpl.zh : tpl.en}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200/80 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-zinc-900">
                  {zh ? '2. 选择目标受众与发送速率' : '2. Audience Segment & Pacing'}
                </h3>
                <span className="rounded-md bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-900 tabular-nums">
                  {zh ? `预计触达：${estimatedRecipients} 人` : `Est. recipients: ${estimatedRecipients}`}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-zinc-600">{zh ? '目标受众分组' : 'Target Audience'}</label>
                  <select
                    value={audienceType}
                    onChange={(e) => setAudienceType(e.target.value)}
                    className="block w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900"
                  >
                    {AUDIENCE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {zh ? opt.zh : opt.en}
                        {segs && opt.id in segs ? ` (${segs[opt.id as keyof typeof segs]})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-600">{zh ? '控速保护（防限流）' : 'Send Pacing'}</label>
                  <select
                    value={ratePerMinute}
                    onChange={(e) => setRatePerMinute(Number(e.target.value))}
                    className="block w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900"
                  >
                    <option value={20}>{zh ? '20 封/分钟（稳健）' : '20/min (Safe)'}</option>
                    <option value={30}>{zh ? '30 封/分钟（推荐）' : '30/min (Recommended)'}</option>
                    <option value={60}>{zh ? '60 封/分钟（快速）' : '60/min (Fast)'}</option>
                  </select>
                </div>
              </div>

              {audienceType === 'selected_customers' && (
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <input
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      placeholder={zh ? '搜索客户邮箱/姓名/公司...' : 'Search customer email, name, company...'}
                      className="w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <span className="shrink-0 text-xs text-zinc-500">
                      {zh ? `已选 ${selectedCustomerIds.length}` : `${selectedCustomerIds.length} selected`}
                    </span>
                  </div>
                  <div className="max-h-44 overflow-y-auto divide-y divide-zinc-200/70 rounded-md border border-zinc-200 bg-white">
                    {filteredCustomers.length === 0 ? (
                      <div className="p-3 text-center text-xs text-zinc-400">{zh ? '暂无匹配客户' : 'No matching customers'}</div>
                    ) : (
                      filteredCustomers.map((c) => {
                        const checked = selectedCustomerIds.includes(c.id);
                        return (
                          <label key={c.id} className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-xs hover:bg-zinc-50">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedCustomerIds((prev) =>
                                  checked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                                )
                              }
                              className="rounded border-zinc-300"
                            />
                            <span className="font-medium text-zinc-900">{c.email}</span>
                            {c.full_name && <span className="text-zinc-500">· {c.full_name}</span>}
                            {c.company && <span className="text-zinc-400">({c.company})</span>}
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {audienceType === 'custom_emails' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-600">
                    {zh ? '粘贴收件人邮箱（每行一个或逗号分隔，支持 "姓名 <email>"）' : 'Paste recipient emails (one per line or comma-separated)'}
                  </label>
                  <textarea
                    value={customEmailsRaw}
                    onChange={(e) => setCustomEmailsRaw(e.target.value)}
                    rows={4}
                    placeholder={'buyer@factory.com\nJohn Smith <john@cnc-corp.com>'}
                    className="block w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 font-mono text-xs"
                  />
                </div>
              )}
            </div>

            <div className="rounded-xl border border-zinc-200/80 bg-white p-5 space-y-4">
              <h3 className="text-sm font-semibold text-zinc-900">
                {zh ? '3. 编辑邮件内容与个性化变量' : '3. Email Content & Personalization'}
              </h3>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-600">{zh ? '活动名称（可选）' : 'Campaign Name (optional)'}</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={zh ? '如：2026年12月 FANUC 现货促销' : 'e.g. Dec 2026 FANUC Restock'}
                    className="block w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-600">{zh ? '收件箱预览摘要（Preheader）' : 'Inbox Preheader'}</label>
                  <input
                    value={preheader}
                    onChange={(e) => setPreheader(e.target.value)}
                    placeholder={zh ? '收件箱标题旁显示的引导文案' : 'Short summary shown next to subject'}
                    className="block w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600">
                  {zh ? '邮件主题（支持 {{full_name}} 等变量）' : 'Subject Line (supports {{full_name}})'}
                </label>
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="block w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm font-medium"
                />
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-medium text-zinc-600">HTML</label>
                  <div className="flex flex-wrap items-center gap-1">
                    {['{{full_name}}', '{{company}}', '{{email}}', '{{site_url}}', '{{unsubscribe_url}}'].map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => insertTag(tag)}
                        className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[11px] text-zinc-600 hover:border-zinc-400 hover:text-zinc-900"
                      >
                        +{tag}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  value={htmlContent}
                  onChange={(e) => setHtmlContent(e.target.value)}
                  rows={12}
                  className="block w-full rounded-lg border border-zinc-200 px-3 py-2 font-mono text-xs leading-relaxed"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600">
                  {zh ? '纯文本兜底版本（可选，留空自动生成）' : 'Plain-text fallback (optional)'}
                </label>
                <textarea
                  value={textContent}
                  onChange={(e) => setTextContent(e.target.value)}
                  rows={3}
                  className="block w-full rounded-lg border border-zinc-200 px-3 py-2 font-mono text-xs"
                />
              </div>

              <div className="border-t border-zinc-200/80 pt-4 space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    value={testTo}
                    onChange={(e) => setTestTo(e.target.value)}
                    placeholder={zh ? '先发一封测试邮件到你的邮箱（如 sales@vibocnc.com）' : 'Send test preview to your email first...'}
                    className="flex-1 rounded-lg border border-zinc-200 px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    disabled={testSendMutation.isPending || !testTo.trim()}
                    onClick={() => testSendMutation.mutate()}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    <CheckCircleIcon className="h-4 w-4 text-zinc-500" />
                    <span>{testSendMutation.isPending ? (zh ? '测试中...' : 'Sending...') : zh ? '发送测试预览' : 'Send Test'}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={createCampaignMutation.isPending}
                    onClick={() => createCampaignMutation.mutate(false)}
                    className="rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    {zh ? '存为草稿' : 'Save Draft'}
                  </button>
                  <button
                    type="button"
                    disabled={!canSendMarketing || createCampaignMutation.isPending || estimatedRecipients === 0}
                    onClick={() => {
                      if (
                        window.confirm(
                          zh
                            ? `确认启动营销群发？将通过后台控速队列（${ratePerMinute} 封/分钟）向约 ${estimatedRecipients} 位去重收件人发送邮件，并自动附带退订合规链接。`
                            : `Launch campaign to ~${estimatedRecipients} deduplicated recipients at ${ratePerMinute}/min?`
                        )
                      ) {
                        createCampaignMutation.mutate(true);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
                  >
                    <PaperAirplaneIcon className="h-4 w-4" />
                    <span>
                      {createCampaignMutation.isPending
                        ? zh ? '正在启动...' : 'Launching...'
                        : zh ? `立即后台群发 (${estimatedRecipients} 人)` : `Launch Campaign (${estimatedRecipients})`}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Sticky Live Inbox Preview */}
          <div className="xl:col-span-5">
            <div className="sticky top-4 rounded-xl border border-zinc-200/80 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-zinc-800">{zh ? '实时收件箱预览' : 'Live Inbox Preview'}</div>
                <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('desktop')}
                    className={`rounded-md p-1.5 ${previewMode === 'desktop' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-400'}`}
                    title="Desktop"
                  >
                    <ComputerDesktopIcon className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('mobile')}
                    className={`rounded-md p-1.5 ${previewMode === 'mobile' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-400'}`}
                    title="Mobile"
                  >
                    <DevicePhoneMobileIcon className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-zinc-200/80 bg-zinc-50 px-3 py-2 text-xs">
                <div className="truncate font-semibold text-zinc-900">{subject.replaceAll('{{full_name}}', 'Alex Chen') || '(No subject)'}</div>
                {preheader && <div className="mt-0.5 truncate text-zinc-500">{preheader}</div>}
              </div>

              <div className="flex justify-center rounded-lg border border-zinc-200/80 bg-zinc-100/70 p-2">
                <iframe
                  title="marketing-live-preview"
                  sandbox=""
                  style={{
                    width: previewMode === 'mobile' ? 375 : '100%',
                    height: 580,
                    border: '1px solid #e4e4e7',
                    borderRadius: 8,
                    background: '#fff',
                  }}
                  srcDoc={previewHtml}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CAMPAIGNS */}
      {subTab === 'campaigns' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-900">
              {zh ? '历史营销活动与实时投递进度' : 'Campaign History & Real-Time Delivery'}
            </h3>
            <button
              type="button"
              onClick={() => campaignsQuery.refetch()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <ArrowPathIcon className="h-3.5 w-3.5" />
              <span>{zh ? '刷新' : 'Refresh'}</span>
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-zinc-200/80 bg-white">
            <table className="min-w-full divide-y divide-zinc-200/80 text-sm">
              <thead>
                <tr>
                  <th className="px-4 py-3 text-left">{zh ? '活动 / 主题' : 'Campaign / Subject'}</th>
                  <th className="px-4 py-3 text-left">{zh ? '状态' : 'Status'}</th>
                  <th className="px-4 py-3 text-left">{zh ? '投递进度' : 'Delivery Progress'}</th>
                  <th className="px-4 py-3 text-left">{zh ? '打开率' : 'Open Rate'}</th>
                  <th className="px-4 py-3 text-left">{zh ? '退订' : 'Unsub'}</th>
                  <th className="px-4 py-3 text-right">{zh ? '操作' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {(campaignsQuery.data || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-xs text-zinc-400">
                      {zh ? '还没有创建营销活动，请先切换到「新建营销邮件」创建并发送。' : 'No campaigns yet. Switch to Compose Campaign to launch your first one.'}
                    </td>
                  </tr>
                ) : (
                  (campaignsQuery.data || []).map((c) => {
                    const pct = c.total_recipients > 0 ? Math.min(100, Math.round(((c.sent_count + c.failed_count) / c.total_recipients) * 100)) : 0;
                    const openRate = c.sent_count > 0 ? ((c.unique_open_count / c.sent_count) * 100).toFixed(1) : '0.0';
                    return (
                      <tr key={c.id} className="hover:bg-zinc-50/70">
                        <td className="px-4 py-3">
                          <div className="font-medium text-zinc-900">{c.name}</div>
                          <div className="max-w-xs truncate text-xs text-zinc-500">{c.subject}</div>
                          <div className="mt-0.5 text-[11px] text-zinc-400">{new Date(c.created_at).toLocaleString()}</div>
                        </td>
                        <td className="px-4 py-3">{statusBadge(c.status)}</td>
                        <td className="px-4 py-3 min-w-[180px]">
                          <div className="flex items-center justify-between text-xs tabular-nums">
                            <span className="font-medium text-zinc-800">{c.sent_count} / {c.total_recipients}</span>
                            <span className="text-zinc-400">{pct}%</span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
                            <div className="h-full rounded-full bg-zinc-900 transition-all" style={{ width: `${pct}%` }} />
                          </div>
                          {c.failed_count > 0 && (
                            <div className="mt-0.5 text-[11px] text-red-600">{zh ? `失败 ${c.failed_count}` : `${c.failed_count} failed`}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          <div className="font-semibold text-zinc-900">{openRate}%</div>
                          <div className="text-[11px] text-zinc-400">{c.unique_open_count} {zh ? '人打开' : 'unique'}</div>
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums text-zinc-600">{c.unsubscribe_count}</td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInspectId(c.id)}
                              className="rounded-md border border-zinc-200 bg-white p-1.5 text-zinc-600 hover:bg-zinc-50"
                              title={zh ? '查看收件人明细' : 'Inspect recipients'}
                            >
                              <EyeIcon className="h-4 w-4" />
                            </button>
                            {(c.status === 'draft' || c.status === 'paused') && (
                              <button
                                type="button"
                                onClick={() => actionMutation.mutate({ id: c.id, action: 'send' })}
                                className="rounded-md border border-zinc-200 bg-white p-1.5 text-emerald-700 hover:bg-emerald-50"
                                title={zh ? '启动/继续发送' : 'Start / Resume'}
                              >
                                <PlayIcon className="h-4 w-4" />
                              </button>
                            )}
                            {c.status === 'sending' && (
                              <button
                                type="button"
                                onClick={() => actionMutation.mutate({ id: c.id, action: 'pause' })}
                                className="rounded-md border border-zinc-200 bg-white p-1.5 text-amber-700 hover:bg-amber-50"
                                title={zh ? '暂停' : 'Pause'}
                              >
                                <PauseIcon className="h-4 w-4" />
                              </button>
                            )}
                            {c.status !== 'sending' && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm(zh ? '确定删除该营销活动记录？' : 'Delete this campaign?')) {
                                    actionMutation.mutate({ id: c.id, action: 'delete' });
                                  }
                                }}
                                className="rounded-md border border-zinc-200 bg-white p-1.5 text-red-600 hover:bg-red-50"
                                title={zh ? '删除' : 'Delete'}
                              >
                                <TrashIcon className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {inspectId !== null && detailQuery.data && (
            <div className="rounded-xl border border-zinc-200 bg-white p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-zinc-900">
                    {zh ? `投递明细：${detailQuery.data.campaign.name}` : `Delivery Log: ${detailQuery.data.campaign.name}`}
                  </h4>
                  <p className="text-xs text-zinc-500">{detailQuery.data.campaign.subject}</p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={recipientStatusFilter}
                    onChange={(e) => setRecipientStatusFilter(e.target.value)}
                    className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs"
                  >
                    <option value="">{zh ? '全部状态' : 'All statuses'}</option>
                    <option value="sent">{zh ? '已发送' : 'Sent'}</option>
                    <option value="opened">{zh ? '已打开' : 'Opened'}</option>
                    <option value="failed">{zh ? '失败' : 'Failed'}</option>
                    <option value="pending">{zh ? '排队中' : 'Pending'}</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setInspectId(null)}
                    className="rounded-md border border-zinc-200 p-1 text-zinc-500 hover:bg-zinc-50"
                  >
                    <XMarkIcon className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="max-h-80 overflow-y-auto rounded-lg border border-zinc-200/80">
                <table className="min-w-full divide-y divide-zinc-200/80 text-xs">
                  <thead>
                    <tr>
                      <th className="px-3 py-2 text-left">{zh ? '收件人' : 'Recipient'}</th>
                      <th className="px-3 py-2 text-left">{zh ? '来源' : 'Source'}</th>
                      <th className="px-3 py-2 text-left">{zh ? '状态' : 'Status'}</th>
                      <th className="px-3 py-2 text-left">{zh ? '打开次数' : 'Opens'}</th>
                      <th className="px-3 py-2 text-left">{zh ? '详情 / 错误' : 'Details'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {(detailQuery.data.recipients || []).map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-zinc-900">{r.email}</div>
                          {(r.full_name || r.company) && (
                            <div className="text-[11px] text-zinc-400">{[r.full_name, r.company].filter(Boolean).join(' · ')}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-zinc-500">{r.source}</td>
                        <td className="px-3 py-2">
                          <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                            r.status === 'sent' ? 'bg-emerald-50 text-emerald-700' :
                            r.status === 'failed' ? 'bg-red-50 text-red-700' : 'bg-zinc-100 text-zinc-600'
                          }`}>{r.status}</span>
                        </td>
                        <td className="px-3 py-2 tabular-nums text-zinc-700">{r.open_count}</td>
                        <td className="px-3 py-2 max-w-xs truncate text-zinc-500">
                          {r.error_message || (r.sent_at ? new Date(r.sent_at).toLocaleString() : '-')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* UNSUBSCRIBES */}
      {subTab === 'unsubscribes' && (
        <div className="rounded-xl border border-zinc-200/80 bg-white p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-zinc-900">
              {zh ? '退订与营销屏蔽名单（全站强制生效）' : 'Unsubscribe & Suppression List'}
            </h3>
            <p className="mt-0.5 text-xs text-zinc-500">
              {zh ? '此名单内的邮箱不会收到任何营销邮件（仍可正常接收注册验证码和订单通知）。' : 'Emails listed here are automatically excluded from all marketing campaigns while still receiving verification & order emails.'}
            </p>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={newUnsubEmail}
              onChange={(e) => setNewUnsubEmail(e.target.value)}
              placeholder={zh ? '手动添加屏蔽邮箱...' : 'Add email to suppress...'}
              className="flex-1 rounded-lg border border-zinc-200 px-3 py-2 text-sm"
            />
            <input
              value={newUnsubReason}
              onChange={(e) => setNewUnsubReason(e.target.value)}
              placeholder={zh ? '原因（可选）' : 'Reason (optional)'}
              className="flex-1 rounded-lg border border-zinc-200 px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={!newUnsubEmail.trim() || addUnsubMutation.isPending}
              onClick={() => addUnsubMutation.mutate()}
              className="rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
            >
              {zh ? '添加屏蔽' : 'Add'}
            </button>
          </div>

          <div className="overflow-x-auto rounded-lg border border-zinc-200/80">
            <table className="min-w-full divide-y divide-zinc-200/80 text-xs">
              <thead>
                <tr>
                  <th className="px-3 py-2 text-left">{zh ? '邮箱' : 'Email'}</th>
                  <th className="px-3 py-2 text-left">{zh ? '来源' : 'Source'}</th>
                  <th className="px-3 py-2 text-left">{zh ? '原因' : 'Reason'}</th>
                  <th className="px-3 py-2 text-left">{zh ? '时间' : 'Date'}</th>
                  <th className="px-3 py-2 text-right">{zh ? '操作' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {(unsubQuery.data || []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-zinc-400">
                      {zh ? '暂无退订记录' : 'No unsubscribed emails yet'}
                    </td>
                  </tr>
                ) : (
                  (unsubQuery.data || []).map((u) => (
                    <tr key={u.id}>
                      <td className="px-3 py-2 font-medium text-zinc-900">{u.email}</td>
                      <td className="px-3 py-2 text-zinc-500">{u.source}</td>
                      <td className="px-3 py-2 text-zinc-500">{u.reason}</td>
                      <td className="px-3 py-2 text-zinc-400">{new Date(u.created_at).toLocaleString()}</td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => removeUnsubMutation.mutate(u.id)}
                          className="text-red-600 hover:underline"
                        >
                          {zh ? '移除' : 'Remove'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
