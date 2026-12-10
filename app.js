(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const views = ['tyrimas', 'itariamieji', 'archyvas', 'versijos'];
  const heading = {tyrimas: 'day-title', itariamieji: 'suspects-title', archyvas: 'archive-title', versijos: 'theories-title'};
  const center = [55.713, 21.158];
  const baseZoom = 12;
  const clueZoom = 16;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const narrowScreen = window.matchMedia('(max-width: 760px)');
  const touchMap = window.matchMedia('(pointer: coarse)');
  const introDialog = $('intro-dialog');
  const evidenceDialog = $('evidence');
  const dates = new Intl.DateTimeFormat('lt-LT', {day:'numeric', month:'long', timeZone:'Europe/Vilnius'});
  let release, serialized, payloadViewKey, currentId, map, pins, searchLayer;
  let found = new Set(), storageKey, addressData, indexes, clickedAddress, localSearchSequence = 0;
  let evidenceOrigin = null, suspectOrigin = null;
  const suspectDialog = $('suspect-dialog');
  let tileFailures = 0, tilesLoaded = 0;
  const dayMap = () => new Map(release.days.map(day => [day.id, day]));
  const newest = () => {
    const last = release.days.at(-1);
    // When the clue and a short follow-up appear together, open the mapped clue first.
    return release.days.find(d => d.date === last?.date && d.time === last.time && pointOf(d)) || last;
  };
  const getCurrent = () => dayMap().get(currentId);
  const journeySteps = {
    'intro': ['01-ivadas-uzdarytas','Įvadas uždarytas'],
    'story-end': ['02-teksto-pabaiga-matoma','Teksto pabaiga matoma'],
    'map': ['03-zemelapis-judintas','Žemėlapis judintas arba artintas'],
    'search': ['04-adreso-paieska','Paleista adreso paieška'],
    'no-result': ['05-nerastas-adresas','Adreso paieška be rezultatų'],
    'hint': ['06-adreso-uzuomina','Atverta adreso užuomina'],
    'found': ['07-pirmas-ikalcio-radimas','Pirmas įkalčio radimas'],
    'reopen': ['08-ikalcis-vel','Įkaltis peržiūrėtas dar kartą'],
    'story-scroll': ['09-tekstas-slinktas','Slinktas tyrimo tekstas'],
    'suspects': ['10-itariamieji-atverti','Atverta „Įtariamųjų“ skiltis'],
    'archive': ['11-archyvas-atvertas','Atverta „Archyvo“ skiltis']
  };
  const sentJourney = new Set(), pendingJourney = new Map();
  const liveAnalytics = () => release?.mode === 'live' && location.origin === 'https://sultryblue.github.io' &&
    location.pathname === '/fontanas/' && !location.search;
  function flushJourney() {
    if (!liveAnalytics() || typeof window.goatcounter?.count !== 'function') return;
    for (const [path, title] of pendingJourney) {
      try {
        window.goatcounter.count({path, title, referrer: '', event: true});
        pendingJourney.delete(path);
        sentJourney.add(path);
        try { sessionStorage.setItem('fontano-kelias:' + path, '1'); } catch {}
      } catch { /* Analytics must not affect the game. */ }
    }
  }
  window.addEventListener('fontano-analytics-ready', flushJourney);
  function trackJourney(step, day = currentId) {
    if (!liveAnalytics() || !/^d\d{2}(?:-final)?$/u.test(day || '') || !release.days.some(d => d.id === day)) return;
    const label = journeySteps[step];
    if (!label) return;
    queueJourney(day + '-' + label[0], day.toUpperCase() + ' · ' + label[1]);
  }
  function queueJourney(path, title) {
    if (!liveAnalytics() || sentJourney.has(path)) return;
    try { if (sessionStorage.getItem('fontano-kelias:' + path)) return; } catch {}
    pendingJourney.set(path, title);
    flushJourney();
  }
  let storyObserver;
  function observeStoryEnd() {
    storyObserver?.disconnect();
    if (!liveAnalytics() || introDialog.open || typeof IntersectionObserver !== 'function') return;
    const last = $('story').lastElementChild, day = currentId;
    if (!last || !day) return;
    const observer = new IntersectionObserver(entries => {
      if (storyObserver !== observer || introDialog.open || $('tyrimas').hidden || !entries.some(e => e.intersectionRatio >= 0.6)) return;
      trackJourney('story-end', day);
      observer.disconnect();
    }, {threshold: 0.6});
    storyObserver = observer;
    observer.observe(last);
  }
  const storyCard = $('story').closest('.day-file');
  function canTrackStoryScroll() {
    return liveAnalytics() && !introDialog.open && !evidenceDialog.open &&
      !suspectDialog.open && !$('tyrimas').hidden;
  }
  storyCard.addEventListener('scroll', () => {
    if (canTrackStoryScroll() && storyCard.scrollTop >= 48) trackJourney('story-scroll');
  }, {passive: true});
  let previousScrollY = window.scrollY, scrollStartY = window.scrollY, storyScrollInput = -Infinity;
  function markStoryScrollInput(event) {
    if (event.target instanceof Element && event.target.closest('#map, input, textarea, select')) return;
    if (performance.now() - storyScrollInput > 1200) scrollStartY = previousScrollY;
    storyScrollInput = performance.now();
  }
  window.addEventListener('wheel', markStoryScrollInput, {passive: true});
  window.addEventListener('touchmove', markStoryScrollInput, {passive: true});
  window.addEventListener('keydown', event => {
    if (['ArrowDown','ArrowUp','PageDown','PageUp','Home','End',' '].includes(event.key)) markStoryScrollInput(event);
  });
  window.addEventListener('scroll', () => {
    const y = window.scrollY;
    const traveled = Math.abs(y - scrollStartY);
    const directionChanged = (y - previousScrollY) * (y - scrollStartY) < 0;
    previousScrollY = y;
    if (directionChanged || traveled < 48 || performance.now() - storyScrollInput > 1200 || !canTrackStoryScroll()) return;
    const r = $('story').getBoundingClientRect();
    if (r.bottom > 0 && r.top < innerHeight) trackJourney('story-scroll');
  }, {passive: true});
  const numberOf = (day) => String(day.number).padStart(2, '0');

  function elem(tag, text, klass) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (klass) node.className = klass;
    return node;
  }

  function writeText(container, value, emphasizedParagraph) {
    const paragraphs = typeof value === 'string' ? value.trim().split(/\n\s*\n/u).filter(Boolean) : [];
    container.replaceChildren(...paragraphs.map(p => {
      if (p !== emphasizedParagraph) return elem('p', p);
      const paragraph = elem('p');
      paragraph.append(elem('strong', p));
      return paragraph;
    }));
  }

  function safeAsset(value) {
    // All media are released, site-local assets; permit no protocol, backtracking or external URL.
    if (typeof value !== 'string' || !/^assets\/[a-zA-Z0-9._/-]+$/.test(value) || value.split('/').some(s => !s || s === '.' || s === '..')) return null;
    return new URL(value, document.baseURI).href;
  }

  function pointOf(day) {
    const p = day?.point;
    return p && typeof p.lat === 'number' && typeof p.lng === 'number' &&
      Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 ? p : null;
  }

  function dateLabel(day) {
    if (!day) return '';
    const date = new Date(day.date + 'T12:00:00Z');
    return Number.isNaN(date.valueOf()) ? day.date : dates.format(date);
  }

  function readLocal(key) {
    try { return localStorage.getItem(key); }
    catch { return null; }
  }

  function writeLocal(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      return true;
    } catch { return false; }
  }

  function loadFound() {
    try {
      const loaded = JSON.parse(readLocal(storageKey + ':found'));
      found = new Set(Array.isArray(loaded) ? loaded.filter(id => typeof id === 'string') : []);
    } catch { found = new Set(); }
  }

  function currentView() {
    const name = location.hash.slice(1);
    return views.includes(name) ? name : 'tyrimas';
  }

  function view(name = currentView(), focus = false) {
    if (name !== 'tyrimas') closeClueAddress();
    for (const id of views) {
      $(id).hidden = id !== name;
      $('nav-' + id).toggleAttribute('data-selected', id === name);
      if (id === name) $('nav-' + id).setAttribute('aria-current', 'page');
      else $('nav-' + id).removeAttribute('aria-current');
    }
    $('case-desk').hidden = false;
    if (!map) initializeMap();
    if (name === 'itariamieji') trackJourney('suspects');
    if (name === 'archyvas') trackJourney('archive');
    if (name === 'versijos') {
      document.dispatchEvent(new Event('fontano-theories-open'));
      if (!introDialog.open) queueJourney('versijos-atvertos', 'Atverta „Versijų“ skiltis');
    }

    if (focus) {
      $('paper-column').scrollTop = 0;
      $(heading[name]).focus({preventScroll: true});
    }
  }

  function navigate(name) {
    if (currentView() !== name || location.hash !== '#' + name) {
      history.pushState(null, '', '#' + name);
    }
    view(name, true);
  }

  const releaseFormat = new Intl.DateTimeFormat('lt-LT', {
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZone: 'Europe/Vilnius'
  });
  let nextUrgentFetch = 0;
  function stepDay(delta) {
    const index = release?.days.findIndex(d => d.id === currentId) ?? -1;
    const target = index < 0 ? null : release.days[index + delta];
    if (target) {
      changeDay(target.id, true);
    }
  }
  $('entry-prev').addEventListener('click', () => stepDay(-1));
  $('entry-next').addEventListener('click', () => stepDay(1));
  function updateCaseBar() {
    const isCase = !!release && currentView() === 'tyrimas';
    const target = release?.mode === 'live' && release.nextReleaseAt ? Date.parse(release.nextReleaseAt) : NaN;
    const previous = $('entry-prev'), next = $('entry-next');
    const index = isCase ? release.days.findIndex(d => d.id === currentId) : -1;
    const quick = index >= 0 && release.days.length > 1;
    previous.hidden = !quick || index === 0;
    next.hidden = !quick || index === release.days.length - 1;
    if (!next.hidden) next.textContent = release.days[index].date === release.days[index+1].date ? 'Kitas šios dienos įrašas' : 'Kitas įrašas';
    $('entries-quick').hidden = !quick;
    const hasClock = Number.isFinite(target);
    const waitingForFinale = release?.mode === 'live' && newest()?.id === 'd08';
    $('case-update').hidden = !quick;
    $('release-clock').hidden = !hasClock && !waitingForFinale;
    if (!hasClock && !waitingForFinale) return;
    const clock = $('release-countdown'), label = $('release-label');
    if (!hasClock) {
      const waiting = 'Byla tiriama. Laukiame finalo.';
      if (label.textContent !== waiting) label.textContent = waiting;
      clock.hidden = true;
      return;
    }
    const now = Date.now(), seconds = Math.max(0, Math.ceil((target - now) / 1000));
    const copy = seconds ? 'Byla tiriama. Iki naujo įrašo' : 'Naujas įrašas ruošiamas parodyti…';
    if (label.textContent !== copy) label.textContent = copy;
    clock.hidden = seconds === 0;
    if (seconds) {
      const pad = x => String(x).padStart(2, '0');
      const days = Math.floor(seconds/86400), parts = [Math.floor(seconds/3600)%24, Math.floor(seconds/60)%60, seconds%60];
      clock.textContent = (days ? days + ' d. ' : '') + parts.map(pad).join(':');
      clock.title = 'Planuojama ' + releaseFormat.format(target) + ' Lietuvos laiku';
      clock.dateTime = 'PT' + seconds + 'S';
    } else if (!document.hidden && now >= nextUrgentFetch) {
      nextUrgentFetch = now + 15000;
      void refresh();
    }
  }

  const addressToggle = $('clue-address-toggle');
  const addressNote = $('clue-address-note');
  let addressPinned = false, addressHideTimer;
  function closeClueAddress() {
    clearTimeout(addressHideTimer);
    addressPinned = false;
    addressNote.hidden = true;
    addressToggle.setAttribute('aria-expanded', 'false');
  }
  function positionClueAddress() {
    if (addressNote.hidden) return;
    if (addressToggle.hidden || currentView() !== 'tyrimas') { closeClueAddress(); return; }
    const a = addressToggle.getBoundingClientRect();
    const card = addressToggle.closest('.day-file').getBoundingClientRect();
    const limitW = document.documentElement.clientWidth;
    const limitH = document.documentElement.clientHeight;
    if (a.bottom <= Math.max(0, card.top) || a.top >= Math.min(limitH, card.bottom)) {
      closeClueAddress();
      return;
    }
    const gap = 6, pad = 8, w = addressNote.offsetWidth, h = addressNote.offsetHeight;
    const below = a.bottom + gap, above = a.top - gap - h;
    const place = below + h <= limitH - pad || above < pad ? below : above;
    addressNote.style.left = Math.max(pad, Math.min(a.right - w, limitW - w - pad)) + 'px';
    addressNote.style.top = Math.max(pad, Math.min(place, limitH - h - pad)) + 'px';
  }
  function openClueAddress() {
    clearTimeout(addressHideTimer);
    if (addressToggle.hidden) return;
    addressNote.hidden = false;
    addressToggle.setAttribute('aria-expanded', 'true');
    trackJourney('hint');
    positionClueAddress();
  }
  function afterAddressHover(event) {
    if (event.pointerType !== 'mouse' || addressPinned) return;
    clearTimeout(addressHideTimer);
    addressHideTimer = setTimeout(() => { if (!addressPinned) closeClueAddress(); }, 180);
  }
  addressToggle.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse') openClueAddress();
  });
  addressToggle.addEventListener('pointerleave', afterAddressHover);
  addressNote.addEventListener('pointerenter', () => clearTimeout(addressHideTimer));
  addressNote.addEventListener('pointerleave', afterAddressHover);
  addressToggle.addEventListener('click', () => {
    if (addressPinned) closeClueAddress();
    else { addressPinned = true; openClueAddress(); }
  });
  document.addEventListener('pointerdown', event => {
    if (!addressNote.hidden && !addressToggle.contains(event.target) && !addressNote.contains(event.target)) {
      closeClueAddress();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !addressNote.hidden) closeClueAddress();
  });
  window.addEventListener('scroll', positionClueAddress, {passive:true,capture:true});
  window.addEventListener('resize', positionClueAddress, {passive:true});

  function renderDay() {
    const d = getCurrent();
    $('day-title').textContent = d?.title || 'Tyrimas dar neprasidėjo';
    const meta = $('day-meta');
    if (d) meta.replaceChildren(elem('span', numberOf(d) + ' diena', 'day-number'), elem('span', dateLabel(d), 'day-date'));
    else meta.textContent = 'Bylos eiga';
    writeText($('story'), d?.story || release.forecast || 'Pirmasis tyrimo įrašas dar nepaskelbtas. Užsuk vėliau.');
    $('clue-box').hidden = !d?.clue;
    writeText($('clue'), d?.clue);
    const address = typeof d?.addressHint === 'string' ? d.addressHint.trim() : '';
    if (addressToggle.dataset.day !== (d?.id || '') || !address) closeClueAddress();
    addressToggle.dataset.day = d?.id || '';
    addressToggle.hidden = !address;
    $('clue-address').textContent = address;
    positionClueAddress();
    syncEvidenceButton();
    syncPins();
    observeStoryEnd();
    updateCaseBar();
  }

  function makeMedia(data, isVideo) {
    const url = safeAsset(data?.src);
    if (!url) return null;
    const figure = elem('figure');
    const media = elem(isVideo ? 'video' : 'img');
    media.src = url;
    if (isVideo) {
      media.controls = true;
      media.preload = 'metadata';
      media.playsInline = true;
      media.setAttribute('aria-label', data.caption || 'Tyrimo vaizdo įrašas');
    } else {
      media.alt = data.alt || 'Tyrimo medžiagos nuotrauka';
      media.decoding = 'async';
    }
    media.addEventListener('error', () => {
      media.replaceWith(elem('p', isVideo ? 'Vaizdo įrašo nepavyko įkelti.' : 'Nuotraukos nepavyko įkelti.', 'notice'));
    }, {once: true});
    figure.append(media);
    if (data.caption) figure.append(elem('figcaption', data.caption));
    return figure;
  }

  function syncEvidenceButton() {
    const day = getCurrent();
    const button = $('open-evidence');
    if (!day) { button.hidden = true; return; }
    const mapped = !!pointOf(day);
    button.hidden = mapped ? !found.has(day.id) : !(day.found || day.image || day.video);
    button.textContent = mapped ? 'Dar kartą peržiūrėti įkaltį' : 'Atverti tyrimo tęsinį';
  }

  function showEvidence(id, fromPin = false) {
    const day = dayMap().get(id);
    if (!day || evidenceDialog.open) return;
    const previouslyFound = found.has(id);
    if (fromPin) {
      found.add(id);
      writeLocal(storageKey + ':found', JSON.stringify([...found]));
      syncPins();
      syncEvidenceButton();
      renderSuspects();
      renderArchive();
    }
    const mapped = !!pointOf(day);
    evidenceOrigin = {id, fromPin};
    evidenceDialog.classList.toggle('clue-found', mapped);
    const evidenceNo = $('evidence-no');
    evidenceNo.hidden = mapped;
    evidenceNo.textContent = mapped ? '' : numberOf(day) + ' diena · Tyrimo tęsinys';
    $('evidence-title').textContent = mapped ? 'Įkaltis rastas' : day.title;
    $('evidence-done').textContent = fromPin ? 'Grįžti į žemėlapį' : 'Grįžti į tyrimą';
    const body = $('evidence-body');
    writeText(body, day.found || 'Perskaityk šios dienos tyrėjų įrašą.');
    for (const [media, video] of [[day.image, false], [day.video, true]]) {
      const figure = makeMedia(media, video);
      if (!figure) continue;
      const after = media?.inlineAfterParagraph;
      const anchor = Number.isInteger(after) && after > 0 ? body.querySelectorAll(':scope > p')[after - 1] : null;
      if (anchor) anchor.after(figure);
      else body.append(figure);
    }
    evidenceDialog.showModal();
    if (mapped && fromPin && !previouslyFound) trackJourney('found', id);
    if (mapped && previouslyFound) trackJourney('reopen', id);
    if (mapped && liveAnalytics() && typeof window.goatcounter?.count === 'function') {
      try {
        window.goatcounter.count({path: 'ikalcio-atidarymas', title: 'Įkalčio atidarymas', referrer: '', event: true});
      } catch { /* The game works without analytics. */ }
    }
    evidenceDialog.scrollTop = 0;
    $('evidence-title').focus({preventScroll: true});
  }

  function changeDay(id, moveFocus = false) {
    if (!dayMap().has(id)) return;
    const changed = currentId !== id;
    currentId = id;
    renderDay();
    if (changed) $('day-title').closest('.day-file').scrollTop = 0;
    if (moveFocus) $('day-title').focus({preventScroll: true});
  }

  function initializeMap() {
    if (!window.L) {
      $('map-alert').hidden = false;
      $('map-alert').textContent = 'Nepavyko paleisti žemėlapio. Pabandyk atnaujinti šį puslapį.';
      return;
    }
    map = L.map('map', {center, zoom: baseZoom, minZoom: 8, maxZoom: 19, scrollWheelZoom: true, zoomControl: false, touchZoom: true, doubleClickZoom: true, keyboard: true, tapHold: false});
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxNativeZoom: 19,
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      referrerPolicy: 'strict-origin-when-cross-origin'
    }).on('loading', () => {
      tileFailures = 0;
      tilesLoaded = 0;
    }).on('tileload', () => { tilesLoaded++; }).on('tileerror', () => {
      if (++tileFailures >= 3) {
        $('map-alert').hidden = false;
        $('map-alert').textContent = 'Žemėlapio fonas nepasiekiamas. Pabandyk vėliau arba patikrink ryšį.';
      }
    }).on('load', () => {
      if (tilesLoaded > 0) $('map-alert').hidden = true;
    }).addTo(map);
    L.control.scale({position:'bottomleft', imperial:false}).addTo(map);
    pins = L.layerGroup().addTo(map);
    searchLayer = L.layerGroup().addTo(map);
    map.on('zoomend', syncPins);
    map.on('moveend', updateMapReset);
    map.on('click', dismissSearchResults);
    map.on('dragstart', () => trackJourney('map'));
    const mapSurface = $('map');
    mapSurface.addEventListener('wheel', (event) => {
      if (event.deltaY && map.scrollWheelZoom.enabled()) trackJourney('map');
    }, {passive: true});
    mapSurface.addEventListener('dblclick', (event) => {
      if (!event.target.closest('[data-evidence-id]') && map.doubleClickZoom.enabled()) trackJourney('map');
    });
    mapSurface.addEventListener('touchstart', event => {
      if (event.touches.length > 1 && map.touchZoom.enabled()) trackJourney('map');
    }, {passive: true});
    mapSurface.addEventListener('keydown', event => {
      if (event.target === mapSurface && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-'].includes(event.key)) trackJourney('map');
    });
    syncPins();
  }

  function updateMapReset() {
    $('map-reset').hidden = !map || (!clickedAddress && map.getZoom() === baseZoom && map.getCenter().distanceTo(L.latLng(center)) < 20);
  }

  function syncMapText() {
    const hasPoints = release.days.some(pointOf);
    $('zoom-hint').textContent = !hasPoints ? 'Paskelbtų taškų dar nėra.' : map?.getZoom() >= clueZoom
      ? 'Šiuo masteliu rodomi paskelbti įkalčiai.'
      : touchMap.matches ? 'Priartink dukart bakstelėjęs arba pasirink adresą.' : 'Mastelį keisk pelės ratuku arba klavišais + ir −.';
    const daysWithPoints = release.days.filter(pointOf);
    const count = daysWithPoints.filter(d => found.has(d.id)).length;
    $('found-count').textContent = 'Rasta: ' + count + ' / ' + daysWithPoints.length;
  }

  function syncPins() {
    if (!release) return;
    syncMapText();
    if (!map || !pins) return;
    pins.clearLayers();
    if (map.getZoom() < clueZoom) return;
    // Nearby identical points get slightly separated screen offsets so neither becomes inaccessible.
    const groups = new Map();
    for (const day of release.days.filter(pointOf)) {
      const point = pointOf(day);
      const key = Number(point.lat).toFixed(5) + ',' + Number(point.lng).toFixed(5);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(day);
    }
    for (const grouped of groups.values()) grouped.forEach((day, i) => {
      const point = pointOf(day);
      let where = [point.lat, point.lng];
      if (grouped.length > 1) {
        const a = i * 2 * Math.PI / grouped.length;
        const centerPoint = map.project(where, map.getZoom());
        where = map.unproject(centerPoint.add(L.point(20 * Math.cos(a), 20 * Math.sin(a))), map.getZoom());
      }
      const label = numberOf(day) + ' dienos įkaltis' + (found.has(day.id) ? ', rastas' : '');
      const icon = L.divIcon({
        className: 'pin-icon' + (found.has(day.id) ? ' is-found' : '') + (day.id === currentId ? ' is-active' : ''),
        html: elem('span', numberOf(day)),
        iconSize: [31, 31],
        iconAnchor: [15, 16]
      });
      const marker = L.marker(where, {icon, keyboard: true, title: label, alt: label});
      marker.on('add', () => {
        const node = marker.getElement();
        if (!node) return;
        node.setAttribute('aria-label', label);
        node.dataset.evidenceId = day.id;
        node.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) showEvidence(day.id, true);
        });
      });
      marker.on('click', () => showEvidence(day.id, true));
      marker.addTo(pins);
    });
  }

  function field(dl, label, value) {
    if (typeof value === 'string' && value.trim()) dl.append(elem('dt', label), elem('dd', value));
  }

  function renderSuspects() {
    const list = $('suspect-list');
    const actualDay = dayMap();
    const foundUpdates = {};
    for (const d of release.days) {
      if (pointOf(d) && !found.has(d.id)) continue;
      for (const s of d.suspectUpdates || []) {
        const prev = foundUpdates[s.id] || {updates:[]};
        foundUpdates[s.id] = {...prev, ...s, updates: s.update ? [...prev.updates, s.update] : prev.updates};
      }
    }
    list.replaceChildren();
    let number = 0;
    for (const suspect of release.suspects) {
      if (suspect.releaseDay && !actualDay.has(suspect.releaseDay)) continue;
      number += 1;
      const label = 'Įtariamasis Nr. ' + number;
      const verdict = actualDay.has(suspect.releaseDay) && typeof suspect.verdict === 'string' && suspect.verdict;
      const button = elem(verdict ? 'div' : 'button', undefined, verdict ? 'suspect-card suspect-closed' : 'suspect-card');
      if (!verdict) {
        button.type = 'button';
        button.setAttribute('aria-haspopup', 'dialog');
      }
      const photo = elem('img', undefined, 'suspect-photo');
      photo.src = safeAsset(suspect.image?.src) || './suspect-silhouette.svg';
      photo.alt = '';
      photo.loading = 'lazy';
      photo.addEventListener('error', () => { photo.src = './suspect-silhouette.svg'; }, {once: true});
      let picture = photo;
      if (verdict) {
        picture = elem('div', undefined, 'suspect-photo-frame');
        picture.append(photo, elem('span', verdict, 'suspect-stamp'));
      }
      button.append(picture, elem('span', label, 'suspect-number'), elem('strong', suspect.name || suspect.initials, 'suspect-initials'));
      if (!verdict) {
        const discovered = foundUpdates[suspect.id] || {updates:[]};
        button.addEventListener('click', () => openSuspect(button, label, suspect, discovered));
        button.dataset.voteChoice=suspect.id;
        addSharedResult(button, suspect.id);
      }
      list.append(button);
    }
    if (!actualDay.has('d09-final')) {
      for (let slot = number + 1; slot <= 4; slot += 1) {
        const card = elem('div', undefined, 'suspect-card suspect-sealed');
        const cover = elem('span', undefined, 'suspect-photo own-suspect-portrait');
        cover.setAttribute('aria-hidden', 'true');
        cover.append(elem('span', '?', 'own-suspect-mark'), elem('span', 'Dar neatskleistas', 'suspect-stamp'));
        card.append(cover, elem('span', 'Įtariamasis Nr. ' + slot, 'suspect-number'),
          elem('span', 'Dar neatskleistas', 'sr-only'));
        list.append(card);
      }
    } else if (!number) list.append(elem('p', 'Įtariamųjų dosjė dar neatvertos.', 'suspect-empty'));
  }

  let sharedBallot = null;

  function sharedEndpoint(path) {
    if (!release?.ballotApi) return null;
    try {
      const base = new URL(release.ballotApi, location.href);
      if ((base.protocol !== 'https:' && base.origin !== location.origin) ||
          base.username || base.password || base.hash || base.search) return null;
      return new URL(base.pathname.replace(/\/$/, '') + '/voting/' + path, base.origin);
    } catch { return null; }
  }

  function addSharedResult(card, choice) {
    if (!sharedEndpoint('totals') || !sharedBallot?.visible) return;
    const percent = sharedBallot.choices.find(x => x.choice === choice)?.percent || 0;
    const wrap = elem('span', undefined, 'suspect-result');
    const strip = elem('span', undefined, 'suspect-vote-track');
    strip.setAttribute('aria-hidden', 'true');
    const bar = elem('span', undefined, 'suspect-vote-bar');
    bar.style.width = percent + '%';
    strip.append(bar);
    wrap.append(strip, elem('span', percent + ' %'));
    card.append(wrap);
  }

  async function loadSharedTotals() {
    const endpoint = sharedEndpoint('totals');
    if (!endpoint) { sharedBallot = null; return; }
    try {
      const key=readLocal(storageKey+':shared-vote:key');
      const headers=/^[a-f0-9]{64}$/.test(key||'')?{'x-vote-key':key}:{};
      const res = await fetch(endpoint, {cache:'no-store', credentials:'omit',headers});
      if (!res.ok) throw Error();
      const data = await res.json();
      if (!['waiting','open','closed'].includes(data.phase) || !Array.isArray(data.choices) ||
          data.choices.some(x=>typeof x.choice !== 'string' || !Number.isInteger(x.percent) || x.percent<0 || x.percent>100)) throw Error();
      sharedBallot = data;
      document.querySelectorAll('.suspect-card').forEach(card=>{
        card.querySelector('.suspect-result')?.remove();
        addSharedResult(card, card.dataset.voteChoice);
      });
    } catch { sharedBallot=null; }
  }

  function sharedVote(actions,status,suspect) {
    const choice=suspect?.id || '__other';
    const form=elem('form',undefined,'demo-vote');
    let note;
    if(!suspect) {
      const label=elem('label','Kita tavo versija (nebūtina)');
      label.htmlFor='own-suspect'; note=elem('textarea');note.id='own-suspect';note.rows=2;note.maxLength=150;
      note.placeholder='Aprašyk tik išgalvotą įtariamąjį.';
      form.append(label,note);
    }
    form.append(elem('p','Balsas anoniminis. Iš tos pačios naršyklės pasirinkimą gali pakeisti. Į pasiūlymą nerašyk tikrų vardų.', 'vote-note'));
    const button=elem('button',suspect?'Patvirtinti balsą':'Balsuoti už kitą versiją','primary');
    button.type='submit';form.append(button);actions.append(form);
    form.addEventListener('submit',async e=>{
      e.preventDefault();button.disabled=true;status.textContent='Siunčiame balsą…';
      try{
        const slot=storageKey+':shared-vote:key';
        let key=readLocal(slot);
        if(!key||!/^[a-f0-9]{64}$/.test(key)){
          key=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
          if(!writeLocal(slot,key))throw Error('Kad galėtum balsuoti, leisk šiai svetainei išsaugoti naršyklės duomenis.');
        }
        const res=await fetch(sharedEndpoint('ballot'),{method:'POST',credentials:'omit',
          headers:{'content-type':'application/json'},body:JSON.stringify({key,choice,theory:note?.value.trim()||''})});
        const data=await res.json();
        if(!res.ok||data.saved!==true)throw Error(data.error||'Balso išsaugoti nepavyko.');
        status.textContent='Balsas įskaitytas. Juosteles ir procentus matysi prie kortelių.';
        void loadSharedTotals();
      }catch(e){status.textContent=e.message||'Balso išsaugoti nepavyko.';}
      finally{button.disabled=false;}
    });
  }

  function ballotLink(href) {
    try {
      const url = new URL(href);
      return url.protocol === 'https:' && ['forms.office.com','forms.cloud.microsoft','forms.microsoft.com','forms.gle','docs.google.com'].includes(url.hostname) ? url.href : null;
    } catch { return null; }
  }

  const voteFormDialog = $('vote-form-dialog');
  const voteFrame = $('vote-frame');

  function googleEmbedURL(href) {
    const url = new URL(href);
    if (url.hostname !== 'docs.google.com' || !/^\/forms\/d\/e\/[a-zA-Z0-9_-]+\/viewform$/.test(url.pathname)) return null;
    url.searchParams.delete('usp');
    url.searchParams.set('embedded', 'true');
    return url.href;
  }

  function showVoteForm(href, embedded, suspect) {
    const formTitle = suspect ? 'Balsavimas' : 'Tavo versija';
    $('vote-form-title').textContent = formTitle;
    $('vote-form-fallback').href = href;
    voteFormDialog.querySelector('details').open = false;
    voteFrame.title = formTitle;
    voteFrame.src = embedded;
    voteFormDialog.showModal();
    $('vote-form-title').focus({preventScroll: true});
  }

  const submitTheory = $('submit-theory');
  submitTheory?.addEventListener('click', () => openSuspect(submitTheory, 'Tyrėjo versija'));
  let directFormOrigin = null;
  voteFormDialog.addEventListener('close', () => {
    voteFrame.removeAttribute('src');
    const origin = directFormOrigin;
    directFormOrigin = null;
    if (suspectDialog.open) suspectDialog.close();
    else if (origin) {
      const active = $(currentView());
      const target = active.contains(origin) ? origin : $('nav-' + currentView());
      target?.focus({preventScroll: true});
    }
  });

  function openSuspect(origin, label, suspect, discovered) {
    if (!suspect && !sharedEndpoint('ballot')) {
      const suggestion = ballotLink(release.suggestionUrl);
      const embedded = suggestion && googleEmbedURL(suggestion);
      if (embedded) {
        directFormOrigin = origin;
        showVoteForm(suggestion, embedded, null);
        return;
      }
    }
    suspectOrigin = origin;
    $('suspect-dialog-label').textContent = label;
    const title = $('suspect-dialog-title');
    title.textContent = suspect?.name || suspect?.initials || 'Siūlyk savo įtariamąjį';
    const body = $('suspect-dialog-body'), actions = $('vote-actions'), status = $('vote-status');
    body.replaceChildren();
    actions.replaceChildren();
    status.textContent = '';
    if (suspect) {
      const portrait = safeAsset(suspect.image?.src);
      if (portrait) {
        const image = elem('img', undefined, 'suspect-dialog-photo');
        image.src = portrait; image.alt = suspect.image.alt || 'Išgalvoto įtariamojo nuotrauka';
        image.addEventListener('error', () => image.remove(), {once:true});
        body.append(image);
      }
      const dl = elem('dl', undefined, 'suspect-facts');
      field(dl, 'Padalinys', suspect.department);
      field(dl, 'Amžius', Number.isInteger(suspect.age) ? suspect.age + ' m.' : suspect.age);
      field(dl, 'Ypatingi požymiai', suspect.bio);
      field(dl, 'Įprotis', suspect.habit);
      field(dl, 'Kodėl tikriname', suspect.suspicion);
      field(dl, 'Alibi', discovered.alibi || suspect.alibi);
      body.append(dl);
    }
    const ballot = ballotLink(suspect ? release.ballotUrl : release.suggestionUrl);
    if (sharedEndpoint('ballot')) {
      if(sharedBallot?.phase==='closed')body.append(elem('p','Balsavimas baigtas.','vote-note'));
      else if(sharedBallot?.phase==='waiting')body.append(elem('p','Balsavimas dar neprasidėjo.','vote-note'));
      else sharedVote(actions,status,suspect);
    } else if (ballot) {
      body.append(elem('p', suspect
        ? 'Balsavimo formoje pasirink „' + suspect.initials + '“.'
        : 'Atverk formą ir įrašyk savo versiją.'));
      const link = elem('a', suspect ? 'Balsuoti už ' + suspect.initials : 'Įrašyti savo versiją', 'ballot-link');
      link.href = ballot;
      const embedded = googleEmbedURL(ballot);
      if (embedded) {
        const button = elem('button', link.textContent, 'ballot-link');
        button.type = 'button';
        button.setAttribute('aria-haspopup', 'dialog');
        button.addEventListener('click', () => showVoteForm(ballot, embedded, suspect));
        actions.append(button);
      } else {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        actions.append(link);
      }
    } else if (release.mode === 'demo') {
      const key = storageKey + ':demo-vote';
      let saved;
      try { saved = JSON.parse(readLocal(key)); } catch {}
      const choice = suspect?.id || '__other';
      const form = elem('form', undefined, 'demo-vote');
      let input;
      if (!suspect) {
        const label = elem('label', 'Ką įtari ir kodėl?');
        label.htmlFor = 'own-suspect';
        input = elem('textarea');
        input.id = 'own-suspect'; input.rows = 3; input.maxLength = 400; input.required = true;
        input.value = saved?.choice === choice && typeof saved.note === 'string' ? saved.note : '';
        input.placeholder = 'Pvz., paslaptingą svečią su žibintu…';
        form.append(label, input);
      }
      form.append(elem('p', 'Bandomasis balsas lieka tik šioje naršyklėje. Niekam jo nesiunčiame.', 'vote-note'));
      const save = elem('button', suspect ? 'Balsuoti už ' + suspect.initials : 'Išsaugoti pasiūlymą', 'primary');
      save.type = 'submit';
      form.append(save);
      actions.append(form);
      if (saved?.choice === choice) status.textContent = 'Šis pasirinkimas išsaugotas.';
      form.addEventListener('submit', event => {
        event.preventDefault();
        const note = input?.value.trim();
        if (input && !note) { status.textContent = 'Įrašyk, ką įtari.'; input.focus(); return; }
        status.textContent = writeLocal(key, JSON.stringify({choice, note}))
          ? 'Bandomasis balsas išsaugotas. Pasirinkimą gali pakeisti.'
          : 'Šioje naršyklėje balso išsaugoti nepavyko.';
      });
    } else {
      body.append(elem('p', 'Bendras balsavimas dar neatvertas.', 'vote-note'));
    }
    suspectDialog.showModal();
    suspectDialog.scrollTop = 0;
    title.focus({preventScroll: true});
  }

  function renderArchive() {
    const list = $('archive-list');
    list.replaceChildren();
    for (const day of [...release.days].reverse()) {
      const row = elem('article', undefined, 'archive-entry frame');
      const desc = elem('div', undefined, 'archive-summary');
      const date = elem('p', numberOf(day) + ' diena · ' + dateLabel(day), 'archive-time');
      desc.append(date, elem('h3', day.title), elem('p', !pointOf(day) ? 'Dienoraščio įrašas' : found.has(day.id) ? 'Įkaltis rastas' : 'Įkaltis dar nerastas', 'archive-status'));
      const button = elem('button', 'Atverti', 'quiet');
      button.type = 'button';
      button.setAttribute('aria-label', 'Atverti ' + day.number + ' dieną: ' + day.title);
      button.addEventListener('click', () => { changeDay(day.id); navigate('tyrimas'); });
      row.append(desc, button);
      list.append(row);
    }
    if (!list.children.length) list.append(elem('p', 'Archyvas bus pildomas paskelbus tyrimo dienas.', 'notice'));
  }

  function canonical(text) {
    return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
      .replace(/\b(gatve|gatves|g)\b/g, 'g')
      .replace(/\b(prospektas|prospekto|pr)\b/g, 'pr')
      .replace(/\b(aleja|alejos|al)\b/g, 'al')
      .replace(/\b(aikste|aikstes|a)\b/g, 'a')
      .replace(/\b(plentas|plento|pl)\b/g, 'pl')
      .replace(/\b(kelias|kelio|kl)\b/g, 'kl')
      .replace(/\b(skersgatvis|skersgatvio|skg)\b/g, 'skg')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function addressScore(needle, haystack, tokens) {
    if (haystack === needle) return 12000;
    let score = haystack.startsWith(needle + ' ') ? 8000 : haystack.includes(' ' + needle + ' ') ? 5000 : 0;
    const sourceWords = haystack.split(' ');
    for (const word of tokens) {
      if (sourceWords.includes(word)) score += 290;
      else if (!/^[0-9]/.test(word) && word.length >= 3 && sourceWords.some(w => w.startsWith(word))) score += 65;
      else return -1;
    }
    return score - Math.min(150, sourceWords.length * 3);
  }

  async function getAddresses() {
    if (indexes) return indexes;
    const response = await fetch('./addresses.json', {credentials: 'same-origin'});
    if (!response.ok) throw new Error('address index unavailable');
    addressData = await response.json();
    if (!Array.isArray(addressData.rows)) throw new Error('invalid address index');
    indexes = addressData.rows.filter(row =>
      Array.isArray(row) && typeof row[0] === 'string' && Number.isFinite(row[1]) && Number.isFinite(row[2]))
      .map(row => [canonical(row[0]), row]);
    if (addressData.source) {
      function publicLink(label, target, tooltip) {
        try {
          const url = new URL(target);
          if (url.protocol !== 'https:') return label;
          const link = elem('a', label);
          link.href = url.href; link.target = '_blank'; link.rel = 'noopener';
          if (tooltip) link.title = tooltip;
          return link;
        } catch { return label; }
      }
      const source = publicLink('VĮ Registrų centras', addressData.sourceUrl, addressData.source);
      const positions = publicLink('Geoportal.lt / SSVA', addressData.coordinatesSourceUrl, addressData.coordinatesSource);
      const license = publicLink(addressData.license || 'Duomenų licencija', addressData.licenseUrl, addressData.changes);
      $('search-help').replaceChildren('Adresai: ', source, ' · ', positions, ' · ', license,
        '. Pritaikyta žaidimui; užklausa lieka naršyklėje.');
    }
    return indexes;
  }

  function selectAddress(row) {
    if (!map || !searchLayer) return;
    trackJourney('map');
    clickedAddress = row[0];
    searchLayer.clearLayers();
    L.circleMarker([row[1],row[2]], {radius: 8, color: '#10445c', weight: 3, fillColor: '#f5fbff', fillOpacity: 1})
      .bindTooltip(elem('span', row[0]), {direction: 'top', offset: [0,-5]})
      .addTo(searchLayer).openTooltip();
    const zoom = row[3] === 'place' ? 13 : row[3] === 'street' ? 16 : 17;
    map.setView([row[1],row[2]], zoom, {animate: !reducedMotion.matches});
    $('search-results').hidden = true;
    $('search-status').textContent = 'Žemėlapyje: ' + clickedAddress;
    $('search-status').classList.add('sr-only');
    updateMapReset();
    $('map').focus({preventScroll: true});
    if (narrowScreen.matches) $('map-title').scrollIntoView({block: 'start'});
  }

  $('search').addEventListener('submit', async (event) => {
    event.preventDefault();
    const query = canonical($('query').value);
    const result = $('search-results');
    const seq = ++localSearchSequence;
    $('search-status').classList.remove('sr-only');
    result.replaceChildren();
    result.hidden = true;
    if (query.length < 2 && !/^\d$/u.test(query)) { $('search-status').textContent = 'Įrašyk bent dvi raides arba namo numerį.'; return; }
    if (!map) { $('search-status').textContent = 'Žemėlapis dar nepasiekiamas.'; return; }
    trackJourney('search');
    $('search-submit').disabled = true;
    $('search-status').textContent = 'Ieškome…';
    try {
      const idx = await getAddresses();
      if (seq !== localSearchSequence) return;
      const words = query.split(' ');
      const hits = [];
      for (const [key, row] of idx) {
        let score = addressScore(query, key, words);
        if (score < 0) continue;
        if (!words.some(word => /^[0-9]/.test(word))) {
          if (row[3] === 'street') score += 650;
          else if (row[3] === 'place') score += 500;
        }
        hits.push({score, row});
      }
      hits.sort((a,b) => b.score - a.score || a.row[0].localeCompare(b.row[0], 'lt', {numeric: true}));
      for (const {row} of hits.slice(0,8)) {
        const input = elem('button', row[0], 'quiet');
        input.type = 'button';
        input.addEventListener('click', () => selectAddress(row));
        const li = elem('li'); li.append(input); result.append(li);
      }
      result.hidden = !hits.length;
      if (!hits.length) trackJourney('no-result');
      $('search-status').textContent = hits.length
        ? (hits.length > 8 ? 'Rodomi 8 tiksliausi rezultatai. Pasirink adresą.' : 'Pasirink adresą iš sąrašo.')
        : 'Nieko neradome. Patikslink gatvę ar vietovę arba pabandyk be namo numerio.';
    } catch {
      $('search-status').textContent = 'Adresų rodyklė nepasiekiama. Žemėlapį gali naršyti rankiniu būdu.';
    } finally { if (seq === localSearchSequence) $('search-submit').disabled = false; }
  });

  function dismissSearchResults() {
    ++localSearchSequence;
    $('search-submit').disabled = false;
    $('search-results').hidden = true;
    $('search-status').textContent = '';
  }
  $('map-tools').addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || ($('search-results').hidden && !$('search-status').textContent)) return;
    event.preventDefault();
    dismissSearchResults();
    $('query').focus({preventScroll: true});
  });
  touchMap.addEventListener('change', () => release && syncMapText());
  $('map-reset').addEventListener('click', () => {
    clickedAddress = undefined;
    map?.setView(center, baseZoom, {animate: false});
    searchLayer?.clearLayers();
    $('query').value = '';
    dismissSearchResults();
    $('map').focus({preventScroll:true});
    updateMapReset();
  });
  for (const id of views) $('nav-' + id).addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !release) return;
    e.preventDefault(); navigate(id);
  });
  window.addEventListener('hashchange', () => release && view(currentView()));
  function quietIntroFocus(target) {
    if (!target || target.classList.contains('intro-pointer-focus')) return;
    target.classList.add('intro-pointer-focus');
    const clearQuietFocus = () => {
      target.classList.remove('intro-pointer-focus');
      target.removeEventListener('blur', clearQuietFocus);
      document.removeEventListener('keydown', clearQuietFocus, true);
    };
    target.addEventListener('blur', clearQuietFocus, {once:true});
    document.addEventListener('keydown', clearQuietFocus, {once:true,capture:true});
  }
  function openIntro() {
    if (introDialog.open || !$('intro').textContent.trim()) return;
    quietIntroFocus($('start-case'));
    introDialog.showModal();
    storyObserver?.disconnect();
  }
  const soundtrack = $('case-music');
  const musicToggle = $('music-toggle');
  let musicMuted = false;
  function reflectMusic() {
    musicToggle.setAttribute('aria-pressed', String(!soundtrack.paused));
    musicToggle.title = soundtrack.paused ? 'Įjungti foninę muziką' : 'Išjungti foninę muziką';
  }
  function playSoundtrack() {
    $('music-status').textContent = '';
    // Call directly from the gesture where possible; reload playback may be blocked.
    void soundtrack.play().catch(error => {
      if (error?.name !== 'AbortError') $('music-status').textContent = 'Muzika nepasileido. Pabandyk paspausti garsiakalbio piktogramą.';
      reflectMusic();
    });
  }
  function rememberPlayback(wasPlaying) {
    try {
      if (storageKey) sessionStorage.setItem(storageKey + ':music-playing', wasPlaying ? '1' : '0');
    } catch {}
  }
  function resumeMusicAfterReload() {
    if (musicMuted || introDialog.open) return;
    if (performance.getEntriesByType('navigation')[0]?.type !== 'reload') return;
    let wasPlaying = false;
    try { wasPlaying = sessionStorage.getItem(storageKey + ':music-playing') === '1'; } catch {}
    if (wasPlaying && soundtrack.paused) playSoundtrack();
  }
  soundtrack.addEventListener('playing', () => rememberPlayback(true));
  soundtrack.addEventListener('play', reflectMusic);
  soundtrack.addEventListener('pause', reflectMusic);
  soundtrack.addEventListener('error', reflectMusic);
  function pauseSoundtrack() {
    rememberPlayback(false);
    soundtrack.pause();
    reflectMusic();
  }
  musicToggle.addEventListener('click', () => {
    musicMuted = !soundtrack.paused;
    try { localStorage.setItem(storageKey + ':music-muted', musicMuted ? '1' : '0'); } catch {}
    if (musicMuted) pauseSoundtrack();
    else playSoundtrack();
  });
  function startCaseMusic() {
    if (!musicMuted && soundtrack.paused) playSoundtrack();
  }
  let pointerClosedIntro = false;
  function noteIntroInput(event) {
    pointerClosedIntro = event.detail > 0 || Boolean(event.pointerType);
    startCaseMusic();
  }
  $('start-case').addEventListener('click', noteIntroInput);
  evidenceDialog.addEventListener('play', event => {
    if (event.target instanceof HTMLVideoElement) pauseSoundtrack();
  }, true);
  $('close-intro').addEventListener('click', (event) => {
    noteIntroInput(event);
    introDialog.close();
  });
  introDialog.addEventListener('close', () => {
    trackJourney('intro');
    observeStoryEnd();
    try { sessionStorage.setItem(storageKey + ':intro-seen', '1'); } catch {}
    const target = $('nav-' + currentView());
    if (pointerClosedIntro) quietIntroFocus(target);
    pointerClosedIntro = false;
    target?.focus({preventScroll:true});
  });
  $('open-evidence').addEventListener('click', () => showEvidence(currentId));
  $('evidence-close').addEventListener('click', () => evidenceDialog.close());
  evidenceDialog.addEventListener('close', () => {
    $('evidence-body').querySelectorAll('video').forEach(video => video.pause());
    let target = $('open-evidence');
    if (evidenceOrigin?.fromPin) {
      target = Array.from($('map').querySelectorAll('[data-evidence-id]')).find(el => el.dataset.evidenceId === evidenceOrigin.id) || $('map');
    }
    if ($('tyrimas').hidden && !evidenceOrigin?.fromPin) target = $('nav-' + currentView());
    target?.focus({preventScroll: true});
    evidenceOrigin = null;
  });
  suspectDialog.addEventListener('close', () => {
    (suspectOrigin?.isConnected ? suspectOrigin : $('nav-itariamieji')).focus({preventScroll: true});
    if(sharedEndpoint('totals') && sharedBallot?.visible) {
      document.querySelectorAll('.suspect-card').forEach(card=>{
        card.querySelector('.suspect-result')?.remove();
        addSharedResult(card, card.dataset.voteChoice);
      });
    }
    suspectOrigin = null;
  });

  function usePayload(data) {
    if (!data || !Array.isArray(data.days) || !Array.isArray(data.suspects)) throw new Error('invalid release');
    const keepNewest = !currentId || currentId === newest()?.id;
    const first = !release;
    const introChanged = first || release.intro !== data.intro;
    release = {...data, days: [...data.days].sort((a,b) => a.number - b.number)};
    if (first) {
      storageKey = 'fontano-017:' + release.mode + ':' + location.pathname;
      try { musicMuted = localStorage.getItem(storageKey + ':music-muted') === '1'; } catch {}
      loadFound();
      if (release.title && $('site-title').textContent.trim() !== release.title) $('site-title').textContent = release.title;
      document.title = $('site-title').textContent + ' · Byla Nr. 017';
      const logo = safeAsset(release.logo?.src);
      if (logo) {
        const image = document.querySelector('.intro-seal');
        image.addEventListener('error', () => { image.src = 'seal.svg'; image.alt = ''; }, {once:true});
        image.src = logo;
        image.alt = release.logo.alt || '';
      }
      $('load-status').hidden = true;
    }
    if (introChanged) writeText($('intro'), release.intro,
      'Mums rūpi trys klausimai: kas buvo tas žmogus, ką jis veikė prie fontano ir kodėl taip skubiai pabėgo?');
    if (!release.days.length) renderDay();
    else changeDay(first && release.mode === 'demo' ? release.days[0].id : keepNewest || !dayMap().has(currentId) ? newest().id : currentId);
    renderSuspects();
    renderArchive();
    void loadSharedTotals();
    view();
    if (first) {
      let seen = false;
      try { seen = sessionStorage.getItem(storageKey + ':intro-seen') === '1'; } catch {}
      if (!seen && currentView() === 'tyrimas') openIntro();
      resumeMusicAfterReload();
    }
  }

  async function refresh(initial = false) {
    try {
      const response = await fetch('./data.json', {cache: 'no-store', credentials: 'same-origin'});
      if (!response.ok) throw new Error('release unavailable');
      const next = await response.text();
      if (next !== serialized) {
        const payload = JSON.parse(next);
        // Publishing again with only a new build timestamp must not interrupt playback or keyboard focus.
        const {asOf: _, ...visibleContent} = payload;
        const key = JSON.stringify(visibleContent);
        if (key !== payloadViewKey) usePayload(payload);
        payloadViewKey = key;
        serialized = next;
      }
    } catch {
      if (!initial) return;
      $('load-status').replaceChildren(elem('span', 'Bylos duomenų nepavyko įkelti. '));
      const retry = elem('button', 'Bandyti dar kartą', 'quiet');
      retry.type = 'button';
      retry.addEventListener('click', () => { $('load-status').textContent = 'Atverčiame bylą…'; refresh(true); }, {once:true});
      $('load-status').append(retry);
    }
  }

  refresh(true);
  setInterval(updateCaseBar, 1000);
  setInterval(() => { if (!document.hidden && release?.mode === 'live') refresh(); if (!document.hidden && currentView()==='itariamieji' && sharedEndpoint('totals')) void loadSharedTotals(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && release?.mode === 'live') refresh(); });
})();
