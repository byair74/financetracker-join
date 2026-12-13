/* The insights wizard's engine: a question in Hebrew -> what is asked (a "spec") -> the numbers and the answer sentence.
 * Pure (no DOM, no storage, no network, nothing leaves the device) and rule based: it works as window.Insights and as a Node module, so
 * the tests run this same file. It knows no family name and no merchant: the categories, payment methods and merchants it can recognise
 * come from the data it is given (`ctx`), the words it understands are generic Hebrew.
 *
 * spec = { measure: 'expense'|'income'|'balance'|'market', cat: [category ids], account: '' | id | '@card', text: '' (a merchant),
 *          from: 'YYYY-MM', to: 'YYYY-MM', view: 'months'|'years'|'category'|'account'|'merchant' }
 * ctx  = { today: 'YYYY-MM-DD', first: 'YYYY-MM' (first month with data), categories: [{id,name,type}], accounts: [{id,name,type,last4}],
 *          txns: [...] (only to recognise a merchant's name in a question), catName(id), accountName(id) } */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logic.js'));
  else root.Insights = factory(root.Finance);
})(typeof self !== 'undefined' ? self : this, function (F) {
  'use strict';

  // ------------------------------------------------------------------ text helpers
  /** The question as words: lower case, no quotes, punctuation and hyphens (the "ב-12" of Hebrew) as spaces. */
  function clean(text) {
    return F.norm(String(text || '').replace(/[-–—־,;:?!()[\]{}«»₪]/g, ' ')).replace(/\s+/g, ' ').trim();
  }
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** A regex for a Hebrew word or phrase: it must not sit inside a longer word or number (\b does not know Hebrew). */
  const rx = (src, flags) => new RegExp('(?<![א-ת\\d])(?:' + src + ')(?![א-ת\\d])', flags || '');
  const PRE = '[ובלמהכש]{0,2}';                                        // the letters Hebrew attaches to the front of a word
  const YEAR = '((?:19|20)\\d\\d)';

  const NUMW = {
    שני: 2, שתי: 2, שניים: 2, שתיים: 2, שלושה: 3, שלושת: 3, שלוש: 3, ארבעה: 4, ארבעת: 4, ארבע: 4, חמישה: 5, חמשת: 5, חמש: 5, שישה: 6, ששת: 6, שש: 6,
    שבעה: 7, שבעת: 7, שבע: 7, שמונה: 8, שמונת: 8, תשעה: 9, תשעת: 9, תשע: 9, עשרה: 10, עשרת: 10, עשר: 10, 'אחד עשר': 11, 'אחת עשרה': 11,
    'שנים עשר': 12, 'שנים עשרה': 12, 'שתים עשרה': 12, 'שתים עשר': 12,
  };
  const NUMRX = '(\\d{1,3}|' + Object.keys(NUMW).sort((a, b) => b.length - a.length).map(esc).join('|') + ')';
  const numOf = (s) => (/^\d+$/.test(s) ? +s : NUMW[s]);
  const MONTH_NAMES = { ינואר: 1, פברואר: 2, מרץ: 3, מרס: 3, אפריל: 4, מאי: 5, יוני: 6, יולי: 7, אוגוסט: 8, ספטמבר: 9, אוקטובר: 10, נובמבר: 11, דצמבר: 12 };
  const MONTHRX = '[ובלמה]?(' + Object.keys(MONTH_NAMES).join('|') + ')(?: ' + YEAR + ')?';
  const pad = (n) => (n < 10 ? '0' + n : '' + n);

  // ------------------------------------------------------------------ periods
  /** The months of a preset, from the current month. 'last12' ends with the current month (not over yet), 'full12' ends with the last full month. */
  const PRESETS = ['last3', 'last6', 'last12', 'last24', 'full12', 'month', 'prevmonth', 'ytd', 'prevyear', 'all'];
  function presetRange(key, ctx) {
    const today = ctx.today || F.todayStr(), cur = today.slice(0, 7), y = +cur.slice(0, 4);
    const last = (n) => ({ from: F.addMonths(cur, -(n - 1)), to: cur });
    switch (key) {
      case 'last3': return last(3);
      case 'last6': return last(6);
      case 'last12': return last(12);
      case 'last24': return last(24);
      case 'full12': return { from: F.addMonths(cur, -12), to: F.addMonths(cur, -1) };
      case 'month': return { from: cur, to: cur };
      case 'prevmonth': return { from: F.addMonths(cur, -1), to: F.addMonths(cur, -1) };
      case 'ytd': return { from: y + '-01', to: cur };
      case 'prevyear': return { from: (y - 1) + '-01', to: (y - 1) + '-12' };
      case 'all': return { from: ctx.first && ctx.first < cur ? ctx.first : cur, to: cur };
      default: return null;
    }
  }
  /** Which preset these months are, or 'custom'. */
  function rangeKey(spec, ctx) {
    for (const k of PRESETS) { const r = presetRange(k, ctx); if (r && r.from === spec.from && r.to === spec.to) return k; }
    return 'custom';
  }
  /** The period as words, ready to follow a verb: "ב-12 החודשים האחרונים", "באוקטובר 2025", "בשנת 2025", "בין מרץ 2025 לאוגוסט 2025". */
  function rangeWords(spec, ctx) {
    const k = rangeKey(spec, ctx), n = { last3: 3, last6: 6, last12: 12, last24: 24 }[k];
    if (n) return 'ב-' + n + ' החודשים האחרונים';
    if (k === 'full12') return 'ב-12 החודשים השלמים האחרונים';
    if (k === 'month') return 'החודש';
    if (k === 'prevmonth') return 'בחודש שעבר';
    if (k === 'ytd') return 'מתחילת השנה';
    if (k === 'prevyear') return 'בשנה שעברה';
    if (k === 'all') return 'בכל הזמן';
    if (spec.from === spec.to) return 'ב' + F.monthName(spec.from);
    if (spec.from.slice(5) === '01' && spec.to.slice(5) === '12' && spec.from.slice(0, 4) === spec.to.slice(0, 4)) return 'בשנת ' + spec.from.slice(0, 4);
    return 'בין ' + F.monthName(spec.from) + ' ל' + F.monthName(spec.to);
  }
  const rangeDates = (spec) => (spec.from === spec.to ? F.monthName(spec.from, true) : F.monthName(spec.from, true) + ' עד ' + F.monthName(spec.to, true));

  // ------------------------------------------------------------------ the words that name a category
  // Synonyms by category id (generic words; a category the data does not have is skipped). The categories' own names are added from the data.
  const SYN = {
    food: ['אוכל', 'סופר', 'סופרמרקט', 'סופרים', 'מכולת', 'מצרכים', 'קניות מזון', 'קניות אוכל', 'מזון', 'שוק'],
    dining: ['מסעדה', 'מסעדות', 'בית קפה', 'בתי קפה', 'קפה', 'אוכל בחוץ', 'משלוחים', 'משלוח אוכל'],
    health: ['בריאות', 'רפואה', 'רופא', 'רופאים', 'תרופות', 'תרופה', 'בית מרקחת', 'קופת חולים', 'שיניים', 'רופא שיניים', 'משקפיים', 'אופטיקה'],
    energy: ['דלק', 'בנזין', 'סולר', 'חשמל', 'גז'],
    car: ['רכב', 'רכבים', 'תחבורה', 'תחבורה ציבורית', 'חניה', 'מוסך', 'טסט', 'רכבת', 'אוטובוס', 'מונית', 'מוניות'],
    telecom: ['טלפון', 'סלולר', 'סלולרי', 'אינטרנט', 'תקשורת', 'כבלים', 'טלוויזיה'],
    home: ['תחזוקה', 'שיפוץ', 'שיפוצים', 'ריהוט', 'רהיטים', 'כלי בית', 'גינה', 'אינסטלטור', 'חשמלאי'],
    electronics: ['מחשב', 'מחשבים', 'אלקטרוניקה', 'מוצרי חשמל', 'מכשירי חשמל'],
    shopping: ['ביגוד', 'בגדים', 'הלבשה', 'נעליים', 'קניות', 'אופנה'],
    education: ['חינוך', 'לימודים', 'לימוד', 'שכר לימוד', 'קורסים', 'קורס', 'חוגים', 'חוג', 'בית ספר', 'אוניברסיטה', 'מכללה', 'צהרון'],
    insurance: ['ביטוח', 'ביטוחים', 'פוליסה', 'ביטוח רכב', 'ביטוח דירה', 'ביטוח בריאות'],
    gov: ['ארנונה', 'עירייה', 'עיריה', 'ממשלה', 'אגרה', 'אגרות', 'קנס', 'קנסות', 'מס הכנסה', 'מסים', 'מיסים'],
    leisure: ['פנאי', 'בידור', 'ספורט', 'בילוי', 'בילויים', 'קולנוע', 'חדר כושר', 'כושר', 'תיאטרון', 'הופעות'],
    abroad: ['חול', 'חוץ לארץ', 'טיול', 'טיולים', 'טיסה', 'טיסות', 'מלון', 'מלונות', 'נופש', 'חופשה', 'חופשות'],
    events: ['אירועים', 'אירוע', 'מתנה', 'מתנות', 'חתונה', 'חתונות', 'יום הולדת', 'ימי הולדת', 'שמחות'],
    donations: ['תרומה', 'תרומות', 'צדקה', 'יהדות', 'מעשר'],
    subscriptions: ['מנוי', 'מנויים', 'סטרימינג', 'אפליקציות', 'שירותים דיגיטליים'],
    savings: ['חיסכון', 'חסכון', 'קרן השתלמות', 'קופת גמל', 'גמל'],
    'bank-fees': ['עמלות', 'עמלה', 'עמלות בנק', 'ריביות'],
    mortgage: ['משכנתא', 'משכנתה'],
    loans: ['הלוואה', 'הלוואות', 'החזר הלוואה', 'החזרי הלוואות'],
    cash: ['מזומן', 'משיכות', 'משיכה', 'כספומט', 'משיכות מזומן'],
    pets: ['חיות', 'חיית מחמד', 'כלב', 'כלבים', 'חתול', 'חתולים', 'וטרינר', 'חיות מחמד'],
    books: ['ספרים', 'דפוס', 'ספרייה'],
    'family-out': ['העברות למשפחה', 'העברה למשפחה'],
    'family-in': ['העברות ממשפחה', 'העברה ממשפחה', 'ממשפחה'],
    salary: ['משכורת', 'משכורות', 'שכר', 'שכר עבודה'],
    benefits: ['קצבה', 'קצבאות', 'ביטוח לאומי', 'גמלה', 'קצבת ילדים'],
    'side-income': ['הכנסות נוספות', 'הכנסה נוספת', 'עבודה צדדית', 'פרילנס'],
    'investments-in': ['דיבידנד', 'דיבידנדים'],
    'loan-in': ['הלוואה שהתקבלה', 'הלוואות שהתקבלו'],
    'refund-in': ['החזר', 'החזרים', 'זיכוי', 'זיכויים'],
    weapons: ['נשק', 'רישיון נשק', 'תחמושת'],
  };
  const NO_NAME_WORDS = new Set(['ללא', 'סיווג', 'פירוט', 'כרטיסי', 'אשראי', 'החזר', 'וריבית', 'שהתקבלה', 'אחרת', 'נוספות', 'משיכה', 'דיבידנד']);
  const NO_NAME_CATS = new Set(['credit-cards', 'uncategorized']);

  /** [{ phrase, cat, w, re }] longest phrase first: a synonym is worth 1, a word of the category's own name 0.6 (a name of one word 1). */
  function vocabulary(ctx) {
    const best = new Map();
    const add = (phrase, cat, w) => {
      phrase = clean(phrase);
      if (phrase.length < 2) return;
      const old = best.get(phrase);
      if (!old || old.w < w) best.set(phrase, { phrase, cat, w });
    };
    for (const c of ctx.categories || []) {
      if (NO_NAME_CATS.has(c.id)) continue;
      (SYN[c.id] || []).forEach((p) => add(p, c.id, 1));
      const name = clean(c.name.replace(/\(.*?\)/g, ' '));
      const words = name.split(' ').filter((w) => w.length >= 3 && !NO_NAME_WORDS.has(w) && !/^ו/.test(w) || w.length >= 4 && !NO_NAME_WORDS.has(w));
      if (words.length === 1) add(words[0], c.id, 1);
      else words.forEach((w) => add(w, c.id, 0.6));
      add(name, c.id, 1);
    }
    return [...best.values()].sort((a, b) => b.phrase.length - a.phrase.length || b.w - a.w)
      .map((e) => Object.assign(e, { re: rx(PRE + esc(e.phrase).replace(/ /g, ' ')) }));
  }

  const STOP = new Set(('כמה מה איזה איך מתי אם או גם רק כל כולם כולן את של על עם עד בין זה זאת הזה הזאת הזו זו אני אנחנו אנו לנו שלנו שלי לי עבור אצל ' +
    'בבקשה תן תני תראה תראי הצג הצגה הצגת גרף גרפים בגרף גרפית שיתן ושיתן שתן שתראה תשובה התשובה תשובות עוד אפשר רוצה רוצים הייתי היינו היה היו ' +
    'סך הכל סהכ בסך ו ב ל מ ה כ ש יש אין לא כן ממוצע בממוצע אחרונים האחרונים אחרונות האחרונות האחרון אחרונה סכום הסכום סכומים פירוט נתונים ' +
    'בחודשים חודשים החודשים השנים שנים שנה בשנה השנה מ-').split(' '));

  // ------------------------------------------------------------------ the question -> a spec
  /**
   * Reads a question. Returns { spec, notes, ignored, chart, understood }: `chart` is true when a chart was asked for in words, `understood` false when nothing in it meant anything; `notes` say what was assumed because the question did not say (the period, the
   * kind), `ignored` are words that meant nothing to it (shown to the person, never silently dropped). It never throws on odd text.
   */
  function parse(text, ctx) {
    const today = ctx.today || F.todayStr(), cur = today.slice(0, 7), curY = +cur.slice(0, 4), curM = +cur.slice(5, 7);
    let rest = ' ' + clean(text) + ' ';
    const take = (re) => {
      const m = re.exec(rest);
      if (!m) return null;
      rest = rest.slice(0, m.index) + ' ' + rest.slice(m.index + m[0].length);
      return m;
    };
    const notes = [];
    const spec = { measure: '', cat: [], account: '', text: '', from: '', to: '', view: '' };

    // ---- how to show it
    let top = false;
    const chartAsked = !!take(rx(PRE + '(?:גרפים|גרף|תרשימים|תרשים|עוגה|עמודות)'));          // "בגרף", "תרשים": a chart was asked for (a ranking is otherwise answered in words)
    // ("לפי שנה" is a view; a plain "בשנה" is a period, read further down)
    if (take(rx('(?:לפי|בחלוקה ל|בחלוקה לפי) ?(?:שנים|שנה)|שנה אחר שנה|שנתי|שנתית|בין השנים|לאורך השנים|בכל שנה|כל שנה'))) spec.view = 'years';
    if (take(rx('(?:לפי|בחלוקה ל|בחלוקה לפי) ?חודשים|לפי חודש|בכל חודש|חודש חודש|מגמה|לאורך זמן|בחלוקה לחודשים'))) spec.view = spec.view || 'months';
    if (take(rx('(?:לפי|בחלוקה ל|בחלוקה לפי) ?קטגוריות|לפי קטגוריה|חלוקה לקטגוריות|פילוח|התפלגות|לפי נושאים|לפי נושא|על מה|במה'))) spec.view = spec.view || 'category';
    if (take(rx('(?:לפי|בחלוקה ל|בחלוקה לפי) ?(?:כרטיסים|כרטיס|אמצעי התשלום|אמצעי תשלום|חשבונות|חשבון)|באיזה כרטיס|באילו כרטיסים'))) spec.view = spec.view || 'account';
    if (take(rx('(?:לפי|בחלוקה ל|בחלוקה לפי) ?(?:בתי עסק|בית עסק|מקומות|מקום|ספקים|ספק|מקורות|מקור)|באיזה בית עסק|באיזה מקום|באילו בתי עסק|באילו מקומות|אצל מי|איפה'))) spec.view = spec.view || 'merchant';
    if (take(rx('הכי הרבה|הכי גבוה|הכי גבוהים|הכי גדול|הכי גדולה|הכי גדולות|הכי יקר|הכי יקרה|העיקריים|העיקריות'))) top = true;

    // ---- the period
    let range = null;
    const setRange = (from, to) => { range = { from, to }; };
    let m;
    if (take(rx('בכל הזמן|כל הזמן|בכל התקופה|מאז ומעולם|מאז ומתמיד|מתחילת הזמן|כל השנים|בכל השנים|מההתחלה|מתחילת המעקב'))) range = presetRange('all', ctx);
    else if ((m = take(rx('ב? ?' + NUMRX + ' (?:ה)?חודשים (?:ה)?(שלמים |מלאים )?(?:ה)?אחרונים')))) {
      const n = numOf(m[1]);
      if (n >= 1 && n <= 120) {
        const full = !!m[2];
        setRange(F.addMonths(cur, full ? -n : -(n - 1)), full ? F.addMonths(cur, -1) : cur);
      }
    } else if (take(rx('ב? ?(?:ה)?חצי (?:ה)?שנה (?:ה)?אחרונה'))) setRange(F.addMonths(cur, -5), cur);
    else if (take(rx('ב?(?:ה)?שנתיים (?:ה)?אחרונות'))) setRange(F.addMonths(cur, -23), cur);
    else if ((m = take(rx('ב? ?' + NUMRX + ' (?:ה)?שנים (?:ה)?אחרונות')))) { const n = numOf(m[1]); if (n >= 1 && n <= 20) setRange(F.addMonths(cur, -(12 * n - 1)), cur); }
    else if (take(rx('ב?(?:ה)?שנה (?:ה)?אחרונה'))) setRange(F.addMonths(cur, -11), cur);
    else if (take(rx('ב?(?:ה)?חודש (?:ה)?(?:שעבר|קודם|הקודם)'))) range = presetRange('prevmonth', ctx);
    else if (take(rx('ב?(?:ה)?שנה (?:ה)?(?:שעברה|קודמת|הקודמת)'))) range = presetRange('prevyear', ctx);
    else if (take(rx('(?:ב)?החודש(?: הזה| הנוכחי)?|בחודש הנוכחי|חודש נוכחי'))) range = presetRange('month', ctx);
    else if (take(rx('מתחילת השנה|ב?(?:ה)?שנה (?:ה)?(?:זו|הזו|הזאת|הנוכחית)|בשנה זו|השנה'))) range = presetRange('ytd', ctx);
    if (!range) {
      // months, with or without a year: "באוקטובר", "מינואר עד מרץ 2025", "בין יוני 2024 לאוגוסט 2025"
      const found = [];
      const re = new RegExp('(?<![א-ת\\d])' + MONTHRX + '(?![א-ת\\d])', 'g');
      let mm;
      while ((mm = re.exec(rest))) found.push({ at: mm.index, len: mm[0].length, mon: MONTH_NAMES[mm[1]], year: mm[2] ? +mm[2] : 0 });
      if (found.length) {
        for (const f of found.slice().reverse()) rest = rest.slice(0, f.at) + ' '.repeat(f.len) + rest.slice(f.at + f.len);
        const a = found[0], b = found[found.length - 1];
        // a month with no year is the latest one that is not in the future; the first of two goes with the second's year
        const latest = (mon) => (mon <= curM ? curY : curY - 1);
        let yb = b.year || latest(b.mon), ya = a.year || (found.length > 1 ? (a.mon <= b.mon ? yb : yb - 1) : yb);
        if (found.length === 1) { ya = yb; }
        const from = ya + '-' + pad(a.mon), to = yb + '-' + pad(b.mon);
        setRange(from <= to ? from : to, from <= to ? to : from);
      }
    }
    if (!range) {
      if ((m = take(rx('(?:מ|בין |משנת |משנה )' + YEAR + ' (?:עד|ל|ו|עד שנת|לשנת) ?' + YEAR)))) setRange(Math.min(+m[1], +m[2]) + '-01', Math.max(+m[1], +m[2]) + '-12');
      else if ((m = take(rx('(?:בשנת |שנת |ב ?)?' + YEAR)))) {
        let lo = +m[1], hi = +m[1], more;
        while ((more = take(rx('(?:ו ?|ובשנת |ושנת )?(?:בשנת |שנת |ב ?)?' + YEAR)))) { lo = Math.min(lo, +more[1]); hi = Math.max(hi, +more[1]); }
        setRange(lo + '-01', hi + '-12');
      }
    }
    if (range) {
      spec.from = range.from; spec.to = range.to > cur ? cur : range.to;
      if (spec.to < spec.from) spec.from = spec.to;
    } else if (spec.view === 'years') {
      const r = presetRange('all', ctx);
      spec.from = r.from; spec.to = r.to;
      notes.push('לא ציינת תקופה, אז לקחתי את כל התקופה');
    } else {
      const r = presetRange('last12', ctx);
      spec.from = r.from; spec.to = r.to;
      notes.push('לא ציינת תקופה, אז לקחתי את 12 החודשים האחרונים (כולל החודש הנוכחי, שעוד לא נגמר)');
    }

    // ---- what is measured
    const measures = [
      ['market', 'שוק ההון|רווחי הון|הפסדי הון|בורסה|מניות|ניירות ערך|ניע'],
      ['balance', 'מאזן|יתרה|חסכנו|נשאר לנו|נשאר|עודף|גירעון|גרעון|פלוס|מינוס'],
      ['income', 'הכנסות|הכנסה|הכנסנו|הרווחנו|הרוויחנו|קיבלנו|נכנס|נכנסו|הרווחתי|הרווחנו'],
      ['expense', 'הוצאות|הוצאה|הוצאנו|שילמנו|שילמתי|עלו|עלה|עלתה|בזבזנו|קנינו|עלות|יצא|יצאו|הוצאתי'],
    ];
    for (const [k, words] of measures) if (take(rx(PRE + '(?:' + words + ')'))) { spec.measure = spec.measure || k; }
    const said = !!spec.measure;                                                    // the question named the kind itself

    // ---- a payment method
    const accounts = ctx.accounts || [];
    let am;
    const stray = [];                                                                 // four digits that are no payment method
    while ((am = take(rx('(?:ב ?)?(?:כרטיס |בכרטיס |כרטיסים )?(\\d{4})')))) {
      const a = accounts.find((x) => (x.last4 && x.last4 === am[1]) || new RegExp('(^|\\D)' + am[1] + '(\\D|$)').test(x.name || ''));
      if (a) spec.account = a.id; else stray.push(am[1]);
    }
    if (take(rx('במזומן|בעוש|בבנק|בחשבון הבנק|בעובר ושב'))) spec.account = spec.account || (/(?:^| )במזומן/.test(' ' + clean(text)) ? 'cash' : 'bank');
    if (take(rx('בשיקים|בשיק'))) spec.account = spec.account || 'cheque';
    if (take(rx(PRE + '(?:כרטיסי אשראי|כרטיס אשראי|אשראי|כרטיסים|כרטיס)'))) spec.account = spec.account || '@card';

    // ---- a category
    const vocab = vocabulary(ctx);
    const where = [], orig = clean(text);                                         // the categories in the order the question names them
    for (const v of vocab) {
      const at = orig.search(v.re);
      let hit = false;
      while (take(v.re)) hit = true;
      if (hit && !where.some((x) => x.cat === v.cat)) where.push({ cat: v.cat, at });
    }
    const cats = where.sort((a, b) => a.at - b.at).map((x) => x.cat);
    spec.cat = cats;

    // ---- the kind, when the question did not say: an income category means income
    if (!spec.measure) {
      const types = cats.map((c) => ((ctx.categories || []).find((x) => x.id === c) || {}).type);
      if (types.length && types.every((t) => t === 'income')) spec.measure = 'income';
      else {
        spec.measure = 'expense';
        notes.push('לא ציינת אם מדובר בהוצאות או בהכנסות, אז חישבתי הוצאות');
      }
    }
    // a category of the other kind than the one asked is dropped, said out loud
    if (spec.measure === 'expense' || spec.measure === 'income') {
      const want = spec.measure;
      const wrong = spec.cat.filter((c) => { const k = (ctx.categories || []).find((x) => x.id === c); return k && k.type !== want; });
      if (wrong.length && wrong.length < spec.cat.length) { spec.cat = spec.cat.filter((c) => !wrong.includes(c)); notes.push('השמטתי קטגוריה מהסוג האחר: ' + wrong.map((c) => (ctx.catName ? ctx.catName(c) : c)).join(', ')); }
      else if (wrong.length && !said) { spec.measure = want === 'expense' ? 'income' : 'expense'; notes.push(want === 'expense' ? 'הקטגוריה היא של הכנסות, אז חישבתי הכנסות' : 'הקטגוריה היא של הוצאות, אז חישבתי הוצאות'); }
      else if (wrong.length) notes.push('הקטגוריה "' + wrong.map((c) => (ctx.catName ? ctx.catName(c) : c)).join(', ') + '" היא של ' + (want === 'expense' ? 'הכנסות, ולכן אין בה הוצאות. אפשר להחליף ל"הכנסות"' : 'הוצאות, ולכן אין בה הכנסות. אפשר להחליף ל"הוצאות"'));
    }

    // ---- the words left: a merchant the data knows, or nothing to do with anything
    const words = rest.split(' ').filter(Boolean);
    const ignored = stray.slice();
    const known = (w) => {
      const rows = ctx.txns || [];
      for (const t of rows) if (F.norm(t.description).includes(w)) return true;
      return false;
    };
    for (const w of words) {
      if (STOP.has(w) || w.length < 2 && !/^\d$/.test(w)) continue;
      if (/^\d+$/.test(w)) { ignored.push(w); continue; }
      const cand = [w];
      if (/^[ובלמהכש]/.test(w) && w.length > 3) cand.push(w.slice(1));
      if (/^[ובלמהכש]{2}/.test(w) && w.length > 4) cand.push(w.slice(2));
      const hit = !spec.text && w.length >= 3 && cand.find((c) => c.length >= 3 && known(c));
      if (hit) spec.text = hit; else if (STOP.has(w.replace(/^[ובלמהכש]/, ''))) continue; else ignored.push(w);
    }

    // ---- the view
    const understood = !!(said || range || spec.cat.length || spec.text || spec.account || spec.view || top);       // false: not one word of it meant anything
    if (!spec.view) spec.view = top ? (spec.cat.length === 1 || spec.text ? 'merchant' : 'category') : 'months';
    if ((spec.measure === 'balance' || spec.measure === 'market') && !/^(months|years)$/.test(spec.view)) spec.view = 'months';
    return { spec, notes, ignored, chart: chartAsked, understood };
  }

  // ------------------------------------------------------------------ the numbers
  /** The rows a spec asks for, and the rest of what the answer needs. */
  function run(spec, txns, ctx) {
    const today = ctx.today || F.todayStr(), cur = today.slice(0, 7);
    const typeOf = (id) => ((ctx.accounts || []).find((a) => a.id === id) || {}).type;
    const from = spec.from, to = spec.to > cur ? cur : spec.to;
    const periods = from > to ? [] : F.periodsBetween(from, to);
    const cats = new Set([].concat(spec.cat || []));
    const text = F.norm(spec.text || '');
    const money = spec.measure === 'expense' || spec.measure === 'income';
    const acctOk = (t) => !spec.account || (spec.account === '@card' ? typeOf(t.account) === 'card' : t.account === spec.account);
    const pass = (t) => (!cats.size || cats.has(t.category)) && acctOk(t) && (!text || F.norm(t.description + ' ' + (t.payee || '')).includes(text));
    const filtered = money && !!(cats.size || spec.account || text);
    const res = { spec, from, to, periods, filtered, ignoredFilters: !money && !!(cats.size || spec.account || text) };

    // per month
    const per = new Map(periods.map((p) => [p, 0]));
    const rows = [];
    if (spec.measure === 'market') {
      const mk = F.marketMonths(txns);
      for (const p of periods) per.set(p, mk[p] ? mk[p].net : 0);
    } else if (spec.measure === 'balance') {
      for (const t of txns) {
        if (!F.counted(t) || t.period < from || t.period > to) continue;
        per.set(t.period, per.get(t.period) + (t.type === 'income' ? 1 : -1) * +t.amount);
      }
    } else {
      for (const t of txns) {
        if (!F.counted(t) || t.type !== spec.measure || t.period < from || t.period > to || !pass(t)) continue;
        per.set(t.period, per.get(t.period) + +t.amount);
        rows.push(t);
      }
    }
    res.rows = rows;
    res.count = rows.length;

    // the bars: a month each, or a year each
    if (spec.view === 'years') {
      const years = [...new Set(periods.map((p) => p.slice(0, 4)))];
      res.keys = years;
      res.labels = years.slice();
      res.titles = years.map((y) => 'שנת ' + y + (y === cur.slice(0, 4) ? ' (עד היום)' : ''));
      res.values = years.map((y) => F.round2(periods.filter((p) => p.startsWith(y)).reduce((s, p) => s + per.get(p), 0)));
      res.bucket = 'year';
    } else {
      res.keys = periods.slice();
      res.labels = periods.map((p) => F.monthName(p, true));
      res.titles = periods.map((p) => F.monthName(p));
      res.values = periods.map((p) => F.round2(per.get(p)));
      res.bucket = 'month';
    }
    res.total = F.round2(res.values.reduce((s, v) => s + v, 0));

    // the months that are over say what a month usually is; the current one is still going
    const complete = periods.filter((p) => p < cur);
    res.partialCurrent = periods.includes(cur);
    res.avgMonths = complete.length;
    res.avg = complete.length ? F.round2(complete.reduce((s, p) => s + per.get(p), 0) / complete.length) : null;
    const withData = complete.filter((p) => per.get(p) !== 0);
    const best = (cmp) => withData.reduce((m, p) => (m == null || cmp(per.get(p), per.get(m)) ? p : m), null);
    const hi = best((a, b) => a > b), lo = best((a, b) => a < b);
    res.peak = hi ? { period: hi, value: F.round2(per.get(hi)) } : null;
    res.low = lo && lo !== hi ? { period: lo, value: F.round2(per.get(lo)) } : null;

    // a split of the rows: by category, payment method or merchant
    res.groups = [];
    // (a card's monthly total is no merchant: it is named as what is missing, not ranked)
    const groupRows = spec.view === 'merchant' && spec.measure === 'expense' && !cats.has('credit-cards') ? rows.filter((t) => t.category !== 'credit-cards') : rows;
    if (money && /^(category|account|merchant)$/.test(spec.view)) res.groups = group(groupRows, spec.view, ctx);
    // a card's monthly total has no detail: it is in the answer of a question about a category or a merchant only as a warning
    res.undetailed = 0;
    if (money && spec.measure === 'expense' && (filtered || spec.view === 'category' || spec.view === 'merchant') && !cats.has('credit-cards') && !text) {
      for (const t of txns) {
        if (F.counted(t) && t.type === 'expense' && t.category === 'credit-cards' && t.period >= from && t.period <= to && acctOk(t)) res.undetailed += +t.amount;
      }
      res.undetailed = F.round2(res.undetailed);
    }
    return res;
  }

  /** Rows as [{ key, label, total, count }], largest first. */
  function group(rows, dim, ctx) {
    const m = new Map(), mk = dim === 'merchant' ? F.merchantKeyer(rows) : null;
    for (const t of rows) {
      const k = dim === 'category' ? t.category : dim === 'account' ? t.account : mk ? mk(t) : F.norm(t.description) || '(ללא תיאור)';
      const e = m.get(k) || { key: k, label: dim === 'category' ? (ctx.catName ? ctx.catName(k) : k) : dim === 'account' ? (ctx.accountName ? ctx.accountName(k) : k) : (t.description || '(ללא תיאור)'), total: 0, count: 0 };
      e.total += +t.amount; e.count++;
      if (mk && (t.description || '').length > e.label.length) e.label = t.description;
      m.set(k, e);
    }
    return [...m.values()].map((e) => Object.assign(e, { total: F.round2(e.total) })).filter((e) => e.total !== 0).sort((a, b) => b.total - a.total);
  }

  /** One month of an answer day by day (the drill-down of the chart): the value of every day column (Finance.dayAxis: the day of a row is its
   * date), the total of the month and the rows of the month. For a balance a day is income less expenses, for the stock market gains less losses and tax. */
  function daysOf(res, txns, period) {
    const spec = res.spec;
    let pairs;
    if (spec.measure === 'expense' || spec.measure === 'income') pairs = res.rows.filter((t) => t.period === period).map((t) => [t, +t.amount]);
    else if (spec.measure === 'balance') pairs = txns.filter((t) => F.counted(t) && t.period === period).map((t) => [t, (t.type === 'income' ? 1 : -1) * +t.amount]);
    else pairs = txns.filter((t) => t.account === 'securities' && F.counted(t) && t.period === period).map((t) => [t, (t.category === 'capital-gains' ? 1 : -1) * +t.amount]);
    const unit = typeof window !== 'undefined' && window.UI && window.UI.pref('dayUnit') === 'week' ? 'week' : 'day';
    const axis = F.dayAxis(period, pairs.map(([t]) => t.date), unit);
    const idx = new Map(axis.keys.map((k, i) => [k, i]));
    const values = axis.keys.map(() => 0);
    for (const [t, v] of pairs) values[idx.get(axis.bucketOf(t.date))] += v;
    return { period, axis, keys: axis.keys, values: values.map(F.round2), total: F.round2(values.reduce((a, b) => a + b, 0)), rows: pairs.map(([t]) => t) };
  }

  // ------------------------------------------------------------------ the words of the answer
  const KIND = { expense: 'הוצאות', income: 'הכנסות', balance: 'מאזן (הכנסות פחות הוצאות)', market: 'שוק ההון (אחרי מס)' };
  /** What is counted, as words after the verb: "על מזון ובריאות בכרטיס 1234 אצל "שם"". */
  function scopeWords(spec, ctx) {
    const parts = [];
    const name = (c) => (ctx.catName ? ctx.catName(c) : c);
    if (spec.cat && spec.cat.length) parts.push((spec.measure === 'income' ? 'מ' : 'על ') + spec.cat.map(name).join(' ו'));
    if (spec.account) parts.push(spec.account === '@card' ? 'בכרטיסי אשראי' : 'ב' + (ctx.accountName ? ctx.accountName(spec.account) : spec.account));
    if (spec.text) parts.push('אצל "' + spec.text + '"');
    return parts.join(' ');
  }
  /** The answer in one sentence, e.g. 'הוצאנו 38,420 ₪ על מזון ב-12 החודשים האחרונים (נוב׳ 25 – נוב׳ 26).' */
  function sentence(res, ctx) {
    const spec = res.spec, amt = (v) => F.fmtMoney(v, { dec: 0 });
    const when = rangeWords(spec, ctx) + (rangeKey(spec, ctx) === 'custom' ? '' : ' (' + rangeDates(res) + ')');
    const scope = scopeWords(spec, ctx);
    if (spec.measure === 'balance') return (res.total >= 0 ? 'נשארו לנו ' + amt(res.total) + ' (עודף)' : 'היה גירעון של ' + amt(-res.total)) + ' ' + when + '.';
    if (spec.measure === 'market') return 'שוק ההון, נטו אחרי מס: ' + (res.total >= 0 ? 'רווח של ' + amt(res.total) : 'הפסד של ' + amt(-res.total)) + ' ' + when + '.';
    return (spec.measure === 'income' ? 'הכנסנו ' : 'הוצאנו ') + amt(res.total) + (scope ? ' ' + scope : '') + ' ' + when + '.';
  }
  // ------------------------------------------------------------------ the answer as a written reply
  /** A reply in words, the way a person would give it: { paras: [text with **bold** marks], chart: '' | 'columns' | 'split' }.
   *  A ranking ("what did we spend the most on") is answered in words, with no chart unless one was asked for; a number over time gets
   *  its columns. What was assumed (`notes`) and what meant nothing (`ignored`) are part of the reply, never hidden.
   *  o = { notes, ignored, understood, chart } as parse() gave them. */
  function answer(res, ctx, o) {
    o = o || {};
    const spec = res.spec, amt = (v) => F.fmtMoney(v, { dec: 0 }), b = (t) => '**' + t + '**';
    const sgn = (v) => (v > 0 ? '+' : '') + amt(v);
    const money = spec.measure === 'expense' || spec.measure === 'income';
    const verb = spec.measure === 'income' ? 'הכנסתם' : 'הוצאתם';
    const long = (p) => F.monthName(p);
    const dates = res.from === res.to ? long(res.from) : long(res.from) + ' עד ' + long(res.to);
    const when = rangeWords(spec, ctx) + (rangeKey(spec, ctx) === 'custom' ? '' : ' (' + dates + ')');
    const scope = scopeWords(spec, ctx);
    const join = (items) => (items.length <= 1 ? items.join('') : items.slice(0, -1).join(', ') + ' ו' + items[items.length - 1]);
    const paras = [];
    const tail = () => {
      (o.notes || []).forEach((n) => paras.push('הערה: ' + n + '.'));
      if ((o.ignored || []).length) paras.push('לא התייחסתי למילים: ' + o.ignored.map(b).join(', ') + '.');
    };
    if (o.understood === false) {
      const ex = examples(ctx).slice(0, 3).map(b);
      return { paras: ['לא הצלחתי להבין את השאלה. אפשר לנסות למשל: ' + join(ex) + '.'], chart: '' };
    }
    if (money && !res.count) {
      paras.push('לא מצאתי ' + (spec.measure === 'income' ? 'הכנסות' : 'הוצאות') + (scope ? ' ' + scope : '') + ' ' + when + '.', 'אפשר לנסות תקופה אחרת, או לנסח את השאלה אחרת.');
      tail();
      return { paras, chart: '' };
    }

    // ---- a ranking: what, where or in what way the most
    if (money && /^(category|account|merchant)$/.test(spec.view)) {
      const hidden = spec.view === 'category' ? res.groups.find((g) => g.key === 'credit-cards' && g.total > 0) : null;     // cards that have no detail say nothing about "what"
      const ranked = res.groups.filter((g) => g.total > 0 && g !== hidden);
      if (!ranked.length) {
        paras.push('לא מצאתי ' + (spec.measure === 'income' ? 'הכנסות' : 'הוצאות') + (scope ? ' ' + scope : '') + ' ' + when + ' שאפשר לחלק.');
        if (hidden) paras.push('כל הסכום, ' + b(amt(hidden.total)) + ', הוא של כרטיסי אשראי שרשומים כסכום חודשי בלבד, בלי פירוט.');
        tail();
        return { paras, chart: '' };
      }
      const g0 = ranked[0], pct = (v) => (res.total ? Math.round((v / res.total) * 100) : 0);
      const prep = spec.view === 'category' ? (spec.measure === 'income' ? 'מ' : 'על ') : spec.view === 'account' ? 'ב' : (spec.measure === 'income' ? 'מ' : 'אצל ');
      paras.push(when + ' ' + verb + ' ' + b(amt(res.total)) + (scope ? ' ' + scope : '') + ' בסך הכול, והכי הרבה ' + prep + b(g0.label) + ': ' + b(amt(g0.total)) + ' (' + pct(g0.total) + '%).');
      const next = ranked.slice(1, 4);
      if (next.length) paras.push('אחרי זה: ' + join(next.map((g) => b(g.label) + ' (' + b(amt(g.total)) + ')')) + '.');
      const nodetail = hidden ? hidden.total : res.undetailed;
      if (nodetail > 0) paras.push('בנוסף, ' + b(amt(nodetail)) + ' של כרטיסי אשראי שרשומים כסכום חודשי בלבד, בלי פירוט, ולכן לא ידוע ' + (spec.view === 'merchant' ? 'אצל מי' : 'על מה') + ' הם הוצאו.');
      tail();
      return { paras, chart: o.chart ? 'split' : '' };
    }

    // ---- a number over time
    if (spec.measure === 'balance') paras.push(res.total >= 0 ? when + ' נשארו לכם ' + b(amt(res.total)) + ' (עודף).' : when + ' היה גירעון של ' + b(amt(-res.total)) + '.');
    else if (spec.measure === 'market') paras.push(when + ' שוק ההון (נטו, אחרי מס) הניב ' + (res.total >= 0 ? 'רווח של ' : 'הפסד של ') + b(amt(Math.abs(res.total))) + '.');
    else paras.push(when + ' ' + verb + ' ' + b(amt(res.total)) + (scope ? ' ' + scope : '') + '.');
    const signed = spec.measure === 'balance' || spec.measure === 'market';
    const val = (v) => (signed ? sgn(v) : amt(v));
    if (res.bucket === 'month' && res.avg != null && res.avgMonths >= 2 && res.periods.length > 1) {
      paras.push('בממוצע זה ' + b(val(res.avg)) + ' לחודש' + (res.partialCurrent ? ' (לפי ' + res.avgMonths + ' חודשים שלמים, כי החודש הנוכחי עוד לא נגמר)' : '') + '.');
    }
    if (res.bucket === 'month' && res.peak && res.low) {
      paras.push('החודש ה' + (spec.measure === 'balance' ? 'טוב' : 'גבוה') + ' ביותר היה ' + b(long(res.peak.period)) + ' (' + b(val(res.peak.value)) + ') וה' + (spec.measure === 'balance' ? 'חלש' : 'נמוך') + ' ביותר ' + b(long(res.low.period)) + ' (' + b(val(res.low.value)) + ').');
    } else if (res.bucket === 'year' && res.keys.length >= 2) {
      const cur = (ctx.today || F.todayStr()).slice(0, 4);
      const done = res.keys.map((k, i) => i).filter((i) => res.keys[i] !== cur);              // the year in progress is not compared with the whole ones
      if (done.length >= 2) {
        const hi = done.reduce((m, i) => (res.values[i] > res.values[m] ? i : m), done[0]), lo = done.reduce((m, i) => (res.values[i] < res.values[m] ? i : m), done[0]);
        if (hi !== lo) paras.push('השנה ה' + (spec.measure === 'balance' ? 'טובה' : 'גבוהה') + ' ביותר הייתה ' + b(res.labels[hi]) + ' (' + b(val(res.values[hi])) + ') וה' + (spec.measure === 'balance' ? 'חלשה' : 'נמוכה') + ' ביותר ' + b(res.labels[lo]) + ' (' + b(val(res.values[lo])) + ').');
      }
    }
    if (money && !(spec.cat || []).length && !spec.text) {
      const top = group(res.rows, 'category', ctx).filter((g) => g.key !== 'credit-cards' && g.total > 0)[0];
      if (top && res.total) paras.push('הקטגוריה הגדולה ביותר: ' + b(top.label) + ' (' + b(amt(top.total)) + ', ' + Math.round((top.total / res.total) * 100) + '%).');
    }
    if (res.undetailed > 0) paras.push('שימו לב: בתקופה הזאת יש גם ' + b(amt(res.undetailed)) + ' של כרטיסי אשראי שרשומים כסכום חודשי בלבד, בלי פירוט, ולכן הם לא נכללים כאן. ייתכן שהסכום האמיתי גבוה יותר.');
    if (res.ignoredFilters) paras.push('המאזן ושוק ההון מחושבים על הכול, בלי סינון לפי קטגוריה, אמצעי תשלום או בית עסק.');
    tail();
    return { paras, chart: res.keys.length >= 2 ? 'columns' : '' };
  }

  /** Questions to pick from, in groups, from the categories this data has. */
  function exampleGroups(ctx) {
    const has = (id) => (ctx.categories || []).some((c) => c.id === id);
    const name = (id) => (ctx.catName ? ctx.catName(id) : id);
    const spend = ['על מה הוצאנו הכי הרבה בחצי השנה האחרונה', 'כמה הוצאנו ב-12 החודשים האחרונים'];
    if (has('food')) spend.push('כמה הוצאנו על ' + name('food') + ' ב-12 החודשים האחרונים');
    if (has('health')) spend.push('הוצאות על ' + name('health') + ' בכל הזמן');
    spend.push('הוצאות לפי חודש מתחילת השנה', 'הוצאות לפי כרטיס בשנה שעברה', 'אצל מי הוצאנו הכי הרבה השנה');
    const groups = [{ title: 'הוצאות', items: spend },
      { title: 'הכנסות', items: ['כמה הכנסנו ב-6 החודשים האחרונים', 'הכנסות לפי חודש מתחילת השנה', 'הכנסות לפי מקור בשנה שעברה'] },
      { title: 'מאזן', items: ['מה המאזן ב-6 החודשים האחרונים', 'מאזן לפי שנה'] }];
    if (ctx.hasMarket) groups.push({ title: 'שוק ההון', items: ['שוק ההון לפי שנה'] });
    return groups;
  }
  /** The same questions in one list. */
  function examples(ctx) { return exampleGroups(ctx).reduce((all, g) => all.concat(g.items), []); }

  return { parse, run, daysOf, group, sentence, answer, scopeWords, rangeWords, rangeDates, rangeKey, presetRange, PRESETS, KIND, examples, exampleGroups, clean, vocabulary };
});
