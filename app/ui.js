/* Small UI helpers: escaped templates, icons, sheets, toast. Exposed as window.UI. */
(function () {
  'use strict';
  const F = window.Finance;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const raw = (s) => ({ __raw: String(s) });
  const isRaw = (v) => v && typeof v === 'object' && '__raw' in v;
  /** Tagged template: every interpolation is escaped unless it is raw() or html``. Returns a raw string wrapper. */
  function html(strings) {
    let out = strings[0];
    for (let i = 1; i < arguments.length; i++) {
      const v = arguments[i];
      const part = Array.isArray(v) ? v.map((x) => (isRaw(x) ? x.__raw : esc(x))).join('') : isRaw(v) ? v.__raw : esc(v);
      out += part + strings[i];
    }
    return raw(out);
  }
  // A value that carries a sign is coloured wherever it is shown: negative red, positive green (the classes of .pos / .neg). A leaf element
  // whose whole text is a signed number, with or without ₪ or %, gets the class; unsigned amounts (totals of income or expenses) stay as they are.
  const SIGNED = /^[\u200e\u200f\s]*([+\-−–])[\u200e\u200f\s]*\d[\d,]*(\.\d+)?\s*(₪|%)?[\u200e\u200f\s]*$/;
  function tone(root) {
    root.querySelectorAll('*').forEach((el) => {
      if (el.children.length || /^(OPTION|INPUT|TEXTAREA|SCRIPT|STYLE|CANVAS|TITLE)$/.test(el.tagName) || el.classList.contains('pos') || el.classList.contains('neg')) return;
      const m = SIGNED.exec(el.textContent);
      if (m) el.classList.add(m[1] === '+' ? 'pos' : 'neg');
    });
  }
  const setHTML = (el, h) => { el.innerHTML = isRaw(h) ? h.__raw : esc(h); tone(el); };

  const P = {
    home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
    repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
    more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>',
    auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
    chevR: '<path d="M9 6l6 6-6 6"/>', chevL: '<path d="M15 6l-6 6 6 6"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 20h16"/>',
    download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
    sync: '<path d="M21 12a9 9 0 0 1-15.5 6.2M3 12A9 9 0 0 1 18.5 5.8"/><path d="M18 2v4h-4M6 22v-4h4"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    eyeoff: '<path d="M17.9 17.9A10.1 10.1 0 0 1 12 20c-7 0-11-8-11-8a18.5 18.5 0 0 1 5.1-5.9M9.9 4.2A9.1 9.1 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.2 3.2m-6.7-1.1a3 3 0 1 1-4.2-4.2"/><path d="M1 1l22 22"/>',
    refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
    bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    spark: '<path d="M10 3l1.9 5.6L17.5 10.5l-5.6 1.9L10 18l-1.9-5.6L2.5 10.5l5.6-1.9z"/><path d="M19 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
  };
  const icon = (n, cls) => raw(`<svg class="ic ${cls || ''}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ''}</svg>`);

  /** The small button that hides one row of a ranked list or one slice of a doughnut for a while (only the view; see Charts.hiddenRow).
   * `attr` names the data attribute the view listens for, e.g. 'data-hrow'. */
  const hideBtn = (attr, key) => raw(`<button type="button" class="hbtn" ${attr}="${esc(key)}" aria-label="הסתר מהתצוגה" title="הסתר מהתצוגה">${icon('eyeoff').__raw}</button>`);

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  // ---------------------------------------------------------------- toast
  let toastTimer;
  function toast(msg, ms) {
    if (window.Log) window.Log.add('I', 'toast: ' + msg);
    const el = $('#toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2600);
  }

  // ---------------------------------------------------------------- haptics
  /** A short vibration so that a press is felt: 'tap' (light), 'ok' (done), 'error' (failed). The native Haptics plugin on the phone,
   * the browser's vibrate where there is one, nothing otherwise; never throws. */
  function buzz(kind) {
    try {
      const H = plugin('Haptics');
      if (H) {
        if (kind === 'ok') H.notification({ type: 'SUCCESS' }); else if (kind === 'error') H.notification({ type: 'ERROR' }); else H.impact({ style: 'LIGHT' });
        return;
      }
      if (navigator.vibrate) navigator.vibrate(kind === 'error' ? [40, 60, 40] : kind === 'ok' ? [25, 40, 25] : 12);
    } catch (e) { /* no haptics here */ }
  }

  // ---------------------------------------------------------------- sheet
  let current = null;
  function closeSheet() {
    if (!current) return;
    const { root, onClose } = current;
    current = null;
    root.remove();
    document.body.style.overflow = '';
    if (onClose) onClose();
  }
  /** The display mode the person chose ('auto' follows the phone) and its icon: the theme button is in the app bar and in every sheet. */
  const themeMode = () => { try { return localStorage.getItem('finance.theme.v1') || 'auto'; } catch (e) { return 'auto'; } };
  const themeIcon = (m) => icon(m === 'dark' ? 'moon' : m === 'light' ? 'sun' : 'auto');
  const themeTitle = (m) => 'מצב תצוגה: ' + (m === 'auto' ? 'אוטומטי' : m === 'dark' ? 'כהה' : 'בהיר') + ' (לחיצה מחליפה)';

  /** Open a bottom sheet. content: html``; mount(el, close) wires events. */
  function openSheet(content, mount, onClose) {
    closeSheet();
    const root = document.createElement('div');
    root.innerHTML = '<div class="scrim" data-close></div><section class="sheet" role="dialog" aria-modal="true"></section>';
    const sheet = $('.sheet', root);
    setHTML(sheet, content);
    // the display mode can be changed from a sheet too (light / dark / auto), not only from the app bar behind it
    const m = themeMode();
    sheet.insertAdjacentHTML('afterbegin', `<button type="button" class="iconbtn sheet-theme" data-theme-cycle aria-label="מצב תצוגה" title="${themeTitle(m)}">${themeIcon(m).__raw}</button>`);
    $('#overlay').appendChild(root);
    document.body.style.overflow = 'hidden';
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-theme-cycle]')) { if (window.App && window.App.cycleTheme) window.App.cycleTheme(); return; }
      if (e.target.closest('[data-close]')) closeSheet();
    });
    current = { root, onClose, back: null };
    if (mount) mount(sheet, closeSheet);
    const first = $('input:not([type=hidden]), select, textarea', sheet);
    if (first && !('ontouchstart' in window)) first.focus();
    return sheet;
  }
  /** A sheet that has levels of its own (the breakdown) registers, from its `mount`, a function that goes up one level and returns
   * true, or returns false when it is already at its top. */
  const onSheetBack = (fn) => { if (current) current.back = fn; };
  /** One step back inside the open sheet: up a level if it has one, else close it. false when there is no sheet. The back button,
   * Escape and the sheets' own back buttons all come here. */
  function backSheet() {
    if (!current) return false;
    if (current.back && current.back()) return true;
    closeSheet();
    return true;
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') backSheet(); });

  // ---------------------------------------------------------------- misc
  function money(n, o) { return F.fmtMoney(n, o); }
  /** Number with a LTR isolate so digits stay in order inside RTL text. */
  const num = (n, o) => html`<span class="num">${money(n, o)}</span>`;
  const signed = (n, o) => html`<span class="num ${n > 0 ? 'pos' : n < 0 ? 'neg' : ''}">${money(n, Object.assign({ plus: true }, o || {}))}</span>`;
  function dateLabel(d) {
    const [y, m, dd] = d.split('-').map(Number);
    const wd = ['יום א׳', 'יום ב׳', 'יום ג׳', 'יום ד׳', 'יום ה׳', 'יום ו׳', 'שבת'][new Date(Date.UTC(y, m - 1, dd)).getUTCDay()];
    return `${wd}, ${dd}/${String(m).padStart(2, '0')}/${y}`;
  }
  const shortDate = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
  /** A native Capacitor plugin by name, or null (a browser, or the plugin is not in the app). **There is no bundler, so a native plugin is not on `Capacitor.Plugins`
   *  until `Capacitor.registerPlugin(name)` has been called**: it is called here, once per name. */
  const pluginCache = {};
  function plugin(name) {
    if (name in pluginCache) return pluginCache[name];
    const C = window.Capacitor;
    let p = null;
    if (C) {
      try { p = (C.Plugins && C.Plugins[name]) || (C.registerPlugin && C.isNativePlatform && C.isNativePlatform() ? C.registerPlugin(name) : null) || null; } catch (e) { p = null; }
    }
    if (p || !C) pluginCache[name] = p;                 // (not remembered while Capacitor is not there yet)
    return p;
  }
  /** Save a text file: share sheet inside the Capacitor app, a normal download in a browser. */
  async function download(name, text, type) {
    const fs = plugin('Filesystem'), sh = plugin('Share');
    if (fs && sh && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
      const r = await fs.writeFile({ path: name, data: '\ufeff' + text, directory: 'CACHE', encoding: 'utf8' });
      await sh.share({ title: name, url: r.uri, dialogTitle: 'ייצוא נתונים' });
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: type || 'text/csv;charset=utf-8' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /** Per-device preferences (never synced to git): pref('k') reads, pref('k', v) writes. */
  function pref(k, v) {
    try {
      const o = JSON.parse(localStorage.getItem('finance.prefs.v1') || '{}');
      if (arguments.length < 2) return o[k];
      o[k] = v; localStorage.setItem('finance.prefs.v1', JSON.stringify(o));
    } catch (e) { /* private mode */ }
    return v;
  }

  // ---------------------------------------------------------------- sorting a list
  // Ranked lists (merchants, categories, payment methods) are sorted by amount, largest first, or by name; transaction lists by date,
  // amount or name. The choice is kept per device.
  const collator = new Intl.Collator('he', { numeric: true, sensitivity: 'base' });
  const collate = (a, b) => collator.compare(String(a), String(b));
  const rankSort = () => (pref('rankSort') === 'name' ? 'name' : 'amount');
  const txSort = () => (pref('txSort') === 'amount' || pref('txSort') === 'name' ? pref('txSort') : 'date');
  const RANK_SORTS = [['amount', 'לפי סכום'], ['name', 'לפי שם']];
  const TX_SORTS = [['date', 'לפי תאריך'], ['amount', 'לפי סכום'], ['name', 'לפי שם']];
  /** A small switch for the order of a list: `attr` is the data attribute the view listens for (its value is the key), `cur` the chosen key. */
  const sortToggle = (attr, cur, opts) => html`<div class="toggle sorter" role="group" aria-label="מיון" style="margin:0 0 8px"><span class="small" style="padding:0 8px;align-self:center">מיון</span>${opts.map(([k, l]) => html`<button type="button" ${raw(attr + '="' + k + '"')} aria-pressed="${cur === k}">${l}</button>`)}</div>`;
  /** Transactions in the chosen order (a copy): newest first, largest first, or by description. */
  const sortTx = (rows) => rows.slice().sort(txSort() === 'amount' ? (a, b) => Math.abs(+b.amount) - Math.abs(+a.amount) || (a.date < b.date ? 1 : -1)
    : txSort() === 'name' ? (a, b) => collate(a.description || '', b.description || '') || (a.date < b.date ? 1 : -1)
    : (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  // shared view state; created here because every view file reads it when it loads
  window.AppState = window.AppState || { tab: 'home', month: null, tx: null, rep: null, trendMonths: 12, fold: {}, nav: [], backs: {}, manager: false, pendingInvite: '', inviteMsg: '', openCard: '' };

  window.UI = { esc, raw, html, setHTML, icon, hideBtn, collate, rankSort, txSort, RANK_SORTS, TX_SORTS, sortToggle, sortTx, themeMode, themeIcon, themeTitle, $, $$, toast, openSheet, closeSheet, onSheetBack, backSheet, sheetOpen: () => !!current, pref, plugin, buzz, money, num, signed, dateLabel, shortDate, download };
})();
