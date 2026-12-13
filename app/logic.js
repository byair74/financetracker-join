/* Pure logic for the finance tracker: no DOM, no storage, no network.
 * Works as window.Finance in the browser and as a Node module (tests run this same file). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Finance = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FIELDS = ['id', 'date', 'period', 'type', 'amount', 'account', 'category',
    'description', 'payee', 'note', 'flags', 'mod'];

  // ------------------------------------------------------------------ text
  function norm(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[ ‎‏]/g, ' ')
      .replace(/["'״׳“”‘’]/g, '')
      .replace(/\./g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  /** The merchant of a row as one key, for grouping: the same name up to a letter or two cut off at the end (a statement shortens a long name,
   * so "...והסבר" and "...והסברה" are one merchant) and up to spaces and punctuation ("מחצב- מכון" and "מחצב מכון"). `rows` are the rows that
   * will be grouped; returns a function of a row. A name that is a prefix of another by at most two letters (and at least six letters long)
   * takes the longer one's key; different names stay apart. */
  function merchantKeyer(rows) {
    const squash = (s) => s.replace(/[^\p{L}\p{N}]/gu, '');
    const names = [...new Set(rows.map((t) => squash(norm(t.description))))].filter(Boolean).sort((x, y) => y.length - x.length);
    const root = new Map();
    for (const x of names) {
      let r = x;
      if (x.length >= 6) for (const y of names) { if (y.length <= x.length) break; if (y.length - x.length <= 2 && y.startsWith(x)) { r = root.get(y) || y; break; } }
      root.set(x, r);
    }
    return (t) => { const k = squash(norm(t.description)); return k ? root.get(k) || k : '(ללא תיאור)'; };
  }

  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const pad = (n) => (n < 10 ? '0' + n : '' + n);

  // ------------------------------------------------------------------ dates ('YYYY-MM-DD' and 'YYYY-MM' strings only)
  function todayStr(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function daysInMonth(ym) {
    return new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
  }
  function addMonths(ym, n) {
    const t = +ym.slice(0, 4) * 12 + (+ym.slice(5, 7) - 1) + n;
    return Math.floor(t / 12) + '-' + pad((t % 12) + 1);
  }
  function dayNum(date) {
    return Math.round(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 86400000);
  }
  function clampDay(ym, day) {
    return ym + '-' + pad(Math.min(day, daysInMonth(ym)));
  }
  function isDate(s) {
    return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
      daysInMonth(s.slice(0, 7)) >= +s.slice(8, 10) && +s.slice(5, 7) >= 1 && +s.slice(5, 7) <= 12;
  }

  /** Accounting month of a transaction on `date` in `account` (see CLAUDE.md: period vs date). */
  function periodOf(date, account) {
    let p = date.slice(0, 7);
    if (!account) return p;
    if (account.billingDay && +date.slice(8, 10) > account.billingDay) p = addMonths(p, 1);
    if (account.chargeLagMonths) p = addMonths(p, account.chargeLagMonths);
    return p;
  }

  // ------------------------------------------------------------------ CSV
  function parseCSV(text) {
    text = String(text || '').replace(/^﻿/, '');
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        rows.push(row); row = [];
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => !(r.length === 1 && r[0] === ''));
  }
  function csvCell(v) {
    v = v == null ? '' : String(v);
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function toCSV(rows, fields) {
    fields = fields || FIELDS;
    const out = [fields.join(',')];
    for (const r of rows) out.push(fields.map((f) => csvCell(r[f])).join(','));
    return out.join('\n') + '\n';
  }

  // ------------------------------------------------------------------ transactions
  function flagSet(t) {
    return new Set(String(t.flags || '').split(/\s+/).filter(Boolean));
  }
  function setFlags(t, add, remove) {
    const s = flagSet(t);
    (add || []).forEach((f) => s.add(f));
    (remove || []).forEach((f) => s.delete(f));
    return [...s].join(' ');
  }
  /** Counts toward totals and reports. */
  // A disturbance ("הפרעה", flag `noise`) is a real but large, one-time amount (a loan taken or paid off, a pension fund
  // withdrawal, a car) that swamps the month it falls in. Disturbances are counted only while this switch is on (default off,
  // so every total, breakdown and forecast ignores them at once); even then the averages and the baseline leave them out.
  // The app sets it from a per-device preference; the module keeps no other state.
  // `from` is the first month that is shown (settings.statsFrom): what is dated before it stays in data/ as a backup but is not
  // counted or listed anywhere (the old workbook has 2018 expenses without any income).
  const OPTS = { countNoise: false, from: '' };
  function setOptions(o) {
    if (o && 'countNoise' in o) OPTS.countNoise = !!o.countNoise;
    if (o && 'from' in o) OPTS.from = o.from || '';
  }
  function shown(t) { return !OPTS.from || !t.period || t.period >= OPTS.from; }
  function counted(t) {
    const f = flagSet(t);
    return !f.has('skip') && !f.has('del') && (OPTS.countNoise || !f.has('noise')) && shown(t);
  }
  /** A disturbance that is neutralised right now (marked, visible, not skipped for another reason). */
  function neutralised(t) {
    const f = flagSet(t);
    return f.has('noise') && !f.has('skip') && !f.has('del') && !OPTS.countNoise;
  }
  function visible(t) {
    return !flagSet(t).has('del');
  }

  function parseTxns(csvText) {
    const rows = parseCSV(csvText);
    if (!rows.length) return [];
    const head = rows[0];
    const out = [];
    for (let i = 1; i < rows.length; i++) {
      const o = {};
      head.forEach((h, j) => { o[h] = rows[i][j] == null ? '' : rows[i][j]; });
      o.amount = parseFloat(o.amount);
      if (!isFinite(o.amount)) o.amount = 0;
      if (!o.period && isDate(o.date)) o.period = o.date.slice(0, 7);
      out.push(o);
    }
    return out;
  }
  function sortTxns(txns) {
    return txns.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  /** { '2026': csvText, ... } by year of `date`. */
  function splitByYear(txns) {
    const by = {};
    for (const t of sortTxns(txns)) (by[t.date.slice(0, 4)] = by[t.date.slice(0, 4)] || []).push(t);
    const out = {};
    for (const y of Object.keys(by)) out[y] = toCSV(by[y].map(serializeTxn));
    return out;
  }
  function serializeTxn(t) {
    const o = {};
    FIELDS.forEach((f) => { o[f] = t[f] == null ? '' : t[f]; });
    o.amount = round2(+t.amount);
    return o;
  }

  let idSeq = 0;
  function newId(now) {
    now = now || Date.now();
    idSeq = (idSeq + 1) % 1296;
    return 'n' + now.toString(36) + Math.floor(Math.random() * 1679616).toString(36).padStart(4, '0') + idSeq.toString(36);
  }

  /** Build a validated transaction. `accounts` is used to derive the period. */
  function makeTxn(input, accounts, rules, now) {
    const t = Object.assign({ payee: '', note: '', flags: '', mod: '' }, input);
    t.type = t.type === 'income' ? 'income' : 'expense';
    t.amount = round2(+t.amount);
    t.description = String(t.description || '').trim();
    if (!t.id) t.id = newId(now);
    const acct = (accounts || []).find((a) => a.id === t.account);
    if (!t.period && isDate(t.date)) t.period = periodOf(t.date, acct);
    if (!t.category) {
      const c = classify(rules || [], t.description + ' ' + (t.note || ''), t.type, t.account, t.amount);
      t.category = c.category;
      if (c.flags) t.flags = setFlags(t, c.flags.split(/\s+/).filter(Boolean));
    }
    t.mod = new Date(now || Date.now()).toISOString();
    return t;
  }
  function validateTxn(t) {
    const errs = [];
    if (!isDate(t.date)) errs.push('תאריך לא תקין');
    if (!(Math.abs(t.amount) > 0)) errs.push('סכום חסר');
    if (!t.account) errs.push('חסר אמצעי תשלום');
    if (!/^\d{4}-\d{2}$/.test(t.period || '')) errs.push('חודש חשבונאי לא תקין');
    return errs;
  }

  // ------------------------------------------------------------------ categorization
  function buildRules(cfg) {
    return (cfg.rules || []).map((r) => ({
      m: r.match != null ? norm(r.match) : null,
      re: r.re ? new RegExp(r.re) : null,
      type: r.type || null, account: r.account || null, category: r.category,
      flags: r.flags || '',                                   // e.g. 'skip': recognised, but not counted in the totals
      min: r.minAmount != null ? +r.minAmount : null,         // the rule applies from this amount ...
      max: r.maxAmount != null ? +r.maxAmount : null,         // ... up to (not including) this one
    }));
  }
  /** First matching rule wins -> { category, flags }. `amount` is optional; rules with a range need it. */
  function classify(rules, text, type, account, amount) {
    const t = norm(text);
    for (const r of rules) {
      if (r.type && r.type !== type) continue;
      if (r.account && r.account !== account) continue;
      if (r.min != null || r.max != null) {                   // a rule with a range cannot apply to an unknown amount
        if (amount == null) continue;
        const a = Math.abs(+amount);
        if (r.min != null && a < r.min) continue;
        if (r.max != null && a >= r.max) continue;
      }
      if ((r.m && t.includes(r.m)) || (r.re && r.re.test(t))) return { category: r.category, flags: r.flags };
    }
    return { category: type === 'income' ? 'other-in' : 'uncategorized', flags: '' };
  }
  function categorize(rules, text, type, account, amount) {
    return classify(rules, text, type, account, amount).category;
  }
  function txnText(t) {
    return (t.description || '') + ' ' + (t.note || '');
  }
  /** Group transactions whose category is `uncategorized` (or `other-in`) by description. */
  function groupUncategorized(txns) {
    const g = new Map();
    for (const t of txns) {
      if (!counted(t) || (t.category !== 'uncategorized' && t.category !== 'other-in')) continue;
      if (flagSet(t).has('agg')) continue;
      const k = t.type + '|' + t.account + '|' + norm(t.description);
      let e = g.get(k);
      if (!e) g.set(k, (e = { key: k, type: t.type, account: t.account, norm: norm(t.description), sample: t.description, count: 0, sum: 0, ids: [] }));
      e.count++; e.sum += +t.amount; e.ids.push(t.id);
    }
    return [...g.values()].sort((a, b) => b.count - a.count || Math.abs(b.sum) - Math.abs(a.sum));
  }
  /** What the user is likely to want for a description they typed: last use, else the rules. */
  function suggestFor(txns, rules, description, type, account) {
    const n = norm(description);
    if (!n) return null;
    for (let i = txns.length - 1; i >= 0; i--) {
      const t = txns[i];
      if (t.type === type && visible(t) && norm(t.description) === n) {
        return { category: t.category, account: t.account, amount: t.amount, from: 'history' };
      }
    }
    const c = categorize(rules, description, type, account);
    return c === 'uncategorized' || c === 'other-in' ? null : { category: c, from: 'rules' };
  }

  // ------------------------------------------------------------------ aggregation
  /** { [period]: {period, income, expense, balance, byCat:{}, byAccount:{}, count} } for counted transactions. */
  function monthTotals(txns, opts) {
    opts = opts || {};
    const out = {};
    for (const t of txns) {
      if (!counted(t)) continue;
      if (opts.excludeOneoff && (flagSet(t).has('oneoff') || flagSet(t).has('noise'))) continue;     // averages never include a disturbance
      const m = out[t.period] || (out[t.period] = { period: t.period, income: 0, expense: 0, balance: 0, byCat: {}, byAccount: {}, count: 0 });
      const a = +t.amount;
      m[t.type] += a;
      m.byCat[t.category] = (m.byCat[t.category] || 0) + a;
      m.byAccount[t.account] = (m.byAccount[t.account] || 0) + (t.type === 'income' ? a : -a);
      m.count++;
    }
    for (const k of Object.keys(out)) {
      const m = out[k];
      m.income = round2(m.income); m.expense = round2(m.expense); m.balance = round2(m.income - m.expense);
      for (const c of Object.keys(m.byCat)) m.byCat[c] = round2(m.byCat[c]);
    }
    return out;
  }
  /** Categories of amounts that are large but ordinary (a monthly salary is not a disturbance). */
  const ORDINARY_LARGE = ['salary', 'benefits'];
  /**
   * The transactions that look like disturbances: visible, not skipped, not a monthly total, not already marked, an
   * amount of `threshold` or more, and not an ordinary large flow (salary). Works on the data as stored, whatever the switch says.
   */
  function noiseCandidates(txns, threshold, exempt) {
    const ex = new Set(exempt || ORDINARY_LARGE);
    return txns.filter((t) => {
      const f = flagSet(t);
      return !f.has('del') && !f.has('skip') && !f.has('agg') && !f.has('noise') && Math.abs(+t.amount) >= threshold && !ex.has(t.category);
    });
  }
  function periodsBetween(from, to) {
    const out = [];
    for (let p = from; p <= to; p = addMonths(p, 1)) out.push(p);
    return out;
  }
  function allPeriods(totals) {
    return Object.keys(totals).sort();
  }
  /** Mean of `key` over the last `window` eligible months before `before`. */
  function baseline(totals, key, settings, before, window, skip) {
    const ex = new Set(key === 'income' ? settings.avgExcludeIncomeMonths || [] : settings.avgExcludeExpenseMonths || []);
    const from = settings.statsFrom || '0000-00';
    const ps = allPeriods(totals).filter((p) => p >= from && p < before && !ex.has(p) && !(skip && skip.has(p)));        // (skip: months hidden from a chart for a while)
    const use = ps.slice(-(window || settings.avgWindowMonths || 36));
    if (!use.length) return null;
    return round2(use.reduce((s, p) => s + totals[p][key], 0) / use.length);
  }
  /** Running balance (income - expense) from `from`. */
  function cumulative(totals, from, to) {
    let run = 0;
    const out = {};
    for (const p of periodsBetween(from, to)) {
      run += totals[p] ? totals[p].balance : 0;
      out[p] = round2(run);
    }
    return out;
  }
  function categoryTotals(txns, o) {
    o = o || {};
    const m = new Map();
    for (const t of txns) {
      if (!counted(t) || (o.type && t.type !== o.type)) continue;
      if (o.from && t.period < o.from) continue;
      if (o.to && t.period > o.to) continue;
      if (o.account && t.account !== o.account) continue;
      m.set(t.category, (m.get(t.category) || 0) + +t.amount);
    }
    return [...m.entries()].map(([category, total]) => ({ category, total: round2(total) }))
      .sort((a, b) => b.total - a.total);
  }
  function yearTotals(totals) {
    const out = {};
    for (const p of allPeriods(totals)) {
      const y = p.slice(0, 4);
      const e = out[y] || (out[y] = { year: y, income: 0, expense: 0, balance: 0, months: 0 });
      e.income += totals[p].income; e.expense += totals[p].expense; e.months++;
    }
    for (const y of Object.keys(out)) {
      out[y].income = round2(out[y].income); out[y].expense = round2(out[y].expense);
      out[y].balance = round2(out[y].income - out[y].expense);
    }
    return out;
  }

  // ------------------------------------------------------------------ forecast
  function median(a) {
    if (!a.length) return null;
    const s = a.slice().sort((x, y) => x - y), h = s.length >> 1;
    return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
  }

  /**
   * Month-end forecast for `period` (default: the month of `today`).
   *   expected = counted so far + recurring items not yet posted
   *            + card charges that are not posted yet (extrapolated like the old workbook did:
   *              spent so far in the billing cycle / days elapsed * days in the cycle).
   * ctx: { txns, recurring:[], accounts:[], settings:{}, today:'YYYY-MM-DD', period? }
   */
  function forecast(ctx) {
    const today = ctx.today || todayStr();
    const period = ctx.period || today.slice(0, 7);
    const settings = ctx.settings || {};
    const all = ctx.txns.filter(counted);
    const inP = all.filter((t) => t.period === period);
    const sum = (arr) => round2(arr.reduce((s, t) => s + +t.amount, 0));
    const actual = {
      income: sum(inP.filter((t) => t.type === 'income')),
      expense: sum(inP.filter((t) => t.type === 'expense')),
    };
    const pending = [];
    const acct = (id) => (ctx.accounts || []).find((a) => a.id === id);

    // recurring items; loans and the mortgage are compared per account, because the history holds
    // them as one monthly total
    const perAccount = {};
    for (const it of ctx.recurring || []) {
      if (!it.active || (it.endMonth && it.endMonth < period)) continue;
      if (it.kind === 'loan') {
        const e = perAccount[it.account] || (perAccount[it.account] = { total: 0, items: [], type: it.type });
        e.total += +it.amount; e.items.push(it);
        continue;
      }
      const m = it.match ? norm(it.match) : null;
      // posted: its description is there, or a row of the same kind, category and about its amount (the bank names a salary by its payer,
      // the workbook's rows just said "salary", so the name alone would leave a salary that arrived on the list of what is still expected)
      const byAmount = (t) => it.category && it.category !== 'uncategorized' && t.category === it.category && Math.abs(t.amount - it.amount) <= it.amount * 0.3;
      const posted = inP.some((t) => t.type === it.type && (m ? norm(t.description).includes(m) || byAmount(t) : byAmount(t)));
      if (!posted) {
        pending.push({ kind: 'recurring', id: it.id, name: it.name, type: it.type, amount: round2(+it.amount),
          date: clampDay(period, it.dayOfMonth || 1), account: it.account, category: it.category });
      }
    }
    for (const id of Object.keys(perAccount)) {
      const e = perAccount[id];
      // the history holds them in their own account; a bank import holds them in the bank with the same category
      const posted = sum(inP.filter((t) => t.type === e.type && (t.account === id || t.category === e.items[0].category)));
      const rest = round2(e.total - posted);
      if (rest > 0.5) {
        pending.push({ kind: 'loan', id: 'acct-' + id, name: (acct(id) || {}).name || id, type: e.type, amount: rest,
          date: clampDay(period, e.items[0].dayOfMonth || 1), account: id, category: e.items[0].category,
          detail: e.items.map((i) => i.name + ' ' + i.amount).join(', ') });
      }
    }

    // credit cards
    const prev = addMonths(period, -1);
    for (const a of ctx.accounts || []) {
      if (a.type !== 'card') continue;
      const hist = [];
      for (let i = 1; i <= 4; i++) {
        const p = addMonths(period, -i);
        const s = all.filter((t) => t.account === a.id && t.period === p && t.type === 'expense');
        if (s.length) hist.push(sum(s));
      }
      if (hist.length < 2) continue;                       // a card that is no longer in use
      const mine = inP.filter((t) => t.account === a.id && t.type === 'expense');
      const itemized = mine.some((t) => !flagSet(t).has('agg'));
      const postedAmt = sum(mine);
      const B = a.billingDay || 10;
      const cycleEnd = clampDay(period, B), cycleStart = clampDay(prev, B);
      const cycleDays = dayNum(cycleEnd) - dayNum(cycleStart);
      let est = null, basis = null;
      if (mine.length && !itemized) continue;              // the whole statement is already in
      const asOf = today < cycleEnd ? today : cycleEnd;
      const elapsed = Math.max(1, dayNum(asOf) - dayNum(cycleStart));
      if (itemized) {
        est = (postedAmt / elapsed) * cycleDays; basis = 'itemized';
      } else if (today < cycleEnd) {
        const input = (settings.cardCycle || {})[a.id];    // "charged so far this cycle", typed by the owner
        if (input && input.asOf >= cycleStart && input.asOf <= cycleEnd) {
          est = (+input.amount / Math.max(1, dayNum(input.asOf) - dayNum(cycleStart))) * cycleDays;
          basis = 'cycle-input';
        }
      }
      if (est == null) { est = median(hist.slice(0, 3)); basis = 'history'; }
      if (est != null) {
        const rest = round2(est - (itemized ? postedAmt : 0));
        if (rest > 0.5) pending.push({ kind: 'card', id: 'card-' + a.id, name: a.name, type: 'expense', amount: rest,
          date: cycleEnd, account: a.id, category: 'credit-cards', basis });
      }
    }

    pending.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
    const pend = (type) => round2(pending.filter((p) => p.type === type).reduce((s, p) => s + p.amount, 0));
    const totals = monthTotals(ctx.txns, { excludeOneoff: true });
    const base = { expense: baseline(totals, 'expense', settings, period), income: baseline(totals, 'income', settings, period) };
    const expectedExpense = round2(actual.expense + pend('expense'));
    const expectedIncome = round2(actual.income + pend('income'));
    return {
      period, today, actual, pending,
      pendingExpense: pend('expense'), pendingIncome: pend('income'),
      expectedExpense, expectedIncome, expectedBalance: round2(expectedIncome - expectedExpense),
      baseline: base,
      vsBaseline: base.expense ? { diff: round2(expectedExpense - base.expense), pct: (expectedExpense - base.expense) / base.expense } : null,
      dayOfMonth: today.slice(0, 7) === period ? +today.slice(8, 10) : null,
      daysInMonth: daysInMonth(period),
    };
  }

  // ------------------------------------------------------------------ sync merge
  const sameTxn = (a, b) => FIELDS.every((f) => String(a[f] == null ? '' : a[f]) === String(b[f] == null ? '' : b[f]));
  /** Union by id; the newer `mod` wins; on a tie the remote copy wins. */
  function mergeTxns(local, remote) {
    const m = new Map(local.map((t) => [t.id, t]));
    let added = 0, updated = 0;
    for (const r of remote) {
      const l = m.get(r.id);
      if (!l) { m.set(r.id, r); added++; }
      else if (!sameTxn(l, r) && String(r.mod || '') >= String(l.mod || '')) { m.set(r.id, r); updated++; }
    }
    return { txns: [...m.values()], added, updated };
  }

  // ------------------------------------------------------------------ formatting
  function fmtMoney(n, o) {
    o = o || {};
    if (n == null || !isFinite(n)) return '—';
    const dec = o.dec != null ? o.dec : (Math.abs(n) >= 1000 && !o.cents ? 0 : 2);
    const s = Math.abs(n).toLocaleString('he-IL', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    return (n < 0 ? '‎-' : o.plus && n > 0 ? '‎+' : '') + s + (o.noSymbol ? '' : ' ₪');
  }
  const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  function monthName(ym, short) {
    const n = MONTHS[+ym.slice(5, 7) - 1];
    return short ? n.slice(0, 3) + ' ' + ym.slice(2, 4) : n + ' ' + ym.slice(0, 4);
  }

  // ------------------------------------------------------------------ the days of a month (the drill-down of a chart)
  /**
   * The day columns for the rows of one accounting month `period`: a row's day is its `date`. A card's statement covers the days from the
   * 10th of the month before to the 9th (so its rows are dated in the month before the period too), and an installment keeps the date of
   * the original deal, so: the days run from the first date found in the month before the period (or the 1st of the period, whichever is
   * earlier) to the last day of the period; a date before the month before the period is one "earlier" column, a date after the period one
   * "later" column (each only when a row has it). Returns { keys, bucketOf(date) }: keys are 'YYYY-MM-DD', then maybe 'earlier' first and 'later' last.
   */
  function dayAxis(period, dates, unit) {
    const prev = addMonths(period, -1), winStart = prev + '-01', first = period + '-01', last = clampDay(period, 31);
    let min = first, hasEarlier = false, hasLater = false;
    for (const d of dates || []) {
      if (d < winStart) hasEarlier = true;
      else if (d > last) hasLater = true;
      else if (d < min) min = d;
    }
    const keys = [];
    if (hasEarlier) keys.push('earlier');
    for (let d = min; d <= last; d = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + 1)).toISOString().slice(0, 10)) keys.push(d);
    if (hasLater) keys.push('later');
    const dayOf = (d) => (d < winStart ? 'earlier' : d > last ? 'later' : d < min ? min : d);
    if (unit !== 'week') return { keys, bucketOf: dayOf };
    // by week (Sunday to Saturday): a column is the Sunday that starts the week; a week is cut by the days of the axis, the dates outside stay as they were
    const sunday = (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) - new Date(d + 'T00:00:00Z').getUTCDay())).toISOString().slice(0, 10);
    const wk = [];
    for (const k of keys) { const w = k === 'earlier' || k === 'later' ? k : sunday(k); if (!wk.includes(w)) wk.push(w); }
    return { keys: wk, unit: 'week', bucketOf: (d) => { const b = dayOf(d); return b === 'earlier' || b === 'later' ? b : sunday(b); } };
  }

  // ------------------------------------------------------------------ the stock market
  /** The stock market by accounting month, from the securities account (the broker's realized results, see importer.js): gains (income
   * `capital-gains`), losses (expense `capital-loss`) and the tax on them (expense `capital-costs`, a refund is negative), and `net`, the
   * result after tax. Only rows that count. { 'YYYY-MM': { gains, losses, tax, net } } */
  function marketMonths(txns) {
    const out = {};
    for (const t of txns) {
      if (t.account !== 'securities' || !counted(t)) continue;
      const e = out[t.period] || (out[t.period] = { gains: 0, losses: 0, tax: 0, net: 0 });
      const a = +t.amount;
      if (t.category === 'capital-gains') e.gains += a; else if (t.category === 'capital-loss') e.losses += a; else e.tax += a;
    }
    for (const e of Object.values(out)) { e.gains = round2(e.gains); e.losses = round2(e.losses); e.tax = round2(e.tax); e.net = round2(e.gains - e.losses - e.tax); }
    return out;
  }

  // ------------------------------------------------------------------ the credit cards
  // the country codes a card statement puts at the end of a foreign merchant's name ("ALIEXPRESS LUXEMBOURG LU"); IL is Israel, so not here
  const COUNTRIES = new Set('AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IN IQ IR IS IT JM JO JP KE KG KH KM KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NZ OM PA PE PG PH PK PL PT PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SN SO SR SV SY SZ TD TG TH TJ TM TN TO TR TT TW TZ UA UG US UY UZ VA VC VE VN WS XK YE ZA ZM ZW'.split(' '));
  /** Is this a purchase abroad? What the card's own statement says (the note "חיוב עסקת חו"ל בש"ח" of Max, "רכישה בחו"ל" of Isracard), else a merchant name that ends with a
   * country code after a space (two or more words, Latin letters). Checked against every foreign sheet of the Max exports of 2022-2026: all 585 of their rows are found, and the
   * 14 others it finds are foreign purchases that the statement lists in its regular sheet. A merchant in Israel never ends with a code ("BP", "YES", "COFIZZ"). */
  function isAbroad(t) {
    if (/חו"ל/.test(t.note || '')) return true;
    const w = String(t.description || '').trim().split(/\s+/);
    return w.length >= 2 && COUNTRIES.has(w[w.length - 1]) && /[A-Za-z]/.test(t.description);
  }

  /** What was spent on the given card accounts by accounting month: the rows that count (an itemized purchase and a card's monthly total alike; a refund is
   * a negative expense), `total` over all of them and `byCard` per card; with `opts.abroad` only the purchases abroad (a card's monthly total has no detail,
   * so a month that has only that has none). { 'YYYY-MM': { total, byCard: { id: amount } } } */
  function cardMonths(txns, ids, opts) {
    const set = new Set(ids), out = {}, abroad = !!(opts && opts.abroad);
    for (const t of txns) {
      if (t.type !== 'expense' || !set.has(t.account) || !counted(t)) continue;
      if (abroad && (flagSet(t).has('agg') || !isAbroad(t))) continue;
      const e = out[t.period] || (out[t.period] = { total: 0, byCard: {} });
      const a = +t.amount;
      e.total += a; e.byCard[t.account] = (e.byCard[t.account] || 0) + a;
    }
    for (const e of Object.values(out)) { e.total = round2(e.total); for (const k of Object.keys(e.byCard)) e.byCard[k] = round2(e.byCard[k]); }
    return out;
  }

  return {
    FIELDS, norm, merchantKeyer, round2, todayStr, daysInMonth, addMonths, dayNum, clampDay, isDate, periodOf,
    parseCSV, toCSV, parseTxns, splitByYear, sortTxns, serializeTxn, flagSet, setFlags, counted, shown, neutralised, setOptions, noiseCandidates, ORDINARY_LARGE, visible,
    newId, makeTxn, validateTxn, buildRules, classify, categorize, txnText, groupUncategorized, suggestFor,
    monthTotals, periodsBetween, allPeriods, baseline, cumulative, categoryTotals, yearTotals,
    forecast, mergeTxns, fmtMoney, monthName, MONTHS, median, marketMonths, cardMonths, isAbroad, dayAxis,
  };
});
