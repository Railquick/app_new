import { apiFetch } from './api';
import type { CartItem, JourneyContext, UserLocationInfo, UserProfile } from '../types';

/**
 * Records passenger interactions (searches, voice queries, category taps, PNR/train checks, cart actions)
 * cleanly on the backend so behavior analytics tag the user's chosen name, email, and mobile.
 */
export function trackUserEvent(params: {
  user?: UserProfile | null;
  eventType: string;
  eventLabel?: string;
  metadata?: Record<string, unknown>;
  journey?: JourneyContext | null;
  location?: UserLocationInfo | null;
}) {
  if (!params.user?.id || !params.eventType) return;
  const effectiveLocation = params.location || params.user.lastLocation || null;

  apiFetch('/api/analytics/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      user_name: params.user.preferredName || params.user.fullName,
      user_email: params.user.email,
      user_phone: params.user.phone || null,
      event_type: params.eventType,
      event_label: params.eventLabel || null,
      metadata: params.metadata || {},
      train_number: params.journey?.trainNumber || null,
      pnr_number: params.journey?.pnr || null,
      location_lat: effectiveLocation?.lat ?? null,
      location_lng: effectiveLocation?.lng ?? null,
      location_label: effectiveLocation?.label || null,
    }),
  }).catch(() => {});
}

/**
 * Syncs live cart contents into Supabase `cart_sessions` keyed per signed-in customer.
 */
export function syncCartToSupabase(params: {
  user?: UserProfile | null;
  cart: Record<string, CartItem>;
  journey?: JourneyContext | null;
  location?: UserLocationInfo | null;
  status?: 'active' | 'checked_out' | 'cleared';
}) {
  if (!params.user?.id) return;
  const lines = Object.values(params.cart);
  const itemCount = lines.reduce((sum, entry) => sum + entry.quantity, 0);
  const itemTotal = lines.reduce((sum, entry) => sum + entry.product.price * entry.quantity, 0);
  const effectiveLocation = params.location || params.user.lastLocation || null;

  apiFetch('/api/cart/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      user_name: params.user.preferredName || params.user.fullName,
      user_email: params.user.email,
      user_phone: params.user.phone || null,
      train_number: params.journey?.trainNumber || null,
      pnr_number: params.journey?.pnr || null,
      location_label: effectiveLocation?.label || null,
      status: params.status || (lines.length === 0 ? 'cleared' : 'active'),
      item_count: itemCount,
      item_total: itemTotal,
      items: lines.map((entry) => ({
        id: entry.product.id,
        name: entry.product.name,
        unit: entry.product.unit,
        price: entry.product.price,
        quantity: entry.quantity,
        category_id: entry.product.category_id,
      })),
    }),
  }).catch(() => {});
}
