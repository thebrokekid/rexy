'use strict';

const DAY = 86_400_000;
const OFF_REMIND_AFTER = 2 * DAY;
const OFF_REMIND_EVERY = DAY;

/**
 * Rexy switched off on purpose (say, on the laptop while the PC does the watching)
 * should not stay forgotten. After two days off it asks once, then once a day.
 */
function offReminderDue({ enabled, offSince, lastReminder = 0, now = Date.now() }) {
  if (enabled || !offSince || now < offSince) return false;
  return now - offSince >= OFF_REMIND_AFTER && now - lastReminder >= OFF_REMIND_EVERY;
}

/** "3 days" style wording for the reminder. */
function offFor(offSince, now = Date.now()) {
  const days = Math.floor((now - offSince) / DAY);
  return `${days} day${days === 1 ? '' : 's'}`;
}

module.exports = { offReminderDue, offFor, OFF_REMIND_AFTER, DAY };
