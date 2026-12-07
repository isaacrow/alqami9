/**
 * The web address printed on an object's QR label. Any phone camera opens it (no app, no scanner needed): the
 * object's own page (object.html). ALQAMI's scanner reads the same link and opens the object in the camera view
 * (src/scan/resolveCode.ts accepts "?artifact=<id>" links). Labels are always printed with the public site's address,
 * even when made on a test copy of the site.
 */
import { isMuseumMode, museumMode } from '../utils/museumMode';

export const SITE_URL =
  (import.meta.env.VITE_SITE_URL as string | undefined) ||
  (typeof location !== 'undefined' &&
  (location.hostname.endsWith('.trycloudflare.com') ||
    /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname))
    ? new URL(import.meta.env.BASE_URL || './', location.href).href
    : 'https://alqami.net/');

export function objectUrl(id: string): string {
  // Labels in the Al-Kafeel Museum open in visitor mode (src/utils/museumMode.ts): no owner-only controls.
  const visitor = id.startsWith('KFL-') ? '&museum=visitor' : '';
  return new URL(`object.html?artifact=${encodeURIComponent(id)}${visitor}`, SITE_URL).href;
}

/** The scanner page: in museum/kiosk/visitor mode opens kafeel-scan.html so visitors never hit the owner login screen. */
export function scannerUrl(): string {
  const base = new URL(import.meta.env.BASE_URL || './', location.href);
  if (isMuseumMode()) {
    const m = museumMode();
    return new URL(`kafeel-scan.html?museum=${encodeURIComponent(m)}`, base).href;
  }
  return new URL('kafeel-scan.html', base).href;
}
