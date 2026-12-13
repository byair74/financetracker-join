/* What the app shows right now.
 * Everything else stays in the code, switched off, and is turned on one piece at a time:
 * move a name from ALL into NOW.
 * To preview everything (development, tests): open index.html#all, or set localStorage 'finance.features.all' to '1'. */
(function () {
  'use strict';
  const NOW = {
    tabs: ['home', 'insights', 'more'],   // bottom bar
    add: false,                        // the "+" button (add a transaction)
    home: ['summary', 'allTime', 'trend', 'breakdown', 'forecast', 'forecastList', 'forecastMore'],     // pieces of the summary screen
  };
  const ALL = {
    tabs: ['home', 'insights', 'tx', 'recurring', 'reports', 'more'],
    add: true,
    home: ['allTime', 'breakdown', 'forecast', 'forecastList', 'forecastMeter', 'forecastMore', 'forecastVs', 'forecastCardInput', 'kpis', 'kpiDelta', 'unclassified', 'categories', 'trend'],
  };
  // A person who types their own data in (a new install, a new folder) needs the "+" button and the list of transactions, next to the summary and
  // the settings (import, export). A dataset turns them on with `"entry": true` in its settings.json: the template of a new install has it, and so does
  // a folder that the app creates; a dataset without it (the owner's, which is worked on from the chat) keeps the lean app. A person can switch it in the
  // settings tab.
  const ENTRY = { tabs: ['home', 'insights', 'tx', 'more'], add: true, home: NOW.home };
  let all = false;
  try { all = localStorage.getItem('finance.features.all') === '1' || /(^|[#&])all(&|$)/.test(location.hash); } catch (e) { /* private mode */ }
  window.Features = Object.assign({}, all ? ALL : NOW);
  /** Called by the store with the settings of the dataset that is loaded (and whenever they change): which pieces to show. `index.html#all` shows everything. */
  window.Features.configure = function (settings) {
    if (all) return;
    Object.assign(window.Features, settings && settings.entry === true ? ENTRY : NOW);
  };
  window.Features.configure(null);
})();
