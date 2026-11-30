const test = require('node:test');
const assert = require('node:assert');
const { CueDeck, ShuffleBag, BLINK_CUES, POSTURE_CUES } = require('../src/main/core/cues');

test('every cue has both a pose and something to say', () => {
  for (const cue of [...BLINK_CUES, ...POSTURE_CUES]) {
    assert.ok(cue.pose, 'a cue without a pose cannot be animated');
    assert.ok(cue.text && cue.text.length > 0);
  }
});

test('the deck alternates blink and posture', () => {
  const deck = new CueDeck('both');
  const poses = Array.from({ length: 6 }, () => deck.next().pose);
  const isBlink = poses.map((p) => BLINK_CUES.some((c) => c.pose === p));
  assert.deepEqual(isBlink, [true, false, true, false, true, false]);
});

test('a single-channel deck stays on that channel', () => {
  const deck = new CueDeck('posture');
  for (let i = 0; i < 5; i++) {
    const cue = deck.next();
    assert.ok(POSTURE_CUES.some((c) => c.pose === cue.pose), `${cue.pose} is not a posture cue`);
  }
});

test('a bag empties fully before repeating', () => {
  const bag = new ShuffleBag(['a', 'b', 'c']);
  const drawn = [bag.draw(), bag.draw(), bag.draw()];
  assert.deepEqual(drawn.slice().sort(), ['a', 'b', 'c']);
});
