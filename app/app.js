/* App shell: tabs, rendering, theme, sync status, start-up. */
(function () {
  'use strict';
  const F = window.Finance, S = window.Store, Sync = window.Sync;
  const { html, setHTML, icon, $, $$, toast, openSheet } = window.UI;

  const A = window.AppState;
  const Log = window.Log || { add() {}, header: null };
  // the first lines of what "copy" in the settings puts on the clipboard: which build, which device, how much data, the state of the sync
  // (counts and states only: never a transaction, an amount or the token)
  Log.header = () => {
    const st = Sync.status(), d = S.data;
    return [
      'version: ' + ((window.SEED && window.SEED.version) || '?') + ((window.SEED && window.SEED.commit) ? ' (' + window.SEED.commit + ')' : '') + ', built ' + ((window.SEED && window.SEED.builtAt) || '?'),
      'device: ' + navigator.userAgent.replace(/^Mozilla\/5\.0 /, '').slice(0, 140),
      'screen: ' + innerWidth + 'x' + innerHeight + ', ' + (navigator.onLine === false ? 'offline' : 'online') + ', ' + (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'app' : 'browser'),
      'data: ' + (d ? d.txns.length + ' transactions, ' + S.dirtyCount() + ' files waiting' : 'not loaded'),
      'sync: ' + (Sync.ready() ? 'connected (token and repo set)' : Sync.hasToken() ? 'token set, no repo' : 'not connected') + (st.lastOk ? ', last ok ' + st.lastOk : ', never ok') + (st.error ? ', error: ' + st.error : ''),
    ].join('\n');
  };
  const ALL_TABS = [
    { id: 'home', label: 'סיכום', icon: 'home', title: 'הכנסות והוצאות' },
    { id: 'insights', label: 'תובנות', icon: 'spark', title: 'תובנות' },
    { id: 'tx', label: 'תנועות', icon: 'list', title: 'תנועות' },
    { id: 'recurring', label: 'קבועות', icon: 'repeat', title: 'הוצאות קבועות והלוואות' },
    { id: 'reports', label: 'דוחות', icon: 'chart', title: 'דוחות' },
    { id: 'more', label: 'עוד', icon: 'more', title: 'הגדרות וייבוא' },
  ];

  const tabs = () => ALL_TABS.filter((t) => window.Features.tabs.includes(t.id));    // see features.js: it depends on the dataset's settings, so it is asked each time
  const App = window.App = {};

  App.setTheme = function (mode) {
    try { if (mode === 'auto') localStorage.removeItem('finance.theme.v1'); else localStorage.setItem('finance.theme.v1', mode); } catch (e) { /* private mode */ }
    if (mode === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', mode);
    themeBtn();
    // keep the status bar readable in the Capacitor app
    try {
      const sb = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SystemBars;
      if (sb) sb.setStyle({ style: mode === 'auto' ? 'DEFAULT' : mode === 'dark' ? 'DARK' : 'LIGHT' });
    } catch (e) { /* not in the app */ }
  };
  /** The icon and the title of every theme button: the one in the app bar and the one in each open sheet. */
  function themeBtn() {
    const m = window.UI.themeMode();
    $$('#theme-btn, [data-theme-cycle]').forEach((b) => { setHTML(b, window.UI.themeIcon(m)); b.title = window.UI.themeTitle(m); });
  }
  /** auto -> light -> dark -> auto, from the app bar or from a sheet. The page is drawn again and the open sheet is told ('themechange'),
   * because the charts read their colours when they are drawn. */
  App.cycleTheme = function () {
    const order = ['auto', 'light', 'dark'];
    App.setTheme(order[(order.indexOf(window.UI.themeMode()) + 1) % 3]);
    App.render();
    window.dispatchEvent(new Event('themechange'));
  };

  function statusLine() {
    const el = $('#statusline');
    const st = Sync.status(), n = S.dirtyCount();
    let text = '', warn = false;
    if (!Sync.ready()) { text = 'הנתונים נשמרים במכשיר בלבד. כדי לסנכרן עם מכשיר אחר, הצטרפו עם הזמנה (לשונית עוד).'; warn = true; }
    else if (st.error) { text = 'הסנכרון נכשל: ' + st.error; warn = true; }
    else if (Sync.busy) text = 'מסנכרן…';
    else if (n) text = `${n} שינויים ממתינים לשליחה`;
    else if (st.lastOk) { const m = Math.round((Date.now() - new Date(st.lastOk)) / 60000); text = m < 1 ? 'סונכרן הרגע' : m < 60 ? `סונכרן לפני ${m} דקות` : 'סונכרן ' + new Date(st.lastOk).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }); }
    el.hidden = !text;
    el.textContent = text;
    el.classList.toggle('warn', warn);
  }

  const show = (tab) => {
    A.tab = tabs().some((t) => t.id === tab) ? tab : 'home';                      // a hidden screen falls back to the summary
    Log.add('I', 'screen: ' + A.tab);
    window.scrollTo(0, 0); App.render();
  };
  /** Go to a screen. `opts.push`: it is a drill from the current screen (a button inside a screen, not a tap on the tab bar), so
   * the back button returns to it; a tap on the tab bar starts the trail again. */
  App.go = function (tab, opts) {
    const next = tabs().some((t) => t.id === tab) ? tab : 'home';
    if (opts && opts.push) { if (next !== A.tab) A.nav.push(A.tab); } else A.nav = [];
    show(next);
  };
  /** One step back inside the app, for the Android back button. In this order: close the open sheet (a sheet with levels of its own,
   * the breakdown, goes up a level first), else return from a screen reached by a drill to the one before it, else leave another
   * tab for the main one. Returns true when it did something, false when there is nothing left (the main screen, no sheet): then the
   * caller closes the app. It changes the state directly and never touches the page history, which the WebView does not walk back reliably. */
  App.goBack = function () {
    if (window.UI.backSheet()) return true;
    // a step inside the screen (a view of the trend, a month shown by day, a level of an answer): undone first, and only steps that still apply (see App.pushBack)
    const st = A.backs[A.tab] || [];
    while (st.length) {
      const e = st.pop();
      if (e.active && !e.active()) continue;
      e.undo(); App.render();
      return true;
    }
    if (A.nav.length) { show(A.nav.pop()); return true; }
    if (A.tab !== 'home') { show('home'); return true; }
    return false;
  };

  /** Remember a step inside the current screen (or `tab`'s), so that the device's back button undoes it: `entry.undo()` puts the screen back, `entry.active()` says whether the step
   * still is what the screen shows (a step that was undone some other way is skipped, so a press of the button is never wasted on it). */
  App.pushBack = function (entry, tab) {
    const k = tab || A.tab, st = A.backs[k] || (A.backs[k] = []);
    st.push(entry);
    if (st.length > 40) st.shift();
  };

  let raf = 0;
  App.render = function () {
    cancelAnimationFrame(raf);
    const TABS = tabs();
    const tab = TABS.find((t) => t.id === A.tab) || TABS[0];
    const view = $('#view');
    const y = window.scrollY;
    $('#title').textContent = tab.title;
    $('#subtitle').textContent = '';
    setHTML($('#tabbar'), html`${TABS.map((t) => html`<button type="button" data-tab="${t.id}" ${t.id === A.tab ? 'aria-current="page"' : ''}>${icon(t.icon)}<span>${t.label}</span></button>`)}`);
    setHTML($('#fab'), icon('plus'));
    $('#fab').hidden = !(window.Features.add && ['home', 'tx'].includes(A.tab));
    statusLine();
    try {
      (window.Views[tab.id] || (() => {}))(view);
    } catch (e) {
      console.error(e);
      setHTML(view, html`<div class="card"><h2>משהו השתבש</h2><p class="small">${e.message}</p></div>`);
    }
    const sub = A.tab === 'home' ? '' : '';
    $('#subtitle').textContent = sub;
    if (y) window.scrollTo(0, y);
  };
  // a redraw replaces the screen under the finger: a tap that lands during it is lost, which on the settings tab (redrawn by every sync status change) made the cards and buttons seem dead.
  // So a redraw that nobody asked for waits until the screen has not been touched for a moment.
  let lastTouch = 0, softTimer = 0;
  ['touchstart', 'pointerdown', 'mousedown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { lastTouch = Date.now(); }, true));
  const renderSoon = () => {
    cancelAnimationFrame(raf); clearTimeout(softTimer);
    const wait = lastTouch + 900 - Date.now();
    if (wait > 0) softTimer = setTimeout(renderSoon, wait); else raf = requestAnimationFrame(App.render);
  };

  const WELCOMED = 'finance.welcomed.v1';
  const welcomed = () => { try { return localStorage.getItem(WELCOMED) === '1'; } catch (e) { return false; } };
  const setWelcomed = () => { try { localStorage.setItem(WELCOMED, '1'); } catch (e) { /* private mode */ } };

  /** A new install: no data (nothing of anybody's is inside the app) and no connection yet. Either start on this device, or join with an invitation (it says where the
   * data lives, so nobody has to know a repo, a book or a token). The manager's own way in, with those fields, opens with seven taps on the credit line. */
  function welcome(onReady) {
    A.welcome = true;
    $('#tabbar').innerHTML = ''; $('#fab').hidden = true; $('#statusline').hidden = true;
    $('#title').textContent = 'הכנסות והוצאות';
    const V = window.Views;
    const draw = () => {
      setHTML($('#view'), html`
        <section class="card"><h2>ברוכים הבאים</h2>
          <p>האפליקציה מתחילה ריקה. אפשר להתחיל מיד: להוסיף תנועות ולייבא קבצים מהבנק ומחברת האשראי, והכול נשמר במכשיר.</p>
          <div class="btn-row"><button type="button" class="primary" id="w-local">להתחיל במכשיר הזה</button></div></section>
        <section class="card"><h2>קיבלתם הזמנה?</h2>
          <p class="small" style="margin-top:0">פתחו את הקישור שבהזמנה, סרקו את ה־QR, או הדביקו כאן את הקוד, ולחצו "חיבור".</p>
          <form id="w-form" novalidate>
            <div style="display:flex;gap:8px"><input id="w-inv" type="text" dir="ltr" style="text-align:left;flex:1" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="financetracker:…" aria-label="הזמנה" value="${A.pendingInvite}"><button type="button" id="w-paste">הדבקה</button></div>
            ${A.manager ? html`
              <label class="f" for="w-repo">הריפו</label>
              <input id="w-repo" type="text" dir="ltr" style="text-align:left" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="owner/repo">
              <label class="f" for="w-token">המפתח</label>
              <input id="w-token" type="password" dir="ltr" style="text-align:left" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="github_pat_…">
              ${V.tokenLinks()}
              <label class="f" for="w-key">מפתח הספר (ריק: ספר חדש)</label>
              <input id="w-key" type="text" dir="ltr" style="text-align:left" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="data או k7m2-9qxp-…">
              <details style="margin-top:8px"><summary style="cursor:pointer;min-height:36px;display:flex;align-items:center">הגדרות מתקדמות</summary>
                <label class="f" for="w-branch">ענף (branch)</label><input id="w-branch" type="text" dir="ltr" style="text-align:left" autocomplete="off" autocapitalize="off" placeholder="main"></details>` : ''}
            <p id="w-msg" class="small" role="alert">${A.inviteMsg}</p>
            <div class="btn-row"><button type="submit" class="primary" id="w-join">חיבור</button><button type="button" id="w-qr">סריקת QR</button></div>
            <input id="w-qr-file" type="file" accept="image/*" hidden>
          </form></section>
        <p id="credit">${V.creditText()}</p>`);
      const msg = (t, err) => { const m = $('#w-msg'); m.textContent = t; m.classList.toggle('err', !!err); };
      const val = (id) => ((document.getElementById(id) || {}).value || '').trim();
      const done = (r) => { A.welcome = false; setWelcomed(); toast(V.connectedNote(r), 3600); onReady(); };
      $('#w-local').onclick = () => { A.welcome = false; setWelcomed(); onReady(); };
      $('#w-paste').onclick = async () => { try { const t = await navigator.clipboard.readText(); if (t) $('#w-inv').value = t; } catch (e) { toast('אי אפשר להדביק מכאן: הדביקו בשדה ידנית', 3000); } };
      $('#w-qr').onclick = () => $('#w-qr-file').click();
      $('#w-qr-file').onchange = async (e) => {
        const file = e.target.files && e.target.files[0]; e.target.value = '';
        if (!file) return;
        let text = null;
        try { text = await V.readQr(file); } catch (err) { toast('קריאת התמונה נכשלה'); return; }
        if (!text) { toast('לא נמצא קוד QR בתמונה. נסו תמונה חדה יותר', 3600); return; }
        App.onInviteText(text);
      };
      $('#credit').onclick = () => V.creditTap(draw);
      $('#w-form').onsubmit = async (e) => {
        e.preventDefault();
        const go = $('#w-join'); go.disabled = true; msg('', false);
        try {
          const plan = V.planConnect(val('w-inv'), A.manager ? { repo: val('w-repo'), token: val('w-token'), key: val('w-key'), branch: val('w-branch') } : {});
          const r = await V.connectWith(plan);
          if (!r) { go.disabled = false; return; }
          done(r);
        } catch (err) { msg(err.message || 'החיבור נכשל', true); go.disabled = false; }
      };
    };
    App._welcomeDraw = draw;
    draw();
  }

  /** An invitation arrived (its link was opened, a QR code was scanned or read from a photo, or the text was pasted somewhere): **it only fills the invitation field** and says what
   * came; the person presses "חיבור". Nothing is connected, and no token is stored, by itself. */
  App.onInviteText = function (text) {
    const Inv = window.Invite, code = Inv.parseCode(text);
    const m = /financetracker:\/\/join\?code=([A-Za-z0-9_-]+)|financetracker:([A-Za-z0-9_-]+)/.exec(String(text || ''));
    if (!code || !m) { toast(Inv.looksLikeCode(text) ? 'ההזמנה לא שלמה. נסו שוב מהקישור המקורי' : 'זה לא נראה כמו הזמנה להכנסות והוצאות', 3400); return false; }
    A.pendingInvite = Inv.CODE_PREFIX + (m[1] || m[2]);
    A.openCard = 'book';
    const c = Sync.cfg(), known = code.token || (c.token && `${c.owner}/${c.repo}` === code.repo) || A.manager;
    A.inviteMsg = `התקבלה הזמנה${code.key === null ? ' לספר חדש' : ''}${code.token ? ' (כולל גישה)' : ''}. ${known ? 'לחצו "חיבור".' : 'היא לא כוללת גישה לריפו: בקשו מבעל הספר הזמנה שכוללת אותה.'}`;
    Log.add('I', 'invite: received (' + (code.key === null ? 'new book' : 'a book') + (code.token ? ', with access' : '') + ')');
    if (A.welcome && App._welcomeDraw) App._welcomeDraw();
    else if (A.tab === 'more') App.render();
    else App.go('more', { push: true });
    setTimeout(() => { const card = document.getElementById('card-book'); if (card) card.scrollIntoView({ block: 'start' }); }, 120);
    return true;
  };

  let booted = false;
  function boot() {
    if (booted) return;
    booted = true;
    S.onChange(renderSoon);
    Sync.onChange(() => { statusLine(); if (A.tab === 'more') renderSoon(); });
    S.onSaveError = (e) => { Log.add('E', 'save to the device failed: ' + ((e && e.name) || 'error')); toast('אין מקום לשמור במכשיר. ייצא גיבוי.', 5000); };
    App.render();

    // pull on start and when the app comes back after a while
    let hiddenAt = 0;
    if (Sync.ready()) setTimeout(() => Sync.run({ quiet: true }), 300);
    // what was just typed is written to the device at once when the app goes to the background or closes (the write is otherwise
    // delayed by a quarter of a second; without a connection the device is the only place the data lives)
    window.addEventListener('pagehide', () => S.persistNow());
    window.addEventListener('offline', () => Log.add('W', 'the device went offline'));
    window.addEventListener('online', () => Log.add('I', 'the device is back online'));
    document.addEventListener('visibilitychange', () => {
      Log.add('I', document.hidden ? 'app went to the background' : 'app is back' + (hiddenAt ? ' after ' + Math.round((Date.now() - hiddenAt) / 1000) + ' s' : ''));
      if (document.hidden) { hiddenAt = Date.now(); S.persistNow(); }
      else if (Sync.ready() && Date.now() - hiddenAt > 5 * 60000) Sync.run({ quiet: true });
    });
    window.addEventListener('online', () => { if (S.dirtyCount()) Sync.schedulePush(); });
  }

  function init() {
    Log.add('I', 'start: ' + ((window.SEED && window.SEED.builtAt) || '?'));
    themeBtn();
    $('#tabbar').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) App.go(b.dataset.tab); });
    // a light vibration on the buttons that matter: the tabs, the theme, confirming a category, neutralising a row, the "+" (the sync button does its own)
    document.addEventListener('click', (e) => { if (e.target.closest('#tabbar [data-tab], [data-theme-cycle], [data-recat-ok], [data-neutral], #fab')) window.UI.buzz('tap'); }, true);
    $('#fab').addEventListener('click', () => window.Views.openTxEditor(null));
    $('#theme-btn').addEventListener('click', () => App.cycleTheme());
    // 'auto' follows the phone: when the phone changes between light and dark, the page and the open sheet follow
    try {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const follow = () => { if (window.UI.themeMode() === 'auto') { App.render(); window.dispatchEvent(new Event('themechange')); } };
      if (mq.addEventListener) mq.addEventListener('change', follow); else if (mq.addListener) mq.addListener(follow);
    } catch (e) { /* no matchMedia */ }
    $('#statusline').addEventListener('click', () => App.go('more', { push: true }));

    // the Android back button (only inside the Capacitor app: the plugin is not there in a browser)
    // when there is nothing left to go back to, the first press says so, and a second one within a few seconds leaves the app
    const capApp = window.UI.plugin('App');
    let exitArmed = 0;
    if (capApp && capApp.addListener) capApp.addListener('backButton', () => {
      if (App.goBack()) { exitArmed = 0; return; }
      if (Date.now() - exitArmed < 3000) { exitArmed = 0; capApp.exitApp(); return; }
      exitArmed = Date.now();
      toast('לחיצה נוספת על חזרה תצא מהאפליקציה', 2800);
    });

    // an invitation link opened the app (appUrlOpen: the app was running; getLaunchUrl: it was started by the link): it fills the invitation field, nothing more
    if (capApp && capApp.addListener) capApp.addListener('appUrlOpen', (d) => { if (d && d.url) App.onInviteText(d.url); });
    if (capApp && capApp.getLaunchUrl) Promise.resolve(capApp.getLaunchUrl()).then((r) => { if (r && r.url) setTimeout(() => App.onInviteText(r.url), 0); }).catch(() => {});
    // the web version: the invitation page opens the app with the code after the # (`app/#financetracker:...`); it fills the field like a link does, and the address is cleaned (the code can hold a token)
    if (/financetracker:[A-Za-z0-9_-]{8,}/.test(decodeURIComponent(location.hash || ''))) {
      const fromHash = decodeURIComponent(location.hash);
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* the code stays in the address, which only matters on this device */ }
      setTimeout(() => App.onInviteText(fromHash), 0);
    }
    // the app's own version (versionName 1.0.<build>), for the credit line
    if (capApp && capApp.getInfo) Promise.resolve(capApp.getInfo()).then((i) => { if (i && i.version) { A.appVersion = i.version; const el = document.getElementById('credit'); if (el) el.textContent = window.Views.creditText(); } }).catch(() => {});
    F.setOptions({ countNoise: !!window.UI.pref('countNoise') });
    try { S.load(); } catch (e) { setHTML($('#view'), html`<section class="card"><h2>משהו השתבש</h2><p class="small">${e.message}</p></section>`); return; }
    if (!S.data.txns.length && !Sync.ready() && !welcomed()) { welcome(boot); return; }          // a new install: start empty, or connect
    boot();
  }

  // the web version (not the Capacitor app) works offline through a small service worker
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* works without it, just not offline */ });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
