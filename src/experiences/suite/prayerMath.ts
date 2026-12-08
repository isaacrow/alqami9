/**
 * Offline Astronomical Prayer Times, Qibla Bearing, Haversine Geo-Math,
 * and MUL.APIN Babylonian Sky Ephemeris — ported faithfully from Alqami iOS (build 89).
 */

export type PrayerMethod = 'jafari' | 'mwl';
export type PrayerKey = 'fajr' | 'sunrise' | 'dhuhr' | 'asr' | 'maghrib' | 'isha';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

const dsin = (d: number) => Math.sin(d * D2R);
const dcos = (d: number) => Math.cos(d * D2R);
const dtan = (d: number) => Math.tan(d * D2R);
const dasin = (x: number) => Math.asin(Math.max(-1, Math.min(1, x))) * R2D;
const dacos = (x: number) => Math.acos(Math.max(-1, Math.min(1, x))) * R2D;
const datan2 = (y: number, x: number) => Math.atan2(y, x) * R2D;
const dacot = (x: number) => Math.atan(1 / x) * R2D;
const fixAngle = (a: number) => ((a % 360) + 360) % 360;
const fixHour = (h: number) => ((h % 24) + 24) % 24;

function julianDate(year: number, month: number, day: number): number {
  let y = year;
  let m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + day + b - 1524.5;
}

export function computePrayerTimes(
  date: Date,
  lat: number,
  lon: number,
  method: PrayerMethod
): Record<PrayerKey, Date> {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const midnight = new Date(year, month - 1, day, 0, 0, 0, 0);
  const tzOffsetHours = -midnight.getTimezoneOffset() / 60;
  const jd = julianDate(year, month, day) - lon / (15 * 24);

  const fajrAngle = method === 'jafari' ? 16 : 18;
  const ishaAngle = method === 'jafari' ? 14 : 17;
  const maghribAngle = method === 'jafari' ? 4 : null;

  const sun = (fraction: number) => {
    const d = jd + fraction - 2451545.0;
    const g = fixAngle(357.529 + 0.98560028 * d);
    const q = fixAngle(280.459 + 0.98564736 * d);
    const l = fixAngle(q + 1.915 * dsin(g) + 0.02 * dsin(2 * g));
    const e = 23.439 - 0.00000036 * d;
    const ra = datan2(dcos(e) * dsin(l), dcos(l)) / 15;
    return { decl: dasin(dsin(e) * dsin(l)), eq: q / 15 - fixHour(ra) };
  };

  const midDay = (t: number) => fixHour(12 - sun(t).eq);

  const sunAngleTime = (angle: number, t: number, beforeNoon: boolean) => {
    const decl = sun(t).decl;
    const x = (-dsin(angle) - dsin(decl) * dsin(lat)) / (dcos(decl) * dcos(lat));
    const span = dacos(x) / 15;
    return midDay(t) + (beforeNoon ? -span : span);
  };

  const asrTime = (t: number) => {
    const decl = sun(t).decl;
    const angle = -dacot(1 + dtan(Math.abs(lat - decl)));
    return sunAngleTime(angle, t, false);
  };

  let fajr = sunAngleTime(fajrAngle, 5 / 24, true);
  let sunrise = sunAngleTime(0.833, 6 / 24, true);
  let dhuhr = midDay(12 / 24);
  let asr = asrTime(13 / 24);
  let sunset = sunAngleTime(0.833, 18 / 24, false);
  let maghrib = maghribAngle !== null ? sunAngleTime(maghribAngle, 18 / 24, false) : sunset;
  let isha = sunAngleTime(ishaAngle, 18 / 24, false);

  // Refine pass
  fajr = sunAngleTime(fajrAngle, fajr / 24, true);
  sunrise = sunAngleTime(0.833, sunrise / 24, true);
  dhuhr = midDay(dhuhr / 24);
  asr = asrTime(asr / 24);
  sunset = sunAngleTime(0.833, sunset / 24, false);
  maghrib = maghribAngle !== null ? sunAngleTime(maghribAngle, maghrib / 24, false) : sunset;
  isha = sunAngleTime(ishaAngle, isha / 24, false);

  const toDate = (hours: number) => new Date(midnight.getTime() + (hours + tzOffsetHours - lon / 15) * 3600_000);

  return {
    fajr: toDate(fajr),
    sunrise: toDate(sunrise),
    dhuhr: toDate(dhuhr),
    asr: toDate(asr),
    maghrib: toDate(maghrib),
    isha: toDate(isha),
  };
}

export const KAABA_LAT = 21.4225;
export const KAABA_LON = 39.8262;
export const KARBALA_LAT = 32.616;
export const KARBALA_LON = 44.025;

/** Direction of the Kaaba in degrees clockwise from true north */
export function qiblaBearing(lat: number, lon: number): number {
  const dLon = KAABA_LON - lon;
  const y = dsin(dLon);
  const x = dcos(lat) * dtan(KAABA_LAT) - dsin(lat) * dcos(dLon);
  return fixAngle(datan2(y, x));
}

/** Distance in metres between two WGS84 coordinates */
export function geoDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const dLat = (lat2 - lat1) * D2R;
  const dLon = (lon2 - lon1) * D2R;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Bearing in degrees clockwise from true north */
export function geoBearingDegrees(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLon = (lon2 - lon1) * D2R;
  const y = Math.sin(dLon) * Math.cos(lat2 * D2R);
  const x = Math.cos(lat1 * D2R) * Math.sin(lat2 * D2R) - Math.sin(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.cos(dLon);
  return fixAngle(Math.atan2(y, x) * R2D);
}

/** Authentic MUL.APIN Mesopotamian Constellations (J2000 RA in hours, Dec in degrees) */
export interface BabylonianConstellation {
  id: string;
  ar: string;
  en: string;
  stars: Array<{ ra: number; dec: number }>;
  lines: Array<[number, number]>;
}

export const BABYLONIAN_CONSTELLATIONS: BabylonianConstellation[] = [
  {
    id: 'bull',
    ar: 'ثور السماء (الثريا وعين الثور)',
    en: 'The Bull of Heaven (GU4.AN.NA)',
    stars: [
      { ra: 4.599, dec: 16.51 },
      { ra: 3.79, dec: 24.11 },
      { ra: 5.438, dec: 28.61 },
      { ra: 4.476, dec: 19.18 },
    ],
    lines: [[0, 3], [3, 1], [0, 2]],
  },
  {
    id: 'lion',
    ar: 'الأسد',
    en: 'The Lion (UR.GU.LA)',
    stars: [
      { ra: 10.139, dec: 11.97 },
      { ra: 10.333, dec: 19.84 },
      { ra: 11.235, dec: 20.52 },
      { ra: 11.818, dec: 14.57 },
    ],
    lines: [[0, 1], [1, 2], [2, 3], [3, 0]],
  },
  {
    id: 'scorpion',
    ar: 'العقرب',
    en: 'The Scorpion (GIR.TAB)',
    stars: [
      { ra: 16.49, dec: -26.43 },
      { ra: 16.006, dec: -22.62 },
      { ra: 16.836, dec: -34.29 },
      { ra: 17.56, dec: -37.1 },
    ],
    lines: [[1, 0], [0, 2], [2, 3]],
  },
  {
    id: 'twins',
    ar: 'التوأمان العظيمان',
    en: 'The Great Twins (MASH.TAB.BA.GAL.GAL)',
    stars: [
      { ra: 7.577, dec: 31.89 },
      { ra: 7.755, dec: 28.03 },
    ],
    lines: [[0, 1]],
  },
  {
    id: 'shepherd',
    ar: 'الراعي الحق لآنو (الجبّار)',
    en: 'The True Shepherd of Anu (SIPA.ZI.AN.NA)',
    stars: [
      { ra: 5.919, dec: 7.41 },
      { ra: 5.242, dec: -8.2 },
      { ra: 5.419, dec: 6.35 },
      { ra: 5.679, dec: -1.94 },
      { ra: 5.603, dec: -1.2 },
      { ra: 5.533, dec: -0.3 },
    ],
    lines: [[0, 3], [2, 5], [3, 4], [4, 5], [3, 1], [0, 2]],
  },
  {
    id: 'wagon',
    ar: 'العربة (الدب الأكبر)',
    en: 'The Wagon (MAR.GID.DA)',
    stars: [
      { ra: 11.062, dec: 61.75 },
      { ra: 11.031, dec: 56.38 },
      { ra: 11.897, dec: 53.69 },
      { ra: 12.257, dec: 57.03 },
      { ra: 12.9, dec: 55.96 },
      { ra: 13.399, dec: 54.93 },
      { ra: 13.792, dec: 49.31 },
    ],
    lines: [[0, 1], [1, 2], [2, 3], [3, 0], [3, 4], [4, 5], [5, 6]],
  },
  {
    id: 'arrow',
    ar: 'السهم (الشعرى اليمانية)',
    en: 'The Arrow (KAK.SI.SÁ, Sirius)',
    stars: [{ ra: 6.752, dec: -16.72 }],
    lines: [],
  },
];

/** Exact J2000 horizontal altitude & azimuth (radians; azimuth clockwise from north) */
export function starHorizontal(
  star: { ra: number; dec: number },
  latitude: number,
  longitude: number,
  date: Date
): { alt: number; az: number } {
  const days = date.getTime() / 86_400_000 - 10_957.5;
  const gmst = (((18.697374558 + 24.06570982441908 * days) % 24) + 24) % 24;
  const lst = (gmst + longitude / 15) * 15 * D2R;
  const ha = lst - star.ra * 15 * D2R;
  const dec = star.dec * D2R;
  const lat = latitude * D2R;
  const alt = Math.asin(Math.sin(dec) * Math.sin(lat) + Math.cos(dec) * Math.cos(lat) * Math.cos(ha));
  let az = Math.atan2(-Math.sin(ha) * Math.cos(dec), Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.sin(lat) * Math.cos(ha));
  if (az < 0) az += Math.PI * 2;
  return { alt, az };
}
