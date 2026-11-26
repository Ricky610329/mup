// ============================================================
// Star Map — settings.js — Toolbar time controls and settings panel
// ============================================================
// Depends on globals (app.js): observer, overlays, horizonLock, simTime, applyPlace, setViewToLocalSky, setHorizonLock,
//   refreshCoords, updateCaption, notifyUser, placeText, placeFacts; astro.js: nowMs, formatLocal, parseTimeInput

const PRESET_NAMES = ['Taipei', 'Kaohsiung', 'Tokyo', 'Seoul', 'Beijing', 'Hong Kong', 'Singapore', 'Delhi', 'Dubai', 'Moscow', 'London', 'Paris', 'Cairo', 'Cape Town', 'New York', 'Los Angeles', 'Honolulu', 'Mexico City', 'Sao Paulo', 'Sydney', 'Auckland', 'North Pole', 'South Pole'];

function initSettings() {
  const btn = document.getElementById('settingsBtn');
  const panel = document.getElementById('settingsPanel');
  const closeBtn = document.getElementById('settingsClose');
  const locationSelect = document.getElementById('locationPreset');
  const customDiv = document.getElementById('customLatLon');
  const inputLat = document.getElementById('inputLat');
  const inputLon = document.getElementById('inputLon');
  const applyBtn = document.getElementById('applyLocation');
  const tog = { horizon: document.getElementById('togHorizon'), ecliptic: document.getElementById('togEcliptic'), milkyway: document.getElementById('togMilkyway'), constellations: document.getElementById('togConstellations'), labels: document.getElementById('togLabels') };
  const togHorizonLock = document.getElementById('togHorizonLock');

  const setOpen = (open) => { panel.classList.toggle('hidden', !open); btn.setAttribute('aria-expanded', String(open)); btn.classList.toggle('active', open); };
  btn.addEventListener('click', () => setOpen(panel.classList.contains('hidden')));
  closeBtn.addEventListener('click', () => setOpen(false));
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });

  // ---- Location ----
  PRESET_NAMES.forEach((n) => {
    const i = PLACES.findIndex((p) => p[0][0] === n);
    if (i < 0) return;
    const zh = PLACES[i][0].find((x) => /[㐀-鿿]/.test(x));
    const o = document.createElement('option'); o.value = String(i); o.textContent = `${zh || n}（${hemiZh(PLACES[i][1], '北緯', '南緯')}，${hemiZh(PLACES[i][2], '東經', '西經')}）`; locationSelect.appendChild(o);
  });
  const oc = document.createElement('option'); oc.value = 'custom'; oc.textContent = '自訂座標…'; locationSelect.appendChild(oc);

  function userLocation(name, lat, lon, tz) {
    applyPlace(name, lat, lon, tz);
    setViewToLocalSky(true);
    notifyUser('location', `User changed the observer location to ${placeText()}. ${placeFacts()}`, { place: name, lat, lon, timeZone: tz || null });
  }
  locationSelect.addEventListener('change', () => {
    if (locationSelect.value === 'custom') {
      customDiv.classList.remove('hidden');
      inputLat.value = observer.lat.toFixed(1); inputLon.value = observer.lon.toFixed(1);
    } else {
      customDiv.classList.add('hidden');
      const p = PLACES[+locationSelect.value];
      if (p) userLocation(p[0][0], p[1], p[2], p[3]);
    }
  });
  applyBtn.addEventListener('click', () => {
    const lat = parseFloat(inputLat.value), lon = parseFloat(inputLon.value);
    if (isNaN(lat) || isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) { inputLat.setCustomValidity('緯度需介於 -90 到 90，經度需介於 -180 到 180'); inputLat.reportValidity(); return; }
    inputLat.setCustomValidity('');
    userLocation('', lat, lon, null);
  });

  // ---- Time ----
  function userTime(ms, label) {
    simTime = ms; refreshCoords(true); updateCaption();
    notifyUser('time', `User ${label}: the sky clock is now ${formatLocal(nowMs())}${simTime === null ? ' (live)' : ' (frozen)'} at ${placeText()}; Sun ${sunState(nowMs()).phase}.`, { timeLocal: formatLocal(nowMs()), timeUtc: isoUtc(nowMs()), live: simTime === null });
  }
  const step = (h) => userTime(nowMs() + h * 3600000, `moved the time ${h > 0 ? 'forward' : 'back'} one hour`);
  const live = () => userTime(null, 'switched to the live clock');
  const tonight = () => { const r = parseTimeInput('tonight'); if (r.ms) userTime(r.ms, 'set the time to tonight'); };
  document.getElementById('timeBack').addEventListener('click', () => step(-1));
  document.getElementById('timeFwd').addEventListener('click', () => step(1));
  document.getElementById('timeNow').addEventListener('click', live);
  document.getElementById('spBack').addEventListener('click', () => step(-1));
  document.getElementById('spFwd').addEventListener('click', () => step(1));
  document.getElementById('spNow').addEventListener('click', live);
  document.getElementById('spTonight').addEventListener('click', tonight);

  // ---- View mode and overlays ----
  togHorizonLock.addEventListener('change', () => {
    setHorizonLock(togHorizonLock.checked);
    notifyUser('view-mode', `User turned horizon lock ${horizonLock ? 'on (the horizon stays at the bottom)' : 'off (equatorial view)'}.`, { horizonLock });
  });
  const labels = { horizon: 'horizon', ecliptic: 'ecliptic', milkyway: 'Milky Way', constellations: 'constellation figures', labels: 'star names' };
  Object.keys(tog).forEach((k) => tog[k].addEventListener('change', () => {
    overlays[k] = tog[k].checked;
    notifyUser('overlay', `User turned the ${labels[k]} overlay ${overlays[k] ? 'on' : 'off'}.`, { overlay: k, visible: overlays[k] });
  }));

  window._syncSettingsUI = () => {
    togHorizonLock.checked = horizonLock;
    Object.keys(tog).forEach((k) => { tog[k].checked = overlays[k]; });
    const i = PLACES.findIndex((p) => p[0][0] === observer.name);
    const has = i >= 0 && [...locationSelect.options].some((o) => o.value === String(i));
    if (has) { locationSelect.value = String(i); customDiv.classList.add('hidden'); } else { locationSelect.value = 'custom'; customDiv.classList.remove('hidden'); inputLat.value = observer.lat.toFixed(1); inputLon.value = observer.lon.toFixed(1); }
  };
  window._syncSettingsUI();
}
