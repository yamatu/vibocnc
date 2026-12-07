import { apiClient } from '@/lib/api';
import type { APIResponse } from '@/types';

export interface GoogleLoginSetting {
  enabled: boolean;
  client_id: string;
  has_client_secret: boolean;
  /** Stored override; empty means the site default is used. */
  redirect_url: string;
  default_redirect_url: string;
  /** Exact values to register in Google Cloud Console. */
  effective_redirect_url: string;
  javascript_origin: string;
  /** Whether the storefront currently shows the Google button. */
  active: boolean;
  source: 'database' | 'env' | 'none';
  updated_at?: string;
}

export interface UpdateGoogleLoginSettingRequest {
  enabled?: boolean;
  client_id?: string;
  client_secret?: string;
  clear_secret?: boolean;
  redirect_url?: string;
}

export class GoogleLoginService {
  static async getSettings(): Promise<GoogleLoginSetting> {
    const res = await apiClient.get<APIResponse<GoogleLoginSetting>>('/admin/google-login/settings');
    if (res.data.success && res.data.data) return res.data.data;
    throw new Error(res.data.message || 'Failed to load Google sign-in settings');
  }

  static async updateSettings(payload: UpdateGoogleLoginSettingRequest): Promise<GoogleLoginSetting> {
    const res = await apiClient.put<APIResponse<GoogleLoginSetting>>('/admin/google-login/settings', payload);
    if (res.data.success && res.data.data) return res.data.data;
    throw new Error(res.data.message || 'Failed to save Google sign-in settings');
  }

  static async test(): Promise<string> {
    const res = await apiClient.post<APIResponse<null>>('/admin/google-login/test', {});
    if (res.data.success) return res.data.message;
    throw new Error(res.data.message || 'Test failed');
  }
}
