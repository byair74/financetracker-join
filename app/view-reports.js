/* Reports: categories over a range, stacked by month, yearly table, running balance, top descriptions. */
(function () {
  'use strict';
  const F = window.Finance, S = window.Store, A = window.AppState;
  const { html, setHTML, $, num, signed, money } = window.UI;
  window.Views = window.Views || {};

  const RANGES = { 12: '12 חודשים', year: 'השנה', prev: 'שנה שעברה', all: 'הכל' };
  function range(key, cur) {
    const y = +cur.slice(0, 4);
    if (key === 'year') return [y + '-01', cur];
    if (key === 'prev') return [(y - 1) + '-01', (y - 1) + '-12'];
    if (key === 'all') return [S.data.settings.statsFrom || F.allPeriods(S.totals())[0], cur];
    return [F.addMonths(cur, -11), cur];
  }

  Views.reports = function (el) {
    const cur = F.todayStr().slice(0, 7);
    const r = A.rep = A.rep || { range: '12', type: 'expense' };
    const [from, to] = range(r.range, cur);
    const periods = F.periodsBetween(from, to);
    const C = window.Charts.css();
    const rows = F.categoryTotals(S.data.txns, { type: r.type, from, to }).filter((x) => x.total !== 0);
    const total = rows.reduce((s, x) => s + x.total, 0);

    // stacked chart: top 6 categories get a colour, everything else is "אחר"
    const NEUTRAL = window.Charts.NEUTRAL;
    const top = rows.filter((x) => !NEUTRAL.has(x.category)).slice(0, 6).map((x) => x.category);
    const colors = window.Charts.assignColors(top, S.data.settings.categoryColors);
    const byMonth = {};
    for (const t of S.data.txns) {
      if (!F.counted(t) || t.type !== r.type || t.period < from || t.period > to) continue;
      const k = top.includes(t.category) ? t.category : '_other';
      (byMonth[t.period] = byMonth[t.period] || {})[k] = (byMonth[t.period][k] || 0) + +t.amount;
    }
    const series = top.map((c) => ({ key: c, label: S.catName(c), color: C.slots[colors[c]], data: periods.map((p) => F.round2((byMonth[p] || {})[c] || 0)) }));
    if (rows.some((x) => !top.includes(x.category))) series.push({ key: '_other', label: 'אחר', color: C.other, data: periods.map((p) => F.round2((byMonth[p] || {})._other || 0)) });

    const years = F.yearTotals(S.totals());
    const cum = F.cumulative(S.totals(), S.data.settings.statsFrom || '2019-01', cur);
    const cumPeriods = Object.keys(cum);

    // top descriptions (itemized rows only)
    const d = new Map();
    for (const t of S.data.txns) {
      if (!F.counted(t) || t.type !== r.type || t.period < from || t.period > to || F.flagSet(t).has('agg')) continue;
      const k = F.norm(t.description);
      const e = d.get(k) || { name: t.description, n: 0, sum: 0 };
      e.n++; e.sum += +t.amount; d.set(k, e);
    }
    const topDesc = [...d.values()].sort((a, b) => b.sum - a.sum).slice(0, 10);
    const max = rows.length ? rows[0].total : 1;
    const dotStyle = (c) => (colors[c] != null ? `background:${C.slots[colors[c]]}` : `background:${C.other}`);

    setHTML(el, html`
      <div class="chips" role="group" aria-label="טווח">${Object.entries(RANGES).map(([k, l]) => html`<button type="button" class="chip" data-range="${k}" aria-pressed="${r.range === k}">${l}</button>`)}</div>
      <div class="seg" role="tablist"><button type="button" role="tab" data-type="expense" aria-selected="${r.type === 'expense'}">הוצאות</button><button type="button" role="tab" data-type="income" aria-selected="${r.type === 'income'}">הכנסות</button></div>

      <section class="card"><div class="card-head"><h2>לפי קטגוריה</h2><span class="small"><span class="num">${money(total, { dec: 0 })}</span></span></div>
        ${rows.length ? html`<ul class="bars">${rows.slice(0, 12).map((x) => html`<li><div class="top"><span class="nm"><i class="key" style="${dotStyle(x.category)};margin-inline-end:6px"></i>${S.catName(x.category)}</span><span><span class="num">${money(x.total, { dec: 0 })}</span> <span class="small">${total ? Math.round((x.total / total) * 100) : 0}%</span></span></div>
          <div class="track"><div class="fill" style="width:${Math.max(1, (Math.abs(x.total) / Math.abs(max)) * 100)}%"></div></div></li>`)}</ul>` : html`<div class="empty">אין נתונים בטווח</div>`}
      </section>

      <section class="card"><div class="card-head"><h2>לפי חודש</h2></div>
        <div class="legend">${series.map((s) => html`<span><i class="sw" style="background:${s.color}"></i>${s.label}</span>`)}</div>
        <div class="chart tall"><canvas id="stk" role="img" aria-label="${r.type === 'expense' ? 'הוצאות' : 'הכנסות'} לפי קטגוריה וחודש"></canvas></div>
        <details style="margin-top:8px"><summary style="cursor:pointer;min-height:36px;display:flex;align-items:center">הצג כטבלה</summary><div class="tbl-wrap"><table><thead><tr><th>חודש</th>${series.map((s) => html`<th class="n">${s.label}</th>`)}</tr></thead><tbody>
          ${periods.slice().reverse().map((p, i) => { const idx = periods.length - 1 - i; return html`<tr><td>${F.monthName(p)}</td>${series.map((s) => html`<td class="n">${s.data[idx] ? money(s.data[idx], { dec: 0, noSymbol: true }) : '—'}</td>`)}</tr>`; })}</tbody></table></div></details>
      </section>

      <section class="card"><div class="card-head"><h2>סיכום שנתי</h2></div><div class="tbl-wrap"><table><thead><tr><th>שנה</th><th class="n">הכנסות</th><th class="n">הוצאות</th><th class="n">הפרש</th><th class="n">הוצאה בחודש</th></tr></thead><tbody>
        ${Object.values(years).filter((y) => y.year >= (S.data.settings.statsFrom || '0000').slice(0, 4)).reverse().map((y) => html`<tr><td>${y.year}${y.months < 12 ? html` <span class="small">(${y.months} חודשים)</span>` : ''}</td><td class="n">${money(y.income, { dec: 0, noSymbol: true })}</td><td class="n">${money(y.expense, { dec: 0, noSymbol: true })}</td><td class="n">${signed(y.balance, { dec: 0, noSymbol: true })}</td><td class="n">${money(y.expense / y.months, { dec: 0, noSymbol: true })}</td></tr>`)}
      </tbody></table></div></section>

      <section class="card"><div class="card-head"><h2>מאזן מצטבר</h2><span class="small">הכנסות פחות הוצאות מאז ${F.monthName(cumPeriods[0], true)}</span></div>
        <div class="chart"><canvas id="cum" role="img" aria-label="מאזן מצטבר לאורך זמן"></canvas></div></section>

      ${topDesc.length ? html`<section class="card"><div class="card-head"><h2>הגדולים לפי תיאור</h2><span class="small">בלי סיכומים חודשיים</span></div>
        <div class="tbl-wrap"><table><tbody>${topDesc.map((x) => html`<tr><td style="white-space:normal">${x.name}</td><td class="n small">${x.n}×</td><td class="n">${money(x.sum, { dec: 0 })}</td></tr>`)}</tbody></table></div></section>` : ''}
    `);

    el.onclick = (e) => {
      const g = e.target.closest('[data-range]');
      if (g) { r.range = g.dataset.range; window.App.render(); return; }
      const ty = e.target.closest('[data-type]');
      if (ty) { r.type = ty.dataset.type; window.App.render(); }
    };
    window.Charts.stacked($('#stk', el), { periods, series, onPick: (p) => { A.month = p; window.App.go('home', { push: true }); } });
    window.Charts.line($('#cum', el), { periods: cumPeriods, data: cumPeriods.map((p) => cum[p]), label: 'מאזן מצטבר' });
  };
})();
