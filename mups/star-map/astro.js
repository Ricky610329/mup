// ============================================================
// Star Map — astro.js — time, sidereal time, precession, alt/az,
// Sun position, rise/set, time-zone helpers and time phrases.
// ============================================================
// Depends on globals defined in app.js: observer
// Depends on data: STARS (via app.js), none otherwise.

const DEG = Math.PI / 180;

// ---- Simulated clock: null = live (real time), otherwise a fixed instant (ms since epoch, UTC) ----
let simTime = null;
function nowMs() { return simTime === null ? Date.now() : simTime; }
const julianDate = (ms) => ms / 86400000 + 2440587.5;
const norm360 = (x) => ((x % 360) + 360) % 360;

// Greenwich mean sidereal time in degrees
function gmstDeg(ms) {
  const d = julianDate(ms) - 2451545.0, T = d / 36525;
  return norm360(280.46061837 + 360.98564736629 * d + 0.000387933 * T * T - T * T * T / 38710000);
}
// Local sidereal time in degrees for the observer (east longitude positive)
function lstDegAt(ms, lon) { return norm360(gmstDeg(ms) + (lon === undefined ? observer.lon : lon)); }
function computeLST() { return lstDegAt(nowMs()); }

// ---- Precession J2000 -> date (IAU 1976). ra in hours, dec in degrees; returns [ra hours, dec degrees] ----
function precessToDate(raH, decDeg, ms) {
  const T = (julianDate(ms) - 2451545.0) / 36525;
  const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T * T * T) / 3600 * DEG;
  const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T * T * T) / 3600 * DEG;
  const theta = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T * T * T) / 3600 * DEG;
  const a = raH * 15 * DEG, d = decDeg * DEG;
  const A = Math.cos(d) * Math.sin(a + zeta);
  const B = Math.cos(theta) * Math.cos(d) * Math.cos(a + zeta) - Math.sin(theta) * Math.sin(d);
  const C = Math.sin(theta) * Math.cos(d) * Math.cos(a + zeta) + Math.cos(theta) * Math.sin(d);
  const ra = Math.atan2(A, B) + z;
  return [norm360(ra / DEG) / 15, Math.asin(Math.max(-1, Math.min(1, C))) / DEG];
}

// ---- Horizontal coordinates. Inputs are coordinates of date. Returns { alt, az } in degrees (az: 0 = N, 90 = E) ----
function altAzAt(raH, decDeg, ms, lat, lon) {
  const H = (lstDegAt(ms, lon) - raH * 15) * DEG, phi = (lat === undefined ? observer.lat : lat) * DEG, d = decDeg * DEG;
  const sinAlt = Math.sin(phi) * Math.sin(d) + Math.cos(phi) * Math.cos(d) * Math.cos(H);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const az = Math.atan2(-Math.cos(d) * Math.sin(H), Math.sin(d) * Math.cos(phi) - Math.cos(d) * Math.cos(H) * Math.sin(phi));
  return { alt: alt / DEG, az: norm360(az / DEG) };
}
// Inverse: horizontal -> equatorial of date. Returns { ra (hours), dec (degrees) }
function equatorialFromAltAz(altDeg, azDeg, ms) {
  const a = altDeg * DEG, A = azDeg * DEG, phi = observer.lat * DEG;
  const sinDec = Math.sin(a) * Math.sin(phi) + Math.cos(a) * Math.cos(phi) * Math.cos(A);
  const dec = Math.asin(Math.max(-1, Math.min(1, sinDec)));
  const H = Math.atan2(-Math.cos(a) * Math.sin(A), Math.sin(a) * Math.cos(phi) - Math.cos(a) * Math.sin(phi) * Math.cos(A));
  return { ra: norm360(lstDegAt(ms) - H / DEG) / 15, dec: dec / DEG };
}
function starAltitude(raH, decDeg) { return altAzAt(raH, decDeg, nowMs()).alt * DEG; }

// ---- Sun (low precision, about 0.01 degree). Returns { ra (hours), dec (degrees) } of date ----
function sunEquatorial(ms) {
  const d = julianDate(ms) - 2451545.0;
  const L = norm360(280.460 + 0.9856474 * d), g = norm360(357.528 + 0.9856003 * d) * DEG;
  const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG, eps = (23.4393 - 0.0000004 * d) * DEG;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  return { ra: norm360(ra / DEG) / 15, dec: Math.asin(Math.sin(eps) * Math.sin(lambda)) / DEG };
}
function getSunPosition() { const s = sunEquatorial(nowMs()); return raDecToSphere(s.ra, s.dec); }
function sunState(ms) {
  const s = sunEquatorial(ms), aa = altAzAt(s.ra, s.dec, ms);
  const a = aa.alt;
  const phase = a > 0 ? 'day' : a > -6 ? 'civil twilight' : a > -12 ? 'nautical twilight' : a > -18 ? 'astronomical twilight' : 'night';
  return { alt: a, az: aa.az, phase };
}

// ---- Compass ----
const COMPASS16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compassName = (az) => COMPASS16[Math.round(norm360(az) / 22.5) % 16];
const fmtDeg = (x, d = 0) => (Math.abs(x) < 0.5 * Math.pow(10, -d) ? 0 : x).toFixed(d) + '°';

// ---- Time zones ----
const dtfCache = {};
function dtfFor(tz) {
  if (!dtfCache[tz]) dtfCache[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  return dtfCache[tz];
}
// minutes east of UTC at the given instant for an IANA zone (null if unknown)
function tzOffsetMinutes(ms, tz) {
  try {
    const o = {};
    dtfFor(tz).formatToParts(new Date(ms)).forEach((p) => { o[p.type] = p.value; });
    const asUtc = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour % 24, +o.minute, +o.second);
    return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
  } catch (e) { return null; }
}
// The observer's UTC offset (minutes) at an instant: IANA zone when known, else solar offset from longitude
function observerOffsetMin(ms) {
  if (observer.tz) { const o = tzOffsetMinutes(ms === undefined ? nowMs() : ms, observer.tz); if (o !== null) return o; }
  return Math.round(observer.lon / 15) * 60;
}
function offsetLabel(min) {
  const sign = min < 0 ? '-' : '+', a = Math.abs(min), h = Math.floor(a / 60), m = a % 60;
  return 'UTC' + sign + h + (m ? ':' + String(m).padStart(2, '0') : '');
}
// local wall-clock fields -> UTC ms using the observer's zone
function localToUtcMs(y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, 0);
  if (!observer.tz) return guess - Math.round(observer.lon / 15) * 3600000;
  let t = guess - (tzOffsetMinutes(guess, observer.tz) || 0) * 60000;
  const o2 = tzOffsetMinutes(t, observer.tz);
  if (o2 !== null) t = guess - o2 * 60000;
  return t;
}
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n) => String(n).padStart(2, '0');
// "Thu 26 Nov 2026 21:00 (UTC+8)"
function formatLocal(ms, withZone = true) {
  const off = observerOffsetMin(ms), d = new Date(ms + off * 60000);
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MO[d.getUTCMonth()]} ${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}` + (withZone ? ` (${offsetLabel(off)})` : '');
}
const formatClock = (ms) => { const d = new Date(ms + observerOffsetMin(ms) * 60000); return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`; };
const localParts = (ms) => { const d = new Date(ms + observerOffsetMin(ms) * 60000); return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), wd: d.getUTCDay() }; };
const isoUtc = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

// ---- Time phrases ----
// Returns { ms } (instant), { live: true }, or { error }.
function parseTimeInput(input) {
  if (typeof input === 'number' && isFinite(input)) return { ms: input > 1e11 ? input : input * 1000 };
  if (typeof input !== 'string' || !input.trim()) return { error: 'time must be a non-empty string.' };
  let s = input.trim();
  const low = s.toLowerCase().replace(/[,]+/g, ' ').replace(/\s+/g, ' ');
  const now = Date.now(), lp = localParts(now);
  if (/^(now|live|current|right now|present|現在|此刻|即時|目前)$/.test(low)) return { live: true };

  // ISO / explicit date-time
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[t ](\d{1,2})(?::(\d{2}))?(?::(\d{2})(?:\.\d+)?)?)?\s*(z|utc|gmt|[+-]\d{2}(?::?\d{2})?)?$/i.exec(s);
  if (m) {
    const [, y, mo, d, hh, mi, ss, tz] = m;
    const hour = hh === undefined ? 21 : +hh, minute = mi === undefined ? 0 : +mi;
    if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31 || hour > 24 || minute > 59) return { error: `"${input}" is not a valid date and time.` };
    if (tz) {
      let off = 0;
      if (!/^(z|utc|gmt)$/i.test(tz)) { const t = /^([+-])(\d{2}):?(\d{2})?$/.exec(tz); off = (t[1] === '-' ? -1 : 1) * (+t[2] * 60 + (+t[3] || 0)); }
      return { ms: Date.UTC(+y, +mo - 1, +d, hour, minute, +ss || 0) - off * 60000, explicitZone: true, defaultedHour: hh === undefined };
    }
    return { ms: localToUtcMs(+y, +mo, +d, hour, minute) + (+ss || 0) * 1000, localAssumed: true, defaultedHour: hh === undefined };
  }
  // "Jan 15 2027 9pm", "15 January 2027 21:00", "January 15, 2027"
  m = /^(?:(\d{1,2})\s+([a-z]{3,9})|([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?)(?:\s+(\d{4}))?(?:\s+(?:at\s+)?(.+))?$/.exec(low);
  if (m) {
    const mon = MO.findIndex((x) => (m[2] || m[3]).startsWith(x.toLowerCase()));
    if (mon >= 0) {
      const day = +(m[1] || m[4]), year = m[5] ? +m[5] : lp.y;
      const t = m[6] ? clockFrom(m[6]) : { h: 21, mi: 0 };
      if (t) return { ms: localToUtcMs(year, mon + 1, day, t.h, t.mi), localAssumed: true, defaultedHour: !m[6] };
    }
  }
  // relative: "in 3 hours", "+2h", "3 hours later", "in 2 days"
  m = /^(?:in\s+|\+)?(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes|d|day|days)(?:\s+(?:later|from now))?$/.exec(low);
  if (m) { const n = parseFloat(m[1]), u = m[2][0]; return { ms: nowMs() + n * (u === 'h' ? 3600000 : u === 'm' ? 60000 : 86400000) }; }

  // day word + clock
  const dayWord = /(tomorrow|明天|明晚|明日|day after tomorrow|後天|today|tonight|this evening|今晚|今天|今夜|今日|this morning|yesterday|昨天|昨晚)/.exec(low);
  const parts = lp;
  let dayOffset = 0, hour = null, minute = 0, label = null;
  if (dayWord) {
    const w = dayWord[1];
    if (/tomorrow|明天|明晚|明日/.test(w) && !/day after/.test(low)) dayOffset = 1; else if (/day after tomorrow|後天/.test(low)) dayOffset = 2; else if (/yesterday|昨天|昨晚/.test(w)) dayOffset = -1;
    if (/tonight|今晚|今夜|明晚|昨晚/.test(low)) { hour = 21; label = '"tonight" is taken as 21:00 local time'; }
    else if (/evening|傍晚|晚上/.test(low)) { hour = 20; label = '"this evening" is taken as 20:00 local time'; }
    else if (/morning|早上|清晨/.test(low)) { hour = 7; }
  }
  if (/midnight|午夜|半夜|子夜/.test(low)) { hour = 0; minute = 0; if (!dayWord || /tonight|evening|今晚|今夜/.test(low) || !/today/.test(low)) dayOffset += 1; label = '"midnight" is taken as 00:00 at the start of the next day'; }
  else if (/noon|midday|中午|正午/.test(low)) { hour = 12; }
  else if (/dawn|sunrise|日出|黎明/.test(low) || /dusk|sunset|日落|黃昏|傍晚/.test(low)) {
    const rising = /dawn|sunrise|日出|黎明/.test(low);
    const base = localToUtcMs(parts.y, parts.mo, parts.d + dayOffset, 12, 0);
    const t = findSunEvent(base, rising);
    if (t) return { ms: t, phrase: (rising ? 'sunrise' : 'sunset') + ' was computed for this place and date' };
    return { error: `There is no ${rising ? 'sunrise' : 'sunset'} at this latitude on that date (polar day or night).` };
  }
  const clk = clockFrom(low);
  if (clk) { hour = clk.h; minute = clk.mi; }
  if (hour === null && (dayWord || /evening|night|晚/.test(low))) hour = 21;
  if (hour !== null || dayWord) {
    if (hour === null) hour = parts.h;
    let ms = localToUtcMs(parts.y, parts.mo, parts.d + dayOffset, hour, minute);
    // "tonight"/"今晚" when it is already past that hour but still night (before 05:00): keep the current night
    if (/tonight|今晚|今夜/.test(low) && dayOffset === 0 && clk === null) {
      if (parts.h < 5) ms = localToUtcMs(parts.y, parts.mo, parts.d - 1, 21, 0);
      if (parts.h >= 22) ms = now;
    }
    return { ms, phrase: (label && clk === null) ? label : undefined };
  }
  // last resort: let the browser parse it, treating it as a local wall-clock reading
  const t = Date.parse(s + (/(z|gmt|utc|[+-]\d{2}:?\d{2})$/i.test(s) ? '' : ' GMT'));
  if (!isNaN(t)) {
    if (/(z|gmt|utc|[+-]\d{2}:?\d{2})$/i.test(s)) return { ms: t, explicitZone: true };
    const d = new Date(t);
    return { ms: localToUtcMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()), localAssumed: true };
  }
  return { error: `Could not understand the time "${input}".` };
}
const CN_DIGIT = { '零': 0, '〇': 0, '一': 1, '二': 2, '兩': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
function cnNumber(s) {
  if (/^\d+$/.test(s)) return +s;
  if (s === '十') return 10;
  let m = /^十(.)$/.exec(s); if (m) return 10 + (CN_DIGIT[m[1]] || 0);
  m = /^(.)十(.)?$/.exec(s); if (m) return (CN_DIGIT[m[1]] || 0) * 10 + (m[2] ? CN_DIGIT[m[2]] || 0 : 0);
  return CN_DIGIT[s] === undefined ? NaN : CN_DIGIT[s];
}
// "9pm", "9:30 pm", "21:00", "at 10", "晚上9點", "21點30分"
function clockFrom(str) {
  let m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/i.exec(str);
  if (m) { let h = +m[1] % 12; if (/p/i.test(m[3])) h += 12; return { h, mi: +m[2] || 0 }; }
  m = /(\d{1,2}):(\d{2})/.exec(str);
  if (m && +m[1] < 25 && +m[2] < 60) return { h: +m[1] % 24, mi: +m[2] };
  const N = '(\\d{1,2}|[零〇一二兩两三四五六七八九十]{1,3})';
  m = new RegExp('(?:晚上|下午|今晚|明晚|傍晚|今夜)\\s*' + N + '\\s*[點点時时](?:\\s*(半|' + N + ')\\s*分?)?').exec(str);
  if (m) { let h = cnNumber(m[1]); if (h < 12) h += 12; return { h: h % 24, mi: m[2] === '半' ? 30 : (m[2] ? cnNumber(m[2]) : 0) || 0 }; }
  m = new RegExp('(?:早上|上午|清晨)?\\s*' + N + '\\s*[點点時时](?:\\s*(半|' + N + ')\\s*分?)?').exec(str);
  if (m) return { h: cnNumber(m[1]) % 24, mi: m[2] === '半' ? 30 : (m[2] ? cnNumber(m[2]) : 0) || 0 };
  m = /\bat\s+(\d{1,2})\b/.exec(str);
  if (m && +m[1] <= 24) { const h = +m[1]; return { h: h % 24, mi: 0 }; }
  return null;
}
// next sunrise/sunset after (or around) a base instant, searching 30 hours in 5-minute steps then bisecting
function findSunEvent(baseMs, rising) {
  const altAt = (t) => { const s = sunEquatorial(t); return altAzAt(s.ra, s.dec, t).alt + 0.833; };
  const start = baseMs - 12 * 3600000;
  let prev = altAt(start);
  for (let t = start + 300000; t <= start + 30 * 3600000; t += 300000) {
    const a = altAt(t);
    if ((rising && prev < 0 && a >= 0) || (!rising && prev >= 0 && a < 0)) {
      let lo = t - 300000, hi = t;
      for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; const am = altAt(mid); if ((rising && am < 0) || (!rising && am >= 0)) lo = mid; else hi = mid; }
      // choose the event that falls on the local calendar day of baseMs when there is a choice
      const ev = Math.round((lo + hi) / 2);
      const lp0 = localParts(baseMs), lp1 = localParts(ev);
      if (lp0.d === lp1.d) return ev;
      prev = a; continue;
    }
    prev = a;
  }
  return null;
}

// ---- Rise / transit / set of a fixed equatorial position over the next 24 hours ----
function riseSetTransit(raH, decDeg, ms) {
  const step = 300000, n = 288;
  let prev = altAzAt(raH, decDeg, ms).alt, maxAlt = prev, maxT = ms, rise = null, set = null, minAlt = prev;
  for (let i = 1; i <= n; i++) {
    const t = ms + i * step, a = altAzAt(raH, decDeg, t).alt;
    if (rise === null && prev < 0 && a >= 0) rise = t;
    if (set === null && prev >= 0 && a < 0) set = t;
    if (a > maxAlt) { maxAlt = a; maxT = t; }
    if (a < minAlt) minAlt = a;
    prev = a;
  }
  return { rise, set, transit: maxT, maxAlt, alwaysUp: minAlt >= 0, neverUp: maxAlt < 0 };
}
