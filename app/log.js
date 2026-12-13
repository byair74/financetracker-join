/* Diagnostic log: what happened on this device, in short lines, so that a problem can be talked about. It holds errors (also the ones the
 * browser reports), what the sync did, what was saved or imported (counts and ids, never a description or an amount) and the screens
 * that were opened. Kept in localStorage (`finance.log.v1`), never synced, at most MAX lines. The settings tab shows it, copies it and clears it.
 * A token is masked wherever it appears (mask). Loaded first, so that even an error while the other scripts load is in it. Exposed as window.Log. */
(function () {
  'use strict';
  const KEY = 'finance.log.v1', MAX = 400, MAXLEN = 400;
  let list = [];
  try { const o = JSON.parse(localStorage.getItem(KEY) || '[]'); if (Array.isArray(o)) list = o.filter((x) => Array.isArray(x) && x.length === 3); } catch (e) { list = []; }
  let timer = 0;

  const pad = (n) => String(n).padStart(2, '0');
  const stamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  /** A GitHub token (any kind) or a bearer header never reaches the log. */
  const mask = (s) => String(s)
    .replace(/github_pat_[A-Za-z0-9_]+/g, 'github_pat_…')
    .replace(/AIza[A-Za-z0-9_-]{20,}/g, 'AIza…')                                            // a Gemini key
    .replace(/\bgh[pousr]_[A-Za-z0-9]{16,}/g, 'gh…')
    .replace(/(Bearer\s+)\S+/gi, '$1…')
    .replace(/financetracker:[A-Za-z0-9_-]{8,}/g, 'financetracker:…')                   // an invitation holds the token (encoded)
    .replace(/(financetracker:\/\/join\?code=)[A-Za-z0-9_-]+/g, '$1…');
  const save = () => {
    clearTimeout(timer); timer = 0;
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* full, or private mode: the log stays in memory */ }
  };

  const Log = {
    header: () => '',                                    // app.js sets it: version, device, data, sync (never the token)
    /** level: 'I' info, 'W' warning, 'E' error. */
    add(level, msg) {
      try {
        list.push([stamp(new Date()), level, mask(msg).replace(/\s+/g, ' ').slice(0, MAXLEN)]);
        if (list.length > MAX) list.splice(0, list.length - MAX);
        if (!timer) timer = setTimeout(save, 300);
      } catch (e) { /* the log must never break the app */ }
    },
    count: () => list.length,
    lines: () => list.map((x) => `${x[0]} ${x[1]} ${x[2]}`),
    /** What is copied: a short header, then every line, oldest first. */
    text() {
      let head = '';
      try { head = Log.header(); } catch (e) { head = 'header failed: ' + e.message; }
      return (head ? head + '\n\n' : '') + (list.length ? Log.lines().join('\n') : '(the log is empty)');
    },
    clear() { list = []; save(); },
    flush: save,
  };

  /** An error or any other value, in one short line (an Error with its first stack frames: they are code, not data). */
  const fmt = (x) => {
    if (x instanceof Error) return x.name + ': ' + x.message + (x.stack ? ' @ ' + String(x.stack).split('\n').slice(1, 3).map((l) => l.trim().replace(/^at\s+/, '').replace(/\(?(?:https?|file|capacitor):\/\/[^)\s]*\//g, '(')).join(' | ') : '');
    if (typeof x === 'string') return x;
    try { return JSON.stringify(x); } catch (e) { return String(x); }
  };

  window.addEventListener('error', (e) => Log.add('E', 'error: ' + e.message + ' (' + String(e.filename || '').split('/').pop() + ':' + e.lineno + ')'));
  window.addEventListener('unhandledrejection', (e) => Log.add('E', 'unhandled rejection: ' + fmt(e.reason)));
  for (const k of ['error', 'warn']) {
    const orig = console[k];
    console[k] = function () {
      try { Log.add(k === 'error' ? 'E' : 'W', 'console.' + k + ': ' + Array.from(arguments).map(fmt).join(' ')); } catch (e) { /* never break the caller */ }
      return orig.apply(console, arguments);
    };
  }
  window.addEventListener('pagehide', save);

  window.Log = Log;
})();
