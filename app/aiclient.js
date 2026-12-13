/* The AI behind the insights tab (window.AiClient, also a Node module for the tests). Function calling straight from the device, with one
 * of several providers (Gemini, Claude, Groq, OpenAI; PROVIDERS): the question goes out with the list of tools, the AI answers with a
 * request for a tool, the tool runs HERE on the data of this device (app/aitools.js) and only its small result goes back. The keys live
 * in this device's localStorage (never synced, never in the log). Free tier of Google and Groq: the content may be used by them; the
 * settings card says so. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./aitools.js'));
  else root.AiClient = factory(root.AiTools);
}(typeof self !== 'undefined' ? self : this, function (T) {
  'use strict';
  const KEY = 'finance.ai.v1';
  const MAX_ROUNDS = 6;
  const BUSY = [500, 502, 503, 504, 529];
  const PAUSES = [3000, 8000, 15000];                                 // between passes over the models when none answered
  const MAX_PASSES = 40;                                              // about ten minutes of trying, then it stops and the person can press retry
  const MAX_STATE = 60000;                                            // a conversation longer than this (in characters) starts afresh
  const TIMEOUT_MS = 45000;                                           // a request that has not answered by then is given up
  const LTR = (t) => '⁦' + t + '⁩';                         // a model name inside Hebrew keeps its own direction

  // ---------------------------------------------------------------- the tools (written once, in the shape of Gemini; the other providers convert)
  const S = (type, description, extra) => ({ type, description, ...(extra || {}) });
  const FILTERS = {
    from: S('STRING', 'first accounting month, YYYY-MM'), to: S('STRING', 'last accounting month, YYYY-MM'),
    category: S('STRING', 'category id, or several separated by commas (see overview)'), account: S('STRING', 'payment method id (see overview)'),
    text: S('STRING', 'part of the merchant name or description, for example the name of a fuel station chain'),
  };
  /** The declarations of the tools; search_transactions (single rows) is offered only when the owner allowed it. */
  function declarations(individual) {
    const d = [
      { name: 'overview', description: 'Start here: the date range, the category and payment-method ids and notes on how amounts are counted.', parameters: { type: 'OBJECT', properties: {} } },
      { name: 'summarize', description: 'Totals of expenses or income grouped by month, year, category, payment method or merchant, with the average per month that has data. Use text to follow one merchant or a kind of merchant.',
        parameters: { type: 'OBJECT', properties: { ...FILTERS, type: S('STRING', 'expense (default) or income', { enum: ['expense', 'income'] }), group_by: S('STRING', 'month (default), year, category, account or merchant', { enum: ['month', 'year', 'category', 'account', 'merchant'] }), limit: S('INTEGER', 'at most this many groups') } } },
    ];
    if (individual) d.push({ name: 'search_transactions', description: 'Individual transactions, newest first, with their total: date, amount, category, payment method, description.',
      parameters: { type: 'OBJECT', properties: { ...FILTERS, type: S('STRING', 'expense or income', { enum: ['expense', 'income'] }), min_amount: S('NUMBER', 'smallest amount'), max_amount: S('NUMBER', 'largest amount'), limit: S('INTEGER', 'default 40') } } });
    return d;
  }
  const lowerTypes = (x) => (Array.isArray(x) ? x.map(lowerTypes) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'type' && typeof v === 'string' ? v.toLowerCase() : lowerTypes(v)])) : x);
  const SYSTEM = 'את/ה עוזר/ת של אפליקציית הכנסות והוצאות של משפחה. ענו בעברית, בקצרה ובמשפטים רגילים, וכתבו סכומים בשקלים. כדי לענות השתמשו בכלים: התחילו ב-overview אם אינכם בטוחים בקטגוריות או בטווח התאריכים, ואל תנחשו מספרים. אם אין נתונים לשאלה, אמרו זאת. אל תוסיפו עצות פיננסיות שלא התבקשו. דלק אין לו קטגוריה משלו: הוא בתוך "דלק, חשמל וגז" (energy) ביחד עם חשמל, ולכן מחפשים אותו לפי שם בית העסק (תחנות דלק). חודשים הם חודשי חשבונאות.';

  function runTool(book, name, args, individual) {
    if (name === 'overview') return T.overview(book);
    if (name === 'summarize') return T.summarize(book, args || {});
    if (name === 'search_transactions' && individual) return T.search(book, { ...(args || {}), limit: Math.min((args && args.limit) || 40, 60) });
    throw new Error('unknown tool ' + name);
  }

  // ---------------------------------------------------------------- what the screen is told
  function say(o, text) { try { if (o && o.onStatus) o.onStatus(text); } catch (e) { /* the screen is gone */ } }
  const GROUPS = { month: 'לפי חודש', year: 'לפי שנה', category: 'לפי קטגוריה', account: 'לפי אמצעי תשלום', merchant: 'לפי בית עסק' };
  function describe(name, a) {
    a = a || {};
    const bit = a.text ? ' · ' + a.text : '';
    if (name === 'summarize') return 'סיכום ' + (GROUPS[a.group_by || 'month'] || '') + bit;
    if (name === 'search_transactions') return 'חיפוש תנועות' + bit;
    return 'סקירה של הנתונים';
  }

  // ---------------------------------------------------------------- the providers
  const modelIdsOf = (list) => list.map((m) => String(m.id || m.name || '').replace(/^models\//, '')).filter(Boolean);
  const verOf = (n) => (/(\d+(?:\.\d+)?)/.exec(n) || [0, 0])[1] * 1;
  const OPENAI_STYLE = (base, auth) => ({
    format: 'openai',
    url: () => base + '/chat/completions',
    headers: (key) => ({ 'content-type': 'application/json', authorization: 'Bearer ' + key, ...(auth || {}) }),
    listUrl: base + '/models',
  });
  const PROVIDERS = {
    gemini: {
      label: 'Gemini', format: 'gemini', free: true, keyUrl: 'https://aistudio.google.com/apikey', keyHint: 'AIzaxxxxxxxx',
      models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
      url: (model) => 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
      headers: (key) => ({ 'content-type': 'application/json', 'x-goog-api-key': key }),
      listUrl: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
      pick: (list) => list.filter((m) => /gemini-[\d.]+-flash/.test(m.name) && !/(lite|image|tts|live|audio|thinking|exp|preview|latest|\d{3}$)/.test(m.name) && (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => m.name.replace(/^models\//, '')).sort((a, b) => verOf(b) - verOf(a)),
    },
    claude: {
      label: 'Claude', format: 'claude', free: false, keyUrl: 'https://console.anthropic.com/settings/keys', keyHint: 'sk-ant-xxxxxxxx',
      models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
      url: () => 'https://api.anthropic.com/v1/messages',
      headers: (key) => ({ 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }),
      listUrl: 'https://api.anthropic.com/v1/models',
      pick: (list) => modelIdsOf(list).filter((id) => /haiku|sonnet/.test(id)).sort((a, b) => (/haiku/.test(b) ? 1 : 0) - (/haiku/.test(a) ? 1 : 0) || verOf(b) - verOf(a)),
    },
    groq: {
      label: 'Groq', format: 'openai', free: true, keyUrl: 'https://console.groq.com/keys', keyHint: 'gsk_xxxxxxxx',
      models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3-32b'],
      ...OPENAI_STYLE('https://api.groq.com/openai/v1'),
      pick: (list) => modelIdsOf(list).filter((id) => /gpt-oss|qwen|llama/.test(id) && !/(guard|whisper|tts|vision|safeguard)/.test(id)).sort((a, b) => verOf(b) - verOf(a)),
    },
    openai: {
      label: 'ChatGPT', format: 'openai', free: false, keyUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-xxxxxxxx',
      models: ['gpt-5-mini', 'gpt-4.1-mini', 'gpt-4o-mini'],
      ...OPENAI_STYLE('https://api.openai.com/v1'),
      pick: (list) => modelIdsOf(list).filter((id) => /^gpt-[\d.]+-mini$/.test(id)).sort((a, b) => verOf(b) - verOf(a)),
    },
  };
  const PROVIDER_IDS = Object.keys(PROVIDERS);

  /** One request body, and the reading of the answer, per format. `state` is the conversation in that provider's own shape. */
  const FORMATS = {
    gemini: {
      start: (q, tools) => ({ contents: [{ role: 'user', parts: [{ text: q }] }], tools: [{ functionDeclarations: tools }] }),
      body: (st, model) => ({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: st.contents, tools: st.tools, generationConfig: { temperature: 0.2 } }),
      read: (data) => {
        const parts = (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
        return { text: parts.map((p) => p.text || '').join('').trim(), calls: parts.filter((p) => p.functionCall).map((p) => ({ id: p.functionCall.name, name: p.functionCall.name, args: p.functionCall.args })), turn: parts };
      },
      add: (st, r, results) => { st.contents.push({ role: 'model', parts: r.turn }, { role: 'user', parts: results.map((x) => ({ functionResponse: { name: x.name, response: x.response } })) }); },
      user: (st, q) => { st.contents.push({ role: 'user', parts: [{ text: q }] }); },
      final: (st, r) => { st.contents.push({ role: 'model', parts: r.turn }); },
    },
    claude: {
      start: (q, tools) => ({ messages: [{ role: 'user', content: q }], tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: lowerTypes(t.parameters) })) }),
      body: (st, model) => ({ model, max_tokens: 1500, system: SYSTEM, messages: st.messages, tools: st.tools }),
      read: (data) => {
        const blocks = (data && data.content) || [];
        return { text: blocks.filter((b) => b.type === 'text').map((b) => b.text).join('').trim(), calls: blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input })), turn: blocks };
      },
      add: (st, r, results) => { st.messages.push({ role: 'assistant', content: r.turn }, { role: 'user', content: results.map((x) => ({ type: 'tool_result', tool_use_id: x.id, content: JSON.stringify(x.response) })) }); },
      user: (st, q) => { st.messages.push({ role: 'user', content: q }); },
      final: (st, r) => { st.messages.push({ role: 'assistant', content: r.turn }); },
    },
    openai: {
      start: (q, tools) => ({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: q }], tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: lowerTypes(t.parameters) } })) }),
      body: (st, model) => ({ model, messages: st.messages, tools: st.tools, tool_choice: 'auto' }),
      read: (data) => {
        const m = (data && data.choices && data.choices[0] && data.choices[0].message) || {};
        const calls = (m.tool_calls || []).map((c) => { let args = {}; try { args = JSON.parse((c.function && c.function.arguments) || '{}'); } catch (e) { /* bad arguments: the tool gets none */ } return { id: c.id, name: c.function && c.function.name, args }; });
        return { text: String(m.content || '').trim(), calls, turn: m };
      },
      add: (st, r, results) => { st.messages.push(r.turn); for (const x of results) st.messages.push({ role: 'tool', tool_call_id: x.id, content: JSON.stringify(x.response) }); },
      user: (st, q) => { st.messages.push({ role: 'user', content: q }); },
      final: (st, r) => { st.messages.push(r.turn); },
    },
  };

  // ---------------------------------------------------------------- the settings kept on the device
  function store(storage) {
    const st = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    const read = () => { try { return JSON.parse(st.getItem(KEY)) || {}; } catch (e) { return {}; } };
    const write = (o) => { try { st.setItem(KEY, JSON.stringify(o)); } catch (e) { /* private mode */ } };
    const keysOf = (o) => ({ ...(o.key ? { gemini: o.key } : {}), ...(o.keys || {}) });          // an older version kept one Gemini key as `key`
    const provOf = (o) => (PROVIDERS[o.provider] ? o.provider : (keysOf(o).gemini || !Object.keys(keysOf(o)).length ? 'gemini' : Object.keys(keysOf(o))[0]));
    return {
      /** { provider, key (of the chosen provider), keys (all), model (override of the chosen one), individual } */
      get: () => { const o = read(), keys = keysOf(o), provider = provOf(o); return { provider, key: keys[provider] || '', keys, model: (o.models || {})[provider] || '', individual: o.individual !== false }; },
      /** set({ provider }), set({ key }) (of the chosen provider, or of `provider` given too), set({ model }), set({ individual }) */
      set: (patch) => {
        const o = read(), p = patch.provider && PROVIDERS[patch.provider] ? patch.provider : provOf(o), next = { ...o, keys: keysOf(o), provider: p };
        delete next.key;
        if ('key' in patch) next.keys = { ...next.keys, [p]: patch.key };
        if ('model' in patch) next.models = { ...(o.models || {}), [p]: patch.model };
        if ('individual' in patch) next.individual = patch.individual;
        write(next);
      },
      removeKey: (provider) => { const o = read(), keys = keysOf(o); delete keys[provider]; const next = { ...o, keys }; delete next.key; write(next); },
      clear: () => { try { st.removeItem(KEY); } catch (e) { /* ignore */ } },
    };
  }

  // ---------------------------------------------------------------- talking to a provider
  /** fetch, and on a phone where the WebView refuses the request (CORS, a blocked network) the same request through Capacitor's native HTTP. */
  async function send(o, url, init) {
    const f = o.fetchImpl || fetch;
    const ctl = typeof AbortController !== 'undefined' && !o.fetchImpl ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : 0;
    try { return await f(url, ctl ? { ...init, signal: ctl.signal } : init); } catch (e) {
      if (ctl && ctl.signal.aborted) throw new Error('timeout');
      const g = typeof globalThis !== 'undefined' ? globalThis : {};
      const h = g.Capacitor && g.Capacitor.Plugins && g.Capacitor.Plugins.CapacitorHttp;
      if (o.fetchImpl || !h) throw e;
      const r = await h.request({ url, method: init.method || 'GET', headers: init.headers, data: init.body ? JSON.parse(init.body) : undefined, responseType: 'text', connectTimeout: TIMEOUT_MS, readTimeout: TIMEOUT_MS });
      const body = typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
      return { status: r.status, ok: r.status >= 200 && r.status < 300, text: async () => body, json: async () => JSON.parse(body) };
    } finally { if (timer) clearTimeout(timer); }
  }

  function explain(prov, status, body) {
    const name = prov.label;
    if (status === 400 && /API key/i.test(body)) return 'המפתח של ' + name + ' לא תקין. בדקו אותו בהגדרות.';
    if (status === 401 || status === 403) return 'ל-' + name + ' אין הרשאה עם המפתח הזה. בדקו אותו בהגדרות.';
    if (status === 402 || /credit balance|insufficient_quota|billing/i.test(body)) return 'אין יתרה בחשבון של ' + name + ' (' + status + '). צריך להוסיף אשראי.';
    if (status === 429) return 'המכסה של ' + name + ' נגמרה כרגע. נסו שוב עוד מעט.';
    if (BUSY.includes(status)) return 'השירות של ' + name + ' עמוס כרגע (שגיאה ' + status + '). נסו שוב עוד מעט.';
    return name + ' החזיר שגיאה (' + status + ').';
  }

  /** The models this key can really use, asked of the provider itself (built-in names go stale). */
  async function listModels(o) {
    const prov = PROVIDERS[o.provider || 'gemini'];
    try {
      const h = prov.headers(o.key); delete h['content-type'];
      const res = await send(o, prov.listUrl, { method: 'GET', headers: h });
      if (!res.ok) return [];
      const data = await res.json();
      return prov.pick(data.models || data.data || []);
    } catch (e) { return []; }
  }

  let working = {};                                                  // per provider, the model that answered last (kept for the session)

  /** One request, with the next model when this one is missing, over its quota or busy; when none of the built-in names exists, the provider's own list. */
  async function generate(prov, pid, fmt, state, o) {
    let last = null, lastDetail = '', netFails = 0, retryable = false;
    const attempt = async (model) => {
      say(o, 'פונה ל-' + LTR(model));
      let res;
      retryable = false;
      try {
        res = await send(o, prov.url(model), { method: 'POST', headers: prov.headers(o.key), body: JSON.stringify(fmt.body(state, model)) });
      } catch (e) {
        const why = String((e && e.message) || e);
        if (typeof window !== 'undefined' && window.Log) window.Log.add('W', 'ai: request failed (' + pid + ' ' + model + '): ' + why.slice(0, 120));
        if (!o.fetchImpl && typeof navigator !== 'undefined' && navigator.onLine === false) {      // no connection: stop, the person (or the connection coming back) continues
          const err = new Error('אין חיבור לאינטרנט. כשהחיבור יחזור התהליך יימשך, או שאפשר ללחוץ "נסה שוב".');
          err.detail = 'offline'; err.offline = true;
          throw err;
        }
        last = why === 'timeout' ? prov.label + ' לא ענה תוך ' + TIMEOUT_MS / 1000 + ' שניות.' : 'אין חיבור לאינטרנט, או שהבקשה ל-' + prov.label + ' נחסמה.';
        lastDetail = why.slice(0, 160);
        if (why !== 'timeout' && ++netFails > 4) { const err = new Error(last); err.detail = lastDetail; throw err; }     // a request that keeps being refused is not going to work by itself
        say(o, why === 'timeout' ? LTR(model) + ' לא ענה, מנסה שוב' : 'הבקשה נכשלה, מנסה שוב');
        retryable = true;
        return null;
      }
      if (res.ok) { working[pid] = model; return res.json(); }
      const text = await res.text().catch(() => '');
      last = explain(prov, res.status, text); lastDetail = 'HTTP ' + res.status;
      if (res.status === 404 || res.status === 429 || BUSY.includes(res.status)) {
        retryable = res.status !== 404;
        say(o, LTR(model) + (res.status === 404 ? ' לא זמין, מנסה מודל אחר' : res.status === 429 ? ': המכסה נגמרה, מנסה מודל אחר' : ' עמוס, מנסה מודל אחר'));
        return null;
      }
      const err = new Error(last); err.detail = lastDetail;
      throw err;
    };
    const names = [o.model, working[pid], ...(o.models || prov.models)].filter(Boolean);
    const maxPasses = o.maxPasses || MAX_PASSES;
    let listed = false;
    for (let pass = 0; pass < maxPasses; pass++) {
      let again = false;
      const seen = new Set();
      for (const m of names) {
        if (seen.has(m)) continue;
        seen.add(m);
        const r = await attempt(m);
        if (r) return r;
        if (retryable) again = true;
      }
      if (!o.models && !listed) {                                     // none of the built-in names exists: the key's own list
        listed = true;
        for (const m of await listModels({ ...o, provider: pid })) { if (seen.has(m)) continue; seen.add(m); names.push(m); const r = await attempt(m); if (r) return r; if (retryable) again = true; }
      }
      if (!again || pass === maxPasses - 1) break;
      const wait = PAUSES[Math.min(pass, PAUSES.length - 1)];         // 3 s, 8 s, 15 s, then 15 s again: it goes on by itself until there is an answer (or a definite refusal)
      say(o, 'מחכה ' + Math.round(wait / 1000) + ' שנ׳ ומנסה שוב (ניסיון ' + (pass + 2) + ')');
      await (o.sleep || ((ms) => new Promise((res) => setTimeout(res, ms))))(wait);
    }
    const err = new Error(last && !/404/.test(last) ? last : 'לא נמצא מודל זמין של ' + prov.label + ' עבור המפתח הזה (404).');
    err.detail = lastDetail;
    throw err;
  }

  /** The question -> { answer, tools: [names used] }. `book` is what AiTools reads. o = { provider, key, individual, model, onStatus, fetchImpl, models, sleep } */
  async function ask(question, book, o) {
    const pid = PROVIDERS[o.provider] ? o.provider : 'gemini', prov = PROVIDERS[pid], fmt = FORMATS[prov.format];
    if (!o.key) throw new Error('אין מפתח של ' + prov.label + '. אפשר להוסיף אותו בהגדרות.');
    const individual = o.individual !== false;
    // a follow-up goes on from the conversation of the last answer (a copy: a failure leaves the earlier conversation as it was)
    const prev = o.state && o.state.pid === pid && JSON.stringify(o.state.data).length < MAX_STATE ? JSON.parse(JSON.stringify(o.state.data)) : null;
    const state = prev || fmt.start(question, declarations(individual));
    if (prev) fmt.user(state, question);
    const used = [];
    say(o, 'שולח את השאלה ל-' + prov.label);
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const r = fmt.read(await generate(prov, pid, fmt, state, o));
      if (!r.calls.length) {
        if (!r.text) throw new Error(prov.label + ' לא החזיר תשובה. נסו לנסח את השאלה אחרת.');
        fmt.final(state, r);
        return { answer: r.text, tools: used, provider: pid, state: { pid, data: state } };
      }
      const results = r.calls.map((c) => {
        used.push(c.name);
        say(o, 'מחשב במכשיר: ' + describe(c.name, c.args));
        let response;
        try { response = { result: runTool(book, c.name, c.args, individual) }; } catch (e) { response = { error: String(e.message || e) }; }
        return { id: c.id, name: c.name, response };
      });
      fmt.add(state, r, results);
      say(o, 'שולח תוצאה ל-' + prov.label + ', מחכה לתשובה');
    }
    throw new Error('השאלה דרשה יותר מדי שלבים. נסו שאלה פשוטה יותר.');
  }

  return { store, ask, declarations, listModels: (o) => listModels({ provider: 'gemini', ...o }), PROVIDERS, PROVIDER_IDS, MODELS: PROVIDERS.gemini.models, KEY };
}));
