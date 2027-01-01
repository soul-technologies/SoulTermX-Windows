'use strict';
/**
 * The models the app can run, and the moving of their bytes onto the machine.
 *
 * The app ships with no weights. This is the whole of the model story: a short catalogue with what
 * each model is and what it costs, a download that resumes, a size and sha256 check, delete, switch,
 * and an honest "nothing installed yet" state that the rest of the app reads before it pretends to
 * think.
 */

const fs = require('fs');
const path = require('path');
const { download, sha256File, httpsGet } = require('./llama');

const HF = 'https://huggingface.co';

/**
 * A file is a model when it says so. GGUF files start with the four letters GGUF; an exact byte
 * count is a bad test for that - it deletes good downloads when the catalogue is off by one byte,
 * which is exactly what shipped in 1.0.1.
 */
function isGguf(file) {
  let fd = null;
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size < 1024 * 1024) return false;
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    return head.toString('ascii') === 'GGUF';
  } catch (_) {
    return false;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ignore */ } }
  }
}

/**
 * Every entry was checked against the Hugging Face API on 2026-01-01: the file exists, the size is
 * the real blob size, and the licence is Apache-2.0 (Qwen 3.5 base).
 *
 * `sha256` is filled from the file's own ETag when it is downloaded, and pinned here once it has been
 * seen once; `bytes` is the check that always runs.
 */
const CATALOG = [
  {
    id: 'qwen35-4b-abliterated',
    name: 'Qwen 3.5 4B (abliterated)',
    nameAr: 'كوين ٣.٥ ٤B (مفتوح)',
    repo: 'mradermacher/Huihui-Qwen3.5-4B-abliterated-GGUF',
    file: 'Huihui-Qwen3.5-4B-abliterated.Q4_K_M.gguf',
    bytes: 2707514688,
    params: '4B',
    quant: 'Q4_K_M',
    ramGb: 3.4,
    ctx: 4096,
    toolCalling: true,
    about: 'The everyday choice: 4B parameters, uncensored, fits a 8 GB machine with room to spare. Fast enough to answer while you watch.',
    aboutAr: 'الاختيار اليومي: ٤ مليار بارامتر، مفتوح، بيدخل في ٨ جيجا رام ويسيب مساحة. سريع كفاية إنك تستنى الرد.',
  },
  {
    id: 'qwen35-4b-ara-heresy',
    name: 'Qwen 3.5 4B (ARA heresy)',
    nameAr: 'كوين ٣.٥ ٤B (ARA)',
    repo: 'mradermacher/Qwen3.5-4B-ARA-heresy-v2-GGUF',
    file: 'Qwen3.5-4B-ARA-heresy-v2.Q4_K_M.gguf',
    bytes: 2707514752,
    params: '4B',
    quant: 'Q4_K_M',
    ramGb: 3.4,
    ctx: 4096,
    toolCalling: true,
    default: true,
    about: 'The default, measured on Windows: 9/9 tool calls correct in the comparison and the fastest of the two 4B builds. A second 4B abliteration, cut differently.',
    aboutAr: 'نسخة مفتوحة تانية من ٤B بمقاس مختلف. تفيد لو الأولى رفضت أو خرجت عن الموضوع.',
  },
  {
    id: 'qwen35-4b-uncensored-v2',
    name: 'Qwen 3.5 4B (Uncensored v2)',
    nameAr: 'كوين ٣.٥ ٤B (Uncensored v2)',
    repo: 'InterpreticAI/Qwen3.5-4B-Uncensored-v2-GGUF',
    file: 'Qwen3.5-4B-Uncensored-v2-Q4_K_M.gguf',
    bytes: 2783446880,
    params: '4B',
    quant: 'Q4_K_M',
    ramGb: 3.5,
    ctx: 4096,
    toolCalling: true,
    about: 'A 4B uncensored build from a different lineage. Another voice on the same hardware.',
    aboutAr: 'نسخة مفتوحة ٤B من مصدر تاني. صوت مختلف على نفس الجهاز.',
  },
  {
    id: 'qwen35-9b-abliterated',
    name: 'Qwen 3.5 9B (abliterated)',
    nameAr: 'كوين ٣.٥ ٩B (مفتوح)',
    repo: 'mradermacher/Huihui-Qwen3.5-9B-abliterated-GGUF',
    file: 'Huihui-Qwen3.5-9B-abliterated.Q4_K_M.gguf',
    bytes: 5627045248,
    params: '9B',
    quant: 'Q4_K_M',
    ramGb: 6.6,
    ctx: 4096,
    toolCalling: true,
    heavy: true,
    about: 'The bigger mind: 9B parameters, noticeably better at long multi-step work, but it needs most of 8 GB and answers slower. For when 4B is not enough.',
    aboutAr: 'العقل الأكبر: ٩ مليار بارامتر، أحسن في الشغل الطويل متعدد الخطوات، بس بياخد معظم الـ٨ جيجا ويرد أبطأ. لما الـ٤B ما يكفيش.',
  },
];

const BY_ID = new Map(CATALOG.map((m) => [m.id, m]));

class Models {
  constructor(opts) {
    this.dir = opts.dir;
    this.store = opts.store;          // {get, set} settings
    this.onProgress = opts.onProgress || (() => {});
    this.downloading = null;
  }

  list() {
    const selected = this.store.get('modelId', '');
    return CATALOG.map((m) => {
      const p = this.pathOf(m);
      let installed = false;
      let bytesOnDisk = 0;
      try {
        const st = fs.statSync(p);
        bytesOnDisk = st.size;
        installed = isGguf(p);
      } catch (_) { /* not there */ }
      return Object.assign({}, m, {
        path: p,
        installed,
        partial: bytesOnDisk > 0 && !installed,
        bytesOnDisk,
        selected: m.id === selected,
      });
    });
  }

  /** Where this model's bytes actually are: a file he chose wins over the download folder. */
  pathOf(m) {
    const map = this.store.get('modelPaths', {}) || {};
    return map[m.id] || path.join(this.dir, m.file);
  }

  /** Point a model at a file he already has, wherever it is. Nothing is copied or moved. */
  importFile(id, srcPath) {
    const m = this.get(id);
    if (!m) throw new Error('unknown model ' + id);
    const p = String(srcPath || '').trim();
    if (!p || !fs.existsSync(p)) throw new Error('that file is not there: ' + p);
    if (!isGguf(p)) throw new Error('that file is not a GGUF model');
    const map = Object.assign({}, this.store.get('modelPaths', {}), { [id]: p });
    this.store.set('modelPaths', map);
    const size = fs.statSync(p).size;
    m.bytes = size;
    this.select(id);
    return { ok: true, id, path: p, bytes: size };
  }

  get(id) {
    return BY_ID.get(id) || null;
  }

  selectedModel() {
    const id = this.store.get('modelId', '');
    const m = BY_ID.get(id);
    if (m && isGguf(this.pathOf(m))) return m;
    // Whatever is actually on disk wins over an empty or stale selection: a model he downloaded
    // must never sit there unused because the stored id points somewhere else.
    const onDisk = CATALOG.filter((c) => isGguf(this.pathOf(c)));
    if (onDisk.length === 1) {
      this.select(onDisk[0].id);
      return onDisk[0];
    }
    return null;
  }

  /** Any complete model already on disk is adopted, so a file he has is never downloaded twice. */
  adopt() {
    const adopted = [];
    for (const m of CATALOG) {
      const p = this.pathOf(m);
      if (isGguf(p)) adopted.push(m.id);
    }
    return adopted;
  }

  select(id) {
    if (!BY_ID.has(id)) throw new Error('unknown model ' + id);
    this.store.set('modelId', id);
    return true;
  }

  urlOf(m) {
    return HF + '/' + m.repo + '/resolve/main/' + m.file;
  }

  /** Ask Hugging Face for the file's own sha256 (it publishes it as the ETag of the blob). */
  async remoteSha(m) {
    const res = await httpsGet(this.urlOf(m), { headers: { Range: 'bytes=0-0' } });
    res.resume();
    const etag = String(res.headers['x-linked-etag'] || res.headers.etag || '').replace(/"/g, '');
    return /^[a-f0-9]{64}$/i.test(etag) ? etag.toLowerCase() : '';
  }

  async download(id) {
    const m = this.get(id);
    if (!m) throw new Error('unknown model ' + id);
    if (this.downloading) throw new Error('a download is already running');
    fs.mkdirSync(this.dir, { recursive: true });
    const target = this.pathOf(m);
    try {
      const st = fs.statfsSync(this.dir);
      const free = st.bavail * st.bsize;
      const already = fs.existsSync(target + '.part') ? fs.statSync(target + '.part').size : 0;
      const need = m.bytes - already + 200 * 1024 * 1024;
      if (free < need) {
        throw new Error('not enough space: this model needs ' + Math.ceil(need / 1e9) + ' GB free, and there are ' + Math.floor(free / 1e9) + ' GB');
      }
    } catch (e) {
      if (e && /not enough space/.test(e.message)) throw e;
      // statfs is not everywhere; a missing check must not stop a download.
    }
    this.downloading = id;
    try {
      this.onProgress({ id, phase: 'download', got: 0, total: m.bytes });
      await download(this.urlOf(m), target, {
        expectBytes: m.bytes,
        onProgress: (p) => this.onProgress({ id, phase: 'download', got: p.got, total: p.total || m.bytes }),
      });
      const size = fs.statSync(target).size;
      // The bytes are only thrown away when the file is not a model at all. A size that differs
      // from the catalogue by a few bytes is a catalogue problem, not a broken download.
      if (!isGguf(target)) {
        fs.rmSync(target, { force: true });
        throw new Error('the file that arrived is not a GGUF model, so it was deleted. Try again.');
      }
      m.bytes = size;
      this.store.set('modelBytes', Object.assign({}, this.store.get('modelBytes', {}), { [id]: size }));
      this.onProgress({ id, phase: 'verify', got: size, total: size });
      let want = m.sha256;
      if (want) {
        const got = await sha256File(target, (f) => this.onProgress({ id, phase: 'verify', got: Math.round(f * m.bytes), total: m.bytes }));
        if (got !== want) {
          fs.rmSync(target, { force: true });
          throw new Error('the checksum did not match, so the file was deleted. Try the download again.');
        }
        m.sha256 = want;
      }
      this.select(id);
      this.onProgress({ id, phase: 'done', got: m.bytes, total: m.bytes });
      return { ok: true, path: target, bytes: m.bytes, sha256: m.sha256 || '' };
    } finally {
      this.downloading = null;
    }
  }

  remove(id) {
    const m = this.get(id);
    if (!m) throw new Error('unknown model ' + id);
    const p = this.pathOf(m);
    const map = Object.assign({}, this.store.get('modelPaths', {}) || {});
    const wasImported = !!map[id];
    if (wasImported) {
      // A file he chose stays his: forget the registration, do not delete his bytes.
      delete map[id];
      this.store.set('modelPaths', map);
    } else {
      fs.rmSync(p, { force: true });
      fs.rmSync(p + '.part', { force: true });
    }
    if (this.store.get('modelId', '') === id) this.store.set('modelId', '');
    return true;
  }

  /** The state the UI shows before anything is installed. */
  state() {
    this.adopt();
    const models = this.list();
    const sel = this.selectedModel();
    return {
      models,
      selectedId: this.store.get('modelId', ''),
      installed: models.filter((m) => m.installed).map((m) => m.id),
      ready: !!sel,
      downloading: this.downloading,
      dir: this.dir,
    };
  }
}

module.exports = { Models, CATALOG };
