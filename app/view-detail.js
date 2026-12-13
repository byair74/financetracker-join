/* Breakdown of a month's income or expenses, opened from the summary card. One sheet, drilled level by level, each tap one level
 * deeper and a way back to the level above:
 *   expenses -> by payment method (each card, the bank, loans, cash ...)   [default]  or  by category
 *      a payment method -> its categories
 *         a category -> its transactions, or the same grouped by merchant
 *      (by category: a category -> its transactions in every payment method)
 *   income -> by category -> the category's transactions
 * The levels that list payment methods or categories read as thick ranked bars or a doughnut, and always have a table that
 * doubles as the legend and adds up to the summary line.
 * Every level also has a TREND view (the switch at the top): one stacked column per month over all the time (or 12 / 24 months) of
 * what that level splits (payment methods, categories, a category's payment methods or just the category), in a chart that scrolls
 * sideways with a tooltip only on a tap on a column; the legend drills down like the rows do. */
(function () {
  'use strict';
  const F = window.Finance, S = window.Store;
  const { html, setHTML, icon, $, $$, money, openSheet, pref, raw, hideBtn, collate, rankSort, txSort, RANK_SORTS, TX_SORTS, sortToggle, sortTx } = window.UI;
  window.Views = window.Views || {};

  const NEUTRAL_KEYS = window.Charts.NEUTRAL;
  // The colour that an item had in the chart or the split it was seen in: a legend entry or a row that is opened to its own trend keeps its colour
  // there (a category or a payment method; keys are prefixed, 'cash' is both an account and a category).
  const colorMemo = new Map();
  const memo = (dim, key, color) => { if (key && color && (dim === 'account' || dim === 'category')) colorMemo.set((dim === 'account' ? 'a:' : 'c:') + key, color); };
  /** Stable colours: a category keeps its saved slot, a payment method its place in accounts.json (six at most). */
  function slotColours(dim, rows) {
    if (dim === 'category') {
      const top = rows.filter((r) => r.total > 0 && !NEUTRAL_KEYS.has(r.key)).slice(0, 6).map((r) => r.key);
      return window.Charts.assignColors(top, S.data.settings.categoryColors);
    }
    const present = S.data.accounts.map((a) => a.id).filter((id) => rows.some((r) => r.key === id && r.total > 0)).slice(0, 6);
    const out = {};
    present.forEach((id, i) => { out[id] = window.Charts.CAT_SLOTS[i]; });
    return out;
  }

  /**
   * The stacked series of a trend chart: `rows` are counted transactions (already limited to what is shown), `periods` the months,
   * dim 'account' | 'category' (the six largest, the rest as "אחר") or 'single' (just the category `single`).
   * Returns { series: [{ key, label, color, data }], total }. Used by the breakdown sheet and by the trend card on the main page.
   */
  Views.trendSeries = function (rows, periods, dim, single, keyOf, acct) {
    const C = window.Charts.css();
    const idx = new Map(periods.map((p, i) => [p, i]));
    const per = new Map();
    for (const t of rows) {
      const i = idx.get(keyOf ? keyOf(t) : t.period);
      if (i == null) continue;
      const k = dim === 'single' ? single : dim === 'account' || dim === 'accountTotal' ? t.account : t.category;
      if (!per.has(k)) per.set(k, periods.map(() => 0));
      per.get(k)[i] += +t.amount;
    }
    const ranked = [...per].map(([key, data]) => ({ key, data, total: F.round2(data.reduce((x, v) => x + v, 0)) })).sort((a, b) => b.total - a.total);
    let top = ranked, rest = [];
    if (dim !== 'single' && dim !== 'accountTotal') {
      top = ranked.filter((r) => r.total > 0 && !(dim === 'category' && NEUTRAL_KEYS.has(r.key))).slice(0, 6);
      const keep = new Set(top.map((r) => r.key));
      rest = ranked.filter((r) => !keep.has(r.key));
    }
    const slots = dim === 'account' || dim === 'accountTotal' ? slotColours('account', top) : window.Charts.assignColors(top.map((r) => r.key), S.data.settings.categoryColors);
    const series = top.map((r) => {
      const own = slots[r.key] != null ? C.slots[slots[r.key]] : C.other;
      // a category opened from a legend entry or a row keeps the colour of what was opened: the payment method it is seen in (a legend entry of the
      // stack by payment method), else its own colour in the stack by category
      if (dim === 'single') return { key: r.key, label: S.catName(r.key), color: (acct && colorMemo.get('a:' + acct)) || colorMemo.get('c:' + r.key) || own, data: r.data.map(F.round2) };
      if (dim === 'accountTotal') return { key: r.key, label: S.accountName(r.key), color: colorMemo.get('a:' + r.key) || own, data: r.data.map(F.round2) };      // one payment method on its own: its own colour
      memo(dim, r.key, own);
      return { key: r.key, label: dim === 'account' ? S.accountName(r.key) : S.catName(r.key), color: own, data: r.data.map(F.round2) };
    });
    if (rest.length) series.push({ key: '', label: 'אחר', color: C.other, data: periods.map((_, i) => F.round2(rest.reduce((x, r) => x + r.data[i], 0))) });
    return { series, total: F.round2(series.reduce((x, r) => x + r.data.reduce((y, v) => y + v, 0), 0)) };
  };

  /** opts: { account, cat } start inside a payment method / a category (with a way back to the month's split); { trend: true } opens the trend view. */
  Views.openBreakdown = function (type, month, opts) {
    opts = opts || {};
    const isExp = type === 'expense';
    const NEUTRAL = window.Charts.NEUTRAL;
    let st = { acct: opts.account || '', cat: opts.cat || '' };   // where we are: the month, one payment method, one category
    const trail = (opts.account || opts.cat) ? [{ acct: '', cat: '' }] : [];                // the levels above, for the way back
    let by = isExp && pref('breakdownBy') !== 'category' ? 'account' : 'category';     // the first level of the expenses
    let mode = pref('breakdownMode') === 'pie' ? 'pie' : 'bars';
    let recat = '';                                                                // the transaction whose category is being changed (its row shows the picker)
    let mfilter = '';                                                              // at a category: the merchant whose transactions are listed (none: all of them)
    let lastMerchants = [];                                                        // the merchant keys of the rows on screen, by position

    let bview = opts.trend ? 'trend' : 'month';                                    // this month's split, or its trend over the months (opens on the month unless asked)
    const countedRows = () => S.data.txns.filter((t) => F.counted(t) && t.type === type);
    let allRows = countedRows(), mkey = F.merchantKeyer(allRows);                                                   // refreshed on every draw: a row can be neutralised while the sheet is open
    const isAgg = (t) => F.flagSet(t).has('agg');
    const scopeRows = (s) => allRows.filter((t) => (!s.acct || t.account === s.acct) && (!s.cat || t.category === s.cat));
    const rowsOf = (s) => scopeRows(s).filter((t) => t.period === month);
    const sumOf = (rows) => F.round2(rows.reduce((x, t) => x + +t.amount, 0));
    const typeName = isExp ? 'הוצאות' : 'הכנסות';

    /** [{ key, total, count, detailed }] largest first, for the payment methods or the categories of some rows. */
    const group = (rows, dim) => {
      const m = new Map();
      const longDate = dim === 'txn' && new Set(rows.map((t) => t.period)).size > 1;          // several months: the date carries the year
      const dateOf = (d) => window.UI.shortDate(d) + (longDate ? '/' + d.slice(2, 4) : '');
      for (const t of rows) {
        const k = dim === 'account' ? t.account : dim === 'txn' ? t.id : dim === 'merchant' ? mkey(t) : t.category;
        const e = m.get(k) || { key: k, name: (t.description || '(ללא תיאור)') + (dim === 'txn' ? ' · ' + dateOf(t.date) : ''), total: 0, count: 0, detailed: false };
        if (dim === 'merchant' && (t.description || '').length > e.name.length) e.name = t.description;               // the longest spelling names the merchant
        e.total += +t.amount; e.count++; if (!isAgg(t)) e.detailed = true;
        m.set(k, e);
      }
      return [...m.values()].map((e) => Object.assign(e, { total: F.round2(e.total) })).filter((e) => e.total !== 0).sort((a, b) => b.total - a.total);
    };
    const label = (dim, e) => {
      if (dim === 'merchant' || dim === 'txn') return e.name;
      if (dim === 'category') return S.catName(e.key);
      const a = S.account(e.key);
      return S.accountName(e.key) + (a && a.type === 'card' && !e.detailed ? ' · סכום חודשי בלבד' : '');
    };
    const merchantKey = (t) => mkey(t);
    /** The merchants of some rows. When one description is (nearly) all of them (two salaries both called "משכורת") that says nothing, so
     * they are told apart by size: the amounts fall in two groups (two-means on their logarithms; a group is a source of income), and
     * a row of another description whose amount is near a group (within 1.6 times) joins it, so the payers' own names (a company, a municipality) are
     * the sources' names, found in the category's rows of any month. A row far from both (a holiday gift) stays what it is.
     * Salary only: when the generic description is no longer 90% of the money because newer rows carry the payer's own name (the bank's
     * rows say the payer's name, the workbook's older ones just "משכורת"), a description with at least 4 rows in two groups (2 or more on each
     * side) is told apart by size the same way, provided a row of another description falls in one of the groups: the named rows join
     * them. (Other income categories keep their descriptions: a repeated description with varied amounts is not two payers.)
     * Nothing to tell apart by size: each transaction is an item, with its date (only for the 90% case). Returns { dim, groups, keyOf }
     * (keyOf: a row's item). */
    const byMerchant = (rows, cat) => {
      const g = group(rows, 'merchant');
      const sum = g.reduce((x, r) => x + r.total, 0);
      const plain = { dim: 'merchant', groups: g, keyOf: merchantKey };
      if (rows.length < 2 || !(sum > 0)) return plain;
      const lg = (t) => Math.log(+t.amount);
      const domOf = (key) => rows.filter((t) => merchantKey(t) === key && +t.amount > 0);
      const sideOf = (c, t) => (Math.abs(lg(t) - c[0]) <= Math.abs(lg(t) - c[1]) ? 0 : 1);
      /** The centres [low, high] (logarithms) of two size groups of some rows, or null when they are not at least 1.6 times apart. */
      const twoSizes = (dom) => {
        if (dom.length < 2) return null;
        let c = [Math.min(...dom.map(lg)), Math.max(...dom.map(lg))];
        if (Math.exp(c[1] - c[0]) < 1.6) return null;
        for (let i = 0; i < 12; i++) {
          const part = [[], []];
          dom.forEach((t) => part[sideOf(c, t)].push(lg(t)));
          c = part.map((x, k) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : c[k]));
        }
        return Math.exp(c[1] - c[0]) >= 1.6 ? c : null;
      };
      if (isExp) return plain;                                                  // expenses: a merchant is a merchant (a store that is 96% of a category is not "two sources", and its sizes would be named by other stores)
      let domKey = g[0].key, c = null;
      const nearlyAll = g[0].total > 0.9 * sum;
      if (nearlyAll) c = twoSizes(domOf(domKey));
      else if (cat === 'salary') {
        // the first description (by money) with at least 4 rows, 2 or more in each size group, and some row of another description that
        // falls in a group: the generic name of the older rows, whatever the named ones come to
        for (const e of g) {
          const d = domOf(e.key), cc = d.length >= 4 ? twoSizes(d) : null;
          if (!cc || d.filter((t) => sideOf(cc, t) === 0).length < 2 || d.filter((t) => sideOf(cc, t) === 1).length < 2) continue;
          if (rows.some((t) => merchantKey(t) !== e.key && +t.amount > 0 && Math.abs(lg(t) - cc[sideOf(cc, t)]) <= Math.log(1.6))) { domKey = e.key; c = cc; break; }
        }
        if (!c) return plain;
      } else return plain;
      if (c) {
        const near = (t, k) => +t.amount > 0 && Math.abs(lg(t) - c[k]) <= Math.log(1.6);
        const side = (t) => sideOf(c, t);
        const keyOf = (t) => (merchantKey(t) === domKey || near(t, side(t)) ? 'src' + side(t) : merchantKey(t));
        const domName = (g.find((e) => e.key === domKey) || g[0]).name;
        const names = [0, 1].map((k) => {                                    // the most common other description near the group, in any month
          const seen = new Map();
          allRows.filter((t) => t.category === cat && merchantKey(t) !== domKey && near(t, k) && side(t) === k).forEach((t) => seen.set(t.description, (seen.get(t.description) || 0) + 1));
          const best = [...seen].sort((a, b) => b[1] - a[1])[0];
          return best ? best[0].replace(/\s*בע"?מ\s*$/, '') : domName + ' · ' + (k ? 'גבוהה' : 'נמוכה');
        });
        const m = new Map();
        for (const t of rows) {
          const k = keyOf(t);
          const e = m.get(k) || { key: k, name: k === 'src0' ? names[0] : k === 'src1' ? names[1] : t.description || '(ללא תיאור)', total: 0, count: 0, detailed: true };
          e.total += +t.amount; e.count++; m.set(k, e);
        }
        const groups = [...m.values()].map((e) => Object.assign(e, { total: F.round2(e.total) })).filter((e) => e.total !== 0).sort((a, b) => b.total - a.total);
        return { dim: 'merchant', groups, keyOf };
      }
      const t = group(rows, 'txn');
      return t.length > 1 ? { dim: 'txn', groups: t, keyOf: (x) => x.id } : plain;
    };
    const colours = slotColours;

    const levelOf = (s) => (s.cat ? 'cat' : s.acct ? 'acct' : 'root');
    const nameOf = (s) => (s.cat ? S.catName(s.cat) + (s.acct ? ' · ' + S.accountName(s.acct) : '') : s.acct ? S.accountName(s.acct) : typeName);

    let lastPie = null;                                                                   // what the doughnut is drawn from
    let redetail = () => {};                                                              // redraws the detail under the trend chart (set by draw)
    /** Payment methods, categories or merchants as thick bars or a doughnut, the table that is also its legend, and a hint.
     * Used by the month view and, for the whole range, by the trend view. `drill`: true: a row opens the next level; 'filter': a row
     * picks a merchant (`sel`, its key) whose transactions are listed below; false: rows do nothing. */
    const splitBlock = (groups, dim, total, drill, sel) => {
      const C = window.Charts.css();
      const merch = dim === 'merchant' || dim === 'txn';
      const slots = merch ? {} : colours(dim, dim === 'account' ? groups.filter((r) => r.total > 0).slice(0, 6) : groups);   // the six largest take the colours, as in the trend chart
      // merchants: the six largest take the colours and the rest become one grey "אחר" slice; transactions are each their own slice
      // (the point of that split is to see every one), so the colours repeat in turn and the table, with the name and date, tells them apart
      const own = dim === 'txn' ? groups.length : 6, pal = window.Charts.CAT_SLOTS;
      if (merch) groups.slice(0, own).forEach((r, i) => { slots[r.key] = pal[i % pal.length]; });
      const vis = groups.filter((r) => !hrows.has(r.key)), hidn = groups.filter((r) => hrows.has(r.key));
      lastVis = vis.length;
      const canHide = vis.length > 1;
      if (hidn.length) total = F.round2(vis.reduce((x, r) => x + r.total, 0));                 // the shares and the centre of the doughnut are of what is shown
      lastPie = { groups: vis, dim, slots };
      for (const r of groups) if (slots[r.key] != null) memo(dim, r.key, C.slots[slots[r.key]]);
      const dimName = dim === 'account' ? 'אמצעי תשלום' : dim === 'merchant' ? (isExp ? 'בית עסק' : 'מקור') : dim === 'txn' ? 'תנועה' : 'קטגוריה';
      const share = (v) => (total ? Math.round((v / total) * 100) : 0);
      const counts = vis.reduce((x, r) => x + r.count, 0);
      const max = Math.max(...vis.map((r) => Math.abs(r.total)), 1);
      const filter = drill === 'filter', live = !!drill;
      const chev = drill === true ? icon('chevL', 'chev') : '';
      const attr = (r, i) => (filter ? 'data-merchant="' + i + '"' : 'data-item="' + r.key + '"');
      const open = (r, i, tag, cls) => raw(live ? tag + ' type="button" class="' + cls + '" ' + attr(r, i) + (filter && r.key === sel ? ' aria-pressed="true"' : '') : 'div class="' + cls + '"');
      // the order of the list: by amount (as the groups come) or by name; a row keeps its index of the amount order (the taps use it)
      const ord = groups.map((r, i) => i);
      if (rankSort() === 'name') ord.sort((a, b) => collate(label(dim, groups[a]), label(dim, groups[b])));
      const bars = html`<ul class="bars thick ${type}">${ord.map((i) => { const r = groups[i]; return hrows.has(r.key) ? '' : html`<li class="${canHide ? 'hx' : ''}"><${open(r, i, 'button', 'rowbtn')}>
        <div class="top"><span class="nm">${label(dim, r)}${filter && r.count > 1 ? html` <span class="small">· ${r.count} תנועות</span>` : ''}</span><span><span class="num">${money(r.total, { dec: 0 })}</span> <span class="small">${share(r.total)}%</span> ${chev}</span></div>
        <div class="track"><div class="fill" style="width:${Math.max(1, (Math.abs(r.total) / max) * 100)}%"></div></div></${raw(live ? 'button' : 'div')}>${canHide ? hideBtn('data-hrow', r.key) : ''}</li>`; })}</ul>`;
      const pie = html`<div class="donut-wrap"><canvas id="bd-pie" role="img" aria-label="${dimName}"></canvas>
        <div class="donut-center"><span class="small">${hidn.length ? 'בלי המוסתרים' : 'סה"כ'}</span><b class="num">${money(total, { dec: 0 })}</b></div></div>`;
      const table = html`<div class="tbl-wrap"><table id="bd-table"><thead><tr><th>${dimName}</th><th class="n">סכום</th><th class="n">אחוז</th><th class="n">תנועות</th>${drill === true ? html`<th></th>` : ''}${mode === 'pie' && canHide ? html`<th></th>` : ''}</tr></thead><tbody>
        ${ord.map((i) => { const r = groups[i]; return hrows.has(r.key) ? '' : html`<tr ${raw(live ? attr(r, i) + ' tabindex="0"' + (filter && r.key === sel ? ' class="sel"' : '') : '')}>
          <td>${mode === 'pie' ? html`<i class="sw" style="background:${slots[r.key] != null ? C.slots[slots[r.key]] : C.other}"></i>` : ''}${label(dim, r)}</td>
          <td class="n">${money(r.total, { dec: 0, noSymbol: true })}</td><td class="n">${share(r.total)}%</td><td class="n">${r.count}</td>${drill === true ? html`<td class="chev">${chev}</td>` : ''}${mode === 'pie' && canHide ? html`<td class="chev">${hideBtn('data-hrow', r.key)}</td>` : ''}</tr>`; })}</tbody>
        <tfoot><tr class="tot"><td>${hidn.length ? 'סה"כ בלי המוסתרים' : 'סה"כ'}</td><td class="n"><span class="num">${money(total, { dec: 0, noSymbol: true })}</span></td><td class="n">100%</td><td class="n">${counts}</td>${drill === true ? html`<td></td>` : ''}${mode === 'pie' && canHide ? html`<td></td>` : ''}</tr></tfoot></table></div>`;
      const hint = !live ? '' : filter ? (dim === 'txn' ? 'לחיצה על תנועה מציגה רק אותה, ולחיצה נוספת מחזירה את כולן.' : (isExp ? 'לחיצה על בית עסק מציגה רק את התנועות שלו' : 'לחיצה על מקור מציגה רק את התנועות שלו') + ', ולחיצה נוספת מחזירה את כולן.') : dim === 'account' ? 'לחיצה על כרטיס או אמצעי תשלום מציגה את החלוקה שלו לקטגוריות.' : 'לחיצה על קטגוריה מציגה את התנועות שלה.';
      const hidChips = window.Charts.hiddenRow(hidn.map((r) => r.key), (k) => label(dim, groups.find((r) => r.key === k)), 'row');
      const sorter = groups.length > 1 ? sortToggle('data-rsort', rankSort(), RANK_SORTS) : '';
      return html`${sorter}${hidChips}${mode === 'bars' ? bars : pie}<h3 style="font-size:15px;margin:14px 2px 4px">טבלה</h3>${table}${hint ? html`<p class="small" style="margin:10px 2px 0">${hint}</p>` : ''}`;
    };
    const modeToggle = () => html`<div class="toggle" role="group" aria-label="סוג גרף" style="margin-bottom:12px">
      <button type="button" data-mode="bars" aria-pressed="${mode === 'bars'}">עמודות</button><button type="button" data-mode="pie" aria-pressed="${mode === 'pie'}">עוגה</button></div>`;

    const viewToggle = () => html`<div class="toggle" role="group" aria-label="תצוגה" style="margin-bottom:10px">
      <button type="button" data-bview="month" aria-pressed="${bview === 'month'}">החודש</button><button type="button" data-bview="trend" aria-pressed="${bview === 'trend'}">מגמה לאורך זמן</button></div>`;
    const byToggle = () => html`<div class="toggle" role="group" aria-label="חלוקה" style="margin-bottom:10px">
      <button type="button" data-by="account" aria-pressed="${by === 'account'}">לפי אמצעי תשלום</button><button type="button" data-by="category" aria-pressed="${by === 'category'}">לפי קטגוריה</button></div>`;
    const TREND_SLOT = 56;                                                                  // the width of a month in the trend chart
    const trendRange = () => { const v = pref('bdTrendMonths'); return v === 12 || v === 24 ? v : 0; };         // 0 = all the time
    let lastTrend = null;                                                                   // what the chart below is drawn from
    let tpick = '';                                                                          // trend view: the month whose column was tapped (what stands behind it is shown under the chart)
    let tmerch = '';                                                                         // ... and the merchant picked in that detail (its transactions are listed)
    let tKeys = [];                                                                          // the merchant keys of the detail's rows, by position
    // rows hidden for a while from a ranked list, a doughnut or its table (only the view: the totals and the transactions do not change; the
    // percentages and the doughnut follow what is shown); `hrows` for the split of the level, `dhid` for the list under a tapped column.
    // Both are cleared when the level, the month or the view changes.
    const hrows = new Set(), dhid = new Set();
    let scopeKey = '', lastVis = 0;
    let tapMode = 'drill';                                                                   // what a tap on a column does: 'drill' (down to the days), 'info' (the amount and what stands behind it), 'hide'
    let acctSplit = false;                                                                  // trend of one payment method: false = the payment method on its own (its total), true = split by category
    let dayMonth = '';                                                                       // trend view: the month shown day by day ('' = the months); a tap on a column, twice, goes down to its days
    const nameOfKey = (p) => (lastTrend && lastTrend.titles && lastTrend.periods.includes(p) ? lastTrend.titles[lastTrend.periods.indexOf(p)] : F.monthName(p));
    const inPick = (t) => (lastTrend && lastTrend.day ? t.period === lastTrend.day && (!tpick || lastTrend.axis.bucketOf(t.date) === tpick) : t.period === tpick);       // (the days of a month with no day picked: the whole month)
    let hidden = [];                                                                         // trend view: months hidden from the chart for a while (view only), to see the others at a truer scale
    const hidRow = () => window.Charts.hiddenRow(hidden.filter((k) => !lastTrend || lastTrend.periods.includes(k)), (k) => (lastTrend && lastTrend.labels ? lastTrend.labels[lastTrend.periods.indexOf(k)] : F.monthName(k, true)));

    /** The months and the stacked series of the current level, from all the data (the six largest, and the rest as "אחר"). */
    const trendData = () => {
      const level = levelOf(st), cur = F.todayStr().slice(0, 7), n = trendRange();
      const scope = scopeRows(st).filter((t) => t.period <= cur);
      if (dayMonth) {                                                                     // the days of one month: a column per day of the rows of that accounting month
        const rows = scope.filter((t) => t.period === dayMonth);
        const unit = (window.UI.pref('dayUnit') === 'week' ? 'week' : 'day'), axis = F.dayAxis(dayMonth, rows.map((t) => t.date), unit), lab = window.Charts.dayLabels(axis.keys, unit);
        const accts = new Set(rows.map((t) => t.account));
        const dim = level === 'cat' ? (st.acct || accts.size < 2 ? 'single' : 'account') : level === 'acct' ? (acctSplit ? 'category' : 'accountTotal') : by;
        return Object.assign({ periods: axis.keys, dim, n: 0, day: dayMonth, unit, axis, labels: lab.labels, titles: lab.titles }, Views.trendSeries(rows, axis.keys, dim, st.cat, (t) => axis.bucketOf(t.date), st.acct));
      }
      const first = scope.reduce((m, t) => (t.period < m ? t.period : m), cur);
      const periods = F.periodsBetween(n ? F.addMonths(cur, -(n - 1)) : first, cur);
      // a category inside one payment method, or one whose rows all sit in a single payment method (every income is in the bank:
      // a split by payment method would be one 100% slice), is one series; its pie then splits by merchant / transaction
      const accts = new Set(scope.filter((t) => t.period >= periods[0]).map((t) => t.account));
      const dim = level === 'cat' ? (st.acct || accts.size < 2 ? 'single' : 'account') : level === 'acct' ? (acctSplit ? 'category' : 'accountTotal') : by;
      return Object.assign({ periods, dim, n }, Views.trendSeries(scope, periods, dim, st.cat, undefined, st.acct));
    };

    const trendHtml = () => {
      const level = levelOf(st), back = trail.length ? trail[trail.length - 1] : null;
      const td = lastTrend = trendData();
      const chev = icon('chevL', 'chev');
      const drill = td.dim !== 'single' && td.dim !== 'accountTotal';                                          // a legend entry opens that payment method or category
      const dimName = td.dim === 'account' || td.dim === 'accountTotal' ? 'אמצעי תשלום' : 'קטגוריה';
      // the split of the whole range as bars or a doughnut with its table: all the payment methods / categories, not only the six of the chart
      const inRange = td.day ? scopeRows(st).filter((t) => t.period === td.day) : scopeRows(st).filter((t) => t.period >= td.periods[0] && t.period <= td.periods[td.periods.length - 1]);
      let dim2 = td.dim, rangeGroups;
      if (td.dim === 'single') ({ dim: dim2, groups: rangeGroups } = byMerchant(inRange, st.cat));
      else if (td.dim === 'accountTotal') { dim2 = 'category'; rangeGroups = group(inRange, 'category'); }
      else rangeGroups = group(inRange, dim2);
      // the doughnut of the whole range with its table (the "עוגה" choice); "עמודות" is the chart over time
      const splitHtml = rangeGroups.length ? html`<h3 style="font-size:16px;margin:4px 2px 10px">${dim2 === 'merchant' ? (isExp ? 'בתי עסק' : 'מקורות') : dim2 === 'txn' ? 'תנועות' : dim2 === 'account' ? 'אמצעי תשלום' : 'קטגוריות'} ${td.day ? 'בחודש הזה' : 'ב-' + td.periods.length + ' החודשים האלה'}</h3>${splitBlock(rangeGroups, dim2, sumOf(inRange), dim2 !== 'merchant' && dim2 !== 'txn')}` : html`<div class="empty">אין ${typeName} בטווח הזה</div>`;
      return html`
        ${back ? html`<button type="button" class="link" data-back style="margin:-6px 0 4px">${icon('chevR')} חזרה ל${nameOf(back)}</button>` : ''}
        <h2>${nameOf(st)} · ${td.day ? 'ימי ' + F.monthName(td.day) : td.n ? td.n + ' חודשים' : 'כל הזמן'}<button type="button" class="iconbtn" data-close aria-label="סגירה">${icon('x')}</button></h2>
        <div class="hero" style="font-size:34px;margin-bottom:4px"><span class="num">${money(td.total, { dec: 0 })}</span></div>
        <p class="small" style="margin:0 0 10px">סה"כ ${typeName} ${td.day ? 'ב' + F.monthName(td.day) : 'ב-' + td.periods.length + ' חודשים'}</p>
        ${viewToggle()}
        ${isExp && level === 'root' ? byToggle() : ''}
        ${level === 'acct' ? html`<div class="toggle" role="group" aria-label="פירוט" style="margin-bottom:10px"><button type="button" data-asplit="0" aria-pressed="${!acctSplit}">סך הכל</button><button type="button" data-asplit="1" aria-pressed="${acctSplit}">לפי קטגוריה</button></div>` : ''}
        ${td.day ? html`<div style="margin-bottom:12px"><button type="button" class="link" data-daysback>${icon('chevR')} חזרה לחודשים</button></div>${window.Charts.unitRow(td.unit)}` : html`<div class="toggle" role="group" aria-label="טווח" style="margin-bottom:12px">${[[12, '12 חודשים'], [24, '24 חודשים'], [0, 'כל הזמן']].map(([k, l]) => html`<button type="button" data-trange="${k}" aria-pressed="${td.n === k}">${l}</button>`)}</div>`}
        ${modeToggle()}
        ${mode === 'pie' ? splitHtml : td.series.length ? html`
          <div class="legend" id="bd-legend">${td.series.map((r) => (drill && r.key ? html`<button type="button" class="legbtn" data-item="${r.key}"><i class="sw" style="background:${r.color}"></i>${r.label} ${chev}</button>` : html`<span><i class="sw" style="background:${r.color}"></i>${r.label}</span>`))}</div>
          <div class="trend-wrap"><canvas class="trend-y" id="bd-ty" aria-hidden="true"></canvas><div class="trend-scroll" id="bd-ts"><div class="trend-inner" id="bd-ti"><canvas id="bd-tcv" role="img" aria-label="${typeName} לפי ${dimName} בכל ${td.day ? 'יום' : 'חודש'}. לחיצה על עמודה מציגה את הסכומים"></canvas></div></div></div>
          <div id="bd-tapmode">${window.Charts.tapModeRow(tapMode, !td.day)}</div>
          <div id="bd-pick" class="small" style="min-height:34px;margin-top:6px"></div>
          <div id="bd-hid"></div>
          <div id="bd-detail"></div>
          <p class="small" style="margin:2px 0 0">אפשר לגלול הצידה. הבחירה "לחיצה על עמודה" קובעת מה הלחיצה עושה: ${td.day ? '' : 'יורדת לימים של החודש, '}מציגה את הסכומים של ${td.day ? 'היום' : 'החודש'} ${level === 'cat' ? 'ומתחת לגרף את בתי העסק שעומדים מאחוריו' : 'ומתחת לגרף את החלוקה שלו'}; הסכומים בחלונית נסגרים אחרי כמה שניות או בלחיצה מחוץ לגרף.${drill ? ' לחיצה על שם בתוויות מציגה את המגמה שלו.' : ''}</p>
          <details style="margin-top:12px"><summary style="cursor:pointer;min-height:36px;display:flex;align-items:center">${td.day ? 'הצג כטבלה לפי יום' : 'הצג כטבלה לפי חודש'}</summary>
            <div class="tbl-wrap"><table><thead><tr><th>${td.day ? 'יום' : 'חודש'}</th><th class="n">סה"כ</th>${td.series.map((r) => html`<th class="n">${r.label}</th>`)}</tr></thead><tbody>
            ${td.periods.map((p, i) => i).reverse().map((i) => html`<tr><td>${td.titles ? td.titles[i] : F.monthName(td.periods[i])}</td><td class="n">${money(td.series.reduce((x, r) => x + r.data[i], 0), { dec: 0, noSymbol: true })}</td>${td.series.map((r) => html`<td class="n">${r.data[i] ? money(r.data[i], { dec: 0, noSymbol: true }) : '—'}</td>`)}</tr>`)}
            </tbody></table></div></details>` : html`<div class="empty">אין ${typeName} בטווח הזה</div>`}`;
    };

    /** What stands behind a tapped column of the trend chart, under the chart. A category: the merchants of that month as ranked bars (a tap
     * picks one and lists its transactions; byMerchant tells salaries apart by size, or lists each transaction when one merchant is nearly
     * all of it). A split by payment method or category: that month's split, and a tap on a row opens it like the legend does. */
    const MAXD = 12;
    const detailHtml = () => {
      const rows = scopeRows(st).filter(inPick);
      const total = sumOf(rows);
      const head = (what) => html`<div style="display:flex;gap:10px;align-items:baseline;justify-content:space-between;flex-wrap:wrap;margin:10px 0 4px"><b>${what} · ${tpick ? nameOfKey(tpick) : F.monthName(lastTrend.day)}</b><span><span class="num">${money(total, { dec: 0 })}</span> <span class="small">${rows.length} תנועות</span></span></div>`;
      if (!rows.length) return html`${head('אין ' + typeName)}`;
      const bar = (r, i, dim, attr, pressed) => html`<li class="${canDHide ? 'hx' : ''}"><button type="button" class="rowbtn" ${raw(attr + '="' + i + '"')} ${pressed ? raw('aria-pressed="true"') : ''}>
        <div class="top"><span class="nm">${label(dim, r)}${r.count > 1 ? html` <span class="small">· ${r.count} תנועות</span>` : ''}</span><span><span class="num">${money(r.total, { dec: 0 })}</span> <span class="small">${vtotal ? Math.round((r.total / vtotal) * 100) : 0}%</span></span></div>
        <div class="track"><div class="fill" style="width:${Math.max(1, (Math.abs(r.total) / Math.max(...groups.map((x) => Math.abs(x.total)), 1)) * 100)}%"></div></div></button>${canDHide ? hideBtn('data-hdet', r.key) : ''}</li>`;
      let groups, canDHide = true, vtotal = total;
      const dChips = (all, dim) => window.Charts.hiddenRow(all.filter((g) => dhid.has(g.key)).map((g) => g.key), (k) => label(dim, all.find((g) => g.key === k)), 'det');
      // rows hidden for a while (only the view): the bars and shares follow what is shown
      const shownOf = (all) => { const v = all.filter((g) => !dhid.has(g.key)); canDHide = v.length > 1; if (dhid.size) vtotal = F.round2(v.reduce((x, g) => x + g.total, 0)); return v; };
      if (levelOf(st) === 'cat') {
        const m = byMerchant(rows, st.cat), keyOf = m.keyOf;
        const visAll = shownOf(m.groups);
        groups = visAll.slice(0, MAXD);                                                   // the largest first, then in the order chosen
        if (rankSort() === 'name') groups = groups.slice().sort((a, b) => collate(label(m.dim, a), label(m.dim, b)));
        tKeys = groups.map((r) => r.key);
        if (tmerch && !tKeys.includes(tmerch)) tmerch = '';
        const list = sortTx(rows.filter((t) => !tmerch || keyOf(t) === tmerch));
        const shownList = tmerch ? list : list.slice(0, MAXD);
        const more = visAll.length - groups.length;
        const tx = (t) => html`<div class="item" style="min-height:0;cursor:default"><span class="t">${t.description || '(ללא תיאור)'}</span><span class="a"><span class="num">${money(t.amount, { dec: 2 })}</span></span>
          <span class="m"><span>${window.UI.shortDate(t.date)}</span><span>· ${S.accountName(t.account)}</span>${t.note ? html`<span class="small">· ${t.note}</span>` : ''}</span></div>`;
        return html`${head('מה עומד מאחורי ' + nameOf(st))}
          ${dChips(m.groups, m.dim)}
          ${groups.length > 1 ? sortToggle('data-dsort', rankSort(), RANK_SORTS) : ''}
          <ul class="bars thick ${type}">${groups.map((r, i) => bar(r, i, m.dim, 'data-tmerch', r.key === tmerch))}</ul>
          ${more > 0 ? html`<p class="small" style="margin:4px 2px 0">ועוד ${more} ${m.dim === 'txn' ? 'תנועות' : 'בתי עסק קטנים'}. כולם בחודש המלא.</p>` : ''}
          <h3 style="font-size:15px;margin:14px 2px 6px">תנועות${tmerch ? ' · ' + (groups.find((r) => r.key === tmerch) || {}).name : ''}</h3>
          ${list.length > 1 ? sortToggle('data-dtsort', txSort(), TX_SORTS) : ''}
          <div class="list">${shownList.map(tx)}</div>
          <p class="small" style="margin:8px 2px 0">${tmerch ? `${list.length} תנועות, בסך ${money(sumOf(list), { dec: 2 })}. לחיצה נוספת על בית העסק מציגה את כולן.` : list.length > shownList.length ? `${shownList.length} האחרונות מתוך ${list.length}. בחר בית עסק כדי לראות את התנועות שלו.` : 'בחר בית עסק כדי לראות רק את התנועות שלו.'}</p>
          <button type="button" class="link" data-pickm="${lastTrend && lastTrend.day ? lastTrend.day : tpick}" style="min-height:40px">הצג את החודש המלא</button>`;
      }
      const dim0 = (lastTrend && lastTrend.dim) || 'category';
      const dim = dim0 === 'accountTotal' ? 'category' : dim0;                          // (a payment method on its own: what stands behind a column is its categories)
      const allG = group(rows, dim === 'single' ? 'category' : dim);
      groups = shownOf(allG).slice(0, MAXD);
      if (rankSort() === 'name') groups = groups.slice().sort((a, b) => collate(label(dim === 'single' ? 'category' : dim, a), label(dim === 'single' ? 'category' : dim, b)));
      tKeys = groups.map((r) => r.key);
      return html`${head(dim === 'account' ? 'אמצעי התשלום' : 'הקטגוריות')}
        ${dChips(allG, dim === 'single' ? 'category' : dim)}
        ${groups.length > 1 ? sortToggle('data-dsort', rankSort(), RANK_SORTS) : ''}
        <ul class="bars thick ${type}">${groups.map((r, i) => bar(r, i, dim, 'data-tdrill'))}</ul>
        <p class="small" style="margin:4px 2px 0">לחיצה על שורה פותחת את המגמה שלה, והחודש שבחרת נשאר פתוח.</p>
        <button type="button" class="link" data-pickm="${lastTrend && lastTrend.day ? lastTrend.day : tpick}" style="min-height:40px">הצג את החודש המלא</button>`;
    };

    const view = (sh) => {
      if (bview === 'trend') return trendHtml();
      const level = levelOf(st);
      const C = window.Charts.css();
      const acct = st.acct ? S.account(st.acct) : null;
      const rows = rowsOf(st);
      const total = sumOf(rows);
      const share = (v) => (total ? Math.round((v / total) * 100) : 0);
      const title = nameOf(st);
      const canSwitch = isExp && level === 'root';
      const noDetail = level === 'acct' && !!acct && acct.type === 'card' && !rows.some((t) => !isAgg(t));      // only the card's monthly total is known
      const back = trail.length ? trail[trail.length - 1] : null;
      const head = html`
        ${back ? html`<button type="button" class="link" data-back style="margin:-6px 0 4px">${icon('chevR')} חזרה ל${nameOf(back)}</button>` : ''}
        <h2>${title} · ${F.monthName(month)}<button type="button" class="iconbtn" data-close aria-label="סגירה">${icon('x')}</button></h2>
        <div class="hero" style="font-size:34px;margin-bottom:10px"><span class="num">${money(total, { dec: 0 })}</span></div>`;

      // a transaction can be neutralised from its row: it is marked as a disturbance (flag `noise`), so it is not counted anywhere until
      // it is given back (here, or in the settings list of the marked ones, or by the switch that counts every disturbance)
      const mutedRows = level === 'cat' ? S.live().filter((t) => t.type === type && t.period === month && t.category === st.cat && (!st.acct || t.account === st.acct) && F.neutralised(t)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)) : [];
      // the category of one transaction can be changed from its row (the bank's name for a payee does not always say what it was for):
      // for this transaction only, or for every transaction with the same description, and optionally as a rule for the ones that come later
      const recatPanel = (t) => {
        const same = S.live().filter((x) => x.type === t.type && F.norm(x.description) === F.norm(t.description) && x.category !== t.category);
        const cats = S.data.categories.categories.filter((c) => c.type === t.type || !c.type);
        return html`<div class="recat" style="flex-basis:100%;display:flex;flex-direction:column;gap:8px;margin-top:8px">
          <div style="display:flex;gap:8px;align-items:center"><select data-recat-cat="${t.id}" aria-label="קטגוריה" style="flex:1;min-width:0">${cats.map((c) => html`<option value="${c.id}"${c.id === t.category ? ' selected' : ''}>${c.name}</option>`)}</select><button type="button" class="iconbtn" data-recat="${t.id}" aria-label="סגירה">${icon('x')}</button></div>
          ${same.length ? html`<label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-recat-all> גם לכל התנועות עם התיאור הזה (${same.length} נוספות)</label>` : ''}
          <label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-recat-rule> גם לתנועות עתידיות עם התיאור הזה</label>
          <button type="button" class="btn primary" data-recat-ok="${t.id}">אישור</button></div>`;
      };
      const txRow = (t, muted) => {
        const a = S.account(t.account), card = !acct && a && a.type === 'card', marked = F.flagSet(t).has('noise');
        return html`<div class="item${muted ? ' muted' : ''}" style="min-height:0;cursor:default"><span class="t">${t.description || '(ללא תיאור)'}</span><span class="a"><span class="num">${money(t.amount, { dec: 2 })}</span></span>
          <span class="m"><span>${window.UI.shortDate(t.date)}</span><span>· ${S.accountName(t.account)}</span>${t.note ? html`<span class="small">· ${t.note}</span>` : ''}${card ? html`<button type="button" class="chip small" data-card="${t.account}">פירוט הכרטיס</button>` : ''}<button type="button" class="chip small" data-neutral="${t.id}">${marked ? 'החזר' : 'נטרל'}</button><button type="button" class="chip small" data-recat="${t.id}">קטגוריה</button></span>${recat === t.id ? recatPanel(t) : ''}</div>`;
      };
      const mutedBlock = () => (mutedRows.length ? html`<h3 style="font-size:15px;margin:18px 2px 6px">מנוטרלות (${mutedRows.length}) · לא נספרות</h3>
          <div class="list" id="bd-muted">${mutedRows.map((t) => txRow(t, true))}</div>
          <p class="small" style="margin:10px 2px 0">הן מסומנות כהפרעה. "החזר" מחזיר תנועה לסיכומים, ו"ספור" בסיכום הראשי מחזיר את כל ההפרעות יחד.</p>` : '');

      if (!rows.length) return html`${head}${viewToggle()}<div class="empty">אין ${typeName}${acct ? ' בכרטיס' : ''} בחודש הזה</div>${mutedBlock()}`;

      // ---- a category: its transactions, or the same by merchant
      if (level === 'cat') {
        // by merchant, or by transaction when one merchant is nearly all of it (see byMerchant)
        const { dim: mdim, groups: merchants, keyOf } = byMerchant(rows, st.cat);
        lastMerchants = merchants.map((r) => r.key);
        if (mfilter && !lastMerchants.includes(mfilter)) mfilter = '';
        const list = sortTx(rows.filter((t) => !mfilter || keyOf(t) === mfilter));
        const picked = merchants.find((r) => r.key === mfilter);
        return html`${head}${viewToggle()}${modeToggle()}
          ${splitBlock(merchants, mdim, total, 'filter', mfilter)}
          <h3 style="font-size:15px;margin:18px 2px 6px">תנועות${picked ? ' · ' + picked.name : ''}</h3>
          ${list.length > 1 ? sortToggle('data-tsort', txSort(), TX_SORTS) : ''}
          <div class="list" id="bd-tx">${list.map((t) => txRow(t, false))}</div>
          <p class="small" style="margin:10px 2px 0">${list.length} תנועות, בסך ${money(sumOf(list), { dec: 2 })}.</p>${mutedBlock()}`;
      }

      // ---- the month, or one payment method: payment methods or categories, as bars or a doughnut, and the table
      const dim = level === 'root' ? by : 'category';
      const groups = group(rows, dim);
      const cc = dim === 'category' && isExp && level === 'root' ? groups.find((r) => r.key === 'credit-cards') : null;
      return html`${head}${viewToggle()}
        ${canSwitch ? byToggle() : ''}
        ${noDetail ? html`<div class="notice warn"><span>לכרטיס הזה יש בחודש הזה רק סכום חודשי, בלי פירוט. כדי לראות עוגה לפי קטגוריות, הדבק את דף פירוט האשראי מהאתר של חברת האשראי.</span><button type="button" data-go-import>ייבוא</button></div>` : modeToggle()}
        ${cc && total && cc.total / total > 0.4 ? html`<div class="notice warn"><span>${share(cc.total)}% מההוצאות הן חיובי כרטיסי אשראי בלי פירוט. ייבוא פירוט העסקאות מהכרטיס יראה על מה הכסף הלך.</span><button type="button" data-go-import>ייבוא</button></div>` : ''}
        ${noDetail ? '' : splitBlock(groups, dim, total, true)}`;
    };

    let onTheme = null;                                                                       // the sheet draws its charts again when the display mode changes
    openSheet(html`<div id="bd-root"></div>`, (sh, close) => {
      const root = $('#bd-root', sh);
      const draw = (keep) => {
        allRows = countedRows(); mkey = F.merchantKeyer(allRows);
        const sk = [st.acct, st.cat, bview, by, month, trendRange(), dayMonth].join('|');             // hidden rows belong to one level, month and view
        if (sk !== scopeKey) { scopeKey = sk; hrows.clear(); dhid.clear(); recat = ''; }
        const keepTop = sh.scrollTop;
        const old = $('#bd-pie', sh); if (old) window.Charts.destroy(old);
        const oldT = $('#bd-tcv', sh); if (oldT) window.Charts.destroy(oldT);
        setHTML(root, view(sh));
        sh.scrollTop = keep ? keepTop : 0;
        const tcv = $('#bd-tcv', sh);
        if (tcv && lastTrend) {
          const td = lastTrend, scroll = $('#bd-ts', sh), inner = $('#bd-ti', sh), pickEl = $('#bd-pick', sh);
          inner.style.width = Math.max(scroll.clientWidth, td.periods.length * (td.day ? 40 : TREND_SLOT)) + 'px';
          if (tpick && !td.periods.includes(tpick)) { tpick = ''; tmerch = ''; }
          const detailEl = $('#bd-detail', sh);
          const showPick = (p) => {
            const i = td.periods.indexOf(p), tot = td.series.reduce((x, r) => x + r.data[i], 0);
            setHTML(pickEl, html`<b>${nameOfKey(p)}</b> · סה"כ <span class="num">${money(tot, { dec: 0 })}</span> ${td.day ? html`<button type="button" class="link" data-dayall>כל החודש</button>` : html`<button type="button" class="link" data-pickm="${p}">הצג את החודש</button> <button type="button" class="link" data-daym="${p}">ירידה לימים</button>`} <button type="button" class="link" data-hidem="${p}">הסתר מהגרף</button>`);
          };
          const showDetail = () => setHTML(detailEl, tpick || td.day ? detailHtml() : '');          // (the days of a month show what stands behind the whole month until a day is picked)
          // the average per month (or per day, in the days of a month) of what the columns add up to, complete ones only, without the columns that are hidden
          const totalsOf = td.periods.map((p, i) => td.series.reduce((x, r) => x + (+r.data[i] || 0), 0));
          const avgFn = (hid) => ({ avg: window.Charts.completeMean(td.periods, totalsOf, hid, td.day && td.unit === 'week' ? 6 : 0) });
          const chart = window.Charts.stackTrend(tcv, {
            periods: td.periods, labels: td.labels, titles: td.titles, series: td.series, selected: tpick || month, yCanvas: $('#bd-ty', sh), scrollEl: scroll, hidden,
            avg: avgFn(new Set(hidden || [])).avg, avgFn, avgLabel: td.day && td.unit === 'week' ? 'ממוצע שבועי' : undefined,
            onTap: (p) => {                                                    // what a tap does is chosen under the chart: down to the days (the default), the amount and what stands behind it, or hide the column
              const how = td.day && tapMode === 'drill' ? 'info' : tapMode;
              if (how === 'hide') { hideColumn(p); return; }
              if (how === 'drill') { setTimeout(() => drillDays(p), 0); return; }                        // deferred: draw() destroys the chart, and this is the chart's own click handler
              tpick = p; tmerch = ''; dhid.clear();
              showPick(p); showDetail();
              try { chart.options.plugins.selBand.index = td.periods.indexOf(p); chart.draw(); } catch (e) { /* only the band: draw() keeps the tooltip that update() would reset */ }
            },
          });
          redetail = showDetail;
          setHTML($('#bd-hid', sh), hidRow());
          if (tpick) showPick(tpick);
          if (tpick || td.day) showDetail();
          const i = td.periods.indexOf(month);
          scroll.scrollLeft = td.day ? 0 : i < 0 || i === td.periods.length - 1 ? scroll.scrollWidth : Math.max(0, (i + 0.5) * (inner.clientWidth / td.periods.length) - scroll.clientWidth / 2);
        }
        $$('.toggle [data-mode]', sh).forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === mode));
        const cv = $('#bd-pie', sh);
        if (cv && lastPie) {
          const { groups, dim, slots } = lastPie, C = window.Charts.css();
          const shown = groups.filter((r) => r.total > 0 && slots[r.key] != null);
          const slices = shown.map((r) => ({ label: label(dim, r), value: r.total, color: C.slots[slots[r.key]] }));
          const rest = F.round2(groups.filter((r) => r.total > 0 && slots[r.key] == null).reduce((x, r) => x + r.total, 0));
          if (rest > 0) slices.push({ label: 'אחר', value: rest, color: C.other });
          // a tap on a slice opens it like the row of the table does ("אחר" gathers the small ones and has no row of its own, so it only
          // shows its tooltip; merchants do not open anything). Deferred: draw() destroys the chart, and doing that inside Chart.js's own event handler throws.
          window.Charts.doughnut(cv, { slices, onPick: (i) => {
            if (!shown[i]) return;
            if (dim !== 'merchant' && dim !== 'txn') setTimeout(() => pick(shown[i].key), 0);
            else if (levelOf(st) === 'cat' && bview === 'month') setTimeout(() => { mfilter = mfilter === shown[i].key ? '' : shown[i].key; draw(true); }, 0);   // a merchant: its transactions only
          } });
        }
      };
      const go = (next) => { trail.push(st); st = next; mfilter = ''; tmerch = ''; acctSplit = false; draw(); };
      const hideColumn = (p) => {
        if (lastTrend && hidden.filter((k) => lastTrend.periods.includes(k)).length + 1 >= lastTrend.periods.length) { window.UI.toast('אי אפשר להסתיר את כל העמודות'); return; }
        if (!hidden.includes(p)) hidden = hidden.concat(p);
        window.Charts.setHidden($('#bd-tcv', sh), hidden);
        setHTML($('#bd-hid', sh), hidRow());
      };
      const drillDays = (p) => { dayMonth = p; tpick = ''; tmerch = ''; draw(); };
      const upFromDays = () => { tpick = dayMonth; dayMonth = ''; tmerch = ''; draw(); };          // from the days back to the months, the month stays picked
      const up = () => { if (dayMonth) { upFromDays(); return true; } if (!trail.length) return false; st = trail.pop(); mfilter = ''; tmerch = ''; draw(); return true; };      // one level up (the back link and the back button)
      window.UI.onSheetBack(up);
      onTheme = () => draw(true);
      window.addEventListener('themechange', onTheme);
      const pick = (key) => {
        if (levelOf(st) === 'root' && by === 'account') go({ acct: key, cat: '' });          // a payment method: its categories
        else if (levelOf(st) === 'cat') go({ acct: key, cat: st.cat });                      // (trend) a category's payment method: the category in it
        else go({ acct: st.acct, cat: key });                                                   // a category: its transactions
      };
      draw();
      sh.addEventListener('click', (e) => {
        const asp = e.target.closest('[data-asplit]');
        if (asp) { acctSplit = asp.dataset.asplit === '1'; draw(); return; }
        const bv = e.target.closest('[data-bview]');
        if (bv) { bview = bv.dataset.bview; if (bview === 'month') dayMonth = ''; draw(); return; }
        const dm = e.target.closest('[data-daym]');
        if (dm) { drillDays(dm.dataset.daym); return; }
        { const du = e.target.closest('[data-dayunit]'); if (du) { pref('dayUnit', du.dataset.dayunit); draw(); return; } }
        if (e.target.closest('[data-daysback]')) { upFromDays(); return; }
        const tr = e.target.closest('[data-trange]');
        if (tr) { pref('bdTrendMonths', +tr.dataset.trange); dayMonth = ''; draw(); return; }
        // the order of a list: the ranked lists (by amount or by name) and the transactions (by date, amount or name); under a tapped column only that part is drawn again
        const rs = e.target.closest('[data-rsort]'), ds = e.target.closest('[data-dsort]'), ts = e.target.closest('[data-tsort]'), dts = e.target.closest('[data-dtsort]');
        if (rs || ds || ts || dts) {
          if (rs || ds) pref('rankSort', (rs || ds).dataset[rs ? 'rsort' : 'dsort']); else pref('txSort', (ts || dts).dataset[ts ? 'tsort' : 'dtsort']);
          if (ds || dts) redetail(); else draw(true);
          return;
        }
        // a row of a ranked list, a slice of the doughnut (through its table) or a row under a tapped column hidden for a while: only the view
        const hr = e.target.closest('[data-hrow]'), ur = e.target.closest('[data-unrow]'), ura = e.target.closest('[data-unrow-all]');
        if (hr || ur || ura) {
          if (hr) { if (lastVis <= 1) { window.UI.toast('אי אפשר להסתיר את כל השורות'); return; } hrows.add(hr.dataset.hrow); }
          else if (ur) hrows.delete(ur.dataset.unrow);
          else hrows.clear();
          draw(true); return;
        }
        const hd = e.target.closest('[data-hdet]'), ud = e.target.closest('[data-undet]'), uda = e.target.closest('[data-undet-all]');
        if (hd || ud || uda) {
          if (hd) dhid.add(hd.dataset.hdet); else if (ud) dhid.delete(ud.dataset.undet); else dhid.clear();
          redetail(); return;
        }
        // a column hidden for a while (only the view: the data and the totals do not change), to see the others at a truer scale
        const hm = e.target.closest('[data-hidem]'), uh = e.target.closest('[data-unhide]'), ua = e.target.closest('[data-unhide-all]');
        if (hm || uh || ua) {
          if (hm) { hideColumn(hm.dataset.hidem); return; }
          hidden = uh ? hidden.filter((x) => x !== uh.dataset.unhide) : [];
          window.Charts.setHidden($('#bd-tcv', sh), hidden);
          setHTML($('#bd-hid', sh), hidRow());
          return;
        }
        if (e.target.closest('[data-dayall]')) {                                              // the days of a month: back to the whole month's detail
          tpick = ''; tmerch = ''; dhid.clear(); setHTML($('#bd-pick', sh), ''); redetail();
          const ch = window.Chart && Chart.getChart($('#bd-tcv', sh));
          if (ch) { try { ch.options.plugins.selBand.index = -1; ch.draw(); } catch (e2) { /* only the band */ } }
          return;
        }
        const tm = e.target.closest('[data-tmerch]');
        if (tm) { const key = tKeys[+tm.dataset.tmerch]; tmerch = tmerch === key ? '' : key; redetail(); return; }
        const td2 = e.target.closest('[data-tdrill]');
        if (td2) { pick(tKeys[+td2.dataset.tdrill]); return; }
        const pm = e.target.closest('[data-pickm]');
        if (pm) { month = pm.dataset.pickm; bview = 'month'; dayMonth = ''; window.AppState.month = month; window.App.render(); draw(); return; }
        const m = e.target.closest('[data-mode]');
        if (m) { mode = m.dataset.mode; pref('breakdownMode', mode); draw(); return; }
        const b = e.target.closest('[data-by]');
        if (b) { by = b.dataset.by; pref('breakdownBy', by); draw(); return; }
        const mm = e.target.closest('[data-merchant]');
        if (mm) { const key = lastMerchants[+mm.dataset.merchant]; mfilter = mfilter === key ? '' : key; draw(true); return; }
        const rc = e.target.closest('[data-recat]');
        if (rc) { recat = recat === rc.dataset.recat ? '' : rc.dataset.recat; draw(true); return; }
        const ro = e.target.closest('[data-recat-ok]');
        if (ro) {
          const id = ro.dataset.recatOk, t = S.byId.get(id), sel = sh.querySelector('[data-recat-cat="' + id + '"]');
          if (t && sel) {
            const cat = sel.value, all = sh.querySelector('input[data-recat-all]');
            const ids = all && all.checked ? S.live().filter((x) => x.type === t.type && F.norm(x.description) === F.norm(t.description)).map((x) => x.id) : [id];
            S.setCategory(ids, cat);
            if (sh.querySelector('[data-recat-rule]').checked && F.norm(t.description)) S.addRule({ match: F.norm(t.description), type: t.type, category: cat });
            window.UI.toast(ids.length > 1 ? ids.length + ' תנועות הועברו ל' + S.catName(cat) : 'התנועה הועברה ל' + S.catName(cat));
          }
          recat = ''; draw(true); return;
        }
        const ng = e.target.closest('[data-neutral]');
        if (ng) {                                                                            // neutralise a transaction, or give it back
          const id = ng.dataset.neutral, t = S.byId.get(id), on = !(t && F.flagSet(t).has('noise'));
          S.setFlag(id, 'noise', on);
          window.UI.toast(on ? 'התנועה נוטרלה ולא נספרת' : 'התנועה הוחזרה לסיכומים');
          draw(true); return;
        }
        const card = e.target.closest('[data-card]');
        if (card) { go({ acct: card.dataset.card, cat: '' }); return; }
        if (e.target.closest('[data-back]')) { up(); return; }
        const it = e.target.closest('[data-item]');
        if (it) { pick(it.dataset.item); return; }
        if (e.target.closest('[data-go-import]')) { close(); window.App.go('more', { push: true }); window.Views.openImport(); }
      });
      sh.addEventListener('change', (e) => { if (e.target.matches('[data-tapsel]')) tapMode = e.target.value; });          // what a tap on a column does
      sh.addEventListener('keydown', (e) => {
        const it = e.target.closest('tr[data-item]'), mr = e.target.closest('tr[data-merchant]');
        if (it && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(it.dataset.item); }
        if (mr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); const key = lastMerchants[+mr.dataset.merchant]; mfilter = mfilter === key ? '' : key; draw(true); }
      });
    }, () => { if (onTheme) window.removeEventListener('themechange', onTheme); for (const id of ['bd-pie', 'bd-tcv']) { const cv = document.getElementById(id); if (cv) window.Charts.destroy(cv); } });
  };
})();
