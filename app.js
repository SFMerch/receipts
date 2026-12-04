/* SFM Receipts - phone app */
(function () {
  'use strict';

  const API = window.SFM_API_URL || '';
  const KEY = 'sfm_session';
  const OTHER = '__other';
  const $ = id => document.getElementById(id);

  /* =========================================================
   * Required install: phones must open the app from its icon
   * ========================================================= */
  const UA = navigator.userAgent;
  const IS_IOS = /iphone|ipad|ipod/i.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  const IS_ANDROID = /android/i.test(UA);
  const IS_PHONE = IS_IOS || IS_ANDROID || /Mobi/i.test(UA);
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches ||
      window.matchMedia('(display-mode: minimal-ui)').matches ||
      window.navigator.standalone === true;
  }
  function mustInstall() { return IS_PHONE && !isStandalone(); }

  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    installEvt = e;
    if (mustInstall()) renderInstall();
  });
  window.addEventListener('appinstalled', () => {
    installEvt = null;
    if ($('instAndroidNote')) $('instAndroidNote').innerHTML = '<b>Installed.</b>  Close this and open <b>SFM Receipts</b> from your home screen.';
    if ($('btnInstall')) $('btnInstall').classList.add('hidden');
  });

  function renderInstall() {
    $('instIos').classList.toggle('hidden', !IS_IOS);
    $('instAndroid').classList.toggle('hidden', IS_IOS);
    if (IS_IOS) {
      // Only Safari can add a web app to the home screen reliably.
      const notSafari = /CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|FBAN|FBAV|Instagram|Line\//i.test(UA);
      $('instIosSafari').classList.toggle('hidden', !notSafari);
    } else {
      $('btnInstall').classList.toggle('hidden', !installEvt);
      $('instAndroidManual').classList.toggle('hidden', !!installEvt);
      const notChrome = !/Chrome\//.test(UA) || /SamsungBrowser|FBAN|FBAV|Instagram|wv\)/.test(UA);
      $('instAndroidNote').innerHTML = notChrome
        ? 'If you don\'t see <b>Install app</b>, open <b>receipts.sfmerch.com</b> in <b>Chrome</b> and try again.' : '';
    }
    show('screenInstall');
  }

  /* =========================================================
   * Session stored on the phone
   * ========================================================= */
  function loadSession() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (s && s.token && s.expires > Date.now()) return s;
    } catch (e) { /* ignore */ }
    return null;
  }
  function saveSession(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ } }
  function clearSession() { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } }

  /* =========================================================
   * Back end calls
   * ========================================================= */
  async function api(action, data, timeoutMs) {
    if (!API) throw new Error('NOT_CONFIGURED');
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs || 30000);
    try {
      const resp = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action: action }, data || {})),
        signal: ctrl.signal
      });
      return await resp.json();
    } finally {
      clearTimeout(t);
    }
  }

  /* =========================================================
   * Outbox: entries saved on the phone until they reach the server
   * (IndexedDB survives closing the app and restarting the phone)
   * ========================================================= */
  const Outbox = (function () {
    let dbp = null;
    function db() {
      if (!dbp) {
        dbp = new Promise((res, rej) => {
          const r = indexedDB.open('sfm-receipts', 1);
          r.onupgradeneeded = () => r.result.createObjectStore('outbox', { keyPath: 'id' });
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
      }
      return dbp;
    }
    async function tx(mode, fn) {
      const d = await db();
      return new Promise((res, rej) => {
        const t = d.transaction('outbox', mode);
        const store = t.objectStore('outbox');
        const out = fn(store);
        t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
        t.onerror = () => rej(t.error);
      });
    }
    return {
      put: item => tx('readwrite', s => s.put(item)),
      remove: id => tx('readwrite', s => s.delete(id)),
      all: () => tx('readonly', s => s.getAll()),
      count: () => tx('readonly', s => s.count())
    };
  })();

  let flushing = false;
  async function flushOutbox() {
    if (flushing || !navigator.onLine || !API) return;
    const s = loadSession();
    if (!s) return;
    flushing = true;
    try {
      const items = await Outbox.all();
      for (const item of items) {
        try {
          const r = await api(item.action, { token: s.token, data: item.data }, 90000);
          if (r.ok) {
            await Outbox.remove(item.id);
          } else if (r.error === 'LOGGED_OUT') {
            clearSession();
            showLogin('Please sign in again.  Your saved receipts will send after you sign in.');
            break;
          } else {
            item.lastError = r.error || 'Error';
            await Outbox.put(item);
          }
        } catch (e) {
          break; // weak or no signal: try again later
        }
      }
    } finally {
      flushing = false;
      updateQueueInfo();
    }
  }

  async function updateQueueInfo() {
    let n = 0;
    try { n = await Outbox.count(); } catch (e) { /* ignore */ }
    const q = $('queueInfo');
    if (n > 0) {
      q.textContent = 'Waiting to send: ' + n + (n === 1 ? ' entry' : ' entries') +
        '.  It will send automatically when you have signal.';
      q.classList.remove('hidden');
    } else {
      q.classList.add('hidden');
    }
    return n;
  }

  /* =========================================================
   * Screens
   * ========================================================= */
  function show(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
    $(id).classList.remove('hidden');
    document.body.classList.toggle('wide', $(id).classList.contains('wide'));
    window.scrollTo(0, 0);
  }

  function showLogin(msg) {
    if (mustInstall()) { renderInstall(); return; }
    $('loginPin').value = '';
    setMsg($('loginMsg'), msg || '');
    show('screenLogin');
  }

  function setMsg(el, text, ok) {
    el.textContent = text;
    el.className = 'msg' + (ok ? ' ok' : '');
  }

  function showHome(s) {
    if (mustInstall()) { renderInstall(); return; }
    $('helloName').textContent = s.user.name;
    const car = (s.cars || []).find(c => c.id === s.myCarId);
    $('myCar').textContent = car ? 'Your car: ' + car.label : '';
    $('sessionInfo').textContent = 'Signed in until ' + new Date(s.expires).toLocaleDateString();
    updateQueueInfo();
    $('mgmtNav').classList.toggle('hidden', !isMgmt(s));
    renderMissing(s);
    renderStatusButton(s);
    show('screenHome');
  }

  function goHome() {
    const s = loadSession();
    if (s) showHome(s); else showLogin();
  }

  /* =========================================================
   * Login / logout
   * ========================================================= */
  async function doLogin() {
    const msg = $('loginMsg');
    const name = $('loginName').value.trim();
    const pin = $('loginPin').value.trim();
    if (!name || !/^\d{6}$/.test(pin)) { setMsg(msg, 'Enter your first name and 6-digit PIN.'); return; }
    if (!navigator.onLine) { setMsg(msg, 'No service.  You need a signal to sign in the first time.'); return; }

    const btn = $('btnLogin');
    btn.disabled = true; btn.textContent = 'Signing in…'; setMsg(msg, '');
    try {
      const r = await api('login', { name: name, pin: pin });
      if (!r.ok) { setMsg(msg, r.error || 'Sign-in failed.'); return; }
      const s = { token: r.token, expires: r.expires };
      copyBoot(s, r);
      saveSession(s);
      try { localStorage.setItem('sfm_last_name', s.user.name); } catch (e) { /* ignore */ }
      showHome(s);
      flushOutbox();
    } catch (e) {
      setMsg(msg, e.message === 'NOT_CONFIGURED'
        ? 'The app is not connected to the back end yet.'
        : 'Could not reach the server.  Check your signal and try again.');
    } finally {
      btn.disabled = false; btn.textContent = 'Sign in';
    }
  }

  async function doLogout() {
    const pending = await updateQueueInfo();
    const warn = pending
      ? 'You have ' + pending + ' entr' + (pending === 1 ? 'y' : 'ies') + ' still waiting to send.  They will stay on this phone and send after you sign in again.\n\nSign out?'
      : 'Sign out of SFM Receipts on this phone?';
    if (!confirm(warn)) return;
    const s = loadSession();
    clearSession();
    showLogin('');
    if (s && navigator.onLine) { try { await api('logout', { token: s.token }); } catch (e) { /* ignore */ } }
  }

  /* What the back end sends at sign-in and on refresh.  Cars carry lastOdometer, expectedMpg,
   * lastOilOdometer and oilCheckMiles, so the low-mileage and oil checks work with no signal. */
  function copyBoot(s, r) {
    ['user', 'cars', 'myCarId', 'categories', 'compliance', 'missing', 'cardholders', 'settings'].forEach(k => {
      if (r[k] !== undefined) s[k] = r[k];
    });
    // Keep readings the phone saved since the server last heard about them (entries still in the outbox).
    (s.localCar ? Object.keys(s.localCar) : []).forEach(id => {
      const c = (s.cars || []).find(x => x.id === id), l = s.localCar[id];
      if (!c) return;
      if (l.odo != null && (c.lastOdometer == null || l.odo > c.lastOdometer)) c.lastOdometer = l.odo; else if (l.odo != null) l.odo = null;
      if (l.oil != null && (c.lastOilOdometer == null || l.oil > c.lastOilOdometer)) c.lastOilOdometer = l.oil; else if (l.oil != null) l.oil = null;
    });
  }

  /* Keep car list / categories fresh whenever there's signal, so pick lists work offline. */
  async function refreshData() {
    const s = loadSession();
    if (!s || !navigator.onLine || !API) return;
    try {
      const r = await api('bootstrap', { token: s.token });
      if (r.ok) {
        copyBoot(s, r);
        saveSession(s);
        if (!$('screenHome').classList.contains('hidden')) showHome(s);
      } else if (r.error === 'LOGGED_OUT') {
        clearSession();
        showLogin('Please sign in again.');
      }
    } catch (e) { /* weak signal: keep using the saved copy */ }
  }

  /* =========================================================
   * Photos: take, shrink to ~1600px JPEG
   * ========================================================= */
  let photoTarget = null;

  // kind: a field name on the Gas screen ('pump', 'odometer', 'dipstick', 'pump_2'), or a function
  // that receives the shrunk photo (multi-page receipts, catch-up, edit).
  function takePhoto(kind) {
    photoTarget = kind;
    const input = $('cameraInput');
    input.value = '';
    input.click();
  }

  /* A receipt that can have several pages: Retry, Add page, OK. */
  function PageSet(boxId, onOk, onChange) {
    const ps = { pages: [], done: false };
    function render() {
      const box = $(boxId);
      box.classList.toggle('hidden', !ps.pages.length);
      box.innerHTML = ps.pages.map((p, i) => '<div class="pg"><img src="data:image/jpeg;base64,' + p + '" alt=""><span>' +
        (ps.pages.length > 1 ? 'Page ' + (i + 1) : 'Receipt') + '</span></div>').join('') +
        (ps.done
          ? '<div class="page-btns"><button class="change" data-pg="restart">Retake receipt</button></div>'
          : '<div class="page-btns"><button class="retry" data-pg="retry">Retry</button>' +
            '<button class="add" data-pg="add">Add page</button><button class="ok" data-pg="ok">OK</button></div>');
      if (onChange) onChange(ps);
    }
    ps.add = b64 => { ps.pages.push(b64); ps.done = false; render(); };
    ps.reset = () => { ps.pages = []; ps.done = false; render(); };
    ps.click = act => {
      if (act === 'retry') { ps.pages.pop(); render(); takePhoto(ps.add); }
      if (act === 'add') takePhoto(ps.add);
      if (act === 'ok') { ps.done = true; render(); onOk(ps.pages.slice()); }
      if (act === 'restart') { ps.reset(); takePhoto(ps.add); }
    };
    ps.start = () => { if (!ps.pages.length) takePhoto(ps.add); };
    $(boxId).addEventListener('click', e => { const a = e.target.dataset.pg; if (a) ps.click(a); });
    return ps;
  }

  function loadImage(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not open photo')); };
      img.src = url;
    });
  }

  async function shrinkPhoto(file) {
    const img = await loadImage(file);
    const max = 1600;
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.72).split(',')[1];
  }

  /* =========================================================
   * Readings: AI value with Confirm / Incorrect, or typed value
   * ========================================================= */
  // state: 'none' | 'reading' | 'ai' | 'confirmed' | 'manual'
  let cur = null;   // the entry being filled in (gas or purchase)

  function newField() { return { state: 'none', ai: null, value: '', note: '' }; }

  function fmt(field, v) {
    if (v === '' || v == null) return '';
    if (field === 'total') return '$' + Number(v).toFixed(2);
    if (field === 'odometer') return Number(v).toLocaleString();
    return String(v);
  }

  function renderReading(field) {
    const el = $(cur.screen).querySelector('.reading[data-field="' + field + '"]');
    const f = cur.fields[field];
    const label = el.dataset.label;
    if (f.state === 'none') { el.innerHTML = ''; return; }
    if (f.state === 'reading') {
      el.innerHTML = '<div class="busy">Reading ' + label.toLowerCase() + ' from photo…</div>';
      return;
    }
    if (f.state === 'ai') {
      el.innerHTML = '<div class="r-label">' + label + '</div>' +
        '<div class="r-value">' + fmt(field, f.ai) + '</div>' +
        '<div class="r-btns"><button class="yes" data-act="confirm">Confirm</button>' +
        '<button class="no" data-act="incorrect">Incorrect</button></div>';
    } else if (f.state === 'confirmed') {
      el.innerHTML = '<div class="r-label">' + label + '</div>' +
        '<div class="r-value ok">' + fmt(field, f.value) + '</div>' +
        '<button class="change" data-act="incorrect">Change</button>';
    } else if (f.state === 'manual') {
      const mode = field === 'odometer' ? 'numeric' : 'decimal';
      el.innerHTML = '<div class="r-label">' + label + (field === 'total' ? ' ($)' : '') + '</div>' +
        (f.note ? '<div class="r-note">' + f.note + '</div>' : '') +
        '<input inputmode="' + mode + '" data-act="type" value="' + (f.value || '') + '" placeholder="Type ' + label.toLowerCase() + '">';
    }
  }

  function onReadingClick(e) {
    const act = e.target.dataset.act;
    const el = e.target.closest('.reading');
    if (!act || !el) return;
    const field = el.dataset.field;
    const f = cur.fields[field];
    if (act === 'confirm') { f.value = f.ai; f.state = 'confirmed'; renderReading(field); }
    if (act === 'incorrect') {
      f.value = ''; f.note = 'Type the correct ' + el.dataset.label.toLowerCase() + '.';
      f.state = 'manual'; renderReading(field);
      const inp = el.querySelector('input'); if (inp) inp.focus();
    }
  }

  function onReadingInput(e) {
    if (e.target.dataset.act !== 'type') return;
    const field = e.target.closest('.reading').dataset.field;
    cur.fields[field].value = e.target.value.replace(/[$,\s]/g, '');
  }

  function setManual(fields, note) {
    fields.forEach(k => {
      const f = cur.fields[k];
      if (f.state !== 'confirmed') { f.state = 'manual'; f.note = note; }
      renderReading(k);
    });
  }

  async function readWithAI(kind, fields, base64, pages) {
    const apiKind = kind.split('_')[0];
    if (!navigator.onLine) {
      $(cur.noService).classList.remove('hidden');
      setManual(fields, '');
      if (kind === 'receipt') renderUnclear();
      return;
    }
    fields.forEach(k => { cur.fields[k] = newField(); cur.fields[k].state = 'reading'; renderReading(k); });
    const s = loadSession();
    let r = null;
    const req = { token: s && s.token, kind: apiKind, image: base64 };
    if (pages && pages.length > 1) req.images = pages;   // multi-page receipt: read together
    try { r = await api('readPhoto', req, pages && pages.length > 1 ? 90000 : 45000); }
    catch (e) { r = null; }
    if (!r || !r.ok) {
      if (kind === 'receipt') renderUnclear();
      setManual(fields, r && r.error === 'LOGGED_OUT'
        ? 'Please type it in.'
        : "Couldn't read the photo right now.  Please type it in.");
      return;
    }
    cur.ai[kind] = r.fields;
    fields.forEach(k => {
      const raw = r.fields[k.split('_')[0]];
      const v = raw == null ? null : Number(String(raw).replace(/[$,\s]/g, ''));
      const f = cur.fields[k];
      if (v == null || raw === '' || isNaN(v)) {
        f.state = 'manual'; f.note = "Couldn't read this clearly.  Please type it in.";
      } else {
        f.ai = Number(v); f.state = 'ai';
      }
      renderReading(k);
    });
    if (kind === 'receipt') renderUnclear();
    if (kind.indexOf('pump') === 0) offerGasExtras(r.fields);
  }

  /* =========================================================
   * Gas entry
   * ========================================================= */
  let gas = null;

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  function linkedText(item) {
    return 'Entering a missed ' + (item.kind === 'Gas' ? 'fill-up' : 'purchase') + ':  <b>' + usDate(item.date) + '</b> ' +
      esc(item.merchant) + ' <b>' + money(item.amount) + '</b>';
  }

  function startGas(item) {
    if (item && item.target) item = null;   // called from a button click
    const s = loadSession();
    if (!s) { showLogin(); return; }
    cur = gas = {
      screen: 'screenGas', noService: 'gasNoService', msg: 'gasMsg',
      clientId: uuid(), capturedAt: new Date().toISOString(),
      photos: { pump: null, odometer: null }, ai: { pump: null, odometer: null },
      fields: { total: newField(), gallons: newField(), odometer: newField() }
    };
    const sel = $('gasCar');
    sel.innerHTML = '';
    if (!s.myCarId) sel.add(new Option('Choose vehicle…', ''));
    (s.cars || []).forEach(c => sel.add(new Option(c.label, c.id)));
    sel.add(new Option('Not an SFM vehicle (rental, etc.)', OTHER));
    sel.value = s.myCarId || '';
    gas.pumpKeys = ['pump'];
    gas.nextPump = 1;
    $('extraPumps').innerHTML = '';
    $('pumpSum').textContent = '';
    gas.charge = item || null;
    $('gasLinked').innerHTML = item ? linkedText(item) : '';
    $('gasLinked').classList.toggle('hidden', !item);
    $('odoTitle').textContent = item ? '2.  Odometer (if you have it)' : '2.  Odometer';
    $('odoManualWrap').classList.toggle('hidden', !item);
    $('gasOdoManual').value = '';
    $('btnAddPump').classList.toggle('hidden', !!item);
    $('pumpHint').classList.toggle('hidden', !!item);
    $('gasOtherDesc').value = '';
    $('gasOtherWrap').classList.add('hidden');
    gas.extras = [];
    gas.mileCheck = null;
    renderGasExtras();
    $('gasExtrasOffer').innerHTML = '';
    gas.photos.dipstick = null;
    $('dipstickThumb').src = ''; $('dipstickThumb').classList.add('hidden');
    $('btnDipstick').textContent = 'Take dipstick photo';
    document.querySelectorAll('input[name=oilAdded]').forEach(r => { r.checked = false; });
    $('oilQty').value = ''; $('oilQtyWrap').classList.add('hidden');
    $('gasNoService').classList.toggle('hidden', navigator.onLine);
    ['pumpThumb', 'odometerThumb'].forEach(id => { $(id).src = ''; $(id).classList.add('hidden'); });
    $('screenGas').querySelectorAll('[data-photo]').forEach(b => { if (b.dataset.photo !== 'dipstick') b.textContent = 'Take photo'; });
    ['total', 'gallons', 'odometer'].forEach(renderReading);
    setMsg($('gasMsg'), '');
    oilState();
    show('screenGas');
  }

  async function onPhotoChosen() {
    const file = $('cameraInput').files[0];
    if (!file || !photoTarget) return;
    if (typeof photoTarget === 'function') {
      const cb = photoTarget;
      let b64;
      try { b64 = await shrinkPhoto(file); } catch (e) { alert('That photo could not be opened.  Please try again.'); return; }
      cb(b64);
      return;
    }
    if (!cur) return;
    const kind = photoTarget;
    if (kind === 'dipstick' && file.lastModified && Date.now() - file.lastModified > 10 * 60000) {
      setMsg($(cur.msg), 'That looks like an older photo.  Take a new photo of the dipstick now.');
      return;
    }
    let b64;
    try { b64 = await shrinkPhoto(file); }
    catch (e) { setMsg($(cur.msg), 'That photo could not be opened.  Please try again.'); return; }
    cur.photos[kind] = b64;
    cur.ai[kind] = null;
    const thumb = $(kind + 'Thumb');
    thumb.src = 'data:image/jpeg;base64,' + b64;
    thumb.classList.remove('hidden');
    $(cur.screen).querySelector('[data-photo="' + kind + '"]').textContent = 'Retake photo';
    setMsg($(cur.msg), '');
    if (kind === 'dipstick') { oilState(); return; }   // read by the back end after saving
    const sfx = kind.indexOf('_') > -1 ? kind.slice(kind.indexOf('_')) : '';
    const fieldsFor = kind.indexOf('pump') === 0 ? ['total' + sfx, 'gallons' + sfx]
      : kind === 'odometer' ? ['odometer'] : ['total'];
    if (kind === 'pump') oilState();
    await readWithAI(kind, fieldsFor, b64);
    updatePumpSum();
    if (kind === 'odometer') oilState();
  }

  function fieldValue(k) {
    const f = cur.fields[k];
    if (f.state === 'confirmed' || f.state === 'manual') {
      const n = Number(f.value);
      return f.value !== '' && !isNaN(n) && n > 0 ? n : null;
    }
    return null;
  }

  async function submitGas() {
    const msg = $('gasMsg');
    const carId = $('gasCar').value;
    const other = $('gasOtherDesc').value.trim();
    if (!carId) return setMsg(msg, 'Choose the vehicle.');
    if (carId === OTHER && !other) return setMsg(msg, 'Describe the vehicle (for example, "Avis rental").');
    const keys = gas.pumpKeys;
    for (let i = 0; i < keys.length; i++) {
      if (!gas.photos[keys[i]]) return setMsg(msg, keys.length > 1
        ? 'Take a photo of pump receipt ' + (i + 1) + ' (or remove it).'
        : 'Take a photo of the pump display or receipt.');
    }
    if (!gas.photos.odometer && !gas.charge) return setMsg(msg, 'Take a photo of the odometer.');

    const allFields = Object.keys(gas.fields);
    if (allFields.some(k => gas.fields[k].state === 'reading')) return setMsg(msg, 'Still reading the photo.  One moment…');
    if (allFields.some(k => gas.fields[k].state === 'ai')) return setMsg(msg, 'Tap Confirm or Incorrect for each reading.');

    const pumps = [];
    for (let i = 0; i < keys.length; i++) {
      const sfx = keys[i].indexOf('_') > -1 ? keys[i].slice(keys[i].indexOf('_')) : '';
      const t = fieldValue('total' + sfx), g = fieldValue('gallons' + sfx);
      const which = keys.length > 1 ? ' for pump receipt ' + (i + 1) : '';
      if (t == null) return setMsg(msg, 'Enter the sale total' + which + '.');
      if (g == null) return setMsg(msg, 'Enter the gallons' + which + '.');
      pumps.push({ total: t, gallons: g, photo: gas.photos[keys[i]], ai: gas.ai[keys[i]] });
    }
    let odometer = fieldValue('odometer');
    if (gas.charge && !gas.photos.odometer) {
      const typed = $('gasOdoManual').value.replace(/[,\s]/g, '');
      odometer = typed === '' ? null : Number(typed);
      if (odometer != null && (isNaN(odometer) || odometer <= 0 || Math.round(odometer) !== odometer))
        return setMsg(msg, 'Enter the mileage in whole miles, or leave it blank.');
    } else if (odometer == null || Math.round(odometer) !== odometer) return setMsg(msg, 'Enter the odometer in whole miles.');

    const total = Math.round(pumps.reduce((a, p) => a + p.total, 0) * 100) / 100;
    const gallons = Math.round(pumps.reduce((a, p) => a + p.gallons, 0) * 1000) / 1000;

    // Other things on the same receipt (car wash, oil, store items)
    const extras = [];
    for (let i = 0; i < gas.extras.length; i++) {
      const x = gas.extras[i];
      if (!(Number(x.amount) > 0)) return setMsg(msg, 'Enter the amount for "something else" ' + (i + 1) + ', or remove it.');
      if (!x.category) return setMsg(msg, 'Choose a category for "something else" ' + (i + 1) + '.');
      extras.push({ amount: Math.round(Number(x.amount) * 100) / 100, category: x.category, note: (x.note || '').trim() });
    }
    const extraTotal = Math.round(extras.reduce((a, x) => a + x.amount, 0) * 100) / 100;
    const gasAmount = Math.round((total - extraTotal) * 100) / 100;
    if (extras.length && gasAmount <= 0) return setMsg(msg, 'The other items add up to more than the receipt total.  Check the amounts.');

    const ppg = gasAmount / gallons;
    if (ppg < 1.5 || ppg > 10) {
      if (!confirm('That works out to $' + ppg.toFixed(2) + ' per gallon' + (extras.length ? ' (after the other items)' : '') +
        '.  Are the totals and gallons right?')) return;
    }

    const car = carId && carId !== OTHER ? findCar(carId) : null;

    // Oil check
    const oil = oilDue(carId, odometer);
    let oilCheck = null;
    if (oil.due) {
      if (oil.coveredBy) {
        oilCheck = { coveredBy: oil.coveredBy, odometer: odometer };
      } else {
        if (!gas.photos.dipstick) return setMsg(msg, 'Take the dipstick photo (step 3).');
        const added = document.querySelector('input[name=oilAdded]:checked');
        if (!added) return setMsg(msg, 'Did you add oil?  Tap No or Yes.');
        const qty = $('oilQty').value.replace(/[,\s]/g, '');
        if (added.value === 'yes' && !(Number(qty) > 0)) return setMsg(msg, 'How many quarts of oil did you add?');
        oilCheck = { photo: gas.photos.dipstick, addedOil: added.value === 'yes', quarts: added.value === 'yes' ? Number(qty) : 0,
                     odometer: odometer, takenAt: gas.dipstickAt || new Date().toISOString() };
      }
    }

    // Low-mileage check (friendly question before saving)
    if (car && odometer != null && !gas.charge && !gas.mileCheckDone) {   // not for late entries: the odometer has moved on
      const q = mileageQuestion(car, odometer, gallons);
      if (q) { openMileCheck(q, odometer); return; }
    }

    const data = {
      clientId: gas.clientId, capturedAt: gas.capturedAt,
      carId: carId === OTHER ? '' : carId, otherCar: carId === OTHER ? other : '',
      total: total, gallons: gallons, odometer: odometer,
      gasAmount: gasAmount, extras: extras,
      pumps: pumps, pumpPhoto: pumps[0].photo, odometerPhoto: gas.photos.odometer,
      ai: { pump: pumps[0].ai, odometer: gas.ai.odometer },
      enteredOffline: pumps.some(p => !p.ai) || (!!gas.photos.odometer && !gas.ai.odometer),
      chargeId: gas.charge ? gas.charge.chargeId : '',
      mileageCheck: gas.mileCheck || null,
      oilCheck: oilCheck
    };
    if (gas.charge) dropMissing(gas.charge.chargeId);
    rememberReadings(carId, odometer, oilCheck, gas.charge ? gas.clientId : null);

    await saveAndSend('submitGas', data, $('btnGasSubmit'), msg, 'gas entry');
    gas = null;
  }

  /* ----- Car readings kept on the phone (work with no signal) ----- */
  function findCar(id) { const s = loadSession(); return ((s && s.cars) || []).find(c => c.id === id) || null; }
  function setting(name, dflt) { const s = loadSession(); const v = s && s.settings && s.settings[name]; return v == null || v === '' ? dflt : Number(v); }

  function rememberReadings(carId, odometer, oilCheck, lateId) {
    if (!carId || carId === OTHER || odometer == null) return;
    const s = loadSession(); if (!s) return;
    const c = (s.cars || []).find(x => x.id === carId); if (!c) return;
    s.localCar = s.localCar || {};
    const l = s.localCar[carId] = s.localCar[carId] || {};
    if (c.lastOdometer == null || odometer > c.lastOdometer) { c.lastOdometer = odometer; l.odo = odometer; }
    if (oilCheck) {
      if (c.lastOilOdometer == null || odometer > c.lastOilOdometer) { c.lastOilOdometer = odometer; l.oil = odometer; }
      // One dipstick photo covers the other late entries for this car in the same sitting.
      if (lateId && oilCheck.photo) l.sitting = { at: Date.now(), clientId: lateId };
    }
    saveSession(s);
  }

  /* Oil check is due when the odometer is Oil Check Miles past the car's last check. */
  function oilDue(carId, odometer) {
    if (!gas || !carId || carId === OTHER || odometer == null) return { due: false };
    const c = findCar(carId); if (!c) return { due: false };
    // No oil check for the box truck: diesel vehicles, or a car whose Oil Check Miles is set to "none" / 0.
    if (c.noOilCheck || /diesel/i.test(c.fuel || '') || /^(none|off|no|0)$/i.test(String(c.oilCheckMiles == null ? '' : c.oilCheckMiles).trim())) return { due: false };
    const every = Number(c.oilCheckMiles) || setting('oilCheckMiles', 500);
    const last = c.lastOilOdometer;
    if (last != null && odometer - last < every) return { due: false };
    if (gas.charge) {
      const s = loadSession();
      const sit = s && s.localCar && s.localCar[carId] && s.localCar[carId].sitting;
      if (sit && Date.now() - sit.at < 60 * 60000) return { due: true, coveredBy: sit.clientId };
    }
    return { due: true, last: last, every: every };
  }

  function currentOdometer() {
    if (!gas) return null;
    if (gas.charge && !gas.photos.odometer) {
      const t = $('gasOdoManual').value.replace(/[,\s]/g, '');
      const n = Number(t);
      return t !== '' && n > 0 ? n : null;
    }
    const f = gas.fields.odometer;
    if (f.state === 'confirmed' || f.state === 'manual') { const n = Number(f.value); return f.value !== '' && n > 0 ? n : null; }
    return f.state === 'ai' && f.ai ? Number(f.ai) : null;
  }

  function oilState() {
    if (!gas || cur !== gas) return;
    const o = oilDue($('gasCar').value, currentOdometer());
    const show = o.due && !o.coveredBy;
    $('oilStep').classList.toggle('hidden', !show);
    if (!show) return;
    $('oilWhy').textContent = o.last != null
      ? 'It has been ' + (currentOdometer() - o.last).toLocaleString() + ' miles since this car\'s last oil check (every ' + o.every + ' miles).'
      : 'Time for this car\'s oil check (every ' + o.every + ' miles).';
    const locked = !gas.photos.pump;
    $('btnDipstick').disabled = locked;
    $('oilLocked').classList.toggle('hidden', !locked);
    if (gas.photos.dipstick) {
      $('btnDipstick').textContent = 'Retake dipstick photo';
      if (!gas.dipstickAt) gas.dipstickAt = new Date().toISOString();
    }
  }

  /* Miles since the last reading look too low for the gallons. */
  function mileageQuestion(car, odometer, gallons) {
    const last = car.lastOdometer;
    if (last == null || !(gallons > 0)) return null;
    const miles = odometer - last;
    if (miles <= 0) {
      return { miles: miles, last: last, text: 'Your odometer reading (' + odometer.toLocaleString() + ') is lower than the last fill-up for this car (' +
        last.toLocaleString() + ').  Could something explain it?' };
    }
    const expected = Number(car.expectedMpg) || 0;
    if (!expected) return null;
    const mpg = miles / gallons;
    const lowPct = setting('mpgLowPct', 75);
    if (mpg >= expected * lowPct / 100) return null;
    return { miles: miles, last: last, mpg: Math.round(mpg * 10) / 10,
      text: 'Your odometer has changed only ' + miles.toLocaleString() + ' miles since the last fill-up, and this fill was ' +
        (Math.round(gallons * 10) / 10) + ' gallons (about ' + (Math.round(mpg * 10) / 10) + ' MPG).  Could something explain it?' };
  }

  let mcQuestion = null;
  function openMileCheck(q, odometer) {
    mcQuestion = { q: q, odometer: odometer };
    $('mcText').textContent = q.text;
    document.querySelectorAll('input[name=mcReason]').forEach(r => { r.checked = false; });
    $('mcOdo').value = odometer; $('mcNote').value = '';
    $('mcFixWrap').classList.add('hidden'); $('mcNoteWrap').classList.add('hidden');
    setMsg($('mcMsg'), '');
    $('mileCheck').classList.remove('hidden');
  }
  function mcReasonChanged() {
    const r = document.querySelector('input[name=mcReason]:checked');
    $('mcFixWrap').classList.toggle('hidden', !r || r.value !== 'misread');
    $('mcNoteWrap').classList.toggle('hidden', !r || r.value === 'misread');
    $('mcNote').placeholder = r && r.value === 'rental' ? 'Optional: which vehicle?' : 'What happened?';
  }
  function mcSave() {
    const r = document.querySelector('input[name=mcReason]:checked');
    if (!r) return setMsg($('mcMsg'), 'Pick the answer that fits.');
    const note = $('mcNote').value.trim();
    const base = { reason: r.value, question: mcQuestion.q.text, miles: mcQuestion.q.miles, mpg: mcQuestion.q.mpg || null,
                   lastOdometer: mcQuestion.q.last, originalOdometer: mcQuestion.odometer, note: note };
    if (r.value === 'misread') {
      const n = Number($('mcOdo').value.replace(/[,\s]/g, ''));
      if (!(n > 0) || Math.round(n) !== n) return setMsg($('mcMsg'), 'Type the odometer in whole miles.');
      base.correctedOdometer = n;
      // put the fixed number on the form
      if (gas.charge && !gas.photos.odometer) $('gasOdoManual').value = n;
      else { gas.fields.odometer.value = n; gas.fields.odometer.state = 'manual'; gas.fields.odometer.note = 'Corrected.'; renderReading('odometer'); }
      const car = findCar($('gasCar').value);
      const gallons = gas.pumpKeys.reduce((a, k) => { const sx = k.indexOf('_') > -1 ? k.slice(k.indexOf('_')) : ''; return a + (fieldValue('gallons' + sx) || 0); }, 0);
      const q2 = car ? mileageQuestion(car, n, gallons) : null;
      base.stillLow = !!q2;
    } else if (r.value === 'other' && !note) {
      return setMsg($('mcMsg'), 'Add a short note.');
    }
    gas.mileCheck = base;
    gas.mileCheckDone = true;
    $('mileCheck').classList.add('hidden');
    oilState();
    submitGas();
  }

  /* ----- Something else on a gas receipt ----- */
  function renderGasExtras() {
    if (!gas) return;
    $('gasExtras').innerHTML = gas.extras.map((x, i) =>
      '<div class="extra" data-extra="' + i + '"><div class="part-head">Something else ' + (gas.extras.length > 1 ? (i + 1) : '') +
      ' <button class="change" data-remove-extra="' + i + '">Remove</button></div>' +
      '<input inputmode="decimal" data-xk="amount" placeholder="Amount ($)" value="' + esc(x.amount) + '">' +
      '<select data-xk="category">' + categorySelect(x.category) + '</select>' +
      '<input data-xk="note" placeholder="What is it? (e.g. car wash, quart of oil)" value="' + esc(x.note) + '"></div>').join('');
    updateExtrasSum();
  }
  function updateExtrasSum() {
    const el = $('gasExtrasSum');
    if (!gas || !gas.extras.length) { el.textContent = ''; return; }
    let t = 0;
    gas.pumpKeys.forEach(k => { const sx = k.indexOf('_') > -1 ? k.slice(k.indexOf('_')) : ''; const f = gas.fields['total' + sx];
      t += f && (f.state === 'confirmed' || f.state === 'manual') ? (Number(f.value) || 0) : (f && f.ai) || 0; });
    const x = gas.extras.reduce((a, e) => a + (Number(e.amount) || 0), 0);
    const g = Math.round((t - x) * 100) / 100;
    el.textContent = t ? 'Gas: $' + g.toFixed(2) + ' + other items: $' + x.toFixed(2) + ' = $' + t.toFixed(2) : '';
    el.className = 'split-left ' + (g > 0 ? 'good' : 'off');
  }
  function guessCategory(desc) {
    const cats = purchaseCategories();
    const d = String(desc || '').toLowerCase();
    const pick = re => cats.find(c => re.test(c)) || '';
    if (/wash|oil|wiper|washer|antifreeze|coolant|fluid|air/.test(d)) return pick(/repair|maint/i);
    if (/\bdef\b|diesel exhaust/.test(d)) return pick(/def/i);
    return '';
  }
  function offerGasExtras(fields) {
    if (!gas || !fields) return;
    const items = (fields.otherItems || []).filter(x => x && x.description && Number(x.amount) > 0)
      .filter(x => !gas.extras.some(e => Math.abs(Number(e.amount) - Number(x.amount)) < 0.005));
    if (!items.length) { $('gasExtrasOffer').innerHTML = ''; return; }
    gas.offer = items;
    $('gasExtrasOffer').innerHTML = '<div class="offer">This receipt also shows ' +
      items.map(x => '<b>' + esc(x.description) + ' ' + money(x.amount) + '</b>').join(', ') +
      '.  Add ' + (items.length > 1 ? 'them' : 'it') + ' as something else on this receipt?' +
      '<button class="primary" data-offer="yes">Yes, add ' + (items.length > 1 ? 'them' : 'it') + '</button>' +
      '<button class="change" data-offer="no">No</button></div>';
  }

  async function saveAndSend(action, data, btn, msg, what) {
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      await Outbox.put({ id: data.clientId, action: action, data: data, savedAt: Date.now() });
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Submit';
      setMsg(msg, 'Could not save on this phone.  Please try again.');
      return;
    }
    btn.textContent = 'Sending…';
    await flushOutbox();
    const all = await Outbox.all().catch(() => []);
    const stillHere = all.some(i => i.id === data.clientId);
    btn.disabled = false; btn.textContent = 'Submit';
    cur = null;
    if (!stillHere) {
      refreshData();
      $('doneTitle').textContent = 'Sent';
      $('doneText').textContent = 'Thanks!  Your ' + what + ' was submitted.';
    } else {
      $('doneTitle').textContent = 'Saved on your phone';
      $('doneText').textContent = 'No service right now.  Your ' + what + ' is saved and will send automatically when you have signal.  You can close the app.';
    }
    show('screenDone');
  }


  function addPump() {
    const i = gas.nextPump++;
    const key = 'pump_' + i;
    gas.pumpKeys.push(key);
    gas.photos[key] = null; gas.ai[key] = null;
    gas.fields['total_' + i] = newField(); gas.fields['gallons_' + i] = newField();
    const n = gas.pumpKeys.length;
    const div = document.createElement('div');
    div.className = 'part'; div.dataset.pump = key;
    div.innerHTML = '<div class="part-head">Pump receipt ' + n +
      ' <button class="change" data-remove-pump="' + key + '">Remove</button></div>' +
      '<button class="photo-btn" data-photo="' + key + '">Take photo</button>' +
      '<img id="' + key + 'Thumb" class="thumb hidden" alt="">' +
      '<div class="reading" data-field="total_' + i + '" data-label="Total"></div>' +
      '<div class="reading" data-field="gallons_' + i + '" data-label="Gallons"></div>';
    $('extraPumps').appendChild(div);
    div.querySelector('[data-photo]').addEventListener('click', () => takePhoto(key));
    renumberPumps();
    updatePumpSum();
  }

  function removePump(key) {
    const i = key.split('_')[1];
    gas.pumpKeys = gas.pumpKeys.filter(k => k !== key);
    delete gas.photos[key]; delete gas.ai[key];
    delete gas.fields['total_' + i]; delete gas.fields['gallons_' + i];
    const el = $('extraPumps').querySelector('[data-pump="' + key + '"]');
    if (el) el.remove();
    renumberPumps();
    updatePumpSum();
  }

  function renumberPumps() {
    $('extraPumps').querySelectorAll('.part').forEach((el, idx) => {
      el.querySelector('.part-head').firstChild.textContent = 'Pump receipt ' + (idx + 2) + ' ';
    });
  }

  function updatePumpSum() {
    if (!gas || cur !== gas) return;
    const el = $('pumpSum');
    if (gas.pumpKeys.length < 2) { el.textContent = ''; return; }
    let t = 0, g = 0;
    gas.pumpKeys.forEach(k => {
      const sfx = k.indexOf('_') > -1 ? k.slice(k.indexOf('_')) : '';
      const f1 = gas.fields['total' + sfx], f2 = gas.fields['gallons' + sfx];
      const v1 = f1 && (f1.state === 'confirmed' || f1.state === 'manual') ? Number(f1.value) : (f1 && f1.ai) || 0;
      const v2 = f2 && (f2.state === 'confirmed' || f2.state === 'manual') ? Number(f2.value) : (f2 && f2.ai) || 0;
      t += Number(v1) || 0; g += Number(v2) || 0;
    });
    el.textContent = 'Fill-up total: $' + t.toFixed(2) + ', ' + (Math.round(g * 1000) / 1000) + ' gallons';
    el.className = 'split-left good';
  }

  /* =========================================================
   * Purchase entry
   * ========================================================= */
  let pur = null;

  function esc(t) {
    return String(t == null ? '' : t).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function purchaseCategories() {
    const s = loadSession();
    // Gas only goes in through the Gas screen (the back end already leaves Gas-screen categories off this list),
    // so the odometer step can't be skipped.  A DEF category stays for everyone; the back end flags it for review.
    return ((s && s.categories) || []).filter(c => !/^gas\b/i.test(c));
  }

  function categorySelect(selected) {
    return '<option value="">Choose category…</option>' + purchaseCategories().map(c =>
      '<option' + (c === selected ? ' selected' : '') + '>' + esc(c) + '</option>').join('');
  }

  function startPurchase(item) {
    if (item && item.target) item = null;   // called from a button click
    const s = loadSession();
    if (!s) { showLogin(); return; }
    cur = pur = {
      screen: 'screenPurchase', noService: 'purNoService', msg: 'purMsg',
      clientId: uuid(), capturedAt: new Date().toISOString(),
      photos: { receipt: null }, ai: { receipt: null },
      fields: { total: newField() }, unclear: [], itemNotes: {}, split: false, parts: []
    };
    pur.charge = item || null;
    $('purLinked').innerHTML = item ? linkedText(item) : '';
    $('purLinked').classList.toggle('hidden', !item);
    $('purCategory').innerHTML = categorySelect('');
    $('purNote').value = '';
    $('purNoteReq').textContent = '(optional)';
    $('unclearItems').innerHTML = '';
    purPages.reset();
    $('purNoService').classList.toggle('hidden', navigator.onLine);
    setSplit(false);
    renderReading('total');
    setMsg($('purMsg'), '');
    show('screenPurchase');
  }

  /* Items the AI couldn't identify: ask what each one is (required). */
  function renderUnclear() {
    const items = ((pur && pur.ai.receipt && pur.ai.receipt.items) || [])
      .filter(i => i && i.clear === false && i.description);
    pur.unclear = items;
    $('unclearItems').innerHTML = items.map((it, i) =>
      '<div class="unclear"><div class="q">What is "' + esc(it.description) + '"' +
      (it.amount != null && !isNaN(Number(it.amount)) ? ' ($' + Number(it.amount).toFixed(2) + ')' : '') +
      '?</div><input data-unclear="' + i + '" placeholder="e.g. wire cutters" value="' +
      esc(pur.itemNotes[it.description] || '') + '"></div>').join('');
    if (!pur.ai.receipt) $('purNoteReq').textContent = "(add one if any item on the receipt isn't obvious)";
    else $('purNoteReq').textContent = '(optional)';
  }

  function setSplit(on) {
    pur.split = on;
    $('singleCat').classList.toggle('hidden', on);
    $('splitBox').classList.toggle('hidden', !on);
    if (on && !pur.parts.length) {
      pur.parts = [{ amount: '', category: $('purCategory').value, note: '' },
                   { amount: '', category: '', note: '' }];
    }
    if (on) renderParts();
  }

  function renderParts() {
    $('partsList').innerHTML = pur.parts.map((p, i) =>
      '<div class="part" data-part="' + i + '">' +
      '<div class="part-head">Part ' + (i + 1) +
      (pur.parts.length > 2 ? '<button class="change" data-remove="' + i + '">Remove</button>' : '') + '</div>' +
      '<input inputmode="decimal" data-k="amount" placeholder="Amount ($)" value="' + esc(p.amount) + '">' +
      '<select data-k="category">' + categorySelect(p.category) + '</select>' +
      '<input data-k="note" placeholder="Note (what is it?)" value="' + esc(p.note) + '">' +
      '</div>').join('');
    updateSplitLeft();
  }

  function purTotal() {
    const f = pur.fields.total;
    if (f.state === 'confirmed' || f.state === 'manual') {
      const n = Number(f.value);
      return f.value !== '' && !isNaN(n) && n > 0 ? n : null;
    }
    return null;
  }

  function updateSplitLeft() {
    if (!pur || !pur.split) return;
    const el = $('splitLeft');
    const total = purTotal();
    const sum = pur.parts.reduce((a, p) => a + (Number(p.amount) || 0), 0);
    if (total == null) { el.textContent = 'Confirm the receipt total first.'; el.className = 'split-left'; return; }
    const left = Math.round((total - sum) * 100) / 100;
    if (Math.abs(left) < 0.005) { el.textContent = 'Parts add up to $' + total.toFixed(2) + '  ✓'; el.className = 'split-left good'; }
    else if (left > 0) { el.textContent = 'Left to assign: $' + left.toFixed(2); el.className = 'split-left off'; }
    else { el.textContent = 'Parts are $' + (-left).toFixed(2) + ' over the total'; el.className = 'split-left off'; }
  }

  function onPurchaseInput(e) {
    const t = e.target;
    if (t.dataset.unclear != null) {
      const it = pur.unclear[Number(t.dataset.unclear)];
      if (it) pur.itemNotes[it.description] = t.value;
      return;
    }
    const partEl = t.closest('.part');
    if (partEl && t.dataset.k) {
      pur.parts[Number(partEl.dataset.part)][t.dataset.k] = t.dataset.k === 'amount'
        ? t.value.replace(/[$,\s]/g, '') : t.value;
      updateSplitLeft();
    }
    if (t.dataset.act === 'type') updateSplitLeft();
  }

  function onPurchaseClick(e) {
    const t = e.target;
    if (t.dataset.remove != null) {
      pur.parts.splice(Number(t.dataset.remove), 1);
      renderParts();
    }
    if (t.dataset.act) setTimeout(updateSplitLeft, 0);
  }

  /* Purchase receipt pages: Retry / Add page / OK, then read all pages together. */
  let purPages = { reset() {}, pages: [], done: false };   // set up in init() once the page exists
  function purPagesChanged(ps) {
    $('btnPurPhoto').classList.toggle('hidden', ps.pages.length > 0);
    if (!pur) return;
    pur.photos.receipt = ps.pages[0] || null;
    if (!ps.done) { pur.ai.receipt = null; pur.fields.total = newField(); renderReading('total'); $('unclearItems').innerHTML = ''; pur.unclear = []; }
  }
  function purPagesOk(pages) {
    if (!pur) return;
    setMsg($('purMsg'), '');
    readWithAI('receipt', ['total'], pages[0], pages);
  }

  async function submitPurchase() {
    const msg = $('purMsg');
    if (!pur.photos.receipt) return setMsg(msg, 'Take a photo of the receipt.');
    if (!purPages.done) return setMsg(msg, 'Tap OK when all the receipt pages are in.');
    const st = pur.fields.total.state;
    if (st === 'reading') return setMsg(msg, 'Still reading the photo.  One moment…');
    if (st === 'ai') return setMsg(msg, 'Tap Confirm or Incorrect for the total.');
    const total = purTotal();
    if (total == null) return setMsg(msg, 'Enter the receipt total.');

    const missing = pur.unclear.filter(it => !(pur.itemNotes[it.description] || '').trim());
    if (missing.length) return setMsg(msg, 'Tell us what each unclear item is (the yellow boxes).');

    let parts;
    const note = $('purNote').value.trim();
    if (!pur.split) {
      const cat = $('purCategory').value;
      if (!cat) return setMsg(msg, 'Choose a category.');
      parts = [{ amount: total, category: cat, note: '' }];
    } else {
      for (let i = 0; i < pur.parts.length; i++) {
        const p = pur.parts[i];
        if (!(Number(p.amount) > 0)) return setMsg(msg, 'Enter an amount for part ' + (i + 1) + '.');
        if (!p.category) return setMsg(msg, 'Choose a category for part ' + (i + 1) + '.');
      }
      const sum = pur.parts.reduce((a, p) => a + Number(p.amount), 0);
      if (Math.abs(sum - total) > 0.005) return setMsg(msg, 'The parts must add up to the total ($' + total.toFixed(2) + ').');
      parts = pur.parts.map(p => ({ amount: Number(p.amount), category: p.category, note: p.note.trim() }));
    }

    const data = {
      clientId: pur.clientId, capturedAt: pur.capturedAt, total: total,
      receiptPhoto: purPages.pages[0], receiptPages: purPages.pages.slice(), parts: parts, note: note,
      itemNotes: pur.unclear.map(it => ({ description: it.description, note: (pur.itemNotes[it.description] || '').trim() })),
      ai: { receipt: pur.ai.receipt }, enteredOffline: !pur.ai.receipt,
      chargeId: pur.charge ? pur.charge.chargeId : ''
    };
    if (pur.charge) dropMissing(pur.charge.chargeId);
    await saveAndSend('submitPurchase', data, $('btnPurSubmit'), msg, 'purchase receipt');
    pur = null;
  }


  /* =========================================================
   * SFM Management (desktop): Open Items, search, statement import
   * ========================================================= */
  function isMgmt(s) { return s && s.user && (s.user.role === 'Owner' || s.user.role === 'Accountant'); }

  function money(v) {
    return v == null || v === '' ? '' : (Number(v) < 0 ? '-$' : '$') +
      Math.abs(Number(v)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function usDate(d) { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[2] + '/' + m[3] + '/' + m[1] : (d || ''); }
  /* =========================================================
   * Photos on screen (no Google Drive links, no account picker)
   * ========================================================= */
  const viewSets = {};
  let viewSeq = 0;
  // A photo reference is a Drive link or file id; the back end turns it into a smaller copy.
  function photoRefs(r) {
    const out = [];
    const pages = (r.receiptPages && r.receiptPages.length) ? r.receiptPages : (r.receiptPhoto ? [r.receiptPhoto] : []);
    pages.forEach((ref, i) => out.push({ ref: ref, label: pages.length > 1 ? 'Receipt page ' + (i + 1) : 'Receipt', group: 'Receipt' }));
    if (r.odometerPhoto) out.push({ ref: r.odometerPhoto, label: 'Odometer', group: 'Odometer' });
    if (r.dipstickPhoto) out.push({ ref: r.dipstickPhoto, label: 'Dipstick', group: 'Dipstick' });
    return out;
  }
  function links(r) {
    const refs = photoRefs(r);
    if (!refs.length) return '';
    const id = 'v' + (++viewSeq);
    viewSets[id] = refs;
    const groups = [];
    refs.forEach((x, i) => { if (!groups.some(g => g.name === x.group)) groups.push({ name: x.group, start: i, n: refs.filter(y => y.group === x.group).length }); });
    return groups.map(g => '<button class="view-btn" data-view="' + id + '" data-start="' + g.start + '">' + g.name +
      (g.n > 1 ? ' (' + g.n + ' pages)' : '') + '</button>').join('');
  }

  const photoCache = {};
  function getPhoto(ref, size) {
    const k = (size || 'screen') + '|' + ref;
    if (!photoCache[k]) {
      photoCache[k] = (async () => {
        const s = loadSession();
        if (!s) throw new Error('Sign in again.');
        const r = await api('getPhoto', { token: s.token, ref: ref, size: size || 'screen' }, 60000);
        if (!r.ok) throw new Error(r.error === 'LOGGED_OUT' ? 'Sign in again.' : (r.error || 'Could not load the photo.'));
        const pages = r.pages || [{ mime: r.mime, data: r.data }];
        return { pages: pages.map(p => 'data:' + (p.mime || 'image/jpeg') + ';base64,' + p.data), driveUrl: r.driveUrl || '' };
      })();
      photoCache[k].catch(() => { delete photoCache[k]; });
    }
    return photoCache[k];
  }

  const viewer = { list: [], idx: 0 };
  function openViewer(list, start) {
    viewer.list = list; viewer.idx = start || 0;
    $('viewer').classList.remove('hidden');
    viewerShow();
  }
  async function viewerShow() {
    const it = viewer.list[viewer.idx];
    const body = $('viewerBody');
    body.classList.remove('zoomed');
    $('viewerTitle').textContent = it.label || 'Photo';
    $('viewerNav').classList.toggle('hidden', viewer.list.length < 2);
    $('viewerPos').textContent = (viewer.idx + 1) + ' of ' + viewer.list.length;
    $('viewerFull').classList.add('hidden');
    if (it.src) { body.innerHTML = '<img alt="" src="' + it.src + '">'; return; }
    body.innerHTML = '<div class="ov-msg">Loading photo…</div>';
    try {
      const p = await getPhoto(it.ref);
      if (viewer.list[viewer.idx] !== it) return;
      body.innerHTML = p.pages.map(src => '<img alt="" src="' + src + '">').join('');
      const full = p.driveUrl || (/^https?:/.test(it.ref) ? it.ref : '');
      if (full) { $('viewerFull').href = full; $('viewerFull').classList.remove('hidden'); }
    } catch (e) {
      if (viewer.list[viewer.idx] === it) body.innerHTML = '<div class="ov-msg">' + esc(e.message) + '</div>';
    }
  }
  function closeViewer() { $('viewer').classList.add('hidden'); $('viewerBody').innerHTML = ''; }

  /* Small previews inside lists (catch-up, edit, replaced picker) */
  function fillThumb(img, ref) {
    getPhoto(ref, 'thumb').then(p => { img.src = p.pages[0]; }).catch(() => { img.alt = 'Photo unavailable'; });
  }

  /* Cardholder labels: "Jason (9185)" */
  function cardholders() { const s = loadSession(); return (s && s.cardholders) || []; }
  function last4s(c) { return [].concat(c.last4 || [], c.cards || []).map(String).filter(Boolean); }
  function chLabel(name) {
    const c = cardholders().find(x => (x.name || '').toLowerCase() === String(name || '').toLowerCase());
    const l = c ? last4s(c) : [];
    return name + (l.length ? ' (' + l.join(', ') + ')' : '');
  }
  function chByLast4(d) { return cardholders().find(c => last4s(c).indexOf(String(d)) > -1) || null; }
  function fillCardholderSelect(sel, firstLabel, extraNames) {
    const keep = sel.value;
    const names = cardholders().map(c => c.name);
    (extraNames || []).forEach(n => { if (n && names.indexOf(n) < 0) names.push(n); });
    sel.innerHTML = '<option value="">' + firstLabel + '</option>' + names.map(n => {
      const c = cardholders().find(x => x.name === n);
      return '<option value="' + esc(n) + '">' + esc(chLabel(n)) + (c && c.active === false ? ' – inactive' : '') + '</option>';
    }).join('');
    sel.value = keep;
  }

  /* Use a replaced receipt for a charge that still needs one */
  let pickerDone = null;
  async function openPicker(charge, onDone) {
    pickerDone = onDone;
    $('picker').classList.remove('hidden');
    $('pickerHead').innerHTML = 'For ' + esc(chLabel(charge.cardholder || '')) + ' · ' + usDate(charge.date) + ' · ' + esc(charge.merchant || '') +
      ' · <b>' + money(charge.amount) + '</b>';
    $('pickerList').innerHTML = '<p class="sub">Looking in the Replaced folder…</p>';
    setMsg($('pickerMsg'), '');
    const r = await mgmtCall('replacedMatches', { chargeId: charge.chargeId }, $('pickerMsg'));
    if (!r) { $('pickerList').innerHTML = ''; return; }
    if (!r.matches.length) { $('pickerList').innerHTML = '<p class="sub">No replaced receipts for ' + money(charge.amount) + '.</p>'; return; }
    $('pickerList').innerHTML = r.matches.map((m, i) => '<div class="rep"><img data-rep-view="' + i + '" alt="">' +
      '<div class="rep-info"><b>' + esc(m.name) + '</b>' + (m.sameCardholder ? ' <span class="badge yellow">same cardholder</span>' : '') +
      '<div class="sub2">' + (m.replacedOn ? 'Replaced ' + usDate(m.replacedOn) : '') + (m.pages > 1 ? ' · ' + m.pages + ' pages' : '') + '</div></div>' +
      '<button class="primary" data-rep-use="' + i + '">Use this</button></div>').join('');
    $('pickerList').querySelectorAll('img[data-rep-view]').forEach(img => fillThumb(img, r.matches[Number(img.dataset.repView)].ref));
    $('pickerList').onclick = async e => {
      const v = e.target.dataset.repView, u = e.target.dataset.repUse;
      if (v != null) { const m = r.matches[Number(v)]; openViewer([{ ref: m.ref, label: m.name }], 0); }
      if (u != null) {
        const m = r.matches[Number(u)];
        if (!confirm('Attach "' + m.name + '" to the ' + money(charge.amount) + ' charge on ' + usDate(charge.date) + '?')) return;
        e.target.disabled = true; e.target.textContent = 'Attaching…';
        const res = await mgmtCall('useReplaced', { chargeId: charge.chargeId, fileId: m.fileId }, $('pickerMsg'));
        if (!res) { e.target.disabled = false; e.target.textContent = 'Use this'; return; }
        closePicker();
        if (pickerDone) pickerDone(res);
      }
    };
  }
  function closePicker() { $('picker').classList.add('hidden'); }

  async function mgmtCall(action, data, msgEl) {
    const s = loadSession();
    if (!s) { showLogin(); return null; }
    if (!navigator.onLine) { if (msgEl) msgEl.textContent = 'No service.  These screens need a connection.'; return null; }
    try {
      const r = await api(action, Object.assign({ token: s.token }, data || {}), 120000);
      if (r.error === 'LOGGED_OUT') { clearSession(); showLogin('Please sign in again.'); return null; }
      if (!r.ok && msgEl) msgEl.textContent = r.error || 'Something went wrong.';
      return r.ok ? r : null;
    } catch (e) {
      if (msgEl) msgEl.textContent = 'Could not reach the server.  Try again.';
      return null;
    }
  }

  /* ----- To-do list: Missing Receipts / Needs Review ----- */
  let openData = [];
  let openTab = 'missing';

  function itemTab(i) { return i.tab || (i.color === 'red' ? 'missing' : 'review'); }

  async function loadOpenItems() {
    show('screenOpen');
    $('openSummary').textContent = 'Loading…';
    $('openList').innerHTML = '';
    const r = await mgmtCall('openItems', {}, $('openSummary'));
    if (!r) return;
    openData = r.items;
    fillCardholderSelect($('openWho'), 'All cardholders', openData.map(i => i.cardholder));
    renderOpenItems();
  }

  function setOpenTab(t) {
    openTab = t;
    document.querySelectorAll('#screenOpen .tab').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
    renderOpenItems();
  }

  function renderOpenItems() {
    const who = $('openWho').value;
    const nMiss = openData.filter(i => itemTab(i) === 'missing').length, nRev = openData.length - nMiss;
    $('tabMissingN').textContent = nMiss; $('tabReviewN').textContent = nRev;
    $('openSummary').textContent = openTab === 'missing'
      ? 'Card charges with no receipt, and gas entries missing the mileage or odometer photo.'
      : 'Entries to look over: MPG flags, odometer lower than last time, unclear items, late entries, oil checks and category checks.';
    const items = openData.filter(i => itemTab(i) === openTab && (!who || i.cardholder === who));
    const groups = {};
    items.forEach(i => (groups[i.cardholder] = groups[i.cardholder] || []).push(i));
    $('openList').innerHTML = Object.keys(groups).sort().map(name => {
      const g = groups[name];
      return '<details class="person"' + (Object.keys(groups).length === 1 ? ' open' : '') + '><summary>' + esc(chLabel(name)) +
        '<span class="badge ' + (openTab === 'missing' ? 'red' : 'yellow') + '">' + g.length + '</span></summary>' +
        '<div class="results"><table class="grid"><tr><th>Date</th><th>Merchant</th><th class="num">Amount</th><th>' +
        (openTab === 'missing' ? 'What\'s missing' : 'Why') + '</th><th>Photos</th><th></th></tr>' +
        g.map(i => {
          const k = openData.indexOf(i);
          const canReplace = openTab === 'missing' && i.chargeId && !i.receiptId;
          return '<tr class="' + (openTab === 'missing' ? 'red' : 'yellow') + '"><td>' + usDate(i.date) + '</td><td>' + esc(i.merchant) +
            (i.category ? '<div class="sub2">' + esc(i.category) + (i.note ? ' · ' + esc(i.note) : '') + '</div>' : '') +
            '</td><td class="num">' + money(i.amount) + '</td><td>' + esc(i.issue) +
            (i.answer ? '<div class="answer">Their answer: ' + esc(i.answer) + '</div>' : '') + '</td><td>' + links(i) + '</td><td>' +
            '<button class="change" data-ok="' + k + '">Mark OK</button>' +
            (canReplace ? '<br><button class="change" data-replaced="' + k + '">Use a replaced receipt</button>' : '') +
            (i.receiptId ? '<br><button class="change" data-edit="' + esc(i.receiptId) + '">Edit</button>' : '') +
            '</td></tr>';
        }).join('') + '</table></div></details>';
    }).join('') || '<p class="sub">Nothing here.  All clear.</p>';
  }

  async function markReviewed(k, btn) {
    const i = openData[k];
    if (!i) return;
    if (itemTab(i) === 'missing' && i.chargeId && !i.receiptId &&
        !confirm('Mark this charge OK with no receipt?  It will drop off the list.')) return;
    btn.textContent = 'Saving…';
    const r = await mgmtCall('markReviewed', { key: i.key || i.chargeId, chargeId: i.chargeId || '', receiptId: i.receiptId || '', flag: i.flag || '' });
    if (r) { openData.splice(k, 1); renderOpenItems(); }
    else btn.textContent = 'Mark OK';
  }

  function onOpenListClick(e) {
    const t = e.target;
    if (t.dataset.ok != null) markReviewed(Number(t.dataset.ok), t);
    if (t.dataset.replaced != null) {
      const i = openData[Number(t.dataset.replaced)];
      openPicker(i, () => { openData = openData.filter(x => x !== i); renderOpenItems(); });
    }
    if (t.dataset.edit) openEdit(t.dataset.edit, loadOpenItems);
  }

  /* ----- Find a Receipt ----- */
  let lastSearch = null;
  async function doSearch() {
    const q = { amount: $('sAmount').value.replace(/[$,\s]/g, ''), text: $('sText').value.trim(),
                cardholder: $('sWho').value, from: $('sFrom').value, to: $('sTo').value };
    // A card's last four in the search box finds that cardholder's receipts.
    if (/^\d{4}$/.test(q.text)) {
      const c = chByLast4(q.text);
      q.last4 = q.text;
      if (c) { q.cardholder = c.name; q.text = ''; }
    }
    if (!q.amount && !q.text && !q.cardholder && !q.from && !q.to && !q.last4) { $('searchMsg').textContent = 'Enter at least one thing to search for.'; return; }
    lastSearch = q;
    $('searchMsg').textContent = 'Searching…';
    $('searchResults').innerHTML = '';
    const r = await mgmtCall('search', { query: q }, $('searchMsg'));
    if (!r) return;
    searchRows = r.results;
    $('searchMsg').textContent = r.results.length + ' found' + (q.last4 && q.cardholder ? ' for ' + chLabel(q.cardholder) : '') +
      (r.more ? ' (showing the first 300)' : '') + '.';
    if (!r.results.length) return;
    $('searchResults').innerHTML = '<div class="results"><table class="grid"><tr><th>Date</th><th>Cardholder</th><th>Store / merchant</th><th class="num">Amount</th><th>Category · QuickBooks account</th><th>Status</th><th>Photos</th><th></th></tr>' +
      r.results.map((x, k) => {
        const parts = (x.parts || []).map(p => '<div class="sub2">' + esc(p.note || ('Part ' + p.n)) + ': ' + money(p.amount) +
          (p.gallons ? ', ' + p.gallons + ' gal' : '') + ' · ' + esc(p.category) + (p.account ? ' · ' + esc(p.account) : '') + '</div>').join('');
        const extra = x.kind === 'receipt'
          ? (x.gallons ? '<div class="sub2">' + x.gallons + ' gal' + (x.odometer ? ' · odometer ' + Number(x.odometer).toLocaleString() : '') + '</div>' : '') +
            (x.note ? '<div class="sub2">Note: ' + esc(x.note) + '</div>' : '')
          : '';
        const missing = x.kind === 'charge' && x.status === 'Missing receipt';
        const rid = x.receiptId || x.id;
        return '<tr class="' + (missing ? 'red' : '') + '"><td>' + usDate(x.date) + '</td><td>' + esc(chLabel(x.cardholder)) +
          '</td><td>' + esc(x.merchant || '') + extra + '</td><td class="num">' + money(x.total) + '</td><td>' + esc(x.category || '') +
          (x.account ? '<div class="sub2">' + esc(x.account) + '</div>' : '') + parts + '</td><td>' +
          esc(x.kind === 'charge' ? x.status : (x.status === 'OK' ? (x.charges && x.charges.length ? 'Matched' : 'Waiting for statement') : x.status)) +
          '</td><td>' + links(x) + '</td><td>' +
          (x.kind === 'receipt' && rid ? '<button class="secondary small" data-edit="' + esc(rid) + '">Edit</button>' : '') +
          (missing ? '<button class="change" data-replaced="' + k + '">Use a replaced receipt</button>' : '') +
          '</td></tr>';
      }).join('') + '</table></div>';
  }
  let searchRows = [];
  function onSearchClick(e) {
    const t = e.target;
    if (t.dataset.edit) openEdit(t.dataset.edit, () => { show('screenSearch'); doSearch(); });
    if (t.dataset.replaced != null) {
      const x = searchRows[Number(t.dataset.replaced)];
      openPicker({ chargeId: x.chargeId || x.id, cardholder: x.cardholder, date: x.date, merchant: x.merchant, amount: x.total }, () => doSearch());
    }
  }

  /* ----- Edit a saved receipt ----- */
  const ed = { id: null, rec: null, back: null, newPages: null, newOdo: null, parts: [] };
  let editPages = null;

  async function openEdit(receiptId, back, keepMsg) {
    ed.id = receiptId; ed.back = back || goHome; ed.newPages = null; ed.newOdo = null;
    show('screenEdit');
    $('editHead').textContent = 'Loading…';
    $('editPhotos').innerHTML = ''; $('editCharge').innerHTML = ''; $('editCandidates').innerHTML = '';
    if (!keepMsg) setMsg($('editMsg'), '');
    editPages.reset();
    const r = await mgmtCall('getReceipt', { receiptId: receiptId }, $('editHead'));
    if (!r) return;
    const x = ed.rec = r.receipt;
    ed.cars = r.cars || []; ed.categories = r.categories || [];
    $('editHead').innerHTML = esc(chLabel(x.cardholder)) + ' · ' + usDate(x.date) + ' · ' + esc(x.merchant || '') + ' · ' +
      (x.kind === 'Gas' ? 'Gas' : 'Purchase') + (x.catchup ? ' · catch-up entry' : '');
    // photos
    const refs = photoRefs(x);
    $('editPhotos').innerHTML = refs.map((p, i) => '<div class="ph" data-ph="' + i + '"><img alt="" data-ph="' + i + '">' + esc(p.label) + '</div>').join('') ||
      '<p class="sub">No photos.</p>';
    $('editPhotos').querySelectorAll('img[data-ph]').forEach(img => fillThumb(img, refs[Number(img.dataset.ph)].ref));
    $('editPhotos').onclick = e => { const i = e.target.dataset.ph; if (i != null) openViewer(refs, Number(i)); };
    $('btnEditOdoPhoto').classList.toggle('hidden', x.kind !== 'Gas');
    $('btnEditOdoPhoto').textContent = x.odometerPhoto ? 'Replace odometer photo' : 'Add odometer photo';
    // details
    const gasKind = x.kind === 'Gas';
    $('eTotal').value = x.total != null ? Number(x.total).toFixed(2) : '';
    $('eGasFields').classList.toggle('hidden', !gasKind);
    $('eCar').innerHTML = ed.cars.map(c => '<option value="' + esc(c.id) + '">' + esc(c.label) + '</option>').join('') +
      '<option value="' + OTHER + '">Not an SFM vehicle (rental, etc.)</option><option value="">Unknown vehicle</option>';
    $('eCar').value = x.carId ? x.carId : (x.otherCar ? OTHER : '');
    $('eOtherCar').value = x.otherCar || ''; $('eOtherCar').classList.toggle('hidden', $('eCar').value !== OTHER);
    $('eGallons').value = x.gallons != null ? x.gallons : '';
    $('eMileage').value = x.odometer != null ? x.odometer : '';
    $('eNote').value = x.note || '';
    ed.parts = (x.parts || []).map(p => ({ amount: p.amount, category: p.category, note: p.note || '' }));
    if (gasKind) ed.parts = (x.extras || ed.parts.filter(p => !p.gas)).map(p => ({ amount: p.amount, category: p.category, note: p.note || '' }));
    renderEditParts();
    renderEditCharge(r);
  }

  function editCats(sel) {
    const cats = ed.categories.filter(c => !/^gas\b/i.test(c));
    return '<option value="">Choose category…</option>' + cats.map(c => '<option' + (c === sel ? ' selected' : '') + '>' + esc(c) + '</option>').join('');
  }
  function renderEditParts() {
    const gasKind = ed.rec.kind === 'Gas';
    const split = !gasKind && ed.parts.length > 1;
    $('eOtherFields').classList.toggle('hidden', gasKind || split);
    if (!gasKind && !split) $('eCategory').innerHTML = editCats(ed.parts[0] ? ed.parts[0].category : ed.rec.category);
    const show = gasKind ? ed.parts : (split ? ed.parts : []);
    $('eParts').innerHTML = show.map((p, i) => '<div class="extra" data-epart="' + i + '"><div class="part-head">' +
      (gasKind ? 'Something else on this receipt' : 'Part ' + (i + 1)) + ' <button class="change" data-eremove="' + i + '">Remove</button></div>' +
      '<input inputmode="decimal" data-ek="amount" placeholder="Amount ($)" value="' + esc(p.amount) + '">' +
      '<select data-ek="category">' + editCats(p.category) + '</select>' +
      '<input data-ek="note" placeholder="Note" value="' + esc(p.note) + '"></div>').join('');
    $('btnEAddPart').textContent = gasKind ? '+ Something else on this receipt' : (split ? '+ Add a part' : 'Split into parts');
    updateEditLeft();
  }
  function updateEditLeft() {
    const el = $('ePartsLeft');
    const total = Number($('eTotal').value.replace(/[$,\s]/g, '')) || 0;
    const sum = ed.parts.reduce((a, p) => a + (Number(p.amount) || 0), 0);
    if (ed.rec.kind === 'Gas') {
      el.textContent = ed.parts.length ? 'Gas: ' + money(total - sum) + ' + other items: ' + money(sum) : '';
      el.className = 'split-left ' + (total - sum > 0 ? 'good' : 'off');
    } else if (ed.parts.length > 1) {
      const left = Math.round((total - sum) * 100) / 100;
      el.textContent = Math.abs(left) < 0.005 ? 'Parts add up to ' + money(total) + '  ✓' : 'Left to assign: ' + money(left);
      el.className = 'split-left ' + (Math.abs(left) < 0.005 ? 'good' : 'off');
    } else el.textContent = '';
  }
  function onEditInput(e) {
    const t = e.target, row = t.closest('[data-epart]');
    if (row && t.dataset.ek) ed.parts[Number(row.dataset.epart)][t.dataset.ek] = t.dataset.ek === 'amount' ? t.value.replace(/[$,\s]/g, '') : t.value;
    if (t.id === 'eCar') $('eOtherCar').classList.toggle('hidden', t.value !== OTHER);
    updateEditLeft();
  }
  function onEditPartsClick(e) {
    if (e.target.dataset.eremove != null) { ed.parts.splice(Number(e.target.dataset.eremove), 1); if (ed.rec.kind !== 'Gas' && ed.parts.length === 1) ed.parts[0].amount = ''; renderEditParts(); }
  }
  function addEditPart() {
    if (ed.rec.kind !== 'Gas' && ed.parts.length < 2) {
      const cat = $('eCategory').value;
      ed.parts = [{ amount: '', category: cat, note: '' }, { amount: '', category: '', note: '' }];
    } else ed.parts.push({ amount: '', category: '', note: '' });
    renderEditParts();
  }

  function renderEditCharge(r) {
    const x = ed.rec;
    $('editCharge').innerHTML = x.charge
      ? '<div class="cand"><span>Linked to <b>' + usDate(x.charge.date) + '</b> ' + esc(x.charge.merchant) + ' <b>' + money(x.charge.amount) +
        '</b></span><button class="secondary" data-unlink="1">Unlink</button></div>'
      : '<p class="sub">Not linked to a card charge yet.</p>';
    const c = r.candidates || [];
    $('editCandidates').innerHTML = c.length
      ? '<p class="hint">' + (x.charge ? 'Link to a different charge instead:' : 'Charges this could belong to:') + '</p>' +
        c.map(k => '<div class="cand"><span>' + esc(chLabel(k.cardholder)) + ' · ' + usDate(k.date) + ' ' + esc(k.merchant) + ' <b>' + money(k.amount) +
          '</b>' + (k.hasReceipt ? ' <span class="sub2">(has a receipt)</span>' : '') + '</span><button class="secondary" data-link="' + esc(k.chargeId) + '">Link</button></div>').join('')
      : '<p class="hint">No other unmatched charges near this amount.</p>';
  }
  async function editLink(chargeId) {
    setMsg($('editMsg'), 'Saving…', true);
    const r = await mgmtCall('linkReceipt', { receiptId: ed.id, chargeId: chargeId || '' }, $('editMsg'));
    if (!r) return;
    setMsg($('editMsg'), chargeId ? 'Linked.' : 'Unlinked.', true);
    openEdit(ed.id, ed.back, true);
  }
  async function editSave() {
    const x = ed.rec, num = v => v.replace(/[$,\s]/g, '');
    const total = Number(num($('eTotal').value));
    if (!(total > 0)) return setMsg($('editMsg'), 'Enter the amount.');
    const changes = { total: total, note: $('eNote').value.trim() };
    if (x.kind === 'Gas') {
      const car = $('eCar').value;
      if (car === OTHER && !$('eOtherCar').value.trim()) return setMsg($('editMsg'), 'Describe the vehicle.');
      Object.assign(changes, { carId: car && car !== OTHER ? car : '', otherCar: car === OTHER ? $('eOtherCar').value.trim() : '',
        gallons: num($('eGallons').value), odometer: num($('eMileage').value) });
    }
    let parts = ed.parts.map(p => ({ amount: Number(p.amount), category: p.category, note: (p.note || '').trim() }));
    for (let i = 0; i < parts.length; i++) {
      if (!(parts[i].amount > 0)) return setMsg($('editMsg'), 'Enter an amount for ' + (x.kind === 'Gas' ? 'each other item' : 'part ' + (i + 1)) + '.');
      if (!parts[i].category) return setMsg($('editMsg'), 'Choose a category for ' + (x.kind === 'Gas' ? 'each other item' : 'part ' + (i + 1)) + '.');
    }
    const sum = parts.reduce((a, p) => a + p.amount, 0);
    if (x.kind === 'Gas') {
      if (sum >= total && parts.length) return setMsg($('editMsg'), 'The other items add up to more than the amount.');
      changes.extras = parts;
    } else if (parts.length > 1) {
      if (Math.abs(sum - total) > 0.005) return setMsg($('editMsg'), 'The parts must add up to ' + money(total) + '.');
      changes.parts = parts;
    } else {
      if (!$('eCategory').value) return setMsg($('editMsg'), 'Choose a category.');
      changes.parts = [{ amount: total, category: $('eCategory').value, note: '' }];
    }
    if (editPages.pages.length && !editPages.done) return setMsg($('editMsg'), 'Tap OK under the new receipt pages first.');
    const btn = $('btnEditSave'); btn.disabled = true; btn.textContent = 'Saving…';
    const r = await mgmtCall('saveReceipt', { receiptId: ed.id, changes: changes,
      newReceiptPages: editPages.done ? editPages.pages.slice() : null, newOdometerPhoto: ed.newOdo }, $('editMsg'));
    btn.disabled = false; btn.textContent = 'Save changes';
    if (!r) return;
    Object.keys(photoCache).forEach(k => delete photoCache[k]);
    setMsg($('editMsg'), 'Saved.' + (editPages.done || ed.newOdo ? '  The old photo is in the Replaced folder' + (r.replacedName ? ' as "' + r.replacedName + '"' : '') + '.' : ''), true);
    openEdit(ed.id, ed.back, true);
  }
  async function editDelete() {
    if (!confirm('Delete this entry?  Its photos move to the Replaced folder, and the card charge goes back to needing a receipt.')) return;
    const r = await mgmtCall('deleteReceipt', { receiptId: ed.id }, $('editMsg'));
    if (!r) return;
    alert('Deleted.' + (r.replacedName ? '  The photo is in the Replaced folder as "' + r.replacedName + '".' : ''));
    ed.back();
  }

  /* ----- Employee home: Still needed list ----- */
  function longDate(d) {
    const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return d || '';
    return ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(m[2]) - 1] + ' ' + m[3] + ', ' + m[1];
  }

  let showAllMissing = false;

  function renderMissing(s) {
    const el = $('myMissing');
    if (!s || isMgmt(s) || !s.missing) { el.classList.add('hidden'); return; }
    const m = s.missing;
    const items = m.items || [];
    const today = new Date().toISOString().slice(0, 10);
    let html = '';
    if (items.length) {
      const shown = showAllMissing ? items : items.slice(0, 8);
      html += '<div class="mc-line"><b>Still needed (' + m.count + '):</b>  Tap one to enter it.</div>' +
        shown.map(i => '<button class="missing-btn" data-charge="' + esc(i.chargeId) + '"><span><b>' + usDate(i.date) +
          '</b> ' + esc(i.merchant) + ' <b>' + money(i.amount) + '</b><br><span class="k">' + (i.kind === 'Gas' ? 'Gas' : 'Purchase') +
          '</span></span><span class="go">Enter &rsaquo;</span></button>').join('') +
        (items.length > shown.length ? '<button class="change" id="btnMoreMissing">Show all ' + items.length + '</button>' : '') +
        (m.count > items.length ? '<div class="k" style="margin-top:6px">Showing the newest ' + items.length + '.</div>' : '');
    } else if (m.startDate && m.startDate <= today) {
      html += '<div class="mc-line mc-good">Nothing still needed.  Nice work!</div>';
    }
    el.innerHTML = html;
    el.classList.toggle('hidden', !html);
  }

  /* ----- Employee: My Receipt Status (behind a button, red dot when something changes) ----- */
  const SEEN = 'sfm_status_seen';
  function statusSig(c) {
    if (!c) return '';
    return [c.year, (c.misses || []).length, c.freeUsed, c.penaltyPct, (c.warnings || []).length].join('|');
  }
  function hasNews(s) {
    const c = s && s.compliance;
    if (!c) return false;
    const sig = statusSig(c);
    let seen = null;
    try { seen = localStorage.getItem(SEEN + ':' + s.user.name); } catch (e) { /* ignore */ }
    if (seen === null) return (c.misses || []).length > 0 || (c.warnings || []).length > 0 || c.freeUsed > 0 || c.penaltyPct > 0;
    return seen !== sig;
  }
  function renderStatusButton(s) {
    const has = !!(s && !isMgmt(s) && s.compliance);
    $('btnMyStatus').classList.toggle('hidden', !has);
    $('statusDot').classList.toggle('hidden', !has || !hasNews(s));
  }
  function showStatus() {
    const s = loadSession();
    if (!s) return showLogin();
    const c = s.compliance, m = s.missing || {};
    const start = (c && c.countingFrom) || m.startDate;
    const today = new Date().toISOString().slice(0, 10);
    const yr = start && start > today ? start.slice(0, 4) : ((c && c.year) || today.slice(0, 4));
    $('statusTitle').textContent = 'Your ' + yr + ' Receipts';
    let html = '<div class="policy">' + (start ? 'Receipt tracking begins ' + longDate(start) + '.  ' : '') +
      'Gas purchases must be entered at transaction.  Other purchases must be entered same day.  ' +
      'Best practice is to enter all immediately following transaction.</div>';
    if (c && start && start <= today) {
      const left = c.freeTotal - c.freeUsed;
      const what = c.plan === 'Bonus' ? 'Bonus' : 'Raise';
      html += '<div class="mc-line">Missed: <b>' + c.misses.length + '</b> (' + c.freeTotal + ' free per year, ' + left + ' left)</div>';
      html += '<div class="mc-line">' + what + ' impact so far: ' + (c.penaltyPct > 0
        ? '<span class="mc-bad">-' + c.penaltyPct + '%' + (c.penaltyDollars != null ? ' ($' + c.penaltyDollars.toFixed(2) + ')' : '') + '</span>'
        : '<span class="mc-good">none</span>') + '</div>';
      if (c.misses.length) {
        html += '<ul>' + c.misses.map(x => '<li>' + usDate(x.date) + ' ' + esc(x.merchant || '') + ' ' + money(x.amount) + ' · ' +
          (x.free ? 'free miss' : '-' + x.pct + '%') + '</li>').join('') + '</ul>';
      }
    } else if (start) {
      html += '<div class="mc-line mc-good" style="margin-top:8px">Nothing counts yet.  Tracking starts ' + longDate(start) + '.</div>';
    }
    $('statusBody').innerHTML = html;
    try { localStorage.setItem(SEEN + ':' + s.user.name, statusSig(c)); } catch (e) { /* ignore */ }
    show('screenStatus');
  }

  function onMissingClick(e) {
    if (e.target.id === 'btnMoreMissing') { showAllMissing = true; renderMissing(loadSession()); return; }
    const btn = e.target.closest('[data-charge]');
    if (!btn) return;
    const s = loadSession();
    const item = ((s && s.missing && s.missing.items) || []).find(i => i.chargeId === btn.dataset.charge);
    if (!item) return;
    if (item.kind === 'Gas') startGas(item); else startPurchase(item);
  }

  /* Remove an item from the phone's missing list right after it's entered. */
  function dropMissing(chargeId) {
    const s = loadSession();
    if (!s || !s.missing || !chargeId) return;
    const before = s.missing.items.length;
    s.missing.items = s.missing.items.filter(i => i.chargeId !== chargeId);
    if (s.missing.items.length < before) s.missing.count = Math.max(0, s.missing.count - 1);
    saveSession(s);
  }

  /* ----- Compliance: management view ----- */
  async function loadCompliance() {
    show('screenCompliance');
    $('compMsg').textContent = 'Loading…';
    $('compList').innerHTML = '';
    const r = await mgmtCall('compliance', {}, $('compMsg'));
    if (!r) return;
    if (!r.people.length) { $('compMsg').textContent = 'No one has a compliance plan.  Set "Compliance Plan" on the Cardholders tab.'; return; }
    const p0 = r.people[0];
    $('compMsg').textContent = p0.year + ', counting card charges from ' + usDate(p0.countingFrom) +
      ' (Settings → Compliance Start Date).  Gas counts as missed if not entered the same day; other purchases at 30 days, with a warning at 15.  Plan rules are on the Compliance_Plans tab.';
    $('compList').innerHTML = r.people.map(c => {
      const imp = c.penaltyPct > 0 ? '-' + c.penaltyPct + '%' + (c.penaltyDollars != null ? ' ($' + c.penaltyDollars.toFixed(2) + ')' : ' (set Plan Base $ for dollars)') : 'none';
      const rowsHtml = c.misses.map(m => '<tr class="' + (m.free ? '' : 'red') + '"><td>' + usDate(m.date) + '</td><td>' + m.kind +
          '</td><td>' + esc(m.merchant) + '</td><td class="num">' + money(m.amount) + '</td><td>' + (m.free ? 'Free miss' : '-' + m.pct + '%') + '</td></tr>').join('') +
        c.warnings.map(w => '<tr class="yellow"><td>' + usDate(w.date) + '</td><td>Other</td><td>' + esc(w.merchant) + '</td><td class="num">' +
          money(w.amount) + '</td><td>15-day warning' + (w.pct ? ', -' + w.pct + '%' : '') + (w.entered ? ' (entered late)' : '') + '</td></tr>').join('');
      return '<details class="person"><summary>' + esc(c.name) + ' · ' + c.plan +
        (c.base != null ? ' ($' + Number(c.base).toLocaleString() + ')' : '') + ' — missed ' + c.misses.length +
        ', free used ' + c.freeUsed + '/' + c.freeTotal + ', impact ' + imp + '</summary><div class="results">' +
        '<p class="sub" style="padding:6px 8px">' + c.gasCharges + ' gas and ' + c.otherCharges + ' other charges counted · ' +
        c.openCount + ' still without a receipt</p>' +
        (rowsHtml ? '<table class="grid"><tr><th>Date</th><th>Type</th><th>Merchant</th><th class="num">Amount</th><th>Result</th></tr>' + rowsHtml + '</table>'
                  : '<p class="sub" style="padding:6px 8px">No misses.</p>') + '</div></details>';
    }).join('');
  }


  /* ----- Catch-up entry (old receipts, charge by charge) ----- */
  const cu = { items: [], idx: -1, data: null, ai: null, extras: [], jump: false };
  let cuPages = null, cuRepPages = null;

  function cuMonths() {
    const sel = $('cuMonth');
    if (sel.options.length) return;
    const y = new Date().getFullYear();
    sel.add(new Option('All ' + y, ''));
    ['January','February','March','April','May','June','July','August','September','October','November','December']
      .forEach((m, i) => sel.add(new Option(m + ' ' + y, y + '-' + ('0' + (i + 1)).slice(-2))));
  }

  async function openCatchup() {
    cuMonths();
    show('screenCatchup');
    if (!$('cuWho').options.length || $('cuWho').options.length < 2) await cuLoad();
  }

  function cuSetup(r) {
    cu.data = r;
    $('cuCar').innerHTML = r.cars.map(c => '<option value="' + esc(c.id) + '">' + esc(c.label) + '</option>').join('') +
      '<option value="__other">Not an SFM vehicle (rental, etc.)</option><option value="">Unknown vehicle</option>';
    const cats = (r.categories || []).filter(c => !/^gas\b/i.test(c));
    $('cuCategory').innerHTML = cats.map(c => '<option>' + esc(c) + '</option>').join('');
  }

  async function cuLoad() {
    cu.jump = false; $('btnCuJumpClear').classList.add('hidden');
    $('cuProgress').textContent = 'Loading…';
    $('cuCard').classList.add('hidden');
    const r = await mgmtCall('catchupList', { cardholder: $('cuWho').value, month: $('cuMonth').value }, $('cuProgress'));
    if (!r) return;
    const who = $('cuWho').value;
    if ($('cuWho').options.length < 2) {
      const names = (r.cardholders || []).map(c => typeof c === 'string' ? c : c.name);
      fillCardholderSelect($('cuWho'), 'Choose cardholder…', names);
      $('cuWho').value = who;
    }
    cuSetup(r);
    cu.items = r.items;
    if (!who) { $('cuProgress').textContent = 'Choose a cardholder to start.'; return; }
    cu.idx = -1;
    cuNext(1);
    if (cu.idx < 0) { cu.idx = cu.items.length; cuRender(); }
  }

  /* Type an amount to go straight to that charge, done or not. */
  async function cuJump() {
    const amt = Number($('cuJump').value.replace(/[$,\s]/g, ''));
    if (!(amt > 0)) return;
    const here = cu.items.findIndex(x => Math.abs(Number(x.amount) - amt) < 0.005);
    if (here > -1 && !cu.jump) { cu.idx = here; cuRender(); return; }
    $('cuProgress').textContent = 'Looking for ' + money(amt) + '…';
    const r = await mgmtCall('catchupList', { amount: amt }, $('cuProgress'));
    if (!r) return;
    if (!r.items.length) { $('cuProgress').textContent = 'No charge for ' + money(amt) + ' this year.'; return; }
    cuSetup(r);
    cu.items = r.items; cu.jump = true; cu.idx = 0;
    $('btnCuJumpClear').classList.remove('hidden');
    cuRender();
  }

  function cuVisible(i) { return cu.jump || !$('cuOpenOnly').checked || cu.items[i].status === 'Open'; }

  function cuNext(dir) {
    let i = cu.idx;
    do { i += dir; } while (i >= 0 && i < cu.items.length && !cuVisible(i));
    if (i < 0) return;
    cu.idx = i;
    cuRender();
  }

  function cuRender() {
    const done = cu.items.filter(x => x.status !== 'Open').length;
    $('cuProgress').textContent = cu.jump
      ? cu.items.length + ' charge' + (cu.items.length > 1 ? 's' : '') + ' for ' + money(cu.items[0] && cu.items[0].amount) + '.'
      : cu.items.length
        ? done + ' of ' + cu.items.length + ' charges done for ' + chLabel($('cuWho').value) + ($('cuMonth').value ? ' in this month' : ' this year') + '.'
        : 'No charges found.';
    if (cu.idx >= cu.items.length || cu.idx < 0) {
      $('cuCard').classList.add('hidden');
      if (cu.items.length && !cu.jump) $('cuProgress').textContent += '  All done here.  Pick another month or cardholder.';
      return;
    }
    const it = cu.items[cu.idx];
    $('cuCard').classList.remove('hidden');
    cu.ai = null; cu.extras = [];
    cuPages.reset(); cuRepPages.reset();
    $('cuPos').textContent = 'Charge ' + (cu.idx + 1) + ' of ' + cu.items.length + ' · ' + (cu.jump ? chLabel(it.cardholder) + ' · ' : '') + (it.bankCategory || '');
    $('cuCharge').innerHTML = '<b>' + usDate(it.date) + '</b> · ' + esc(it.merchant) + ' · <b>' + money(it.amount) + '</b>' +
      (it.status !== 'Open' ? '<span class="st ' + (it.status === 'Done' ? 'Done' : 'No') + '">' + esc(it.status) + '</span>' : '');
    document.querySelectorAll('input[name=cuKind]').forEach(r => { r.checked = r.value === it.kind; });
    $('cuAi').innerHTML = ''; $('cuMsg').textContent = '';
    $('cuCar').value = (it.defaultCarId != null ? it.defaultCarId : cu.data.defaultCarId) || '';
    $('cuOtherCar').value = ''; $('cuOtherCar').classList.add('hidden');
    $('cuGallons').value = ''; $('cuMileage').value = ''; $('cuNote').value = '';
    $('cuCategory').value = it.guess;
    renderCuExtras();
    cuKindChanged();

    // A charge that already has a receipt: show it, with Replace photo and Undo entry.
    const done1 = it.status === 'Done';
    $('cuExisting').classList.toggle('hidden', !done1);
    $('cuEntry').classList.toggle('hidden', done1);
    if (done1) {
      const refs = photoRefs(it);
      $('cuExistingInfo').innerHTML = '<b>Receipt on file' + (it.receiptKind ? ' (' + (it.receiptKind === 'Gas' ? 'gas' : 'purchase') + ')' : '') + '.</b>' +
        (it.receiptSummary ? '  ' + esc(it.receiptSummary) : '') + '<br>' +
        refs.map((x, i) => '<img alt="" data-cuview="' + i + '">').join('');
      $('cuExistingInfo').querySelectorAll('img[data-cuview]').forEach(img => fillThumb(img, refs[Number(img.dataset.cuview)].ref));
      $('cuExistingInfo').onclick = e => { const i = e.target.dataset.cuview; if (i != null) openViewer(refs, Number(i)); };
      $('btnCuReplace').disabled = !it.receiptId; $('btnCuUndo').disabled = !it.receiptId;
    }
    $('btnCuSave').disabled = done1;
    $('btnCuNone').textContent = it.status === 'No receipt' ? 'Undo "No receipt"' : 'No receipt';
    $('btnCuNone').disabled = done1;
    $('btnCuReplaced').classList.toggle('hidden', it.status !== 'Open');
  }

  function cuKind() { const r = document.querySelector('input[name=cuKind]:checked'); return r ? r.value : 'Other'; }
  function cuKindChanged() {
    $('cuGas').classList.toggle('hidden', cuKind() !== 'Gas');
    $('cuOther').classList.toggle('hidden', cuKind() === 'Gas');
  }

  function cuPagesChanged(ps) {
    $('btnCuPhoto').classList.toggle('hidden', ps.pages.length > 0);
    if (!ps.done) { cu.ai = null; $('cuAi').innerHTML = ''; }
  }

  async function cuRead(pages) {
    $('cuAi').textContent = 'Reading receipt…';
    const it = cu.items[cu.idx];
    const r = await mgmtCall('catchupRead', { image: pages[0], images: pages.length > 1 ? pages : undefined }, $('cuMsg'));
    if (cu.items[cu.idx] !== it) return;
    if (!r || !r.fields) { $('cuAi').textContent = "Couldn't read the receipt.  Fill in what you need."; return; }
    const f = r.fields; cu.ai = f;
    let line = '';
    if (f.total != null) line += Math.abs(Number(f.total) - it.amount) < 0.01
      ? '<span class="ok">Receipt total ' + money(f.total) + ' matches  ✓</span>'
      : '<span class="bad">Receipt shows ' + money(f.total) + ', card charge is ' + money(it.amount) + '</span>';
    if (f.unclearItems && f.unclearItems.length) line += '<br><span class="bad">Unclear item(s): ' + esc(f.unclearItems.join(', ')) + ' — add a note</span>';
    const other = (f.otherItems || []).filter(x => x && x.description && Number(x.amount) > 0);
    if (cuKind() === 'Gas' && other.length) {
      cu.offer = other;
      line += '<div class="offer">Also on this receipt: ' + other.map(x => '<b>' + esc(x.description) + ' ' + money(x.amount) + '</b>').join(', ') +
        '<button class="secondary small" id="btnCuTakeOffer" style="margin-left:8px">Add as something else</button></div>';
    }
    $('cuAi').innerHTML = line || 'Read the receipt, but no total was found.';
    if (f.gallons != null && !$('cuGallons').value) $('cuGallons').value = f.gallons;
    if (f.mileage != null && !$('cuMileage').value) $('cuMileage').value = f.mileage;
    (cuKind() === 'Gas' ? $('cuMileage') : $('cuNote')).focus();
  }

  function renderCuExtras() {
    $('cuExtras').innerHTML = cu.extras.map((x, i) =>
      '<div class="extra" data-cux="' + i + '"><div class="part-head">Something else ' + (cu.extras.length > 1 ? (i + 1) : '') +
      ' <button class="change" data-cux-remove="' + i + '">Remove</button></div>' +
      '<input inputmode="decimal" data-xk="amount" placeholder="Amount ($)" value="' + esc(x.amount) + '">' +
      '<select data-xk="category"><option value="">Choose category…</option>' + Array.from($('cuCategory').options).map(o =>
        '<option' + (o.value === x.category ? ' selected' : '') + '>' + esc(o.value) + '</option>').join('') + '</select>' +
      '<input data-xk="note" placeholder="What is it?" value="' + esc(x.note) + '"></div>').join('');
    const it = cu.items[cu.idx];
    const sum = cu.extras.reduce((a, x) => a + (Number(x.amount) || 0), 0);
    $('cuExtrasSum').textContent = cu.extras.length && it ? 'Gas: ' + money(it.amount - sum) + ' + other items: ' + money(sum) : '';
    $('cuExtrasSum').className = 'split-left ' + (it && it.amount - sum > 0 ? 'good' : 'off');
  }
  function onCuExtrasInput(e) {
    const row = e.target.closest('[data-cux]');
    if (!row || !e.target.dataset.xk) return;
    cu.extras[Number(row.dataset.cux)][e.target.dataset.xk] = e.target.dataset.xk === 'amount' ? e.target.value.replace(/[$,\s]/g, '') : e.target.value;
    const it = cu.items[cu.idx], sum = cu.extras.reduce((a, x) => a + (Number(x.amount) || 0), 0);
    $('cuExtrasSum').textContent = 'Gas: ' + money(it.amount - sum) + ' + other items: ' + money(sum);
    $('cuExtrasSum').className = 'split-left ' + (it.amount - sum > 0 ? 'good' : 'off');
  }

  async function cuSave() {
    const it = cu.items[cu.idx];
    if (!it) return;
    if (!cuPages.pages.length) { $('cuMsg').textContent = 'Add the receipt photo first (or use "No receipt").'; return; }
    if (!cuPages.done) { $('cuMsg').textContent = 'Tap OK when all the receipt pages are in.'; return; }
    const gas = cuKind() === 'Gas';
    const carSel = $('cuCar').value;
    if (gas && carSel === '__other' && !$('cuOtherCar').value.trim()) { $('cuMsg').textContent = 'Describe the vehicle.'; return; }
    const extras = [];
    if (gas) {
      for (const x of cu.extras) {
        if (!(Number(x.amount) > 0) || !x.category) { $('cuMsg').textContent = 'Enter an amount and category for each other item, or remove it.'; return; }
        extras.push({ amount: Number(x.amount), category: x.category, note: (x.note || '').trim() });
      }
      if (extras.reduce((a, x) => a + x.amount, 0) >= it.amount) { $('cuMsg').textContent = 'The other items add up to more than the charge.'; return; }
    }
    const btn = $('btnCuSave');
    btn.disabled = true; btn.textContent = 'Saving…';
    const r = await mgmtCall('catchupSave', { data: {
      chargeId: it.chargeId, kind: gas ? 'Gas' : 'Other', photo: cuPages.pages[0], pages: cuPages.pages.slice(), ai: cu.ai,
      carId: gas && carSel && carSel !== '__other' ? carSel : '', otherCar: gas && carSel === '__other' ? $('cuOtherCar').value.trim() : '',
      gallons: gas ? $('cuGallons').value.replace(/[,\s]/g, '') : '', mileage: gas ? $('cuMileage').value.replace(/[,\s]/g, '') : '',
      extras: extras,
      category: gas ? '' : $('cuCategory').value, note: gas ? '' : $('cuNote').value.trim() } }, $('cuMsg'));
    btn.disabled = false; btn.textContent = 'Save & Next';
    if (!r) return;
    it.status = 'Done'; it.receiptId = r.receiptId || it.receiptId; it.receiptPages = r.receiptPages || it.receiptPages; it.receiptPhoto = r.receiptPhoto || it.receiptPhoto;
    it.receiptKind = gas ? 'Gas' : 'Other';
    cuAfterDone(it);
  }
  function cuAfterDone(it) {
    if (cu.jump) { cuRender(); return; }
    cuNext(1);
    if (cu.idx >= 0 && cu.items[cu.idx] === it) { cu.idx = cu.items.length; cuRender(); }
  }

  async function cuNone() {
    const it = cu.items[cu.idx];
    if (!it) return;
    const undo = it.status === 'No receipt';
    const r = await mgmtCall('catchupNoReceipt', { chargeId: it.chargeId, undo: undo }, $('cuMsg'));
    if (!r) return;
    it.status = undo ? 'Open' : 'No receipt';
    if (undo) cuRender(); else cuAfterDone(it);
  }

  async function cuUndo() {
    const it = cu.items[cu.idx];
    if (!it || !it.receiptId) return;
    if (!confirm('Undo this entry?  The photo moves to the Replaced folder and the charge goes back to needing a receipt.')) return;
    const r = await mgmtCall('deleteReceipt', { receiptId: it.receiptId }, $('cuMsg'));
    if (!r) return;
    Object.assign(it, { status: 'Open', receiptId: '', receiptPhoto: '', receiptPages: null, odometerPhoto: '' });
    cuRender();
    $('cuMsg').className = 'msg ok';
    $('cuMsg').textContent = 'Entry undone.' + (r.replacedName ? '  Old photo saved as "' + r.replacedName + '" in the Replaced folder.' : '');
  }

  async function cuReplaceOk(pages) {
    const it = cu.items[cu.idx];
    if (!it || !it.receiptId) return;
    $('cuMsg').className = 'msg'; $('cuMsg').textContent = 'Saving the new photo…';
    const r = await mgmtCall('saveReceipt', { receiptId: it.receiptId, changes: {}, newReceiptPages: pages }, $('cuMsg'));
    if (!r) return;
    Object.keys(photoCache).forEach(k => delete photoCache[k]);
    if (r.receiptPages) it.receiptPages = r.receiptPages;
    if (r.receiptPhoto) it.receiptPhoto = r.receiptPhoto;
    cuRender();
    $('cuMsg').className = 'msg ok';
    $('cuMsg').textContent = 'Photo replaced.' + (r.replacedName ? '  Old photo saved as "' + r.replacedName + '" in the Replaced folder.' : '') +
      (r.totalOnReceipt != null && Math.abs(r.totalOnReceipt - it.amount) > 0.005 ? '  Note: the new receipt shows ' + money(r.totalOnReceipt) + '.' : '');
  }

  function cuUseReplaced() {
    const it = cu.items[cu.idx];
    if (!it) return;
    openPicker({ chargeId: it.chargeId, cardholder: it.cardholder || $('cuWho').value, date: it.date, merchant: it.merchant, amount: it.amount }, res => {
      Object.assign(it, { status: 'Done', receiptId: res.receiptId || '', receiptPhoto: res.receiptPhoto || '', receiptPages: res.receiptPages || null });
      cuRender();
      $('cuMsg').className = 'msg ok'; $('cuMsg').textContent = 'Replaced receipt attached.';
    });
  }


  /* ----- Vehicles & MPG ----- */
  async function loadVehicles() {
    const sel = $('vehYear');
    if (!sel.options.length) { const y = new Date().getFullYear(); [y, y - 1].forEach(v => sel.add(new Option(String(v), String(v)))); sel.add(new Option('All years', '')); }
    show('screenVehicles');
    $('vehMsg').textContent = 'Loading…'; $('vehList').innerHTML = '';
    const r = await mgmtCall('vehicles', { year: sel.value }, $('vehMsg'));
    if (!r) return;
    $('vehMsg').textContent = 'MPG is figured between fills that have mileage; fills without mileage are covered by the next reading.  ' +
      'Flags: below ' + r.lowPct + '% of expected MPG (more gas than the miles explain) or above ' + r.highPct + '% (a fill may be missing).  ' +
      'Expected MPG is on the Cars tab.';
    $('vehList').innerHTML = r.vehicles.map(v => {
      const oil = v.lastOil ? '<div class="sub2" style="font-weight:400">Last oil check: ' + usDate(v.lastOil.date) +
          (v.lastOil.odometer != null ? ' at ' + Number(v.lastOil.odometer).toLocaleString() + ' miles' : '') + ' ' + links({ dipstickPhoto: v.lastOil.photo }) +
          (v.oilAddedQuarts ? ' · <b>' + v.oilAddedQuarts + ' qt added this year</b>' : '') + '</div>' : '';
      const head = esc(v.label) + (v.driver ? ' · ' + esc(v.driver) : '') + ' — ' + v.fillCount + ' fills, ' + v.gallons + ' gal, ' +
        money(v.spent) + (v.mpg ? ', ' + v.mpg + ' MPG' : '') + (v.expected ? ' (expected ~' + v.expected + ')' : '') +
        (v.flagCount ? '<span class="badge red">' + v.flagCount + ' flag' + (v.flagCount > 1 ? 's' : '') + '</span>' : '') +
        (v.noMileage ? '<span class="badge yellow">' + v.noMileage + ' no mileage</span>' : '') + oil;
      const rows = v.fills.map(f => '<tr class="' + (f.flags.length ? 'red' : (f.odometer == null ? 'yellow' : '')) + '"><td>' + usDate(f.date) +
        '</td><td>' + esc(f.cardholder) + '</td><td class="num">' + (f.gallons != null ? f.gallons : '') + '</td><td class="num">' +
        (f.odometer != null ? Number(f.odometer).toLocaleString() : '') + '</td><td class="num">' + (f.miles != null ? f.miles.toLocaleString() : '') +
        '</td><td class="num">' + (f.mpg != null ? f.mpg : '') + '</td><td>' + esc(f.flags.join('; ') || f.note || '') +
        (f.answer ? '<div class="answer">Their answer: ' + esc(f.answer) + '</div>' : '') +
        (f.oil ? '<div class="sub2">Oil check' + (f.oil.quarts ? ', added ' + f.oil.quarts + ' qt' : '') + (f.oil.flag ? ': ' + esc(f.oil.flag) : '') + '</div>' : '') +
        '</td><td>' + links(f) + '</td></tr>').join('');
      return '<details class="person"' + (v.flagCount ? ' open' : '') + '><summary>' + head + '</summary><div class="results">' +
        (rows ? '<table class="grid"><tr><th>Date</th><th>Driver</th><th class="num">Gallons</th><th class="num">Mileage</th><th class="num">Miles</th><th class="num">MPG</th><th>Notes</th><th>Photos</th></tr>' + rows + '</table>'
              : '<p class="sub" style="padding:6px 8px">No fill-ups yet.</p>') + '</div></details>';
    }).join('');
  }


  /* ----- Year-End Summary ----- */
  let yeData = null;

  async function loadYearEnd() {
    const sel = $('yeYear');
    if (!sel.options.length) { const y = new Date().getFullYear(); [y, y - 1, y + 1].forEach(v => sel.add(new Option(String(v), String(v)))); }
    show('screenYearEnd');
    $('yeMsg').textContent = 'Loading…'; $('yeTable').innerHTML = '';
    const r = await mgmtCall('yearEnd', { year: sel.value }, $('yeMsg'));
    if (!r) return;
    yeData = r;
    ['ct', 'ma', 'ny'].forEach(k => { $('ye' + k.toUpperCase()).value = r.revenue[k] ? r.revenue[k] : ''; });
    const pc = x => (x * 100).toFixed(1) + '%';
    const p1 = r.percents.SFM1, p6 = r.percents.SFM6;
    $('yeMsg').innerHTML = 'Card charges ' + r.year + ': <b>' + money(r.chargeTotal) + '</b> (ties to the imported statements).  ' +
      (p1 ? 'SFM1 split: CT ' + pc(p1.CT) + ', MA ' + pc(p1.MA) + ', NY ' + pc(p1.NY) + '.  SFM6 (trucking) split: CT ' + pc(p6.CT) + ', MA ' + pc(p6.MA) + '.'
          : 'Enter the full-year commission revenue for each state to split the SFM1 and SFM6 accounts.') +
      (r.uncategorizedCount ? '<br><span class="mc-bad">' + r.uncategorizedCount + ' charges (' + money(r.uncategorized) + ') have no receipt or category yet; they\'re listed as Uncategorized.</span>' : '');
    const rows = r.rows.concat(r.uncategorizedCount ? [{ account: 'Uncategorized (no receipt yet)', total: r.uncategorized, uncat: true }] : []);
    $('yeTable').innerHTML = '<div class="results"><table class="grid"><tr><th>QuickBooks account</th><th class="num">Total</th><th class="num">CT</th><th class="num">MA</th><th class="num">NY</th></tr>' +
      rows.map(x => '<tr class="' + (x.uncat ? 'red' : '') + '"><td>' + esc(x.account) + (x.group && !x.split ? ' <span class="sub2">(enter revenue to split)</span>' : '') +
        '</td><td class="num">' + money(x.total) + '</td><td class="num">' + (x.split ? money(x.split.CT) : '') + '</td><td class="num">' +
        (x.split ? money(x.split.MA) : '') + '</td><td class="num">' + (x.split && x.split.NY != null ? money(x.split.NY) : '') + '</td></tr>').join('') +
      '<tr><td><b>Total</b></td><td class="num"><b>' + money(rows.reduce((a, x) => a + x.total, 0)) + '</b></td><td></td><td></td><td></td></tr></table></div>';
  }

  async function saveYearEnd() {
    const v = id => $(id).value.replace(/[$,\s]/g, '');
    $('yeMsg').textContent = 'Saving…';
    const r = await mgmtCall('saveRevenue', { year: $('yeYear').value, ct: v('yeCT'), ma: v('yeMA'), ny: v('yeNY') }, $('yeMsg'));
    if (r) loadYearEnd();
  }

  function yearEndCsv() {
    if (!yeData) return;
    const q = t => '"' + String(t).replace(/"/g, '""') + '"';
    const lines = [['QuickBooks account', 'Total', 'CT', 'MA', 'NY'].map(q).join(',')];
    yeData.rows.forEach(x => lines.push([q(x.account), x.total.toFixed(2), x.split ? x.split.CT.toFixed(2) : '',
      x.split ? x.split.MA.toFixed(2) : '', x.split && x.split.NY != null ? x.split.NY.toFixed(2) : ''].join(',')));
    if (yeData.uncategorizedCount) lines.push([q('Uncategorized (no receipt yet)'), yeData.uncategorized.toFixed(2), '', '', ''].join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' }));
    a.download = 'SFM card expenses ' + yeData.year + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* ----- Import ----- */
  let importRows = null;

  function parseCSV(text) {
    const rows = []; let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = ''; if (row.some(x => x !== '')) rows.push(row); row = [];
      } else field += ch;
    }
    row.push(field); if (row.some(x => x !== '')) rows.push(row);
    return rows;
  }

  function decodeHtml(t) { const el = document.createElement('textarea'); el.innerHTML = t; return el.value; }

  function isoFromUS(d) { const m = String(d).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2) : String(d).trim(); }

  async function onImportFile() {
    const file = $('impFile').files[0];
    $('impResult').textContent = ''; $('btnDoImport').classList.add('hidden'); importRows = null;
    if (!file) return;
    const source = $('impSource').value;
    const table = parseCSV(await file.text());
    const hdr = (table.shift() || []).map(h => h.trim().toLowerCase());
    const col = n => hdr.indexOf(n);
    if (source !== 'Chase' || col('card') === -1 || col('transaction date') === -1 || col('amount') === -1) {
      $('impPreview').textContent = source === 'TD'
        ? 'TD Bank files aren\'t set up yet.  Send one to Claude once the new cards are active.'
        : 'This doesn\'t look like a Chase activity file (no Card / Transaction Date / Amount columns).';
      return;
    }
    const from = $('impFrom').value;
    let skippedOld = 0, payments = 0;
    const cards = {};
    importRows = [];
    table.forEach(f => {
      const r = { card: f[col('card')], txnDate: f[col('transaction date')], postDate: f[col('post date')],
                  desc: decodeHtml(f[col('description')] || ''), bankCategory: f[col('category')] || '',
                  type: f[col('type')] || '', amount: f[col('amount')] };
      if (from && isoFromUS(r.txnDate) < from) { skippedOld++; return; }
      if (!/^(sale|return)$/i.test(r.type)) payments++;
      else cards[r.card] = true;
      importRows.push(r);
    });
    const dates = importRows.map(r => isoFromUS(r.txnDate)).sort();
    $('impPreview').textContent = (importRows.length - payments) + ' charges and returns from ' + usDate(dates[0]) + ' to ' +
      usDate(dates[dates.length - 1]) + ' on cards ' + Object.keys(cards).sort().join(', ') + '.  ' + payments +
      ' payments will be skipped' + (skippedOld ? ', plus ' + skippedOld + ' transactions before ' + usDate(from) : '') + '.';
    $('btnDoImport').classList.remove('hidden');
  }

  async function doImport() {
    if (!importRows) return;
    const btn = $('btnDoImport');
    btn.disabled = true; btn.textContent = 'Importing…';
    $('impResult').className = 'msg';
    const r = await mgmtCall('importCharges', { source: $('impSource').value, rows: importRows }, $('impResult'));
    btn.disabled = false; btn.textContent = 'Import';
    if (!r) return;
    $('impResult').className = 'msg ok';
    $('impResult').textContent = 'Imported ' + r.added + ' new charges (' + r.duplicates + ' were already imported).  ' +
      r.matched + ' matched to submitted receipts.' +
      (r.unknownCards.length ? '  Unknown cards: ' + r.unknownCards.join(', ') + ' (add them on the Cardholders tab, then import again).' : '');
    btn.classList.add('hidden');
  }

  /* =========================================================
   * Signal indicator
   * ========================================================= */
  function updateNet() {
    const n = $('netStatus');
    if (navigator.onLine) { n.textContent = ''; n.className = 'net'; }
    else { n.textContent = 'No service'; n.className = 'net offline'; }
  }

  /* =========================================================
   * Wire up
   * ========================================================= */
  function init() {
    $('btnLogin').addEventListener('click', doLogin);
    $('loginPin').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
    $('lnkLogout').addEventListener('click', e => { e.preventDefault(); doLogout(); });
    $('btnGas').addEventListener('click', startGas);
    $('btnPurchase').addEventListener('click', startPurchase);
    $('screenPurchase').addEventListener('click', onReadingClick);
    $('screenPurchase').addEventListener('input', onReadingInput);
    $('screenPurchase').addEventListener('input', onPurchaseInput);
    $('screenPurchase').addEventListener('click', onPurchaseClick);
    $('btnSplit').addEventListener('click', () => setSplit(true));
    $('btnUnsplit').addEventListener('click', () => { pur.parts = []; setSplit(false); });
    $('btnAddPart').addEventListener('click', () => { pur.parts.push({ amount: '', category: '', note: '' }); renderParts(); });
    $('btnPurSubmit').addEventListener('click', submitPurchase);
    ['screenGas', 'screenPurchase'].forEach(id => {
      const clear = () => setMsg($(id === 'screenGas' ? 'gasMsg' : 'purMsg'), '');
      $(id).addEventListener('input', clear);
      $(id).addEventListener('change', clear);
    });
    document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', goHome));

    $('gasCar').addEventListener('change', () => {
      $('gasOtherWrap').classList.toggle('hidden', $('gasCar').value !== OTHER);
    });
    document.querySelectorAll('[data-photo]').forEach(b =>
      b.addEventListener('click', () => takePhoto(b.dataset.photo)));
    $('cameraInput').addEventListener('change', onPhotoChosen);
    $('screenGas').addEventListener('click', onReadingClick);
    $('screenGas').addEventListener('input', onReadingInput);
    $('btnGasSubmit').addEventListener('click', submitGas);
    $('btnAddPump').addEventListener('click', addPump);
    $('btnOpenItems').addEventListener('click', loadOpenItems);
    $('btnOpenRefresh').addEventListener('click', loadOpenItems);
    $('openWho').addEventListener('change', renderOpenItems);
    document.querySelectorAll('#screenOpen .tab').forEach(b => b.addEventListener('click', () => setOpenTab(b.dataset.tab)));
    $('openList').addEventListener('click', onOpenListClick);
    $('btnSearch').addEventListener('click', () => { fillCardholderSelect($('sWho'), 'Any cardholder'); show('screenSearch'); $('sAmount').focus(); });
    $('btnDoSearch').addEventListener('click', doSearch);
    $('sWho').addEventListener('change', () => { if ($('sWho').value) doSearch(); });
    $('searchResults').addEventListener('click', onSearchClick);
    ['sAmount', 'sText', 'sWho'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); }));
    $('btnImport').addEventListener('click', () => {
      $('impFrom').value = new Date().getFullYear() + '-01-01';
      $('impPreview').textContent = ''; $('impResult').textContent = ''; $('impFile').value = '';
      $('btnDoImport').classList.add('hidden');
      show('screenImport');
    });
    $('impFile').addEventListener('change', onImportFile);
    $('impSource').addEventListener('change', onImportFile);
    $('impFrom').addEventListener('change', onImportFile);
    $('btnDoImport').addEventListener('click', doImport);
    $('btnCompliance').addEventListener('click', loadCompliance);
    $('myMissing').addEventListener('click', onMissingClick);
    $('btnMyStatus').addEventListener('click', showStatus);
    $('btnCatchup').addEventListener('click', openCatchup);
    $('btnVehicles').addEventListener('click', loadVehicles);
    $('btnYearEnd').addEventListener('click', loadYearEnd);
    $('yeYear').addEventListener('change', loadYearEnd);
    $('btnYeSave').addEventListener('click', saveYearEnd);
    $('btnYeCsv').addEventListener('click', yearEndCsv);
    $('btnVehRefresh').addEventListener('click', loadVehicles);
    $('vehYear').addEventListener('change', loadVehicles);
    $('cuWho').addEventListener('change', cuLoad);
    $('cuMonth').addEventListener('change', cuLoad);
    $('cuOpenOnly').addEventListener('change', () => { cu.idx = -1; cuNext(1); if (cu.idx < 0) { cu.idx = cu.items.length; cuRender(); } });
    document.querySelectorAll('input[name=cuKind]').forEach(r => r.addEventListener('change', cuKindChanged));
    $('cuCar').addEventListener('change', () => $('cuOtherCar').classList.toggle('hidden', $('cuCar').value !== '__other'));
    $('btnCuPhoto').addEventListener('click', () => cuPages.start());
    $('btnCuReplace').addEventListener('click', () => { cuRepPages.reset(); cuRepPages.start(); });
    $('btnCuUndo').addEventListener('click', cuUndo);
    $('btnCuReplaced').addEventListener('click', cuUseReplaced);
    $('btnCuJump').addEventListener('click', cuJump);
    $('cuJump').addEventListener('keydown', e => { if (e.key === 'Enter') cuJump(); });
    $('btnCuJumpClear').addEventListener('click', () => { $('cuJump').value = ''; cuLoad(); });
    $('btnCuExtra').addEventListener('click', () => { cu.extras.push({ amount: '', category: '', note: '' }); renderCuExtras(); });
    $('cuExtras').addEventListener('input', onCuExtrasInput);
    $('cuExtras').addEventListener('change', onCuExtrasInput);
    $('cuExtras').addEventListener('click', e => { if (e.target.dataset.cuxRemove != null) { cu.extras.splice(Number(e.target.dataset.cuxRemove), 1); renderCuExtras(); } });
    $('cuAi').addEventListener('click', e => {
      if (e.target.id !== 'btnCuTakeOffer' || !cu.offer) return;
      cu.offer.forEach(x => cu.extras.push({ amount: Number(x.amount).toFixed(2), category: guessCategory(x.description), note: x.description }));
      cu.offer = null; e.target.remove(); renderCuExtras();
    });
    $('btnCuSave').addEventListener('click', cuSave);
    $('btnCuNone').addEventListener('click', cuNone);
    $('btnCuSkip').addEventListener('click', () => { const i = cu.idx; cuNext(1); if (cu.idx === i) { cu.idx = cu.items.length; cuRender(); } });
    $('btnCuPrev').addEventListener('click', () => cuNext(-1));
    ['cuGallons', 'cuMileage', 'cuNote'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') cuSave(); }));
    $('screenGas').addEventListener('click', e => {
      if (e.target.dataset.removePump) removePump(e.target.dataset.removePump);
      if (e.target.dataset.act) setTimeout(updatePumpSum, 0);
    });
    $('screenGas').addEventListener('input', () => setTimeout(() => { updatePumpSum(); updateExtrasSum(); oilState(); }, 0));
    $('screenGas').addEventListener('click', () => setTimeout(() => { updateExtrasSum(); oilState(); }, 0));
    $('gasCar').addEventListener('change', oilState);

    // Gas: something else on this receipt
    $('btnGasExtra').addEventListener('click', () => { gas.extras.push({ amount: '', category: '', note: '' }); renderGasExtras(); });
    const onGasExtra = e => {
      const row = e.target.closest('[data-extra]');
      if (row && e.target.dataset.xk) gas.extras[Number(row.dataset.extra)][e.target.dataset.xk] =
        e.target.dataset.xk === 'amount' ? e.target.value.replace(/[$,\s]/g, '') : e.target.value;
      updateExtrasSum();
    };
    $('gasExtras').addEventListener('input', onGasExtra);
    $('gasExtras').addEventListener('change', onGasExtra);
    $('gasExtras').addEventListener('click', e => { if (e.target.dataset.removeExtra != null) { gas.extras.splice(Number(e.target.dataset.removeExtra), 1); renderGasExtras(); } });
    $('gasExtrasOffer').addEventListener('click', e => {
      const a = e.target.dataset.offer;
      if (!a) return;
      if (a === 'yes' && gas.offer) gas.offer.forEach(x => gas.extras.push({ amount: Number(x.amount).toFixed(2), category: guessCategory(x.description), note: x.description }));
      gas.offer = null; $('gasExtrasOffer').innerHTML = ''; renderGasExtras();
    });
    // Oil
    document.querySelectorAll('input[name=oilAdded]').forEach(r => r.addEventListener('change', () =>
      $('oilQtyWrap').classList.toggle('hidden', r.value !== 'yes' || !r.checked)));
    // Low-mileage question
    document.querySelectorAll('input[name=mcReason]').forEach(r => r.addEventListener('change', mcReasonChanged));
    $('mcSave').addEventListener('click', mcSave);
    $('mcCancel').addEventListener('click', () => { $('mileCheck').classList.add('hidden'); });

    // Purchase pages
    purPages = PageSet('purPages', purPagesOk, purPagesChanged);
    $('btnPurPhoto').addEventListener('click', () => purPages.start());
    // Catch-up pages
    cuPages = PageSet('cuPages', cuRead, cuPagesChanged);
    cuRepPages = PageSet('cuRepPages', cuReplaceOk);
    // Edit screen
    editPages = PageSet('editPages', () => setMsg($('editMsg'), 'New receipt photo ready.  Tap Save changes.', true));
    $('btnEditReceiptPhoto').addEventListener('click', () => { editPages.reset(); editPages.start(); });
    $('btnEditOdoPhoto').addEventListener('click', () => takePhoto(b64 => { ed.newOdo = b64; setMsg($('editMsg'), 'New odometer photo ready.  Tap Save changes.', true); }));
    $('btnEditBack').addEventListener('click', () => ed.back && ed.back());
    $('screenEdit').addEventListener('input', onEditInput);
    $('screenEdit').addEventListener('change', onEditInput);
    $('eParts').addEventListener('click', onEditPartsClick);
    $('btnEAddPart').addEventListener('click', addEditPart);
    $('btnEditSave').addEventListener('click', editSave);
    $('btnEditDelete').addEventListener('click', editDelete);
    $('editCandidates').addEventListener('click', e => { if (e.target.dataset.link) editLink(e.target.dataset.link); });
    $('editCharge').addEventListener('click', e => { if (e.target.dataset.unlink && confirm('Unlink this receipt from the card charge?')) editLink(''); });

    // Photo viewer (anywhere a Receipt / Odometer button appears)
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-view]');
      if (b && viewSets[b.dataset.view]) openViewer(viewSets[b.dataset.view], Number(b.dataset.start) || 0);
    });
    $('viewerClose').addEventListener('click', closeViewer);
    $('viewerPrev').addEventListener('click', () => { viewer.idx = (viewer.idx - 1 + viewer.list.length) % viewer.list.length; viewerShow(); });
    $('viewerNext').addEventListener('click', () => { viewer.idx = (viewer.idx + 1) % viewer.list.length; viewerShow(); });
    $('viewerBody').addEventListener('click', e => { if (e.target.tagName === 'IMG') $('viewerBody').classList.toggle('zoomed'); });
    document.addEventListener('keydown', e => {
      if ($('viewer').classList.contains('hidden')) return;
      if (e.key === 'Escape') closeViewer();
      if (e.key === 'ArrowRight') $('viewerNext').click();
      if (e.key === 'ArrowLeft') $('viewerPrev').click();
    });
    $('pickerClose').addEventListener('click', closePicker);
    $('btnInstall').addEventListener('click', async () => {
      if (!installEvt) return;
      installEvt.prompt();
      try { await installEvt.userChoice; } catch (e) { /* ignore */ }
      installEvt = null;
      renderInstall();
    });

    window.addEventListener('online', () => { updateNet(); refreshData(); flushOutbox(); });
    window.addEventListener('offline', updateNet);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) flushOutbox(); });
    setInterval(flushOutbox, 60000);
    updateNet();

    try { $('loginName').value = localStorage.getItem('sfm_last_name') || ''; } catch (e) { /* ignore */ }

    const s = loadSession();
    if (mustInstall()) renderInstall();
    else if (s) { showHome(s); refreshData(); flushOutbox(); } else { showLogin(); }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => { /* app still works online */ });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
