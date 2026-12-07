'use client';

import { usePathname } from 'next/navigation';
import { AdminI18nProvider } from '@/lib/admin-i18n';
import { Toaster } from 'react-hot-toast';
import { ReactQueryProvider } from '@/lib/react-query';
import { AdminPersistentShell } from '@/components/admin/AdminLayout';

const PUBLIC_ADMIN_PATHS = ['/admin/login', '/admin/forgot-password'];

function AdminShellRouter({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isPublicAuthPage = PUBLIC_ADMIN_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + '/')
  );

  if (isPublicAuthPage) {
    return <>{children}</>;
  }

  return <AdminPersistentShell>{children}</AdminPersistentShell>;
}

export default function AdminProviders({ children }: { children: React.ReactNode }) {
  return (
    <ReactQueryProvider>
      <AdminI18nProvider>
        <AdminShellRouter>{children}</AdminShellRouter>
      </AdminI18nProvider>
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 3800,
          style: {
            background: '#0f172a',
            color: '#f8fafc',
            border: '1px solid rgba(148, 163, 184, 0.2)',
            borderRadius: '12px',
            fontSize: '13px',
            boxShadow: '0 16px 32px -12px rgba(15, 23, 42, 0.45)',
          },
          success: { duration: 3000, iconTheme: { primary: '#10B981', secondary: '#fff' } },
          error: { duration: 5000, iconTheme: { primary: '#EF4444', secondary: '#fff' } },
        }}
      />
    </ReactQueryProvider>
  );
}
