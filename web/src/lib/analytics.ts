import type { BeforeSend } from '@vercel/analytics';

// Group ids and invite codes must not reach the analytics service, and neither may a query string.
export function redactUrl(url: string): string {
  const { origin, pathname } = new URL(url);
  const path = pathname
    .replace(/^\/groups\/[^/]+/, '/groups/[id]')
    .replace(/^\/join\/[^/]+/, '/join/[code]');
  return origin + path;
}

// TypeScript's Navigator has no Global Privacy Control field yet.
export type PrivacySignals = { globalPrivacyControl?: boolean; doNotTrack?: string | null };

export const asksNotToBeTracked = (signals: PrivacySignals): boolean =>
  signals.globalPrivacyControl === true || signals.doNotTrack === '1';

// Returning null drops the page view.
export const beforeSend: BeforeSend = (event) =>
  asksNotToBeTracked(navigator) ? null : { ...event, url: redactUrl(event.url) };
