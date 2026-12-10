'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  ShareIcon,
  LinkIcon,
  CheckIcon,
  EnvelopeIcon,
} from '@heroicons/react/24/outline';
import {
  FacebookIcon,
  LinkedInIcon,
  XIcon,
} from '@/components/icons/SocialBrandIcons';
import { usePublicI18n } from '@/lib/i18n/PublicI18nProvider';

export interface ShareButtonsProps {
  title: string;
  path: string;
  description?: string;
  variant?: 'compact' | 'card';
  entity?: 'article' | 'product';
  className?: string;
}

const SHARE_COPY: Record<
  string,
  {
    share: string;
    shareArticle: string;
    shareArticleHint: string;
    shareProduct: string;
    shareProductHint: string;
    copyLink: string;
    copied: string;
    more: string;
    email: string;
  }
> = {
  en: {
    share: 'Share',
    shareArticle: 'Share this article',
    shareArticleHint: 'Send this technical guide to your team or save it for later.',
    shareProduct: 'Share this part',
    shareProductHint: 'Forward this part number and specification to your team.',
    copyLink: 'Copy link',
    copied: 'Copied',
    more: 'More',
    email: 'Email',
  },
  zh: {
    share: '分享',
    shareArticle: '分享这篇文章',
    shareArticleHint: '将此技术文档或资讯分享给同事或社交平台。',
    shareProduct: '分享此产品',
    shareProductHint: '将该型号与规格参数快速分享给团队或采购同事。',
    copyLink: '复制链接',
    copied: '已复制',
    more: '更多',
    email: '邮件',
  },
  de: {
    share: 'Teilen',
    shareArticle: 'Artikel teilen',
    shareArticleHint: 'Teilen Sie diesen Fachbeitrag mit Ihrem Team.',
    shareProduct: 'Produkt teilen',
    shareProductHint: 'Teilen Sie diese Teilenummer mit Ihrem Team.',
    copyLink: 'Link kopieren',
    copied: 'Kopiert',
    more: 'Mehr',
    email: 'E-Mail',
  },
  es: {
    share: 'Compartir',
    shareArticle: 'Compartir este artículo',
    shareArticleHint: 'Comparte esta guía técnica con tu equipo.',
    shareProduct: 'Compartir este producto',
    shareProductHint: 'Envía este número de pieza a tu equipo.',
    copyLink: 'Copiar enlace',
    copied: 'Copiado',
    more: 'Más',
    email: 'Correo',
  },
  fr: {
    share: 'Partager',
    shareArticle: 'Partager cet article',
    shareArticleHint: 'Partagez ce guide technique avec votre équipe.',
    shareProduct: 'Partager ce produit',
    shareProductHint: 'Transférez cette référence à votre équipe.',
    copyLink: 'Copier le lien',
    copied: 'Copié',
    more: 'Plus',
    email: 'E-mail',
  },
  ja: {
    share: '共有',
    shareArticle: 'この記事を共有',
    shareArticleHint: 'この技術ガイドをチームに共有しましょう。',
    shareProduct: 'この製品を共有',
    shareProductHint: 'この型番・仕様をチームに共有できます。',
    copyLink: 'リンクをコピー',
    copied: 'コピー完了',
    more: 'その他',
    email: 'メール',
  },
  pt: {
    share: 'Compartilhar',
    shareArticle: 'Compartilhar este artigo',
    shareArticleHint: 'Compartilhe este guia técnico com sua equipe.',
    shareProduct: 'Compartilhar este produto',
    shareProductHint: 'Envie este código de peça para sua equipe.',
    copyLink: 'Copiar link',
    copied: 'Copiado',
    more: 'Mais',
    email: 'E-mail',
  },
  ru: {
    share: 'Поделиться',
    shareArticle: 'Поделиться статьёй',
    shareArticleHint: 'Отправьте это техническое руководство коллегам.',
    shareProduct: 'Поделиться товаром',
    shareProductHint: 'Перешлите этот артикул вашей команде.',
    copyLink: 'Копировать ссылку',
    copied: 'Скопировано',
    more: 'Ещё',
    email: 'Почта',
  },
};

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

function TelegramIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
    </svg>
  );
}

function RedditIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M12 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0zm5.01 4.744c.688 0 1.25.561 1.25 1.249a1.25 1.25 0 0 1-2.498.056l-2.597-.547-.8 3.747c1.824.07 3.48.632 4.674 1.488.308-.309.73-.491 1.207-.491.968 0 1.754.786 1.754 1.754 0 .716-.435 1.333-1.01 1.614a3.111 3.111 0 0 1 .042.52c0 2.694-3.13 4.87-7.004 4.87-3.874 0-7.004-2.176-7.004-4.87 0-.183.015-.366.043-.534A1.748 1.748 0 0 1 4.028 12c0-.968.786-1.754 1.754-1.754.463 0 .898.196 1.207.49 1.207-.883 2.878-1.43 4.744-1.487l.885-4.182a.342.342 0 0 1 .14-.197.35.35 0 0 1 .238-.042l2.906.617a1.214 1.214 0 0 1 1.108-.701zM9.25 12C8.561 12 8 12.562 8 13.25c0 .687.561 1.248 1.25 1.248.687 0 1.248-.561 1.248-1.249 0-.688-.561-1.249-1.249-1.249zm5.5 0c-.687 0-1.248.561-1.248 1.25 0 .687.561 1.248 1.249 1.248.688 0 1.249-.561 1.249-1.249 0-.687-.562-1.249-1.25-1.249zm-5.466 3.99a.327.327 0 0 0-.231.094.33.33 0 0 0 0 .463c.842.842 2.484.913 2.961.913.477 0 2.105-.056 2.961-.913a.361.361 0 0 0 .029-.463.33.33 0 0 0-.464 0c-.547.533-1.684.73-2.512.73-.828 0-1.979-.196-2.512-.73a.326.326 0 0 0-.232-.095z" />
    </svg>
  );
}

function resolveCanonicalUrl(path: string): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || 'https://vibocnc.com').replace(/\/+$/, '');
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export default function ShareButtons({
  title,
  path,
  description,
  variant = 'compact',
  entity = 'article',
  className = '',
}: ShareButtonsProps) {
  const { locale } = usePublicI18n();
  const copy = SHARE_COPY[locale] || SHARE_COPY.en;
  const [copied, setCopied] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);

  useEffect(() => {
    setCanNativeShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function');
  }, []);

  const shareUrl = resolveCanonicalUrl(path);
  const cleanTitle = title.trim();
  const cleanDesc = (description || '').trim();
  const encodedUrl = encodeURIComponent(shareUrl);
  const encodedTitle = encodeURIComponent(cleanTitle);
  const encodedWhatsAppText = encodeURIComponent(
    cleanDesc ? `${cleanTitle}\n${shareUrl}` : `${cleanTitle} - ${shareUrl}`
  );
  const encodedEmailBody = encodeURIComponent(
    cleanDesc ? `${cleanTitle}\n\n${cleanDesc}\n\n${shareUrl}` : `${cleanTitle}\n\n${shareUrl}`
  );

  const handleCopy = useCallback(async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = shareUrl;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  }, [shareUrl]);

  const handleNativeShare = useCallback(async () => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({
        title: cleanTitle,
        text: cleanDesc || cleanTitle,
        url: shareUrl,
      });
    } catch {
      // User dismissed share sheet
    }
  }, [cleanTitle, cleanDesc, shareUrl]);

  const platforms = [
    {
      id: 'facebook',
      name: 'Facebook',
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
      Icon: FacebookIcon,
      hoverClass: 'hover:border-[#1877F2] hover:bg-[#1877F2] hover:text-white',
    },
    {
      id: 'x',
      name: 'X',
      href: `https://x.com/intent/tweet?url=${encodedUrl}&text=${encodedTitle}`,
      Icon: XIcon,
      hoverClass: 'hover:border-slate-900 hover:bg-slate-900 hover:text-white',
    },
    {
      id: 'linkedin',
      name: 'LinkedIn',
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
      Icon: LinkedInIcon,
      hoverClass: 'hover:border-[#0A66C2] hover:bg-[#0A66C2] hover:text-white',
    },
    {
      id: 'whatsapp',
      name: 'WhatsApp',
      href: `https://wa.me/?text=${encodedWhatsAppText}`,
      Icon: WhatsAppIcon,
      hoverClass: 'hover:border-[#25D366] hover:bg-[#25D366] hover:text-white',
    },
    {
      id: 'telegram',
      name: 'Telegram',
      href: `https://t.me/share/url?url=${encodedUrl}&text=${encodedTitle}`,
      Icon: TelegramIcon,
      hoverClass: 'hover:border-[#229ED9] hover:bg-[#229ED9] hover:text-white',
    },
    ...(entity === 'article'
      ? [
          {
            id: 'reddit',
            name: 'Reddit',
            href: `https://www.reddit.com/submit?url=${encodedUrl}&title=${encodedTitle}`,
            Icon: RedditIcon,
            hoverClass: 'hover:border-[#FF4500] hover:bg-[#FF4500] hover:text-white',
          },
        ]
      : []),
    {
      id: 'email',
      name: copy.email,
      href: `mailto:?subject=${encodedTitle}&body=${encodedEmailBody}`,
      Icon: EnvelopeIcon,
      hoverClass: 'hover:border-blue-600 hover:bg-blue-600 hover:text-white',
      isMailto: true,
    },
  ];

  const iconBtnBase =
    'inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

  const buttons = (
    <div className="flex flex-wrap items-center gap-2">
      {platforms.map(({ id, name, href, Icon, hoverClass, isMailto }) => (
        <a
          key={id}
          href={href}
          target={isMailto ? undefined : '_blank'}
          rel={isMailto ? undefined : 'noopener noreferrer nofollow'}
          aria-label={`${copy.share} on ${name}`}
          title={`${copy.share} on ${name}`}
          className={`${iconBtnBase} ${hoverClass}`}
        >
          <Icon className="h-4 w-4" />
        </a>
      ))}

      <button
        type="button"
        onClick={handleCopy}
        aria-label={copied ? copy.copied : copy.copyLink}
        title={copied ? copy.copied : copy.copyLink}
        className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
          copied
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950'
        }`}
      >
        {copied ? (
          <CheckIcon className="h-4 w-4 shrink-0 text-emerald-600" />
        ) : (
          <LinkIcon className="h-4 w-4 shrink-0 text-slate-500" />
        )}
        <span>{copied ? copy.copied : copy.copyLink}</span>
      </button>

      {canNativeShare && (
        <button
          type="button"
          onClick={handleNativeShare}
          aria-label={copy.more}
          title={copy.more}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <ShareIcon className="h-4 w-4 shrink-0" />
          <span>{copy.more}</span>
        </button>
      )}
    </div>
  );

  if (variant === 'card') {
    const heading = entity === 'product' ? copy.shareProduct : copy.shareArticle;
    const hint = entity === 'product' ? copy.shareProductHint : copy.shareArticleHint;
    return (
      <div
        className={`rounded-xl border border-slate-200 bg-slate-50/80 p-4 sm:p-5 ${className}`}
        aria-label={heading}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ShareIcon className="h-4 w-4 text-[var(--site-primary)]" />
              <span>{heading}</span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
          </div>
          {buttons}
        </div>
      </div>
    );
  }

  return (
    <div className={`flex flex-wrap items-center gap-2.5 ${className}`} aria-label={copy.share}>
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
        <ShareIcon className="h-4 w-4 text-slate-400" />
        <span>{copy.share}</span>
      </span>
      {buttons}
    </div>
  );
}
