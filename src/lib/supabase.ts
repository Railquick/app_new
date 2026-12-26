import { createClient } from '@supabase/supabase-js';
import { registerPlugin } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import type { UserProfile } from '../types';
import { validateIndianMobile } from './validation';

interface RailQuickAuthPluginInterface {
  getGoogleIdToken(options: { clientId: string; nonce?: string }): Promise<{
    success: boolean;
    idToken?: string;
    fallbackRequired?: boolean;
    cancelled?: boolean;
    errorType?: string;
    reason?: string;
  }>;
  setSystemBars(options: {
    topColor: string;
    bottomColor: string;
    darkStatusIcons: boolean;
    darkNavIcons: boolean;
  }): Promise<void>;
  openInstagram(options: { url: string }): Promise<void>;
  openWhatsApp(options: { phone: string; text?: string }): Promise<void>;
  openExternalUrl(options: { url: string }): Promise<void>;
  shareContent(options: { title?: string; text: string }): Promise<void>;
  startSpeechRecognition(): Promise<{ success: boolean; text?: string }>;
  nativeHttpFetch(options: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  }): Promise<{ status: number; body: string; contentType?: string }>;
}

const RailQuickAuth = registerPlugin<RailQuickAuthPluginInterface>('RailQuickAuth');

const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL || 'https://iywgzqgxgqjruaiojhnd.supabase.co';
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_IsbxXOl9mCehGfR2LvKdEA_oEm-Cvfh';
const googleClientId =
  import.meta.env.VITE_GOOGLE_CLIENT_ID ||
  '825968192991-bv5ive88pkci5k5angtcirf46403dgvr.apps.googleusercontent.com';

export async function getAuthHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...extra };
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {}
  return headers;
}

export function isCapacitorNative(): boolean {
  return typeof window !== 'undefined' && Boolean((window as any).Capacitor?.isNativePlatform?.());
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    flowType: 'pkce',
    autoRefreshToken: true,
    persistSession: true,
    // Inside native APK, MainActivity + Capacitor appUrlOpen handle OAuth callback explicitly without racing WebView URL
    detectSessionInUrl: !isCapacitorNative(),
  },
});

export function updateNativeSystemBars(options: {
  topColor: string;
  bottomColor: string;
  darkStatusIcons: boolean;
  darkNavIcons: boolean;
}) {
  if (!isCapacitorNative()) return;
  RailQuickAuth.setSystemBars(options).catch(() => {});
}

export function openInstagramDirect(url = 'https://www.instagram.com/railquick/') {
  if (isCapacitorNative()) {
    RailQuickAuth.openInstagram({ url }).catch(() => {
      window.open(url, '_blank', 'noopener,noreferrer');
    });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function openWhatsAppDirect(phone = '918882779769', text = '') {
  const digits = phone.replace(/\D/g, '');
  const fullPhone = digits.length === 10 ? `91${digits}` : digits;
  if (isCapacitorNative()) {
    RailQuickAuth.openWhatsApp({ phone: fullPhone, text }).catch(() => {
      window.open(`https://wa.me/${fullPhone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
    });
    return;
  }
  window.open(`https://wa.me/${fullPhone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
}

export function openExternalDirect(url: string) {
  if (!url) return;
  if (isCapacitorNative()) {
    RailQuickAuth.openExternalUrl({ url }).catch(() => {
      window.open(url, '_blank', 'noopener,noreferrer');
    });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function nativeSpeechRecognition(): Promise<string | null> {
  if (!isCapacitorNative()) return null;
  try {
    const res = await RailQuickAuth.startSpeechRecognition();
    return res?.success && res.text ? res.text.trim() : null;
  } catch {
    return null;
  }
}

export async function nativeHttpFetch(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {}
) {
  return RailQuickAuth.nativeHttpFetch({
    url,
    method: options.method || 'GET',
    headers: options.headers || {},
    body: options.body,
  });
}

function copyTextFallback(text: string): boolean {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
      return true;
    }
  } catch {}
  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {}
  }
  return false;
}

export async function shareContentNative(options: { title?: string; text: string }) {
  const title = options.title || 'RailQuick';
  const text = options.text || '';

  // 1. Android APK Genuine OS Share Sheet (Intent.createChooser)
  if (isCapacitorNative()) {
    try {
      await RailQuickAuth.shareContent({ title, text });
      return { copied: false, shared: true };
    } catch {}
  }

  // 2. Phone / System Browser Native Share Sheet (synchronous within user tap gesture)
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const shareUrl =
      typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)
        ? window.location.origin
        : undefined;
    try {
      await navigator.share(shareUrl ? { title, text, url: shareUrl } : { title, text });
      return { copied: false, shared: true };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { copied: false, shared: false };
      }
    }
  }

  // 3. Silent clipboard copy on unsupported desktop browsers (never show a custom fake share modal)
  const copied = copyTextFallback(text);
  return { copied, shared: false };
}

function generateOAuthNonce(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const NATIVE_CM_SKIP_KEY = 'rq_skip_cm_until_v1';

export async function signInWithGoogleOAuth() {
  const native = isCapacitorNative();

  // 1) Inside Android APK: try Native Google Credential Manager (unless recently flagged unconfigured)
  if (native) {
    let skipCm = false;
    try {
      const until = Number(window.localStorage.getItem(NATIVE_CM_SKIP_KEY) || 0);
      skipCm = Date.now() < until;
    } catch {}

    if (!skipCm) {
      try {
        const rawNonce = generateOAuthNonce();
        const nativeRes = await RailQuickAuth.getGoogleIdToken({
          clientId: googleClientId,
          nonce: rawNonce,
        });
        if (nativeRes.cancelled) {
          return { data: null, error: { message: 'Google sign-in cancelled.' } };
        }
        if (nativeRes.success && nativeRes.idToken) {
          const { data, error } = await supabase.auth.signInWithIdToken({
            provider: 'google',
            token: nativeRes.idToken,
            nonce: rawNonce,
          });
          if (!error && data?.session) {
            return { data, error: null };
          }
          // Skip failing CredentialManager briefly so fallback opens immediately
          try {
            window.localStorage.setItem(NATIVE_CM_SKIP_KEY, String(Date.now() + 6 * 3600 * 1000));
          } catch {}
        } else if (nativeRes.fallbackRequired) {
          const reason = String(nativeRes.reason || '').toLowerCase();
          if (reason.includes('developer') || reason.includes('no credential') || reason.includes('configure')) {
            try {
              window.localStorage.setItem(NATIVE_CM_SKIP_KEY, String(Date.now() + 6 * 3600 * 1000));
            } catch {}
          }
        }
      } catch {}
    }
  }

  // 2) Deep-link directly back into native Android app (`in.railquick.app://auth-callback`) instead of local/web fallback
  const redirectTo = native ? 'in.railquick.app://auth-callback' : window.location.origin;

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      skipBrowserRedirect: native,
      queryParams: {
        access_type: 'offline',
        prompt: 'select_account',
      },
    },
  });

  if (native && !error && data?.url) {
    try {
      await Browser.open({
        url: data.url,
        toolbarColor: '#0C831F',
        presentationStyle: 'popover',
      });
    } catch (e: any) {
      return { data, error: { message: e?.message || 'Unable to open browser for Google login.' } };
    }
  }

  return { data, error };
}

const processedAuthUrls = new Set<string>();
let inFlightAuthExchange: Promise<{ ok: boolean; user?: any; error?: string }> | null = null;

export async function handleOAuthRedirectUrl(rawUrl: string): Promise<{ ok: boolean; user?: any; error?: string }> {
  if (!rawUrl) return { ok: false };
  const cleaned = rawUrl.trim();
  if (processedAuthUrls.has(cleaned)) return { ok: true };

  let queryStr = '';
  let hashStr = '';
  const qIdx = cleaned.indexOf('?');
  const hIdx = cleaned.indexOf('#');
  if (hIdx !== -1) hashStr = cleaned.slice(hIdx + 1);
  if (qIdx !== -1) {
    queryStr = hIdx !== -1 && hIdx > qIdx ? cleaned.slice(qIdx + 1, hIdx) : cleaned.slice(qIdx + 1);
  }

  const queryParams = new URLSearchParams(queryStr);
  const hashParams = new URLSearchParams(hashStr);

  const errDesc =
    queryParams.get('error_description') ||
    hashParams.get('error_description') ||
    queryParams.get('error') ||
    hashParams.get('error');
  if (errDesc) {
    Browser.close().catch(() => {});
    window.dispatchEvent(new CustomEvent('railquick:oauth-error', { detail: errDesc }));
    return { ok: false, error: errDesc };
  }

  const code = queryParams.get('code');
  const accessToken = hashParams.get('access_token') || queryParams.get('access_token');
  const refreshToken = hashParams.get('refresh_token') || queryParams.get('refresh_token');

  if (!code && !(accessToken && refreshToken)) {
    return { ok: false };
  }
  if (inFlightAuthExchange) {
    return inFlightAuthExchange;
  }
  if (code && processedAuthUrls.has(`code:${code}`)) {
    return { ok: true };
  }

  processedAuthUrls.add(cleaned);
  if (code) processedAuthUrls.add(`code:${code}`);

  Browser.close().catch(() => {});
  window.dispatchEvent(new CustomEvent('railquick:oauth-exchanging'));

  inFlightAuthExchange = (async () => {
    const withTimeout = <T,>(promise: Promise<T>, ms = 11000): Promise<T> =>
      Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error('Google sign-in timed out. Please try again.')), ms)),
      ]);

    try {
      if (code) {
        const { data, error } = await withTimeout(supabase.auth.exchangeCodeForSession(code));
        if (error) {
          window.dispatchEvent(new CustomEvent('railquick:oauth-error', { detail: error.message }));
          return { ok: false, error: error.message };
        }
        window.dispatchEvent(new CustomEvent('railquick:oauth-done'));
        return { ok: true, user: data?.session?.user };
      } else if (accessToken && refreshToken) {
        const { data, error } = await withTimeout(
          supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          })
        );
        if (error) {
          window.dispatchEvent(new CustomEvent('railquick:oauth-error', { detail: error.message }));
          return { ok: false, error: error.message };
        }
        window.dispatchEvent(new CustomEvent('railquick:oauth-done'));
        return { ok: true, user: data?.session?.user };
      }
      return { ok: true };
    } catch (e: any) {
      const msg = e?.message || 'Unable to complete Google sign-in.';
      window.dispatchEvent(new CustomEvent('railquick:oauth-error', { detail: msg }));
      return { ok: false, error: msg };
    } finally {
      inFlightAuthExchange = null;
    }
  })();

  return inFlightAuthExchange;
}

export function isValidUuid(val?: string | null): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(val || '').trim()
  );
}

export async function syncUserProfileToSupabase(profile: UserProfile) {
  if (!isValidUuid(profile?.id)) return;
  try {
    await supabase.from('profiles').upsert(
      {
        id: profile.id,
        email: profile.email,
        full_name: profile.fullName,
        avatar_url: profile.avatarUrl,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
  } catch {
    // Graceful no-op
  }
}

export async function fetchUserProfileDetails(userId: string): Promise<{
  phone: string | null;
  preferredName: string | null;
  onboardingCompleted: boolean;
  allowOrdering?: boolean;
  vipPriority?: boolean;
  customDeliveryFee?: number | null;
  customMinOrder?: number | null;
}> {
  const localPhoneKey = `rq_phone_${userId}`;
  const localNameKey = `rq_name_${userId}`;
  const localOnboardKey = `rq_onboarded_${userId}`;

  let phone: string | null = null;
  let preferredName: string | null = null;
  let onboardingCompleted = false;
  let allowOrdering: boolean | undefined;
  let vipPriority: boolean | undefined;
  let customDeliveryFee: number | null | undefined;
  let customMinOrder: number | null | undefined;

  try {
    const cachedP = window.localStorage.getItem(localPhoneKey);
    const cachedN = window.localStorage.getItem(localNameKey);
    const cachedO = window.localStorage.getItem(localOnboardKey);
    if (cachedP?.trim()) phone = cachedP.trim();
    if (cachedN?.trim()) preferredName = cachedN.trim();
    if (cachedO === '1') onboardingCompleted = true;
  } catch {}

  if (!isValidUuid(userId)) {
    return { phone, preferredName, onboardingCompleted };
  }

  try {
    let { data, error } = await supabase
      .from('profiles')
      .select(
        'phone, preferred_name, full_name, onboarding_completed, allow_ordering, vip_priority, custom_delivery_fee, custom_min_order'
      )
      .eq('id', userId)
      .maybeSingle();
    if (error && /schema cache|column|allow_ordering|vip_priority|custom_delivery_fee/i.test(error.message || '')) {
      const legacy = await supabase
        .from('profiles')
        .select('phone, preferred_name, full_name, onboarding_completed')
        .eq('id', userId)
        .maybeSingle();
      data = legacy.data as any;
      error = legacy.error;
    }
    if (!error && data) {
      if (typeof (data as any).allow_ordering === 'boolean') {
        allowOrdering = (data as any).allow_ordering;
      }
      if (typeof (data as any).vip_priority === 'boolean') {
        vipPriority = (data as any).vip_priority;
      }
      if (typeof (data as any).custom_delivery_fee === 'number') {
        customDeliveryFee = (data as any).custom_delivery_fee;
      }
      if (typeof (data as any).custom_min_order === 'number') {
        customMinOrder = (data as any).custom_min_order;
      }
      if (data.phone && String(data.phone).trim()) {
        phone = String(data.phone).trim();
        try {
          window.localStorage.setItem(localPhoneKey, phone);
        } catch {}
      }
      const chosenName = (data as any).preferred_name || data.full_name;
      if (chosenName && String(chosenName).trim()) {
        preferredName = String(chosenName).trim();
        try {
          window.localStorage.setItem(localNameKey, preferredName);
        } catch {}
      }
      if ((data as any).onboarding_completed || (phone && phone.replace(/\D/g, '').length >= 10 && preferredName)) {
        onboardingCompleted = true;
        try {
          window.localStorage.setItem(localOnboardKey, '1');
        } catch {}
      }
    }
  } catch {}

  return {
    phone,
    preferredName,
    onboardingCompleted,
    allowOrdering,
    vipPriority,
    customDeliveryFee,
    customMinOrder,
  };
}

export async function fetchUserProfilePhone(userId: string): Promise<string | null> {
  const res = await fetchUserProfileDetails(userId);
  return res.phone;
}

export async function saveUserProfilePhone(
  profile: UserProfile,
  phone: string
): Promise<{ ok: boolean; phone: string; error?: string }> {
  const phoneCheck = validateIndianMobile(phone);
  if (!phoneCheck.ok) {
    return {
      ok: false,
      phone: '',
      error: phoneCheck.error || 'Please enter a valid 10-digit Indian mobile number.',
    };
  }
  const normalized = phoneCheck.normalized;

  const localKey = `rq_phone_${profile.id}`;
  try {
    window.localStorage.setItem(localKey, normalized);
    window.localStorage.setItem(`rq_onboarded_${profile.id}`, '1');
  } catch {}

  if (!isValidUuid(profile.id)) {
    return { ok: true, phone: normalized };
  }

  try {
    let { error } = await supabase.from('profiles').upsert(
      {
        id: profile.id,
        email: profile.email,
        full_name: profile.fullName,
        preferred_name: profile.preferredName || profile.fullName,
        avatar_url: profile.avatarUrl,
        phone: normalized,
        onboarding_completed: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    // Graceful schema-cache fallback if older profiles columns don't include onboarding_completed / preferred_name yet
    if (error && /schema cache|column|preferred_name|onboarding_completed/i.test(error.message || '')) {
      const legacyRes = await supabase.from('profiles').upsert(
        {
          id: profile.id,
          email: profile.email,
          full_name: profile.preferredName || profile.fullName,
          avatar_url: profile.avatarUrl,
          phone: normalized,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
      error = legacyRes.error;
    }
    supabase.auth
      .updateUser({
        data: {
          phone: normalized,
          display_name: profile.preferredName || profile.fullName,
          onboarding_completed: true,
        },
      })
      .catch(() => {});
    if (error) {
      return { ok: false, phone: normalized, error: error.message };
    }
  } catch {}
  return { ok: true, phone: normalized };
}

export async function saveUserProfileName(
  profile: UserProfile,
  name: string
): Promise<{ ok: boolean; name: string; error?: string }> {
  const cleaned = name.trim().replace(/\s+/g, ' ').slice(0, 40);
  if (cleaned.length < 2) {
    return { ok: false, name: profile.fullName, error: 'Please enter your name.' };
  }
  try {
    window.localStorage.setItem(`rq_name_${profile.id}`, cleaned);
  } catch {}
  if (!isValidUuid(profile.id)) {
    return { ok: true, name: cleaned };
  }
  try {
    // display_name is ours; Google re-sync never overwrites it (unlike full_name)
    supabase.auth.updateUser({ data: { display_name: cleaned } }).catch(() => {});
    let { error } = await supabase.from('profiles').upsert(
      {
        id: profile.id,
        email: profile.email,
        full_name: cleaned,
        preferred_name: cleaned,
        avatar_url: profile.avatarUrl,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    if (error && /schema cache|column|preferred_name/i.test(error.message || '')) {
      await supabase.from('profiles').upsert(
        {
          id: profile.id,
          email: profile.email,
          full_name: cleaned,
          avatar_url: profile.avatarUrl,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
    }
    if (error) return { ok: true, name: cleaned };
  } catch {}
  return { ok: true, name: cleaned };
}

export function extractUserProfile(user: any): UserProfile | null {
  if (!user) return null;
  const meta = user.user_metadata || {};
  let cachedPhone: string | null = null;
  let cachedName: string | null = null;
  let cachedOnboarded = false;
  try {
    cachedPhone = window.localStorage.getItem(`rq_phone_${user.id}`);
    cachedName = window.localStorage.getItem(`rq_name_${user.id}`);
    cachedOnboarded = window.localStorage.getItem(`rq_onboarded_${user.id}`) === '1';
  } catch {}
  const resolvedName =
    meta.display_name ||
    cachedName ||
    meta.full_name ||
    meta.name ||
    (user.email ? user.email.split('@')[0] : 'RailQuick Passenger');
  const resolvedPhone = meta.phone || cachedPhone || null;
  return {
    id: user.id,
    email: user.email || '',
    fullName: resolvedName,
    preferredName: meta.display_name || cachedName || null,
    avatarUrl: meta.avatar_url || meta.picture || null,
    phone: resolvedPhone,
    onboardingCompleted:
      cachedOnboarded ||
      Boolean(meta.onboarding_completed) ||
      Boolean((meta.display_name || cachedName) && resolvedPhone && resolvedPhone.replace(/\D/g, '').length >= 10),
  };
}
