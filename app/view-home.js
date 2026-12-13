/* Home: month summary, month-end forecast, where the money went, 12-month trend. */
(function () {
  'use strict';
  const F = window.Finance, S = window.Store, A = window.AppState, Sync = window.Sync;
  const { html, raw, setHTML, icon, $, num, signed, money, pref } = window.UI;
  window.Views = window.Views || {};

  const BASIS = {
    'cycle-input': 'הערכה לפי מה שחויב עד היום במחזור',
    itemized: 'הערכה לפי העסקאות במחזור הנוכחי',
    history: 'הערכה לפי ממוצע שלושת החיובים האחרונים',
  };

  const pctText = (x) => (x >= 0 ? '+' : '\u2212') + Math.abs(Math.round(x * 100)) + '%';
  const pct = (x) => raw('<span class="num">' + pctText(x) + '</span>');

  function monthList() {
    const ps = F.allPeriods(S.totals()).filter((p) => p >= (S.data.settings.statsFrom || '0000'));
    return ps;
  }

  /** The last month that can be shown: the current one, or a later one that already has rows (the card's committed installments). */
  function lastMonth() {
    const cur = F.todayStr().slice(0, 7), ps = monthList();
    return ps.length && ps[ps.length - 1] > cur ? ps[ps.length - 1] : cur;
  }
  function openMonthPicker() {
    const cur = F.todayStr().slice(0, 7);
    const totals = S.totals();
    const ps = F.periodsBetween(monthList()[0] || cur, lastMonth()).reverse();
    window.UI.openSheet(html`
      <h2>בחירת חודש <button type="button" class="iconbtn" data-close aria-label="סגירה">${icon('x')}</button></h2>
      <div class="list">${ps.map((p) => html`
        <button type="button" class="item" data-p="${p}" style="min-height:48px">
          <span class="t">${F.monthName(p)}</span>
          <span class="a small">${totals[p] ? num(totals[p].balance, { dec: 0, plus: true }) : ''}</span>
        </button>`)}</div>`, (sheet, close) => {
      sheet.addEventListener('click', (e) => {
        const b = e.target.closest('[data-p]');
        if (b) { A.month = b.dataset.p; close(); window.App.render(); }
      });
    });
  }

  /** The three units of the main page (the month's income and expenses, the balance of all the months, the trend) are folded: only a
   * strip with the unit's name and a few figures shows, and a tap opens the rest of it downwards on the same page. All folded when the
   * app starts (the choice lives in AppState, so it survives a change of month); `#open` in the address opens them all (tests). */
  const OPEN_ALL = /(^|[#&])open(&|$)/.test(location.hash);
  const isOpen = (k) => (A.fold[k] === undefined ? OPEN_ALL : !!A.fold[k]);
  function foldCard(key, id, title, preview, body) {
    const open = isOpen(key);
    return html`<section class="card summary fold ${open ? 'open' : ''}" id="${id}">
      <button type="button" class="fold-head" data-fold="${key}" aria-expanded="${open}" aria-controls="${id}-body"><span class="g"><span class="t">${title}</span><span class="p">${preview}</span></span>${icon('chevL', 'chev')}</button>
      ${open ? html`<div class="fold-body" id="${id}-body">${body}</div>` : ''}
    </section>`;
  }

  function forecastCard(month, today, base) {
    const f = F.forecast({ txns: S.data.txns, recurring: S.data.recurring, accounts: S.data.accounts, settings: S.data.settings, today, period: month });
    const scale = Math.max(f.expectedExpense, base.expense || 0, 1) * 1.04;
    const aPct = Math.min(100, (f.actual.expense / scale) * 100), pPct = Math.min(100 - aPct, (f.pendingExpense / scale) * 100);
    const markPct = base.expense ? (base.expense / scale) * 100 : null;
    let vs = '';
    if (f.vsBaseline) {
      const up = f.vsBaseline.diff > 0;
      vs = html`<span>לעומת הממוצע</span><span class="v ${up ? 'neg' : 'pos'}">${pct(f.vsBaseline.pct)} ${up ? 'גבוה' : 'נמוך'} · <span class="num">${money(f.vsBaseline.diff, { dec: 0, plus: true })}</span></span>`;
    }
    const on = (k) => window.Features.home.includes(k);
    const cycle = S.data.settings.cardCycle || {};
    // expenses first, then the incomes that are still expected, marked as such (the headline number above is expenses only)
    const ordered = f.pending.slice().sort((a, b) => (a.type === 'income') - (b.type === 'income'));
    const nIncome = f.pending.filter((p) => p.type === 'income').length, nExpense = f.pending.length - nIncome;
    const items = ordered.map((p) => {
      const acct = S.account(p.account);
      const canInput = on('forecastCardInput') && p.kind === 'card' && p.basis !== 'itemized' && acct && p.date > today;
      return html`<li>
        <span class="n">${p.name}</span><span class="a"><span class="num">${money(p.amount, { dec: 0, plus: p.type === 'income' })}</span></span>
        <span class="s">${p.type === 'income' ? 'הכנסה צפויה · ' : ''}${F.clampDay(month, +p.date.slice(8)) === p.date ? 'ב-' + window.UI.shortDate(p.date) : ''}${p.kind === 'card' ? ' · ' + (BASIS[p.basis] || '') : ''}${p.detail ? ' · ' + p.detail : ''}</span>
        ${canInput ? html`<span class="s" style="grid-column:1/-1"><span class="cycle-input">
          <input type="number" inputmode="decimal" min="0" step="0.01" placeholder="חויב עד היום במחזור" data-cycle="${p.account}" value="${cycle[p.account] && cycle[p.account].asOf >= F.addMonths(month, -1) + '-01' ? cycle[p.account].amount : ''}" aria-label="חויב עד היום במחזור">
          <button type="button" data-save-cycle="${p.account}">עדכן צפי</button></span></span>` : ''}
      </li>`;
    });
    const sofar = html`<span>עד היום <b class="num">${money(f.actual.expense, { dec: 0 })}</b></span><span>עוד צפוי <b class="num">${money(f.pendingExpense, { dec: 0 })}</b></span>`;
    return html`<section class="card" id="forecast">
      <div class="card-head"><h2>צפי לסוף החודש</h2><span class="small">יום ${f.dayOfMonth || ''} מתוך ${f.daysInMonth}</span></div>
      <div class="hero"><span class="num">${money(f.expectedExpense, { dec: 0 })}</span> <small>הוצאות צפויות</small></div>
      ${on('forecastMeter') ? html`<div class="meter" role="img" aria-label="הוצאות עד היום, צפוי עוד, וממוצע">
        <div class="a" style="width:${aPct}%"></div><div class="p" style="width:${pPct}%"></div>
        ${markPct != null ? html`<div class="mark" style="right:${markPct}%" title="ממוצע"></div>` : ''}
      </div>
      <div class="meter-legend">${sofar}${base.expense ? html`<span>ממוצע <b class="num">${money(base.expense, { dec: 0 })}</b></span>` : ''}</div>`
        : html`<div class="meter-legend" style="margin-top:10px">${sofar}</div>`}
      ${on('forecastMore') || (vs && on('forecastVs')) ? html`<div class="rows2">
        ${on('forecastMore') ? html`<span>הכנסות צפויות</span><span class="v">${num(f.expectedIncome, { dec: 0 })}</span>
        <span>יתרה צפויה</span><span class="v">${signed(f.expectedBalance, { dec: 0 })}</span>` : ''}
        ${on('forecastVs') ? vs : ''}
      </div>` : ''}
      ${on('forecastList') && f.pending.length ? html`<details style="margin-top:12px"><summary style="cursor:pointer;min-height:36px;display:flex;align-items:center">מה עוד צפוי (${nIncome ? nExpense + ' הוצאות · ' + nIncome + ' הכנסות' : nExpense})</summary><ul class="pending-list">${items}</ul></details>` : ''}
    </section>`;
  }

  function categoryCard(month) {
    const rows = F.categoryTotals(S.data.txns, { type: 'expense', from: month, to: month }).filter((r) => r.total > 0);
    const total = rows.reduce((s, r) => s + r.total, 0);
    if (!rows.length) return html`<section class="card"><h2>לאן הלך הכסף</h2><div class="empty">אין עדיין הוצאות החודש</div></section>`;
    const top = rows.slice(0, 8), rest = rows.slice(8);
    const max = top[0].total;
    const cc = rows.find((r) => r.category === 'credit-cards');
    return html`<section class="card" id="cats">
      <div class="card-head"><h2>לאן הלך הכסף</h2><span class="small"><span class="num">${money(total, { dec: 0 })}</span></span></div>
      ${cc && cc.total / total > 0.4 ? html`<div class="notice warn"><span>${Math.round((cc.total / total) * 100)}% מההוצאות הן חיובי כרטיסי אשראי בלי פירוט. ייבוא פירוט העסקאות מהכרטיס יראה על מה הכסף הלך.</span><button type="button" data-go-import>ייבוא</button></div>` : ''}
      <ul class="bars">${top.map((r) => html`<li><button type="button" class="rowbtn" data-cat="${r.category}">
        <div class="top"><span class="nm">${S.catName(r.category)}</span><span><span class="num">${money(r.total, { dec: 0 })}</span> <span class="small">${Math.round((r.total / total) * 100)}%</span></span></div>
        <div class="track"><div class="fill" style="width:${Math.max(1, (r.total / max) * 100)}%"></div></div></button></li>`)}
      </ul>
      ${rest.length ? html`<p class="small" style="margin:0">ועוד ${rest.length} קטגוריות · <span class="num">${money(rest.reduce((s, r) => s + r.total, 0), { dec: 0 })}</span></p>` : ''}
    </section>`;
  }

  /** The trend of all the months (or the last 12 / 24) as a chart, to see at a glance how the months differ. Per-device choices.
   * What it shows: income and expenses, or the monthly balance. (The trend by payment method or category is in the breakdown that
   * opens from income / expenses.) */
  const TREND_VIEWS = [['flow', 'הכנסות והוצאות'], ['balance', 'מאזן חודשי']];
  // the stock market (realized gains and losses, after tax) is offered once the securities account holds something
  const MARKET_VIEW = ['market', 'שוק ההון (אחרי מס)'];
  const hasMarket = () => S.data.txns.some((t) => t.account === 'securities');
  // the credit cards (the owner, 17 November 2026: "add all the cards, and each card on its own, to the list"): "all the cards" is a stacked column per month with a
  // part for each card, a card on its own is one orange column. Offered for the cards that have anything counted; what a card spent in a month is its itemized
  // purchases or its monthly total, whichever that month has (a card's earlier months are only a monthly total).
  let cardCache = { v: -1, ids: [] };
  const cardIds = () => {
    if (cardCache.v !== S.version) cardCache = { v: S.version, ids: S.data.accounts.filter((a) => a.type === 'card' && S.data.txns.some((t) => t.account === a.id && t.type === 'expense' && F.counted(t))).map((a) => a.id) };
    return cardCache.ids;
  };
  // and the purchases abroad (the owner, 17 November 2026: "show in the graphs the foreign spending in general and for each card on its own"): the same two kinds of view,
  // `abroad` (a stacked column per month, a part for each card that has some) and `abroad:<id>` (one card), counting only what the statements mark as a purchase abroad
  // (Finance.isAbroad): a month that is only a card's monthly total has none.
  let abroadCache = { v: -1, ids: [] };
  const abroadIds = () => {
    if (abroadCache.v !== S.version) abroadCache = { v: S.version, ids: cardIds().filter((id) => S.data.txns.some((t) => t.account === id && t.type === 'expense' && F.counted(t) && !F.flagSet(t).has('agg') && F.isAbroad(t))) };
    return abroadCache.ids;
  };
  const kindViews = (all, one, ids, allLabel, oneLabel) => (ids.length > 1 ? [[all, allLabel]] : []).concat(ids.map((id) => [one + id, oneLabel + S.accountName(id)]));
  const cardViews = () => kindViews('cards', 'card:', cardIds(), 'כל הכרטיסים', '');
  const abroadViews = () => kindViews('abroad', 'abroad:', abroadIds(), 'חו"ל: כל הכרטיסים', 'חו"ל: ');
  const trendViews = () => TREND_VIEWS.concat(hasMarket() ? [MARKET_VIEW] : [], cardViews(), abroadViews());
  const isForeign = (v) => v === 'abroad' || /^abroad:/.test(v);
  const isAll = (v) => v === 'cards' || v === 'abroad';                 // all the cards (a stacked column)
  const isOne = (v) => /^(card|abroad):/.test(v);                       // one card
  const allViewOf = (v) => (isForeign(v) ? 'abroad' : 'cards');
  const oneViewOf = (v, id) => (isForeign(v) ? 'abroad:' : 'card:') + id;
  const spentWord = (v) => (isForeign(v) ? 'רכישות בחו"ל' : 'הוצאות בכרטיס');
  /** The card accounts a view is about (all those with data, or the one), or null when it is not a card view. */
  const cardsOf = (view) => (view === 'cards' ? cardIds() : view === 'abroad' ? abroadIds() : /^card:/.test(view) ? [view.slice(5)] : /^abroad:/.test(view) ? [view.slice(7)] : null);
  const cardMonthsOf = (view, cv) => F.cardMonths(S.data.txns, cv, { abroad: isForeign(view) });
  /** The colour of a card in the stacked column: its place among the cards that have data (six at most). */
  const cardColor = (C, id) => { const i = cardIds().indexOf(id); return i >= 0 && i < 6 ? C.slots[window.Charts.CAT_SLOTS[i]] : C.other; };
  /** The "מאז" choice of the balance of all the months and of the trend: one preference (`allTimeFrom`), so changing it in one
   * changes the other, and both are drawn from the same list. Returns { ps (the months up to `cur`), options, from ('' = from the start) }. */
  function sinceChoice(cur) {
    const ps = F.allPeriods(S.totals()).filter((p) => p <= cur);
    const years = [...new Set(ps.map((p) => p.slice(0, 4)))];
    const options = [['', 'מהתחלה, ' + (ps.length ? F.monthName(ps[0]) : '')]].concat(years.filter((y) => !ps.length || y !== ps[0].slice(0, 4)).map((y) => [y + '-01', 'מינואר ' + y]));
    if (ps.includes('2024-11') && !options.some((o) => o[0] === '2024-11')) options.push(['2024-11', 'מנובמבר 2024 (תחילת דף הבנק)']);
    options.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    let from = pref('allTimeFrom') || '';
    if (!options.some((o) => o[0] === from)) from = '';
    return { ps, options, from };
  }
  const sinceSelect = (id, sc, first) => html`<label class="f" for="${id}" ${first ? raw('style="margin-top:0"') : ''}>מאז</label>
      <select id="${id}">${sc.options.map(([v, l]) => html`<option value="${v}" ${v === sc.from ? 'selected' : ''}>${l}</option>`)}</select>`;
  const trendView = () => { const v = pref('trendView'); return trendViews().some((x) => x[0] === v) ? v : 'flow'; };
  /** Change the view of the trend (the list "מה להציג" is one choice for the trend and the balance of all the months) and remember the step: the device's back button goes
   * back to the view before, e.g. from one card to all the cards (App.goBack, App.pushBack). */
  function setTrendView(v, resetHidden) {
    const prev = trendView();
    if (prev === v) return;
    window.App.pushBack({ undo: () => { pref('trendView', prev); A.trendHidden = []; }, active: () => pref('trendView') === v }, 'home');
    pref('trendView', v);
    if (resetHidden) A.trendHidden = [];
  }
  /** Show a month day by day in the trend (or, with '', back to the months); the device's back button leaves the days. */
  function setTrendDay(d) {
    if (d) window.App.pushBack({ undo: () => { A.trendDay = ''; }, active: () => A.trendDay === d }, 'home');
    A.trendDay = d;
  }
  function trendPeriods(cur) {
    const sc = sinceChoice(cur);
    return F.periodsBetween(sc.from || sc.ps[0] || cur, cur);
  }
  /** The month shown day by day in the trend (a second tap on its column, or "ירידה לימים"), or null: the days of its accounting month by the date of
   * each row (Finance.dayAxis), with the labels and titles of the day columns. Not for the stock market view. */
  function trendDay(periods) {
    const d = A.trendDay;
    if (!d || !periods.includes(d) || trendView() === 'market') return null;
    const cv = cardsOf(trendView());                                 // a card view: only what was spent on those cards
    const abroad = isForeign(trendView());
    const rows = S.live().filter((t) => F.counted(t) && t.period === d && (!cv || (t.type === 'expense' && cv.includes(t.account) && (!abroad || (!F.flagSet(t).has('agg') && F.isAbroad(t))))));
    const unit = (window.UI.pref('dayUnit') === 'week' ? 'week' : 'day'), axis = F.dayAxis(d, rows.map((t) => t.date), unit), lab = window.Charts.dayLabels(axis.keys, unit);
    const sum = (type) => { const v = axis.keys.map(() => 0); for (const t of rows) if (t.type === type) v[axis.keys.indexOf(axis.bucketOf(t.date))] += +t.amount; return v.map(F.round2); };
    return { period: d, unit, axis, keys: axis.keys, labels: lab.labels, titles: lab.titles, income: sum('income'), expense: sum('expense') };
  }
  /** Bars per column: income and expenses are two bars side by side (and each is hidden alone); the monthly balance and the stock market are one. */
  const barsPer = () => (trendView() === 'flow' ? 2 : 1);
  /** The hidden keys that apply to what is drawn: a period (both bars of it), or `period|income` / `period|expense` (that bar alone, only in the two-bar view). */
  function validHidden(keys) {
    const n = barsPer();
    return (A.trendHidden || []).filter((k) => keys.includes(k.split('|')[0]) && (n === 2 || !k.includes('|')));
  }
  /** Hide for a while (only the view): a period, or one bar of it (`period|income`). The last bar that is shown cannot be hidden. */
  function hideTrendKey(cur, key, el) {
    const per = trendPeriods(cur), dy = trendDay(per), ps = dy ? dy.keys : per, n = barsPer();
    const bars = new Set();
    for (const k of validHidden(ps).concat(key)) { const [p, sr] = k.split('|'); if (sr) bars.add(p + '|' + sr); else for (const x of n === 2 ? ['income', 'expense'] : ['']) bars.add(p + '|' + x); }
    if (bars.size >= ps.length * n) { window.UI.toast('אי אפשר להסתיר את כל העמודות'); return; }
    A.trendHidden = A.trendHidden || [];
    if (!A.trendHidden.includes(key)) A.trendHidden = A.trendHidden.concat(key);
    window.Charts.setHidden($('#trend-cv', el), A.trendHidden);
    setHTML($('#trend-hid', el), trendHidRow(cur));
  }
  /** The tap in "hide" mode: only the bar that was tapped (income or expenses), not the whole month. */
  function hideTrendColumn(cur, p, el, series) { hideTrendKey(cur, series ? p + '|' + series : p, el); }
  /** The row under the trend that says which columns are hidden for a while (the months, or the days while a month is shown by day). */
  function trendHidRow(cur) {
    const per = trendPeriods(cur), day = trendDay(per), keys = day ? day.keys : per;
    const SER = { income: 'הכנסות', expense: 'הוצאות' };
    return window.Charts.hiddenRow(validHidden(keys), (k) => { const [p, sr] = k.split('|'); return (day ? day.labels[day.keys.indexOf(p)] : F.monthName(p, true)) + (sr ? ' · ' + SER[sr] : ''); });
  }
  function trendCard(month, cur) {
    const view = trendView(), sc = sinceChoice(cur);
    const periods = trendPeriods(cur);
    const totals = S.totals();
    const base = F.baseline(S.totalsRegular(), 'expense', S.data.settings, cur), baseI = F.baseline(S.totalsRegular(), 'income', S.data.settings, cur);
    const viewName = trendViews().find((x) => x[0] === view)[1];
    const mk = view === 'market' ? F.marketMonths(S.data.txns) : null;
    const mkTotal = mk ? F.round2(periods.reduce((s, p) => s + (mk[p] ? mk[p].net : 0), 0)) : 0;
    const cv = cardsOf(view), cm = cv ? cardMonthsOf(view, cv) : null;
    const cmTotal = cm ? F.round2(periods.reduce((s, p) => s + (cm[p] ? cm[p].total : 0), 0)) : 0;
    const C = window.Charts.css();
    const preview = mk ? html`${viewName} ${signed(mkTotal, { dec: 0 })} · ${periods.length} חודשים`
      : cm ? html`${viewName} <span class="num">${money(cmTotal, { dec: 0 })}</span> · ${periods.length} חודשים` : `${viewName} · ${periods.length} חודשים`;
    return foldCard('trend', 'trend', 'מגמה', preview, html`
      <label class="f" for="trend-view" style="margin-top:0">מה להציג</label>
      <select id="trend-view" style="margin-bottom:10px">${trendViews().map(([k, l]) => html`<option value="${k}" ${view === k ? 'selected' : ''}>${l}</option>`)}</select>
      ${isOne(view) && trendViews().some((x) => x[0] === allViewOf(view)) ? html`<button type="button" class="link" data-card-all style="min-height:40px;margin-bottom:6px">${icon('chevR')} ${trendViews().find((x) => x[0] === allViewOf(view))[1]}</button>` : ''}
      ${sinceSelect('trend-from', sc, false)}
      ${trendDay(periods) ? html`<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-top:10px"><button type="button" class="link" data-daysback style="min-height:40px">${icon('chevR')} חזרה לחודשים</button><button type="button" class="link" data-pick="${A.trendDay}" style="min-height:40px">הצג את החודש למעלה</button><b>ימי ${F.monthName(A.trendDay)}</b></div>${window.Charts.unitRow(trendDay(periods).unit)}` : ''}
      <div style="height:12px"></div>
      <div class="legend">${cv
        ? html`${isAll(view) ? cv.map((id) => html`<button type="button" class="legbtn" data-card-view="${id}"><i class="key" style="background:${cardColor(C, id)}"></i>${S.accountName(id)} ${icon('chevL', 'chev')}</button>`) : html`<span><i class="key" style="background:var(--expense)"></i>${spentWord(view)}</span>`}<span><i class="ln"></i>ממוצע</span>`
        : view === 'market'
        ? html`<span><i class="key" style="background:var(--income)"></i>רווח</span><span><i class="key" style="background:var(--expense)"></i>הפסד</span><span><i class="ln"></i>ממוצע</span>`
        : view === 'balance'
        ? html`<span><i class="key" style="background:var(--income)"></i>עודף</span><span><i class="key" style="background:var(--expense)"></i>גירעון</span><span><i class="ln"></i>ממוצע</span>`
        : html`<span><i class="key" style="background:var(--income)"></i>הכנסות</span><span><i class="key" style="background:var(--expense)"></i>הוצאות</span>${base ? html`<span><i class="ln"></i>ממוצע הוצאות</span>` : ''}${baseI ? html`<span><i class="ln dash"></i>ממוצע הכנסות</span>` : ''}`}</div>
      <div class="trend-wrap"><canvas id="trend-y" aria-hidden="true"></canvas><div id="trend-scroll" class="trend-scroll"><div id="trend-inner"><canvas id="trend-cv" role="img" aria-label="${viewName} לפי חודש. לחיצה על עמודה מציגה את הסכומים"></canvas></div></div></div>
      <div id="trend-tapmode">${window.Charts.tapModeRow(A.trendTapMode || 'drill', !trendDay(periods) && view !== 'market', undefined, isAll(view) && !trendDay(periods) ? [['card', 'הצג כרטיס']] : [])}</div>
      <div id="trend-pick" class="small" style="min-height:34px;margin-top:6px"></div>
      <div id="trend-hid">${trendHidRow(cur)}</div>
      <p class="small" style="margin:2px 0 0">אפשר לגלול הצידה. הבחירה "לחיצה על עמודה" קובעת מה הלחיצה עושה: ${trendDay(periods) || view === 'market' ? '' : 'יורדת לימים של החודש, '}מציגה את הסכומים של ${trendDay(periods) ? 'היום' : 'החודש'}${isAll(view) && !trendDay(periods) ? ', מציגה את הכרטיס שהחלק שלו נלחץ' : ''} או מסתירה את העמודה. ${isAll(view) ? 'לחיצה על שם כרטיס במקרא מציגה רק אותו.' : ''} ${isForeign(view) ? 'רכישות בחו"ל: מה שדף החיוב מסמן כעסקת חו"ל, או בית עסק שהשם שלו נגמר בקוד מדינה. חודש שיש בו רק סכום חודשי של הכרטיס, בלי פירוט, אין בו רכישות בחו"ל.' : ''} הסכומים נסגרים אחרי כמה שניות או בלחיצה מחוץ לגרף. ${mk ? 'שוק ההון: רווח או הפסד ממומש ממכירות, אחרי מס. לא כולל שינוי בשווי אחזקות שעוד לא נמכרו.' : S.countNoise() ? 'ההפרעות נספרות.' : 'בלי ההפרעות.'}</p>
      <details style="margin-top:8px"><summary style="cursor:pointer;min-height:36px;display:flex;align-items:center">הצג כטבלה</summary>
        <div class="tbl-wrap">${cm ? html`<table><thead><tr><th>חודש</th>${isAll(view) ? cv.map((id) => html`<th class="n">${S.accountName(id)}</th>`) : ''}<th class="n">${isAll(view) ? 'סה"כ' : 'הוצאות'}</th></tr></thead><tbody>
          ${periods.filter((p) => cm[p]).reverse().map((p) => html`<tr><td>${F.monthName(p)}</td>${isAll(view) ? cv.map((id) => html`<td class="n">${cm[p].byCard[id] ? money(cm[p].byCard[id], { dec: 0 }) : '—'}</td>`) : ''}<td class="n">${money(cm[p].total, { dec: 0 })}</td></tr>`)}
          </tbody></table>` : mk ? html`<table><thead><tr><th>חודש</th><th class="n">רווחים</th><th class="n">הפסדים</th><th class="n">מס</th><th class="n">נטו</th></tr></thead><tbody>
          ${periods.filter((p) => mk[p]).reverse().map((p) => html`<tr><td>${F.monthName(p)}</td><td class="n">${money(mk[p].gains, { dec: 0 })}</td><td class="n">${money(mk[p].losses, { dec: 0 })}</td><td class="n">${money(mk[p].tax, { dec: 0 })}</td><td class="n">${signed(mk[p].net, { dec: 0 })}</td></tr>`)}
          </tbody></table>` : html`<table><thead><tr><th>חודש</th><th class="n">הכנסות</th><th class="n">הוצאות</th><th class="n">הפרש</th></tr></thead><tbody>
          ${periods.slice().reverse().map((p) => { const t = totals[p]; return html`<tr><td>${F.monthName(p)}</td><td class="n">${t ? money(t.income, { dec: 0 }) : '—'}</td><td class="n">${t ? money(t.expense, { dec: 0 }) : '—'}</td><td class="n">${t ? signed(t.balance, { dec: 0 }) : '—'}</td></tr>`; })}
          </tbody></table>`}</div></details>`);
  }

  /** Nothing in the dataset yet (a new install, a new folder): the three ways to get something in. */
  function emptyCard() {
    return html`<section class="card" id="empty-card"><h2>עוד אין נתונים</h2>
      <p class="small" style="margin-top:0">${Sync.ready() ? 'הסנכרון הבא יטען את מה שבספר. אפשר גם להתחיל להזין.' : 'התחילו להזין תנועות, ייבאו קובץ מהבנק או מחברת האשראי, או הצטרפו עם הזמנה שקיבלתם.'}</p>
      <div class="btn-row">${window.Features.add ? html`<button type="button" class="primary" data-empty="add">${icon('plus')} הוספת תנועה</button>` : ''}
        <button type="button" ${window.Features.add ? '' : 'class="primary"'} data-empty="import">${icon('upload')} ייבוא קובץ</button>
        ${Sync.ready() ? '' : html`<button type="button" data-empty="connect">${icon('sync')} הצטרפות עם הזמנה</button>`}</div></section>`;
  }

  /** The one thing the summary shows to begin with: the month's income, expenses and what is left. */
  function summaryCard(t, month, cur, empty) {
    // disturbances (flag noise) of the month: left out of the totals above unless the switch is on
    const nz = S.live().filter((x) => x.period === month && F.flagSet(x).has('noise') && !F.flagSet(x).has('skip') && !F.flagSet(x).has('agg'));
    const nzSum = (type) => F.round2(nz.filter((x) => x.type === type).reduce((s, x) => s + +x.amount, 0));
    const counting = S.countNoise();
    const tap = window.Features.home.includes('breakdown');          // income and expenses open their breakdown
    const row = (type, key, label, value) => tap
      ? html`<button type="button" class="line" data-breakdown="${type}" aria-label="פירוט ${label}"><span><i class="key" style="background:var(--${type})"></i>${label}</span><span class="val"><b class="num">${money(value, { dec: 0 })}</b>${icon('chevL', 'chev')}</span></button>`
      : html`<div class="line"><span><i class="key" style="background:var(--${type})"></i>${label}</span><b class="num">${money(value, { dec: 0 })}</b></div>`;
    const preview = html`הכנסות <span class="num">${money(t.income, { dec: 0 })}</span> · הוצאות <span class="num">${money(t.expense, { dec: 0 })}</span> · ${month === cur ? 'יתרה עד היום' : 'יתרה'} ${signed(t.balance, { dec: 0 })}`;
    return foldCard('month', 'summary', 'הכנסות והוצאות', preview, html`
      ${row('income', 'income', 'הכנסות', t.income)}
      ${row('expense', 'expense', 'הוצאות', t.expense)}
      <div class="line total"><span>${month === cur ? 'יתרה עד היום' : 'יתרה'}</span>${signed(t.balance, { dec: 0 })}</div>
      ${nz.length ? html`<div class="small noise-line" style="margin:10px 0 0;display:flex;gap:10px;align-items:center;justify-content:space-between"><span>${counting ? 'כולל' : 'לא כולל'} ${nz.length} הפרעות<br>הכנסות <span class="num">${money(nzSum('income'), { dec: 0 })}</span> · הוצאות <span class="num">${money(nzSum('expense'), { dec: 0 })}</span></span><button type="button" class="link" data-noise-toggle style="min-height:36px">${counting ? 'נטרל' : 'ספור'}</button></div>` : ''}
      ${tap ? html`<p class="small" style="margin:10px 0 0">לחיצה על הכנסות או הוצאות מציגה פירוט לפי קטגוריה.</p>` : ''}
      ${empty ? html`<p class="small" style="margin:6px 0 0">אין עדיין תנועות בחודש הזה.</p>` : month === cur ? html`<p class="small" style="margin:6px 0 0">החודש עוד לא נגמר.</p>` : ''}`);
  }

  /** The balance of all the months together, whatever month is chosen above: for comparing with the bank. From the first month or from a
   * chosen one (the bank's statement starts in November 2024), up to and including this month. Follows the disturbances switch. */
  function allTimeCard(totals, cur) {
    const { ps, options, from } = sinceChoice(cur);
    if (!ps.length) return '';
    const inRange = (p) => p <= cur && (!from || p >= from);
    // the same months as the trend (every calendar month from the chosen one to the current month, one with no data yet counts too), so that
    // the two strips always show the same number of months
    const months = trendPeriods(cur), n = months.length;
    let income = 0, expense = 0;
    for (const p of months) if (totals[p]) { income += totals[p].income; expense += totals[p].expense; }
    income = F.round2(income); expense = F.round2(expense);
    const nz = S.live().filter((x) => F.flagSet(x).has('noise') && !F.flagSet(x).has('skip') && !F.flagSet(x).has('agg') && inRange(x.period));
    const nzSum = (type) => F.round2(nz.filter((x) => x.type === type).reduce((s, x) => s + +x.amount, 0));
    const counting = S.countNoise();
    const bal = F.round2(income - expense);
    // the list of the trend ("מה להציג"), one choice for both, without the monthly balance (the owner: not useful here; it is a chart, which the trend
    // keeps): the totals, or the stock market. When the trend is on the monthly balance this card shows the totals and leaves the choice as it is.
    const view = trendView() === 'balance' ? 'flow' : trendView();
    const mk = view === 'market' ? F.marketMonths(S.data.txns) : null;
    const mt = { gains: 0, losses: 0, tax: 0, net: 0 };
    if (mk) for (const p of months) if (mk[p]) { mt.gains += mk[p].gains; mt.losses += mk[p].losses; mt.tax += mk[p].tax; mt.net += mk[p].net; }
    for (const k of Object.keys(mt)) mt[k] = F.round2(mt[k]);
    const cv = cardsOf(view), cm = cv ? cardMonthsOf(view, cv) : null;
    const byCard = {}, cardMonthsN = new Set();
    let cardsTotal = 0;
    if (cm) for (const p of months) if (cm[p]) { cardsTotal += cm[p].total; cardMonthsN.add(p); for (const id of cv) byCard[id] = (byCard[id] || 0) + (cm[p].byCard[id] || 0); }
    cardsTotal = F.round2(cardsTotal);
    const viewName = trendViews().find((x) => x[0] === view)[1];
    const preview = mk ? html`שוק ההון ${signed(mt.net, { dec: 0 })} · ${n} חודשים`
      : cm ? html`${viewName} <span class="num">${money(cardsTotal, { dec: 0 })}</span> · ${n} חודשים`
      : html`מאזן ${signed(bal, { dec: 0 })} · ${n} חודשים`;
    const line = (key, label, value) => html`<div class="line"><span>${key ? html`<i class="key" style="background:var(--${key})"></i>` : ''}${label}</span>${value}</div>`;
    const bold = (v) => html`<b class="num">${money(v, { dec: 0 })}</b>`;
    const Cc = window.Charts.css();
    const body = cm ? html`
      ${isAll(view) ? cv.map((id) => html`<div class="line"><span><i class="key" style="background:${cardColor(Cc, id)}"></i>${S.accountName(id)}</span>${bold(F.round2(byCard[id] || 0))}</div>`) : ''}
      <div class="line total"><span>${isAll(view) ? (isForeign(view) ? 'סה"כ רכישות בחו"ל' : 'סה"כ כל הכרטיסים') : spentWord(view)}</span><b class="num">${money(cardsTotal, { dec: 0 })}</b></div>
      ${cardMonthsN.size ? html`<div class="line"><span>ממוצע לחודש (${cardMonthsN.size} חודשים עם חיובים)</span>${bold(F.round2(cardsTotal / cardMonthsN.size))}</div>` : ''}
      <p class="small" style="margin:8px 0 0">${isForeign(view) ? 'רכישות בחו"ל לפי דפי החיוב של הכרטיסים (עסקת חו"ל, או בית עסק שהשם שלו נגמר בקוד מדינה). חודש שיש בו רק סכום חודשי של הכרטיס אין בו פירוט, ולכן אין בו רכישות בחו"ל. זיכוי הוא סכום שלילי.' : 'מה שנספר לכרטיסים: הפירוט של כל חודש, ובחודשים שיש בהם רק סכום חודשי, הסכום הזה. זיכוי הוא סכום שלילי.'}</p>`
      : mk ? html`
      ${line('income', 'רווחים', bold(mt.gains))}
      ${line('expense', 'הפסדים', bold(mt.losses))}
      ${line('', 'מס על הרווחים', bold(mt.tax))}
      <div class="line total"><span>שוק ההון נטו</span>${signed(mt.net, { dec: 0 })}</div>
      <p class="small" style="margin:8px 0 0">רווח או הפסד ממומש ממכירות, אחרי מס. לא כולל שינוי בשווי אחזקות שעוד לא נמכרו.</p>`
      : html`
      <div class="line"><span><i class="key" style="background:var(--income)"></i>הכנסות</span><b class="num">${money(income, { dec: 0 })}</b></div>
      <div class="line"><span><i class="key" style="background:var(--expense)"></i>הוצאות</span><b class="num">${money(expense, { dec: 0 })}</b></div>
      <div class="line total"><span>מאזן</span>${signed(bal, { dec: 0 })}</div>`;
    return foldCard('all', 'alltime', 'מאזן כל החודשים', preview, html`
      <label class="f" for="alltime-view" style="margin-top:0">מה להציג</label>
      <select id="alltime-view" style="margin-bottom:10px">${trendViews().filter(([k]) => k !== 'balance').map(([k, l]) => html`<option value="${k}" ${view === k ? 'selected' : ''}>${l}</option>`)}</select>
      ${sinceSelect('alltime-from', { options, from }, false)}
      ${body}
      ${nz.length && !mk && !cm ? html`<div class="small noise-line" style="margin:10px 0 0;display:flex;gap:10px;align-items:center;justify-content:space-between"><span>${counting ? 'כולל' : 'לא כולל'} ${nz.length} הפרעות<br>הכנסות <span class="num">${money(nzSum('income'), { dec: 0 })}</span> · הוצאות <span class="num">${money(nzSum('expense'), { dec: 0 })}</span></span><button type="button" class="link" data-noise-toggle style="min-height:36px">${counting ? 'נטרל' : 'ספור'}</button></div>` : ''}
      <p class="small" style="margin:10px 0 0">עד ${F.monthName(cur)}, בלי קשר לחודש שנבחר למעלה. הוצאות האשראי נספרות, לפי החיוב או הפירוט של כל כרטיס. לא נספרים החיוב המרוכז של הכרטיס בחשבון הבנק (הוא אותה הוצאה, ולכן לא סופרים אותו פעם שנייה), קניות ומכירות של ני"ע והעברות לעצמך (הן רק מזיזות כסף). מהשקעות בני"ע נספרים רק הרווח או ההפסד של כל מכירה, המס עליו והדיבידנדים. בגלל זה המאזן לא חייב להיות שווה ליתרה בבנק.</p>`);
  }

  Views.home = function (el) {
    const on = (k) => window.Features.home.includes(k);
    const today = F.todayStr(), cur = today.slice(0, 7);
    const totals = S.totals();
    if (!A.month) {                                    // open on the current month, or the latest one that has data
      const ps = F.allPeriods(totals).filter((p) => p <= cur);
      A.month = (totals[cur] || on('forecast')) ? cur : (ps[ps.length - 1] || cur);    // the forecast belongs to the current month
    }
    const last = lastMonth();
    if (A.month > last) A.month = last;
    const month = A.month;
    const t = totals[month] || { income: 0, expense: 0, balance: 0 };
    const regular = S.totalsRegular();
    const baseE = F.baseline(regular, 'expense', S.data.settings, month);
    const baseI = F.baseline(regular, 'income', S.data.settings, month);
    const ps = monthList();
    const first = ps[0] || cur;

    const delta = (v, base, goodWhenUp) => {
      if (!on('kpiDelta') || !base || month === cur) return '';   // a running month is not comparable with a full-month average
      const d = (v - base) / base;
      const good = goodWhenUp ? d >= 0 : d <= 0;
      return html`<span class="${good ? 'pos' : 'neg'}">${pct(d)}</span> מהממוצע`;
    };
    const nUnc = on('unclassified') ? S.live().filter((x) => F.counted(x) && x.category === 'uncategorized' && !F.flagSet(x).has('agg')).length : 0;

    setHTML(el, html`
      <div class="monthbar">
        <button type="button" class="step" data-step="1" aria-label="חודש קודם" ${month <= first ? 'disabled' : ''}>${icon('chevR')}</button>
        <button type="button" class="label" id="month-label" aria-haspopup="dialog">${F.monthName(month)}</button>
        <button type="button" class="step" data-step="-1" aria-label="חודש הבא" ${month >= last ? 'disabled' : ''}>${icon('chevL')}</button>
      </div>
      ${month > cur ? html`<p class="small" style="margin:0 0 10px">חודש עתידי: מה שכבר סגור על הכרטיסים (תשלומים), בלי הוצאות שעוד לא נעשו.</p>` : ''}
      ${S.live().length ? '' : emptyCard()}
      ${on('summary') ? summaryCard(t, month, cur, !totals[month]) : ''}
      ${on('forecast') && month === cur && isOpen('month') ? forecastCard(month, today, { expense: baseE, income: baseI }) : ''}
      ${on('allTime') ? allTimeCard(totals, cur) : ''}
      ${on('kpis') ? html`<div class="kpis">
        <div class="kpi"><div class="l"><i class="key" style="background:var(--income)"></i>הכנסות</div><div class="v"><span class="num">${money(t.income, { dec: 0 })}</span></div><div class="d">${delta(t.income, baseI, true)}</div></div>
        <div class="kpi"><div class="l"><i class="key" style="background:var(--expense)"></i>הוצאות</div><div class="v"><span class="num">${money(t.expense, { dec: 0 })}</span></div><div class="d">${delta(t.expense, baseE, false)}</div></div>
        <div class="kpi"><div class="l">יתרה${month === cur ? ' עד היום' : ''}</div><div class="v">${signed(t.balance, { dec: 0 })}</div><div class="d">${on('kpiDelta') ? (t.balance >= 0 ? 'חיסכון' : 'גירעון') : ''}</div></div>
      </div>` : ''}
      ${nUnc ? html`<div class="notice"><span>${nUnc} תנועות ללא סיווג</span><button type="button" data-go-unc>סיווג מהיר</button></div>` : ''}
      ${on('categories') ? categoryCard(month) : ''}
      ${on('trend') ? trendCard(month, cur) : ''}
    `);

    // ---- a swipe to the right or to the left moves one month, like the two arrows of the month bar (right = the month before, left = the
    // next one; nothing at the first or the current month). Not from a place that scrolls sideways (the trend chart, a table) or
    // from a field, and only for a clearly horizontal, quick, one-finger move.
    let sw = null;
    el.ontouchstart = (e) => {
      const t = e.touches[0];
      sw = e.touches.length === 1 && !e.target.closest('.trend-scroll, .tbl-wrap, select, input, textarea') ? { x: t.clientX, y: t.clientY, at: Date.now() } : null;
    };
    el.ontouchend = (e) => {
      const g = sw; sw = null;
      const t = e.changedTouches[0];
      if (!g || !t) return;
      const dx = t.clientX - g.x, dy = t.clientY - g.y;
      if (Math.abs(dx) < 60 || Math.abs(dx) < 1.5 * Math.abs(dy) || Date.now() - g.at > 800) return;
      const btn = $(dx > 0 ? '[data-step="1"]' : '[data-step="-1"]', el);
      if (btn && !btn.disabled) btn.click();
    };
    el.ontouchcancel = () => { sw = null; };

    // ---- events
    el.onchange = (e) => {
      if (e.target.matches('[data-tapsel]')) { A.trendTapMode = e.target.value; return; }          // what a tap on a column does
      if (e.target.id === 'alltime-from' || e.target.id === 'trend-from') { pref('allTimeFrom', e.target.value); window.App.render(); }   // one choice for both
      if (e.target.id === 'trend-view' || e.target.id === 'alltime-view') { setTrendView(e.target.value); window.App.render(); }   // one choice for both
    };
    el.onclick = (e) => {
      const step = e.target.closest('[data-step]');
      if (step) { A.month = F.addMonths(month, -step.dataset.step); window.App.render(); return; }
      if (e.target.closest('#month-label')) { openMonthPicker(); return; }
      if (e.target.closest('[data-card-all]')) { setTrendView(allViewOf(trendView()), true); window.App.render(); return; }          // back from one card to all of them
      const cl = e.target.closest('[data-card-view]');
      if (cl) { setTrendView(oneViewOf(trendView(), cl.dataset.cardView), true); window.App.render(); return; }          // a card in the legend: only that card
      const em = e.target.closest('[data-empty]');
      if (em) { if (em.dataset.empty === 'add') window.Views.openTxEditor(null); else if (em.dataset.empty === 'import') window.Views.openImport(); else window.App.go('more', { push: true }); return; }
      const fd = e.target.closest('[data-fold]');
      if (fd) { A.fold[fd.dataset.fold] = !isOpen(fd.dataset.fold); window.App.render(); return; }
      if (e.target.closest('[data-noise-toggle]')) { S.setCountNoise(!S.countNoise()); return; }
      const bd = e.target.closest('[data-breakdown]');
      if (bd) { window.Views.openBreakdown(bd.dataset.breakdown, month); return; }
      const cat = e.target.closest('[data-cat]');
      if (cat) { A.tx = { month, cat: cat.dataset.cat, type: 'expense' }; window.App.go('tx', { push: true }); return; }
      if (e.target.closest('[data-go-import]')) { window.App.go('more', { push: true }); window.Views.openImport(); return; }
      if (e.target.closest('[data-go-unc]')) { window.App.go('tx', { push: true }); window.Views.openClassify(); return; }
      // a column hidden for a while (only the view: nothing in the data changes), to see the others at a truer scale
      const dm = e.target.closest('[data-daym]');
      if (dm) { setTrendDay(dm.dataset.daym); window.App.render(); return; }
      { const du = e.target.closest('[data-dayunit]'); if (du) { window.UI.pref('dayUnit', du.dataset.dayunit); window.App.render(); return; } }
      if (e.target.closest('[data-daysback]')) { A.trendDay = ''; window.App.render(); return; }
      const hm = e.target.closest('[data-hidem]'), uh = e.target.closest('[data-unhide]'), ua = e.target.closest('[data-unhide-all]');
      if (hm || uh || ua) {
        A.trendHidden = A.trendHidden || [];
        if (hm) { hideTrendKey(cur, hm.dataset.hidem, el); return; }
        if (uh) A.trendHidden = A.trendHidden.filter((x) => x !== uh.dataset.unhide);
        else A.trendHidden = [];
        window.Charts.setHidden($('#trend-cv', el), A.trendHidden);
        setHTML($('#trend-hid', el), trendHidRow(cur));
        return;
      }
      const pk = e.target.closest('[data-pick]');
      if (pk) { A.month = pk.dataset.pick; window.scrollTo(0, 0); window.App.render(); return; }          // the month is shown above: go there
      const sv = e.target.closest('[data-save-cycle]');
      if (sv) {
        const id = sv.dataset.saveCycle, inp = $(`[data-cycle="${id}"]`, el);
        const v = parseFloat(inp.value);
        if (!isFinite(v) || v < 0) { window.UI.toast('הזן סכום'); return; }
        S.setSettings({ cardCycle: Object.assign({}, S.data.settings.cardCycle, { [id]: { amount: v, asOf: today } }) });
        window.UI.toast('הצפי עודכן');
      }
    };

    // ---- chart
    if (on('trend') && isOpen('trend')) {
      const periods0 = trendPeriods(cur);
      // (the averages are computed by avgFn below, so that a hidden column is out of them)
      const view = trendView();
      const scroll = $('#trend-scroll', el), inner = $('#trend-inner', el);
      const mk = view === 'market' ? F.marketMonths(S.data.txns) : null;
      const cv = cardsOf(view), cm = cv ? cardMonthsOf(view, cv) : null;
      const day = trendDay(periods0);                                    // a month shown day by day (a second tap on its column)
      const periods = day ? day.keys : periods0;
      const slot = day ? 40 : view === 'balance' || mk || cv ? 44 : 64;  // the width of a column: wide columns, the chart scrolls
      inner.style.width = Math.max(scroll.clientWidth, periods.length * slot) + 'px';
      const pick = $('#trend-pick', el);
      // the average of the months shown (the complete months only: this one is not over), a thin line; the income and expenses view has its own, the expenses average of the owner's settings
      const mean = (vals) => (vals.length ? F.round2(vals.reduce((a, b) => a + b, 0) / vals.length) : null);
      // the averages follow what is hidden (a hidden column is out of its average too, the chart asks again on every hide): a key is a period or `period|income` / `period|expense`
      const avgFn = (hid) => {
        const out = { avg: null, baseline: null, baselineIncome: null };
        const sk = (series) => new Set(periods.filter((p) => hid.has(p) || (series && hid.has(p + '|' + series))));
        const ok = (p) => !hid.has(p);
        if (day) {                                                        // a month by day: the average per day (the days before today), without the hidden columns
          const cmv = (vals, series) => window.Charts.completeMean(periods, vals, sk(series), day.unit === 'week' ? 6 : 0);
          if (view === 'balance') out.avg = cmv(day.income.map((v, i) => v - day.expense[i]));
          else if (cv) out.avg = cmv(day.expense);
          else { out.baseline = cmv(day.expense, 'expense'); out.baselineIncome = cmv(day.income, 'income'); }
          return out;
        }
        if (view === 'balance') out.avg = mean(periods.filter((p) => p < cur && totals[p] && ok(p)).map((p) => totals[p].income - totals[p].expense));
        else if (mk) out.avg = mean(periods.filter((p) => p < cur && mk[p] && ok(p)).map((p) => mk[p].net));
        else if (cm) {
          const firstAb = isForeign(view) ? periods.find((p) => cm[p]) : null;               // purchases abroad: from the first month that has any (a month with none after it is a zero)
          out.avg = mean(periods.filter((p) => p < cur && ok(p) && (isForeign(view) ? firstAb && p >= firstAb : cm[p])).map((p) => (cm[p] ? cm[p].total : 0)));
        } else {
          out.baseline = F.baseline(regular, 'expense', S.data.settings, cur, undefined, sk('expense'));
          out.baselineIncome = F.baseline(regular, 'income', S.data.settings, cur, undefined, sk('income'));
        }
        return out;
      };
      const hid0 = avgFn(new Set(A.trendHidden || []));
      const avg = hid0.avg;
      // hiding is of one bar: income or expenses (the two-bar view), or the single bar of the balance and the stock market
      const hideBtn = (p) => (view === 'flow' ? html` <button type="button" class="link" data-hidem="${p}|income">הסתר הכנסות</button> <button type="button" class="link" data-hidem="${p}|expense">הסתר הוצאות</button>` : html` <button type="button" class="link" data-hidem="${p}">הסתר מהגרף</button>`);
      const opts = {
        mode: view === 'balance' || mk ? 'balance' : 'bars', yCanvas: $('#trend-y', el), scrollEl: scroll,
        periods, labels: day ? day.labels : undefined, titles: day ? day.titles : undefined,
        // the stock market: the gains against the losses and the tax, so that the bars (income less expense) are the result after tax
        income: day ? day.income : periods.map((p) => (mk ? (mk[p] ? mk[p].gains : 0) : totals[p] ? totals[p].income : 0)),
        expense: day ? day.expense : periods.map((p) => (mk ? (mk[p] ? mk[p].losses + mk[p].tax : 0) : totals[p] ? totals[p].expense : 0)),
        label: mk ? 'תוצאת שוק ההון' : undefined,
        weekly: !!(day && day.unit === 'week'), avgLabel: day && day.unit === 'week' ? 'ממוצע שבועי' : undefined, baseline: mk ? null : hid0.baseline, baselineIncome: mk ? null : hid0.baselineIncome, avg, avgFn, selected: month, hidden: A.trendHidden || [],
        onTap: (p, hit) => {                                             // what a tap does is chosen under the chart: down to the days (the default), the amounts, or hide the bar
          const mode0 = A.trendTapMode || 'drill';
          const how = mode0 === 'card' && !(isAll(view) && !day) ? 'drill' : (day || mk) && mode0 === 'drill' ? 'info' : mode0;       // "show the card" belongs to the all-cards view
          if (how === 'card') {                                            // the part of the column that was tapped: that card alone
            const id = hit && hit.dataset >= 0 ? cv[hit.dataset] : '';
            if (id) setTimeout(() => { setTrendView(oneViewOf(view, id), true); window.App.render(); }, 0);
            return;
          }
          if (how === 'hide') { hideTrendColumn(cur, p, el, hit && hit.series); return; }
          if (how === 'drill') { setTimeout(() => { setTrendDay(p); window.App.render(); }, 0); return; }          // deferred: render() destroys the chart, and this is its own click handler
          if (day) {
            const i = day.keys.indexOf(p);
            setHTML(pick, cv ? html`<b>${day.titles[i]}</b> · ${isForeign(view) ? 'רכישות בחו"ל' : 'הוצאות בכרטיסים'} <span class="num">${money(day.expense[i], { dec: 0 })}</span>${hideBtn(p)}`
              : html`<b>${day.titles[i]}</b> · הכנסות <span class="num">${money(day.income[i], { dec: 0 })}</span> · הוצאות <span class="num">${money(day.expense[i], { dec: 0 })}</span>${hideBtn(p)}`);
            return;
          }
          if (cm) {
            const m = cm[p] || { total: 0, byCard: {} };
            setHTML(pick, html`<b>${F.monthName(p)}</b> · ${isAll(view) ? html`סה"כ <span class="num">${money(m.total, { dec: 0 })}</span>${cv.filter((id) => m.byCard[id]).map((id) => html` · ${S.accountName(id)} <span class="num">${money(m.byCard[id], { dec: 0 })}</span>`)}` : html`${isForeign(view) ? 'רכישות בחו"ל' : 'הוצאות'} <span class="num">${money(m.total, { dec: 0 })}</span>`} <button type="button" class="link" data-pick="${p}">הצג את החודש למעלה</button>${hideBtn(p)}`);
            return;
          }
          if (mk) {
            const m = mk[p] || { gains: 0, losses: 0, tax: 0, net: 0 };
            setHTML(pick, html`<b>${F.monthName(p)}</b> · רווחים <span class="num">${money(m.gains, { dec: 0 })}</span> · הפסדים <span class="num">${money(m.losses, { dec: 0 })}</span> · מס <span class="num">${money(m.tax, { dec: 0 })}</span> · נטו ${signed(m.net, { dec: 0 })} <button type="button" class="link" data-pick="${p}">הצג את החודש למעלה</button>${hideBtn(p)}`);
            return;
          }
          const t = totals[p] || { income: 0, expense: 0, balance: 0 };
          setHTML(pick, html`<b>${F.monthName(p)}</b> · הכנסות <span class="num">${money(t.income, { dec: 0 })}</span> · הוצאות <span class="num">${money(t.expense, { dec: 0 })}</span> <button type="button" class="link" data-pick="${p}">הצג את החודש למעלה</button> <button type="button" class="link" data-daym="${p}">ירידה לימים</button>${hideBtn(p)}`);
        },
      };
      const cvEl = $('#trend-cv', el);
      if (cv) {                                                          // the cards: one orange column, or a stacked column with a part per card
        const Cc = window.Charts.css();
        if (day) window.Charts.valueBars(cvEl, Object.assign({}, opts, { values: day.expense, label: isForeign(view) ? 'רכישות בחו"ל' : 'הוצאות בכרטיסים', color: (C2) => (cv.length === 1 ? cardColor(C2, cv[0]) : C2.expense) }));
        else if (isAll(view)) window.Charts.stackTrend(cvEl, Object.assign({}, opts, { series: cv.map((id) => ({ label: S.accountName(id), color: cardColor(Cc, id), data: periods.map((p) => (cm[p] && cm[p].byCard[id]) || 0) })) }));
        else window.Charts.valueBars(cvEl, Object.assign({}, opts, { values: periods.map((p) => (cm[p] ? cm[p].total : 0)), label: S.accountName(cv[0]), color: (C2) => cardColor(C2, cv[0]) }));
      } else window.Charts.trend(cvEl, opts);
      const i = periods.indexOf(month);                                  // opens on the latest months, or on the chosen month; a month by day opens on its first day
      scroll.scrollLeft = day ? 0 : i < 0 || month === cur ? scroll.scrollWidth : Math.max(0, (i + 0.5) * (inner.clientWidth / periods.length) - scroll.clientWidth / 2);
    }
  };
})();
