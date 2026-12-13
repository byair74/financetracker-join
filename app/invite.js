/* Books, keys and invitations: which book of the repository a device uses, and the text one device gives another to join it.
 *
 * A repository can hold several books. A book is a folder: `data/<key>/` (transactions/<year>.csv and the four settings files, plus `book.json`,
 * the marker that makes the book exist: git has no empty folders). The key is a random 24-character id shown in groups of four
 * ("k7m2-9qxp-4dfa-w3hc-x8ne-2tvr"). The layout used before keys existed is the folder `data/` itself, and its key is the word "data"
 * (kept for connections made before keys). A key is only a name: the token is what gives access to the repository, so anyone with a token can
 * read every book in it (people who must not see each other's data need separate repositories).
 *
 * An invitation is the text "financetracker:" + url-safe base64 of {v:1, r: repo, k?: key, b?: branch, t?: token} (no key = "a book of your
 * own in this repo"). It travels as the bare code, inside a link to the invitation page (after '#', which a browser never sends to a server) or as
 * the app's own link financetracker://join?code=... Nothing personal is in it, except the token when the sender chooses to include it.
 *
 * Pure (no DOM, no storage, no network). Works as window.Invite and as a Node module (tests/invite.test.js). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Invite = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCHEME = 'financetracker';              // the app's link type: financetracker://join?code=...
  const CODE_PREFIX = SCHEME + ':';
  const LEGACY_KEY = 'data';                    // the book that lives in data/ itself
  const KEY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no 0, 1, i, l, o: they are mistaken for each other
  const KEY_LEN = 24;
  const JOIN_REPO = 'financetracker-join';       // the public repository that holds nothing but the invitation page (GitHub Pages)

  // ---- keys ----
  function newKey(randomBytes) {
    const bytes = randomBytes ? randomBytes(KEY_LEN) : globalThis.crypto.getRandomValues(new Uint8Array(KEY_LEN));
    let key = '';
    for (const b of bytes) key += KEY_ALPHABET[b % KEY_ALPHABET.length];
    return key;
  }
  const isNewKey = (key) => /^[a-z2-9]{24}$/.test(String(key)) && [...key].every((c) => KEY_ALPHABET.includes(c));
  const formatKey = (key) => (isNewKey(key) ? key.match(/.{4}/g).join('-') : String(key));

  /** A key as typed (any case, with or without dashes or spaces): the key, or null. The word "data" is the old layout's key. */
  function parseKey(text) {
    const t = String(text == null ? '' : text).trim().toLowerCase();
    if (t === LEGACY_KEY) return LEGACY_KEY;
    if (/^[a-z2-9]{4}([\s-]?[a-z2-9]{4}){5}$/.test(t)) {
      const key = t.replace(/[\s-]/g, '');
      return isNewKey(key) ? key : null;
    }
    return null;
  }

  /** The folder of a book in the repository: `data` for the old layout (and for a connection that has no key), else `data/<key>`. */
  const bookDir = (key) => (!key || key === LEGACY_KEY ? 'data' : 'data/' + key);

  /** 'owner/name' (or a github.com address) -> 'owner/name', or null. */
  function parseRepo(text) {
    const parts = String(text == null ? '' : text).trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '').split('/');
    if (parts.length !== 2 || !parts.every((x) => /^[A-Za-z0-9_.-]+$/.test(x) && x !== '.' && x !== '..')) return null;
    return parts.join('/');
  }

  // ---- invitation codes ----
  const toUrlSafe = (b64) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromUrlSafe = (s) => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); return t + '='.repeat((4 - (t.length % 4)) % 4); };

  function b64encode(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    const bin = atob(String(b64).replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }

  // a branch name goes into API paths: no '..', no empty parts, nothing but the usual characters
  const validBranch = (b) => typeof b === 'string' && /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,99}$/.test(b) && !b.includes('..') && !b.includes('//') && !b.endsWith('/');

  /** What one device gives another: the repository, the book's key (left out with `fresh`: an invitation to a book of one's own), the
   *  branch when it is not the default and, when the sender chooses, the token. `cfg` is { repo, key, branch }. */
  function makeCode(cfg, token, fresh) {
    const o = { v: 1, r: cfg.repo };
    if (!fresh) o.k = cfg.key || LEGACY_KEY;
    if (cfg.branch && cfg.branch !== 'main') o.b = cfg.branch;
    if (token) o.t = token;
    return CODE_PREFIX + toUrlSafe(b64encode(JSON.stringify(o)));
  }

  /** The code may sit inside a longer message, after '#' of an invitation link, or in the app's own link. Answers
   *  { repo, key, branch, token } (`key` is null for an invitation to a book of one's own, `token` '' when it carries none) or null. */
  function parseCode(text) {
    const m = new RegExp(SCHEME + '://join\\?code=([A-Za-z0-9_-]{8,})|' + SCHEME + ':([A-Za-z0-9_-]{8,})').exec(String(text == null ? '' : text));
    if (!m) return null;
    let o;
    try { o = JSON.parse(b64decode(fromUrlSafe(m[1] || m[2]))); } catch (e) { return null; }
    if (!o || o.v !== 1) return null;
    const repo = parseRepo(o.r);
    if (!repo) return null;
    let key = null;
    if (o.k != null) { key = parseKey(o.k); if (!key) return null; }
    let branch = '';
    if (o.b != null) { if (!validBranch(o.b)) return null; branch = o.b; }
    const token = typeof o.t === 'string' && /^[A-Za-z0-9_]{20,255}$/.test(o.t) ? o.t : '';
    return { repo, key, branch, token };
  }

  /** Is there something in the text that looks like a code (even a damaged one)? To tell "no invitation" from "an invitation that is not whole". */
  const looksLikeCode = (text) => new RegExp(SCHEME + '(:|://join)').test(String(text == null ? '' : text));

  // ---- the invitation as a link ----
  /** The address of the invitation page: `https://<owner>.github.io/financetracker-join/` for the owner of the repo, unless another address was typed
   *  (https, no login in it, no query or '#'). No owner is built into the app. */
  function defaultJoinUrl(owner) { return /^[A-Za-z0-9_.-]+$/.test(String(owner || '')) ? `https://${owner}.github.io/${JOIN_REPO}/` : ''; }
  function checkJoinUrl(text, owner) {
    const t = String(text == null ? '' : text).trim();
    if (!t) { const d = defaultJoinUrl(owner); return d ? { ok: true, value: d } : { ok: false, error: 'אין כתובת לדף ההזמנות' }; }
    let u;
    try { u = new URL(/^https?:\/\//i.test(t) ? t : 'https://' + t); } catch (e) { return { ok: false, error: 'הכתובת לא תקינה' }; }
    if (u.protocol !== 'https:' || !u.hostname.includes('.') || u.username || u.password) return { ok: false, error: 'צריכה להיות כתובת https של דף' };
    const path = u.pathname.endsWith('/') || /\.[a-z]+$/i.test(u.pathname) ? u.pathname : u.pathname + '/';
    return { ok: true, value: 'https://' + u.host + path };
  }

  const inviteLink = (base, code) => String(base).replace(/#.*$/, '') + '#' + code;
  /** The app's own link, which the invitation page opens: the code without its prefix, so the link has no second colon. */
  const deepLink = (code) => SCHEME + '://join?code=' + String(code).replace(new RegExp('^' + SCHEME + ':'), '');

  return { SCHEME, CODE_PREFIX, LEGACY_KEY, KEY_ALPHABET, KEY_LEN, JOIN_REPO, newKey, isNewKey, formatKey, parseKey, bookDir, parseRepo, makeCode, parseCode, looksLikeCode, validBranch, defaultJoinUrl, checkJoinUrl, inviteLink, deepLink, b64encode, b64decode };
});
