/* More: connecting to a book (an invitation; the repo, the token and the book's key only in the manager mode), sending invitations, bank/credit file import, backup, display. Cards fold, one open at a time. */
(function () {
  'use strict';
  const F = window.Finance, S = window.Store, A = window.AppState, I = window.FinanceImport, Sync = window.Sync;
  const { html, raw, setHTML, icon, $, $$, num, money, openSheet, closeSheet, toast, download, pref } = window.UI;
  window.Views = window.Views || {};

  // ------------------------------------------------------------------ connecting: books, keys and invitations
  // Whoever only reads and writes the data sees one field for an invitation. The repository, the token, the book's key, sending invitations, the log and
  // disconnecting belong to the manager mode (seven taps in a row on the credit line; it is never saved, and it is a tidy-up, not a lock).
  const Inv = window.Invite;
  const plugin = window.UI.plugin;
  const LOGI = (m) => { if (window.Log) window.Log.add('I', m); };           // never the code or the token: a code holds the token

  const creditText = () => `הכנסות והוצאות · ${A.appVersion ? 'גרסה ' + A.appVersion : 'גרסת דפדפן'} · י.א.ב${A.manager ? ' · מצב מנהל' : ''}`;
  Views.creditText = creditText;
  /** Seven taps in a row, each within 1.5 s of the one before, toggle the manager mode; from the fourth a toast counts down. `onChange` redraws the screen. */
  Views.creditTap = function (onChange) {
    const now = Date.now(), last = A.vTaps && A.vTaps.length ? A.vTaps[A.vTaps.length - 1] : 0;
    A.vTaps = (now - last < 1500 ? A.vTaps : []).concat(now);
    const left = 7 - A.vTaps.length;
    if (left <= 0) { A.vTaps = []; A.manager = !A.manager; toast(A.manager ? 'מצב מנהל פועל, עד שסוגרים את האפליקציה' : 'מצב מנהל כבוי'); if (onChange) onChange(); }
    else if (left <= 3) toast(left === 1 ? 'עוד לחיצה אחת' : `עוד ${left} לחיצות`, 900);
  };

  /** GitHub's "new fine-grained token" link and the classic one (for a person the repository does not belong to). Links only: no steps. */
  Views.tokenLinks = () => html`<div class="linkrow"><a id="token-link" href="${Sync.tokenUrl('write')}" target="_blank" rel="noopener">יצירת מפתח גישה ב-GitHub</a><a id="token-classic" href="${Sync.classicTokenUrl()}" target="_blank" rel="noopener">למי שהריפו לא שלו: מפתח קלאסי</a></div>`;

  /** What the connection form asks for: { repo, token, key (null = a new book), branch }, from the invitation text and, in the manager mode, the fields
   *  (`f`: repo, token, key, branch). Throws an Error with the reason in Hebrew. */
  Views.planConnect = function (text, f) {
    text = String(text == null ? '' : text).trim(); f = f || {};
    const mgr = !!A.manager, bad = (m) => new Error(m);
    const code = text ? Inv.parseCode(text) : null;
    const bareKey = !code && text ? Inv.parseKey(text) : null;
    if (text && !code && !bareKey) throw bad(Inv.looksLikeCode(text) ? 'ההזמנה לא שלמה. הדביקו אותה כולה, בדיוק כפי שהתקבלה' : 'לא זיהיתי הזמנה. הדביקו אותה בדיוק כפי שהתקבלה');
    if (bareKey && !mgr) throw bad('מפתח בלבד לא מספיק: צריך הזמנה שמכילה גם את הריפו והגישה. בקשו מבעל הספר לשלוח הזמנה');
    if (!text && !mgr) throw bad('כדי להתחבר צריך הזמנה. בקשו מבעל הספר לשלוח לכם אחת');
    let repo = code ? code.repo : '', key = code ? code.key : bareKey, branch = code ? code.branch : '', token = code ? code.token : '';
    const val = (k) => String(f[k] || '').trim();
    if (mgr) {                                                                  // the fields fill in what the invitation does not say
      repo = repo || val('repo'); token = token || val('token'); branch = branch || val('branch');
      if (!text) {
        const k = val('key');
        key = k ? Inv.parseKey(k) : null;                                        // empty: a new book
        if (k && !key) throw bad('מפתח הספר לא תקין: 24 תווים בקבוצות של ארבעה, או המילה data לספר הישן');
      }
    }
    if (!Inv.parseRepo(repo)) throw bad(mgr ? 'חסר שם ריפו (owner/name)' : 'ההזמנה לא תקינה: בקשו הזמנה חדשה');
    if (branch && !Inv.validBranch(branch)) throw bad('שם הענף לא תקין');
    const c = Sync.cfg();
    if (!token && c.token && `${c.owner}/${c.repo}` === Inv.parseRepo(repo)) token = c.token;   // the same repository: the key this device already has
    if (!token) throw bad(code && !mgr ? 'ההזמנה לא כוללת גישה לריפו. בקשו מבעל הספר הזמנה שכוללת אותה' : code ? 'ההזמנה לא כוללת מפתח גישה. הדביקו אותו בשדה "המפתח"' : 'הדביקו את מפתח הגישה');
    return { repo: Inv.parseRepo(repo), token, key: key || null, branch };
  };
  /** Connect with a plan: ask when data on the device would be replaced or sent, then connect and sync. Resolves to what Sync.connect returns (null when the person
   *  said no); throws an Error with a message to show. */
  Views.connectWith = async function (plan) {
    const v = { repo: plan.repo, key: plan.key, branch: plan.branch, token: plan.token };
    if (Sync.target(v)) {
      if (Sync.willReplace(v)) {
        const warn = S.dirtyCount() ? 'יש שינויים שעוד לא נשלחו מהמכשיר, והם יימחקו. ' : '';
        if (!confirm(warn + 'המכשיר מחובר כרגע לנתונים אחרים. המעבר מחליף את הנתונים במכשיר בנתונים של הספר החדש. להמשיך?')) return null;
      } else if (!S.source && S.data.txns.length && !Object.keys(S.shas).length) {
        if (!confirm('התנועות שהוזנו במכשיר יישלחו ויתמזגו עם הנתונים שכבר יש שם. להמשיך?')) return null;
      }
    }
    const r = await Sync.connect(v);
    A.pendingInvite = ''; A.inviteMsg = '';
    LOGI('connect: ' + (r && r.key ? 'a new book was made' : 'connected to a book'));
    return r;
  };
  /** The sentence for the toast after a connection. */
  Views.connectedNote = (r) => (r.key ? 'נפתח ספר חדש, ומחוברים אליו' : `מחוברים לספר. התקבלו ${r.pulled.added + r.pulled.updated} תנועות`) + (r.pushed.pushed.length ? `, נשלחו ${r.pushed.pushed.length} קבצים` : '');

  // ---- sending an invitation (manager mode, connected) ----
  const joinBase = () => { const c = Sync.cfg(), r = Inv.checkJoinUrl(pref('joinUrl') || '', c.owner); return r.ok ? r.value : ''; };
  let joinMemo = null, joinPending = null;
  /** The invitation page answers (3 s, remembered for 10 minutes): only then is a link to it sent, else the code itself. */
  function joinLive() {
    const url = joinBase();
    if (!url) return Promise.resolve(false);
    if (joinMemo && joinMemo.url === url && Date.now() - joinMemo.at < 10 * 60000) return Promise.resolve(joinMemo.ok);
    if (joinPending && joinPending.url === url) return joinPending.p;
    const p = (async () => {
      let ok = false;
      try {
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 3000);
        const res = await fetch(url, { cache: 'no-store', signal: ctl.signal });
        clearTimeout(t);
        ok = res.ok && /הכנסות והוצאות|financetracker/i.test((await res.text()).slice(0, 4000));
      } catch (e) { ok = false; }
      joinMemo = { url, ok, at: Date.now() }; joinPending = null;
      return ok;
    })();
    joinPending = { url, p };
    return p;
  }
  /** What the invitation is made of, from the boxes of the card. Asks before the token goes in. Null when it should not be sent. */
  async function inviteParts(root) {
    const c = Sync.cfg();
    if (!Sync.ready()) return null;
    const withToken = $('#inv-with-token', root).checked, fresh = $('#inv-fresh', root).checked;
    let token = '';
    if (withToken) {
      token = ($('#inv-token', root).value || '').trim() || c.token;
      if (!/^[A-Za-z0-9_]{20,255}$/.test(token)) { toast('זה לא נראה כמו מפתח של GitHub'); return null; }
      if (!confirm('ההזמנה תכלול מפתח גישה לריפו. מי שיקבל אותה יוכל לקרוא את כל הספרים שבריפו, ולכתוב בהם אם המפתח מאפשר כתיבה. להמשיך?')) return null;
    }
    const code = Inv.makeCode({ repo: `${c.owner}/${c.repo}`, key: c.key, branch: c.branch }, token, fresh);
    const live = await joinLive();
    LOGI(`invite: made (token ${withToken ? 'included' : 'not included'}, ${fresh ? 'own book' : 'this book'}, page ${live ? 'live' : 'not live'})`);
    return { fresh, withToken, code, live, link: live ? Inv.inviteLink(joinBase(), code) : '' };
  }
  /** A text to another app: the phone's share sheet, else the browser's, else the clipboard. */
  async function sendText(title, text) {
    const sh = plugin('Share');
    if (sh && sh.share) { try { await sh.share({ title, text, dialogTitle: title }); return; } catch (e) { if (/cancel|abort|dismiss/i.test(String((e && e.message) || ''))) return; } }
    if (navigator.share) { try { await navigator.share({ title, text }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    toast((await copyText(text)) ? 'ההזמנה הועתקה. אפשר להדביק בכל מקום' : 'לא הצלחתי להעתיק');
  }
  const inviteText = (q) => (q.live
    ? `הזמנה להכנסות והוצאות. לוחצים על הקישור ואז על "פתיחה באפליקציה":\n${q.link}${q.fresh ? '\nייווצר לכם ספר משלכם.' : ''}`
    : `הזמנה להכנסות והוצאות. באפליקציה, בהגדרות, בכרטיס "חיבור לספר", מדביקים את הקוד בשדה "הזמנה" ולוחצים "חיבור".${q.fresh ? ' ייווצר לכם ספר משלכם.' : ''}\n${q.code}`);
  const loadedScripts = {};
  const loadScriptOnce = (src) => (loadedScripts[src] = loadedScripts[src] || new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete loadedScripts[src]; rej(new Error('load ' + src)); }; document.head.appendChild(s); }));
  async function drawQr(canvas, text) {
    await loadScriptOnce('vendor/qrcode.js');
    const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
    const n = qr.getModuleCount(), quiet = 4, total = n + 2 * quiet, px = Math.max(3, Math.ceil(340 / total));
    canvas.width = canvas.height = total * px;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); g.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect((c + quiet) * px, (r + quiet) * px, px, px);
  }
  /** The QR code of the invitation in a sheet (a div, not a <dialog>). The picture can hold a token, so it is wiped when the sheet closes. */
  async function showInviteQr(root) {
    const q = await inviteParts(root);
    if (!q) return;
    openSheet(html`<h2>QR להזמנה <button type="button" class="iconbtn" data-close aria-label="סגירה">${icon('x')}</button></h2>
      <div class="qrbox"><canvas id="qr-canvas" width="1" height="1" aria-label="קוד QR של ההזמנה"></canvas></div>
      <p class="small">${q.live ? 'מי שסורק עם מצלמת הטלפון מגיע לדף ההזמנה, ומשם פותח את האפליקציה. אפשר גם בתוך האפליקציה: בהגדרות, "סריקת QR".' : 'דף ההזמנות לא פעיל, ולכן ב־QR יש את הקוד עצמו. סורקים אותו בתוך האפליקציה: בהגדרות, "סריקת QR".'}</p>
      ${q.withToken ? html`<p class="err" role="alert">ההזמנה הזאת כוללת מפתח גישה: מי שמצלם את המסך מקבל גישה לריפו. מראים אותה רק למי שמזמינים.</p>` : ''}`,
    (sh) => { drawQr($('#qr-canvas', sh), q.link || q.code).catch(() => { toast('יצירת ה־QR נכשלה'); closeSheet(); }); },
    () => { const cv = document.getElementById('qr-canvas'); if (cv) { cv.width = cv.height = 1; } });
  }
  /** The text of a QR code in a photo (jsQR). A screen photographed from close up often reads better smaller, so three sizes are tried. */
  async function readQr(file) {
    await loadScriptOnce('vendor/jsQR.js');
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); }); }
    const sw = bmp.width || bmp.naturalWidth, sh = bmp.height || bmp.naturalHeight;
    for (const side of [1600, 1000, 640]) {
      const sc = Math.min(1, side / Math.max(sw, sh)), w = Math.round(sw * sc), h = Math.round(sh * sc);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h), r = window.jsQR(d.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (r && r.data) return r.data;
      if (sc === 1) break;                                                       // a photo already smaller than the next size gains nothing
    }
    return null;
  }
  Views.readQr = readQr;

  // ------------------------------------------------------------------ disturbances
  const marked = () => S.live().filter((t) => F.flagSet(t).has('noise') && !F.flagSet(t).has('skip') && !F.flagSet(t).has('agg'));
  const sumBy = (rows, type) => F.round2(rows.filter((t) => t.type === type).reduce((x, t) => x + +t.amount, 0));

  function noiseCard() {
    const rows = marked();
    return foldCard('noise', 'הפרעות: סכומים גדולים', html`
      <p class="small" style="margin-top:0">תנועה גדולה ויוצאת דופן (הלוואה שנלקחה או נסגרה, משיכה מקרן, העברה גדולה) מטה את החודש שבו היא נופלת. מסמנים אותה כהפרעה, ואחר כך אפשר לנטרל את כולן בבת אחת ולראות את החודשים בלעדיהן.</p>
      <label class="check"><input type="checkbox" id="noise-count" ${S.countNoise() ? 'checked' : ''}> לספור את ההפרעות בסיכומים (כבוי: הן לא נספרות בשום מקום)</label>
      <p class="small">${rows.length ? html`${rows.length} תנועות מסומנות: הכנסות <span class="num">${money(sumBy(rows, 'income'), { dec: 0 })}</span>, הוצאות <span class="num">${money(sumBy(rows, 'expense'), { dec: 0 })}</span>.` : 'עוד אין תנועות מסומנות.'}</p>
      <div class="btn-row"><button type="button" class="primary" id="noise-find">זיהוי סכומים גדולים</button>${rows.length ? html`<button type="button" id="noise-list">התנועות המסומנות</button>` : ''}</div>`);
  }

  /** mode 'find': the large amounts that are not marked yet (threshold from the settings), to mark them; mode 'list': the marked ones, to unmark. */
  Views.openNoise = function (mode) {
    let threshold = S.noiseThreshold();
    openSheet(html`
      <h2>${mode === 'find' ? 'זיהוי סכומים גדולים' : 'תנועות מסומנות כהפרעה'} <button type="button" class="iconbtn" data-close aria-label="סגירה">${icon('x')}</button></h2>
      ${mode === 'find' ? html`<label class="f" for="nz-th">סכום מינימלי להצעה (₪)</label>
        <input id="nz-th" type="number" inputmode="numeric" min="100" step="500" value="${threshold}" dir="ltr" style="text-align:left">
        <p class="small">מוצעות תנועות בסכום הזה ומעלה שעוד לא סומנו. משכורת וקצבאות לא מוצעות, וגם לא תנועות שכבר לא נספרות (ני"ע, חיובי כרטיסי אשראי).</p>` : ''}
      <div id="nz-body"></div>`, (sh, close) => {
      let rows = [], picked = new Set();
      const body = $('#nz-body', sh);
      const load = () => {
        rows = (mode === 'find' ? F.noiseCandidates(S.live(), threshold) : marked()).sort((a, b) => (mode === 'find' ? Math.abs(b.amount) - Math.abs(a.amount) : a.date < b.date ? 1 : -1));
        picked = new Set(mode === 'find' ? rows.map((t) => t.id) : []);          // the suggestions start selected, the marked ones do not
        draw();
      };
      const draw = () => {
        const n = picked.size, chosen = rows.filter((t) => picked.has(t.id));
        setHTML(body, html`
          <div class="notice"><span>${rows.length} תנועות${mode === 'find' ? ' מוצעות' : ''}. ${n ? html`נבחרו ${n}: הכנסות <span class="num">${money(sumBy(chosen, 'income'), { dec: 0 })}</span>, הוצאות <span class="num">${money(sumBy(chosen, 'expense'), { dec: 0 })}</span>.` : ''}</span></div>
          <div style="max-height:46vh;overflow:auto;margin-top:8px">
            ${rows.map((t) => html`<div class="imp-row"><input type="checkbox" data-id="${t.id}" ${picked.has(t.id) ? 'checked' : ''} aria-label="בחירה"><div><b>${t.description || '(ללא תיאור)'}</b></div><span class="num ${t.type === 'income' ? 'pos' : ''}">${money(t.amount, { dec: 0 })}</span>
              <div class="d"><span>${t.date.split('-').reverse().join('/')}</span><span>${S.accountName(t.account)}</span><span>${S.catName(t.category)}</span><span class="small">${t.type === 'income' ? 'הכנסה' : 'הוצאה'}</span></div></div>`)}
          </div>
          <div class="btn-row">${mode === 'find'
            ? html`<button type="button" class="primary" id="nz-go" ${n ? '' : 'disabled'}>סימון ${n} תנועות כהפרעה</button><button type="button" id="nz-save">שמירת הסכום כברירת מחדל</button>`
            : html`<button type="button" class="primary" id="nz-go" ${n ? '' : 'disabled'}>הסרת הסימון מ-${n} תנועות</button><button type="button" id="nz-all">בחירת הכול</button>`}</div>`);
      };
      load();
      sh.addEventListener('change', (e) => {
        const cb = e.target.closest('[data-id]');
        if (cb) { if (cb.checked) picked.add(cb.dataset.id); else picked.delete(cb.dataset.id); draw(); return; }
        if (e.target.id === 'nz-th') { const v = parseFloat(e.target.value); if (v >= 100) { threshold = v; load(); } }
      });
      sh.addEventListener('click', (e) => {
        if (e.target.closest('#nz-all')) { picked = new Set(rows.map((t) => t.id)); draw(); return; }
        if (e.target.closest('#nz-save')) { S.setSettings({ noiseThreshold: threshold }); toast('הסכום נשמר'); return; }
        if (e.target.closest('#nz-go')) {
          const ids = [...picked];
          if (mode === 'find') S.setFlagsMany(ids, ['noise']); else S.setFlagsMany(ids, [], ['noise']);
          close();
          toast(mode === 'find' ? `${ids.length} תנועות סומנו כהפרעה` : `הסימון הוסר מ-${ids.length} תנועות`);
        }
      });
    });
  };

  function ago(iso) {
    if (!iso) return 'עוד לא סונכרן';
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    if (m < 1) return 'הרגע';
    if (m < 60) return `לפני ${m} דקות`;
    if (m < 60 * 24) return `לפני ${Math.round(m / 60)} שעות`;
    return `לפני ${Math.round(m / 1440)} ימים`;
  }

  /** To the clipboard: the modern API, else the old way with a selected textarea. False when neither worked. */
  async function copyText(text) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (e) { /* try the old way */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;opacity:0';
      document.body.appendChild(ta); ta.focus(); ta.select();
      const ok = document.execCommand('copy'); ta.remove();
      return !!ok;
    } catch (e) { return false; }
  }

  // ------------------------------------------------------------------ the settings screen
  /** A card that folds: one open at a time (the toggle listener below). `st` is a short status next to the title. */
  const allOpen = () => /#(open|all)\b/.test(location.hash);                      // (the test pages: every card open, so nothing needs a tap to be reached)
  const foldCard = (id, title, body, st) => html`<section class="card sfold" id="card-${id}"><details class="foldd" data-card="${id}" ${A.openCard === id || allOpen() ? raw('open') : ''}><summary><h2>${title}</h2>${st ? html`<span class="st">${st}</span>` : ''}</summary><div class="foldbody">${body}</div></details></section>`;
  function bindFold(el) {
    if (el.__foldBound) return;
    el.__foldBound = true;
    el.addEventListener('toggle', (ev) => {                                     // (toggle does not bubble: caught on the way down)
      const d = ev.target;
      if (!d.classList || !d.classList.contains('foldd')) return;
      if (allOpen()) return;
      if (d.open) {
        const fresh = A.openCard !== d.dataset.card;                            // a card drawn open on a redraw fires toggle too: it must not scroll again
        A.openCard = d.dataset.card;
        el.querySelectorAll('details.foldd[open]').forEach((o) => { if (o !== d) o.open = false; });
        if (fresh) setTimeout(() => { const c = d.closest('.card'); if (c) c.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 60);
      } else if (A.openCard === d.dataset.card) A.openCard = '';
    }, true);
  }
  /** Open one card from code (an error, an invitation that arrived). */
  Views.openCard = (id) => { A.openCard = id; };

  Views.more = function (el) {
    const c = Sync.cfg(), st = Sync.status();
    const theme = localStorage.getItem('finance.theme.v1') || 'auto';
    const dirty = S.dirtyCount();
    const live = S.live();
    const first = live.length ? live.reduce((m, t) => (t.date < m ? t.date : m), '9999') : '';
    const logCount = window.Log ? window.Log.count() : 0, logText = window.Log ? window.Log.text() : '';
    const mgr = !!A.manager, connected = Sync.ready();
    const bookKey = connected ? (c.key ? Inv.formatKey(c.key) : Inv.LEGACY_KEY) : '';
    if (st.error && !A.openCard) A.openCard = 'book';                            // a sync that failed opens the card that says why

    const bookCard = foldCard('book', 'חיבור לספר', html`
      ${st.error ? html`<div class="notice warn"><span>${st.error}</span></div>` : ''}
      ${st.note ? html`<div class="notice"><span>${st.note}</span></div>` : ''}
      <p class="small" style="margin-top:0">${connected ? html`מחוברים לספר משותף. ${st.lastOk ? 'סנכרון אחרון: ' + ago(st.lastOk) + '.' : 'עוד לא סונכרן.'} ${dirty ? html`<b>${dirty} קבצים ממתינים לשליחה.</b>` : ''}` : 'הנתונים נשמרים במכשיר בלבד. קיבלתם הזמנה? הדביקו אותה כאן.'}${mgr && connected ? html` מנהל: ריפו <bdi>${c.owner}/${c.repo}</bdi>, ספר <bdi>${bookKey}</bdi>.` : ''}</p>
      ${connected ? html`<div class="btn-row" style="margin-top:0"><button type="button" id="sync-run">${icon('sync')} סנכרון עכשיו</button></div>` : ''}
      <form id="conn-form" novalidate>
        <label class="f" for="inv-code">הזמנה</label>
        <div style="display:flex;gap:8px"><input id="inv-code" type="text" dir="ltr" style="text-align:left;flex:1" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="financetracker:…" value="${A.pendingInvite}"><button type="button" id="inv-paste">הדבקה</button></div>
        ${mgr ? html`
          <label class="f" for="gh-repo">הריפו</label>
          <input id="gh-repo" type="text" dir="ltr" style="text-align:left" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="owner/repo" value="${c.owner && c.repo ? c.owner + '/' + c.repo : ''}">
          <label class="f" for="gh-token">המפתח</label>
          <input id="gh-token" type="password" dir="ltr" style="text-align:left" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${c.token ? '••••••••••• (נשמר)' : 'github_pat_…'}">
          ${Views.tokenLinks()}
          <label class="f" for="gh-key">מפתח הספר (ריק: ספר חדש)</label>
          <input id="gh-key" type="text" dir="ltr" style="text-align:left" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="data או k7m2-9qxp-…" value="${bookKey}">
          <details style="margin-top:8px"><summary style="cursor:pointer;min-height:36px;display:flex;align-items:center">הגדרות מתקדמות</summary>
            <label class="f" for="gh-branch">ענף (branch)</label><input id="gh-branch" type="text" dir="ltr" style="text-align:left" autocomplete="off" autocapitalize="off" value="${c.branch}"></details>` : ''}
        <p id="connect-msg" class="small" role="alert">${A.inviteMsg}</p>
        <div class="btn-row"><button type="submit" class="primary" id="conn-go">חיבור</button><button type="button" id="qr-scan">סריקת QR</button></div>
        <input id="qr-file" type="file" accept="image/*" hidden>
      </form>
      ${mgr && connected ? html`<button type="button" class="danger wide" id="disconnect">ניתוק מהריפו</button>` : ''}`,
      Sync.busy ? 'מסנכרן…' : st.error ? 'שגיאה' : connected ? 'מסונכרן' : 'לא מחובר');

    const inviteCard = mgr && connected ? foldCard('invite', 'הזמנת בני משפחה', html`
      <p class="small" style="margin-top:0">הזמנה נשלחת בהודעה, או מוצגת כקוד QR. מי שמקבל מדביק אותה (או פותח את הקישור, או סורק) ולוחץ "חיבור". מי שמחזיק מפתח גישה קורא את כל הספרים בריפו, ולכן שולחים אותו רק למי שסומכים עליו.</p>
      <label class="check"><input type="checkbox" id="inv-with-token"> לכלול בהזמנה מפתח גישה</label>
      <div id="inv-token-box" hidden>
        <label class="f" for="inv-token">מפתח לצירוף (ריק: המפתח של המכשיר הזה)</label>
        <input id="inv-token" type="password" dir="ltr" style="text-align:left" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="github_pat_…">
        <div class="linkrow"><a id="token-link-read" href="${Sync.tokenUrl('read')}" target="_blank" rel="noopener">יצירת מפתח לקריאה בלבד</a></div>
      </div>
      <label class="check"><input type="checkbox" id="inv-fresh"> הזמנה לספר נפרד, בלי המפתח שלי</label>
      <div class="btn-row"><button type="button" class="primary" id="invite-share">${icon('upload')} שליחת הזמנה</button><button type="button" id="invite-qr">הצגת QR</button></div>
      <div class="btn-row" style="margin-top:8px"><button type="button" id="invite-copy">העתקת הקוד</button></div>
      <details style="margin-top:8px"><summary style="cursor:pointer;min-height:36px;display:flex;align-items:center">הגדרות מתקדמות</summary>
        <label class="f" for="join-url">כתובת דף ההזמנות</label>
        <input id="join-url" type="text" dir="ltr" style="text-align:left" autocomplete="off" autocapitalize="off" spellcheck="false" value="${pref('joinUrl') || ''}" placeholder="${Inv.defaultJoinUrl(c.owner)}">
        <p class="err" id="join-url-err" role="alert"></p></details>`) : '';

    const logCard = mgr ? foldCard('log', 'יומן תקלות', html`
      <p class="small" style="margin-top:0">${logCount ? logCount + ' שורות ביומן.' : 'היומן ריק.'} כשיש בעיה: לחצו "העתקה" והדביקו את הטקסט בשיחה. ביומן אין תיאורי תנועות, סכומים או מפתחות.</p>
      <div class="btn-row"><button type="button" class="primary" id="log-copy">העתקה</button><button type="button" id="log-clear">ניקוי</button></div>
      <details id="log-details" style="margin-top:8px"><summary style="cursor:pointer;min-height:36px;display:flex;align-items:center">הצגת היומן</summary>
        <textarea id="log-text" readonly dir="ltr" rows="10" wrap="off">${logText}</textarea></details>`) : '';

    setHTML(el, html`
      ${bookCard}
      ${inviteCard}
      ${noiseCard()}
      ${foldCard('import', 'ייבוא קובץ מהבנק או מחברת האשראי', html`
        <p class="small" style="margin-top:0">קובץ Excel או CSV שמורידים מאתר הבנק או האשראי. האפליקציה מזהה עמודות, מראה תצוגה מקדימה, ומדלגת על תנועות שכבר קיימות.</p>
        <div class="btn-row"><button type="button" class="primary" id="imp">${icon('upload')} בחירת קובץ</button></div>`)}
      ${foldCard('display', 'תצוגה', html`
        <div class="seg" role="group" aria-label="מצב תצוגה" style="margin-bottom:0">
          ${[['auto', 'אוטומטי'], ['light', 'בהיר'], ['dark', 'כהה']].map(([k, l]) => html`<button type="button" data-theme="${k}" aria-selected="${theme === k}">${l}</button>`)}</div>
        <label class="check" style="margin-top:12px"><input type="checkbox" id="entry-on" ${S.data.settings.entry === true ? 'checked' : ''}> הצגת כפתור ההוספה ולשונית התנועות (הזנה וסיווג ידניים)</label>`)}
      ${(() => {
        const cfg = AiClient.store().get(), P = AiClient.PROVIDERS, pv = P[cfg.provider];
        return foldCard('ai', 'עוזר AI לתובנות', html`
        <p class="small" style="margin-top:0">כשהתובנות לא מבינות שאלה אפשר לשאול AI. האפליקציה מריצה את החישובים כאן, במכשיר, ושולחת לספק רק את השאלה ואת התוצאות הקטנות שהחישוב מחזיר, לא את כל הנתונים. המפתחות נשמרים במכשיר הזה בלבד ולא מסתנכרנים.</p>
        <label class="f">ספק</label>
        <div class="seg grid2" role="group" aria-label="ספק AI" style="margin-bottom:0">
          ${AiClient.PROVIDER_IDS.map((id) => html`<button type="button" data-aiprov="${id}" aria-selected="${cfg.provider === id}">${P[id].label}</button>`)}</div>
        <p class="small" style="margin:8px 0 0">${pv.free ? 'מסלול חינמי קיים. הספק רשאי להשתמש בתוכן לשיפור המוצרים שלו, ואנשים עשויים לקרוא אותו.' : 'השימוש בתשלום (אגורות בודדות לשאלה) ודורש אשראי בחשבון ה-API. מנוי רגיל לא נותן גישת API.'}</p>
        <label class="f" for="ai-key">מפתח ${pv.label} <span class="keystate ${cfg.key ? 'on' : ''}">${cfg.key ? 'שמור במכשיר' : 'עוד לא הוזן'}</span></label>
        <input id="ai-key" type="password" dir="ltr" style="text-align:left" autocomplete="off" autocapitalize="off" spellcheck="false" value="" placeholder="${cfg.key ? 'שמור במכשיר (להחלפה: הדביקו מפתח חדש)' : pv.keyHint}">
        <label class="check" style="margin-top:12px"><input type="checkbox" id="ai-single" ${cfg.individual ? 'checked' : ''}> לאפשר ל-AI לראות תנועות בודדות (תיאור, תאריך וסכום). כבוי: רק סיכומים</label>
        <div class="btn-row"><button type="button" class="primary" id="ai-save">שמירה</button>${cfg.key ? html`<button type="button" id="ai-clear">הסרת המפתח</button>` : ''}</div>
        <a class="keylink" href="${pv.keyUrl}" target="_blank" rel="noopener">יצירת מפתח ${pv.label}</a>`);
      })()}
      ${foldCard('data', 'גיבוי ונתונים', html`
        <p class="small" style="margin-top:0">${live.length.toLocaleString('he-IL')} תנועות${first ? ' מאז ' + F.monthName(first.slice(0, 7)) : ''}.</p>
        <div class="btn-row"><button type="button" id="exp">${icon('download')} ייצוא כל התנועות (CSV)</button></div>
        <button type="button" class="danger wide" id="reset">איפוס הנתונים במכשיר</button>
        <p class="small" id="reset-note" style="margin-bottom:0">${connected ? 'איפוס מוחק את העותק שבמכשיר, והסנכרון הבא טוען אותו מחדש מהנתונים המשותפים.' : 'איפוס מוחק את כל התנועות שהוזנו במכשיר ומחזיר את האפליקציה למצב ריק. כדאי לייצא גיבוי לפני כן.'}</p>`)}
      ${logCard}
      <p id="credit" data-credit>${creditText()}</p>
    `);
    bindFold(el);
    const setMsg = (text, isErr) => { const m = $('#connect-msg', el); if (m) { m.textContent = text; m.classList.toggle('err', !!isErr); } };
    const val = (id) => (($('#' + id, el) || {}).value || '').trim();

    el.onsubmit = async (e) => {
      e.preventDefault();
      if (!e.target.closest('#conn-form')) return;
      const btn = $('#conn-go', el); btn.disabled = true; setMsg('', false);
      try {
        const plan = Views.planConnect(val('inv-code'), mgr ? { repo: val('gh-repo'), token: val('gh-token'), key: val('gh-key'), branch: val('gh-branch') } : {});
        const r = await Views.connectWith(plan);
        if (!r) { btn.disabled = false; return; }
        toast(Views.connectedNote(r), 3600);
      } catch (err) { A.openCard = 'book'; setMsg(err.message || 'החיבור נכשל', true); btn.disabled = false; return; }
      window.App.render();
    };
    el.onchange = async (e) => {
      if (e.target.id === 'inv-with-token') { $('#inv-token-box', el).hidden = !e.target.checked; return; }
      if (e.target.id === 'qr-file') {
        const file = e.target.files && e.target.files[0]; e.target.value = '';
        if (!file) return;
        let text = null;
        try { text = await readQr(file); } catch (err) { toast('קריאת התמונה נכשלה'); return; }
        if (!text) { toast('לא נמצא קוד QR בתמונה. נסו תמונה חדה יותר', 3600); return; }
        window.App.onInviteText(text);
      }
    };
    el.onclick = async (e) => {
      if (e.target.closest('#log-copy')) {
        const text = window.Log.text();
        if (await copyText(text)) toast('היומן הועתק');
        else { const d = $('#log-details'), ta = $('#log-text'); d.open = true; ta.focus(); ta.select(); toast('ההעתקה נכשלה: סמנו את הטקסט והעתיקו ידנית', 4000); }
        return;
      }
      if (e.target.closest('#log-clear')) { window.Log.clear(); window.App.render(); toast('היומן נוקה'); return; }
      if (e.target.closest('#imp')) { Views.openImport(); return; }
      if (e.target.closest('#noise-find')) { Views.openNoise('find'); return; }
      if (e.target.closest('#noise-list')) { Views.openNoise('list'); return; }
      if (e.target.closest('#credit')) { Views.creditTap(() => window.App.render()); return; }
      if (e.target.closest('#sync-run')) {
        const btn = e.target.closest('#sync-run'); btn.disabled = true; btn.classList.add('busy'); btn.lastChild.textContent = ' מסנכרן…';
        window.UI.buzz('tap');
        let res = null, failed = false;
        try { res = await Sync.run(); } catch (err) { failed = true; /* the reason is in the status of the card */ }
        window.UI.buzz(failed ? 'error' : 'ok');
        if (failed) toast('הסנכרון נכשל. הסיבה מופיעה בכרטיס', 3200);
        else if (res && res.pulled) toast(res.pulled.files ? 'סונכרן: נמשכו ' + res.pulled.files + ' קבצים' + (res.pulled.updated || res.pulled.added ? ' (' + (res.pulled.updated + res.pulled.added) + ' שורות)' : '') : 'סונכרן: הכול מעודכן');
        else toast('סונכרן');
        window.App.render();
        return;
      }
      if (e.target.closest('#inv-paste')) {
        try { const t = await navigator.clipboard.readText(); if (t) $('#inv-code', el).value = t; } catch (err) { toast('אי אפשר להדביק מכאן: הדביקו בשדה ידנית', 3000); }
        return;
      }
      if (e.target.closest('#qr-scan')) { $('#qr-file', el).click(); return; }
      if (e.target.closest('#disconnect')) {
        if (!confirm('לנתק את המכשיר מהריפו? הנתונים שבמכשיר נשארים, ואפשר להתחבר שוב עם הזמנה.')) return;
        Sync.disconnect(); A.pendingInvite = ''; A.inviteMsg = ''; toast('המכשיר נותק מהריפו'); window.App.render();
        return;
      }
      if (e.target.closest('#invite-share')) { const q = await inviteParts(el); if (q) await sendText('הכנסות והוצאות: הזמנה', inviteText(q)); return; }
      if (e.target.closest('#invite-qr')) { await showInviteQr(el); return; }
      if (e.target.closest('#invite-copy')) { const q = await inviteParts(el); if (q) toast(await copyText(q.code) ? 'הקוד הועתק' : 'ההעתקה נכשלה', 2400); return; }
      const nc = e.target.closest('#noise-count');
      if (nc) { S.setCountNoise(nc.checked); return; }
      const aiProv = e.target.closest('[data-aiprov]');
      if (aiProv) { AiClient.store().set({ provider: aiProv.dataset.aiprov }); window.App.render(); return; }
      const aiSingle = e.target.closest('#ai-single');
      if (aiSingle) { AiClient.store().set({ individual: aiSingle.checked }); return; }
      if (e.target.closest('#ai-save')) {
        const k = $('#ai-key', el).value.replace(/[\s\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff"'`]/g, '');       // pasted keys often carry spaces, quotes or invisible direction marks
        if (k && !/^[\x21-\x7e]{20,}$/.test(k)) { toast('המפתח צריך להיות באותיות ומספרים באנגלית, בלי עברית. נסו להדביק שוב'); return; }
        if (k) AiClient.store().set({ key: k });
        toast(k ? 'המפתח נשמר במכשיר' : 'לא הוזן מפתח חדש');
        window.App.render(); return;
      }
      if (e.target.closest('#ai-clear')) { AiClient.store().removeKey(AiClient.store().get().provider); toast('המפתח הוסר'); window.App.render(); return; }
      const en = e.target.closest('#entry-on');
      if (en) { S.setSettings({ entry: en.checked }); window.App.render(); return; }
      const th = e.target.closest('[data-theme]');
      if (th) { window.App.setTheme(th.dataset.theme); window.App.render(); return; }
      if (e.target.closest('#exp')) {
        download(`transactions-${F.todayStr()}.csv`, F.toCSV(F.sortTxns(S.data.txns).map(F.serializeTxn)));
        return;
      }
      if (e.target.closest('#reset')) {
        if (S.dirtyCount() && !confirm(Sync.ready() ? 'יש שינויים שעוד לא נשלחו. לאפס בכל זאת?' : 'יש תנועות שהוזנו כאן ואין להן עותק בשום מקום אחר. לאפס בכל זאת?')) return;
        if (confirm(Sync.ready() ? 'לאפס את הנתונים במכשיר? הסנכרון הבא יטען אותם מחדש מהנתונים המשותפים.' : 'למחוק את כל התנועות שהוזנו במכשיר? אי אפשר לבטל.')) { S.reset(); toast('הנתונים אופסו'); }
        return;
      }
    };
    el.oninput = (e) => {
      if (e.target.id === 'join-url') {
        const v = e.target.value.trim(), r = Inv.checkJoinUrl(v, c.owner);
        $('#join-url-err', el).textContent = v && !r.ok ? r.error : '';
        if (!v || r.ok) { pref('joinUrl', v ? r.value : ''); joinMemo = null; }
      }
    };
  };

  // ------------------------------------------------------------------ import flow
  async function readRows(file) {
    const buf = await file.arrayBuffer();
    const name = file.name.toLowerCase();
    let wb;
    if (/\.(csv|txt|tsv)$/.test(name)) {
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { text = new TextDecoder('windows-1255').decode(buf); }
      wb = XLSX.read(text.replace(/^﻿/, ''), { type: 'string', raw: true });
    } else {
      wb = XLSX.read(buf, { type: 'array' });
    }
    return wb.SheetNames.map((n) => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }) }));
  }

  Views.openImport = function () {
    const accounts = S.data.accounts.filter((a) => a.type !== 'loan');
    const def = pref('lastImportAccount') || (accounts.find((a) => a.type === 'card') || accounts[0]).id;
    let current = null;                                    // the source being previewed, re-planned when the account changes
    openSheet(html`
      <h2>ייבוא קובץ <button type="button" class="iconbtn" data-close aria-label="סגירה">${icon('x')}</button></h2>
      <label class="f" for="imp-acct">לאיזה אמצעי תשלום הקובץ שייך?</label>
      <select id="imp-acct">${accounts.map((a) => html`<option value="${a.id}" ${a.id === def ? 'selected' : ''}>${a.name}</option>`)}</select>
      <label class="f" for="imp-file">קובץ (xlsx, xls, csv)</label>
      <input id="imp-file" type="file" accept=".xlsx,.xls,.csv,.txt,.tsv,.html,.htm">
      <label class="f" for="imp-paste">או הדבק מהאתר: טבלת תנועות מהבנק, או דף פירוט אשראי</label>
      <textarea id="imp-paste" rows="3" dir="rtl" autocomplete="off" placeholder="סמן את התנועות באתר, העתק והדבק כאן"></textarea>
      <div class="btn-row"><button type="button" id="imp-paste-go">זיהוי התנועות</button></div>
      <p class="err" id="imp-err" role="alert"></p>
      <div id="imp-body"></div>`, (sh, close) => {
      $('#imp-file', sh).addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        $('#imp-err', sh).textContent = '';
        try {
          const sheets = await readRows(file);
          const parts = I.pickSheets(sheets), best = parts[0];       // a card export keeps its regular, foreign and immediate charges on separate sheets
          if (!best) { $('#imp-err', sh).textContent = 'לא זוהתה טבלת תנועות בקובץ. אם הקובץ מגיע מהבנק או מחברת האשראי, שלח לי דוגמה (בלי פרטים אישיים) ואוסיף תמיכה.'; return; }
          pref('lastImportAccount', $('#imp-acct', sh).value);
          current = {
            label: parts.length > 1 ? parts.length + ' גיליונות: ' + parts.map((p) => p.sheet.name).join(', ') : 'גיליון ' + best.sheet.name,
            single: best.table.cols.amount != null && best.table.cols.debit == null && best.table.cols.credit == null,
            cands: (sign) => parts.flatMap((p) => I.extract(p.sheet.rows, p.table, { expenseSign: sign })),
          };
          preview(sh, close, current, $('#imp-acct', sh).value);
        } catch (err) { console.error(err); $('#imp-err', sh).textContent = 'לא הצלחתי לקרוא את הקובץ: ' + (err.message || err); }
      });
      $('#imp-paste-go', sh).addEventListener('click', () => {
        $('#imp-err', sh).textContent = '';
        const known = {};
        for (const a of S.data.accounts.filter((x) => x.type === 'card')) for (const t of S.data.txns) if (t.account === a.id && t.type === 'expense' && F.visible(t) && F.flagSet(t).has('agg')) { const k = t.period + '|' + a.id; known[k] = (known[k] || 0) + +t.amount; }
        const r = I.parsePasted($('#imp-paste', sh).value, { knownTotals: Object.entries(known).map(([k, total]) => ({ period: k.split('|')[0], total: F.round2(total) })) });
        if (!r.kind) { $('#imp-err', sh).textContent = 'לא זוהו תנועות בטקסט. אפשר להדביק טבלה מאתר הבנק, או את דף פירוט האשראי מהאתר של חברת האשראי.'; return; }
        const sel = $('#imp-acct', sh);
        let label = 'הדבקה מהבנק', check = '';
        if (r.kind === 'card') {
          const total = r.grandTotal != null ? r.grandTotal : F.round2(r.sections.reduce((s2, x) => s2 + (x.total != null ? x.total : x.sum), 0));
          const period = r.cands[0].period;
          // the card whose monthly total in the workbook is closest to this statement (within 6%)
          let best = null;
          for (const a of S.data.accounts.filter((x) => x.type === 'card')) {
            const agg = S.data.txns.filter((t) => t.account === a.id && t.period === period && F.visible(t) && F.flagSet(t).has('agg')).reduce((s2, t) => s2 + +t.amount, 0);
            if (agg > 0 && Math.abs(agg - total) / agg < 0.06 && (!best || Math.abs(agg - total) < best.d)) best = { id: a.id, agg, d: Math.abs(agg - total) };
          }
          const isCard = (S.account(sel.value) || {}).type === 'card';
          if (best) sel.value = best.id; else if (!isCard) sel.value = (S.data.accounts.find((x) => x.type === 'card') || {}).id || sel.value;
          label = 'פירוט אשראי · ' + (r.chargeGuessed || r.chargeBy === 'total' ? 'חיוב ' + F.monthName(r.sections[0].chargeDate.slice(0, 7)) : 'חיוב ב-' + r.sections[0].chargeDate.split('-').reverse().join('/'));
          const bad = r.sections.filter((x) => !x.ok);
          const picked = best ? ` נבחר כרטיס ${S.account(best.id).last4 || best.id} כי הסכום החודשי שלו בסיכום הוא ${money(best.agg, { dec: 2 })}. אפשר לשנות.` : (isCard ? '' : ' בחר את הכרטיס.');
          if (bad.length) check = `שים לב: סכום התנועות שזוהו (${money(bad[0].sum, { dec: 2 })}) שונה מהסכום שבדף (${money(bad[0].total, { dec: 2 })}). ייתכן שחלק מהשורות לא הודבקו.`;
          else if (!r.complete) check = `בראש הדף כתוב סה"כ ${money(r.grandTotal, { dec: 2 })}, אבל בהדבקה זוהו תנועות בסך ${money(r.sum, { dec: 2 })} בלבד. כנראה חלק מהדף לא הודבק, למשל "עסקאות במועד החיוב" או "עסקאות בחיוב מיידי". אפשר לייבא את מה שיש ולהדביק את השאר אחר כך: מה שכבר יובא לא ייספר פעמיים.` + picked;
          else check = `סכום התנועות, ${money(r.sum, { dec: 2 })}, זהה לסכום החיוב שבדף.` + picked;
        } else if ((S.account(sel.value) || {}).type !== 'bank') {
          sel.value = 'bank';
        }
        pref('lastImportAccount', sel.value);
        current = { label, check, single: false, cands: () => r.cands };
        preview(sh, close, current, sel.value);
      });
      $('#imp-acct', sh).addEventListener('change', () => { if (current) preview(sh, close, current, $('#imp-acct', sh).value); });
    });
  };

  function preview(sh, close, src, acctId) {
    const acct = S.account(acctId);
    const single = src.single;
    let sign = acct.type === 'card' ? 'positive' : 'negative';
    let result, replace = new Set();
    const body = $('#imp-body', sh);

    // the detail of the account in a month: what is already stored plus what this import would add
    const detail = (period) => S.data.txns.filter((t) => t.account === acct.id && t.period === period && t.type === 'expense' && F.counted(t) && !F.flagSet(t).has('agg')).reduce((s2, t) => s2 + +t.amount, 0)
      + (result ? result.rows.filter((r) => r.include && r.txn.period === period && r.txn.type === 'expense').reduce((s2, r) => s2 + r.txn.amount, 0) : 0);
    const compute = () => {
      const cands = src.cands(sign);
      result = I.plan(cands, { account: acct, accounts: S.data.accounts, existing: S.data.txns, rules: S.rules, issuerMap: S.data.categories.issuerMap });
      replace = new Set(result.aggregates.filter((a) => a.total > 0 && Math.abs(detail(a.period) - a.total) / a.total < 0.02).map((a) => a.period));   // the detail now covers the month
    };
    const catOpts = (type, sel) => S.data.categories.categories.filter((c) => c.type === type)
      .map((c) => html`<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${c.name}</option>`);
    const STAT = { new: 'חדש', dup: 'כבר קיים', maybe: 'אולי כפילות' };

    const draw = () => {
      const n = result.rows.filter((r) => r.include).length;
      setHTML(body, html`
        ${src.check ? html`<div class="notice"><span>${src.check}</span></div>` : ''}
        <div class="notice"><span><b>${src.label}</b> · ${result.rows.length} תנועות: ${result.counts.new} חדשות, ${result.counts.dup} כבר קיימות, ${result.counts.maybe} דומות לקיימות</span></div>
        ${single ? html`<label class="f" for="imp-sign">איך מסומנות הוצאות בעמודת הסכום?</label>
          <select id="imp-sign"><option value="positive" ${sign === 'positive' ? 'selected' : ''}>הוצאה חיובית (כרטיס אשראי)</option><option value="negative" ${sign === 'negative' ? 'selected' : ''}>הוצאה שלילית (עו״ש)</option></select>` : ''}
        ${result.aggregates.length ? html`<div class="card" style="margin:12px 0;padding:12px"><b>סכומים חודשיים מהקובץ הישן</b>
          <p class="small" style="margin:4px 0">לחודשים האלה כבר יש סכום כולל לאמצעי התשלום. אם הקובץ מכסה את כל החודש, החלף את הסכום בפירוט, אחרת ההוצאות ייספרו פעמיים.</p>
          ${result.aggregates.map((a) => html`<label class="check"><input type="checkbox" data-agg="${a.period}" ${replace.has(a.period) ? 'checked' : ''}> ${F.monthName(a.period)}: בסיכום <span class="num">${money(a.total, { dec: 2 })}</span>, בפירוט (כולל מה שכבר יובא) <span class="num">${money(detail(a.period), { dec: 2 })}</span></label>`)}</div>` : ''}
        <div style="max-height:46vh;overflow:auto;margin-top:8px">
          ${result.rows.map((r, i) => html`<div class="imp-row"><input type="checkbox" data-i="${i}" ${r.include ? 'checked' : ''} aria-label="ייבוא"><div><b>${r.txn.description}</b></div><span class="num ${r.txn.type === 'income' ? 'pos' : ''}">${money(r.txn.amount, { dec: 2 })}</span>
            <div class="d"><span>${r.txn.date.split('-').reverse().join('/')}</span><span class="st ${r.status}">${STAT[r.status]}</span>${r.cand.guessed ? html`<span class="st maybe">סוג לא בטוח</span>` : ''}<select data-cat="${i}" aria-label="קטגוריה">${catOpts(r.txn.type, r.txn.category)}</select>${r.txn.period !== r.txn.date.slice(0, 7) ? html`<span class="small">נספר ב-${r.txn.period.slice(5)}/${r.txn.period.slice(2, 4)}</span>` : ''}<label class="small" style="display:inline-flex;gap:4px;align-items:center"><input type="checkbox" data-skip="${i}" ${F.flagSet(r.txn).has('skip') ? 'checked' : ''}> לא נספר בסיכומים</label></div></div>`)}
        </div>
        <div class="btn-row"><button type="button" class="primary" id="imp-go" ${n ? '' : 'disabled'}>ייבוא ${n} תנועות</button></div>`);
    };
    compute(); draw();

    body.onchange = (e) => {
      const cb = e.target.closest('[data-i]');
      if (cb) { result.rows[+cb.dataset.i].include = cb.checked; draw(); return; }
      const cs = e.target.closest('[data-cat]');
      if (cs) { result.rows[+cs.dataset.cat].txn.category = cs.value; return; }
      const sk = e.target.closest('[data-skip]');
      if (sk) { const t = result.rows[+sk.dataset.skip].txn; t.flags = F.setFlags(t, sk.checked ? ['skip'] : [], sk.checked ? [] : ['skip']); return; }
      const ag = e.target.closest('[data-agg]');
      if (ag) { if (ag.checked) replace.add(ag.dataset.agg); else replace.delete(ag.dataset.agg); return; }
      if (e.target.id === 'imp-sign') { sign = e.target.value; compute(); draw(); }
    };
    body.onclick = (e) => {
      if (!e.target.closest('#imp-go')) return;
      const { add, retire } = I.apply(result, { replaceAggregates: [...replace] });
      for (const id of retire) { const t = S.byId.get(id); if (t) { t.flags = F.setFlags(t, ['del']); t.mod = new Date().toISOString(); S.dirty.years[t.date.slice(0, 4)] = true; } }
      S.addTxns(add);
      close();
      toast(`יובאו ${add.length} תנועות${retire.length ? `, ${retire.length} סכומים חודשיים הוחלפו` : ''}`, 3600);
      const cur = F.todayStr().slice(0, 7), months = add.map((t) => t.period).filter((p) => p <= cur).sort();
      if (months.length) A.month = months[months.length - 1];
      A.tx = { month: 'all', q: '', type: '', cat: '', account: acct.id };
      window.App.go('tx');                                  // falls back to the summary while the list is hidden
    };
  }
})();
