/* UI: routing, rendering and input handling for the three pages. */
(function () {
  'use strict';

  var M = window.Model;
  var state = null;
  var entry = '';          // digits typed into the calculator
  var calView = null;      // month key the calendar is looking at
  var pushTimer = null;
  var conflictPending = false;
  var remoteOnConflict = null;
  var cloudMode = 'unknown';   // unknown | ok | auth | offline | conflict | error | absent

  var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];

  function $(id) { return document.getElementById(id); }
  function today() { return new Date(); }

  /* ──────────────────────── formatting ──────────────────────── */

  function cur() { return (state && state.settings.currency) || '$'; }

  function money(n) {
    var v = Math.abs(Number(n) || 0);
    var s = cur() + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (Number(n) < 0 ? '−' : '') + s;
  }

  function compact(n) {
    var v = Number(n) || 0;
    var abs = Math.abs(v);
    var s = abs >= 1000 ? Math.round(abs).toLocaleString() : abs.toFixed(2);
    return (v < 0 ? '−' : '') + s;
  }

  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 2600);
  }

  /* ───────────────────────── persistence ───────────────────────── */

  // Keeps "number x" and today's figure visible in the JSON itself, so the
  // file is readable without running the calculation by hand.
  function stampDaily() {
    var now = today();
    var calc = M.computeMonth(state, M.monthKey(now), now);
    state.currentDaily = {
      month: calc.key,
      numberX: M.round2(calc.numberX),
      today: M.dayKey(now),
      allowanceToday: M.round2(calc.dailyNow)
    };
  }

  function persist() {
    stampDaily();
    M.save(state);
    schedulePush();
  }

  function hasUnsyncedChanges() {
    return (state.updatedAt || 0) > window.Cloud.getLastSynced();
  }

  function sendPush(keepalive) {
    if (cloudMode === 'absent') return Promise.resolve();
    var stamp = state.updatedAt;
    return window.Cloud.save(state, window.Cloud.getLastSynced(), keepalive)
      .then(function (r) {
        if (r.status === 'ok') {
          window.Cloud.markSynced(stamp);
          setCloudMode('ok', 'Saved to the cloud at ' + new Date().toLocaleTimeString());
        } else if (r.status === 'conflict') {
          conflictPending = true;
          remoteOnConflict = r.state;
          setCloudMode('conflict', 'This device and the cloud both changed. ' +
            '"Save to cloud" keeps what is on this device; "Reload from cloud" ' +
            'replaces it with the stored copy.');
        } else if (r.status === 'auth') {
          setCloudMode('auth', 'Enter the passphrase to reach your data.');
        } else if (r.status === 'offline') {
          setCloudMode('offline', 'Offline. Saved on this device, will sync later.');
        } else if (r.status === 'absent') {
          setCloudMode('absent');
        } else {
          setCloudMode('error', r.message + ' Saved on this device.');
        }
      });
  }

  // Batched so a burst of entries becomes one write rather than several.
  function schedulePush() {
    if (cloudMode === 'absent') return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () { sendPush(false); }, 2500);
  }

  // Closing the app must not strand an entry that was only queued locally.
  function flushPush() {
    if (cloudMode === 'absent' || !hasUnsyncedChanges()) return;
    clearTimeout(pushTimer);
    sendPush(true);
  }

  var CLOUD_LABEL = {
    ok: 'synced', auth: 'locked', offline: 'offline',
    conflict: 'conflict', error: 'error', absent: 'local', unknown: 'local'
  };

  // Single place that reflects connection state into the Setup card.
  function setCloudMode(mode, msg) {
    if (mode) cloudMode = mode;
    var el = $('syncStatus');
    if (el && msg) el.textContent = msg;
    if (el && !msg && cloudMode === 'absent') {
      el.textContent = 'No cloud storage on this address. Everything is saved on this device.';
    }
    var pill = $('syncPill');
    if (pill) {
      pill.textContent = CLOUD_LABEL[cloudMode] || 'local';
      pill.className = 'pill' + (cloudMode === 'ok' ? ' pill-on' : '');
    }
    var row = $('secretRow');
    if (row) row.hidden = cloudMode !== 'auth';
  }

  /* ─────────────────────────── routing ─────────────────────────── */

  function show(page) {
    ['spend', 'calendar', 'setup'].forEach(function (p) {
      $('page-' + p).hidden = p !== page;
    });
    document.querySelectorAll('.nav-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.page === page);
    });
    if (location.hash !== '#' + page) location.hash = page;
    window.scrollTo(0, 0);
    render();
  }

  function routeFromHash() {
    var p = (location.hash || '').replace('#', '');
    return ['spend', 'calendar', 'setup'].indexOf(p) >= 0 ? p : 'spend';
  }

  /* ─────────────────────── calculator page ─────────────────────── */

  function renderSpend() {
    var now = today();
    var mKey = M.monthKey(now);
    var calc = M.computeMonth(state, mKey, now);
    var info = calc.days[now.getDate() - 1];

    $('spendDate').textContent = now.toLocaleDateString(undefined,
      { weekday: 'long', month: 'long', day: 'numeric' });

    var configured = calc.inputs.income > 0 || calc.inputs.expensesTotal > 0;
    if (!configured) {
      $('spendRemaining').textContent = '—';
      $('spendRemaining').className = 'spend-remaining';
      $('spendSub').innerHTML = 'Add your income in <a href="#setup">Setup</a> to get started.';
      $('spendBar').style.width = '0%';
    } else {
      $('spendRemaining').textContent = money(info.remaining);
      $('spendRemaining').className = 'spend-remaining' + (info.remaining < 0 ? ' neg' : '');
      $('spendSub').textContent = 'of ' + money(info.allowance) + ' today · spent ' + money(info.spent);
      var pct = info.allowance > 0 ? Math.max(0, Math.min(100, (info.remaining / info.allowance) * 100)) : 0;
      $('spendBar').style.width = pct + '%';
      $('spendBar').className = 'spend-bar-fill' + (info.remaining < 0 ? ' neg' : (pct < 25 ? ' low' : ''));
    }

    $('entryDisplay').textContent = entry === '' ? '0' : entry;
    $('entryDisplay').classList.toggle('active', entry !== '');

    renderTodayLog(mKey, M.dayKey(now));
  }

  function renderTodayLog(mKey, dKey) {
    var month = state.months[mKey];
    var entries = (month && month.days && month.days[dKey]) || [];
    var box = $('todayLog');

    if (!entries.length) {
      box.innerHTML = '<p class="log-empty">No spending logged today.</p>';
      return;
    }

    var total = entries.reduce(function (s, v) { return s + v; }, 0);
    var html = '<div class="log-head"><span>' + entries.length + ' today</span><span>' + money(total) + '</span></div>';
    html += '<div class="log-items">';
    entries.forEach(function (amount, i) {
      html += '<button class="log-item" data-index="' + i + '" title="Tap to remove">' +
        '<span>' + money(amount) + '</span><span class="log-x">×</span></button>';
    });
    html += '</div>';
    box.innerHTML = html;

    box.querySelectorAll('.log-item').forEach(function (btn) {
      btn.addEventListener('click', function () {
        removeEntry(mKey, dKey, Number(btn.dataset.index));
      });
    });
  }

  function pressKey(key) {
    if (key === 'back') {
      entry = entry.slice(0, -1);
    } else if (key === '.') {
      if (entry.indexOf('.') === -1) entry = (entry === '' ? '0' : entry) + '.';
    } else {
      if (entry.indexOf('.') >= 0 && entry.split('.')[1].length >= 2) return;
      if (entry === '0') entry = key;
      else entry += key;
      if (entry.replace('.', '').length > 9) entry = entry.slice(0, -1);
    }
    renderSpend();
  }

  function commitSpend() {
    var amount = M.round2(parseFloat(entry));
    if (!amount || amount <= 0) { toast('Enter an amount first'); return; }

    var now = today();
    var mKey = M.monthKey(now);
    var dKey = M.dayKey(now);
    var month = M.ensureMonth(state, mKey);
    if (!month.days[dKey]) month.days[dKey] = [];
    month.days[dKey].push(amount);
    month.numberX = M.round2(M.computeMonth(state, mKey, now).numberX);

    entry = '';
    persist();
    renderSpend();
    toast('Subtracted ' + money(amount));
  }

  function removeEntry(mKey, dKey, index) {
    var month = state.months[mKey];
    if (!month || !month.days[dKey]) return;
    month.days[dKey].splice(index, 1);
    if (!month.days[dKey].length) delete month.days[dKey];
    persist();
    renderSpend();
  }

  /* ───────────────────────── calendar page ───────────────────────── */

  function renderCalendar() {
    var now = today();
    var viewKey = calView || M.monthKey(now);
    var p = M.parseMonthKey(viewKey);
    var calc = M.computeMonth(state, viewKey, now);
    var todayKey = M.dayKey(now);

    $('calTitle').textContent = MONTH_NAMES[p.month] + ' ' + p.year;

    var firstWeekday = new Date(p.year, p.month, 1).getDay();
    var html = '';
    for (var i = 0; i < firstWeekday; i++) html += '<div class="cell blank"></div>';

    calc.days.forEach(function (d) {
      var cls = 'cell';
      var isToday = d.date === todayKey;
      var isPast = d.date < todayKey;
      if (isToday) cls += ' today';
      else if (isPast) cls += ' past';
      else cls += ' future';
      if (d.spent > 0 && d.remaining < 0) cls += ' over';
      else if (d.spent > 0) cls += ' under';

      var main = isPast || isToday ? d.remaining : d.allowance;
      html += '<div class="' + cls + '">' +
        '<span class="cell-day">' + d.day + '</span>' +
        '<span class="cell-amt">' + compact(main) + '</span>' +
        (d.spent > 0 ? '<span class="cell-spent">−' + compact(d.spent) + '</span>' : '') +
        '</div>';
    });
    $('calGrid').innerHTML = html;

    var inputs = calc.inputs;
    var isClosed = state.months[viewKey] && state.months[viewKey].closed;
    var isFuture = viewKey > M.monthKey(now);

    var html = '<h2>' + (isClosed ? 'Final' : isFuture ? 'Projected' : 'This month') + '</h2>' +
      row('Income (' + inputs.payCount + ' paycheck' + (inputs.payCount === 1 ? '' : 's') + ')', money(inputs.income)) +
      row('Monthly expenses', '−' + money(inputs.expensesTotal)) +
      row('Savings goal', '−' + money(inputs.savingsGoal)) +
      row('Daily budget at month start', money(calc.numberX), 'strong');

    if (isClosed) {
      html += row('Total spent', money(calc.totalSpent)) +
        row('Saved', money(calc.projectedSaved),
          calc.projectedSaved >= inputs.savingsGoal ? 'good strong' : 'bad strong');
    } else if (!isFuture) {
      html += row('Spent so far', money(calc.spentToDate)) +
        row('Budgeted through today', money(calc.budgetedToDate)) +
        row(calc.ahead >= 0 ? 'In hand' : 'Overdrawn', money(Math.abs(calc.ahead)),
          (calc.ahead >= 0 ? 'good' : 'bad') + ' strong') +
        row("Today's allowance", money(calc.dailyNow));
    }
    $('monthSummary').innerHTML = html;

    renderHistory();
  }

  function row(label, value, cls) {
    return '<div class="row ' + (cls || '') + '"><span>' + label + '</span><span>' + value + '</span></div>';
  }

  function renderHistory() {
    var h = state.history || [];
    var html = '<h2>Savings</h2>' +
      row('Total saved up', money(state.settings.totalSaved), 'strong good');
    if (!h.length) {
      html += '<p class="hint">Finished months will be listed here with what you actually saved.</p>';
    } else {
      html += '<div class="history">';
      h.forEach(function (item) {
        var p = M.parseMonthKey(item.month);
        html += '<div class="row"><span>' + MONTH_NAMES[p.month].slice(0, 3) + ' ' + p.year + '</span>' +
          '<span class="' + (item.saved >= 0 ? 'good' : 'bad') + '">' + money(item.saved) + '</span></div>';
      });
      html += '</div>';
    }
    $('historyCard').innerHTML = html;
  }

  function shiftMonth(delta) {
    var p = M.parseMonthKey(calView || M.monthKey(today()));
    var d = new Date(p.year, p.month + delta, 1);
    calView = M.monthKey(d);
    renderCalendar();
  }

  /* ─────────────────────────── setup page ─────────────────────────── */

  function renderSetup(skipInputs) {
    var s = state.settings;
    if (!skipInputs) {
      $('inBiweekly').value = s.biweeklyIncome || '';
      $('inPayday').value = s.referencePayday || '';
      $('inSavingsGoal').value = s.savingsGoalPerMonth || '';
      $('inTotalSaved').value = s.totalSaved || '';
      $('inCurrency').value = s.currency || '$';
      renderExpenses();
    }

    var now = today();
    var mKey = M.monthKey(now);
    var calc = M.computeMonth(state, mKey, now);
    var p = M.parseMonthKey(mKey);
    var paydays = M.paydaysInMonth(p.year, p.month, s.referencePayday);

    $('paydayHint').textContent = s.referencePayday
      ? paydays.length + ' paychecks this month (' +
        paydays.map(function (d) { return MONTH_NAMES[p.month].slice(0, 3) + ' ' + d; }).join(', ') + ')'
      : 'Pick any date you were paid. Paydays repeat every 14 days from it.';

    $('expenseTotalHint').textContent = 'Total ' + money(M.expensesTotal(s)) + ' per month';

    $('setupBreakdown').innerHTML =
      row('Income', money(calc.inputs.income)) +
      row('Expenses', '−' + money(calc.inputs.expensesTotal)) +
      row('Savings goal', '−' + money(calc.inputs.savingsGoal)) +
      row('Left for ' + calc.inputs.daysInMonth + ' days', money(calc.inputs.income - calc.inputs.expensesTotal - calc.inputs.savingsGoal)) +
      row('Per day (number x)', money(calc.numberX), 'strong good');

    setCloudMode();
  }

  function renderExpenses() {
    var list = $('expenseList');
    var items = state.settings.monthlyExpenses;
    if (!items.length) {
      list.innerHTML = '<p class="hint">Nothing yet. Rent, phone, subscriptions…</p>';
      return;
    }
    list.innerHTML = items.map(function (e) {
      return '<div class="expense-row" data-id="' + e.id + '">' +
        '<input type="text" class="exp-label" value="' + escapeAttr(e.label) + '" placeholder="Label">' +
        '<input type="number" inputmode="decimal" step="0.01" class="exp-amount" value="' + (e.amount || '') + '" placeholder="0.00">' +
        '<button class="exp-del" aria-label="Remove">×</button>' +
        '</div>';
    }).join('');

    list.querySelectorAll('.expense-row').forEach(function (rowEl) {
      var id = rowEl.dataset.id;
      rowEl.querySelector('.exp-label').addEventListener('input', function (e) {
        findExpense(id).label = e.target.value;
        persist();
      });
      rowEl.querySelector('.exp-amount').addEventListener('input', function (e) {
        findExpense(id).amount = Number(e.target.value) || 0;
        persist();
        renderSetup(true);
      });
      rowEl.querySelector('.exp-del').addEventListener('click', function () {
        state.settings.monthlyExpenses = state.settings.monthlyExpenses.filter(function (x) { return x.id !== id; });
        persist();
        renderSetup();
      });
    });
  }

  function findExpense(id) {
    return state.settings.monthlyExpenses.filter(function (x) { return x.id === id; })[0];
  }

  function escapeAttr(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  /* ───────────────────────────── render ───────────────────────────── */

  function render() {
    if (!$('page-spend').hidden) renderSpend();
    if (!$('page-calendar').hidden) renderCalendar();
    if (!$('page-setup').hidden) renderSetup();
  }

  /* ─────────────────────── import / export ─────────────────────── */

  function exportJSON() {
    var blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'data.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function importJSON(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        state = M.migrate(JSON.parse(reader.result));
        M.closePastMonths(state, today());
        persist();
        renderSetup();
        render();
        toast('Data imported');
      } catch (err) {
        toast('That file could not be read');
      }
    };
    reader.readAsText(file);
  }

  /* ───────────────────────── sync actions ───────────────────────── */

  function adoptRemote(remote) {
    state = M.migrate(remote);
    M.closePastMonths(state, today());
    M.save(state);
    window.Cloud.markSynced(state.updatedAt);
    renderSetup();
    render();
  }

  function doPull(silent) {
    if (cloudMode === 'absent') return;
    if (!silent) setCloudMode(null, 'Loading…');
    window.Cloud.load().then(function (r) {
      if (r.status === 'auth') { setCloudMode('auth', 'Enter the passphrase to reach your data.'); return; }
      if (r.status === 'absent') { setCloudMode('absent'); return; }
      if (r.status === 'offline') { setCloudMode('offline', 'Offline. Using the copy on this device.'); return; }
      if (r.status === 'error') { setCloudMode('error', r.message); return; }

      if (!r.state) {
        // Nothing stored yet: this device seeds the database.
        setCloudMode('ok', 'Connected. Nothing stored yet.');
        if (hasUnsyncedChanges()) sendPush(false);
        return;
      }

      var remoteTime = r.state.updatedAt || 0;
      if (remoteTime <= (state.updatedAt || 0)) {
        if (hasUnsyncedChanges()) sendPush(false);
        else setCloudMode('ok', 'Up to date.');
        return;
      }
      // The cloud is ahead. Overwriting unsynced local entries would destroy
      // them, so say so and let the user pick a side instead.
      if (hasUnsyncedChanges()) {
        conflictPending = true;
        remoteOnConflict = r.state;
        setCloudMode('conflict', 'The cloud has newer data but this device has ' +
          'unsaved entries. "Save to cloud" keeps this device; "Reload from ' +
          'cloud" replaces it.');
        return;
      }
      adoptRemote(r.state);
      setCloudMode('ok', 'Loaded the latest from the cloud.');
    });
  }

  // Reload while a conflict is flagged means "yes, discard mine".
  function doPullForced() {
    setCloudMode(null, 'Loading…');
    var apply = function (remote) {
      if (!remote) { setCloudMode('ok', 'Nothing stored in the cloud yet.'); return; }
      adoptRemote(remote);
      conflictPending = false;
      remoteOnConflict = null;
      setCloudMode('ok', 'Replaced this device with the stored copy.');
    };
    if (remoteOnConflict) { apply(remoteOnConflict); return; }
    window.Cloud.load().then(function (r) {
      if (r.status === 'ok') apply(r.state);
      else setCloudMode(r.status, r.message || 'Could not load.');
    });
  }

  // Saving while a conflict is flagged means "yes, mine wins": re-base on the
  // server's timestamp so the write is accepted.
  function doPush() {
    if (cloudMode === 'absent') { toast('No cloud storage on this address'); return; }
    clearTimeout(pushTimer);
    setCloudMode(null, 'Saving…');
    if (conflictPending) {
      var serverTime = (remoteOnConflict && remoteOnConflict.updatedAt) || 0;
      window.Cloud.markSynced(Math.max(serverTime, window.Cloud.getLastSynced()));
      conflictPending = false;
      remoteOnConflict = null;
    }
    sendPush(false);
  }

  /* ──────────────────────────── wiring ──────────────────────────── */

  function bindNumber(id, apply) {
    var el = $(id);
    el.addEventListener('input', function () {
      apply(el.value === '' ? 0 : Number(el.value) || 0);
      persist();
      renderSetup(true);
    });
  }

  function wire() {
    document.querySelectorAll('.nav-btn').forEach(function (b) {
      b.addEventListener('click', function () { show(b.dataset.page); });
    });

    $('keypad').addEventListener('click', function (e) {
      var btn = e.target.closest('.key');
      if (btn) pressKey(btn.dataset.key);
    });
    $('btnSpend').addEventListener('click', commitSpend);

    document.addEventListener('keydown', function (e) {
      if ($('page-spend').hidden) return;
      if (/^[0-9]$/.test(e.key)) pressKey(e.key);
      else if (e.key === '.') pressKey('.');
      else if (e.key === 'Backspace') pressKey('back');
      else if (e.key === 'Enter') commitSpend();
    });

    $('calPrev').addEventListener('click', function () { shiftMonth(-1); });
    $('calNext').addEventListener('click', function () { shiftMonth(1); });

    bindNumber('inBiweekly', function (v) { state.settings.biweeklyIncome = v; });
    bindNumber('inSavingsGoal', function (v) { state.settings.savingsGoalPerMonth = v; });
    bindNumber('inTotalSaved', function (v) { state.settings.totalSaved = v; });

    $('inPayday').addEventListener('change', function () {
      state.settings.referencePayday = $('inPayday').value;
      persist();
      renderSetup(true);
    });
    $('inCurrency').addEventListener('input', function () {
      state.settings.currency = $('inCurrency').value || '$';
      persist();
      renderSetup(true);
    });

    $('btnAddExpense').addEventListener('click', function () {
      state.settings.monthlyExpenses.push({ id: M.uid(), label: '', amount: 0 });
      persist();
      renderSetup();
      var inputs = $('expenseList').querySelectorAll('.exp-label');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });

    $('btnExport').addEventListener('click', exportJSON);
    $('btnImport').addEventListener('click', function () { $('fileImport').click(); });
    $('fileImport').addEventListener('change', function (e) {
      if (e.target.files[0]) importJSON(e.target.files[0]);
      e.target.value = '';
    });

    $('inSecret').value = window.Cloud.getSecret();
    function saveSecret() {
      window.Cloud.setSecret($('inSecret').value.trim());
      doPull(false);
    }
    $('inSecret').addEventListener('change', saveSecret);
    $('inSecret').addEventListener('blur', saveSecret);

    $('btnPull').addEventListener('click', function () {
      if (conflictPending) doPullForced();
      else doPull(false);
    });
    $('btnPush').addEventListener('click', doPush);

    window.addEventListener('hashchange', function () { show(routeFromHash()); });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        flushPush();
      } else {
        refreshDay();      // coming back after midnight lands on the new day
        doPull(true);      // and picks up anything another device wrote
      }
    });
    window.addEventListener('pagehide', flushPush);
    setInterval(refreshDay, 60000);
  }

  var lastDay = null;
  function refreshDay() {
    var k = M.dayKey(today());
    if (k !== lastDay) {
      lastDay = k;
      if (M.closePastMonths(state, today())) M.save(state);
      calView = null;
      render();
    }
  }

  /* ──────────────────────────── startup ──────────────────────────── */

  // A month is only recorded once something is actually spent in it, so a
  // month you never opened the app in is skipped rather than reported as a
  // month where you saved everything.
  function start(initial) {
    state = initial;
    if (M.closePastMonths(state, today())) M.save(state);
    stampDaily(); // in memory only; opening the app should not look like an edit
    lastDay = M.dayKey(today());
    wire();
    renderSetup();
    show(routeFromHash());
    setCloudMode(null, 'Connecting…');
    doPull(true);
  }

  // Start from whatever this device already has so the UI is usable instantly
  // and offline; the pull in start() replaces it if the database is ahead.
  start(M.load() || M.defaults());
})();
