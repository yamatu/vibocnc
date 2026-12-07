'use client';

import { useEffect, ReactNode, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/auth.store';
import { usePermissions } from '@/hooks/useAuth';
import { toast } from 'react-hot-toast';

interface AuthGuardProps {
  children: ReactNode;
  requiredRole?: string | string[];
  fallback?: ReactNode;
}

export function AuthGuard({ children, requiredRole, fallback }: AuthGuardProps) {
  const router = useRouter();
  const { isAuthenticated, user, checkAuth, isLoading } = useAuthStore();
  const { hasRole } = usePermissions();
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    setInitialized(true);
    void checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (!initialized) return;

    if (!isLoading) {
      if (!isAuthenticated) {
        router.push('/admin/login');
        return;
      }

      if (requiredRole && !hasRole(requiredRole)) {
        toast.error('You do not have permission to access this page');
        router.push('/admin');
        return;
      }
    }
  }, [initialized, isAuthenticated, user, requiredRole, router, hasRole, isLoading]);

  // Only show the cold-start screen if we have not yet authenticated or lack role.
  if ((!isAuthenticated && (isLoading || !initialized)) || !isAuthenticated || (requiredRole && !hasRole(requiredRole))) {
    return fallback || <AuthGuardFallback />;
  }

  return <>{children}</>;
}

function AuthGuardFallback() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#09111f] text-slate-200 px-4">
      <div className="flex flex-col items-center gap-4">
        <div className="relative flex h-12 w-12 items-center justify-center">
          <span className="absolute inset-0 rounded-2xl bg-blue-500/20 animate-ping" />
          <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 shadow-lg shadow-blue-500/30">
            <span className="h-5 w-5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
          </div>
        </div>
        <div className="text-center">
          <p className="text-sm font-semibold tracking-wide text-white">Vibocnc Control Center</p>
          <p className="mt-1 text-xs text-slate-400">Verifying workspace session...</p>
        </div>
      </div>
    </div>
  );
}

// Higher-order component for protecting pages
export function withAuth<P extends object>(
  Component: React.ComponentType<P>,
  requiredRole?: string | string[]
) {
  return function AuthenticatedComponent(props: P) {
    return (
      <AuthGuard requiredRole={requiredRole}>
        <Component {...props} />
      </AuthGuard>
    );
  };
}

// Role-based component wrapper
interface RoleGuardProps {
  children: ReactNode;
  allowedRoles: string | string[];
  fallback?: ReactNode;
}

export function RoleGuard({ children, allowedRoles, fallback }: RoleGuardProps) {
  const { hasRole } = usePermissions();

  if (!hasRole(allowedRoles)) {
    return fallback || (
      <div className="text-center py-8">
        <p className="text-gray-500">You do not have permission to view this content.</p>
      </div>
    );
  }

  return <>{children}</>;
}

// Admin only wrapper
export function AdminOnly({ children, fallback }: { children: ReactNode; fallback?: ReactNode }) {
  return (
    <RoleGuard allowedRoles="admin" fallback={fallback}>
      {children}
    </RoleGuard>
  );
}

// Editor and Admin wrapper
export function EditorOnly({ children, fallback }: { children: ReactNode; fallback?: ReactNode }) {
  return (
    <RoleGuard allowedRoles={['admin', 'editor']} fallback={fallback}>
      {children}
    </RoleGuard>
  );
}

export default AuthGuard;
