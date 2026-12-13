/* Recurring items and loans: what the month-end forecast expects. */
(function () {
  'use strict';
  const F = window.Finance, S = window.Store, A = window.AppState, I = window.FinanceImport;
  const { html, setHTML, icon, $, num, money, openSheet, toast } = window.UI;
  window.Views = window.Views || {};

  const catOptions = (type, sel) => S.data.categories.categories.filter((c) => c.type === type)
    .map((c) => html`<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${c.name}</option>`);

  function remaining(it, cur) {
    if (!it.endMonth) return '';
    const left = (+it.endMonth.slice(0, 4) - +cur.slice(0, 4)) * 12 + (+it.endMonth.slice(5) - +cur.slice(5)) + 1;
    return left > 0 ? `נשארו ${left} תשלומים (עד ${F.monthName(it.endMonth)})` : 'הסתיימה';
  }

  Views.recurring = function (el) {
    const cur = F.todayStr().slice(0, 7);
    const items = S.data.recurring;
    const live = (it) => it.active && !(it.endMonth && it.endMonth < cur);
    const sum = (type, kind) => items.filter((i) => live(i) && i.type === type && (kind == null || (kind === 'loan') === (i.kind === 'loan'))).reduce((s, i) => s + +i.amount, 0);
    const loans = items.filter((i) => i.kind === 'loan');
    const others = items.filter((i) => i.kind !== 'loan');
    const row = (it) => html`<button type="button" class="item" data-id="${it.id}" style="${live(it) ? '' : 'opacity:.55'}">
      <span class="t">${it.name}</span><span class="a"><span class="num">${money(it.amount, { dec: 2 })}</span></span>
      <span class="m"><span>${it.type === 'income' ? 'הכנסה' : 'הוצאה'}</span><span>· ${it.kind === 'loan' ? 'בכל חודש' : 'בערך ב-' + it.dayOfMonth + ' לחודש'}</span>
        ${!it.active ? html`<span class="chip small">כבויה</span>` : ''}${remaining(it, cur) ? html`<span class="chip small">${remaining(it, cur)}</span>` : ''}
        ${it.kind === 'loan' && it.autoDetected && /^הלוואה \d+$/.test(it.name) ? html`<span class="chip small">חסר שם ותאריך סיום</span>` : ''}</span></button>`;

    setHTML(el, html`
      <div class="kpis" style="grid-template-columns:1fr 1fr">
        <div class="kpi"><div class="l">הוצאות קבועות בחודש</div><div class="v"><span class="num">${money(sum('expense'), { dec: 0 })}</span></div><div class="d">מתוכן הלוואות <span class="num">${money(sum('expense', 'loan'), { dec: 0 })}</span></div></div>
        <div class="kpi"><div class="l">הכנסות קבועות בחודש</div><div class="v"><span class="num">${money(sum('income'), { dec: 0 })}</span></div><div class="d">לפי הסכום האחרון</div></div>
      </div>
      <div class="notice"><span>הצפי לסוף החודש מניח שכל פריט פעיל כאן ישולם פעם בחודש, אלא אם כבר נרשם החודש.</span><button type="button" id="add">הוספה</button></div>
      <h2 style="margin:14px 4px 8px">הלוואות ומשכנתא</h2>
      <div class="list">${loans.length ? loans.map(row) : html`<div class="empty">אין</div>`}</div>
      <h2 style="margin:18px 4px 8px">הוראות קבע והכנסות קבועות</h2>
      <div class="list">${others.length ? others.map(row) : html`<div class="empty">אין</div>`}</div>
    `);
    el.onclick = (e) => {
      if (e.target.closest('#add')) { edit(null); return; }
      const b = e.target.closest('[data-id]');
      if (b) edit(S.data.recurring.find((x) => x.id === b.dataset.id));
    };
  };

  function edit(it) {
    const isNew = !it;
    const x = it || { id: 'rec-' + Date.now().toString(36), name: '', type: 'expense', amount: '', dayOfMonth: 1, category: 'uncategorized', account: 'bank', match: '', active: true, kind: '' };
    openSheet(html`
      <h2>${isNew ? 'פריט קבוע חדש' : 'עריכת פריט קבוע'}<button type="button" class="iconbtn" data-close aria-label="סגירה">${icon('x')}</button></h2>
      <form id="rf" novalidate>
        <label class="f" for="r-name">שם</label><input id="r-name" type="text" value="${x.name}">
        <label class="f" for="r-type">סוג</label>
        <select id="r-type"><option value="expense" ${x.type === 'expense' ? 'selected' : ''}>הוצאה</option><option value="income" ${x.type === 'income' ? 'selected' : ''}>הכנסה</option></select>
        <label class="f" for="r-amount">סכום חודשי</label><input id="r-amount" type="text" inputmode="decimal" value="${x.amount}">
        <label class="f" for="r-day">יום בחודש</label><input id="r-day" type="number" min="1" max="31" value="${x.dayOfMonth}">
        <label class="f" for="r-cat">קטגוריה</label><select id="r-cat"></select>
        <label class="f" for="r-account">נרשם דרך</label>
        <select id="r-account">${S.data.accounts.map((a) => html`<option value="${a.id}" ${a.id === x.account ? 'selected' : ''}>${a.name}</option>`)}</select>
        <label class="f" for="r-match">טקסט לזיהוי כשהתשלום נרשם</label>
        <input id="r-match" type="text" value="${x.match || ''}" placeholder="למשל: מכבי (ריק = לפי קטגוריה וסכום)">
        <label class="check"><input type="checkbox" id="r-loan" ${x.kind === 'loan' ? 'checked' : ''}> הלוואה או משכנתא (מושווה כסכום חודשי לחשבון)</label>
        <label class="f" for="r-end">חודש התשלום האחרון (לא חובה)</label><input id="r-end" type="month" value="${x.endMonth || ''}">
        <label class="check"><input type="checkbox" id="r-active" ${x.active ? 'checked' : ''}> פעיל</label>
        <p class="err" id="r-err" role="alert"></p>
        <div class="btn-row"><button type="submit" class="primary">שמירה</button>${isNew ? '' : html`<button type="button" class="danger" id="r-del">מחיקה</button>`}</div>
      </form>`, (sh, close) => {
      const type = $('#r-type', sh), cat = $('#r-cat', sh);
      const draw = () => setHTML(cat, html`${catOptions(type.value, x.category)}`);
      draw(); type.addEventListener('change', () => { x.category = ''; draw(); });
      $('#rf', sh).addEventListener('submit', (e) => {
        e.preventDefault();
        const amount = I.parseAmount($('#r-amount', sh).value);
        const name = $('#r-name', sh).value.trim();
        if (!name || !(amount > 0)) { $('#r-err', sh).textContent = 'צריך שם וסכום'; return; }
        const next = Object.assign({}, x, {
          name, type: type.value, amount, dayOfMonth: Math.min(31, Math.max(1, +$('#r-day', sh).value || 1)), category: cat.value,
          account: $('#r-account', sh).value, match: F.norm($('#r-match', sh).value), active: $('#r-active', sh).checked,
          kind: $('#r-loan', sh).checked ? 'loan' : '', endMonth: $('#r-end', sh).value || '', autoDetected: false,
        });
        if (!next.endMonth) delete next.endMonth;
        if (!next.kind) delete next.kind;
        if (!next.match) delete next.match;
        const list = S.data.recurring.filter((r) => r.id !== x.id);
        list.push(next);
        S.setRecurring(list);
        close(); toast('נשמר');
      });
      const del = $('#r-del', sh);
      if (del) del.addEventListener('click', () => { S.setRecurring(S.data.recurring.filter((r) => r.id !== x.id)); close(); toast('נמחק'); });
    });
  }
})();
