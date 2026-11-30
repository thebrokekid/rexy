'use strict';

/**
 * How hard EyePlus pushes, and -- just as importantly -- when it refuses to.
 * Pure policy, no I/O, so every rule below is directly testable.
 */

const LEVEL = {
  SILENT: 0,   // defer without showing anything
  TOAST: 1,    // dino pokes in from the corner
  BIG: 2,      // centre-bottom, larger, with a chime
  TAKEOVER: 3, // the screen washes over
};

const MAX_FREE_SNOOZES = 2;

/**
 * presence is one of:
 *   'free'       -- safe to do anything
 *   'busy'       -- fullscreen app, a call, or Focus Assist
 *   'presenting' -- screensharing or presentation mode
 *   'unknown'    -- the probe failed; assume the worst that is still useful
 */
function decideNudge({ strikes, focusActive, presence, config = {} }) {
  const focusCap = config.focusMaxLevel ?? LEVEL.BIG;
  // firstLevel raises the bottom rung: set it to BIG and the very first nudge
  // is already the large centre dino rather than a corner toast.
  const firstLevel = config.firstLevel ?? LEVEL.TOAST;

  if (presence === 'presenting') {
    return { level: LEVEL.SILENT, reason: 'presenting: staying out of the way' };
  }

  let level = Math.min(strikes + firstLevel, LEVEL.TAKEOVER);

  if (focusActive && level > focusCap) {
    return { level: focusCap, reason: 'focus session: capped below takeover' };
  }
  if ((presence === 'busy' || presence === 'unknown') && level > LEVEL.BIG) {
    return {
      level: LEVEL.BIG,
      reason: presence === 'busy'
        ? 'busy: capped below takeover'
        : 'presence unreadable: failing safe below takeover',
    };
  }
  return { level, reason: `strike ${strikes}` };
}

/**
 * Tracks how many break nudges you have blown past in a row.
 *
 * Note what is NOT a strike: 'away'. If you were not at the keyboard when the
 * nudge expired, you did not ignore it, and punishing that is the fastest way
 * to get an app like this uninstalled.
 */
class StrikeTracker {
  constructor() {
    this.strikes = 0;
    this.snoozes = 0;
  }

  record(outcome) {
    switch (outcome) {
      case 'completed':
        this.strikes = 0;
        this.snoozes = 0;
        break;
      case 'ignored':
      case 'dismissed':
        this.strikes += 1;
        break;
      case 'snoozed':
        this.snoozes += 1;
        if (this.snoozes > MAX_FREE_SNOOZES) {
          this.strikes += 1;
          this.snoozes = 0;
        }
        break;
      case 'away':
        break;
      default:
        throw new Error(`unknown outcome: ${outcome}`);
    }
    return this.strikes;
  }

  get snoozesLeft() {
    return Math.max(0, MAX_FREE_SNOOZES - this.snoozes);
  }
}

module.exports = { LEVEL, StrikeTracker, decideNudge, MAX_FREE_SNOOZES };
