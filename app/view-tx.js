/* Transactions: filterable list, add/edit sheet, quick classification of uncategorized rows. */
(function () {
  'use strict';
  const F = window.Finance, S = window.Store, A = window.AppState, I = window.FinanceImport;
  const { html, raw, setHTML, icon, $, $$, num, signed, money, openSheet, toast, pref } = window.UI;
  window.Views = window.Views || {};
  const PAGE = 120;

  function filters() {
    const f = A.tx = A.tx || {};
    if (f.month === undefined) {
      const totals = S.totals(), want = A.month || F.todayStr().slice(0, 7);
      const ps = F.allPeriods(totals);
      f.month = totals[want] ? want : (ps[ps.length - 1] || want);     // a month that has rows to show
    }
    return f;
  }

  function matches(t, f, q) {
    if (f.month && f.month !== 'all' && t.period !== f.month) return false;
    if (f.type && t.type !== f.type) return false;
    if (f.cat && t.category !== f.cat) return false;
    if (f.account && t.account !== f.account) return false;
    if (f.unc && !(t.category === 'uncategorized' || t.category === 'other-in')) return false;
    if (q) {
      const hay = F.norm([t.description, t.note, t.payee, S.catName(t.category), S.accountName(t.account), t.amount].join(' '));
      if (!q.every((w) => hay.includes(w))) return false;
    }
    return true;
  }

  function flagChips(t) {
    const fl = F.flagSet(t), out = [];
    if (fl.has('agg')) out.push('סיכום חודשי');
    if (fl.has('skip')) out.push('לא נספר בסיכומים');
    if (fl.has('oneoff')) out.push('חד-פעמי');
    if (fl.has('del')) out.push('נמחק');
    if (t.period !== t.date.slice(0, 7)) out.push('נספר ב-' + t.period.slice(5) + '/' + t.period.slice(2, 4));
    return out;
  }

  Views.tx = function (el) {
    const f = filters();
    const q = F.norm(f.q || '').split(' ').filter(Boolean);
    const all = S.data.txns.filter((t) => F.shown(t) && (f.showDeleted ? true : F.visible(t)));
    const rows = all.filter((t) => matches(t, f, q)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
    const limit = f.limit || PAGE;
    const shown = rows.slice(0, limit);
    const sums = rows.reduce((s, t) => { if (F.counted(t)) s[t.type] += +t.amount; return s; }, { income: 0, expense: 0 });
    const nUnc = S.live().filter((t) => F.counted(t) && t.category === 'uncategorized' && !F.flagSet(t).has('agg')).length;
    const cats = S.data.categories.categories;

    const groups = [];
    for (const t of shown) {
      const g = groups[groups.length - 1];
      if (g && g.date === t.date) g.items.push(t); else groups.push({ date: t.date, items: [t] });
    }
    const body = groups.map((g) => html`
      <div class="daygroup"><span>${window.UI.dateLabel(g.date)}</span></div>
      <div class="list">${g.items.map((t) => html`<button type="button" class="item" data-id="${t.id}">
        <span class="t">${t.description || '(ללא תיאור)'}</span>
        <span class="a">${t.type === 'income' ? signed(t.amount, { dec: 2 }) : html`<span class="num ${t.amount < 0 ? 'pos' : ''}">${money(t.amount, { dec: 2 })}</span>`}</span>
        <span class="m"><span>${S.catName(t.category)}</span><span>· ${S.accountName(t.account)}</span>${flagChips(t).map((c) => html`<span class="chip small">${c}</span>`)}</span>
      </button>`)}</div>`);

    setHTML(el, html`
      <div class="search"><input type="search" id="q" placeholder="חיפוש תיאור, סכום, קטגוריה…" value="${f.q || ''}" aria-label="חיפוש"><button type="button" class="iconbtn" id="month-pick" aria-label="חודש" style="border-radius:14px;width:auto;padding:0 12px">${f.month === 'all' ? 'כל התקופה' : F.monthName(f.month, true)}</button></div>
      <div class="chips" role="group" aria-label="סינון">
        <button type="button" class="chip" data-type="expense" aria-pressed="${f.type === 'expense'}">הוצאות</button>
        <button type="button" class="chip" data-type="income" aria-pressed="${f.type === 'income'}">הכנסות</button>
        ${nUnc ? html`<button type="button" class="chip" data-unc aria-pressed="${!!f.unc}">ללא סיווג (${nUnc})</button>` : ''}
        ${f.cat ? html`<button type="button" class="chip" data-clear-cat aria-pressed="true">${S.catName(f.cat)} ${icon('x')}</button>` : ''}
        ${f.account ? html`<button type="button" class="chip" data-clear-acct aria-pressed="true">${S.accountName(f.account)} ${icon('x')}</button>` : ''}
      </div>
      <div class="notice"><span>${rows.length} תנועות · הכנסות <b class="num">${money(sums.income, { dec: 0 })}</b> · הוצאות <b class="num">${money(sums.expense, { dec: 0 })}</b></span>
        ${nUnc ? html`<button type="button" data-classify>סיווג מהיר</button>` : ''}</div>
      ${rows.length ? body : html`<div class="card empty">לא נמצאו תנועות</div>`}
      ${rows.length > limit ? html`<button type="button" class="more-btn" id="more">הצג עוד (${rows.length - limit})</button>` : ''}
    `);

    const apply = () => { window.App.render(); };
    el.onclick = (e) => {
      const it = e.target.closest('[data-id]');
      if (it) { Views.openTxEditor(S.byId.get(it.dataset.id)); return; }
      const ty = e.target.closest('[data-type]');
      if (ty) { f.type = f.type === ty.dataset.type ? '' : ty.dataset.type; f.limit = 0; apply(); return; }
      if (e.target.closest('[data-unc]')) { f.unc = !f.unc; f.limit = 0; apply(); return; }
      if (e.target.closest('[data-clear-cat]')) { f.cat = ''; apply(); return; }
      if (e.target.closest('[data-clear-acct]')) { f.account = ''; apply(); return; }
      if (e.target.closest('[data-classify]')) { Views.openClassify(); return; }
      if (e.target.closest('#more')) { f.limit = limit + PAGE; apply(); return; }
      if (e.target.closest('#month-pick')) {
        const ps = ['all', ...F.allPeriods(S.totals()).reverse()];
        openSheet(html`<h2>חודש <button type="button" class="iconbtn" data-close aria-label="סגירה">${icon('x')}</button></h2>
          <div class="list">${ps.map((p) => html`<button type="button" class="item" data-p="${p}" style="min-height:46px"><span class="t">${p === 'all' ? 'כל התקופה' : F.monthName(p)}</span></button>`)}</div>`,
        (sh, close) => sh.addEventListener('click', (ev) => { const b = ev.target.closest('[data-p]'); if (b) { f.month = b.dataset.p; f.limit = 0; close(); apply(); } }));
      }
    };
    const qi = $('#q', el);
    let timer;
    qi.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        f.q = qi.value; f.limit = 0;
        const pos = qi.selectionStart;
        apply();
        const n = $('#q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); }
      }, 250);
    };
  };

  // ------------------------------------------------------------------ add / edit
  function recentCats(type) {
    const since = F.addMonths(F.todayStr().slice(0, 7), -12);
    const n = new Map();
    for (const t of S.data.txns) if (t.type === type && t.period >= since && F.visible(t) && !F.flagSet(t).has('agg')) n.set(t.category, (n.get(t.category) || 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]).filter((c) => c !== 'uncategorized' && c !== 'other-in').slice(0, 6);
  }
  const catOptions = (type, sel) => S.data.categories.categories.filter((c) => c.type === type)
    .map((c) => html`<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${c.name}</option>`);

  Views.openTxEditor = function (tx, defaults) {
    const isNew = !tx;
    const t = tx || Object.assign({ type: 'expense', date: F.todayStr(), amount: '', account: pref('lastAccount') || 'bank', category: '', description: '', note: '', flags: '' }, defaults || {});
    const accounts = S.data.accounts.filter((a) => !['loan'].includes(a.type) || a.id === t.account);
    const fl = F.flagSet(t);
    const descs = [...new Set(S.data.txns.slice(-600).map((x) => x.description))].filter(Boolean).slice(-200);
    let touchedCat = !isNew, touchedAcct = !isNew;

    const content = html`
      <h2>${isNew ? 'תנועה חדשה' : 'עריכת תנועה'}<button type="button" class="iconbtn" data-close aria-label="סגירה">${icon('x')}</button></h2>
      ${fl.has('agg') ? html`<div class="notice warn"><span>זה סכום חודשי מהקובץ הישן, בלי פירוט.</span></div>` : ''}
      <form id="tx-form" novalidate autocomplete="off">
        <div class="seg" role="tablist" style="margin-bottom:12px">
          <button type="button" role="tab" data-type="expense" aria-selected="${t.type === 'expense'}">הוצאה</button>
          <button type="button" role="tab" data-type="income" aria-selected="${t.type === 'income'}">הכנסה</button>
        </div>
        <input class="amount-in" id="f-amount" type="text" inputmode="decimal" placeholder="0.00" value="${t.amount === '' ? '' : t.amount}" aria-label="סכום">
        <label class="f" for="f-desc">תיאור</label>
        <input id="f-desc" type="text" list="desc-list" value="${t.description}" placeholder="למשל: סופר, משכורת…">
        <datalist id="desc-list">${descs.map((d) => html`<option value="${d}">`)}</datalist>
        <label class="f">קטגוריה</label>
        <div class="chips" id="cat-chips"></div>
        <select id="f-cat" aria-label="קטגוריה"></select>
        <label class="f" for="f-account">אמצעי תשלום</label>
        <select id="f-account">${accounts.map((a) => html`<option value="${a.id}" ${a.id === t.account ? 'selected' : ''}>${a.name}</option>`)}</select>
        <label class="f" for="f-date">תאריך</label>
        <input id="f-date" type="date" value="${t.date}">
        <p class="small" id="period-hint" style="margin:6px 2px 0"></p>
        <label class="f" for="f-note">הערה</label>
        <input id="f-note" type="text" value="${t.note || ''}">
        <details style="margin-top:12px"><summary style="cursor:pointer;min-height:36px;display:flex;align-items:center">אפשרויות מתקדמות</summary>
          <label class="f" for="f-period">חודש חשבונאי</label>
          <input id="f-period" type="month" value="${t.period || ''}">
          <label class="check"><input type="checkbox" id="f-skip" ${fl.has('skip') ? 'checked' : ''}> לא לכלול בסיכומים</label>
          <label class="check"><input type="checkbox" id="f-oneoff" ${fl.has('oneoff') ? 'checked' : ''}> חד-פעמי (לא נכנס לממוצעים)</label>
        </details>
        <p class="err" id="f-err" role="alert"></p>
        <div class="btn-row">
          <button type="submit" class="primary">שמירה</button>
          ${isNew ? html`<button type="button" id="save-more">שמירה והוספה</button>` : fl.has('del') ? html`<button type="button" id="restore">שחזור</button>` : html`<button type="button" class="danger" id="del">מחיקה</button>`}
        </div>
      </form>`;

    openSheet(content, (sh, close) => {
      let type = t.type;
      const amount = $('#f-amount', sh), desc = $('#f-desc', sh), cat = $('#f-cat', sh), acct = $('#f-account', sh), date = $('#f-date', sh), period = $('#f-period', sh);
      const drawCats = (keep) => {
        const sel = keep || cat.value || t.category;
        setHTML(cat, html`${catOptions(type, sel)}`);
        if (!$(`option[value="${sel}"]`, cat)) cat.selectedIndex = 0;
        setHTML($('#cat-chips', sh), html`${recentCats(type).map((c) => html`<button type="button" class="chip" data-c="${c}" aria-pressed="${cat.value === c}">${S.catName(c)}</button>`)}`);
      };
      const hint = () => {
        if (!F.isDate(date.value)) { $('#period-hint', sh).textContent = ''; return; }
        const p = F.periodOf(date.value, S.account(acct.value));
        if (!period.value || !period.dataset.touched) period.value = p;
        $('#period-hint', sh).textContent = p !== date.value.slice(0, 7) ? `ייספר בחודש ${F.monthName(p)}` : '';
      };
      drawCats(t.category || undefined); hint();
      period.addEventListener('input', () => { period.dataset.touched = '1'; });
      sh.addEventListener('click', (e) => {
        const ty = e.target.closest('[data-type]');
        if (ty) { type = ty.dataset.type; $$('[data-type]', sh).forEach((b) => b.setAttribute('aria-selected', b === ty)); touchedCat = false; drawCats(''); return; }
        const c = e.target.closest('[data-c]');
        if (c) { cat.value = c.dataset.c; touchedCat = true; drawCats(c.dataset.c); }
      });
      cat.addEventListener('change', () => { touchedCat = true; drawCats(cat.value); });
      acct.addEventListener('change', () => { touchedAcct = true; hint(); });
      date.addEventListener('change', hint);
      desc.addEventListener('change', () => {
        const sg = F.suggestFor(S.data.txns, S.rules, desc.value, type, acct.value);
        if (!sg) return;
        if (!touchedCat && sg.category) { drawCats(sg.category); }
        if (isNew && sg.from === 'history') {
          if (!touchedAcct && sg.account && $(`option[value="${sg.account}"]`, acct)) { acct.value = sg.account; hint(); }
          if (!amount.value && sg.amount) amount.value = sg.amount;
        }
      });

      const collect = () => {
        const a = I.parseAmount(amount.value);
        const flags = (() => {
          let s = F.setFlags(t, [], ['skip', 'oneoff']);
          const add = [];
          if ($('#f-skip', sh).checked) add.push('skip');
          if ($('#f-oneoff', sh).checked) add.push('oneoff');
          return F.setFlags({ flags: s }, add, []);
        })();
        return {
          type, amount: a == null ? NaN : Math.abs(a) * (a < 0 && type === 'expense' ? -1 : 1), date: date.value, account: acct.value,
          category: cat.value, description: desc.value.trim(), note: $('#f-note', sh).value.trim(), flags,
          period: period.value || F.periodOf(date.value, S.account(acct.value)),
        };
      };
      const save = (again) => {
        const v = collect();
        const errs = F.validateTxn(Object.assign({}, v, { amount: v.amount }));
        if (!isFinite(v.amount)) errs.unshift('סכום לא תקין');
        if (errs.length) { $('#f-err', sh).textContent = errs.join(' · '); return false; }
        if (isNew) {
          S.addTxn(v);
          pref('lastAccount', v.account);
          toast('נשמר');
          if (again) { close(); Views.openTxEditor(null, { type: v.type, account: v.account, date: v.date }); return true; }
        } else {
          // moving between months by editing the date: let the period follow unless it was set by hand
          if (v.date !== t.date && !period.dataset.touched) v.period = F.periodOf(v.date, S.account(v.account));
          S.updateTxn(t.id, v);
          toast('עודכן');
        }
        close();
        return true;
      };
      $('#tx-form', sh).addEventListener('submit', (e) => { e.preventDefault(); save(false); });
      const sm = $('#save-more', sh); if (sm) sm.addEventListener('click', () => save(true));
      const del = $('#del', sh); if (del) del.addEventListener('click', () => { S.deleteTxn(t.id); close(); toast('נמחק'); });
      const rs = $('#restore', sh); if (rs) rs.addEventListener('click', () => { S.restoreTxn(t.id); close(); toast('שוחזר'); });
    });
  };

  // ------------------------------------------------------------------ quick classification
  Views.openClassify = function () {
    const groups = F.groupUncategorized(S.data.txns.filter(F.visible)).slice(0, 40);
    if (!groups.length) { toast('אין תנועות ללא סיווג'); return; }
    const total = groups.reduce((s, g) => s + g.count, 0);
    openSheet(html`
      <h2>סיווג מהיר <button type="button" class="iconbtn" data-close aria-label="סגירה">${icon('x')}</button></h2>
      <p class="small" style="margin-top:-6px">${groups.length} תיאורים מובילים (${total} תנועות). בחירת קטגוריה מסווגת את כל התנועות באותו תיאור ושומרת כלל לעתיד.</p>
      <div id="groups">${groups.map((g, i) => html`<div class="imp-row" data-g="${i}" style="grid-template-columns:1fr auto">
        <div><b>${g.sample || '(ללא תיאור)'}</b><div class="small">${g.count} תנועות · <span class="num">${money(g.sum, { dec: 0 })}</span> · ${S.accountName(g.account)}</div></div>
        <select data-sel="${i}" aria-label="קטגוריה"><option value="">בחירה…</option>${catOptions(g.type, '')}</select></div>`)}</div>`,
    (sh, close) => {
      sh.addEventListener('change', (e) => {
        const sel = e.target.closest('[data-sel]');
        if (!sel || !sel.value) return;
        const g = groups[+sel.dataset.sel];
        S.setCategory(g.ids, sel.value);
        if (g.norm.length >= 3) S.addRule({ match: g.norm, type: g.type, category: sel.value });
        sel.closest('.imp-row').remove();
        toast(`סווגו ${g.count} תנועות`);
        if (!$('.imp-row', sh)) close();
      });
    });
  };
})();
