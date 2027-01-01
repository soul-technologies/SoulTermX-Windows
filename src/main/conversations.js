'use strict';
/**
 * The conversations, kept on disk.
 *
 * He asked for a way back to what he already said to the mind: every conversation is one JSON file
 * under %APPDATA%\SoulTerm X\conversations, titled with his first message, listed beside the chat,
 * and reopened where it stopped. Deleting one is his call alone and always asks first.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function nowIso() { return new Date().toISOString(); }

class Conversations {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(this.dir, { recursive: true });
  }

  fileOf(id) {
    if (!/^[a-z0-9-]{6,40}$/i.test(String(id || ''))) throw new Error('bad conversation id');
    return path.join(this.dir, id + '.json');
  }

  read(id) {
    try {
      return JSON.parse(fs.readFileSync(this.fileOf(id), 'utf8'));
    } catch (_) {
      return null;
    }
  }

  write(conv) {
    const f = this.fileOf(conv.id);
    const tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(conv, null, 1), 'utf8');
    fs.renameSync(tmp, f);
    return conv;
  }

  list() {
    let files = [];
    try { files = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')); } catch (_) { return []; }
    const rows = [];
    for (const f of files) {
      try {
        const c = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8'));
        // A conversation with nothing in it yet is not a conversation: it never reaches the list.
        if (!Array.isArray(c.entries) || c.entries.length === 0) continue;
        rows.push({
          id: c.id,
          title: c.title || '',
          created: c.created || '',
          updated: c.updated || '',
          count: Array.isArray(c.entries) ? c.entries.length : 0,
        });
      } catch (_) { /* a broken file must never hide the rest */ }
    }
    rows.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    return rows;
  }

  create(title) {
    const id = crypto.randomBytes(8).toString('hex');
    const conv = {
      id,
      title: String(title || '').slice(0, 80),
      created: nowIso(),
      updated: nowIso(),
      entries: [],
    };
    return this.write(conv);
  }

  append(id, entry) {
    const conv = this.read(id);
    if (!conv) throw new Error('conversation not found');
    const e = {
      kind: String(entry && entry.kind ? entry.kind : 'mind'),
      text: String(entry && entry.text != null ? entry.text : ''),
      at: (entry && entry.at) || nowIso(),
    };
    if (entry && entry.via) e.via = String(entry.via);
    conv.entries.push(e);
    if (!conv.title && e.kind === 'user' && e.text.trim()) conv.title = e.text.trim().slice(0, 60);
    conv.updated = nowIso();
    this.write(conv);
    return { id: conv.id, title: conv.title, count: conv.entries.length };
  }

  remove(id) {
    try { fs.rmSync(this.fileOf(id), { force: true }); } catch (_) { /* already gone */ }
    return true;
  }
}

module.exports = { Conversations };
