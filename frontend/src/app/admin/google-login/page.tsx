'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import AdminLayout from '@/components/admin/AdminLayout';
import { useAdminI18n } from '@/lib/admin-i18n';
import { GoogleLoginService, type UpdateGoogleLoginSettingRequest } from '@/services/google-login.service';

type TestResult = { ok: boolean; message: string } | null;

function errorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message || e?.message || fallback;
}

function CopyRow({ label, value, L }: { label: string; value: string; L: (zh: string, en: string) => string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(L('已复制', 'Copied'));
    } catch {
      toast.error(L('复制失败，请手动选择复制', 'Copy failed, please copy manually'));
    }
  };
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-gray-600">{label}</div>
      <div className="flex items-stretch gap-2">
        <code className="flex-1 select-all break-all rounded-md border border-gray-200 bg-white px-3 py-2 font-mono text-xs text-gray-900">
          {value || '—'}
        </code>
        <button
          type="button"
          onClick={copy}
          disabled={!value}
          className="shrink-0 rounded-md border border-gray-300 bg-white px-3 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          {L('复制', 'Copy')}
        </button>
      </div>
    </div>
  );
}

export default function AdminGoogleLoginPage() {
  const { locale } = useAdminI18n();
  const L = (zh: string, en: string) => (locale === 'zh' ? zh : en);
  const qc = useQueryClient();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['google-login', 'settings'],
    queryFn: () => GoogleLoginService.getSettings(),
  });

  const [enabled, setEnabled] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [redirectUrl, setRedirectUrl] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [testResult, setTestResult] = useState<TestResult>(null);

  useEffect(() => {
    if (!data) return;
    setEnabled(data.enabled);
    setClientId(data.client_id || '');
    setRedirectUrl(data.redirect_url || '');
    if (data.redirect_url) setShowAdvanced(true);
  }, [data]);

  const save = useMutation({
    mutationFn: (payload: UpdateGoogleLoginSettingRequest) => GoogleLoginService.updateSettings(payload),
    onSuccess: async (saved) => {
      toast.success(saved.active ? L('已保存，Google 登录已生效', 'Saved — Google sign-in is live') : L('已保存', 'Saved'));
      setClientSecret('');
      setTestResult(null);
      await qc.invalidateQueries({ queryKey: ['google-login'] });
    },
  });

  const test = useMutation({
    mutationFn: () => GoogleLoginService.test(),
    onSuccess: (msg) => setTestResult({ ok: true, message: msg || L('验证通过', 'Credentials are valid') }),
    onError: (err) => setTestResult({ ok: false, message: errorMessage(err, L('测试失败', 'Test failed')) }),
  });

  const submit = () => {
    const payload: UpdateGoogleLoginSettingRequest = {
      enabled,
      client_id: clientId.trim(),
      redirect_url: redirectUrl.trim(),
    };
    if (clientSecret.trim()) payload.client_secret = clientSecret.trim();
    save.mutate(payload);
  };

  const sourceLabel = (s?: string) =>
    s === 'database'
      ? L('后台设置', 'Admin settings')
      : s === 'env'
        ? L('服务器 .env（旧方式）', 'Server .env (legacy)')
        : L('未配置', 'Not configured');

  const inputCls =
    'block w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm shadow-sm focus:border-yellow-500 focus:ring-yellow-500';

  return (
    <AdminLayout>
      <div className="max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{L('Google 登录', 'Google Sign-in')}</h1>
          <p className="mt-1 text-sm text-gray-600">
            {L(
              '启用后，客户可以在登录页和注册页点击「Continue with Google」直接注册并登录。新邮箱会自动创建账号，已注册的邮箱直接登录原账号。在这里填写后立即生效，无需修改 .env 或重启服务。',
              'When enabled, customers can sign up and sign in with "Continue with Google" on the login and register pages. New emails get an account automatically; existing emails sign in to their account. Changes apply immediately — no .env edit or restart needed.',
            )}
          </p>
        </div>

        {isLoading ? (
          <div className="rounded-lg bg-white p-6 shadow">{L('加载中...', 'Loading...')}</div>
        ) : isError || !data ? (
          <div className="rounded-lg bg-white p-6 shadow">
            <p className="text-sm text-red-600">{L('加载失败', 'Failed to load')}</p>
            <button type="button" onClick={() => refetch()} className="mt-3 rounded-md border border-gray-200 px-3 py-2 text-sm">
              {L('重试', 'Retry')}
            </button>
          </div>
        ) : (
          <>
            {/* Status */}
            <div className={`flex items-center gap-3 rounded-lg border p-4 ${data.active ? 'border-green-200 bg-green-50' : 'border-gray-200 bg-white'}`}>
              <span className={`inline-block h-2.5 w-2.5 rounded-full ${data.active ? 'bg-green-500' : 'bg-gray-400'}`} />
              <div className="text-sm">
                <div className="font-semibold text-gray-900">
                  {data.active ? L('已生效：前台显示 Google 按钮', 'Active: the Google button is shown on the storefront') : L('未生效：前台不显示 Google 按钮', 'Inactive: the Google button is hidden')}
                </div>
                <div className="text-xs text-gray-500">
                  {L('配置来源：', 'Source: ')}
                  {sourceLabel(data.source)}
                  {data.source === 'env' && L('（在这里保存客户端 ID 后，将以后台设置为准）', ' (once a Client ID is saved here, admin settings take over)')}
                </div>
              </div>
            </div>

            {/* Step 1: Google console values */}
            <div className="space-y-4 rounded-lg bg-white p-6 shadow">
              <div>
                <div className="text-sm font-semibold text-gray-900">{L('第 1 步：在 Google 控制台创建客户端', 'Step 1: Create the client in Google Cloud Console')}</div>
                <p className="mt-1 text-xs leading-relaxed text-gray-500">
                  {L(
                    '打开 Google Cloud Console → API 和服务 → 凭据 → 创建凭据 → OAuth 客户端 ID，应用类型选「Web 应用」，把下面两项原样复制进去（末尾不要加 /）。',
                    'Open Google Cloud Console → APIs & Services → Credentials → Create credentials → OAuth client ID, choose "Web application", and paste the two values below exactly (no trailing slash).',
                  )}
                </p>
              </div>
              <div className="space-y-3 rounded-md border border-blue-200 bg-blue-50 p-4">
                <CopyRow label={L('已获授权的 JavaScript 来源', 'Authorized JavaScript origins')} value={data.javascript_origin} L={L} />
                <CopyRow label={L('已获授权的重定向 URI', 'Authorized redirect URIs')} value={data.effective_redirect_url} L={L} />
              </div>
              <p className="text-xs leading-relaxed text-amber-700">
                {L(
                  '还需要在「OAuth 权限请求页面 / 目标对象」把发布状态改成「正式版（In production）」，否则只有测试用户能登录。本功能只申请 email、profile 基本权限，不需要 Google 审核。',
                  'Also set the OAuth consent screen / Audience publishing status to "In production"; otherwise only test users can sign in. Only the basic email and profile scopes are used, so no Google review is needed.',
                )}
              </p>
            </div>

            {/* Step 2: credentials */}
            <div className="space-y-5 rounded-lg bg-white p-6 shadow">
              <div className="text-sm font-semibold text-gray-900">{L('第 2 步：填写客户端 ID 和密钥', 'Step 2: Enter the Client ID and Secret')}</div>

              <label className="block">
                <span className="mb-1 block text-sm font-medium text-gray-700">{L('客户端 ID（Client ID）', 'Client ID')}</span>
                <input
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder="1234567890-xxxxxxxx.apps.googleusercontent.com"
                  spellCheck={false}
                  className={inputCls}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-sm font-medium text-gray-700">{L('客户端密钥（Client Secret）', 'Client Secret')}</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                  placeholder={data.has_client_secret ? L('已配置，输入新值可替换', 'Configured — enter a new value to replace') : 'GOCSPX-...'}
                  spellCheck={false}
                  className={inputCls}
                />
                <span className="mt-1 block text-xs text-gray-500">
                  {L('密钥在服务器端加密保存，不会再回传到浏览器。', 'The secret is encrypted on the server and never sent back to the browser.')}
                </span>
              </label>

              <div className="flex items-center justify-between rounded-md border border-gray-200 p-4">
                <div>
                  <div className="text-sm font-semibold text-gray-900">{L('启用 Google 登录', 'Enable Google sign-in')}</div>
                  <div className="text-xs text-gray-500">{L('关闭后前台立即隐藏 Google 按钮，原有邮箱登录不受影响。', 'Turning it off hides the button immediately; email login is unaffected.')}</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  onClick={() => setEnabled((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${enabled ? 'bg-yellow-500' : 'bg-gray-300'}`}
                >
                  <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
                </button>
              </div>

              <div>
                <button type="button" onClick={() => setShowAdvanced((v) => !v)} className="text-xs font-medium text-gray-600 underline-offset-2 hover:underline">
                  {showAdvanced ? L('收起高级设置', 'Hide advanced') : L('高级设置（自定义重定向 URI）', 'Advanced (custom redirect URI)')}
                </button>
                {showAdvanced && (
                  <label className="mt-3 block">
                    <span className="mb-1 block text-sm font-medium text-gray-700">{L('重定向 URI（可选）', 'Redirect URI (optional)')}</span>
                    <input
                      value={redirectUrl}
                      onChange={(e) => setRedirectUrl(e.target.value)}
                      placeholder={data.default_redirect_url}
                      spellCheck={false}
                      className={inputCls}
                    />
                    <span className="mt-1 block text-xs text-gray-500">
                      {L('留空使用默认值。只有更换域名时才需要改，改完要同步到 Google 控制台。', 'Leave empty to use the default. Only change it if the domain changes, and update Google Cloud Console to match.')}
                    </span>
                  </label>
                )}
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                {data.has_client_secret && (
                  <button
                    type="button"
                    disabled={save.isPending}
                    onClick={() => {
                      if (window.confirm(L('确定清除客户端密钥并关闭 Google 登录？', 'Clear the client secret and disable Google sign-in?'))) {
                        save.mutate({ enabled: false, clear_secret: true });
                      }
                    }}
                    className="rounded-md border border-red-200 bg-white px-4 py-2 text-sm text-red-600 hover:bg-red-50"
                  >
                    {L('清除密钥', 'Clear secret')}
                  </button>
                )}
                <button
                  type="button"
                  disabled={save.isPending}
                  onClick={submit}
                  className="rounded-md bg-yellow-500 px-4 py-2 text-sm font-semibold text-black hover:bg-yellow-600 disabled:opacity-60"
                >
                  {save.isPending ? L('保存中...', 'Saving...') : L('保存', 'Save')}
                </button>
              </div>
            </div>

            {/* Step 3: test */}
            <div className="space-y-3 rounded-lg bg-white p-6 shadow">
              <div className="text-sm font-semibold text-gray-900">{L('第 3 步：测试连接', 'Step 3: Test the connection')}</div>
              <p className="text-xs text-gray-500">
                {L(
                  '服务器会用已保存的 ID 和密钥向 Google 发一次验证请求（不涉及任何用户数据），检查密钥是否正确。启用前也可以先测试。',
                  'The server sends one verification request to Google with the saved ID and secret (no user data involved) to check they are correct. You can test before enabling.',
                )}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={test.isPending || !(data.client_id || data.source === 'env')}
                  onClick={() => {
                    setTestResult(null);
                    test.mutate();
                  }}
                  className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
                >
                  {test.isPending ? L('测试中...', 'Testing...') : L('测试', 'Test')}
                </button>
                {data.active && (
                  <a href="/login" target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-blue-600 hover:underline">
                    {L('打开前台登录页实际试一下 ↗', 'Try it on the storefront login page ↗')}
                  </a>
                )}
              </div>
              {testResult && (
                <div className={`rounded-md border p-3 text-sm ${testResult.ok ? 'border-green-200 bg-green-50 text-green-800' : 'border-red-200 bg-red-50 text-red-700'}`}>
                  {testResult.message}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
