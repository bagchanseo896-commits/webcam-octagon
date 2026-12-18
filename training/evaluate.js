// 시뮬레이션 케이스를 판정기에 넣어 맞았는지 채점한다.
'use strict';
const path = require('path');
const MoveDetector = require(path.join(__dirname, '..', 'detector.js'));
const { makeCase, STRIKES, DEFENSE, NEGATIVES } = require('./sim.js');

const KINDS = [...STRIKES, ...DEFENSE, ...NEGATIVES];
const WEIGHTED = [...STRIKES, ...STRIKES, ...DEFENSE, ...NEGATIVES];

function runCase(c, params, opts = {}) {
  const det = new MoveDetector({ stance: c.stance, aspect: opts.noAspect ? 1 : c.aspect, params, model: opts.model });
  const ev = [];
  let holdN = 0, duckN = 0, slipL = 0, slipR = 0, idleBad = 0, n = 0, guardOk = 0;
  for (const f of c.frames) {
    const r = det.update(f.lm, f.world, f.t);
    for (const e of r.events) ev.push(e.type + '/' + e.side);
    n++;
    if (f.hold) {
      holdN++;
      if (r.state.duck) duckN++;
      if (c.guardType && r.state.guardType === c.guardType) guardOk++;
      if (r.state.slip === 'left') slipL++;
      if (r.state.slip === 'right') slipR++;
    }
    if ((!c.hasHold || c.kind.startsWith('guard')) && (r.state.duck || r.state.slip)) idleBad++;
  }
  let ok, why = '';
  const first = () => ev[0].split('/')[0];
  if (c.expect) {
    ok = ev.length === 1 && ev[0] === c.expect;
    if (!ok) why = ev.length === 0 ? 'miss' : ev.length > 1 && ev.includes(c.expect) ? 'extra:' + (ev.filter((e) => e !== c.expect)[0] || 'double/').split('/')[0] : 'wrong:' + first() + (ev[0].split('/')[1] !== c.side ? '(side)' : '');
  } else if (c.kind === 'duck') {
    ok = ev.length === 0 && duckN >= holdN * 0.5;
    if (!ok) why = ev.length ? 'false:' + first() : 'miss';
  } else if (c.kind.startsWith('guard')) {
    // 유지 구간의 80% 이상에서 가드 종류를 맞혀야 한다 (내린 자세는 '가드 없음')
    const good = guardOk >= holdN * 0.8;
    ok = ev.length === 0 && good && idleBad <= n * 0.1;
    if (!ok) why = ev.length ? 'false:' + first() : !good ? 'guard-type' : 'false:state';
  } else if (c.kind === 'slip') {
    const hit = c.side === 'left' ? slipL : slipR;
    ok = ev.length === 0 && hit >= holdN * 0.5;
    if (!ok) why = ev.length ? 'false:' + first() : 'miss';
  } else {
    ok = ev.length === 0 && idleBad <= n * 0.1;
    if (!ok) why = ev.length ? 'false:' + first() : 'false:state';
  }
  return { ok, why };
}

function evaluate(seed0, count, params, opts = {}) {
  const stats = {};
  let okAll = 0;
  for (let i = 0; i < count; i++) {
    const kind = WEIGHTED[i % WEIGHTED.length];
    const c = makeCase(seed0 + i, kind);
    const r = runCase(c, params, opts);
    const s = (stats[kind] = stats[kind] || { n: 0, ok: 0, why: {} });
    s.n++;
    if (r.ok) { s.ok++; okAll++; } else s.why[r.why] = (s.why[r.why] || 0) + 1;
  }
  return { acc: okAll / count, stats, count };
}

function report(res) {
  const rows = KINDS.filter((k) => res.stats[k]).map((k) => {
    const s = res.stats[k];
    const why = Object.entries(s.why).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w, n]) => `${w}×${n}`).join(' ');
    return `${k.padEnd(14)} ${String(s.ok).padStart(5)}/${String(s.n).padEnd(5)} ${((100 * s.ok) / s.n).toFixed(1).padStart(5)}%  ${why}`;
  });
  return rows.join('\n') + `\n전체 ${(res.acc * 100).toFixed(2)}% (${res.count}회)`;
}

module.exports = { evaluate, report, runCase, KINDS };

if (require.main === module) {
  const count = +process.argv[2] || 2000;
  const seed = +process.argv[3] || 1;
  const t0 = Date.now();
  const res = evaluate(seed, count, undefined, { noAspect: process.argv[4] === 'noaspect' });
  console.log(report(res));
  console.log(((Date.now() - t0) / 1000).toFixed(1) + 's');
}
