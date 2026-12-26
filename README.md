# RailQuick — Instant Train Berth Delivery App

**RailQuick** is a mobile-first express essentials & travel-comfort delivery platform built for Indian Railways passengers, featuring live PNR verification, real-time train & bogie/coach position tracking, GPS station detection, cloud + native Voice-to-Text search, automated vendor order splitting, A-to-Z customer behavior & cart telemetry in Supabase, and native Android packaging via Capacitor.

---

## Table of Contents

1. [Core Capabilities & Passenger Flows](#1-core-capabilities--passenger-flows)
2. [Tech Stack](#2-tech-stack)
3. [PNR-Gated Store Availability & 20-Minute Station Cutoff](#3-pnr-gated-store-availability--20-minute-station-cutoff)
4. [Voice-to-Text Search Architecture](#4-voice-to-text-search-architecture)
5. [Catalog, Categories & Deduplicated Storefront](#5-catalog-categories--deduplicated-storefront)
6. [Backend API & Security Controls (`server/index.ts`)](#6-backend-api--security-controls-serverindexts)
7. [Supabase Database Schema & IST Analytics Views (`supabase/schema.sql`)](#7-supabase-database-schema--ist-analytics-views-supabaseschemasql)
8. [Project Structure](#8-project-structure)
9. [Environment Configuration & Local Development](#9-environment-configuration--local-development)
10. [Android APK Build Guide (Capacitor + Gradle)](#10-android-apk-build-guide-capacitor--gradle)
11. [Deployment (Vercel / Full-Stack)](#11-deployment-vercel--full-stack)

---

## 1. Core Capabilities & Passenger Flows

- **One-Tap Onboarding & Auth (`LoginScreen.tsx`, `OnboardingScreen.tsx`)**
  - Google Sign-In via Supabase Auth (PKCE flow on web + native Android Google Credential Manager / Chrome Custom Tabs returning directly via `in.railquick.app://auth-callback`).
  - Waitlisted passenger brand hero (`1,30,000+ Waitlisted Customers`) with branded headline (`"Need Emergency? RailQuick-it"`).
  - Native-phone responsive two-step onboarding capturing preferred display name (`"What should we call you?"`) and validated 10-digit Indian mobile number (`+91 [6-9]XXXXXXXXX`), stored cleanly in Supabase (`profiles` + Auth metadata) so returning users skip onboarding automatically.
- **Safe-Area & Responsive Mobile Layout (`capacitor.config.ts`, `MainActivity.java`, `src/index.css`)**
  - Capacitor `SystemBars` configured with `insetsHandling: 'css'` + `initialViewportFitValueHint: 'cover'` paired with global `--rq-safe-t` / `--rq-safe-b` utilities (`.pt-safe-*`, `.pb-safe-*`, `.bottom-safe-2.5`, `.top-safe-4`) so top headers, floating carts, and bottom sheets clear Android status bars, camera cutouts, and gesture navigation bars across phone screen sizes.
- **Location-First Home Experience (`StoreHomeScreen.tsx`)**
  - Instant browser/native GPS + IP reverse-geocoding showing the user's live address right below `RailQuick in` with an inline `Tap to add PNR & coach` trigger.
  - Sliding theme-adaptive campaign hero banners, interactive Quick Filter pills (`All`, `Top Picks`, `Sleep`, `Bestsellers`, `Under ₹99`), category-specific theme strips, **zero duplicate product cards** across shelves (`homeShowcaseData` exclusion engine), and smooth `ADD` -> `- 1 +` steppers without viewport scroll jumps.
- **Isolated Quick Tools (`CheckTrainSheet.tsx`, `PnrQuickSheet.tsx`, `LiveStatusScreen.tsx`)**
  - Two compact Home Quick Tool pills (`Check Train` & `Coach Order`):
    - **Check Train**: Live running status by train number or verified PNR, stop-by-stop timeline, delay notes, and station board.
    - **Coach Order**: 20+ bogie rake visualizer (`TrainCoachDiagram.tsx`) mapping engine, General, Sleeper, AC 3-Tier/2-Tier/1st Class, and Pantry coaches cleanly inside an isolated modal flow.
- **Smart Checkout & Live Tracking (`CartSheet.tsx`, `BlinkitOrderTracker.tsx`)**
  - Transparent itemization (`Subtotal`, `Handling Fee`, `Delivery Fee` with free-delivery threshold incentives, and `Grand Total` via `src/lib/orderCategorizer.ts`).
  - Pre-checkout `"Before you checkout"` cross-sell category strip with live `- qty +` controls.
  - Inline PNR verification (`PnrQuickSheet.tsx`), Indian mobile validation (`src/lib/validation.ts`), editable Coach & Seat selector, idempotent order creation (`x-idempotency-key`), and Web Share / Android Share Sheet support.
  - **Expanding Corridor UX**: When a verified PNR does not halt at the currently live hub corridor, Checkout and PNR Quick Sheet present a clear service-coverage card listing the active hub and upcoming stations (`New Delhi`, `Kanpur`, `Lucknow`, `Prayagraj`, `Varanasi`, `Patna`, and more) with a one-tap `"Notify Me / Request Route"` tracker (`train_requests`).
  - **Multi-Stage Tracker & Vendor Split**: Automatic 3-vendor splitting (`platform_mart`, `care_pharmacy`, `travel_tech`) plus PIN-protected Vendor Fulfillment Portal (`VendorPortalScreen.tsx`).

---

## 2. Tech Stack

| Layer | Technologies Used |
| :--- | :--- |
| **Frontend UI** | React `19.0`, TypeScript `5.7`, Vite `6.2`, Tailwind CSS v4 (`@tailwindcss/vite`), Framer Motion `12.4`, Lucide Icons |
| **Backend Server** | Node.js, Express `4.21` (`server/index.ts`), `tsx`, `cors`, `dotenv` |
| **Railway Data Engine** | `railkit` SDK (Live PNR lookup, Live Train Running Status, Coach/Bogie Composition, Live Station Departures/Arrivals) with server-side timeout & circuit breaker |
| **Database, Auth & Realtime** | Supabase (`@supabase/supabase-js` `2.49`) — PostgreSQL, RLS policies, Google OAuth + PKCE, Realtime Postgres Change subscriptions |
| **Voice-to-Text Models** | **Groq** (`whisper-large-v3-turbo` STT + `llama-3.1-8b-instant` Hinglish/Hindi-to-English search keyword normalizer), **Google Gemini** (`gemini-2.5-flash` audio transcription), **OpenAI** (`gpt-4o-mini-transcribe`), **Web Speech API** + **Web Audio `AudioContext` VAD** (`950ms` silence auto-stop), and Android native `RecognizerIntent` |
| **Mobile Runtime** | Capacitor `9.2` (`@capacitor/core`, `@capacitor/android`, `@capacitor/app`, `@capacitor/browser`), custom `RailQuickAuth` native Java/Kotlin bridge (`in.railquick.app`) |
| **Testing** | Node native test runner (`node --test tests/api.integration.test.mjs`) & TypeScript compiler (`tsc --noEmit`) |

---

## 3. PNR-Gated Store Availability & 20-Minute Station Cutoff

### Store Open / Close State (`store_settings.is_open`)
1. **Before PNR Verification**: Even if `store_settings.is_open` is `false`, the Home storefront stays visually clean (normal emerald/category theme, search, and Add-to-Cart enabled) so travelers can browse and assemble their cart before entering a PNR.
2. **Once Serviceable PNR is Entered (Pre-verified or During Checkout)**:
   - **Checkout (`CartSheet.tsx`)** and **PNR Sheet (`PnrQuickSheet.tsx`)** immediately display **`"We are currently unavailable due to high demand"`** and lock checkout submission while preserving cart items.
   - **Home (`StoreHomeScreen.tsx`)** immediately reflects the golden **`"Currently unavailable"`** (`Due to high demand`) banner and synced native status bar.
3. **Zero Stale Checkout State**: `GET /api/store-status` supports `?fresh=1` (with a `2s` TTL fallback), `App.tsx` polls `?fresh=1` every `3s` whenever `CartSheet` is open (alongside Supabase Realtime `postgres_changes`), and `CartSheet` performs an explicit fresh pre-flight check right when tapping **Place Order**, followed by an authoritative server check inside `POST /api/orders` (`409` `{ storeClosed: true }`).

### 20-Minute Station Arrival Cutoff (`src/lib/anvtTimer.ts` & `server/index.ts`)
- For verified trains halting at **Anand Vihar Terminal (`ANVT`)**, `anvtTimer.ts` tracks live ETA / countdown to arrival.
- Once the train is within **20 minutes** of station arrival (or has already departed the halt), ordering locks automatically across Home (`20-Min ANVT Cutoff Active`), Checkout (`Locked (<20m)` / `Train Departed`), and backend `POST /api/orders` (`409` `cutoffLocked: true`).

---

## 4. Voice-to-Text Search Architecture

1. **Capabilities Discovery (`GET /api/voice/capabilities`)**: Checks environment variables and Supabase `app_config` (`groq_api_key`, `gemini_api_key`, `openai_api_key`) at runtime without ever leaking keys to the browser bundle.
2. **Hybrid Capture Pipeline (`StoreHomeScreen.tsx`)**:
   - **Android Native APK**: Invokes `RailQuickAuth.startSpeechRecognition()` via Android's native speech recognizer.
   - **Cloud Audio Capture (`MediaRecorder` + Web Audio VAD)**: Records mic audio (`audio/webm` / `audio/mp4` / `audio/ogg` / `audio/wav`), detects `950ms` post-speech silence via `AnalyserNode` (skipping silent/empty blobs `< 250` bytes), and uploads Base64 audio to `POST /api/voice/transcribe`.
   - **Provider Priority on Server**:
     1. **Groq (`whisper-large-v3-turbo`)** + Hinglish/Devanagari search keyword extractor (`llama-3.1-8b-instant`)
     2. **Gemini (`gemini-2.5-flash`)** audio transcription fallback
     3. **OpenAI (`gpt-4o-mini-transcribe`)** fallback
   - **Graceful Fallback UX**: Shows real-time listening wave + live/auto-typed query directly inside the Search overlay, returning cleanly to clickable default product suggestions if speech could not be understood.

---

## 5. Catalog, Categories & Deduplicated Storefront

- **76 Curated Travel Products (`server/catalogFallback.ts` & `supabase/schema.sql`)** across **7 active rail-travel categories**:
  1. `snacks` — Snacks, Biscuits & Namkeen
  2. `water-drinks` — Chilled Water & Beverages
  3. `medicines` — General OTC & Pain Relief
  4. `hygiene-baby` — Hygiene, Wipes & Sanitary Care
  5. `sweets-treats` — Chocolates, Mints & Berth Treats
  6. `electronics` — Travel Tech (Earbuds, Fast Chargers, iPhone/USB-C Cables, Power Banks)
  7. `sleep-comfort` — Sleep, Eye Masks, Neck Pillows & Berth Care
- **Zero Duplicate Cards**: `homeShowcaseData` maintains a `usedIds` exclusion `Set` across every Home shelf so no product repeats vertically while the filterable `"All Travel Essentials"` catalog deduplicates by `id` and `name`.

---

## 6. Backend API & Security Controls (`server/index.ts`)

- **Security & Stability**: Bearer JWT verification (`requireAuth`), PIN-guarded vendor middleware (`requireVendorAuth`), server-side pricing recomputation from catalog prices, duplicate-submission prevention (`idempotency_key` + in-memory cache), Indian mobile regex validator, sliding-window rate limiters (`railkitLimiter`, `writeLimiter`), RailKit upstream timeouts & circuit breaker.
- **API Endpoints**:
  - `GET /api/health` — Server uptime, Supabase connectivity, RailKit config & circuit state
  - `GET /api/store-status[?fresh=1]` — Store open/closed flag, fee configuration, public support metadata
  - `GET /api/location/reverse` & `GET /api/location/ip` — Reverse GPS address & IP geolocation fallback
  - `GET /api/catalog` — Categories, 76-SKU product list, featured spotlights (`30s` cache + Supabase source)
  - `GET /api/pnr/:pnr` — PNR verification, coach/seat resolution, full route, and ANVT halt serviceability
  - `GET /api/train/:trainNo/live` — Live running status, station timeline, and coach/bogie position diagram
  - `GET /api/train/search` & `GET /api/station/:code/live` — Train autocomplete & live station departures/arrivals
  - `GET /api/orders` & `POST /api/orders` — Authenticated order history & idempotent order creation (enforces store open, user allow-ordering flag, 20-min cutoff)
  - `PATCH /api/orders/:id/status` — Order status lifecycle updates
  - `POST /api/vendor/auth`, `GET /api/vendor/orders`, `POST /api/vendor/orders/:id/status` — Vendor Portal APIs
  - `POST /api/test-case/anvt` — Realistic multi-category ANVT order seeder
  - `GET /api/profile` & `POST /api/profile` — Passenger name, mobile validation, theme, onboarding status & latest PNR/train/coach/seat persistence
  - `POST /api/cart/sync` — Live open-cart & abandoned-cart telemetry sync (`cart_sessions`)
  - `POST /api/analytics/event` — Comprehensive A-to-Z behavioral tracking (`user_activity_logs`)
  - `POST /api/suggest-product`, `POST /api/train-request`, `POST /api/contact` — Demand capture & customer support
  - `GET /api/voice/capabilities` & `POST /api/voice/transcribe` — Voice search STT & keyword normalization

---

## 7. Supabase Database Schema & IST Analytics Views (`supabase/schema.sql`)

### Core Tables (15 Tables)
`profiles`, `app_config`, `store_settings`, `categories`, `products`, `featured_spotlights`, `pnr_checks`, `orders`, `vendors`, `vendor_order_splits`, `train_requests`, `contact_messages`, `product_suggestions`, `user_activity_logs`, `cart_sessions`

### Pre-Built IST (`Asia/Kolkata`) Analytics Views (6 Views)
1. `public.v_customer_master` — Full customer CRM directory (name, email, phone, onboarding status, latest PNR/train/coach/seat, order count, lifetime spend, last activity timestamp, per-user controls)
2. `public.v_customer_live_carts` — Real-time active/abandoned carts with item breakdown and value
3. `public.v_customer_behavior_feed` — Chronological clickstream & navigation feed (logins, searches, voice queries, product views, add/remove cart, PNR checks, tab switches, shares)
4. `public.v_customer_orders_master` — Consolidated orders table with delivery location, coach/seat, item counts, fees, and status
5. `public.v_customer_requests_and_support` — Combined union view of out-of-route station requests, product suggestions, and support messages
6. `public.v_category_order_analytics` — Per-category SKU counts, units ordered, and gross revenue rollup

---

## 8. Project Structure

```text
APPLICATION_APP/
├── api/
│   └── index.ts                    # Vercel serverless entrypoint exporting Express app
├── android/                        # Capacitor Android native project (in.railquick.app)
├── public/assets/                  # Static product cutouts, category artwork & logos
├── server/
│   ├── index.ts                    # Express API server, RailKit, STT, tracking & order engine
│   ├── catalogFallback.ts          # 7-category, 76-SKU travel catalog & spotlights fallback
│   └── trackingService.ts          # Supabase telemetry, cart session & profile sync helpers
├── src/
│   ├── components/                 # 19 modular React UI screens & bottom sheets
│   ├── lib/                        # API fetch, anvtTimer, analytics, Supabase & validators
│   ├── App.tsx                     # Root state machine, Realtime sync, PNR/store gates
│   └── types.ts                    # Shared TypeScript interfaces
├── supabase/
│   └── schema.sql                  # Full idempotent PostgreSQL DDL, seeds, RLS & 6 IST views
├── tests/
│   └── api.integration.test.mjs    # Automated Express backend integration test suite
├── capacitor.config.ts             # Capacitor native wrapper configuration
├── package.json                    # Scripts & dependencies
├── tsconfig.json                   # TypeScript compiler configuration
└── vite.config.ts                  # Vite bundler & dev `/api` proxy configuration
```

---

## 9. Environment Configuration & Local Development

### Required Environment Variables (`.env`)
Create `.env` in the project root (never commit real secrets to Git):

```env
# Public client configuration (Vite)
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your_supabase_publishable_key
VITE_GOOGLE_CLIENT_ID=your_google_oauth_web_client_id
# Optional for native APK pointing to a hosted backend:
# VITE_API_BASE_URL=https://your-backend-domain.vercel.app

# Server secrets (Express / Vercel only)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SECRET_KEY=your_supabase_service_role_key
RAILKIT_API_KEY=your_railkit_api_key
VENDOR_ACCESS_PIN=ANVT2026
PORT=3001

# Optional Voice-to-Text provider keys (can also be stored in Supabase app_config)
# GROQ_API_KEY=gsk_...
# GEMINI_API_KEY=AIza...
# OPENAI_API_KEY=sk-...
```

### Setup & Verification Commands

```bash
# 1. Install dependencies
npm install

# 2. Apply Supabase schema
# Paste supabase/schema.sql into your Supabase SQL Editor and run it.

# 3. Start full-stack dev server (Express API on :3001 + Vite on :5173)
npm run dev

# 4. Run TypeScript check & production build
npx tsc --noEmit && npm run build

# 5. Run automated backend integration tests
npm test
```

---

## 10. Android APK Build Guide (Capacitor + Gradle)

```bash
# 1. Build latest production web bundle into dist/
npm run build

# 2. Sync dist/ and plugins into android/app/src/main/assets/public
npx cap sync android

# 3. Build Android Debug APK
cd android && ./gradlew assembleDebug

# Output APK location:
# android/app/build/outputs/apk/debug/app-debug.apk
```

For testing an emulator or USB-connected Android device against a local backend server on port `3001`:
```bash
adb reverse tcp:3001 tcp:3001
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

---

## 11. Deployment (Vercel / Full-Stack)

- `vercel.json` builds `dist/` via `npm run build` and rewrites `/api/:path*` to `api/index.ts`.
- Add `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `RAILKIT_API_KEY`, `VENDOR_ACCESS_PIN`, and `VITE_SUPABASE_*` / `VITE_GOOGLE_CLIENT_ID` in Vercel Project Environment Variables before deploying.
- Inside the client bundle, `src/lib/supabase.ts` and `src/App.tsx` enforce `isCapacitorNative()` checks so native APKs run full store workflows without hitting web maintenance redirects.
