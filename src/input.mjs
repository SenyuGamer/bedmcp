// The virtual gamepad for the game client, through input.ps1: one PowerShell helper per bedmcp
// process, started on first use. It holds the virtual pad (ViGEmBus), so the pad lives as long as
// the helper; stopInput() ends it and the pad goes away.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'input.ps1');
let helper = null; // { proc, waiting: [resolve...], buf }

function start() {
  const proc = spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const h = { proc, waiting: [], buf: '', err: '' };
  proc.stdout.on('data', (d) => {
    h.buf += d;
    let i;
    while ((i = h.buf.indexOf('\n')) >= 0) {
      const line = h.buf.slice(0, i).trim(); h.buf = h.buf.slice(i + 1);
      if (!line) continue;
      const w = h.waiting.shift();
      if (w) { try { w.res(JSON.parse(line)); } catch { w.res({ error: `bad reply: ${line.slice(0, 200)}` }); } }
    }
  });
  proc.stderr.on('data', (d) => { h.err = (h.err + d).slice(-2000); });
  proc.on('exit', () => {
    for (const w of h.waiting) w.res({ error: `the input helper ended${h.err ? `: ${h.err.trim().split('\n').slice(-3).join(' ')}` : ''}` });
    h.waiting = [];
    if (helper === h) helper = null;
  });
  return h;
}

// Sends one request and waits for its reply line. Requests are answered in order.
export function inputCall(q, timeoutMs = 30000) {
  if (!helper) helper = start();
  const h = helper;
  return new Promise((res, rej) => {
    const t = setTimeout(() => { const i = h.waiting.indexOf(w); if (i >= 0) h.waiting.splice(i, 1); rej(new Error(`no answer from the input helper within ${timeoutMs} ms`)); }, timeoutMs);
    const w = { res: (r) => { clearTimeout(t); r.error ? rej(new Error(r.error)) : res(r); } };
    h.waiting.push(w);
    h.proc.stdin.write(JSON.stringify(q) + '\n');
  });
}

export const inputRunning = () => !!helper;

// Unplugs the pad and ends the helper.
export async function stopInput() {
  if (!helper) return false;
  const h = helper;
  await inputCall({ op: 'unplug' }, 5000).catch(() => {});
  try { h.proc.stdin.end(); } catch {}
  setTimeout(() => { try { h.proc.kill(); } catch {} }, 2000).unref();
  helper = null;
  return true;
}
