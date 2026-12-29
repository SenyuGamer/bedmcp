// Short text form of a sequence run: one line per step, full detail only where a step failed.
const cap = (s, n) => (s.length > n ? `${s.slice(0, n)}… (+${s.length - n} chars, detail:true shows all)` : s);
const one = (s) => String(s).replace(/\s*\r?\n\s*/g, ' ').trim();
const json = (v) => JSON.stringify(v) ?? '';

function outcome(key, r) {
  if (!r) return '';
  if (r.error) return r.output === undefined ? r.error : `${r.error}; got: ${cap(one(r.output), 300)}`;
  if (key === 'command') {
    const m = String(r.output ?? '').match(/^success=(\w+) count=(\d+)\r?\n?([\s\S]*)$/);
    if (m) return cap(`${m[1] === 'true' ? '' : 'no success: '}${one(m[3])}`, 600);
    return cap(one(r.output ?? ''), 600);
  }
  if (key === 'ui_read') return typeof r.view === 'string' ? `\n${r.view}` : json(r.view);
  if (['wait', 'screenshot', 'chat', 'key', 'hotbar', 'jump', 'use', 'look'].includes(key)) return '';
  return cap(json(r), 300);
}

export function sequenceReport({ summary, results }, keys, { eventsPerStep } = {}) {
  const passed = results.filter((r) => r.ok).length;
  const lines = [[
    `${passed}/${summary.steps} steps ok`,
    summary.failedAt ? `stopped at step ${summary.failedAt}` : null,
    `${summary.seconds} s`,
    summary.perf?.tps ? `tps ${summary.perf.tps}` : null,
    summary.journal === 'on' ? null : `journal ${summary.journal}`,
    summary.video ? `video ${json(summary.video)}` : null,
  ].filter(Boolean).join(' | ')];
  if (summary.serverErrors !== 'none') lines.push('server errors:', ...summary.serverErrors.map((e) => `  ${e}`));
  for (const row of results) {
    const key = keys.find((k) => row.do[k] !== undefined) ?? '?';
    const arg = row.do[key] === true ? '' : ` ${typeof row.do[key] === 'string' ? row.do[key] : json(row.do[key])}`;
    const out = outcome(key, row.result);
    let line = `${row.step} ${row.ok ? 'ok' : 'FAIL'} ${key}${arg}${out ? ` -> ${out}` : ''}`;
    const counts = Object.entries(row.events?.counts ?? {}).filter(([k]) => k !== 'perf' && k !== 'pos');
    if (counts.length) line += ` [${counts.map(([k, n]) => `${k} ${n}`).join(', ')}]`;
    if (row.tps !== undefined && row.tps < 19) line += ` [tps ${row.tps}]`;
    lines.push(line);
    if (!row.ok) lines.push(`  step: ${json(row.do)}`, `  result: ${json(row.result)}`);
    if (row.events?.error) lines.push(`  events: ${row.events.error}`);
    if ((!row.ok || eventsPerStep) && row.events?.list?.length) lines.push(...row.events.list.map((e) => `  ${typeof e === 'string' ? e : json(e)}`));
    if (row.tracked) lines.push(`  tracked: ${json(row.tracked)}`);
  }
  return lines.join('\n');
}

// A step's `expect`: a regex for its output, or { match, not, count, min, max } where the numbers are
// compared with a command's count. Returns why it was not met, or null.
export function checkExpect(expect, result) {
  const e = typeof expect === 'string' ? { match: expect } : expect;
  const known = ['match', 'not', 'count', 'min', 'max'];
  if (!e || !Object.keys(e).length || Object.keys(e).some((k) => !known.includes(k))) return `expect needs a regex string or an object with ${known.join(', ')}`;
  const out = typeof result?.output === 'string' ? result.output : JSON.stringify(result) ?? '';
  if (e.match !== undefined && !new RegExp(e.match, 'i').test(out)) return `expected /${e.match}/`;
  if (e.not !== undefined && new RegExp(e.not, 'i').test(out)) return `expected no /${e.not}/`;
  if ([e.count, e.min, e.max].every((n) => n === undefined)) return null;
  const m = out.match(/\bcount=(\d+)/);
  if (!m) return 'expected a count, but the output has none';
  const n = +m[1];
  if (e.count !== undefined && n !== e.count) return `expected count ${e.count}, got ${n}`;
  if (e.min !== undefined && n < e.min) return `expected count >= ${e.min}, got ${n}`;
  if (e.max !== undefined && n > e.max) return `expected count <= ${e.max}, got ${n}`;
  return null;
}
