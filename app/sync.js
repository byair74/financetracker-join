/* Sync with a git repo through the GitHub contents API (a token with Contents: read/write).
 * Where the data lives is a setting of the device: the repo (owner/name), the branch and the BOOK inside it. A book is a folder, `data/<key>/`
 * (see invite.js), that holds one dataset: transactions/<year>.csv, accounts.json, categories.json, recurring.json, settings.json, and book.json,
 * the marker that makes the book exist. A connection made before keys has no key and reads the folder `data/` itself. Two devices, or two
 * people, with the same book share the same data. Nothing about any repo is built into the app.
 * Pull merges remote year files into the local store; push writes the files that changed locally. A book that is not in the repo is never
 * created by a sync (a mistyped key must not make an empty book, and a moved book must not be filled again): a new book is made only by
 * Sync.connect with key null, which needs a token that can write. Exposed as window.Sync. */
(function () {
  'use strict';
  const F = window.Finance;
  const S = window.Store;
  const CFG = 'finance.sync.v1', STAT = 'finance.syncstat.v1';
  const DEFAULTS = { owner: '', repo: '', branch: 'main', folder: 'data', key: '', token: '' };
  const META = ['accounts.json', 'categories.json', 'recurring.json', 'settings.json'];

  const load = (k, d) => { try { return Object.assign({}, d, JSON.parse(localStorage.getItem(k) || '{}')); } catch (e) { return Object.assign({}, d); } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } };

  const log = (lvl, m) => { if (window.Log) window.Log.add(lvl, 'sync: ' + m); };

  const Sync = {
    busy: false,
    listeners: [],
    cfg: () => load(CFG, DEFAULTS),
    setCfg(patch) { save(CFG, Object.assign(Sync.cfg(), patch)); Sync.emit(); },
    status: () => load(STAT, { lastOk: '', error: '', note: '' }),
    emit() { Sync.listeners.forEach((fn) => fn()); },
    onChange(fn) { Sync.listeners.push(fn); },
    hasToken: () => !!Sync.cfg().token,
    /** A token and a repo: what a sync needs. */
    ready: () => { const c = Sync.cfg(); return !!(c.token && c.owner && c.repo); },
    /** The folder of the book inside the repo: `data/<key>` for a book with a key, else the folder stored with an older connection (`data` when empty). */
    dir: (c) => { c = c || Sync.cfg(); return c.key && window.Invite.isNewKey(c.key) ? window.Invite.bookDir(c.key) : cleanFolder(c.folder) || 'data'; },
    /** What the data on the device belongs to: repo, branch and folder. */
    key: (c) => { c = c || Sync.cfg(); return `${c.owner}/${c.repo}@${c.branch}:${Sync.dir(c)}`; },
    cleanFolder,
    /** GitHub's "new fine-grained token" page with the name, expiry and Contents: write prefilled. The repository
     *  itself cannot be prefilled by URL, so the steps below the button say which one to pick. */
    tokenUrl(mode) {
      const c = Sync.cfg(), read = mode === 'read';
      return 'https://github.com/settings/personal-access-tokens/new?name=finance-tracking-app' + (read ? '-read' : '') +
        '&description=' + encodeURIComponent((read ? 'Read-only' : 'Read/write') + ' access to the finance tracking data').replace(/%20/g, '+') +
        (c.owner ? '&target_name=' + encodeURIComponent(c.owner) : '') + '&expires_in=365&contents=' + (read ? 'read' : 'write');
    },
    /** GitHub's "new classic token" page with the repo scope: for a person who is not the owner of the repo (a fine-grained token can only reach
     *  repos that belong to the account that made it). */
    classicTokenUrl: () => 'https://github.com/settings/tokens/new?scopes=repo&description=finance-tracking-app',
  };

  /** A folder path inside the repo: segments of letters, digits, `.`, `_` and `-` joined by `/`; no `..`, no leading or trailing slash.
   *  '' when it is not valid (the caller then says so), so a typo can never point outside the data or at an odd path. */
  function cleanFolder(s) {
    const parts = String(s == null ? '' : s).trim().replace(/\\/g, '/').split('/').filter(Boolean);
    if (!parts.length) return '';
    if (!parts.every((x) => /^[A-Za-z0-9_.-]+$/.test(x) && x !== '.' && x !== '..')) return '';
    return parts.join('/');
  }

  class SyncError extends Error {
    constructor(msg, status, code) { super(msg); this.status = status; if (code) this.code = code; }
  }
  const BOOK_MISSING = 'לא נמצא ספר בריפו. אולי הוא הועבר או נמחק. הצטרפו עם הזמנה חדשה';

  /** fetch(), with a retry through Capacitor's native HTTP when the WebView blocks the request. */
  async function doFetch(url, init) {
    try {
      return await fetch(url, init);
    } catch (e) {
      const h = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
      if (!h) throw e;
      const r = await h.request({ url, method: init.method, headers: init.headers, data: init.body ? JSON.parse(init.body) : undefined,
        responseType: /raw/.test(init.headers.Accept) ? 'text' : 'json' });
      const body = typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
      return { status: r.status, ok: r.status >= 200 && r.status < 300, text: async () => body, json: async () => JSON.parse(body) };
    }
  }

  async function api(path, opts) {
    opts = opts || {};
    const c = opts.cfg || Sync.cfg();
    if (!c.token) throw new SyncError('חסר מפתח גישה: הצטרפו עם הזמנה', 0);
    if (!c.owner || !c.repo) throw new SyncError('חסר מקום לנתונים: הצטרפו עם הזמנה', 0);
    const url = `https://api.github.com/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}/contents${path ? '/' + path.split('/').map(encodeURIComponent).join('/') : ''}` +
      (opts.method && opts.method !== 'GET' ? '' : `?ref=${encodeURIComponent(c.branch)}`);
    let res;
    try {
      res = await doFetch(url, {
        method: opts.method || 'GET',
        headers: {
          Authorization: 'Bearer ' + c.token,
          Accept: opts.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        cache: 'no-store',
      });
    } catch (e) {
      throw new SyncError('אין חיבור לאינטרנט', 0);
    }
    if (res.status === 401) throw new SyncError('המפתח לא תקין או שפג תוקפו. בקשו הזמנה חדשה', 401);
    if (res.status === 403) throw new SyncError('אין הרשאה, או שיותר מדי בקשות. נסו שוב עוד מעט', 403);
    if (res.status === 404) throw new SyncError(opts.missingOk ? 'missing' : 'מקום הנתונים לא נמצא או שאין למפתח הרשאה אליו. בדקו את ההזמנה (מנהל: בריפו חדש צריך להיות לפחות קובץ אחד)', 404);
    if (res.status === 409 || res.status === 422) throw new SyncError('conflict', res.status);
    if (!res.ok) throw new SyncError('שגיאת שרת ' + res.status, res.status);
    return opts.raw ? res.text() : res.json();
  }

  const b64 = (s) => btoa(unescape(encodeURIComponent(s)));

  // ---------------------------------------------------------------- pull
  /** A listing of a folder, or [] when the folder does not exist yet (a new user's folder is created by the first push). */
  async function listDir(path, cfg) {
    try { return await api(path, { missingOk: true, cfg }); } catch (e) { if (e.message === 'missing') return []; throw e; }
  }
  /** Is there a book at this connection? A book with a key has its `book.json`; the old layout has the year folder or a settings file in `data/`. */
  const hasBook = (cfg, top) => (cfg.key && window.Invite.isNewKey(cfg.key) ? top.some((f) => f.name === 'book.json') : top.some((f) => f.name === 'transactions' || META.includes(f.name)));
  const txDir = () => Sync.dir() + '/transactions';
  const metaPath = (name) => Sync.dir() + '/' + name;

  Sync.pull = async function () {
    const out = { files: 0, added: 0, updated: 0, notes: [], created: false };
    const top = await listDir(Sync.dir());
    if (!hasBook(Sync.cfg(), top)) throw new SyncError(BOOK_MISSING, 404, 'book_missing');            // nothing is written to a book that is not there
    // the settings files first (small, and without them the rows show category ids instead of names): a sync that stops half way still has them
    // a device whose rows name a category or a payment method that its own settings do not know (the names then show as English ids) has an incomplete copy
    // of that file, whatever the remembered sha says: it is fetched again, and the repo's copy wins over the incomplete one
    const known = (list, key) => new Set((list || []).map((x) => x[key]));
    const haveCat = known(S.data.categories && S.data.categories.categories, 'id'), haveAcc = known(S.data.accounts, 'id');
    const broken = {
      'categories.json': S.data.txns.some((t) => t.category && !haveCat.has(t.category)),
      'accounts.json': S.data.txns.some((t) => t.account && !haveAcc.has(t.account)),
    };
    for (const f of top) {
      if (!META.includes(f.name)) continue;
      const path = metaPath(f.name);
      if (S.shas[path] === f.sha && !broken[f.name]) continue;
      if (S.dirty.meta[f.name] && !broken[f.name]) {
        out.notes.push(f.name + ' שונה גם כאן וגם בריפו; נשמרה הגרסה מהמכשיר');
        S.shas[path] = f.sha;               // push will overwrite the remote copy
        continue;
      }
      S.replaceMeta(f.name, JSON.parse(await api(path, { raw: true })));
      S.shas[path] = f.sha;
      out.files++;
    }
    const list = await listDir(txDir());
    for (const f of list) {
      if (!/^\d{4}\.csv$/.test(f.name)) continue;
      const path = txDir() + '/' + f.name;
      if (S.shas[path] === f.sha) continue;
      const text = await api(path, { raw: true });
      const remote = F.parseTxns(text);
      const year = f.name.slice(0, 4);
      const r = S.mergeRemoteTxns(remote);
      out.files++; out.added += r.added; out.updated += r.updated;
      S.shas[path] = f.sha;
      // if the merged year differs from what git holds, it has local changes to push
      const mine = F.splitByYear(S.data.txns.filter((t) => t.date.slice(0, 4) === year))[year];
      if (mine !== text) S.dirty.years[year] = true; else delete S.dirty.years[year];
    }
    // a file this book does not have yet is written by the next push (a new folder gets the four of them, from what the device holds)
    for (const name of META) if (!top.some((f) => f.name === name)) S.dirty.meta[name] = true;
    out.created = !list.some((f) => /^\d{4}\.csv$/.test(f.name)) && !top.some((f) => META.includes(f.name));
    return out;
  };

  // ---------------------------------------------------------------- push
  async function putFile(path, text, message) {
    const sha = S.shas[path];
    const body = { message, content: b64(text), branch: Sync.cfg().branch };
    if (sha) body.sha = sha;
    const res = await api(path, { method: 'PUT', body });
    S.shas[path] = res.content.sha;
  }

  Sync.push = async function () {
    const out = { pushed: [] };
    for (const year of Object.keys(S.dirty.years).sort()) {
      const rows = S.data.txns.filter((t) => t.date.slice(0, 4) === year);
      const path = `${txDir()}/${year}.csv`;
      if (!rows.length) { delete S.dirty.years[year]; continue; }
      const text = F.splitByYear(rows)[year];
      try {
        await putFile(path, text, `Update ${year} transactions (app)`);
      } catch (e) {
        if (e.message !== 'conflict') throw e;
        // someone wrote in between: merge what is in git, then write once more
        log('W', 'conflict on ' + path + ': merging what is in git and writing again');
        delete S.shas[path];
        const remoteText = await api(path, { raw: true, missingOk: true }).catch(() => '');
        if (remoteText) S.mergeRemoteTxns(F.parseTxns(remoteText));
        const list = await listDir(txDir());
        const f = list.find((x) => x.name === year + '.csv');
        if (f) S.shas[path] = f.sha;
        await putFile(path, F.splitByYear(S.data.txns.filter((t) => t.date.slice(0, 4) === year))[year], `Update ${year} transactions (app, merged)`);
      }
      delete S.dirty.years[year];
      out.pushed.push(year);
    }
    for (const name of Object.keys(S.dirty.meta)) {
      const path = metaPath(name);
      const text = JSON.stringify(S.metaObject(name), null, 2) + '\n';
      try {
        await putFile(path, text, `Update ${name} (app)`);
      } catch (e) {
        if (e.message !== 'conflict') throw e;
        log('W', 'conflict on ' + path + ': writing again');
        const top = await listDir(Sync.dir());
        const f = top.find((x) => x.name === name);
        if (f) S.shas[path] = f.sha;
        await putFile(path, text, `Update ${name} (app)`);
      }
      delete S.dirty.meta[name];
      out.pushed.push(name);
    }
    return out;
  };

  // ---------------------------------------------------------------- connect
  /** Resolves when no sync is running (at most about 30 s). */
  const idle = async () => { for (let i = 0; i < 600 && Sync.busy; i++) await new Promise((r) => setTimeout(r, 50)); };
  /** The connection `v` ({ repo: 'owner/name', key, branch, token }) as a full config, or null when it is not valid. `key` is a book's key (or the word of the
   *  old layout); left out it stays as stored; null is "a new book" and gives the old layout's folder as a placeholder (Sync.connect makes the key). */
  Sync.target = function (v) {
    const old = Sync.cfg();
    const repo = window.Invite.parseRepo(v.repo != null ? v.repo : `${old.owner}/${old.repo}`);
    if (!repo) return null;
    const [owner, name] = repo.split('/');
    let key = old.key, folder = old.folder;
    if (v.key === null) { key = ''; folder = 'data'; }
    else if (v.key !== undefined) {
      const k = window.Invite.parseKey(v.key);
      if (!k) return null;
      key = k === window.Invite.LEGACY_KEY ? '' : k; folder = window.Invite.bookDir(k);
    }
    const branch = (v.branch != null ? String(v.branch).trim() : old.branch) || 'main';
    if (!window.Invite.validBranch(branch)) return null;
    return Object.assign({}, old, { owner, repo: name, folder, key, branch }, v.token ? { token: String(v.token).trim() } : {});
  };
  /** Does the device hold data that belongs to a target other than `v`'s? (the caller asks before replacing it) A new book is always another target. */
  Sync.willReplace = function (v) {
    const next = Sync.target(v);
    return !!(S.source && next && (v.key === null || Sync.key(next) !== S.source));
  };
  /** Can this token write to the repository? An empty blob needs Contents: write and never moves a branch. */
  Sync.canWrite = async function (cfg) {
    const c = cfg || Sync.cfg();
    try {
      const res = await doFetch(`https://api.github.com/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}/git/blobs`, {
        method: 'POST', headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: '', encoding: 'utf-8' }), cache: 'no-store' });
      return res.status === 201 || res.status === 200;
    } catch (e) { return false; }
  };
  /** Connect this device to a repo and a book and sync. The repo and the book are checked first (nothing changes when they cannot be reached or the key is not
   *  a book of this repo: a typed key never makes a book); with key null a new book is made (needs write access). When the data on the device belongs to another
   *  target it is replaced by the new one's. Throws a SyncError with a message to show. Returns what Sync.run returns, with `key` (the book's key, set for a new book). */
  Sync.connect = async function (v) {
    const next = Sync.target(v);
    if (!next) {
      const badKey = v.key != null && !window.Invite.parseKey(v.key);
      throw new SyncError(badKey ? 'מפתח הספר לא תקין' : window.Invite.parseRepo(v.repo) ? 'שם הענף לא תקין' : 'שם ריפו לא תקין: owner/name', 0);
    }
    if (!next.token) throw new SyncError('חסר מפתח', 0);
    await api('', { cfg: next });                                           // the repo, the branch and the token work (an error leaves everything as it was)
    let made = '';
    if (v.key === null) {
      if (!(await Sync.canWrite(next))) throw new SyncError('לפתיחת ספר חדש צריך מפתח עם הרשאת כתיבה', 403, 'read_only');
      made = window.Invite.newKey();
      next.key = made; next.folder = window.Invite.bookDir(made);
      await api(next.folder + '/book.json', { cfg: next, method: 'PUT', body: { message: 'New book (app)', branch: next.branch,
        content: b64(JSON.stringify({ app: 'finance-tracker', version: 1, createdAt: new Date().toISOString() }, null, 2) + '\n') } });
    } else if (!hasBook(next, await listDir(Sync.dir(next), next))) throw new SyncError('לא נמצא בריפו ספר עם המפתח הזה', 404, 'book_missing');
    save(CFG, next);
    if (S.source && Sync.key(next) !== S.source) { log('I', 'connected to another target: the data on the device is replaced'); S.reset(); }
    save(STAT, { lastOk: '', error: '', note: '' });
    Sync.emit();
    await idle();                                                           // a background sync that is running finishes first: its result would otherwise be what "sync now" shows
    const r = await Sync.run();
    if (r && made) r.key = made;
    return r;
  };
  /** Forget the connection (repo, token, book). The data on the device stays; connecting to the same book again carries on, to another one asks first. */
  Sync.disconnect = function () {
    save(CFG, Object.assign({}, DEFAULTS));
    save(STAT, { lastOk: '', error: '', note: '' });
    Sync.emit();
  };

  // ---------------------------------------------------------------- both
  Sync.run = async function (opts) {
    opts = opts || {};
    if (Sync.busy) return null;
    if (!Sync.ready()) { if (!opts.quiet) save(STAT, { lastOk: Sync.status().lastOk, error: Sync.hasToken() ? 'לא הוגדר מקום לנתונים' : 'לא הצטרפתם עדיין' }); Sync.emit(); return null; }
    Sync.busy = true; Sync.emit();
    log('I', 'start' + (opts.quiet ? ' (background)' : '') + ', ' + S.dirtyCount() + ' files waiting');
    try {
      // what the data on the device belongs to: an install that has pulled before already belongs to this target; data typed before any connection goes up
      // with the first sync; data that belongs to another target is never mixed in (connecting to another one replaces it, see Sync.connect)
      const key = Sync.key();
      if (S.source !== key) {
        if (S.source) throw new SyncError('הנתונים במכשיר שייכים לחיבור אחר. הצטרפו שוב עם הזמנה בלשונית עוד', 0);
        if (!Object.keys(S.shas).length) S.markYearsDirty();
        S.source = key;
      }
      const pulled = await Sync.pull();
      const pushed = await Sync.push();
      log('I', 'ok - pulled ' + pulled.files + ' files (+' + pulled.added + ' rows, ' + pulled.updated + ' updated), pushed [' + pushed.pushed.join(', ') + ']' + (pulled.created ? ' - a new folder' : '') + (pulled.notes.length ? ' - ' + pulled.notes.join('; ') : ''));
      if (pulled.files || pulled.added || pulled.updated || pushed.pushed.length) S.changed();                // (a sync that found nothing must not redraw the screen or trigger another push)
      save(STAT, { lastOk: new Date().toISOString(), error: '', note: pulled.notes.join('; ') });
      Sync.busy = false; Sync.emit();
      return { pulled, pushed };
    } catch (e) {
      S.persistNow();
      log('E', 'FAILED - ' + (e.message || String(e)) + (e.status ? ' (status ' + e.status + ')' : ''));
      save(STAT, { lastOk: Sync.status().lastOk, error: e.message || String(e) });
      Sync.busy = false; Sync.emit();
      if (!opts.quiet) throw e;
      return null;
    }
  };

  let pushTimer = null;
  /** After a local edit: push in a few seconds (when there is a token and a connection). */
  Sync.schedulePush = function () {
    if (!Sync.ready()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { if (navigator.onLine !== false) Sync.run({ quiet: true }); }, 4000);
  };
  S.onChange(() => { if (S.dirtyCount()) Sync.schedulePush(); });

  window.Sync = Sync;
})();
