/* Local data store: everything lives in memory and in localStorage; sync.js moves it to and from git.
 * Exposed as window.Store. */
(function () {
  'use strict';
  const F = window.Finance;
  const KEY = 'finance.data.v1';

  const log = (m) => { if (window.Log) window.Log.add('I', 'store: ' + m); };

  const Store = {
    data: null,            // { txns, accounts, categories:{categories,rules}, recurring:[], settings:{} }
    rules: [],             // compiled categorization rules
    dirty: { years: {}, meta: {} },
    shas: {},              // last known git blob sha per repo path
    source: '',            // what the data on the device belongs to (repo, branch, folder: see Sync.key); '' = typed on the device, not connected yet
    version: 0,
    listeners: [],
    _timer: null,
    _cache: {},
  };

  Store.onChange = (fn) => Store.listeners.push(fn);
  function emit() {
    Store.version++; Store._cache = {};
    Store.listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  }

  function compile() {
    Store.rules = F.buildRules(Store.data.categories);
    Store.byId = new Map(Store.data.txns.map((t) => [t.id, t]));
    F.setOptions({ from: (Store.data.settings && Store.data.settings.statsFrom) || '' });          // earlier months are a backup only
    if (window.Features && window.Features.configure) window.Features.configure(Store.data.settings);          // which tabs and buttons this dataset shows
  }

  Store.seed = function () {
    const S = window.SEED;
    if (!S) throw new Error('no seed: run `npm run seed` or sync with a token');
    const txns = Object.keys(S.transactions).sort().flatMap((y) => F.parseTxns(S.transactions[y]));
    Store.data = {
      txns,
      accounts: S.accounts.accounts,
      categories: { categories: S.categories.categories, rules: S.categories.rules, issuerMap: S.categories.issuerMap || {}, note: S.categories.note, normalize: S.categories.normalize, version: 1 },
      recurring: S.recurring.items,
      settings: S.settings,
    };
    Store.dirty = { years: {}, meta: {} };
    Store.shas = {};
    Store.source = '';
    compile();
  };

  /** An install made before a category (or the issuer map) existed: add what the bundled copy has and this one lacks. */
  function topUp() {
    const S = window.SEED;
    if (!S || !S.categories) return;
    const cats = Store.data.categories;
    const have = new Set(cats.categories.map((c) => c.id));
    for (const c of S.categories.categories) if (!have.has(c.id)) cats.categories.push(c);
    cats.issuerMap = Object.assign({}, S.categories.issuerMap || {}, cats.issuerMap || {});
    // the bank account was once named after a bank that is not the owner's: an install that still has that name gets the neutral one
    const bank = Store.data.accounts.find((a) => a.id === 'bank');
    if (bank && /לאומי/.test(bank.name)) bank.name = 'עו"ש';
  }

  Store.load = function () {
    try {
      const s = localStorage.getItem(KEY);
      if (s) {
        const o = JSON.parse(s);
        if (o && o.data && o.data.txns) {
          Store.data = o.data; Store.dirty = o.dirty || { years: {}, meta: {} }; Store.shas = o.shas || {}; Store.source = o.source || '';
          topUp();
          compile();
          log('loaded from the device: ' + Store.data.txns.length + ' transactions, ' + Store.dirtyCount() + ' files waiting');
          return 'local';
        }
      }
    } catch (e) { console.warn('load failed', e); }
    Store.seed();
    Store.persistNow();
    log('first start: loaded the bundled copy, ' + Store.data.txns.length + ' transactions');
    return 'seed';
  };

  Store.persistNow = function () {
    try {
      localStorage.setItem(KEY, JSON.stringify({ data: Store.data, dirty: Store.dirty, shas: Store.shas, source: Store.source }));
    } catch (e) { console.error('could not save locally', e); if (Store.onSaveError) Store.onSaveError(e); }
  };
  Store.persist = function () {
    clearTimeout(Store._timer);
    Store._timer = setTimeout(Store.persistNow, 250);
  };
  Store.reset = function () {
    log('reset: the data on the device is cleared');
    localStorage.removeItem(KEY);
    Store.load();
    emit();
  };

  // ---------------------------------------------------------------- derived (memoized per version)
  function memo(key, fn) {
    if (!(key in Store._cache)) Store._cache[key] = fn();
    return Store._cache[key];
  }
  Store.live = () => memo('live', () => Store.data.txns.filter((t) => F.visible(t) && F.shown(t)));
  Store.totals = () => memo('totals', () => F.monthTotals(Store.data.txns));
  Store.totalsRegular = () => memo('totalsRegular', () => F.monthTotals(Store.data.txns, { excludeOneoff: true }));
  Store.account = (id) => Store.data.accounts.find((a) => a.id === id);
  Store.category = (id) => Store.data.categories.categories.find((c) => c.id === id);
  Store.catName = (id) => (Store.category(id) || { name: id }).name;
  Store.accountName = (id) => (Store.account(id) || { name: id }).name;

  // ---------------------------------------------------------------- mutations
  const markYear = (date) => { if (date) Store.dirty.years[date.slice(0, 4)] = true; };
  const markMeta = (file) => { Store.dirty.meta[file] = true; };

  Store.addTxn = function (input) {
    const t = F.makeTxn(input, Store.data.accounts, Store.rules);
    Store.data.txns.push(t);
    Store.byId.set(t.id, t);
    markYear(t.date);
    log('add ' + t.id + ' (' + t.type + ', ' + t.account + ')');
    Store.persist(); emit();
    return t;
  };
  Store.addTxns = function (list) {
    for (const t of list) { Store.data.txns.push(t); Store.byId.set(t.id, t); markYear(t.date); }
    log('added ' + list.length + ' transactions (import)');
    Store.persist(); emit();
  };
  Store.updateTxn = function (id, patch) {
    const t = Store.byId.get(id);
    if (!t) return null;
    markYear(t.date);
    Object.assign(t, patch);
    if (patch.amount != null) t.amount = F.round2(+patch.amount);
    if ((patch.date || patch.account) && !patch.period) {
      t.period = F.periodOf(t.date, Store.account(t.account));
    }
    t.mod = new Date().toISOString();
    markYear(t.date);
    log('update ' + id + ' [' + Object.keys(patch).join(',') + ']');
    Store.persist(); emit();
    return t;
  };
  Store.deleteTxn = function (id) {
    const t = Store.byId.get(id);
    if (!t) return;
    Store.updateTxn(id, { flags: F.setFlags(t, ['del']) });
  };
  Store.restoreTxn = function (id) {
    const t = Store.byId.get(id);
    if (t) Store.updateTxn(id, { flags: F.setFlags(t, [], ['del']) });
  };
  Store.setFlag = function (id, flag, on) {
    const t = Store.byId.get(id);
    if (t) Store.updateTxn(id, { flags: F.setFlags(t, on ? [flag] : [], on ? [] : [flag]) });
  };
  /** Give every transaction in `ids` a category (one history write, one emit). */
  Store.setCategory = function (ids, category) {
    const now = new Date().toISOString();
    for (const id of ids) {
      const t = Store.byId.get(id);
      if (!t) continue;
      markYear(t.date);
      t.category = category; t.mod = now;
    }
    log('category set on ' + ids.length + ' rows');
    Store.persist(); emit();
  };
  /** Add and/or remove flags on many transactions at once (one write, one emit). */
  Store.setFlagsMany = function (ids, add, remove) {
    const now = new Date().toISOString();
    for (const id of ids) {
      const t = Store.byId.get(id);
      if (!t) continue;
      markYear(t.date);
      t.flags = F.setFlags(t, add || [], remove || []); t.mod = now;
    }
    log('flags on ' + ids.length + ' rows (+' + (add || []).join(',') + ' -' + (remove || []).join(',') + ')');
    Store.persist(); emit();
  };
  /** The switch for disturbances (flag `noise`): counted in the totals or neutralised. Per device, like the other view choices. */
  Store.countNoise = () => !!(window.UI && window.UI.pref('countNoise'));
  Store.setCountNoise = function (on) {
    window.UI.pref('countNoise', on ? 1 : 0);
    F.setOptions({ countNoise: on });
    emit();
  };
  Store.noiseThreshold = () => +(Store.data.settings && Store.data.settings.noiseThreshold) || 10000;
  Store.addRule = function (rule) {
    const rules = Store.data.categories.rules;
    // a more specific rule goes first so it wins over the generic ones
    rules.unshift(rule);
    markMeta('categories.json');
    compile();
    log('rule added (' + rules.length + ' rules)');
    Store.persist(); emit();
  };
  Store.setSettings = function (patch) {
    Object.assign(Store.data.settings, patch);
    F.setOptions({ from: Store.data.settings.statsFrom || '' });
    if (window.Features && window.Features.configure) window.Features.configure(Store.data.settings);
    markMeta('settings.json');
    log('settings changed [' + Object.keys(patch).join(',') + ']');
    Store.persist(); emit();
  };
  Store.setRecurring = function (items) {
    Store.data.recurring = items;
    markMeta('recurring.json');
    log('recurring items saved (' + items.length + ')');
    Store.persist(); emit();
  };

  Store.dirtyCount = () => Object.keys(Store.dirty.years).length + Object.keys(Store.dirty.meta).length;
  /** Every year the device holds is to be written by the next sync (data typed before the device was connected). */
  Store.markYearsDirty = function () { for (const t of Store.data.txns) markYear(t.date); };

  // ---------------------------------------------------------------- used by sync
  Store.mergeRemoteTxns = function (remote) {
    const r = F.mergeTxns(Store.data.txns, remote);
    Store.data.txns = r.txns;
    compile();
    return r;
  };
  Store.replaceMeta = function (file, obj) {
    if (file === 'accounts.json') Store.data.accounts = obj.accounts;
    else if (file === 'recurring.json') Store.data.recurring = obj.items;
    else if (file === 'settings.json') Store.data.settings = obj;
    else if (file === 'categories.json') Store.data.categories = obj;
    compile();
  };
  Store.metaObject = function (file) {
    if (file === 'accounts.json') return { version: 1, accounts: Store.data.accounts };
    if (file === 'recurring.json') return { version: 1, items: Store.data.recurring };
    if (file === 'settings.json') return Store.data.settings;
    if (file === 'categories.json') return Store.data.categories;
    return null;
  };
  Store.changed = () => { Store.persist(); emit(); };

  window.Store = Store;
})();
