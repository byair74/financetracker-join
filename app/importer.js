/* Import of bank / credit-card statements (xlsx, xls, csv) into transactions.
 * Pure: it works on rows (arrays of cells) that the UI gets from SheetJS, so Node can test it.
 * Exposed as window.FinanceImport (needs window.Finance). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logic.js'));
  else root.FinanceImport = factory(root.Finance);
})(typeof self !== 'undefined' ? self : this, function (F) {
  'use strict';

  // Header names, best first. Matching is on the normalized text (quotes and dots dropped).
  const HEAD = {
    date: ['תאריך עסקה', 'תאריך הפעולה', 'תאריך רכישה', 'תאריך', 'יום ערך'],
    desc: ['שם בית עסק', 'שם בית העסק', 'תיאור הפעולה', 'תיאור', 'בית עסק', 'פעולה', 'פרטים', 'תאור'],
    amount: ['סכום חיוב', 'סכום בשח', 'סכום עסקה', 'סכום הפעולה', 'סכום'],
    debit: ['חובה', 'בחובה'],
    credit: ['זכות', 'בזכות'],
    cat: ['קטגוריה', 'ענף'],
    note: ['הערות', 'פירוט נוסף', 'פרטי עסקה'],
    payee: ['לטובת'],
    chargeDate: ['תאריך חיוב'],       // a card export that gives every row its own charge date (Max)
    tags: ['תיוגים'],                 // the owner's own tags in that export ("סלון")
  };
  const FIELD_ORDER = ['date', 'desc', 'amount', 'debit', 'credit', 'cat', 'note', 'payee', 'chargeDate', 'tags'];

  function parseAmount(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (v == null) return null;
    let s = String(v).replace(/[‎‏ \s₪$€]/g, '').replace(/ש"ח|שח|nis|ils/gi, '');
    if (!s) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    if (/-$/.test(s)) { neg = true; s = s.slice(0, -1); }
    if (/^-/.test(s)) { neg = true; s = s.slice(1); }
    // 1,234.56 or 1.234,56
    if (/,\d{1,2}$/.test(s) && /\.\d{3}/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const n = parseFloat(s);
    return neg ? -n : n;
  }

  /** Cell -> 'YYYY-MM-DD' (dd/mm/yyyy, dd.mm.yy, yyyy-mm-dd, JS Date, Excel serial) or null. */
  function parseDateAny(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) {
      return isNaN(v) ? null : v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
    }
    if (typeof v === 'number') {
      if (v < 20000 || v > 80000) return null;
      return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
    }
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    let y, mo, d;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/))) {
      d = +m[1]; mo = +m[2]; y = +m[3];
      if (y < 100) y += y < 70 ? 2000 : 1900;
    } else return null;
    const iso = y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    return F.isDate(iso) ? iso : null;
  }

  function matchHeader(cells, keywords, used) {
    const ns = cells.map((c) => F.norm(c));
    // best keyword first: for each one an exact match, then a partial match. (An exact match of a LOWER keyword must not
    // beat a partial match of a higher one: "פרטים" is not the description when "הפעולה" is also there.)
    for (const k of keywords) {
      const nk = F.norm(k);
      let i = ns.findIndex((c, j) => !used.has(j) && c === nk);
      if (i < 0) i = ns.findIndex((c, j) => !used.has(j) && c && c.includes(nk));
      if (i >= 0) return i;
    }
    return -1;
  }

  /** Find the header row and column mapping. Returns null when nothing table-like is found. */
  function detectTable(rows) {
    let best = null;
    for (let r = 0; r < Math.min(rows.length, 60); r++) {
      const cells = rows[r] || [];
      if (cells.filter((c) => String(c == null ? '' : c).trim()).length < 3) continue;
      const used = new Set(), cols = {};
      for (const f of FIELD_ORDER) {
        const i = matchHeader(cells, HEAD[f], used);
        if (i >= 0) { cols[f] = i; used.add(i); }
      }
      const hasAmt = cols.amount != null || cols.debit != null || cols.credit != null;
      if (cols.date == null || cols.desc == null || !hasAmt) continue;
      const score = Object.keys(cols).length;
      if (!best || score > best.score) best = { headerRow: r, cols, score, headers: cells.map((c) => String(c == null ? '' : c)) };
    }
    return best;
  }

  /** Among several sheets pick the one that has the best table. sheets: [{name, rows}] */
  function pickSheet(sheets) {
    let best = null;
    for (const s of sheets) {
      const t = detectTable(s.rows);
      if (t && (!best || t.score > best.table.score)) best = { sheet: s, table: t };
    }
    return best;
  }

  /** Every sheet that has the best sheet's table (same header row and columns): a card export keeps the regular charges,
   * the foreign ones and the immediate ones on separate sheets with the same columns, and all of them belong to the statement.
   * Returns [{sheet, table}], the best first; [] when no sheet has a table. */
  function pickSheets(sheets) {
    const best = pickSheet(sheets);
    if (!best) return [];
    const sig = (t) => t.headers.join('|') + '#' + t.headerRow;
    const out = [best];
    for (const s of sheets) {
      if (s === best.sheet) continue;
      const t = detectTable(s.rows);
      if (t && sig(t) === sig(best.table)) out.push({ sheet: s, table: t });
    }
    return out;
  }

  /**
   * Rows -> candidates. opts.expenseSign: 'positive' (cards: a charge is a positive number, a
   * refund is negative) or 'negative' (bank with one signed column: money out is negative).
   */
  function extract(rows, table, opts) {
    opts = opts || {};
    const sign = opts.expenseSign || 'positive';
    const c = table.cols, out = [];
    for (let r = table.headerRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const date = parseDateAny(row[c.date]);
      let desc = String(row[c.desc] == null ? '' : row[c.desc]).replace(/\s+/g, ' ').trim();
      let valueDate = '';
      desc = desc.replace(/\s*\(תאריך ערך:\s*([^)]*)\)?/, (_, v) => { valueDate = 'תאריך ערך ' + v.trim(); return ''; }).trim();   // the cell may cut it off
      if (!date || !desc) continue;
      let type, amount;
      if (c.debit != null || c.credit != null) {
        const dbt = parseAmount(row[c.debit]) || 0, crd = parseAmount(row[c.credit]) || 0;
        if (dbt) { type = 'expense'; amount = dbt; } else if (crd) { type = 'income'; amount = crd; } else continue;
        if (c.amount != null && !dbt && !crd) continue;
      } else {
        const v = parseAmount(row[c.amount]);
        if (v == null || v === 0) continue;
        if (sign === 'negative') { type = v < 0 ? 'expense' : 'income'; amount = Math.abs(v); }
        else { type = 'expense'; amount = v; }
      }
      const cand = {
        row: r + 1, date, description: desc, type, amount: F.round2(amount),
        bankCategory: c.cat != null ? String(row[c.cat] || '').trim() : '',
        note: [c.note != null ? String(row[c.note] || '').trim() : '', c.tags != null ? String(row[c.tags] || '').trim() : '', valueDate].filter(Boolean).join(' · '),
        payee: c.payee != null ? String(row[c.payee] || '').replace(/\s+/g, ' ').trim() : '',
      };
      // a row that states its own charge date counts in that month (a refund credited early counts when it was credited)
      const cd = c.chargeDate != null ? parseDateAny(row[c.chargeDate]) : null;
      if (cd) { cand.chargeDate = cd; cand.period = cd.slice(0, 7); }
      out.push(cand);
    }
    return out;
  }

  /**
   * Text copied from a bank's web table (newest row first), e.g.
   *   ד׳ 28/10/26 <TAB> ביטוח לאומי <TAB> (debit) <TAB> 1,345.00למידע נוסף <TAB> -55,847.57
   * Columns: date, description, debit, credit (+ a "more info" link text), running balance.
   * With tabs the columns are read as they are. If the tabs were turned into spaces, the debit/credit
   * column is lost, so the sign comes from the running balance: balance(row) - balance(the older row below).
   * Returns candidates like extract(): { row, date, description, type, amount, note, balance }.
   */
  function parsePastedBank(text) {
    const marks = /[\u200e\u200f\u202a-\u202e]/g;
    const out = [];
    const lines = String(text || '').split(/\r?\n/);
    lines.forEach((raw, idx) => {
      const line = raw.replace(marks, '');
      const dm = line.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
      if (!dm) return;
      const date = parseDateAny(dm[0]);
      if (!date) return;
      const cells = line.split('\t').map((c) => c.trim());
      let desc, debit = null, credit = null, balance = null, amount = null;
      if (cells.length >= 5) {
        desc = cells[1];
        debit = parseAmount(cells[2]);
        credit = parseAmount(cells[3].replace(/למידע נוסף/g, ''));
        balance = parseAmount(cells[4]);
      } else {
        const m = line.slice(dm.index + dm[0].length).match(/^\s*(.*?)\s+(-?[\d,]+\.\d{2})\s*למידע נוסף\s+(-?[\d,]+\.\d{2})\s*$/);
        if (!m) return;
        desc = m[1]; amount = parseAmount(m[2]); balance = parseAmount(m[3]);
      }
      let note = '';
      desc = desc.replace(/\s*\(תאריך ערך:\s*([^)]*)\)/, (_, v) => { note = 'תאריך ערך ' + v.trim(); return ''; }).replace(/\s+/g, ' ').trim();
      if (!desc) return;
      const row = { row: idx + 1, date, description: desc, note, balance, bankCategory: '', _amount: amount };
      if (debit) { row.type = 'expense'; row.amount = F.round2(debit); }
      else if (credit) { row.type = 'income'; row.amount = F.round2(credit); }
      out.push(row);
    });
    // rows without a debit/credit column: the sign comes from the balance difference to the older row below
    out.forEach((r, i) => {
      if (r.type) return;
      const older = out[i + 1];
      if (older && r.balance != null && older.balance != null) {
        const d = F.round2(r.balance - older.balance);
        r.type = d >= 0 ? 'income' : 'expense'; r.amount = Math.abs(d);
      } else if (r._amount != null) {
        r.type = 'expense'; r.amount = Math.abs(r._amount); r.guessed = true;    // the oldest row: no neighbour to compare with
      }
    });
    return out.filter((r) => r.type && r.amount > 0).map((r) => { delete r._amount; return r; });
  }

  // ------------------------------------------------------------------ a card statement pasted from the issuer's site
  const MARKS = /[\u200e\u200f\u202a-\u202e]/g;
  const CARD_TYPE = /^(רגילה|הוראת קבע|ביטול עסקה|תשלום \d+ מתוך \d+|חיוב .*|עסקת .*)$/;
  function moneyLine(line) {
    const m = line.replace(MARKS, '').trim().match(/^([₪$€£])?\s*(-?)\s*([\d,]+(?:\.\d+)?)$/);
    if (!m || (!m[1] && !/\./.test(m[3]))) return null;                 // a bare integer is not an amount
    return { cur: m[1] || '₪', value: (m[2] ? -1 : 1) * parseFloat(m[3].replace(/,/g, '')) };
  }

  /**
   * "פירוט כרטיס אשראי": one field per line. A section starts with "חיוב ב DD.MM.YYYY:" and its total;
   * a transaction is a date line, the merchant (maybe followed by a personal note), the issuer's category,
   * the type (רגילה / הוראת קבע / ביטול עסקה / תשלום 3 מתוך 12 / ...) and one to three amounts:
   *   - installment: the whole deal, then this month's installment (the charge is the second);
   *   - foreign currency: the original amount, then the shekel charge;
   *   - otherwise a single amount. A negative amount is a refund.
   * Every transaction counts in the month of its section's charge date, whatever its own date is.
   * Returns { cands, sections: [{chargeDate, total, sum, ok, count}] } (candidates as in extract()).
   */
  function parsePastedCard(text) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(MARKS, '').trim()).filter(Boolean);
    const sections = [];
    let sec = null, rec = null, expectTotal = false, grandTotal = null;
    for (const line of lines) {
      const h = line.match(/^חיוב ב\s*(\d{1,2})\.(\d{1,2})\.(\d{4}):?$/);
      if (h) {
        sec = { chargeDate: `${h[3]}-${h[2].padStart(2, '0')}-${h[1].padStart(2, '0')}`, total: null, recs: [] };
        sections.push(sec); rec = null; expectTotal = true;
        continue;
      }
      if (!sec) {                                             // the page header may state the total of everything selected
        const g = line.match(/^סה["״]כ\s*(.+)$/);
        const gm = g && moneyLine(g[1]);
        if (gm && grandTotal == null) grandTotal = gm.value;
        continue;
      }
      const mon = moneyLine(line);
      if (expectTotal && mon) { sec.total = mon.value; expectTotal = false; continue; }
      expectTotal = false;
      if (/^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(line)) { rec = { date: parseDateAny(line), lines: [], amounts: [] }; sec.recs.push(rec); continue; }
      if (!rec) continue;
      if (mon) rec.amounts.push(mon); else rec.lines.push(line);
    }
    const cands = [];
    const outSections = sections.map((sc) => {
      let sum = 0, count = 0;
      // the section total is printed again after the last row: it is not an amount of that row
      const lastRec = sc.recs[sc.recs.length - 1];
      if (lastRec && sc.total != null && lastRec.amounts.length > 1 && Math.abs(lastRec.amounts[lastRec.amounts.length - 1].value - sc.total) < 0.005) lastRec.amounts.pop();
      for (const r of sc.recs) {
        const ti = r.lines.findIndex((l) => CARD_TYPE.test(l));
        if (!r.date || ti < 1 || !r.amounts.length) continue;
        const type = r.lines[ti], category = r.lines[ti - 1], merchant = r.lines[0], notes = r.lines.slice(1, ti - 1);
        const inst = type.match(/^תשלום (\d+) מתוך (\d+)$/);
        let charge, extra = '';
        if (inst) {
          charge = (r.amounts[1] || r.amounts[0]).value;
          extra = `תשלום ${inst[1]}/${inst[2]}` + (r.amounts.length > 1 ? ` מתוך עסקה של ${r.amounts[0].value.toLocaleString('en-US', { minimumFractionDigits: 2 })}` : '');
        } else if (r.amounts[0].cur !== '₪') {
          const il = r.amounts.find((a) => a.cur === '₪');
          charge = il ? il.value : r.amounts[0].value;
          extra = r.amounts[0].cur + Math.abs(r.amounts[0].value).toFixed(2);
        } else charge = r.amounts[r.amounts.length - 1].value;      // with a club discount: the amount after it (a cancellation: the negative one)
        const discount = r.lines.slice(ti + 1).filter((l) => /הנחת|הנחה/.test(l));
        const note = [type === 'רגילה' || inst ? '' : type, extra, ...notes.map((n) => n.trim()), ...discount].filter(Boolean).join(' · ');
        cands.push({ row: cands.length + 1, date: r.date, description: merchant, type: 'expense', amount: F.round2(charge), note,
          bankCategory: category, period: sc.chargeDate.slice(0, 7), chargeDate: sc.chargeDate });
        sum += charge; count++;
      }
      sum = F.round2(sum);
      return { chargeDate: sc.chargeDate, total: sc.total, sum, count, ok: sc.total == null || Math.abs(sum - sc.total) < 0.01 };
    });
    return { cands, sections: outSections, grandTotal };
  }

  /**
   * The statement page of Isracard's own site ("עסקאות למועד חיוב"), one field per line: a header with the number of rows ("33 עסקאות"), then per
   * row the merchant, the amount that is charged this month (₪, already after a discount; for an installment deal this month's installment), the date,
   * and optional lines ("פריסת תשלומים", "הנחה ₪0.22", "תשלום 1 מתוך 3"), and at the end "סה"כ לחיוב החודש בכרטיס בש"ח" with the total. The page does
   * not state the charge date, which decides the month the rows count in: opts.chargeDate; else the month whose monthly total in the data (opts.knownTotals:
   * [{ period, total }]) is exactly the page's total; else from the latest date on the page and the card's billing day (opts.billingDay, 14 by default: a
   * statement covers the 14th of the month before to the 13th, so the rows of 14 October to 13 November are charged in November, but the card's standing
   * order of the 14th can fall in the statement it is charged with, which is why the total comes first). The page has no category of the issuer's: the rules classify by the merchant.
   * Returns like parsePastedCard, with sections[0].expected (the count in the header) and chargeGuessed.
   */
  function parsePastedIsracard(text, opts) {
    opts = opts || {};
    const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(MARKS, '').trim()).filter(Boolean);
    const isDate = (l) => /^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(l);
    // an amount is "₪1,234.50", and a credit (a refund, a cancelled deal) has the minus after it: "₪42.80-"
    const money = (l) => { const t = String(l || ''), neg = /-$/.test(t), m = moneyLine(neg ? t.slice(0, -1) : t); return m ? { cur: m.cur, value: neg ? -m.value : m.value } : null; };
    const rows = [];
    let expected = null, total = null;
    for (let i = 0; i < lines.length; i++) {
      const hc = lines[i].match(/^עסקאות למועד חיוב\s+(\d+)\s+עסקאות$/);
      if (hc) { expected = +hc[1]; continue; }
      if (/^סה["״]כ לחיוב החודש בכרטיס/.test(lines[i])) { const m = money(lines[i + 1]); if (m) total = m.value; i++; continue; }
      const amt = money(lines[i + 1]);
      if (amt && !money(lines[i]) && lines[i + 2] != null && isDate(lines[i + 2])) {
        rows.push({ merchant: lines[i], amount: amt.value, date: parseDateAny(lines[i + 2]), tags: [] });
        i += 2;
        continue;
      }
      if (rows.length && total == null) rows[rows.length - 1].tags.push(lines[i]);        // a line after the date belongs to that row
    }
    const billingDay = opts.billingDay || 14;
    let chargeDate = opts.chargeDate || '', guessed = false, chargeBy = chargeDate ? 'given' : '';
    // the month whose monthly total (what the workbook typed from the card's app) is exactly this page's total is the month of this statement
    if (!chargeDate && total != null) {
      const hit = (opts.knownTotals || []).filter((k) => Math.abs(k.total - total) < 0.005);
      if (hit.length) { chargeDate = `${hit[0].period}-${String(billingDay).padStart(2, '0')}`; chargeBy = 'total'; }
    }
    if (!chargeDate && rows.some((r) => r.date)) {
      const last = rows.reduce((m, r) => (r.date && r.date > m ? r.date : m), '');
      let y = +last.slice(0, 4), mo = +last.slice(5, 7);
      if (+last.slice(8, 10) >= billingDay) { mo += 1; if (mo > 12) { mo = 1; y += 1; } }
      chargeDate = `${y}-${String(mo).padStart(2, '0')}-${String(billingDay).padStart(2, '0')}`;
      guessed = true; chargeBy = 'dates';
    }
    const INST = /^תשלום (\d+) מתוך (\d+)$/;
    const cands = rows.filter((r) => r.date).map((r, k) => {
      const tags = r.tags.flatMap((t) => t.split('|').map((x) => x.trim())).filter(Boolean);          // "עסקת קרדיט | תשלום 1 מתוך 6" is two tags on one line
      const inst = tags.map((t) => t.match(INST)).find(Boolean);
      const note = [inst ? `תשלום ${inst[1]}/${inst[2]}` : '', ...tags.filter((t) => !INST.test(t))].filter(Boolean).join(' · ');
      return { row: k + 1, date: r.date, description: r.merchant, type: 'expense', amount: F.round2(r.amount), note, bankCategory: '', period: chargeDate.slice(0, 7), chargeDate };
    });
    const sum = F.round2(cands.reduce((t, c) => t + c.amount, 0));
    const ok = (total == null || Math.abs(sum - total) < 0.01) && (expected == null || expected === cands.length);
    return { cands, sections: cands.length ? [{ chargeDate, total, sum, count: cands.length, expected, ok }] : [], grandTotal: total, chargeGuessed: guessed, chargeBy };
  }

  /** Decide what was pasted. -> { kind: 'card' | 'bank' | null, cands, sections? }. opts: { billingDay, chargeDate } for the pages that do not state the charge date. */
  function parsePasted(text, opts) {
    if (/סה["״]כ לחיוב החודש בכרטיס|עסקאות למועד חיוב/.test(String(text || ''))) {
      const r = parsePastedIsracard(text, opts);
      const sum = F.round2(r.cands.reduce((t, c) => t + c.amount, 0));
      const complete = r.sections.every((x) => x.ok) && (r.grandTotal == null || Math.abs(sum - r.grandTotal) < 0.01);
      return { kind: r.cands.length ? 'card' : null, cands: r.cands, sections: r.sections, grandTotal: r.grandTotal, sum, complete, chargeGuessed: r.chargeGuessed, chargeBy: r.chargeBy };
    }
    if (/חיוב ב\s*\d{1,2}\.\d{1,2}\.\d{4}/.test(String(text || ''))) {
      const r = parsePastedCard(text);
      const sum = F.round2(r.cands.reduce((t, c) => t + c.amount, 0));
      // complete: every section adds up, and so does the page total if the paste included the header
      const complete = r.sections.every((x) => x.ok) && (r.grandTotal == null || Math.abs(sum - r.grandTotal) < 0.01);
      return { kind: r.cands.length ? 'card' : null, cands: r.cands, sections: r.sections, grandTotal: r.grandTotal, sum, complete };
    }
    const cands = parsePastedBank(text);
    return { kind: cands.length ? 'bank' : null, cands };
  }

  const cents = (n) => Math.round(Math.abs(n) * 100);

  /**
   * Compare candidates with what is already stored for the account.
   *   dup   - same date, type, amount and description (never added twice)
   *   maybe - same date, type and amount but another description (e.g. typed by hand before)
   *   new   - everything else
   * ctx: { account: <account object>, existing: [txns], rules, now }
   * Returns { rows:[{cand, txn, status, include}], counts, aggregates:[{period, ids, total}] }
   */
  const LOAN_ACCOUNTS = ['loans', 'mortgage'];
  function plan(cands, ctx) {   // cands: output of extract() / parsePasted()
    const acct = ctx.account;
    const exact = new Map(), loose = new Map();
    const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
    const aggs = new Map();
    // the card issuer's own categories (חשמל ומחשבים, מזון וצריכה, ...) map to ours through data/categories.json
    const issuer = {};
    for (const [k, v] of Object.entries(ctx.issuerMap || {})) issuer[F.norm(k)] = v;
    // the period is part of the key for a card: an installment comes back every month with the same date and amount. A bank row has
    // no such repeats, and the workbook counts some bank income in the month after its date (a salary paid on the 5th counts for
    // the next month), so the same bank row can sit in another period: it is the same row.
    const usePeriod = acct.type !== 'bank';
    const k1 = (t) => [t.date, usePeriod ? t.period : '', t.type, cents(t.amount), F.norm(t.description)].join('|');
    const k2 = (t) => [t.date, usePeriod ? t.period : '', t.type, cents(t.amount)].join('|');
    // ctx.alsoMatch: other accounts of the workbook that hold the same money (a bank cheque is typed as a "cheque" row)
    // (a bank row of a loan or of the mortgage is kept in the account of its own, see below, so a re-pasted statement must find it there)
    const same = new Set([acct.id, ...(ctx.alsoMatch || []), ...(acct.type === 'bank' ? LOAN_ACCOUNTS : [])]);
    for (const t of ctx.existing) {
      if (!same.has(t.account) || !F.visible(t)) continue;
      if (F.flagSet(t).has('agg') && t.account !== acct.id) continue;                  // (the monthly total of another account is not this account's total)
      if (F.flagSet(t).has('agg')) {
        const e = aggs.get(t.period) || { period: t.period, ids: [], total: 0 };
        e.ids.push(t.id); e.total += +t.amount; aggs.set(t.period, e);
        continue;
      }
      bump(exact, k1(t)); bump(loose, k2(t));
    }
    const rows = [];
    const counts = { new: 0, dup: 0, maybe: 0 };
    const touched = new Set();
    for (const cand of cands) {
      const mapped = cand.bankCategory ? issuer[F.norm(cand.bankCategory)] : null;
      const txn = F.makeTxn({
        date: cand.date, type: cand.type, amount: cand.amount, account: acct.id, period: cand.period,
        description: cand.description, note: cand.note || '', payee: cand.payee || '', category: mapped || undefined,
      }, ctx.accounts || [acct], ctx.rules, ctx.now);
      // what the bank pays for a loan or for the mortgage is registered in the account of its own ("הלוואות", "משכנתא"), as the workbook had it,
      // not under "עו"ש": the rules say which it is (the category), the owner: "recognise in the bank what is the mortgage and what is a loan"
      if (acct.type === 'bank' && txn.type === 'expense' && LOAN_ACCOUNTS.includes(txn.category)) txn.account = txn.category;
      // "הקדמת זיכוי": the issuer pays a refund into the bank early, and the statement that nets the same refund takes the amount
      // back. The refund counts once, on the statement; the early credit and its recovery cancel, so that row is kept, not counted.
      if (/הקדמת זיכוי/.test(cand.note || '')) txn.flags = F.setFlags(txn, ['skip']);
      // Any credit from the card issuer into the bank account is such a refund (the bank file gives no reason: only the issuer's name
      // and the owner's), so it is skipped whatever its note says.
      if (acct.type === 'bank' && cand.type === 'income' && /^(מקס איט פיננסי|ישראכרט)/.test(F.norm(cand.description))) txn.flags = F.setFlags(txn, ['skip']);
      // A large amount in the bank account (a loan, a pension fund, a car) is marked as a disturbance only when the caller asks for it
      // (ctx.noiseThreshold; the command line's --noise N): nothing is neutralised unless the owner says so; salary is large but ordinary.
      if (ctx.noiseThreshold && acct.type === 'bank' && F.noiseCandidates([txn], ctx.noiseThreshold).length) txn.flags = F.setFlags(txn, ['noise']);
      let status = 'new';
      if (exact.get(k1(txn)) > 0) { status = 'dup'; exact.set(k1(txn), exact.get(k1(txn)) - 1); loose.set(k2(txn), (loose.get(k2(txn)) || 1) - 1); }
      else if (loose.get(k2(txn)) > 0) { status = 'maybe'; loose.set(k2(txn), loose.get(k2(txn)) - 1); }
      counts[status]++;
      touched.add(txn.period);
      rows.push({ cand, txn, status, include: status === 'new' });
    }
    return {
      rows, counts,
      aggregates: [...touched].filter((p) => aggs.has(p)).sort().map((p) => aggs.get(p)),
    };
  }

  /** Turn a plan into the changes to apply: new transactions, and aggregates to retire. */
  function apply(planResult, opts) {
    opts = opts || {};
    const add = planResult.rows.filter((r) => r.include).map((r) => r.txn);
    const retire = [];
    for (const a of planResult.aggregates) if ((opts.replaceAggregates || []).includes(a.period)) retire.push(...a.ids);
    return { add, retire };
  }

  // ------------------------------------------------------------------ the broker's performance report ("ביצועים היסטוריים")
  // One row per trade: security, kind (buy / sale / dividend), date, quantity, amounts, the nominal profit in shekels, the tax and the
  // commission. What it adds to the books is the realized result of each sale, as income (a gain) or expense (a loss) in the month of the sale,
  // and the tax withheld on it as an expense (a refund on a loss is negative). Checked on the owner's files: for every position that was
  // closed, the cash that went through the bank (buys and sales, net) equals profit less tax to the agora, so the profit already holds the
  // commissions of both legs and none is counted again. The buys and sales themselves stay out of the totals (the bank rows are `skip`), and the
  // dividends are already bank rows, so neither makes a row here.
  // Foreign-currency securities are charged their commissions and tax as separate bank rows that already count: their gain is the profit with
  // those commissions added back (the sale's and those of the lots it sold, first in first out) and they get no tax row.
  // The same trade is in several reports (each covers three years) and the reports do not agree on its date: an export made in November 2026
  // gives the trade date, the older ones the settlement date, one day later (no trade on a Sunday, when the exchange traded until January 2026).
  // So a trade is known by what it is (security, kind, quantity, amounts), never by its date, and the date of the report that gave it as a trade
  // date wins; a trade only a settlement-date report has gets that date less one day.
  const BROKER_COLS = { name: 'שם נייר', kind: 'סוג פעולה', date: 'תאריך נכונות', group: 'קבוצת נייר', qty: 'כמות', gross: 'סכום עיסקה ברוטו', net: 'סכום עיסקה נטו בש"ח', profit: 'רווח נומינלי', tax: 'סכום מס בארץ', comm: 'סכום עמלת פעולה' };
  /** The trades of a performance report given as rows of cells (the sheet read by SheetJS with header:1). null when it is not one. */
  function parseBrokerReport(rows) {
    const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const hi = rows.findIndex((r) => r && r.some((c) => clean(c) === BROKER_COLS.name) && r.some((c) => clean(c).startsWith(BROKER_COLS.profit)));
    if (hi < 0) return null;
    const head = rows[hi].map(clean), col = {};
    for (const [k, h] of Object.entries(BROKER_COLS)) col[k] = head.findIndex((c) => c === h || c.startsWith(h));
    if (['name', 'kind', 'date', 'profit', 'tax'].some((k) => col[k] < 0)) return null;
    const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return isFinite(n) ? n : 0; };
    const trades = [];
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || !clean(r[col.name]) || !clean(r[col.kind])) continue;
      const date = parseDateAny(r[col.date]);
      if (!date) continue;
      const k = clean(r[col.kind]);
      trades.push({
        name: clean(r[col.name]), date, qty: num(r[col.qty]), gross: num(r[col.gross]), net: num(r[col.net]), profit: num(r[col.profit]), tax: num(r[col.tax]), comm: num(r[col.comm]),
        kind: k === 'מכירה' ? 'sell' : /^קני/.test(k) ? 'buy' : /דב.?דנד|דיבידנד/.test(k) ? 'dividend' : 'other',
        foreign: /ניעז/.test(clean(r[col.group])),
      });
    }
    return trades;
  }
  const dayNum = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;
  const shiftDay = (d, n) => new Date((dayNum(d) + n) * 86400000).toISOString().slice(0, 10);
  const tradeKey = (t) => [t.name, t.kind, t.qty, t.gross, t.net, t.profit].join('|');
  /** True when a report gives settlement dates: at least 20 trades before 2026, none on a Sunday (the exchange traded Sunday to Thursday then). */
  function brokerSettlementDates(trades) {
    const old = trades.filter((t) => (t.kind === 'sell' || t.kind === 'buy') && t.date < '2026-01-05');
    return old.length >= 20 && !old.some((t) => new Date(t.date + 'T00:00:00Z').getUTCDay() === 0);
  }
  /** The trades of several reports as one list, each trade once, with its trade date. `reports`: [trades, ...]. */
  function mergeBrokerReports(reports) {
    const tagged = reports.map((trades) => ({ trades, settle: brokerSettlementDates(trades) })).sort((a, b) => (a.settle === b.settle ? 0 : a.settle ? 1 : -1));
    const all = new Map();
    for (const { trades, settle } of tagged) {
      const mine = new Map();
      for (const t of trades) (mine.get(tradeKey(t)) || mine.set(tradeKey(t), []).get(tradeKey(t))).push(t);
      for (const [k, list] of mine) {
        const have = all.get(k) || all.set(k, []).get(k);
        for (let i = have.length; i < list.length; i++) have.push(Object.assign({}, list[i], { date: settle ? shiftDay(list[i].date, -1) : list[i].date }));
      }
    }
    return [...all.values()].flat().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }
  const hash6 = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36).padStart(6, '0').slice(-6); };
  /** The rows the trades add: { txns, summary, warnings }. ctx.bankRows: the bank's rows (for the commissions the bank charges apart on
   * foreign trades), ctx.now: the `mod` of the new rows. The id is made from the trade without its date and the number of identical
   * trades before it, so reading the same trade from another report adds nothing. */
  function planBrokerReport(trades, ctx) {
    ctx = ctx || {};
    const now = ctx.now || '', warnings = [], out = [], nth = new Map();
    const fees = (ctx.bankRows || []).filter((t) => t.type === 'expense' && /ניעז/.test(F.norm(t.description)) && !/בצוע/.test(F.norm(t.description)) && !F.flagSet(t).has('skip') && +t.amount < 300).map((r) => ({ r, used: false }));
    /** The bank row that charged this trade's commission apart (the amount is the file's plus VAT, a few days around the date): its amount, or 0. */
    const takeFee = (t) => {
      const c = fees.filter((x) => !x.used && Math.abs(+x.r.amount - t.comm) <= 8 && Math.abs(dayNum(x.r.date) - dayNum(t.date)) <= 3)
        .sort((a, b) => Math.abs(+a.r.amount - t.comm) - Math.abs(+b.r.amount - t.comm))[0];
      if (!c) return 0;
      c.used = true; return +c.r.amount;
    };
    const add = (t, suffix, o) => {
      const k = tradeKey(t) + suffix, n = (nth.get(k) || 0) + 1;
      nth.set(k, n);
      out.push(Object.assign({ id: 'h-cg-' + hash6(k) + '-' + n + suffix, date: t.date, period: t.date.slice(0, 7), account: 'securities', payee: '', note: '', flags: 'oneoff', mod: now }, o));
    };
    const lots = new Map();                                    // foreign buys, first in first out: name -> [{ qty0, left, fee }]
    for (const t of trades.filter((x) => x.foreign && (x.kind === 'buy' || x.kind === 'sell'))) {
      if (t.kind === 'buy') { (lots.get(t.name) || lots.set(t.name, []).get(t.name)).push({ qty0: t.qty, left: t.qty, fee: takeFee(t) }); continue; }
      let gain = t.profit + takeFee(t), q = t.qty;
      const L = lots.get(t.name) || [];
      while (q > 1e-9 && L.length) {
        const x = L[0], take = Math.min(q, x.left);
        gain += x.fee * take / x.qty0; x.left -= take; q -= take;
        if (x.left < 1e-9) L.shift();
      }
      if (q > 1e-9) warnings.push('foreign sale ' + t.name + ' ' + t.date + ': ' + q + ' units were bought before the reports, their commission is not added back');
      t.__gain = F.round2(gain);
    }
    for (const t of trades) {
      if (t.kind !== 'sell') continue;
      const gain = t.foreign ? t.__gain : t.profit, tax = t.foreign ? 0 : t.tax;        // a foreign sale's tax is a bank row that counts already
      const note = t.qty ? t.qty.toLocaleString('en-US') + ' units' : 'sale';
      if (gain > 0) add(t, 'g', { type: 'income', amount: F.round2(gain), category: 'capital-gains', description: t.name, note });
      else if (gain < 0) add(t, 'g', { type: 'expense', amount: F.round2(-gain), category: 'capital-loss', description: t.name, note });
      if (tax) add(t, 't', { type: 'expense', amount: F.round2(tax), category: 'capital-costs', description: 'מס רווחי הון · ' + t.name, note: tax < 0 ? 'refund on a loss' : note });
    }
    const sum = (f) => F.round2(out.filter(f).reduce((s, t) => s + (t.type === 'income' ? 1 : -1) * t.amount, 0));
    return { txns: out, warnings, summary: { sales: trades.filter((t) => t.kind === 'sell').length, rows: out.length, net: sum(() => true), gains: sum((t) => t.category === 'capital-gains'), losses: -sum((t) => t.category === 'capital-loss'), costs: -sum((t) => t.category === 'capital-costs') } };
  }


  // ------------------------------------------------------------------ money that comes in and goes straight out
  /**
   * Pass-through money inflates both sides of a month, so only the difference is booked (the owner, 12 November 2026: "a loan repaid with the
   * proceeds of a new one: the amount comes in and goes straight back out, only the difference should be recorded"). Three cases of the
   * bank's rows, found by what they are, never by a guess at amounts alone:
   *  1. a loan replaced by another: `הלואה קרן/כללי` income (`loan-in`) and expenses (`loans`) on the same date: all of that day's rows are
   *     kept but not counted (flag `skip`) and ONE row of the difference stands in (income `loan-in` when more came in than went out, else
   *     expense `loans`: the fees and interest of the replacement);
   *  2. a transfer that bounced: an income `החזר זכוי מס"ב` (the return of a credit; its note carries the value date) and the expense of the
   *     same amount dated that value date: neither counts;
   *  3. the daughter's business refund that goes on to her account: an income `refund-in` from `וי פיננסי טכנו` and an expense `family-out` of the same
   *     amount within ten days after it (the owner explained both on 5 November 2026): neither counts;
   *  4. pairs the owner named himself (`ctx.pairs`, see scripts/net_passthrough.js): neither counts, and the difference is booked as a row when `row` says so.
   * Only rows that count now are looked at (visible, not `skip`, not a monthly total), so a second run finds nothing. Nothing is deleted: a
   * row is flagged `skip` with a note and a newer `mod` (the sync merge keeps the newer row). Returns { flag: [{ id, note }], add: [txn], found: [...] }.
   */
  function netPassThrough(txns, ctx) {
    ctx = ctx || {};
    const now = ctx.now || new Date().toISOString();
    const live = txns.filter((t) => (t.account === 'bank' || LOAN_ACCOUNTS.includes(t.account)) && F.visible(t) && !F.flagSet(t).has('skip') && !F.flagSet(t).has('agg') && F.shown(t));
    const flag = [], add = [], found = [], taken = new Set();
    const day = (d) => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000);
    const money = (n) => F.round2(n).toLocaleString('en-US', { minimumFractionDigits: 2 });
    const take = (rows, why) => { for (const t of rows) { if (!taken.has(t.id)) { taken.add(t.id); flag.push({ id: t.id, note: why }); } } };

    // 1. a loan replaced by another, on one date
    const loanText = (t) => F.norm(t.description).includes('הלואה קרן/כללי');
    const byDate = new Map();
    for (const t of live) if (loanText(t) && ((t.type === 'income' && t.category === 'loan-in') || (t.type === 'expense' && t.category === 'loans'))) {
      (byDate.get(t.date) || byDate.set(t.date, []).get(t.date)).push(t);
    }
    for (const [date, rows] of [...byDate].sort()) {
      const ins = rows.filter((t) => t.type === 'income'), outs = rows.filter((t) => t.type === 'expense');
      if (!ins.length || !outs.length) continue;
      const inSum = F.round2(ins.reduce((x, t) => x + +t.amount, 0)), outSum = F.round2(outs.reduce((x, t) => x + +t.amount, 0));
      const diff = F.round2(inSum - outSum);
      take(rows, `קוזז: החלפת הלוואה, התקבלו ${money(inSum)} ונסגרו ${money(outSum)}`);
      found.push({ kind: 'loan', date, in: inSum, out: outSum, net: diff, ids: rows.map((t) => t.id) });
      if (Math.abs(diff) >= 0.005) {
        const base = ins.concat(outs)[0];
        add.push({ id: 'h-net-loan-' + date, date, period: base.period, type: diff > 0 ? 'income' : 'expense', amount: Math.abs(diff), account: diff > 0 ? 'bank' : 'loans', category: diff > 0 ? 'loan-in' : 'loans',
          description: 'החלפת הלוואה (נטו)', payee: '', note: `התקבלו ${money(inSum)}, נסגרו ${money(outSum)}; רק ההפרש נרשם`, flags: '', mod: now });
      }
    }

    // 2. a transfer that bounced: the return of a credit (Masav) and the transfer it returns
    for (const i of live) {
      if (i.type !== 'income' || taken.has(i.id) || !/החזר זכוי מסב/.test(F.norm(i.description))) continue;
      const m = /תאריך ערך (\d\d)\/(\d\d)/.exec(i.note || '');
      if (!m) continue;
      const e = live.find((x) => x.type === 'expense' && !taken.has(x.id) && Math.abs(+x.amount - +i.amount) < 0.005 && x.date.slice(8, 10) === m[1] && x.date.slice(5, 7) === m[2] && day(i.date) - day(x.date) >= 0 && day(i.date) - day(x.date) <= 3);
      if (!e) continue;
      take([i, e], `קוזז: העברה שחזרה (${money(+i.amount)})`);
      found.push({ kind: 'bounced', in: i.date, out: e.date, amount: +i.amount, ids: [i.id, e.id] });
    }

    // 3. the daughter's business refund that goes on to her account
    for (const i of live) {
      if (i.type !== 'income' || i.category !== 'refund-in' || taken.has(i.id) || !F.norm(i.description).includes('וי פיננסי טכנו')) continue;
      const e = live.find((x) => x.type === 'expense' && x.category === 'family-out' && !taken.has(x.id) && Math.abs(+x.amount - +i.amount) < 0.005 && day(x.date) - day(i.date) >= 0 && day(x.date) - day(i.date) <= 10);
      if (!e) continue;
      take([i, e], `קוזז: ההחזר עבר הלאה (${money(+i.amount)})`);
      found.push({ kind: 'passed-on', in: i.date, out: e.date, amount: +i.amount, ids: [i.id, e.id] });
    }

    // 4. pairs the owner named himself (ctx.pairs: [{ in: id of the income, out: id of the expense, why, row: true when the difference is booked as a row }]): the
    // same thing for money that went through the account and on, which no rule could tell from other money by what the rows say
    for (const pr of ctx.pairs || []) {
      const i = live.find((x) => x.id === pr.in), e = live.find((x) => x.id === pr.out);
      if (!i || !e || taken.has(i.id) || taken.has(e.id)) continue;
      const diff = F.round2(+i.amount - +e.amount);
      take([i, e], 'קוזז: ' + pr.why);
      found.push({ kind: 'named', in: i.date, out: e.date, amount: +i.amount, net: diff, ids: [i.id, e.id] });
      if (pr.row && Math.abs(diff) >= 0.005) {
        add.push({ id: 'h-net-' + i.id, date: e.date, period: e.period, type: diff > 0 ? 'income' : 'expense', amount: Math.abs(diff), account: 'bank', category: diff > 0 ? i.category : e.category,
          description: 'נטו: ' + pr.why, payee: '', note: `נכנסו ${money(+i.amount)}, יצאו ${money(+e.amount)}; רק ההפרש נרשם`, flags: '', mod: now });
      }
    }
    return { flag, add, found };
  }

  /** Applies netPassThrough to a list of transactions (in place: flags and notes of the rows, the difference rows pushed). Returns what was found. */
  function applyNetting(txns, ctx) {
    const now = (ctx && ctx.now) || new Date().toISOString();
    const r = netPassThrough(txns, { now, pairs: ctx && ctx.pairs });
    const byId = new Map(txns.map((t) => [t.id, t]));
    for (const f of r.flag) {
      const t = byId.get(f.id);
      t.flags = F.setFlags(t, ['skip']);
      t.note = (t.note ? t.note + ' · ' : '') + f.note;
      t.mod = now;
    }
    for (const a of r.add) if (!byId.has(a.id)) { txns.push(a); byId.set(a.id, a); }
    return r;
  }

  return { HEAD, parseAmount, parseDateAny, detectTable, pickSheet, pickSheets, extract, parsePastedBank, parsePastedCard, parsePastedIsracard, parsePasted, plan, apply, parseBrokerReport, brokerSettlementDates, mergeBrokerReports, planBrokerReport, netPassThrough, applyNetting };
});
