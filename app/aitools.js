/* The tools an AI may ask for (window.AiTools, also a Node module: the MCP server in mcp/ uses the same code).
 * Pure: every function takes `book` = { txns (counted), categories, accounts, catName, accountName, today, first } and returns plain data.
 * The AI never sees the transactions as a whole: it asks for a total or a search and gets back only that result. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logic.js'), require('./insights.js'));
  else root.AiTools = factory(root.Finance, root.Insights);
}(typeof self !== 'undefined' ? self : this, function (F, N) {
  'use strict';
  const r2 = (x) => Math.round(x * 100) / 100;
  const inRange = (t, from, to) => (!from || t.period >= from) && (!to || t.period <= to);

  function pick(book, a) {
    const cats = a.category ? String(a.category).split(',').map((s) => s.trim()).filter(Boolean) : [];
    const text = a.text ? F.norm(a.text) : '';
    return book.txns.filter((t) =>
      (!a.type || t.type === a.type) && inRange(t, a.from, a.to) &&
      (!cats.length || cats.includes(t.category)) && (!a.account || t.account === a.account) &&
      (!text || F.norm(`${t.description} ${t.payee}`).includes(text)) &&
      (a.min_amount == null || t.amount >= a.min_amount) && (a.max_amount == null || t.amount <= a.max_amount));
  }

  function overview(book) {
    const last = book.txns.reduce((m, t) => (t.period > m ? t.period : m), '');
    return {
      today: book.today, first_month: book.first, last_month: last, transactions: book.txns.length,
      categories: book.categories.map((c) => ({ id: c.id, name: c.name, type: c.type })),
      accounts: book.accounts.map((a) => ({ id: a.id, name: a.name, type: a.type })),
      note: 'Amounts are in shekels. Months are accounting months (YYYY-MM). Rows marked skip/del/noise are already left out. Fuel has no category of its own: it sits in "energy" with electricity and gas, so search it by merchant text (for example the names of fuel stations).',
    };
  }

  function summarize(book, a) {
    const rows = pick(book, { ...a, type: a.type || 'expense' });
    const by = a.group_by || 'month';
    const keyOf = { month: (t) => t.period, year: (t) => t.period.slice(0, 4), category: (t) => book.catName(t.category), account: (t) => book.accountName(t.account), merchant: (t) => (t.description || '').trim() }[by];
    if (!keyOf) throw new Error('group_by must be month, year, category, account or merchant');
    const m = new Map();
    for (const t of rows) { const k = keyOf(t); const g = m.get(k) || { key: k, total: 0, count: 0 }; g.total += t.amount; g.count++; m.set(k, g); }
    let groups = [...m.values()].map((g) => ({ ...g, total: r2(g.total) }));
    groups = by === 'month' || by === 'year' ? groups.sort((x, y) => (x.key < y.key ? -1 : 1)) : groups.sort((x, y) => y.total - x.total);
    const total = r2(rows.reduce((s, t) => s + t.amount, 0));
    const months = new Set(rows.map((t) => t.period)).size;
    return { type: a.type || 'expense', group_by: by, total, transactions: rows.length, months_with_data: months, average_per_month_with_data: months ? r2(total / months) : 0, groups: groups.slice(0, a.limit || 60) };
  }

  function search(book, a) {
    const rows = pick(book, a).sort((x, y) => (x.date < y.date ? 1 : -1));
    const limit = Math.min(a.limit || 40, 200);
    return {
      matched: rows.length, total: r2(rows.reduce((s, t) => s + t.amount, 0)),
      transactions: rows.slice(0, limit).map((t) => ({ date: t.date, period: t.period, type: t.type, amount: t.amount, category: book.catName(t.category), account: book.accountName(t.account), description: t.description, payee: t.payee || undefined, note: t.note || undefined })),
    };
  }

  function ask(book, question) {
    const r = N.parse(question, book);
    const ans = N.answer(N.run(r.spec, book.txns, book), book, r);
    return { understood: r.understood !== false, answer: ans.paras.map((p) => p.replace(/\*\*/g, '')).join('\n\n'), ignored: r.ignored || [], notes: r.notes || [] };
  }

  return { pick, overview, summarize, search, ask };
}));
