/* Budget model: state shape, date helpers, and the daily allowance calculation. */
(function (global) {
  'use strict';

  var STORE_KEY = 'budget.data';
  var MS_PER_DAY = 86400000;

  function defaults() {
    return {
      version: 1,
      updatedAt: 0,
      settings: {
        currency: '$',
        biweeklyIncome: 0,
        referencePayday: '',
        savingsGoalPerMonth: 0,
        totalSaved: 0,
        monthlyExpenses: []
      },
      months: {},
      history: []
    };
  }

  /* ───────────────────────────── dates ───────────────────────────── */

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function dayKey(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function monthKey(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1);
  }

  function parseMonthKey(key) {
    var p = key.split('-');
    return { year: Number(p[0]), month: Number(p[1]) - 1 };
  }

  function daysInMonth(year, month) {
    return new Date(year, month + 1, 0).getDate();
  }

  // Midnight UTC for a Y-M-D, used only for whole-day arithmetic so that
  // daylight-saving shifts can never knock a payday off by one.
  function utcDay(year, month, day) {
    return Date.UTC(year, month, day);
  }

  function parseISODate(iso) {
    if (!iso) return null;
    var p = String(iso).split('-');
    if (p.length !== 3) return null;
    var y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
    if (!y || !m || !d) return null;
    return { year: y, month: m - 1, day: d };
  }

  /* ──────────────────────────── income ──────────────────────────── */

  // Paydays repeat every 14 days from the reference date, so a month holds
  // either two or three of them depending on where the cycle lands.
  function paydaysInMonth(year, month, referenceISO) {
    var ref = parseISODate(referenceISO);
    if (!ref) return [];
    var refUTC = utcDay(ref.year, ref.month, ref.day);
    var total = daysInMonth(year, month);
    var out = [];
    for (var d = 1; d <= total; d++) {
      var diff = (utcDay(year, month, d) - refUTC) / MS_PER_DAY;
      if (diff % 14 === 0) out.push(d);
    }
    return out;
  }

  function expensesTotal(settings) {
    return (settings.monthlyExpenses || []).reduce(function (sum, e) {
      return sum + (Number(e.amount) || 0);
    }, 0);
  }

  /* ──────────────────────────── months ──────────────────────────── */

  function ensureMonth(state, key) {
    if (!state.months[key]) state.months[key] = { days: {}, closed: false };
    var m = state.months[key];
    if (!m.days) m.days = {};
    return m;
  }

  function spentOn(state, key, day) {
    var m = state.months[key];
    if (!m || !m.days) return 0;
    var entries = m.days[dayKeyFromParts(key, day)];
    if (!entries) return 0;
    return entries.reduce(function (s, v) { return s + (Number(v) || 0); }, 0);
  }

  function dayKeyFromParts(mKey, day) {
    return mKey + '-' + pad(day);
  }

  // The financial inputs for a month. An open month always reflects current
  // settings so edits take effect immediately; a closed month keeps the
  // snapshot taken when it ended.
  function monthInputs(state, key) {
    var m = state.months[key];
    if (m && m.closed && m.snapshot) return m.snapshot;

    var p = parseMonthKey(key);
    var s = state.settings;
    var payCount = paydaysInMonth(p.year, p.month, s.referencePayday).length;
    return {
      income: payCount * (Number(s.biweeklyIncome) || 0),
      payCount: payCount,
      expensesTotal: expensesTotal(s),
      savingsGoal: Number(s.savingsGoalPerMonth) || 0,
      daysInMonth: daysInMonth(p.year, p.month)
    };
  }

  // Where "now" falls inside a month: 0 if the month has not started,
  // Infinity if it is entirely over, otherwise the day of the month.
  function todayIndexFor(key, today) {
    var current = monthKey(today);
    if (key < current) return Infinity;
    if (key > current) return 0;
    return today.getDate();
  }

  /**
   * Walks the month day by day, handing each day an equal share of whatever
   * is still in the pot, then removing what that day actually consumed.
   *
   * Three kinds of day behave differently:
   *   - Finished days consume exactly what was spent, so an underspent day
   *     releases its surplus to everything after it and an overspent day
   *     takes the difference back out.
   *   - Today's allowance is fixed before its own spending is deducted, so
   *     the number on screen never moves under you mid-day. Today is treated
   *     as having consumed at least its full allowance, which keeps the rest
   *     of the month from inflating on the strength of a day you have not
   *     finished living yet.
   *   - Future days all share what is left equally, so at the start of a
   *     month every box on the calendar reads the same "number x".
   */
  function computeMonth(state, key, today) {
    today = today || new Date();
    var inputs = monthInputs(state, key);
    var n = inputs.daysInMonth;
    var total = inputs.income - inputs.expensesTotal - inputs.savingsGoal;
    var numberX = n > 0 ? total / n : 0;

    var tIdx = todayIndexFor(key, today);
    var elapsed = Math.min(tIdx, n);          // days already reached
    var futureDaysLeft = n - elapsed;
    var pool = total;
    var futureBase = total;                   // pot shared by the future days
    var days = [];
    var totalSpent = 0;
    var budgetedToDate = 0;
    var spentToDate = 0;

    for (var d = 1; d <= n; d++) {
      var spent = spentOn(state, key, d);
      var allowance;

      if (d < tIdx) {
        allowance = pool / (n - d + 1);
        pool -= spent;
      } else if (d === tIdx) {
        allowance = pool / (n - d + 1);
        futureBase = pool - Math.max(allowance, spent);
        pool -= spent;
      } else {
        allowance = futureDaysLeft > 0 ? futureBase / futureDaysLeft : 0;
        pool -= spent;
      }

      totalSpent += spent;
      if (d <= elapsed) {
        budgetedToDate += allowance;
        spentToDate += spent;
      }

      days.push({
        day: d,
        date: dayKeyFromParts(key, d),
        allowance: allowance,
        spent: spent,
        remaining: allowance - spent
      });
    }

    return {
      key: key,
      inputs: inputs,
      numberX: numberX,
      days: days,
      elapsed: elapsed,
      totalSpent: totalSpent,
      budgetedToDate: budgetedToDate,
      spentToDate: spentToDate,
      ahead: budgetedToDate - spentToDate, // positive means money in hand
      dailyNow: elapsed >= 1 && elapsed <= n ? days[elapsed - 1].allowance : numberX,
      leftover: pool,                      // unspent, on top of the savings goal
      projectedSaved: inputs.savingsGoal + pool
    };
  }

  /* ───────────────────────── month rollover ─────────────────────── */

  // Any month that has fallen into the past gets finalised exactly once:
  // its totals are frozen and whatever it saved is folded into the running
  // total. Leftover spending money counts as extra savings.
  function closePastMonths(state, today) {
    var currentKey = monthKey(today);
    var changed = false;

    Object.keys(state.months).forEach(function (key) {
      var m = state.months[key];
      if (m.closed || key >= currentKey) return;

      var calc = computeMonth(state, key, today);
      m.snapshot = calc.inputs;
      m.numberX = round2(calc.numberX);
      m.totalSpent = round2(calc.totalSpent);
      m.saved = round2(calc.projectedSaved);
      m.closed = true;

      state.settings.totalSaved = round2((Number(state.settings.totalSaved) || 0) + m.saved);
      state.history = (state.history || []).filter(function (h) { return h.month !== key; });
      state.history.push({
        month: key,
        income: round2(calc.inputs.income),
        expenses: round2(calc.inputs.expensesTotal),
        spent: m.totalSpent,
        saved: m.saved,
        totalSavedAfter: state.settings.totalSaved
      });
      state.history.sort(function (a, b) { return a.month < b.month ? 1 : -1; });
      changed = true;
    });

    return changed;
  }

  /* ───────────────────────────── misc ───────────────────────────── */

  function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function uid() {
    return Math.random().toString(36).slice(2, 10);
  }

  function migrate(raw) {
    var base = defaults();
    if (!raw || typeof raw !== 'object') return base;
    var out = base;
    out.version = raw.version || 1;
    out.updatedAt = raw.updatedAt || 0;
    if (raw.settings) {
      Object.keys(base.settings).forEach(function (k) {
        if (raw.settings[k] !== undefined) out.settings[k] = raw.settings[k];
      });
    }
    out.settings.monthlyExpenses = (out.settings.monthlyExpenses || []).map(function (e) {
      return { id: e.id || uid(), label: e.label || '', amount: Number(e.amount) || 0 };
    });
    out.months = raw.months && typeof raw.months === 'object' ? raw.months : {};
    out.history = Array.isArray(raw.history) ? raw.history : [];
    if (raw.currentDaily) out.currentDaily = raw.currentDaily;
    return out;
  }

  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      return raw ? migrate(JSON.parse(raw)) : null;
    } catch (err) {
      return null;
    }
  }

  function save(state) {
    state.updatedAt = Date.now();
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
      return true;
    } catch (err) {
      return false;
    }
  }

  global.Model = {
    STORE_KEY: STORE_KEY,
    defaults: defaults,
    migrate: migrate,
    load: load,
    save: save,
    dayKey: dayKey,
    monthKey: monthKey,
    parseMonthKey: parseMonthKey,
    daysInMonth: daysInMonth,
    paydaysInMonth: paydaysInMonth,
    expensesTotal: expensesTotal,
    ensureMonth: ensureMonth,
    monthInputs: monthInputs,
    computeMonth: computeMonth,
    closePastMonths: closePastMonths,
    round2: round2,
    uid: uid,
    pad: pad
  };
})(window);
