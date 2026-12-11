'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  ArrowDownTrayIcon,
  ArrowUpTrayIcon,
  CircleStackIcon,
  ExclamationTriangleIcon,
  PhotoIcon,
  CubeIcon,
  BoltIcon,
} from '@heroicons/react/24/outline';

import AdminLayout from '@/components/admin/AdminLayout';
import ProductCatalogTransferPanel from '@/components/admin/ProductCatalogTransferPanel';
import { BackupService } from '@/services';
import { useAdminI18n } from '@/lib/admin-i18n';

function formatBytes(bytes: number) {
  if (!bytes || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export default function AdminBackupPage() {
  const { t, locale } = useAdminI18n();
  const zh = locale === 'zh';

  const [dbMode, setDbMode] = useState<'slim' | 'full'>('slim');
  const [dbZip, setDbZip] = useState<File | null>(null);
  const [mediaZip, setMediaZip] = useState<File | null>(null);
  const [dbConfirm, setDbConfirm] = useState(false);
  const [mediaConfirm, setMediaConfirm] = useState(false);
  const [dbUploadPct, setDbUploadPct] = useState(0);
  const [mediaUploadPct, setMediaUploadPct] = useState(0);

  const { data: info } = useQuery({
    queryKey: ['admin', 'backup', 'info'],
    queryFn: () => BackupService.getBackupInfo(),
    staleTime: 30_000,
  });

  const dbZipLabel = useMemo(() => {
    if (!dbZip) return t('backup.noFile', 'No file selected');
    return `${dbZip.name} (${formatBytes(dbZip.size)})`;
  }, [dbZip, t]);

  const mediaZipLabel = useMemo(() => {
    if (!mediaZip) return t('backup.noFile', 'No file selected');
    return `${mediaZip.name} (${formatBytes(mediaZip.size)})`;
  }, [mediaZip, t]);

  const downloadDbMutation = useMutation({
    mutationFn: (mode: 'slim' | 'full') => BackupService.downloadDbZip(mode),
    onSuccess: () => {
      toast.success(
        zh
          ? '已启动浏览器原生流式下载，请在浏览器下载栏查看实时进度'
          : 'Native streaming download started — check your browser downloads bar'
      );
    },
    onError: (error: unknown) => toast.error(errorMessage(error, t('backup.downloadFailed', 'Download failed'))),
  });

  const downloadMediaMutation = useMutation({
    mutationFn: () => BackupService.downloadMediaZip(),
    onSuccess: () => {
      toast.success(
        zh
          ? '媒体库零重压流式下载已启动，请在浏览器下载栏查看进度'
          : 'Zero-recompression media streaming download started'
      );
    },
    onError: (error: unknown) => toast.error(errorMessage(error, t('backup.downloadFailed', 'Download failed'))),
  });

  const restoreDbMutation = useMutation({
    mutationFn: (file: File) => {
      setDbUploadPct(0);
      return BackupService.restoreDbZip(file, (pct) => setDbUploadPct(pct));
    },
    onSuccess: () => {
      toast.success(t('backup.dbRestoreOk', 'Database restored successfully'));
      setDbZip(null);
      setDbConfirm(false);
      setDbUploadPct(0);
    },
    onError: (error: unknown) => {
      setDbUploadPct(0);
      toast.error(errorMessage(error, t('backup.restoreFailed', 'Restore failed')));
    },
  });

  const restoreMediaMutation = useMutation({
    mutationFn: (file: File) => {
      setMediaUploadPct(0);
      return BackupService.restoreMediaZip(file, (pct) => setMediaUploadPct(pct));
    },
    onSuccess: () => {
      toast.success(t('backup.mediaRestoreOk', 'Media library restored successfully'));
      setMediaZip(null);
      setMediaConfirm(false);
      setMediaUploadPct(0);
    },
    onError: (error: unknown) => {
      setMediaUploadPct(0);
      toast.error(errorMessage(error, t('backup.restoreFailed', 'Restore failed')));
    },
  });

  const busy =
    downloadDbMutation.isPending ||
    downloadMediaMutation.isPending ||
    restoreDbMutation.isPending ||
    restoreMediaMutation.isPending;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('nav.backup', 'Backup & Restore')}</h1>
          <p className="mt-1 text-sm text-gray-500">
            {zh
              ? '全链路直出流式备份（零临时文件、零浏览器内存占用、免超时）与原子级安全恢复。'
              : t('backup.subtitle', 'Streaming zero-temp backups and atomic crash-safe restores.')}
          </p>
        </div>

        {/* Live Storage & Speed Diagnostics Strip */}
        {info && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                <CircleStackIcon className="h-4 w-4 text-blue-600" />
                {zh ? '数据库总体积' : 'Database Total Size'}
              </div>
              <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                {formatBytes(info.db_total_bytes)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {zh
                  ? `精简模式仅 ${formatBytes(info.db_slim_bytes)}（省 ${formatBytes(info.db_log_bytes)} 日志）`
                  : `Slim mode: ${formatBytes(info.db_slim_bytes)} (skips ${formatBytes(info.db_log_bytes)} logs)`}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                <CubeIcon className="h-4 w-4 text-indigo-600" />
                {zh ? '在库商品总数' : 'Products in Catalog'}
              </div>
              <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                {info.product_count.toLocaleString()}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {zh ? '流式分批导出/导入（恒定低内存）' : 'Streamed in 1,000-row batches (constant RAM)'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                <PhotoIcon className="h-4 w-4 text-emerald-600" />
                {zh ? '媒体库真实体积' : 'Media Library Size'}
              </div>
              <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                {formatBytes(info.media_bytes)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {zh
                  ? `${info.media_files.toLocaleString()} 个文件（自动跳过临时目录，图片免重压）`
                  : `${info.media_files.toLocaleString()} files (excludes .imports, store mode)`}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-4 shadow-2xs">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
                <BoltIcon className="h-4 w-4 text-emerald-600" />
                {zh ? '引擎优化状态' : 'Engine Optimizations'}
              </div>
              <div className="mt-1 text-sm font-bold text-emerald-900">
                {zh ? '流式直下 · 防 OOM · 原子恢复' : 'Streaming · OOM-Safe · Atomic'}
              </div>
              <div className="mt-0.5 text-xs text-emerald-700">
                {zh ? '秒级首字节输出，不再触发 524 超时' : 'Sub-second TTFB; zero browser Blob crash'}
              </div>
            </div>
          </div>
        )}

        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
          <div className="flex items-start gap-3">
            <ExclamationTriangleIcon className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" />
            <div className="text-sm text-amber-900">
              <div className="font-semibold">{t('backup.warningTitle', 'Warning')}</div>
              <div className="mt-1">
                {t('backup.warningBody', 'Restore will overwrite data. Please backup first and proceed carefully.')}
              </div>
            </div>
          </div>
        </div>

        <ProductCatalogTransferPanel />

        {/* Database */}
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">{t('backup.db.title', 'Database')}</h2>
            <p className="text-sm text-gray-500">
              {zh
                ? '直接从 MySQL 流式压缩输出 ZIP（含 db.sql，自动兼容 MySQL 8 / MariaDB），恢复支持 .zip / .sql / .sql.gz 且自动清理缓存。'
                : t('backup.db.desc', 'Streaming MySQL backup (ZIP with db.sql). Restore accepts .zip, .sql, or .sql.gz.')}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1 text-xs">
              <button
                type="button"
                onClick={() => setDbMode('slim')}
                className={`rounded-md px-3 py-1.5 font-semibold transition-colors ${
                  dbMode === 'slim' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {zh ? '精简业务备份（推荐 · 提速 2-3x）' : 'Slim Business Backup (Recommended)'}
              </button>
              <button
                type="button"
                onClick={() => setDbMode('full')}
                className={`rounded-md px-3 py-1.5 font-semibold transition-colors ${
                  dbMode === 'full' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {zh ? '完整全库备份（含日志）' : 'Full Backup (Incl. Logs)'}
              </button>
            </div>

            <button
              disabled={busy}
              onClick={() => downloadDbMutation.mutate(dbMode)}
              className="inline-flex items-center px-4 py-2 rounded-md text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
            >
              <ArrowDownTrayIcon className="h-4 w-4 mr-2" />
              {dbMode === 'slim'
                ? zh
                  ? '下载精简数据库备份'
                  : 'Download Slim DB Backup'
                : t('backup.downloadDb', 'Download Full DB Backup')}
            </button>
          </div>
          {dbMode === 'slim' && (
            <p className="text-xs text-slate-500">
              {zh
                ? '精简模式保留所有业务数据（产品、订单、客户、文章、设置、分类、媒体记录）及全部表结构，仅跳过 visitor_logs / SEO 任务明细等可再生大日志表数据，恢复 100% 完整可用。'
                : 'Slim mode keeps all business tables and full schema DDL, skipping only regenerable log table rows.'}
            </p>
          )}

          <div className="border-t border-gray-200 pt-4 space-y-3">
            <div className="text-sm font-medium text-gray-900">{t('backup.restoreDb', 'Restore DB Backup')}</div>

            <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
              <input
                type="file"
                accept=".zip,.sql,.gz,application/zip,application/gzip"
                onChange={(e) => setDbZip(e.target.files?.[0] || null)}
                className="block w-full text-sm text-gray-700"
              />
              <div className="text-sm text-gray-500 sm:w-[320px] truncate">{dbZipLabel}</div>
            </div>

            {restoreDbMutation.isPending && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-slate-600">
                  <span>
                    {dbUploadPct < 100
                      ? zh
                        ? `正在上传备份文件… ${dbUploadPct}%`
                        : `Uploading backup… ${dbUploadPct}%`
                      : zh
                        ? '上传完成，正在导入 MySQL 并刷新缓存…'
                        : 'Uploaded — restoring MySQL & clearing caches…'}
                  </span>
                  <span>{dbUploadPct}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                  <div className="h-full bg-red-600 transition-all" style={{ width: `${dbUploadPct}%` }} />
                </div>
              </div>
            )}

            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={dbConfirm}
                onChange={(e) => setDbConfirm(e.target.checked)}
              />
              {t('backup.confirmDb', 'I understand this will overwrite the database')}
            </label>

            <button
              disabled={busy || !dbZip || !dbConfirm}
              onClick={() => dbZip && restoreDbMutation.mutate(dbZip)}
              className="inline-flex items-center px-4 py-2 rounded-md text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-60"
            >
              <ArrowUpTrayIcon className="h-4 w-4 mr-2" />
              {restoreDbMutation.isPending
                ? zh
                  ? '恢复中…'
                  : 'Restoring…'
                : t('backup.restoreNow', 'Restore Now')}
            </button>
          </div>
        </div>

        {/* Media */}
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">{t('backup.media.title', 'Media Library')}</h2>
            <p className="text-sm text-gray-500">
              {zh
                ? '图片/PDF 采用零重压 Store 模式直出流式打包（提速 5-10x），自动排除临时目录；恢复采用原子目录切换，异常自动回滚防丢失。'
                : t('backup.media.desc', 'Streaming media backup (Store mode for images, excludes .imports) with atomic rollback-safe restore.')}
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              disabled={busy}
              onClick={() => downloadMediaMutation.mutate()}
              className="inline-flex items-center px-4 py-2 rounded-md text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
            >
              <ArrowDownTrayIcon className="h-4 w-4 mr-2" />
              {t('backup.downloadMedia', 'Download Media Backup')}
            </button>
          </div>

          <div className="border-t border-gray-200 pt-4 space-y-3">
            <div className="text-sm font-medium text-gray-900">{t('backup.restoreMedia', 'Restore Media Backup')}</div>

            <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
              <input
                type="file"
                accept=".zip,application/zip"
                onChange={(e) => setMediaZip(e.target.files?.[0] || null)}
                className="block w-full text-sm text-gray-700"
              />
              <div className="text-sm text-gray-500 sm:w-[320px] truncate">{mediaZipLabel}</div>
            </div>

            {restoreMediaMutation.isPending && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-slate-600">
                  <span>
                    {mediaUploadPct < 100
                      ? zh
                        ? `正在上传媒体包… ${mediaUploadPct}%`
                        : `Uploading media ZIP… ${mediaUploadPct}%`
                      : zh
                        ? '上传完成，正在解压并原子替换媒体目录…'
                        : 'Uploaded — extracting & atomically swapping media…'}
                  </span>
                  <span>{mediaUploadPct}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                  <div className="h-full bg-red-600 transition-all" style={{ width: `${mediaUploadPct}%` }} />
                </div>
              </div>
            )}

            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={mediaConfirm}
                onChange={(e) => setMediaConfirm(e.target.checked)}
              />
              {t('backup.confirmMedia', 'I understand this will overwrite the media library')}
            </label>

            <button
              disabled={busy || !mediaZip || !mediaConfirm}
              onClick={() => mediaZip && restoreMediaMutation.mutate(mediaZip)}
              className="inline-flex items-center px-4 py-2 rounded-md text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-60"
            >
              <ArrowUpTrayIcon className="h-4 w-4 mr-2" />
              {restoreMediaMutation.isPending
                ? zh
                  ? '恢复中…'
                  : 'Restoring…'
                : t('backup.restoreNow', 'Restore Now')}
            </button>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
