import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { AdminUser } from '@/types';
import { AuthService } from '@/services/auth.service';

interface AuthState {
  user: AdminUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
}

interface AuthActions {
  login: (credentials: { username: string; password: string }) => Promise<void>;
  logout: () => void;
  setUser: (user: AdminUser | null) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  clearError: () => void;
  checkAuth: (force?: boolean) => Promise<void>;
}

// Keep session verification fast and non-blocking across admin route switches:
// - Deduplicate concurrent profile checks.
// - Revalidate at most once every 60s unless forced.
// - Never blank an already-authenticated UI into a full-screen spinner during
//   background verification.
const AUTH_VERIFY_TTL_MS = 60 * 1000;
let lastVerifiedAt = 0;
let inFlightVerify: Promise<void> | null = null;

export const useAuthStore = create<AuthState & AuthActions>()(
  persist(
    (set, get) => ({
      // State
      user: null,
      isAuthenticated: false,
      isLoading: false,
      error: null,

      // Actions
      login: async (credentials) => {
        try {
          set({ isLoading: true, error: null });
          const response = await AuthService.login(credentials);
          lastVerifiedAt = Date.now();
          set({
            user: response.user,
            isAuthenticated: true,
            isLoading: false,
          });
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : 'Login failed';
          set({
            error: message,
            isLoading: false,
          });
          throw error;
        }
      },

      logout: () => {
        lastVerifiedAt = 0;
        inFlightVerify = null;
        AuthService.logout();
        set({
          user: null,
          isAuthenticated: false,
          error: null,
        });
      },

      setUser: (user) => {
        if (user) {
          lastVerifiedAt = Date.now();
        }
        set({
          user,
          isAuthenticated: !!user,
        });
      },

      setLoading: (loading) => {
        set({ isLoading: loading });
      },

      setError: (error) => {
        set({ error });
      },

      clearError: () => {
        set({ error: null });
      },

      checkAuth: async (force = false) => {
        const hasSessionCookie = AuthService.isAuthenticated();

        if (!hasSessionCookie) {
          lastVerifiedAt = 0;
          set({
            user: null,
            isAuthenticated: false,
            isLoading: false,
          });
          return;
        }

        const currentState = get();
        const hasCachedUser = Boolean(currentState.user && currentState.isAuthenticated);

        // Freshly verified session: skip redundant /auth/profile round-trip completely.
        if (!force && hasCachedUser && Date.now() - lastVerifiedAt < AUTH_VERIFY_TTL_MS) {
          if (currentState.isLoading) {
            set({ isLoading: false });
          }
          return;
        }

        // Deduplicate overlapping checks triggered by concurrent mounts.
        if (inFlightVerify) {
          return inFlightVerify;
        }

        // Only block the UI with a loading screen on a cold start where we have
        // no cached user yet. When we already have a cached user, verify silently
        // in the background so navigation feels instantaneous.
        if (!hasCachedUser) {
          set({ isLoading: true });
        }

        inFlightVerify = (async () => {
          try {
            const userProfile = await AuthService.getProfile();
            lastVerifiedAt = Date.now();
            set({
              user: userProfile,
              isAuthenticated: true,
              isLoading: false,
            });
          } catch {
            lastVerifiedAt = 0;
            AuthService.logout();
            set({
              user: null,
              isAuthenticated: false,
              isLoading: false,
            });
          } finally {
            inFlightVerify = null;
          }
        })();

        return inFlightVerify;
      },
    }),
    {
      name: 'auth-storage',
      partialize: (state) => ({
        user: state.user,
        isAuthenticated: state.isAuthenticated,
      }),
    }
  )
);

// Selectors
export const useAuth = () => {
  const store = useAuthStore();
  return {
    user: store.user,
    isAuthenticated: store.isAuthenticated,
    isLoading: store.isLoading,
    error: store.error,
    login: store.login,
    logout: store.logout,
    setUser: store.setUser,
    setLoading: store.setLoading,
    setError: store.setError,
    clearError: store.clearError,
    checkAuth: store.checkAuth,
  };
};

// Helper hooks
export const useUser = () => useAuthStore((state) => state.user);
export const useIsAuthenticated = () => useAuthStore((state) => state.isAuthenticated);
export const useAuthLoading = () => useAuthStore((state) => state.isLoading);
export const useAuthError = () => useAuthStore((state) => state.error);
