import {
  checkPNRStatus,
  configure as configureRailkit,
  getTrainInfo,
  trackTrain,
  trackTrainV2,
  trainByNumber,
  trainsByName,
} from 'railkit';
import { apiFetch, safeParseJson } from './api';
import {
  getNativeRailKitKey,
  isCapacitorNative,
  isValidUuid,
  nativeHttpFetch,
  shouldUseDirectSupabase,
  supabase,
} from './supabase';
import type { RouteStation, ServiceabilityInfo, UserProfile } from '../types';

const liveTrainClientCache = new Map<string, { ts: number; data: any }>();
const pnrClientCache = new Map<string, { ts: number; data: any }>();
const CACHE_TTL_MS = 45 * 1000;

let nativeFetchDepth = 0;
let originalGlobalFetch: typeof window.fetch | null = null;

async function withRailkitNativeFetch<T>(fn: () => Promise<T>): Promise<T> {
  const key = await getNativeRailKitKey();
  if (!key) {
    throw new Error('Railway service configuration is unavailable. Please update the app or retry.');
  }
  configureRailkit(key);

  if (!isCapacitorNative() || typeof window === 'undefined') {
    return fn();
  }

  nativeFetchDepth += 1;
  if (nativeFetchDepth === 1) {
    originalGlobalFetch = window.fetch.bind(window);
    const savedOrig = originalGlobalFetch;
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.includes('railkit.in')) {
        const headers: Record<string, string> = {};
        if (init?.headers) {
          if (init.headers instanceof Headers) {
            init.headers.forEach((v, k) => {
              headers[k] = v;
            });
          } else if (Array.isArray(init.headers)) {
            for (const [k, v] of init.headers) headers[k] = v;
          } else {
            Object.assign(headers, init.headers);
          }
        }
        const nativeRes = await nativeHttpFetch(urlStr, {
          method: init?.method || 'GET',
          headers,
          body: typeof init?.body === 'string' ? init.body : undefined,
        });
        return new Response(nativeRes.body, {
          status: nativeRes.status || 200,
          headers: {
            'Content-Type': nativeRes.contentType || 'application/json',
          },
        });
      }
      return savedOrig(input as any, init);
    }) as typeof window.fetch;
  }

  try {
    return await fn();
  } finally {
    nativeFetchDepth = Math.max(0, nativeFetchDepth - 1);
    if (nativeFetchDepth === 0 && originalGlobalFetch) {
      window.fetch = originalGlobalFetch;
      originalGlobalFetch = null;
    }
  }
}

function toDDMMYYYY(dateInput?: string): string {
  if (!dateInput) {
    const now = new Date();
    const ist = new Date(now.getTime() + 5.5 * 3600 * 1000);
    const dd = String(ist.getUTCDate()).padStart(2, '0');
    const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = ist.getUTCFullYear();
    return `${dd}-${mm}-${yyyy}`;
  }
  if (/^\d{2}-\d{2}-\d{4}$/.test(dateInput.trim())) return dateInput.trim();
  const parsed = new Date(dateInput);
  if (!Number.isNaN(parsed.getTime())) {
    const dd = String(parsed.getDate()).padStart(2, '0');
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const yyyy = parsed.getFullYear();
    return `${dd}-${mm}-${yyyy}`;
  }
  return toDDMMYYYY();
}

function offsetDDMMYYYY(baseDDMMYYYY: string, deltaDays: number): string {
  const [dd, mm, yyyy] = baseDDMMYYYY.split('-').map(Number);
  const dt = new Date(Date.UTC(yyyy, mm - 1, dd));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return `${String(dt.getUTCDate()).padStart(2, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${dt.getUTCFullYear()}`;
}

function extractRouteStations(trainInfoData: any): RouteStation[] {
  const route = trainInfoData?.route || trainInfoData?.stations || [];
  if (!Array.isArray(route)) return [];
  return route.map((s: any) => ({
    stnCode: String(s.stnCode || s.stationCode || s.code || '').toUpperCase(),
    stnName: String(s.stnName || s.stationName || s.name || ''),
    arrival: String(s.arrival || '--'),
    departure: String(s.departure || '--'),
    halt: String(s.halt || `${s.haltMinutes ?? 0} min`),
    day: String(s.day || '1'),
    platform: s.platform,
  }));
}

function evaluateAnvtServiceability(params: {
  routeStations: RouteStation[];
  liveTimeline?: any[];
  boardingCode?: string;
  destinationCode?: string;
}): ServiceabilityInfo {
  const { routeStations, liveTimeline, boardingCode, destinationCode } = params;

  const isAnvt = (code?: string, name?: string) => {
    const c = (code || '').trim().toUpperCase();
    const n = (name || '').trim().toUpperCase();
    return c === 'ANVT' || n.includes('ANAND VIHAR TERMINAL') || n.includes('ANAND VIHAR TRM');
  };

  let anvtInRoute = false;
  let anvtStopDetails: { stnCode: string; stnName: string; arrival: string; departure: string; halt: string } | null = null;
  let anvtStatus: 'upcoming' | 'current' | 'passed' | 'scheduled' = 'scheduled';

  if (Array.isArray(liveTimeline) && liveTimeline.length > 0) {
    const liveIdx = liveTimeline.findIndex(
      (pt) => pt.type !== 'intermediate' && isAnvt(pt.stationCode || pt.stnCode, pt.stationName || pt.stnName)
    );
    if (liveIdx !== -1) {
      anvtInRoute = true;
      const pt = liveTimeline[liveIdx];
      const st = String(pt.status || '').toLowerCase();
      if (st === 'passed') anvtStatus = 'passed';
      else if (st === 'current') anvtStatus = 'current';
      else anvtStatus = 'upcoming';

      anvtStopDetails = {
        stnCode: 'ANVT',
        stnName: pt.stationName || 'ANAND VIHAR TERMINAL',
        arrival: pt.arrival?.actual || pt.arrival?.scheduled || '--',
        departure: pt.departure?.actual || pt.departure?.scheduled || '--',
        halt: pt.halt || 'Halt',
      };
    }
  }

  const routeIdx = routeStations.findIndex((s) => isAnvt(s.stnCode, s.stnName));
  if (routeIdx !== -1) {
    anvtInRoute = true;
    if (!anvtStopDetails) {
      anvtStopDetails = routeStations[routeIdx];
    }
    if (boardingCode && destinationCode) {
      const bIdx = routeStations.findIndex((s) => s.stnCode === boardingCode.toUpperCase());
      const dIdx = routeStations.findIndex((s) => s.stnCode === destinationCode.toUpperCase());
      if (bIdx !== -1 && dIdx !== -1 && (routeIdx < bIdx || routeIdx > dIdx)) {
        return {
          isAnvtOnRoute: true,
          isArrivingAtAnvt: false,
          reason: `Your journey segment (${boardingCode} → ${destinationCode}) does not pass through Anand Vihar Terminal (ANVT).`,
          anvtStopDetails,
          anvtStatus,
        };
      }
    }
  }

  if (!anvtInRoute) {
    return {
      isAnvtOnRoute: false,
      isArrivingAtAnvt: false,
      reason: 'This train does not halt at Anand Vihar Terminal (ANVT).',
      anvtStopDetails: null,
      anvtStatus: 'scheduled',
    };
  }

  if (anvtStatus === 'passed') {
    return {
      isAnvtOnRoute: true,
      isArrivingAtAnvt: false,
      reason: 'Train has already departed from Anand Vihar Terminal (ANVT).',
      anvtStopDetails,
      anvtStatus,
    };
  }

  return {
    isAnvtOnRoute: true,
    isArrivingAtAnvt: true,
    reason:
      anvtStatus === 'current'
        ? 'Train is currently at Anand Vihar Terminal (ANVT).'
        : 'Train is scheduled to arrive at Anand Vihar Terminal (ANVT).',
    anvtStopDetails,
    anvtStatus,
  };
}

async function trackTrainSmartClient(trainNo: string, requestedDate: string, allowAutoPrevDays = true) {
  if (!allowAutoPrevDays) {
    try {
      const v1 = await trackTrain(trainNo, requestedDate);
      if (v1?.success && v1?.data) return { data: v1.data, usedDate: requestedDate };
    } catch {}
    try {
      const v2 = await trackTrainV2(trainNo, requestedDate);
      if (v2?.success && v2?.data) return { data: v2.data, usedDate: requestedDate };
    } catch {}
    return { data: null, usedDate: requestedDate };
  }

  const prevDate = offsetDDMMYYYY(requestedDate, -1);
  const [todayRes, yestRes] = await Promise.allSettled([
    trackTrain(trainNo, requestedDate),
    trackTrain(trainNo, prevDate),
  ]);
  const todayData = todayRes.status === 'fulfilled' && todayRes.value?.success ? todayRes.value.data : null;
  const yestData = yestRes.status === 'fulfilled' && yestRes.value?.success ? yestRes.value.data : null;

  const isRunning = (d: any) => Boolean(d && (d.progress?.journeyStatus === 'running' || d.currentStationCode));
  const todayStarted = isRunning(todayData) && todayData?.progress?.journeyStatus !== 'not_started';
  const yestRunning = yestData?.progress?.journeyStatus === 'running';

  if (yestData && (yestRunning || (!todayStarted && isRunning(yestData)))) {
    return { data: yestData, usedDate: prevDate };
  }
  if (todayData) {
    if (
      (!Array.isArray(todayData.coachPosition) || todayData.coachPosition.length === 0) &&
      Array.isArray(yestData?.coachPosition) &&
      yestData.coachPosition.length > 0
    ) {
      todayData.coachPosition = yestData.coachPosition;
    }
    return { data: todayData, usedDate: requestedDate };
  }
  if (yestData) {
    return { data: yestData, usedDate: prevDate };
  }

  try {
    const v2 = await trackTrainV2(trainNo, requestedDate);
    if (v2?.success && v2?.data) return { data: v2.data, usedDate: requestedDate };
  } catch {}
  return { data: null, usedDate: requestedDate };
}

function recordPnrCheckDirect(params: {
  user?: UserProfile | null;
  lookupType: 'pnr' | 'live_status';
  pnrNumber?: string;
  trainNumber?: string;
  trainName?: string;
  journeyDate?: string;
  coach?: string;
  seatNumber?: string;
  isAnvtServiceable: boolean;
  rawSummary: Record<string, unknown>;
}) {
  const { user } = params;
  if (!user?.id || user.isPreview || !isValidUuid(user.id)) return;
  void Promise.resolve(
    supabase.from('pnr_checks').insert({
      user_id: user.id,
      user_name: user.preferredName || user.fullName || null,
      user_email: user.email || null,
      user_phone: user.phone || null,
      lookup_type: params.lookupType,
      pnr_number: params.pnrNumber || null,
      train_number: params.trainNumber || null,
      train_name: params.trainName || null,
      journey_date: params.journeyDate || null,
      coach: params.coach || null,
      seat_number: params.seatNumber || null,
      is_anvt_serviceable: params.isAnvtServiceable,
      raw_summary: params.rawSummary,
    })
  ).catch(() => {});
}

export async function lookupPnrClient(
  rawPnr: string,
  user?: UserProfile | null
): Promise<{ success: boolean; data?: any; error?: string }> {
  const pnr = String(rawPnr || '').replace(/\D/g, '');
  if (pnr.length !== 10) {
    return { success: false, error: 'Please enter a valid 10-digit PNR number.' };
  }

  const cached = pnrClientCache.get(pnr);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return { success: true, data: cached.data };
  }

  if (!shouldUseDirectSupabase()) {
    try {
      const res = await apiFetch(`/api/pnr/${pnr}`);
      const json = await safeParseJson<{ success?: boolean; data?: any; error?: string }>(res);
      if (json) {
        if (json.success && json.data) {
          pnrClientCache.set(pnr, { ts: Date.now(), data: json.data });
          return { success: true, data: json.data };
        }
        return { success: false, error: json.error || 'Could not verify PNR right now. Please try again.' };
      }
    } catch {}
  }

  try {
    const result = await withRailkitNativeFetch(async () => {
      const pnrRes = await checkPNRStatus(pnr);
      if (!pnrRes || !pnrRes.success || !pnrRes.data) {
        return {
          success: false as const,
          error: pnrRes?.error || 'Could not find valid PNR details. Please verify your 10-digit PNR.',
        };
      }

      const pnrData = pnrRes.data;
      const trainNumber = String(pnrData?.train?.number || '').trim();
      const trainName = String(pnrData?.train?.name || 'Express Train').trim();
      const dateOfJourney = pnrData?.journey?.dateOfJourney || '';
      const formattedDate = toDDMMYYYY(dateOfJourney);

      const firstPassenger = Array.isArray(pnrData.passengers) ? pnrData.passengers[0] : null;
      const coach =
        firstPassenger?.current?.coach ||
        firstPassenger?.booking?.coach ||
        pnrData?.journey?.class ||
        'Coach';
      const berthNo = firstPassenger?.current?.berthNo || firstPassenger?.booking?.berthNo || '';
      const berthCode = firstPassenger?.current?.berthCode || firstPassenger?.booking?.berthCode || '';
      const seatDisplay = berthNo ? `${berthNo}${berthCode ? ` (${berthCode})` : ''}` : 'Confirmed';

      let routeStations: RouteStation[] = [];
      let liveTimeline: any[] = [];
      let liveData: any = null;

      if (trainNumber) {
        const [infoRes, liveRes] = await Promise.allSettled([
          getTrainInfo(trainNumber),
          trackTrainSmartClient(trainNumber, formattedDate, true),
        ]);
        if (infoRes.status === 'fulfilled' && infoRes.value?.success && infoRes.value?.data) {
          routeStations = extractRouteStations(infoRes.value.data);
        }
        if (liveRes.status === 'fulfilled' && liveRes.value?.data) {
          liveData = liveRes.value.data;
          liveTimeline = Array.isArray(liveData.timeline) ? liveData.timeline : [];
        }
      }

      const serviceability = evaluateAnvtServiceability({
        routeStations,
        liveTimeline,
        boardingCode: pnrData?.journey?.boardingPoint?.code || pnrData?.journey?.source?.code,
        destinationCode: pnrData?.journey?.destination?.code,
      });

      const data = {
        pnr,
        trainNumber,
        trainName,
        coach: String(coach),
        seatNumber: String(seatDisplay),
        travelClass: pnrData?.journey?.class || '',
        dateOfJourney,
        formattedDate,
        source: pnrData?.journey?.source || null,
        destination: pnrData?.journey?.destination || null,
        boardingPoint: pnrData?.journey?.boardingPoint || null,
        chartStatus: pnrData?.chart?.status || '',
        passengers: pnrData?.passengers || [],
        routeStations,
        liveStatus: liveData,
        serviceability,
      };

      recordPnrCheckDirect({
        user,
        lookupType: 'pnr',
        pnrNumber: pnr,
        trainNumber,
        trainName,
        journeyDate: formattedDate,
        coach: String(coach),
        seatNumber: String(seatDisplay),
        isAnvtServiceable: serviceability.isArrivingAtAnvt,
        rawSummary: {
          source: pnrData?.journey?.source,
          destination: pnrData?.journey?.destination,
          boardingPoint: pnrData?.journey?.boardingPoint,
          chart: pnrData?.chart,
        },
      });

      pnrClientCache.set(pnr, { ts: Date.now(), data });
      return { success: true as const, data };
    });
    return result;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Unable to verify PNR right now. Please try again.',
    };
  }
}

export async function searchTrainsClient(rawQuery: string): Promise<{ success: boolean; trains: any[]; error?: string }> {
  const q = String(rawQuery || '').trim();
  if (q.length < 2) return { success: true, trains: [] };

  if (!shouldUseDirectSupabase()) {
    try {
      const res = await apiFetch(`/api/train/search?q=${encodeURIComponent(q)}`);
      const json = await safeParseJson<{ success?: boolean; trains?: any[]; error?: string }>(res);
      if (json) {
        return {
          success: Boolean(json.success),
          trains: Array.isArray(json.trains) ? json.trains : [],
          error: json.error,
        };
      }
    } catch {}
  }

  try {
    const result = await withRailkitNativeFetch(async () => {
      return /^\d+$/.test(q) ? trainByNumber(q) : trainsByName(q);
    });
    const list = Array.isArray(result?.data)
      ? result.data
      : Array.isArray(result?.data?.trains)
      ? result.data.trains
      : [];
    return { success: true, trains: list };
  } catch (err: any) {
    return { success: false, trains: [], error: err?.message || 'Could not search trains right now.' };
  }
}

export async function fetchLiveTrainClient(
  rawTrainNumber: string,
  date?: string,
  exact = false,
  user?: UserProfile | null
): Promise<{ success: boolean; data?: any; error?: string }> {
  const trainNo = String(rawTrainNumber || '').replace(/\D/g, '');
  if (trainNo.length !== 5) {
    return { success: false, error: 'Please enter a valid 5-digit train number.' };
  }

  const dateStr = toDDMMYYYY(date);
  const cacheKey = `${trainNo}:${exact ? dateStr : 'auto'}`;
  const cached = liveTrainClientCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return { success: true, data: cached.data };
  }

  if (!shouldUseDirectSupabase()) {
    try {
      const qParts: string[] = [];
      if (date) qParts.push(`date=${encodeURIComponent(date)}`);
      if (exact) qParts.push('exact=1');
      const url = `/api/train/${trainNo}/live${qParts.length ? `?${qParts.join('&')}` : ''}`;
      const res = await apiFetch(url);
      const json = await safeParseJson<{ success?: boolean; data?: any; error?: string }>(res);
      if (json) {
        if (json.success && json.data) {
          liveTrainClientCache.set(cacheKey, { ts: Date.now(), data: json.data });
          return { success: true, data: json.data };
        }
        return { success: false, error: json.error || 'Could not load train status.' };
      }
    } catch {}
  }

  try {
    return await withRailkitNativeFetch(async () => {
      const [smartLive, infoRes] = await Promise.allSettled([
        trackTrainSmartClient(trainNo, dateStr, !exact),
        getTrainInfo(trainNo),
      ]);

      const liveData = smartLive.status === 'fulfilled' ? smartLive.value.data : null;
      const usedDate = smartLive.status === 'fulfilled' ? smartLive.value.usedDate : dateStr;
      const infoData = infoRes.status === 'fulfilled' && infoRes.value?.success ? infoRes.value.data : null;
      const routeStations = infoData ? extractRouteStations(infoData) : [];

      if (!liveData && (!infoData || exact)) {
        return {
          success: false,
          error: exact
            ? `No active running train found for #${trainNo} on ${dateStr}.`
            : 'No live status or schedule found for this train number.',
        };
      }

      const timeline = Array.isArray(liveData?.timeline) ? liveData.timeline : [];
      const trainName = liveData?.trainName || infoData?.trainInfo?.train_name || `Train #${trainNo}`;
      const serviceability = evaluateAnvtServiceability({ routeStations, liveTimeline: timeline });

      recordPnrCheckDirect({
        user,
        lookupType: 'live_status',
        trainNumber: trainNo,
        trainName,
        journeyDate: usedDate,
        isAnvtServiceable: serviceability.isArrivingAtAnvt,
        rawSummary: {
          statusNote: liveData?.statusNote || null,
          currentStationCode: liveData?.currentStationCode || null,
        },
      });

      const data = {
        trainNumber: trainNo,
        trainName,
        date: usedDate,
        statusNote: liveData?.statusNote || 'Scheduled timetable loaded',
        lastUpdate: liveData?.lastUpdate || null,
        currentStationCode: liveData?.currentStationCode || null,
        progress: liveData?.progress || null,
        timeline,
        routeStations,
        coachPosition: Array.isArray(liveData?.coachPosition) ? liveData.coachPosition : null,
        trainInfo: infoData?.trainInfo || null,
        serviceability,
      };

      liveTrainClientCache.set(cacheKey, { ts: Date.now(), data });
      return { success: true, data };
    });
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Unable to fetch live train status right now.',
    };
  }
}
