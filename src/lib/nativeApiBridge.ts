/**
 * Minimal Capacitor native bridge.
 * Security note: All RailKit lookups and privileged order operations stay strictly
 * on the backend server (`server/index.ts`) so zero API keys exist in client bundles.
 */
export function initNativeApiBridge() {
  // Intentionally left minimal; native builds should call the hosted backend API base URL.
}
