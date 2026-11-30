'use strict';

/**
 * What the dino actually says when it pokes in. Each cue carries a `pose`,
 * which the renderer maps to an animation, so the picture and the words always
 * agree.
 */

const BLINK_CUES = [
  { pose: 'blink',      text: 'Blink! Three big slow ones.' },
  { pose: 'blink',      text: 'Squeeze ’em shut — then pop open.' },
  { pose: 'blink',      text: 'Full blinks. All the way down.' },
  { pose: 'blink',      text: 'Eyes going dry? Blink it out.' },
  { pose: 'blink',      text: 'Slow blink with me. Ready?' },
  { pose: 'squeeze',    text: 'Scrunch your eyes shut for two seconds.' },
];

const POSTURE_CUES = [
  { pose: 'sit-up',     text: 'Sit up! Shoulders back.' },
  { pose: 'sit-up',     text: 'Stack your ears over your shoulders.' },
  { pose: 'feet',       text: 'Feet flat on the floor.' },
  { pose: 'shoulders',  text: 'Roll those shoulders back. Twice.' },
  { pose: 'jaw',        text: 'Unclench your jaw. Yes, really.' },
  { pose: 'lean-back',  text: 'Scoot back — an arm’s length from the screen.' },
  { pose: 'neck',       text: 'Ear to shoulder. Now the other side.' },
  { pose: 'chin',       text: 'Screen to eye level, chin tucked.' },
];

/** Draws without repeats until the bag empties, so cues never feel stale. */
class ShuffleBag {
  constructor(items) {
    this.items = items;
    this.bag = [];
  }

  draw() {
    if (this.bag.length === 0) {
      this.bag = this.items.slice();
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
      }
    }
    return this.bag.pop();
  }
}

/**
 * Alternates blink and posture so a single 6-second peek only ever asks you to
 * do one thing. mode: 'both' | 'blink' | 'posture'
 */
class CueDeck {
  constructor(mode = 'both') {
    this.mode = mode;
    this.blink = new ShuffleBag(BLINK_CUES);
    this.posture = new ShuffleBag(POSTURE_CUES);
    this.nextIsBlink = true;
  }

  setMode(mode) {
    this.mode = mode;
  }

  next() {
    if (this.mode === 'blink') return this.blink.draw();
    if (this.mode === 'posture') return this.posture.draw();
    const cue = this.nextIsBlink ? this.blink.draw() : this.posture.draw();
    this.nextIsBlink = !this.nextIsBlink;
    return cue;
  }
}

/** Shown on the 30-second break screen, under the countdown. */
const BREAK_LINES = [
  'Look out a window. Something far away.',
  'Find the furthest thing you can see. Stare at it.',
  'Eyes off the screen — pick a distant corner.',
  'Twenty feet away, minimum. No cheating.',
  'Let your eyes go soft and far.',
];

module.exports = { CueDeck, ShuffleBag, BLINK_CUES, POSTURE_CUES, BREAK_LINES };
