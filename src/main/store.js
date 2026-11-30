'use strict';

const fs = require('fs');
const path = require('path');
const { sanitize, DEFAULT_SETTINGS } = require('./core/settings');

const EMPTY_STATS = {
  day: null,
  breaksTaken: 0,
  breaksSkipped: 0,
  cuesShown: 0,
  focusMinutes: 0,
  streak: 0,
  lastCompleteDay: null,
  stickers: [],
};

const todayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Settings and stats on disk, written lazily so we never block a nudge. */
class Store {
  constructor(dir) {
    this.file = path.join(dir, 'eyeplus.json');
    this.settings = { ...DEFAULT_SETTINGS };
    this.stats = { ...EMPTY_STATS };
    this.saveTimer = null;
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.settings = sanitize(raw.settings);
      this.stats = { ...EMPTY_STATS, ...(raw.stats || {}) };
    } catch {
      // First run, or a corrupt file: defaults are a perfectly good answer.
      this.settings = { ...DEFAULT_SETTINGS };
      this.stats = { ...EMPTY_STATS };
    }
    this.rollDay();
  }

  /** Counters are per-day; the streak survives across days. */
  rollDay() {
    const today = todayKey();
    if (this.stats.day === today) return;
    if (this.stats.day && this.stats.breaksTaken > 0) {
      const yesterday = todayKey(new Date(Date.now() - 86_400_000));
      this.stats.streak = this.stats.day === yesterday ? (this.stats.streak || 0) + 1 : 1;
      this.stats.lastCompleteDay = this.stats.day;
    }
    Object.assign(this.stats, {
      day: today,
      breaksTaken: 0,
      breaksSkipped: 0,
      cuesShown: 0,
      focusMinutes: 0,
    });
    this.save();
  }

  update(patch) {
    this.settings = sanitize({ ...this.settings, ...patch });
    this.save();
    return this.settings;
  }

  bump(key, by = 1) {
    this.rollDay();
    this.stats[key] = (this.stats[key] || 0) + by;
    this.save();
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.writeFileSync(this.file, JSON.stringify({ settings: this.settings, stats: this.stats }, null, 2));
      } catch (err) {
        console.error('[eyeplus] could not save settings:', err.message);
      }
    }, 400);
  }
}

module.exports = { Store, todayKey };
