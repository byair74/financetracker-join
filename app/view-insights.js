/* The insights wizard: a question in Hebrew ("כמה הוצאנו על מזון ב-12 החודשים האחרונים") -> a written answer, and a chart only when it helps.
 * The reading of the question, the arithmetic and the words of the answer are in insights.js (pure, rule based, on this device only). Here:
 * the question box and a list of ready questions, then a chat: the question as a bubble and the answer written out word by word, and when
 * the answer is a number over time (or a chart was asked for) the chart appears after the text: a column per month or per year (or a split
 * by category / payment method / merchant) and, on a tap on a column, what stands behind it. */
(function () {
  'use strict';
  const F = window.Finance, S = window.Store, A = window.AppState, N = window.Insights;
  const { html, raw, setHTML, icon, $, $$, money, signed, pref, hideBtn, collate, rankSort, RANK_SORTS, sortToggle } = window.UI;
  window.Views = window.Views || {};

  const SLOT = { month: 64, year: 110, day: 40 };                       // the width of a column
  const state = () => A.ins || (A.ins = { q: '', spec: null, ans: null, fresh: false, pick: '', hidden: [], hrows: [], dhid: [], dayKey: '', tapMode: 'drill', thread: [], aiState: null, aiOk: false });
  // saved questions and answers: on this device only (they hold figures), at most 50, newest first
  const SAVED_KEY = 'finance.insights.saved.v1';
  const savedList = () => { try { const v = JSON.parse(localStorage.getItem(SAVED_KEY)); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const savedWrite = (list) => { try { localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 50))); } catch (e) { /* full or private mode */ } };
  const when = (iso) => { try { const d = new Date(iso); return d.toLocaleDateString('he-IL') + ' ' + d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };
  const KIND_LABEL = { expense: 'הוצאות', income: 'הכנסות', balance: 'מאזן', market: 'שוק ההון' };
  const TYPE_MS = 40;                                                    // one step of the writing: a word or two
  let typeTimer = 0;
  const stopTyping = () => { if (typeTimer) { clearTimeout(typeTimer); typeTimer = 0; } };
  const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  /** The text of a reply as HTML: paragraphs, **bold** marks as <b> (isolated: an amount or a name keeps its own direction); a caret at the end while it is written. */
  const ansHtml = (parts, caretIn) => parts.map((t, i) => (t === '' ? '' : '<p>' + window.UI.esc(t).split('**').map((x, j) => (j % 2 ? '<b><bdi>' + x + '</bdi></b>' : x)).join('') + (i === caretIn ? '<span class="caret"></span>' : '') + '</p>')).join('');
  /** Writes the paragraphs into `el` a few words at a time (a tap on the text finishes at once), then calls done(). */
  function typeIn(el, paras, done) {
    const toks = [];
    paras.forEach((t, i) => t.split(' ').forEach((w) => { if (w) toks.push([i, w]); }));
    const upto = (k) => { const by = paras.map(() => []); for (let j = 0; j < k; j++) by[toks[j][0]].push(toks[j][1]); return by.map((w) => w.join(' ')); };
    const step = Math.max(1, Math.ceil(toks.length / 60));                 // at most about 2.5 seconds whatever the length
    let n = 0;
    const finish = () => { stopTyping(); el.onclick = null; el.innerHTML = ansHtml(paras, -1); done(); };
    const tick = () => {
      if (!el.isConnected) { typeTimer = 0; return; }
      n = Math.min(toks.length, n + step);
      if (n >= toks.length) { finish(); return; }
      el.innerHTML = ansHtml(upto(n), toks[n - 1][0]);
      typeTimer = setTimeout(tick, TYPE_MS);
    };
    el.onclick = finish;
    el.innerHTML = '<span class="dots" role="status" aria-label="כותב תשובה"><i></i><i></i><i></i></span>';
    typeTimer = setTimeout(tick, 450);
  }

  /** What the engine may recognise: this data's categories, payment methods and the merchants in the counted transactions. */
  function context() {
    const rows = S.live().filter(F.counted);
    let first = '';
    for (const t of rows) if (t.period && (!first || t.period < first)) first = t.period;
    const accounts = S.data.accounts.filter((a) => a.type !== 'securities' || rows.some((t) => t.account === a.id));
    return { today: F.todayStr(), first: first || F.todayStr().slice(0, 7), categories: S.data.categories.categories, accounts, txns: rows, catName: S.catName, accountName: S.accountName, hasMarket: rows.some((t) => t.account === 'securities') };
  }

  Views.insights = function (el) {
    const st = state();
    const ctx = context();
    const old = $('#ins-cv'); if (old) window.Charts.destroy(old);
    const oldPie = $('#ins-pie'); if (oldPie) window.Charts.destroy(oldPie);
    stopTyping();
    setHTML(el, html`<div id="ins-root">
      <section class="card"><h2 style="margin-top:0">שאל שאלה</h2>
        <div class="ask"><textarea id="ins-q" rows="3" enterkeyhint="send" autocomplete="off" aria-label="שאלה" placeholder="למשל: כמה הוצאנו על מזון ב-12 החודשים האחרונים?">${st.q}</textarea><button type="button" class="primary" id="ins-go">שאל</button>${AiClient.store().get().key ? html`<button type="button" id="ins-ai">${icon('spark')} שאל את ה-AI</button>` : ''}</div>
        <label class="f" for="ins-pick" style="margin-top:0">שאלות מוכנות</label>
        <select id="ins-pick"><option value="">בחרו שאלה…</option>${N.exampleGroups(ctx).map((g) => html`<optgroup label="${g.title}">${g.items.map((q) => html`<option value="${q}">${q}</option>`)}</optgroup>`)}</select>
        <p class="small" style="margin:10px 0 0">הקריאה של השאלה והחישוב נעשים במכשיר, בלי לשלוח את הנתונים לשום מקום.${AiClient.store().get().key ? ' שאלה שהתובנות לא מבינות נשלחת ל-AI (' + AiClient.PROVIDERS[AiClient.store().get().provider].label + '): רק השאלה והתוצאות הקטנות שהחישוב מחזיר.' : ''}</p></section>
      ${(() => {
        const list = savedList();
        return list.length ? html`<section class="card sfold" id="ins-saved"><details class="foldd" ${st.savedOpen ? raw('open') : ''}><summary><h2>שאלות שמורות</h2><span class="st">${list.length}</span></summary>
          <div class="foldbody"><ul class="savedlist">${list.map((x) => html`<li><div class="sv-main"><button type="button" class="link sv-q" data-savedopen="${x.id}">${x.items[0].q}</button><span class="small">${when(x.at)}${x.ai ? ' · ' + x.ai : ''}${x.items.length > 1 ? ' · ' + x.items.length + ' שאלות' : ''}</span></div>
            <div class="sv-act"><button type="button" data-savedask="${x.id}">שאל שוב</button><button type="button" data-saveddel="${x.id}" aria-label="מחיקה">${icon('trash')}</button></div></li>`)}</ul></div></details></section>` : '';
      })()}
      <div id="ins-out"></div></div>`);
    const root = $('#ins-root', el), out = $('#ins-out', el);

    let aiSeq = 0;
    /** The AI answers what the rules could not (or when asked for): the tools run here, only their small results go out. */
    const askAi = async (text, c, r, cont) => {
      const seq = ++aiSeq;
      st.aiFailed = null;
      if (!cont) { st.thread = []; st.aiState = null; }
      else if (st.aiOk) st.thread.push({ q: st.q, paras: st.ans.paras });          // the last answer goes up into the conversation
      st.aiOk = false; st.busy = true; st.savedNow = false;
      Object.assign(st, { q: text, spec: r.spec, ans: { paras: [''], chart: '' }, fresh: false, pick: '', hidden: [], hrows: [], dhid: [], dayKey: '', tapMode: 'drill' });
      draw();
      // what is going on right now, on one line that changes with every step, and how long it has taken
      let now = 'מכין את השאלה';
      const t0 = Date.now();
      const paint = () => {
        const el = document.getElementById('ins-text');
        if (!el || seq !== aiSeq) return;
        const secs = Math.round((Date.now() - t0) / 1000);
        const clock = secs < 60 ? secs + ' שנ׳' : secs < 3600 ? Math.floor(secs / 60) + ' דק׳ ' + (secs % 60) + ' שנ׳' : Math.floor(secs / 3600) + ' שע׳ ' + Math.floor((secs % 3600) / 60) + ' דק׳';
        el.innerHTML = '<div class="aistatus" role="status" aria-live="polite"><span class="dots"><i></i><i></i><i></i></span><span class="now">' + window.UI.esc(now) + '</span><span class="secs">' + clock + '</span></div>';
      };
      const timer = setInterval(paint, 1000);
      paint();
      const card = document.getElementById('ins-answer');                       // the progress is under the question box: bring it into view
      if (card && card.scrollIntoView) card.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
      let paras, used = 0, failed = null;
      try {
        const cfg = window.AiClient.store().get();
        const res = await window.AiClient.ask(text, c, { provider: cfg.provider, key: cfg.key, model: cfg.model, individual: cfg.individual, state: cont ? st.aiState : null, onStatus: (t) => { now = t; paint(); } });
        used = res.tools.length;
        st.aiState = res.state; st.aiOk = true;
        paras = res.answer.split(/\n{2,}/).concat(['התשובה נוצרה על ידי AI ועלולה לטעות.']);
      } catch (e) { paras = [String((e && e.message) || e)]; failed = { text, cont: !!cont, detail: (e && e.detail) || '', offline: !!(e && e.offline) }; }
      clearInterval(timer);
      st.busy = false;
      if (seq !== aiSeq) return;                                              // another question was asked meanwhile
      window.Log && window.Log.add('I', 'insights: asked (ai, ' + used + ' tools, ' + Math.round((Date.now() - t0) / 1000) + ' s)');
      st.ans = { paras, chart: '' }; st.fresh = true; st.aiFailed = failed;
      draw();
      if (failed && failed.offline) {                                        // no connection: it goes on by itself when the connection comes back
        const resume = () => {
          window.removeEventListener('online', resume);
          if (st.aiFailed !== failed || !document.getElementById('ins-root')) return;
          st.aiFailed = null;
          if (failed.cont) followUp(failed.text); else ask(failed.text, true);
        };
        window.addEventListener('online', resume);
      }
    };
    const ask = (text, viaAi) => {
      text = String(text || '').trim();
      if (!text) return;
      const c = context(), r = N.parse(text, c);
      if (window.AiClient.store().get().key && (viaAi || r.understood === false)) { askAi(text, c, r); return; }
      aiSeq++; st.aiFailed = null; st.thread = []; st.aiState = null; st.aiOk = false; st.busy = false; st.savedNow = false;
      Object.assign(st, { q: text, spec: r.spec, ans: N.answer(N.run(r.spec, S.data.txns, c), c, r), fresh: true, pick: '', hidden: [], hrows: [], dhid: [], dayKey: '', tapMode: 'drill' });
      window.Log && window.Log.add('I', 'insights: asked (' + r.spec.measure + ', ' + r.spec.view + ')');         // the kind of question only, never its words
      draw();
    };

    // ---------------------------------------------------------------- the chart (the words of the answer come first)
    /** What stands behind a column: the merchants (one category or a merchant asked for) or the categories of that month or year. */
    const detail = (res, c) => {
      const body = detailBody(res, c);
      const down = res.bucket === 'day' ? '' : html`<button type="button" class="link" data-insdrill="${st.pick}" style="min-height:40px">${res.bucket === 'year' ? 'ירידה לחודשים' : 'ירידה לימים'}</button> `;
      return body === '' ? '' : html`${body}${down}${st.pick ? html`<button type="button" class="link" data-hide="${st.pick}" style="min-height:40px">הסתר עמודה זו מהגרף</button>` : ''}`;
    };
    const detailBody = (res, c) => {
      const spec = res.spec, key = st.pick;
      const whole = res.bucket === 'day' && !key;                                         // the days of a month with no day picked: what stands behind the whole month
      if (!key && !whole) return '';
      const inKey = (p) => (res.bucket === 'year' ? p.startsWith(key) : p === key);
      const inRow = (t) => (res.bucket === 'day' ? whole || res.axis.bucketOf(t.date) === key : inKey(t.period));
      const dayRows = res.bucket === 'day' ? S.data.txns.filter((t) => F.counted(t) && t.period === st.dayKey && (whole || res.axis.bucketOf(t.date) === key)) : [];
      const title = whole ? F.monthName(st.dayKey) : res.titles[res.keys.indexOf(key)] || key;
      if (spec.measure === 'balance') {
        const tot = S.totals();
        let inc = 0, exp = 0;
        if (res.bucket === 'day') { for (const t of dayRows) { if (t.type === 'income') inc += +t.amount; else exp += +t.amount; } }
        else for (const p of res.periods) if (inKey(p) && tot[p]) { inc += tot[p].income; exp += tot[p].expense; }
        return html`<div style="margin-top:12px"><b>${title}</b>
          <div class="line"><span><i class="key" style="background:var(--income)"></i>הכנסות</span><b class="num">${money(F.round2(inc), { dec: 0 })}</b></div>
          <div class="line"><span><i class="key" style="background:var(--expense)"></i>הוצאות</span><b class="num">${money(F.round2(exp), { dec: 0 })}</b></div>
          <div class="line total"><span>מאזן</span>${signed(F.round2(inc - exp), { dec: 0 })}</div></div>`;
      }
      if (spec.measure === 'market') {
        const mk = F.marketMonths(S.data.txns), t = { gains: 0, losses: 0, tax: 0, net: 0 };
        if (res.bucket === 'day') {
          for (const x of dayRows.filter((r) => r.account === 'securities')) { const a = +x.amount; if (x.category === 'capital-gains') t.gains += a; else if (x.category === 'capital-loss') t.losses += a; else t.tax += a; }
          t.net = t.gains - t.losses - t.tax;
        } else for (const p of res.periods) if (inKey(p) && mk[p]) for (const k of Object.keys(t)) t[k] += mk[p][k];
        return html`<div style="margin-top:12px"><b>${title}</b>
          <div class="line"><span>רווחים</span><b class="num">${money(F.round2(t.gains), { dec: 0 })}</b></div>
          <div class="line"><span>הפסדים</span><b class="num">${money(F.round2(t.losses), { dec: 0 })}</b></div>
          <div class="line"><span>מס</span><b class="num">${money(F.round2(t.tax), { dec: 0 })}</b></div>
          <div class="line total"><span>נטו</span>${signed(F.round2(t.net), { dec: 0 })}</div></div>`;
      }
      const rows = res.rows.filter(inRow);
      const dim = spec.cat.length === 1 || spec.text ? 'merchant' : 'category';
      const allG = N.group(rows, dim, c);
      const groups = allG.filter((g) => !st.dhid.includes(g.key));                      // rows hidden for a while are only out of the view
      const total = F.round2(rows.reduce((x, t) => x + +t.amount, 0));
      const vtotal = st.dhid.length ? F.round2(groups.reduce((x, g) => x + g.total, 0)) : total;
      const canHide = groups.length > 1;
      const top10 = groups.slice(0, 10), max = Math.max(...top10.map((g) => Math.abs(g.total)), 1);
      const shown = rankSort() === 'name' ? top10.slice().sort((a, b) => collate(a.label, b.label)) : top10;       // the largest ten, then in the order chosen
      const real = spec.account && spec.account !== '@card' ? spec.account : '';
      const canOpen = res.bucket === 'month' && rows.length;
      return html`<div style="margin-top:12px">
        <div style="display:flex;gap:10px;align-items:baseline;justify-content:space-between;flex-wrap:wrap"><b>מה עומד מאחורי ${title}</b><span><span class="num">${money(total, { dec: 0 })}</span> <span class="small">${rows.length} תנועות</span></span></div>
        ${window.Charts.hiddenRow(allG.filter((g) => st.dhid.includes(g.key)).map((g) => g.key), (k) => (allG.find((g) => g.key === k) || {}).label, 'det')}
        ${groups.length > 1 ? sortToggle('data-dsort', rankSort(), RANK_SORTS) : ''}
        ${rows.length ? html`<ul class="bars thick ${spec.measure}" style="margin-top:8px">${shown.map((g) => html`<li class="${canHide ? 'hx' : ''}"><div><div class="top"><span class="nm">${g.label}${g.count > 1 ? html` <span class="small">· ${g.count} תנועות</span>` : ''}</span><span><span class="num">${money(g.total, { dec: 0 })}</span> <span class="small">${vtotal ? Math.round((g.total / vtotal) * 100) : 0}%</span></span></div>
          <div class="track"><div class="fill" style="width:${Math.max(1, (Math.abs(g.total) / max) * 100)}%"></div></div></div>${canHide ? hideBtn('data-hdet', g.key) : ''}</li>`)}</ul>
          ${groups.length > shown.length ? html`<p class="small" style="margin:0">ועוד ${groups.length - shown.length} ${dim === 'merchant' ? 'בתי עסק קטנים' : 'קטגוריות קטנות'}.</p>` : ''}`
          : html`<p class="small">אין תנועות כאלה ב${title}.</p>`}
        ${canOpen ? html`<button type="button" class="link" data-open="${key}" style="min-height:40px">פירוט מלא של החודש</button>` : ''}</div>`;
    };
    // the full breakdown sheet of the month, started inside the category / payment method that was asked for
    const openFull = (key) => {
      const spec = st.spec;
      const opts = {};
      if (spec.cat.length === 1) opts.cat = spec.cat[0];
      if (spec.account && spec.account !== '@card') opts.account = spec.account;
      window.Views.openBreakdown(spec.measure, key, opts);
    };

    const visibleGroups = (res) => res.groups.filter((g) => !st.hrows.includes(g.key));
    const split = (res, c) => {
      const spec = res.spec, all = res.groups, mode = pref('breakdownMode') === 'pie' ? 'pie' : 'bars';
      if (!all.length) return html`<div class="empty">אין תנועות כאלה בתקופה הזאת</div>`;
      // rows hidden for a while (a bar, or a slice of the doughnut through its table row): only the view; the shares and the doughnut follow what is shown
      const groups = visibleGroups(res), hidn = all.filter((g) => st.hrows.includes(g.key));
      st.lastVis = groups.length;
      const canHide = groups.length > 1;
      const total = hidn.length ? F.round2(groups.reduce((x, g) => x + g.total, 0)) : res.total;
      const C = window.Charts.css(), pal = window.Charts.CAT_SLOTS;
      const max = Math.max(...groups.map((g) => Math.abs(g.total)), 1);
      const share = (v) => (total ? Math.round((v / total) * 100) : 0);
      const dimName = spec.view === 'category' ? 'קטגוריה' : spec.view === 'account' ? 'אמצעי תשלום' : spec.measure === 'income' ? 'מקור' : 'בית עסק';
      const colour = (i) => (i < 6 ? C.slots[pal[i % pal.length]] : C.other);
      const byRank = (list) => (rankSort() === 'name' ? list.slice().sort((a, b) => collate(a.label, b.label)) : list);     // the largest first, or by name
      const rows = byRank(groups.slice(0, 30));
      const hideCol = mode === 'pie' && canHide;
      return html`
        <div class="toggle" role="group" aria-label="סוג גרף" style="margin:12px 0"><button type="button" data-imode="bars" aria-pressed="${mode === 'bars'}">עמודות</button><button type="button" data-imode="pie" aria-pressed="${mode === 'pie'}">עוגה</button></div>
        ${groups.length > 1 ? sortToggle('data-rsort', rankSort(), RANK_SORTS) : ''}
        ${window.Charts.hiddenRow(hidn.map((g) => g.key), (k) => all.find((g) => g.key === k).label, 'row')}
        ${mode === 'pie'
          ? html`<div class="donut-wrap"><canvas id="ins-pie" role="img" aria-label="${dimName}"></canvas><div class="donut-center"><span class="small">${hidn.length ? 'בלי המוסתרים' : 'סה"כ'}</span><b class="num">${money(total, { dec: 0 })}</b></div></div>`
          : html`<ul class="bars thick ${spec.measure}">${byRank(groups.slice(0, 15)).map((g) => html`<li class="${canHide ? 'hx' : ''}"><div><div class="top"><span class="nm">${g.label}</span><span><span class="num">${money(g.total, { dec: 0 })}</span> <span class="small">${share(g.total)}%</span></span></div>
              <div class="track"><div class="fill" style="width:${Math.max(1, (Math.abs(g.total) / max) * 100)}%"></div></div></div>${canHide ? hideBtn('data-hrow', g.key) : ''}</li>`)}</ul>`}
        ${mode === 'pie' ? html`<div class="tbl-wrap"><table><thead><tr><th>${dimName}</th><th class="n">סכום</th><th class="n">אחוז</th><th class="n">תנועות</th>${hideCol ? html`<th></th>` : ''}</tr></thead><tbody>
          ${rows.map((g) => html`<tr><td>${mode === 'pie' ? html`<i class="sw" style="background:${colour(groups.indexOf(g))}"></i>` : ''}${g.label}</td><td class="n">${money(g.total, { dec: 0, noSymbol: true })}</td><td class="n">${share(g.total)}%</td><td class="n">${g.count}</td>${hideCol ? html`<td class="chev">${hideBtn('data-hrow', g.key)}</td>` : ''}</tr>`)}</tbody>
          <tfoot><tr class="tot"><td>${hidn.length ? 'סה"כ בלי המוסתרים' : 'סה"כ'}</td><td class="n"><span class="num">${money(total, { dec: 0, noSymbol: true })}</span></td><td class="n">100%</td><td class="n">${groups.reduce((x, g) => x + g.count, 0)}</td>${hideCol ? html`<td></td>` : ''}</tr></tfoot></table></div>` : ''}
        ${groups.length > 30 ? html`<p class="small">ועוד ${groups.length - 30} שורות קטנות.</p>` : ''}`;
    };
    /** Hide a column for a while (only the view); the last one cannot be hidden. */
    function hideColumn(p) {
      if (st.hidden.filter((k) => (st.keys || []).includes(k)).length + 1 >= (st.keys || []).length) { window.UI.toast('אי אפשר להסתיר את כל העמודות'); return; }
      if (!st.hidden.includes(p)) st.hidden = st.hidden.concat(p);
      window.Charts.setHidden($('#ins-cv', root), st.hidden);
      setHTML($('#ins-hid', root), st.hidRow());
    }
    /** Down a level from a column: a year to its months (the period shrinks to that year), a month to its days. */
    function drill(key) {
      const spec = st.spec;
      if (!spec) return;
      if (/^\d{4}$/.test(key)) {
        const was = { from: spec.from, to: spec.to, view: spec.view };                 // the device's back button returns to the years
        spec.from = spec.from > key + '-01' ? spec.from : key + '-01';
        spec.to = spec.to < key + '-12' ? spec.to : key + '-12';
        spec.view = 'months'; st.pick = ''; st.hidden = []; st.hrows = []; st.dhid = []; st.dayKey = '';
        const now = { from: spec.from, to: spec.to };
        window.App.pushBack({ undo: () => { Object.assign(spec, was); st.pick = key; st.hidden = []; st.hrows = []; st.dhid = []; st.dayKey = ''; }, active: () => st.spec === spec && spec.from === now.from && spec.to === now.to && spec.view === 'months' }, 'insights');
      } else {
        st.dayKey = key; st.pick = ''; st.dhid = [];
        window.App.pushBack({ undo: () => { st.pick = key; st.dayKey = ''; st.dhid = []; }, active: () => st.dayKey === key }, 'insights');
      }
      draw();
    }
    function draw() {
      stopTyping();
      for (const id of ['ins-cv', 'ins-pie']) { const cv = document.getElementById(id); if (cv) window.Charts.destroy(cv); }
      const spec = st.spec;
      if (!spec || !st.ans) { setHTML(out, ''); return; }
      const animate = st.fresh && !reduced();
      st.fresh = false;
      setHTML(out, html`<div class="chat">
        ${(st.thread || []).map((t) => html`<div class="msg-user"><span>${t.q}</span></div><section class="card chat-bot"><div class="ans">${raw(ansHtml(t.paras, -1))}</div></section>`)}
        <div class="msg-user"><span>${st.q}</span></div>
        <section class="card chat-bot" id="ins-answer"><div class="ans" id="ins-text" aria-live="polite"></div><div id="ins-chartbox"></div>${st.aiFailed ? html`<div class="retry"><button type="button" class="primary" data-airetry="1">${icon('refresh')} נסה שוב</button>${st.aiFailed.detail ? html`<p class="small" dir="ltr" style="margin:8px 0 0">${st.aiFailed.detail}</p>` : ''}</div>` : ''}</section>
        ${st.ans && !st.busy && !st.aiFailed && st.ans.paras.join('').trim() ? html`<div class="savebar"><button type="button" data-savenow="1" ${st.savedNow ? raw('disabled') : ''}>${icon(st.savedNow ? 'check' : 'bookmark')} ${st.savedNow ? 'נשמר' : 'שמירה לפעם הבאה'}</button></div>` : ''}
        ${st.aiOk && st.aiState ? html`<div class="follow"><textarea id="ins-follow" rows="2" enterkeyhint="send" autocomplete="off" aria-label="המשך השיחה" placeholder="המשך את השיחה, למשל: ומה לפי חודשים?"></textarea><button type="button" class="primary" data-aifollow="1">${icon('spark')} שלח</button></div>` : ''}</div>`);
      const text = $('#ins-text', out);
      if (animate) typeIn(text, st.ans.paras, drawChart);
      else { text.innerHTML = ansHtml(st.ans.paras, -1); drawChart(); }
    }
    /** The chart of the answer, under its text (nothing when the answer is words only). */
    function drawChart() {
      const spec = st.spec, box = $('#ins-chartbox', out);
      if (!box || !st.ans || !st.ans.chart) return;
      const c = context();
      const full = N.run(spec, S.data.txns, c);
      // the months of the answer can be shown day by day: a tap on a column (a year goes down to its months first)
      const dayInfo = st.dayKey && full.bucket === 'month' && !/^(category|account|merchant)$/.test(spec.view) && full.keys.includes(st.dayKey) ? N.daysOf(full, S.data.txns, st.dayKey) : null;
      if (!dayInfo) st.dayKey = '';
      const res = dayInfo ? Object.assign({}, full, { bucket: 'day', keys: dayInfo.keys, values: dayInfo.values, total: dayInfo.total, rows: dayInfo.rows, axis: dayInfo.axis }, window.Charts.dayLabels(dayInfo.keys, dayInfo.axis.unit)) : full;
      const isSplit = /^(category|account|merchant)$/.test(spec.view);
      // columns hidden for a while, only in the view, to see the others at a truer scale
      const hid = st.hidden.filter((k) => res.keys.includes(k));
      st.keys = res.keys;
      st.hidRow = () => window.Charts.hiddenRow(st.hidden.filter((k) => res.keys.includes(k)), (k) => res.labels[res.keys.indexOf(k)]);
      setHTML(box, html`<div class="chart-in">
          ${res.bucket === 'day' ? html`<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:6px"><button type="button" class="link" data-insback style="min-height:40px">${icon('chevR')} חזרה לחודשים</button><b>ימי ${F.monthName(st.dayKey)} · <span class="num">${spec.measure === 'balance' || spec.measure === 'market' ? signed(res.total, { dec: 0 }) : money(res.total, { dec: 0 })}</span></b></div>${window.Charts.unitRow(res.axis.unit)}` : ''}
          ${isSplit ? split(res, c) : html`
            <div class="trend-wrap"><canvas class="trend-y" id="ins-y" aria-hidden="true"></canvas><div class="trend-scroll" id="ins-scroll"><div class="trend-inner" id="ins-inner"><canvas id="ins-cv" role="img" aria-label="${KIND_LABEL[spec.measure]} ${res.bucket === 'year' ? 'לפי שנה' : 'לפי חודש'}. לחיצה על עמודה מציגה את הסכום"></canvas></div></div></div>
            <div id="ins-tapmode">${window.Charts.tapModeRow(st.tapMode, res.bucket !== 'day', res.bucket === 'year' ? 'ירידה לחודשים' : 'ירידה לימים')}</div>
            <div id="ins-hid">${st.hidRow()}</div>
            <div id="ins-detail">${detail(res, c)}</div>`}
        </div>`);
      // the chart of columns
      const cv = $('#ins-cv', box);
      if (cv && res.keys.length) {
        const scroll = $('#ins-scroll', box), inner = $('#ins-inner', box), detailEl = $('#ins-detail', box);
        st.redetail = () => setHTML(detailEl, detail(res, c));
        inner.style.width = Math.max(scroll.clientWidth, res.keys.length * SLOT[res.bucket]) + 'px';
        const signedMeasure = spec.measure === 'balance' || spec.measure === 'market';
        const chart = window.Charts.valueBars(cv, {
          periods: res.keys, labels: res.labels, titles: res.titles, values: res.values, label: KIND_LABEL[spec.measure],
          selected: st.pick, yCanvas: $('#ins-y', box), scrollEl: scroll, hidden: hid,
          // the average of the complete months (or years) that are shown, without the hidden columns (per day in the days of a month)
          avgLabel: res.bucket === 'day' && res.axis.unit === 'week' ? 'ממוצע שבועי' : undefined,
          avgFn: (h) => ({ avg: window.Charts.completeMean(res.keys, res.values, h, res.bucket === 'day' && res.axis.unit === 'week' ? 6 : 0) }),
          avg: window.Charts.completeMean(res.keys, res.values, new Set(hid || []), res.bucket === 'day' && res.axis.unit === 'week' ? 6 : 0),
          color: (C) => (spec.measure === 'income' ? C.income : C.expense),
          colors: signedMeasure ? (C) => res.values.map((v) => (v >= 0 ? C.income : C.expense)) : null,
          onTap: (p) => {
            const how = res.bucket === 'day' && st.tapMode === 'drill' ? 'info' : st.tapMode;
            if (how === 'hide') { hideColumn(p); return; }
            if (how === 'drill') { setTimeout(() => drill(p), 0); return; }          // down a level (deferred: draw() destroys the chart, and this is its own click handler)
            st.pick = p; st.dhid = [];
            setHTML(detailEl, detail(res, c));
            try { chart.options.plugins.selBand.index = res.keys.indexOf(p); chart.draw(); } catch (e) { /* only the band */ }
          },
        });
        scroll.scrollLeft = res.bucket === 'day' ? 0 : scroll.scrollWidth;
      }
      // the doughnut of a split
      const pie = $('#ins-pie', box);
      if (pie && res.groups.length) {
        const C = window.Charts.css(), pal = window.Charts.CAT_SLOTS;
        const shownGroups = visibleGroups(res);
        const top = shownGroups.filter((g) => g.total > 0).slice(0, 6);
        const slices = top.map((g, i) => ({ label: g.label, value: g.total, color: C.slots[pal[i % pal.length]] }));
        const rest = F.round2(shownGroups.filter((g) => g.total > 0).slice(6).reduce((x, g) => x + g.total, 0));
        if (rest > 0) slices.push({ label: 'אחר', value: rest, color: C.other });
        window.Charts.doughnut(pie, { slices });
      }
    }

    // ---------------------------------------------------------------- events
    $('#ins-go', root).addEventListener('click', () => ask($('#ins-q', root).value));
    /** A question that goes on from the last AI answer: the AI keeps the conversation so far. */
    function followUp(text) {
      text = String(text || '').trim();
      if (!text || !st.aiState) return;
      askAi(text, context(), { spec: st.spec }, true);
    }
    root.addEventListener('keydown', (e) => { if (e.target && e.target.id === 'ins-follow' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); followUp(e.target.value); } });
    const aiBtn = $('#ins-ai', root);
    if (aiBtn) aiBtn.addEventListener('click', () => ask($('#ins-q', root).value, true));
    $('#ins-q', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ask(e.target.value); e.target.blur(); } });
    root.addEventListener('click', (e) => {
      const sv = e.target.closest('[data-savenow]');
      if (sv && st.ans) {
        const items = [...(st.thread || []), { q: st.q, paras: st.ans.paras }];
        const label = st.aiOk ? window.AiClient.PROVIDERS[window.AiClient.store().get().provider].label : '';
        savedWrite([{ id: Date.now().toString(36), at: new Date().toISOString(), ai: label, items }, ...savedList()]);
        st.savedNow = true; st.savedOpen = true;
        window.Log && window.Log.add('I', 'insights: saved (' + items.length + ')');
        window.App.render(); return;
      }
      const so = e.target.closest('[data-savedopen]'), sa = e.target.closest('[data-savedask]'), sd = e.target.closest('[data-saveddel]');
      if (so || sa || sd) {
        const id = (so || sa || sd).dataset.savedopen || (sa && sa.dataset.savedask) || (sd && sd.dataset.saveddel);
        const list = savedList(), item = list.find((x) => x.id === id);
        if (!item) return;
        if (sd) { savedWrite(list.filter((x) => x.id !== id)); st.savedOpen = true; window.App.render(); return; }
        if (sa) { st.savedOpen = false; ask(item.items[item.items.length - 1].q, !!item.ai); return; }
        aiSeq++;                                                             // open: shown as it was, the earlier questions above
        const last = item.items[item.items.length - 1];
        Object.assign(st, { q: last.q, spec: st.spec || { measure: 'expense', cat: [], account: '', text: '', from: '', to: '', view: 'months' }, ans: { paras: last.paras, chart: '' }, thread: item.items.slice(0, -1), aiState: null, aiOk: false, busy: false, aiFailed: null, fresh: false, savedNow: true, savedOpen: true, pick: '', hidden: [], hrows: [], dhid: [], dayKey: '', tapMode: 'drill' });
        window.App.render();
        const first = document.getElementById('ins-out'); if (first && first.scrollIntoView) first.scrollIntoView({ block: 'start' });
        return;
      }
      if (e.target.closest('[data-airetry]') && st.aiFailed) { const f = st.aiFailed; st.aiFailed = null; if (f.cont) followUp(f.text); else ask(f.text, true); return; }
      if (e.target.closest('[data-aifollow]')) { const box = $('#ins-follow', root); if (box) followUp(box.value); return; }
      const dr = e.target.closest('[data-insdrill]');
      if (dr) { drill(dr.dataset.insdrill); return; }
      { const du = e.target.closest('[data-dayunit]'); if (du) { pref('dayUnit', du.dataset.dayunit); st.pick = ''; st.dhid = []; draw(); return; } }
      if (e.target.closest('[data-insback]')) { st.pick = st.dayKey; st.dayKey = ''; st.dhid = []; draw(); return; }
      const hd = e.target.closest('[data-hide]'), uh = e.target.closest('[data-unhide]'), ua = e.target.closest('[data-unhide-all]');
      if (hd || uh || ua) {
        if (hd) { hideColumn(hd.dataset.hide); return; }
        else if (uh) st.hidden = st.hidden.filter((x) => x !== uh.dataset.unhide);
        else st.hidden = [];
        window.Charts.setHidden($('#ins-cv', root), st.hidden);
        setHTML($('#ins-hid', root), st.hidRow());
        return;
      }
      const rs = e.target.closest('[data-rsort]'), ds = e.target.closest('[data-dsort]');
      if (rs || ds) {
        pref('rankSort', (rs || ds).dataset[rs ? 'rsort' : 'dsort']);
        if (ds && st.redetail) st.redetail(); else draw();
        return;
      }
      const hr = e.target.closest('[data-hrow]'), ur = e.target.closest('[data-unrow]'), ura = e.target.closest('[data-unrow-all]');
      if (hr || ur || ura) {
        if (hr) { if ((st.lastVis || 0) <= 1) { window.UI.toast('אי אפשר להסתיר את כל השורות'); return; } if (!st.hrows.includes(hr.dataset.hrow)) st.hrows = st.hrows.concat(hr.dataset.hrow); }
        else if (ur) st.hrows = st.hrows.filter((x) => x !== ur.dataset.unrow);
        else st.hrows = [];
        draw(); return;
      }
      const dh = e.target.closest('[data-hdet]'), du = e.target.closest('[data-undet]'), dua = e.target.closest('[data-undet-all]');
      if (dh || du || dua) {
        if (dh) { if (!st.dhid.includes(dh.dataset.hdet)) st.dhid = st.dhid.concat(dh.dataset.hdet); }
        else if (du) st.dhid = st.dhid.filter((x) => x !== du.dataset.undet);
        else st.dhid = [];
        if (st.redetail) st.redetail();
        return;
      }
      const m = e.target.closest('[data-imode]');
      if (m) { pref('breakdownMode', m.dataset.imode); draw(); return; }
      const o = e.target.closest('[data-open]');
      if (o) openFull(o.dataset.open);
    });
    root.addEventListener('change', (e) => {
      if (e.target.matches('[data-tapsel]')) { st.tapMode = e.target.value; return; }                  // what a tap on a column does
      if (e.target.id === 'ins-pick') {                                                                // a ready question is asked at once
        const q = e.target.value;
        e.target.value = '';
        if (q) { $('#ins-q', root).value = q; ask(q); }
      }
    });
    draw();
  };
})();
