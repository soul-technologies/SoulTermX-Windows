'use strict';
/** Settings that survive a restart: one JSON file in the app's data folder. */

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  lang: 'ar',                 // interface language: ar | en
  askLevel: 'always',         // always | writes
  rules: [],                  // his own extra rules for the mind
  enabledTools: null,         // null = every tool on
  modelId: 'qwen35-4b-ara-heresy',
  groqKey: '',
  groqModel: 'llama-3.3-70b-versatile',
  cloudFallback: true,
  maxSteps: 6,
  temperature: 0.2,
  threads: 0,                 // 0 = pick from the CPU count
  ctx: 4096,
  onboardingDone: false,
  updateRepo: 'soul-technologies/SoulTermX-Windows',
  lastUpdateCheck: '',
};

class Store {
  constructor(dir, name) {
    this.file = path.join(dir, name || 'settings.json');
    this.data = Object.assign({}, DEFAULTS);
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      Object.assign(this.data, JSON.parse(raw));
    } catch (_) { /* first run */ }
  }

  get(key, fallback) {
    if (key == null) return this.data;
    return this.data[key] === undefined ? (fallback === undefined ? DEFAULTS[key] : fallback) : this.data[key];
  }

  set(key, value) {
    if (key && typeof key === 'object') Object.assign(this.data, key);
    else this.data[key] = value;
    this.save();
    return this.data[key];
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Store, DEFAULTS };
