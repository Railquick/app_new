import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Lock,
  Loader2,
  Package,
  RefreshCw,
  Store,
  Tags,
  TrainFront,
  Truck,
  Sparkles,
} from 'lucide-react';
import type { OrderRecord } from '../types';
import { groupItemsForDisplay } from '../lib/orderCategorizer';
import { supabase } from '../lib/supabase';

interface VendorPortalScreenProps {
  onBackToCustomer: (confirmedOrder?: OrderRecord) => void;
}

const VENDOR_PIN_SESSION_KEY = 'rq_vendor_pin_session';

export const VendorPortalScreen: React.FC<VendorPortalScreenProps> = ({
  onBackToCustomer,
}) => {
  const [pinInput, setPinInput] = useState('');
  const [verifiedPin, setVerifiedPin] = useState<string>(() => {
    try {
      return window.sessionStorage.getItem(VENDOR_PIN_SESSION_KEY) || '';
    } catch {
      return '';
    }
  });
  const [authError, setAuthError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const loadVendorOrders = useCallback(async (pin: string) => {
    if (!pin) return;
    setLoading(true);
    try {
      const res = await fetch('/api/vendor/orders', {
        headers: { 'x-vendor-pin': pin },
      });
      if (res.status === 401) {
        setVerifiedPin('');
        window.sessionStorage.removeItem(VENDOR_PIN_SESSION_KEY);
        setAuthError('Session expired. Enter ANVT Vendor PIN.');
        return;
      }
      const json = await res.json();
      if (json.success && Array.isArray(json.orders)) {
        setOrders(json.orders);
      }
    } catch {}
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!verifiedPin) return;
    loadVendorOrders(verifiedPin);

    const channel = supabase
      .channel('vendor-portal-orders')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        () => loadVendorOrders(verifiedPin)
      )
      .subscribe();

    const timer = setInterval(() => loadVendorOrders(verifiedPin), 10000);
    return () => {
      supabase.removeChannel(channel);
      clearInterval(timer);
    };
  }, [verifiedPin, loadVendorOrders]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinInput.trim()) return;
    setVerifying(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/vendor/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pinInput.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setAuthError(json.error || 'Invalid Vendor PIN.');
      } else {
        const cleanPin = pinInput.trim();
        setVerifiedPin(cleanPin);
        try {
          window.sessionStorage.setItem(VENDOR_PIN_SESSION_KEY, cleanPin);
        } catch {}
      }
    } catch {
      setAuthError('Unable to reach vendor authentication service.');
    }
    setVerifying(false);
  };

  const handleUpdateOrderStatus = async (
    order: OrderRecord,
    nextStatus: string,
    vendorId?: string,
    redirectAfter = false
  ) => {
    const key = `${order.order_code}:${vendorId || 'all'}:${nextStatus}`;
    setUpdatingKey(key);
    try {
      const res = await fetch(
        `/api/vendor/orders/${encodeURIComponent(order.order_code)}/status`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-vendor-pin': verifiedPin,
          },
          body: JSON.stringify({ status: nextStatus, vendor_id: vendorId || null }),
        }
      );
      const json = await res.json();
      if (json.success && json.order) {
        setOrders((prev) =>
          prev.map((o) => (o.order_code === json.order.order_code ? json.order : o))
        );
        setToastMsg(`Updated ${order.order_code} → ${nextStatus.replace(/_/g, ' ')}`);
        setTimeout(() => setToastMsg(null), 2600);
        if (redirectAfter) {
          onBackToCustomer(json.order);
        }
      }
    } catch {}
    setUpdatingKey(null);
  };

  if (!verifiedPin) {
    return (
      <div className="min-h-dvh bg-[#0B1218] text-white flex flex-col justify-between px-5 pt-safe-5 pb-safe-5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => onBackToCustomer()}
            className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-[11px] font-black uppercase tracking-widest text-emerald-400">
            ANVT Vendor Console
          </span>
          <div className="w-10" />
        </div>

        <form
          onSubmit={handleUnlock}
          className="rounded-3xl bg-[#131A23] border border-white/10 p-6 space-y-4 shadow-2xl"
        >
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto">
            <Lock className="w-7 h-7" />
          </div>
          <div className="text-center">
            <h1 className="text-xl font-black">ANVT Vendor Verification</h1>
            <p className="mt-1 text-xs text-slate-400">
              Enter your station vendor PIN to confirm incoming orders and sync live to Supabase.
            </p>
          </div>

          <input
            type="password"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="Enter ANVT Vendor PIN"
            className="w-full h-12 rounded-2xl bg-[#0B1017] border border-white/15 px-4 text-sm font-bold text-white focus:outline-none focus:border-[#22C55E]"
          />

          {authError && (
            <p className="text-xs font-bold text-rose-400 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
              {authError}
            </p>
          )}

          <button
            type="submit"
            disabled={verifying}
            className="w-full h-12 rounded-2xl bg-[#0C831F] hover:bg-[#0A6F1A] text-white font-black text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {verifying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Store className="w-4 h-4" />}
            <span>Unlock ANVT Vendor Desk</span>
          </button>
        </form>

        <p className="text-center text-[11px] text-slate-500">
          Secured server-side • Supabase Realtime Sync
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#0B1218] text-white flex flex-col pb-10">
      {/* Header */}
      <div className="sticky top-0 z-20 bg-[#0B1218]/95 backdrop-blur-md border-b border-white/10 px-4 pt-safe-3.5 pb-3.5 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onBackToCustomer()}
            className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="text-base font-black leading-tight flex items-center gap-1.5">
              <Store className="w-4 h-4 text-[#22C55E]" />
              <span>ANVT Vendor Desk</span>
            </h1>
            <p className="text-[10.5px] text-emerald-300 font-semibold">
              Live Orders &amp; Split Confirmation • Supabase Sync
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => loadVendorOrders(verifiedPin)}
          className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center cursor-pointer"
          title="Refresh Orders"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {toastMsg && (
        <div className="mx-4 mt-3 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 px-3.5 py-2 text-xs font-black text-emerald-200 flex items-center gap-2">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      <div className="p-4 space-y-4">
        {orders.length === 0 ? (
          <div className="rounded-3xl bg-[#131A23] border border-white/10 p-8 text-center space-y-2">
            <Package className="w-10 h-10 text-emerald-400 mx-auto" />
            <p className="text-sm font-black">No ANVT orders yet</p>
            <p className="text-xs text-slate-400">
              Place an order or run the ANVT Test Order from the Customer App to see live splitting here.
            </p>
          </div>
        ) : (
          orders.map((ord) => {
            const st = String(ord.status).toLowerCase();
            const isPending = st === 'pending_vendor';
            const isDone = st === 'delivered' || st === 'cancelled';
            const grouped =
              ord.categorized_items?.length && ord.vendor_assignments?.length
                ? { categorized: ord.categorized_items, splits: ord.vendor_assignments }
                : groupItemsForDisplay(ord.items);

            return (
              <motion.div
                key={ord.order_code}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="rounded-3xl bg-[#131A23] border border-white/10 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black text-[#4ADE80]">{ord.order_code}</span>
                      <span className="text-[10.5px] font-bold text-slate-400">
                        {ord.user_name || 'Passenger'}
                      </span>
                    </div>
                    <p className="text-sm font-extrabold mt-0.5 flex items-center gap-1.5">
                      <TrainFront className="w-3.5 h-3.5 text-emerald-400" />
                      #{ord.train_number} • {ord.train_name}
                    </p>
                    <p className="text-xs text-slate-400">
                      Coach {ord.coach}, Seat {ord.seat_number} • {ord.payment_method}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${
                      isPending
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-400/35'
                        : st === 'delivered'
                        ? 'bg-emerald-500 text-white'
                        : st === 'cancelled'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {ord.status.replace(/_/g, ' ')}
                  </span>
                </div>

                {/* Inferred Categories */}
                <div className="flex flex-wrap gap-1.5">
                  {grouped.categorized.map((c) => (
                    <span
                      key={c.category}
                      className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-white/5 border border-white/10 text-slate-200"
                    >
                      <Tags className="w-2.5 h-2.5 text-[#4ADE80]" />
                      {c.category} ({c.item_count}) • ₹{c.subtotal}
                    </span>
                  ))}
                </div>

                {/* Per-Vendor Split Assignment Cards */}
                <div className="space-y-2">
                  {grouped.splits.map((sp) => (
                    <div
                      key={sp.vendor_id}
                      className="rounded-2xl bg-[#0B1017] border border-white/10 p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-black text-white">{sp.vendor_name}</p>
                          <p className="text-[10px] text-slate-400">
                            {sp.vendor_zone} • ₹{sp.subtotal}
                          </p>
                        </div>
                        {sp.status === 'pending_vendor' && !isDone && (
                          <button
                            type="button"
                            disabled={Boolean(updatingKey)}
                            onClick={() => handleUpdateOrderStatus(ord, 'confirmed', sp.vendor_id)}
                            className="px-2.5 py-1 rounded-lg bg-[#0C831F] text-white text-[10.5px] font-black cursor-pointer"
                          >
                            Accept Split
                          </button>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-300 space-y-0.5">
                        {(Array.isArray(sp?.items) ? sp.items : []).map((it, idx) => (
                          <div key={idx} className="flex justify-between">
                            <span>
                              {it.quantity}× {it.name}
                            </span>
                            <span className="font-bold">₹{it.price * it.quantity}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Totals */}
                <div className="text-[11px] text-slate-400 flex justify-between pt-1 border-t border-white/10">
                  <span>
                    Items ₹{ord.item_total} + GST ₹{ord.gst_amount ?? Math.round(ord.item_total * 0.05)} + Handling ₹{ord.handling_fee ?? 5} + Delivery ₹{ord.delivery_fee}
                  </span>
                  <span className="text-sm font-black text-[#4ADE80]">₹{ord.grand_total}</span>
                </div>

                {/* Vendor Actions */}
                {!isDone && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {isPending ? (
                      <button
                        type="button"
                        disabled={Boolean(updatingKey)}
                        onClick={() => handleUpdateOrderStatus(ord, 'confirmed', undefined, true)}
                        className="col-span-2 h-10 rounded-xl bg-[#0C831F] hover:bg-[#0A6F1A] text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Confirm Order &amp; Redirect to Customer Tracker</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={Boolean(updatingKey)}
                          onClick={() =>
                            handleUpdateOrderStatus(ord, 'out_for_delivery', undefined, false)
                          }
                          className="h-9 rounded-xl bg-sky-600 text-white text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Truck className="w-3.5 h-3.5" />
                          <span>Dispatch Runner</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(updatingKey)}
                          onClick={() => handleUpdateOrderStatus(ord, 'delivered', undefined, false)}
                          className="h-9 rounded-xl bg-[#0C831F] text-white text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>Mark Delivered</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </motion.div>
            );
          })
        )}
      </div>
    </div>
  );
};
