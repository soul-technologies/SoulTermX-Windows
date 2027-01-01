'use strict';
/**
 * The terminal. A real pseudo-terminal, not a pipe: ConPTY on Windows through node-pty, with a
 * plain pipe fallback if the native module cannot load on this machine, so the tab still works
 * instead of dying.
 *
 * His own typing runs immediately. Only what the mind picks goes through the approval card.
 */

const os = require('os');
const { spawn } = require('child_process');

let pty = null;
try {
  // eslint-disable-next-line global-require
  pty = require('@homebridge/node-pty-prebuilt-multiarch');
} catch (e) {
  pty = null;
}

const IS_WIN = process.platform === 'win32';

function shellFor(kind) {
  if (kind === 'wsl') {
    return { file: IS_WIN ? 'wsl.exe' : '/bin/bash', args: IS_WIN ? ['-e', 'bash', '-l'] : ['-l'], label: 'Debian (WSL)' };
  }
  if (kind === 'cmd') {
    return { file: IS_WIN ? (process.env.COMSPEC || 'cmd.exe') : '/bin/bash', args: [], label: 'cmd' };
  }
  return {
    file: IS_WIN ? 'powershell.exe' : '/bin/bash',
    args: IS_WIN ? ['-NoLogo', '-NoExit', '-ExecutionPolicy', 'Bypass'] : ['-l'],
    label: 'PowerShell',
  };
}

class Terminal {
  constructor(opts) {
    this.onData = opts.onData || (() => {});
    this.onExit = opts.onExit || (() => {});
    this.session = null;
    this.scrollback = '';
    this.kind = null;
    this.mode = pty ? 'pty' : 'pipe';
  }

  start(kind = 'powershell', cols = 100, rows = 30) {
    this.stop();
    const spec = shellFor(kind);
    this.kind = kind;
    if (pty) {
      try {
        this.session = pty.spawn(spec.file, spec.args, {
          name: 'xterm-256color',
          cols: cols || 100,
          rows: rows || 30,
          cwd: os.homedir(),
          env: Object.assign({}, process.env, { TERM: 'xterm-256color' }),
        });
        this.session.onData((d) => {
          this.scrollback += d;
          if (this.scrollback.length > 200000) this.scrollback = this.scrollback.slice(-150000);
          this.onData(d);
        });
        this.session.onExit((e) => {
          this.onExit({ kind, code: e.exitCode });
          this.session = null;
        });
        return { ok: true, mode: 'pty', label: spec.label, kind };
      } catch (e) {
        this.session = null;
        this.mode = 'pipe';
      }
    }
    // Pipe fallback: no colours and no full-screen programs, but commands still run and answer.
    const child = spawn(spec.file, spec.args, { cwd: os.homedir(), env: process.env });
    this.session = {
      pid: child.pid,
      write: (d) => { try { child.stdin.write(d); } catch (_) { /* closed */ } },
      resize: () => {},
      kill: () => { try { child.kill(); } catch (_) { /* gone */ } },
      _pipe: true,
    };
    child.stdout.on('data', (d) => {
      const s = d.toString();
      this.scrollback += s;
      this.onData(s);
    });
    child.stderr.on('data', (d) => {
      const s = d.toString();
      this.scrollback += s;
      this.onData(s);
    });
    child.on('exit', (code) => {
      this.onExit({ kind, code });
      this.session = null;
    });
    return { ok: true, mode: 'pipe', label: spec.label, kind, note: 'pipe mode: colours and full-screen programs are limited' };
  }

  write(data) {
    if (!this.session) return false;
    this.session.write(data);
    return true;
  }

  resize(cols, rows) {
    if (this.session && !this.session._pipe) {
      try { this.session.resize(cols, rows); } catch (_) { /* ignore */ }
    }
  }

  stop() {
    if (this.session) {
      try { this.session.kill(); } catch (_) { /* already gone */ }
      this.session = null;
    }
  }

  status() {
    return {
      running: !!this.session,
      kind: this.kind,
      mode: this.mode,
      scrollback: this.scrollback.slice(-8000),
    };
  }
}

module.exports = { Terminal, shellFor };
