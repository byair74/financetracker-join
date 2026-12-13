/* Chart.js builders. Specs from the dataviz skill: columns <= 24px with a 4px rounded top and a 2px surface gap,
 * 2px lines, hairline solid grid, muted axis text, one tooltip per X. Exposed as window.Charts. */
(function () {
  'use strict';
  const F = window.Finance;
  const instances = new WeakMap();

  function css() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    return {
      text: v('--text'), text2: v('--text2'), muted: v('--muted'), tick: v('--tick') || v('--muted'), grid: v('--grid'), axis: v('--axis'), bg: v('--bg'),
      slots: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v('--s' + i)), other: v('--other'), income: v('--income'), expense: v('--expense'), soft: v('--accent-soft'),
    };
  }
  // text on top of a fill: white, except on yellow
  const YELLOW_SLOT = 3;

  // soft band behind the month the page is showing
  const selBand = {
    id: 'selBand',
    beforeDatasetsDraw(chart, args, opt) {
      if (opt.index == null || opt.index < 0) return;
      const a = chart.chartArea, n = chart.data.labels.length, w = (a.right - a.left) / n;
      const cx = chart.scales.x.getPixelForValue(opt.index);
      chart.ctx.save(); chart.ctx.fillStyle = opt.color;
      chart.ctx.fillRect(cx - w / 2, a.top, w, a.bottom - a.top); chart.ctx.restore();
    },
  };

  function make(canvas, config) {
    const old = instances.get(canvas);
    if (old) { if (old.$cleanup) old.$cleanup(); old.destroy(); }
    const c = new Chart(canvas, config);
    instances.set(canvas, c);
    return c;
  }
  function destroy(canvas) {
    const old = instances.get(canvas);
    if (old) { if (old.$cleanup) old.$cleanup(); old.destroy(); instances.delete(canvas); }
  }

  function axisTick(v) {
    const a = Math.abs(v);
    return a >= 10000 ? (v / 1000).toLocaleString('he-IL') + 'K' : v.toLocaleString('he-IL');
  }

  function baseOptions(C, extra) {
    Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
    const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return Object.assign({
      responsive: true, maintainAspectRatio: false, animation: still ? false : { duration: 250 },
      layout: { padding: { top: 6, right: 4 } },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: C.bg, titleColor: C.text2, bodyColor: C.text, borderColor: C.axis, borderWidth: 1,
          padding: 10, cornerRadius: 10, boxPadding: 4, usePointStyle: true, rtl: true, textDirection: 'rtl',
          titleFont: { weight: '500' }, bodyFont: { weight: '700' },
        },
      },
      scales: {
        x: { grid: { display: false }, border: { color: C.axis }, ticks: { color: C.tick, maxRotation: 0, autoSkip: true, font: { size: 12 } } },
        y: { grid: { color: C.grid, lineWidth: 1 }, border: { display: false }, ticks: { color: C.tick, callback: axisTick, font: { size: 12 }, maxTicksLimit: 6 } },
      },
    }, extra || {});
  }

  // a tooltip of the wide, scrolling chart stays inside the part that is visible (the chart itself is much wider than the screen)
  if (window.Chart && Chart.Tooltip && Chart.Tooltip.positioners) {
    Chart.Tooltip.positioners.visible = function (items, pos) {
      const at = Chart.Tooltip.positioners.average.call(this, items, pos), sc = this.chart.$scrollEl;
      if (!at || !sc) return at;
      const half = 78;
      at.x = Math.max(sc.scrollLeft + half, Math.min(sc.scrollLeft + sc.clientWidth - half, at.x));
      return at;
    };
  }
  const TIP_MS = 3000;                                  // a tooltip closes this long after the tap that opened it
  const Y_W = 46;                                       // the width of the separate y axis

  /**
   * A chart of columns per month that is as wide as its columns need and scrolls sideways; the base of the trend charts.
   * The y axis is not part of the scrolling canvas: the chart draws only the grid and the labels are painted on o.yCanvas.
   * A tooltip opens only on a tap that lands on a column, and closes after TIP_MS, on a tap on empty space or outside the chart,
   * and on scrolling. o.periods, o.selected (the month shown above), o.onTap(period), o.yCanvas, o.scrollEl.
   * spec: { datasets, stacked, tooltip: { footer } }.
   */
  function wide(canvas, o, spec) {
    const C = css();
    const labels = o.labels || o.periods.map((p) => F.monthName(p, true));                // (o.labels, o.titles: bars that are not months, e.g. years)
    let chart = null, timer = null;
    // A column can be hidden for a while (o.hidden: its keys), only to see the others at a truer scale: the axis is fitted to the minimum and
    // maximum of what is left, and nothing in the data changes. chart.$setHidden(keys) does it on a chart that is already drawn. A key is a
    // period; where a period has two bars (income and expenses: spec.seriesIds) a key `period|income` hides that bar alone, the other stays.
    let hid = new Set(o.hidden || []);
    const ds = spec.datasets(C), rawData = ds.map((d) => d.data.slice());
    const maskable = (d) => d.type !== 'line';                                       // (the average line goes on across a gap)
    const sid = (k) => (spec.seriesIds && spec.seriesIds[k]) || '';                  // the id of a bar series ('' for the line and for a chart with one series)
    const ids = (spec.seriesIds || []).filter(Boolean);
    const hiddenAt = (p, k) => hid.has(p) || (!!sid(k) && hid.has(p + '|' + sid(k)));
    const mask = (arr, k) => arr.map((v, i) => (hiddenAt(o.periods[i], k) ? null : v));
    const gone = (p) => hid.has(p) || (ids.length > 0 && ids.every((id) => hid.has(p + '|' + id)));       // every bar of the period is hidden
    const shownLabels = () => labels.map((l, i) => (gone(o.periods[i]) ? l + ' ✕' : l));
    ds.forEach((d, k) => { if (maskable(d)) d.data = mask(d.data, k); });
    // the averages follow what is shown: hiding a column takes it out of the average too (o.avgFn(hidden keys) gives {avg, baseline, baselineIncome})
    const reAverage = (sets) => {
      if (!o.avgFn) return;
      const a = o.avgFn(hid);
      sets.forEach((d) => { if (d.$key && d.$key in a) d.data = o.periods.map(() => a[d.$key]); });
    };
    reAverage(ds);
    const hideTip = () => {
      clearTimeout(timer);
      if (chart && chart.tooltip && chart.tooltip.getActiveElements().length) {
        chart.tooltip.setActiveElements([], { x: 0, y: 0 }); chart.setActiveElements([]); chart.update('none');
      }
    };
    const tipAutoHide = {
      id: 'tipAutoHide',
      afterEvent(c, args) {
        if (args.event.type !== 'click') return;
        clearTimeout(timer);
        if (!args.inChartArea) { hideTip(); return; }                          // a tap on the axis labels: Chart.js alone would keep it open
        if (c.tooltip.getActiveElements().length) timer = setTimeout(hideTip, TIP_MS);
      },
    };
    // the y axis labels, painted next to the scrolling part (afterDraw: afterRender is not called on every draw)
    const yAxis = {
      id: 'yAxisOut',
      afterDraw(c) {
        const cv = o.yCanvas;
        if (!cv) return;
        const dpr = window.devicePixelRatio || 1, h = c.height;
        if (cv.width !== Math.round(Y_W * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(Y_W * dpr); cv.height = Math.round(h * dpr); cv.style.width = Y_W + 'px'; cv.style.height = h + 'px'; }
        const ctx = cv.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, Y_W, h);
        ctx.fillStyle = C.tick; ctx.font = '12px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        for (const t of c.scales.y.ticks) ctx.fillText(axisTick(t.value), Y_W - 6, c.scales.y.getPixelForValue(t.value));
      },
    };
    const opts = baseOptions(C, {
      events: ['click'],                                                          // nothing opens on hover or on a scroll
      interaction: { mode: 'index', intersect: true },                            // only on a tap that lands on a column
      layout: { padding: { top: 10, right: 4 } },
      onClick: (e, els, c) => {
        const pts = c.getElementsAtEventForMode(e, 'index', { intersect: true }, true);
        // `again`: this column's tooltip is already open (the event is handled after this callback, so the tooltip still shows the tap before):
        // a second tap on the same column goes down a level (months -> days)
        const again = pts.length && c.tooltip && c.tooltip.getActiveElements().some((a) => a.index === pts[0].index);
        // which bar of the column was tapped (income or expenses), where a column has two
        let series = '';
        if (ids.length) { const hit = c.getElementsAtEventForMode(e, 'nearest', { intersect: true }, true).filter((h) => sid(h.datasetIndex))[0]; series = hit ? sid(hit.datasetIndex) : ''; }
        // which part of a stacked column was tapped (the index of its dataset), where a column has several parts
        const seg = spec.stacked ? c.getElementsAtEventForMode(e, 'nearest', { intersect: true }, true)[0] : null;
        if (pts.length && o.onTap) o.onTap(o.periods[pts[0].index], { again: !!again, series, dataset: seg ? seg.datasetIndex : -1 });
      },
    });
    opts.scales.y.ticks = Object.assign({}, opts.scales.y.ticks, { display: false });
    opts.scales.x.ticks = Object.assign({}, opts.scales.x.ticks, { autoSkip: false });
    // the axis runs from the lowest to the highest value that is shown (a little room above), not to the next round tick: hiding a tall column
    // lets the others fill the chart (the ticks stay at round values inside it, and the ends are not ticks of their own)
    opts.scales.y.ticks.includeBounds = false;
    /** The extent of what is shown: the highest and lowest value (a stack: the sum of its positive and of its negative parts), the axis starts at zero. */
    const fitAxis = (sets, y) => {
      let lo = 0, hi = 0;
      for (let i = 0; i < labels.length; i++) {
        let neg = 0, pos = 0;
        for (const d of sets) {
          const v = d.data[i];
          if (v == null || !isFinite(+v)) continue;
          if (d.type === 'line') { hi = Math.max(hi, +v); lo = Math.min(lo, +v); continue; }                  // (the average line is not a part of a stack)
          if (spec.stacked) { if (v < 0) neg += +v; else pos += +v; } else { neg = Math.min(neg, +v); pos = Math.max(pos, +v); }
        }
        lo = Math.min(lo, neg); hi = Math.max(hi, pos);
      }
      const pad = (hi - lo) * 0.04;
      // (a small refund below zero in a stack would stretch the axis down a whole tick: it starts at zero unless the negatives are sizeable)
      y.max = hi > 0 ? hi + pad : (lo < 0 ? 0 : undefined);
      y.min = lo < 0 && !(spec.stacked && lo > -0.08 * hi) ? lo - pad : (hi > 0 ? 0 : undefined);
    };
    // a thin line that crosses the whole chart is the average: it is named on the chart, a small label "ממוצע 12,345" at the left edge of the part that is on screen,
    // just above the line (below it when there is no room), on the card colour so that it reads over the columns; it follows the scrolling.
    // The word and the number are drawn apart, each left to right: a canvas would otherwise reverse a mixed Hebrew and digits line.
    const lineLabel = {
      id: 'lineLabel',
      afterDatasetsDraw(c) {
        const a = c.chartArea, ctx = c.ctx, sc = c.$scrollEl, x0 = Math.max(a.left, sc ? sc.scrollLeft : 0) + 6;
        ctx.save();
        ctx.font = '600 12px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.direction = 'ltr';
        const drawn = [];
        c.data.datasets.forEach((d) => {
          if (d.type !== 'line') return;
          const v = d.data.find((x) => x != null && isFinite(+x));
          if (v == null) return;
          const y = c.scales.y.getPixelForValue(+v), word = d.label, num = (+v < 0 ? '-' : '') + F.fmtMoney(Math.abs(+v), { dec: 0 }).replace(/\s*₪\s*/, '');
          const wNum = ctx.measureText(num).width, wWord = ctx.measureText(word).width, padX = 7, h = 20, w = wNum + wWord + 6 + padX * 2;
          let top = y - 4 - h >= a.top ? y - 4 - h : y + 4;                                  // above the line, else below it
          const clash = (t) => drawn.some((q) => t < q + h + 2 && t + h + 2 > q);
          if (clash(top)) { const alt = [y + 4, y - 4 - h, drawn[drawn.length - 1] + h + 4, drawn[drawn.length - 1] - h - 4].find((t) => t >= a.top && t + h <= a.bottom && !clash(t)); if (alt != null) top = alt; }
          drawn.push(top);
          const r = 6;
          ctx.beginPath(); ctx.moveTo(x0 + r, top); ctx.arcTo(x0 + w, top, x0 + w, top + h, r); ctx.arcTo(x0 + w, top + h, x0, top + h, r); ctx.arcTo(x0, top + h, x0, top, r); ctx.arcTo(x0, top, x0 + w, top, r); ctx.closePath();
          ctx.fillStyle = C.bg; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = C.axis; ctx.stroke();
          ctx.fillStyle = C.text2;
          ctx.fillText(num, x0 + padX, top + h / 2 + 0.5);                                 // the number on the left, the word on its right: read from the right, "ממוצע 12,345"
          ctx.fillText(word, x0 + padX + wNum + 6, top + h / 2 + 0.5);
        });
        ctx.restore();
      },
    };
    fitAxis(ds, opts.scales.y);
    if (spec.stacked) {
      opts.scales.x.stacked = true; opts.scales.y.stacked = true; opts.plugins.tooltip.itemSort = (a, b) => b.parsed.y - a.parsed.y;
    }
    Object.assign(opts.plugins.tooltip, { position: 'visible', xAlign: 'center', yAlign: 'bottom' });
    opts.plugins.tooltip.filter = (it) => it.dataset.type !== 'line' && (!spec.stacked || it.parsed.y !== 0);   // the columns only; a stack lists what is in it
    opts.plugins.tooltip.callbacks = {
      title: (items) => (o.titles ? o.titles[items[0].dataIndex] : F.monthName(o.periods[items[0].dataIndex])),
      label: (it) => ` ${it.dataset.label}: ${F.fmtMoney(it.parsed.y, { dec: 0 })}`,
    };
    if (spec.stacked) {
      opts.plugins.tooltip.callbacks.footer = (items) => 'סה"כ: ' + F.fmtMoney(items.reduce((x, i) => x + i.parsed.y, 0), { dec: 0 });
      opts.plugins.tooltip.footerColor = C.text2;
    }
    opts.plugins.selBand = { index: o.periods.indexOf(o.selected), color: C.soft };
    chart = make(canvas, { type: 'bar', plugins: [selBand, tipAutoHide, yAxis, lineLabel], data: { labels: shownLabels(), datasets: ds }, options: opts });
    chart.$scrollEl = o.scrollEl || null;
    chart.$setHidden = (keys) => {
      hid = new Set(keys || []);
      chart.data.labels = shownLabels();
      chart.data.datasets.forEach((d, k) => { if (maskable(d)) d.data = mask(rawData[k], k); });
      reAverage(chart.data.datasets);
      fitAxis(chart.data.datasets, chart.options.scales.y);
      chart.update('none');
    };
    // closes on a tap outside the chart and when the chart is scrolled
    const outside = (e) => { if (e.target !== canvas) hideTip(); };
    document.addEventListener('click', outside, true);
    let raf = 0;
    const redraw = () => { if (raf || !ds.some((d) => d.type === 'line')) return; raf = requestAnimationFrame(() => { raf = 0; if (chart && chart.ctx) chart.draw(); }); };         // the label of the average moves with the scrolling
    if (o.scrollEl) { o.scrollEl.addEventListener('scroll', hideTip, { passive: true }); o.scrollEl.addEventListener('scroll', redraw, { passive: true }); }
    chart.$cleanup = () => { clearTimeout(timer); cancelAnimationFrame(raf); document.removeEventListener('click', outside, true); if (o.scrollEl) { o.scrollEl.removeEventListener('scroll', hideTip); o.scrollEl.removeEventListener('scroll', redraw); } };
    return chart;
  }

  /** The average of the complete periods that are not hidden: periods are 'YYYY-MM' or 'YYYY' keys, `values` one number per period; the current month
   * (year or day) is not over, so it is left out. null when nothing is left. */
  function completeMean(periods, values, hid, span) {
    const today = F.todayStr(), skip = hid || new Set();
    const use = [];
    const over = (p) => (span && p.length === 10 ? new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7) - 1, +p.slice(8, 10) + span)).toISOString().slice(0, 10) < today : p < today.slice(0, p.length));   // span: a column of 7 days is complete when its last day is over
    periods.forEach((p, i) => { if (over(p) && !skip.has(p) && isFinite(+values[i])) use.push(+values[i]); });          // (a day key: the days before today; 'earlier' and 'later' are no days)
    return use.length ? F.round2(use.reduce((x, v) => x + v, 0) / use.length) : null;
  }

  /** The average of what is shown, a thin line across the whole chart (o.avg, a number; o.avgLabel). Its own stack, so that a stacked chart does not add it to a column. */
  const avgLine = (o, C) => ({ $key: 'avg', type: 'line', label: o.avgLabel || 'ממוצע', data: o.periods.map(() => o.avg), borderColor: C.text2, borderWidth: 2, pointRadius: 0, pointHoverRadius: 0, order: 1, stack: 'avg' });

  /**
   * Income and expenses over the months. o.mode 'bars': an income and an expense column per month, the expense average as a
   * thin line; 'balance': one column per month of income minus expenses, blue above zero and orange below.
   */
  function trend(canvas, o) {
    return wide(canvas, o, {
      seriesIds: o.mode === 'balance' ? null : ['income', 'expense'],                 // (the average line has none)
      datasets(C) {
        const bar = (label, data, color, order) => ({ label, data, backgroundColor: color, borderColor: C.bg, borderWidth: { top: 0, right: 1, bottom: 0, left: 1 }, borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom', maxBarThickness: 24, categoryPercentage: .9, barPercentage: 1, order });
        if (o.mode === 'balance') {
          const bal = o.income.map((v, i) => Math.round((v - o.expense[i]) * 100) / 100);
          const dsb = [Object.assign(bar(o.label || 'מאזן', bal, bal.map((v) => (v >= 0 ? C.income : C.expense)), 2), { borderRadius: 4, borderSkipped: false })];
          if (o.avg != null) dsb.push(avgLine(o, C));
          return dsb;
        }
        const ds = [bar('הכנסות', o.income, C.income, 2), bar('הוצאות', o.expense, C.expense, 2)];
        if (o.baseline) ds.push({ $key: 'baseline', type: 'line', label: 'ממוצע הוצאות' + (o.weekly ? ' שבועי' : ''), data: o.periods.map(() => o.baseline), borderColor: C.text2, borderWidth: 2, pointRadius: 0, pointHoverRadius: 0, order: 1 });
        if (o.baselineIncome) ds.push({ $key: 'baselineIncome', type: 'line', label: 'ממוצע הכנסות' + (o.weekly ? ' שבועי' : ''), data: o.periods.map(() => o.baselineIncome), borderColor: C.text2, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, pointHoverRadius: 0, order: 1 });
        return ds;
      },
    });
  }

  /**
   * One column per month (or per year: o.labels, o.titles), a single series: o.values, o.label, and the colour: o.color(C) or, a colour
   * per column, o.colors(C) (the insights wizard: expenses orange, income blue, balance blue above zero and orange below).
   */
  function valueBars(canvas, o) {
    return wide(canvas, o, {
      datasets(C) {
        const dsv = [{ label: o.label, data: o.values, backgroundColor: o.colors ? o.colors(C) : o.color(C), borderColor: C.bg, borderWidth: { top: 0, right: 1, bottom: 0, left: 1 }, borderRadius: 4, borderSkipped: false, maxBarThickness: 36, categoryPercentage: .9, barPercentage: 1 }];
        if (o.avg != null) dsv.push(avgLine(o, C));
        return dsv;
      },
    });
  }

  /**
   * One stacked column per month, split by series (payment methods, categories, ...): o.series [{label, color, data}], colours
   * given by the caller (the dataviz slots), the tooltip lists what is in the column and its total.
   */
  function stackTrend(canvas, o) {
    return wide(canvas, o, {
      stacked: true,
      datasets(C) {
        const dss = o.series.map((x, i) => ({ label: x.label, data: x.data, backgroundColor: x.color, borderColor: C.bg, borderWidth: 1, borderRadius: i === o.series.length - 1 ? { topLeft: 4, topRight: 4 } : 0, borderSkipped: false, maxBarThickness: 36, categoryPercentage: .9, barPercentage: 1 }));
        if (o.avg != null) dss.push(avgLine(o, C));
        return dss;
      },
    });
  }

  /** Stacked columns of categories per month. series: [{label, color, data}] */
  function stacked(canvas, o) {
    const C = css();
    const opts = baseOptions(C, {
      onClick: (e, els, chart) => {
        const pts = chart.getElementsAtEventForMode(e, 'index', { intersect: false }, true);
        if (pts.length && o.onPick) o.onPick(o.periods[pts[0].index]);
      },
    });
    opts.scales.x.stacked = true; opts.scales.y.stacked = true;
    opts.plugins.tooltip.itemSort = (a, b) => b.parsed.y - a.parsed.y;
    opts.plugins.tooltip.callbacks = {
      title: (items) => F.monthName(o.periods[items[0].dataIndex]),
      label: (it) => ` ${it.dataset.label}: ${F.fmtMoney(it.parsed.y, { dec: 0 })}`,
      footer: (items) => 'סה"כ: ' + F.fmtMoney(items.reduce((s, i) => s + i.parsed.y, 0), { dec: 0 }),
    };
    opts.plugins.tooltip.footerColor = C.text2;
    return make(canvas, {
      type: 'bar',
      data: {
        labels: o.periods.map((p) => F.monthName(p, true)),
        datasets: o.series.map((s, i) => ({
          label: s.label, data: s.data, backgroundColor: s.color, borderColor: C.bg, borderWidth: 2,
          borderRadius: i === o.series.length - 1 ? { topLeft: 4, topRight: 4 } : 0, borderSkipped: false, maxBarThickness: 24,
        })),
      },
      options: opts,
    });
  }

  /** A single 2px line with a 10% wash (running balance). */
  function line(canvas, o) {
    const C = css();
    const opts = baseOptions(C);
    opts.plugins.tooltip.callbacks = {
      title: (items) => F.monthName(o.periods[items[0].dataIndex]),
      label: (it) => ` ${o.label}: ${F.fmtMoney(it.parsed.y, { dec: 0 })}`,
    };
    return make(canvas, {
      type: 'line',
      data: {
        labels: o.periods.map((p) => F.monthName(p, true)),
        datasets: [{ label: o.label, data: o.data, borderColor: C.slots[0], backgroundColor: C.slots[0] + '1a', fill: 'origin', borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, pointHoverBackgroundColor: C.slots[0], pointHoverBorderColor: C.bg, pointHoverBorderWidth: 2, tension: .15 }],
      },
      options: opts,
    });
  }

  // category colours: slots 3-8 only (1-2, blue and orange, mean income and expenses); one fixed slot per category
  const CAT_SLOTS = [2, 3, 4, 5, 6, 7];
  const NEUTRAL = new Set(['uncategorized', 'other-in']);          // never takes a colour: always grey
  /** { categoryId: slotIndex } for the categories shown together; a saved slot is kept when it is free. */
  function assignColors(cats, saved) {
    saved = saved || {};
    const out = {}, used = new Set();
    for (const c of cats) if (saved[c] != null && CAT_SLOTS.includes(saved[c]) && !used.has(saved[c])) { out[c] = saved[c]; used.add(saved[c]); }
    for (const c of cats) if (out[c] == null) { const s = CAT_SLOTS.find((x) => !used.has(x)); if (s != null) { out[c] = s; used.add(s); } }
    return out;
  }

  /** Doughnut: slices [{label, value, color}], 2px surface gap between slices, one tooltip per slice. */
  function doughnut(canvas, o) {
    const C = css();
    const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const total = o.slices.reduce((s, x) => s + x.value, 0);
    return make(canvas, {
      type: 'doughnut',
      data: { labels: o.slices.map((x) => x.label), datasets: [{ data: o.slices.map((x) => x.value), backgroundColor: o.slices.map((x) => x.color), borderColor: C.bg, borderWidth: 2, hoverOffset: 6 }] },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: '62%', animation: still ? false : { duration: 250 },
        onClick: (e, els) => { if (els.length && o.onPick) o.onPick(els[0].index); },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: C.bg, titleColor: C.text2, bodyColor: C.text, borderColor: C.axis, borderWidth: 1, padding: 10, cornerRadius: 10,
            rtl: true, textDirection: 'rtl', titleFont: { weight: '500' }, bodyFont: { weight: '700' },
            callbacks: { title: () => '', label: (it) => ` ${it.label}: ${F.fmtMoney(it.parsed, { dec: 0 })} (${total ? Math.round((it.parsed / total) * 100) : 0}%)` },
          },
        },
      },
    });
  }

  /** The labels and tooltip titles of day columns (keys from Finance.dayAxis): the day of the month, with the month on the first column and on
   * the 1st; 'earlier' and 'later' are the columns of the dates outside the month. */
  function dayLabels(keys, unit) {
    const labels = [], titles = [];
    const dm = (d) => +d.slice(8, 10) + '/' + d.slice(5, 7);
    const plus6 = (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + 6)).toISOString().slice(0, 10);
    keys.forEach((k, i) => {
      if (unit === 'week' && k !== 'earlier' && k !== 'later') { labels.push(dm(k)); titles.push('שבוע ' + dm(k) + ' עד ' + dm(plus6(k))); }
      else if (k === 'earlier') { labels.push('קודם'); titles.push('תאריכים ישנים יותר (למשל תשלומים של עסקה ישנה)'); }
      else if (k === 'later') { labels.push('אחר'); titles.push('תאריכים אחרי החודש'); }
      else {
        const dd = k.slice(8, 10), first = i === 0 || keys[i - 1] === 'earlier' || dd === '01';
        labels.push(first ? +dd + '/' + k.slice(5, 7) : String(+dd));
        titles.push(window.UI.dateLabel(k));
      }
    });
    return { labels, titles };
  }

  /** The switch of a day view: a column per day or per week (the average is then per week). `unit` is 'day' or 'week'. */
  function unitRow(unit) {
    const { html } = window.UI;
    return html`<div class="toggle" role="group" aria-label="יחידה" style="margin:10px 0 4px"><button type="button" data-dayunit="day" aria-pressed="${unit !== 'week'}">לפי ימים</button><button type="button" data-dayunit="week" aria-pressed="${unit === 'week'}">לפי שבועות</button></div>`;
  }

  /** "לחיצה על עמודה" as a list: what a tap on a column does: go down a level (months to days, a year to its months), show the amount and what stands
   * behind the column (info), or hide the column for a while (hide). The first is the default; at the lowest level (days) there is nothing below, so no
   * "drill". The views listen for the change of [data-tapsel] (its value is the mode). */
  let tapSeq = 0;                                                                                  // one id per list, so each label points at its own
  function tapModeRow(mode, canDrill, drillLabel, extra) {
    const { html } = window.UI;
    tapSeq += 1;
    const opts = (canDrill ? [['drill', drillLabel || 'ירידה לימים']] : []).concat([['info', 'סכום ופירוט']], extra || [], [['hide', 'הסתרת העמודה']]);   // `extra`: modes of one view, e.g. [['card', 'הצג כרטיס']]
    const cur = opts.some((x) => x[0] === mode) ? mode : canDrill ? 'drill' : 'info';
    return html`<label class="f" for="tapsel-${tapSeq}" style="margin-top:10px">לחיצה על עמודה</label><select id="tapsel-${tapSeq}" data-tapsel style="margin-bottom:4px">${opts.map(([k, l]) => html`<option value="${k}" ${cur === k ? 'selected' : ''}>${l}</option>`)}</select>`;
  }

  /** Hide (or show again) columns of a wide chart that is already drawn: a chart's hidden keys. */
  function setHidden(canvas, keys) {
    const c = canvas && window.Chart && Chart.getChart(canvas);
    if (c && c.$setHidden) c.$setHidden(keys);
  }
  /** What is hidden for a while, as a list (the owner: "put all the hidden ones in a list"; chips took a line each): a label with the count and a
   * list of what is hidden, choosing one brings it back ("החזר · מאי 26 · הכנסות"), and "החזר את כולם" brings everything back. '' when nothing is
   * hidden. `titleOf(key)` names an item; `kind` is the attribute family the view handles: hide (columns), row (rows of a split), det (the list under
   * a column). The list tells the view the way the chips did, with the same click on [data-un<kind>="key"] or [data-un<kind>-all] (a hidden button
   * is clicked inside the list's container, see the listener below), so the views' handlers did not change. */
  let hidSeq = 0;
  function hiddenRow(keys, titleOf, kind) {
    if (!keys || !keys.length) return '';
    const { html } = window.UI;
    kind = kind || 'hide';
    hidSeq += 1;
    const id = 'hid-' + hidSeq;
    const what = kind === 'hide' ? 'מוסתרות מהגרף' : 'מוסתרים מהתצוגה';
    return html`<label class="f" for="${id}" style="margin-top:10px">${what}, רק בתצוגה (${keys.length})</label>
      <select id="${id}" data-unsel="${kind}"><option value="">בחרו מה להחזיר…</option>${keys.map((k) => html`<option value="${k}">החזר · ${titleOf(k)}</option>`)}${keys.length > 1 ? html`<option value="__all">החזר את כולם</option>` : ''}</select>`;
  }
  document.addEventListener('change', (e) => {
    const sel = e.target && e.target.matches && e.target.matches('select[data-unsel]') ? e.target : null;
    if (!sel || !sel.value) return;
    const kind = sel.dataset.unsel, v = sel.value;
    const b = document.createElement('button');
    b.type = 'button'; b.hidden = true;
    b.setAttribute('data-un' + kind + (v === '__all' ? '-all' : ''), v === '__all' ? '' : v);
    sel.after(b); b.click(); b.remove();                                           // (the view's click handler redraws the list)
    if (sel.isConnected) sel.value = '';
  });

  window.Charts = { completeMean, css, trend, stackTrend, valueBars, setHidden, hiddenRow, dayLabels, unitRow, tapModeRow, stacked, line, doughnut, assignColors, NEUTRAL, CAT_SLOTS, destroy, YELLOW_SLOT };
})();
