const test = require('node:test');
const assert = require('node:assert');
const { offReminderDue, offFor, DAY } = require('../src/main/core/off-reminder');

const T = Date.UTC(2026, 11, 1);

test('never reminds while Rexy is on', () => {
  assert.equal(offReminderDue({ enabled: true, offSince: T, now: T + 10 * DAY }), false);
});
test('stays quiet for the first two days off', () => {
  assert.equal(offReminderDue({ enabled: false, offSince: T, now: T + 2 * DAY - 1 }), false);
});
test('reminds once two days have passed', () => {
  assert.equal(offReminderDue({ enabled: false, offSince: T, now: T + 2 * DAY }), true);
});
test('then only once a day', () => {
  const last = T + 2 * DAY;
  assert.equal(offReminderDue({ enabled: false, offSince: T, lastReminder: last, now: last + DAY - 1 }), false);
  assert.equal(offReminderDue({ enabled: false, offSince: T, lastReminder: last, now: last + DAY }), true);
});
test('a missing or future switch-off time never reminds', () => {
  assert.equal(offReminderDue({ enabled: false, offSince: 0, now: T }), false);
  assert.equal(offReminderDue({ enabled: false, offSince: T + DAY, now: T }), false);
});
test('the wording counts whole days', () => {
  assert.equal(offFor(T, T + 2 * DAY + 5000), '2 days');
  assert.equal(offFor(T, T + DAY), '1 day');
});
