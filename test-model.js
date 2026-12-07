/* Throwaway check of the allowance math. Run: node test-model.js */
const fs = require('fs');
const store = {};
global.window = global;
global.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = v; },
  removeItem: k => { delete store[k]; }
};
eval(fs.readFileSync('js/model.js', 'utf8'));
const M = global.Model;

let failures = 0;
function check(name, actual, expected, tol = 0.005) {
  const ok = Math.abs(actual - expected) <= tol;
  if (!ok) failures++;
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name +
    (ok ? '' : `  (got ${actual}, expected ${expected})`));
}
function isTrue(name, cond) { check(name, cond ? 1 : 0, 1, 0); }

function fresh() {
  const s = M.defaults();
  s.settings.biweeklyIncome = 2000;
  s.settings.referencePayday = '2026-01-02'; // a Friday
  s.settings.savingsGoalPerMonth = 500;
  s.settings.monthlyExpenses = [
    { id: 'a', label: 'Rent', amount: 1200 },
    { id: 'b', label: 'Phone', amount: 100 }
  ];
  return s;
}
function spend(s, date, amount) {
  const mKey = date.slice(0, 7);
  const m = M.ensureMonth(s, mKey);
  if (!m.days[date]) m.days[date] = [];
  m.days[date].push(amount);
}
const FEB = (day) => new Date(2026, 1, day);

// Feb 2026: 2 paychecks = 4000, minus 1300 expenses, minus 500 savings = 2200
// over 28 days, so number x = 78.5714...
const POOL = 2200;
const X = POOL / 28;

console.log('\nPaycheck counting');
check('Jan 2026 has three paydays (2nd, 16th, 30th)', M.paydaysInMonth(2026, 0, '2026-01-02').length, 3);
check('Feb 2026 has two', M.paydaysInMonth(2026, 1, '2026-01-02').length, 2);
check('reference date extends backwards', M.paydaysInMonth(2025, 11, '2026-01-02').length, 2);
check('Jan income is 3 x 2000', M.monthInputs(fresh(), '2026-01').income, 6000);
check('Feb income is 2 x 2000', M.monthInputs(fresh(), '2026-02').income, 4000);

console.log('\nNumber x, before the month begins');
let c = M.computeMonth(fresh(), '2026-02', new Date(2026, 0, 20));
check('number x', c.numberX, X);
check('day 1 shows x', c.days[0].allowance, X);
check('day 28 shows x', c.days[27].allowance, X);
isTrue('every box is identical', c.days.every(d => Math.abs(d.allowance - X) < 0.005));

console.log('\nDay 1 of the month, nothing spent yet');
c = M.computeMonth(fresh(), '2026-02', FEB(1));
isTrue('every box still reads x', c.days.every(d => Math.abs(d.allowance - X) < 0.005));
check('today has its full allowance left', c.days[0].remaining, X);

console.log('\nOverspending today pulls the later days down immediately');
let s = fresh();
spend(s, '2026-02-01', 200);
c = M.computeMonth(s, '2026-02', FEB(1));
check("today's own number does not move", c.days[0].allowance, X);
check('today is in the red', c.days[0].remaining, X - 200);
check('tomorrow absorbs a share', c.days[1].allowance, (POOL - 200) / 27);
isTrue('all remaining days are equal', c.days.slice(1).every(d => Math.abs(d.allowance - (POOL - 200) / 27) < 0.005));
isTrue('they are lower than x', c.days[1].allowance < X);

console.log('\nUnderspending waits until the day is over');
s = fresh();
spend(s, '2026-02-01', 10);
c = M.computeMonth(s, '2026-02', FEB(1));
check('tomorrow unchanged while today is still running', c.days[1].allowance, X);
c = M.computeMonth(s, '2026-02', FEB(2));
check('once day 1 is past, the surplus is released', c.days[1].allowance, (POOL - 10) / 27);
isTrue('day 2 is now above x', c.days[1].allowance > X);
check('day 1 keeps the allowance it had', c.days[0].allowance, X);

console.log('\nA spent-out day leaves the rest untouched');
s = fresh();
spend(s, '2026-02-01', X);
c = M.computeMonth(s, '2026-02', FEB(2));
check('day 2 is back to exactly x', c.days[1].allowance, X);

console.log('\nSeveral days in');
s = fresh();
spend(s, '2026-02-01', 100);  // over by ~21.43
spend(s, '2026-02-02', 20);   // under
spend(s, '2026-02-04', 60);   // day 3 untouched
c = M.computeMonth(s, '2026-02', FEB(6));
check('total spent', c.totalSpent, 180);
check('budget consumed matches the pool drop', c.days[5].allowance, (POOL - 180) / 23);
check('spent to date', c.spentToDate, 180);
isTrue('ahead, because days 2-5 were cheap', c.ahead > 0);

console.log('\nRunning out of money entirely');
s = fresh();
spend(s, '2026-02-01', 3000); // more than the whole month holds
c = M.computeMonth(s, '2026-02', FEB(2));
isTrue('later days go negative rather than pretending', c.days[1].allowance < 0);
check('leftover is negative by the overrun', c.leftover, POOL - 3000);

console.log('\nSavings accounting');
s = fresh();
spend(s, '2026-02-10', 10);
c = M.computeMonth(s, '2026-02', FEB(28));
check('unspent money rides on top of the goal', c.projectedSaved, 500 + (POOL - 10));

console.log('\nMonth close folds savings into the running total');
s = fresh();
s.settings.totalSaved = 1000;
spend(s, '2026-02-10', 10);
M.closePastMonths(s, new Date(2026, 2, 15)); // now March, so February is done
isTrue('February marked closed', s.months['2026-02'].closed);
check('history gained an entry', s.history.length, 1);
check('saved figure recorded', s.history[0].saved, 500 + 2190);
check('running total updated', s.settings.totalSaved, 1000 + 500 + 2190);
const after = s.settings.totalSaved;
M.closePastMonths(s, new Date(2026, 2, 20));
check('closing again does not double count', s.settings.totalSaved, after);

console.log('\nClosed months are frozen; open ones follow current settings');
s.settings.biweeklyIncome = 9999;
check('February income stays as it was', M.computeMonth(s, '2026-02', new Date(2026, 2, 20)).inputs.income, 4000);
isTrue('March picks up the new figure', M.computeMonth(s, '2026-03', new Date(2026, 2, 20)).inputs.income > 4000);

console.log('\nEdge cases');
const blank = M.defaults();
check('no settings yields 0, not NaN', M.computeMonth(blank, '2026-04', FEB(1)).numberX, 0);
isTrue('no settings yields no NaN days', M.computeMonth(blank, '2026-04', FEB(1)).days.every(d => !isNaN(d.allowance)));
check('31-day month', M.monthInputs(fresh(), '2026-03').daysInMonth, 31);
check('leap February', M.daysInMonth(2028, 1), 29);
check('an untouched month hands its last day the whole pot',
  M.computeMonth(fresh(), '2026-02', FEB(28)).days[27].allowance, POOL);
s = fresh();
for (let d = 1; d <= 27; d++) spend(s, '2026-02-' + String(d).padStart(2, '0'), X);
check('spending exactly x every day leaves x on the last day',
  M.computeMonth(s, '2026-02', FEB(28)).days[27].allowance, X);
const dec = M.computeMonth(fresh(), '2026-12', new Date(2026, 11, 31));
isTrue('December 31 does not divide by zero', !isNaN(dec.days[30].allowance));

console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} FAILED\n`);
process.exit(failures === 0 ? 0 : 1);
