// 싱크로율 측정: 실제 사람의 동작(모션 캡처)을 웹캠 화면처럼 바꿔 게임 전체(인식 → 몸 매핑 → 타격 판정)에 넣고,
// 게임 속 손발이 실제 손발과 얼마나 일치하는지, 실제 타격이 게임에서 맞는지, 이름이 맞는지를 잰다.
// 실행: node training/sync.js <BVH 폴더> [타격마다 카메라 조건 수=60] [seed=1] [all|test]
'use strict';
const path = require('path');
const MoveDetector = require(path.join(__dirname, '..', 'detector.js'));
const BodyMapper = require(path.join(__dirname, '..', 'bodymap.js'));
const Combat = require(path.join(__dirname, '..', 'combat.js'));
const REAL = require('./real.js');

const END = { leftHand: 15, rightHand: 16, leftFoot: 27, rightFoot: 28 };
const pct = (a, p) => { if (!a.length) return NaN; const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const OF = +(process.env.OF || 0), OFT = +(process.env.OFT || 0.5), OFM = +(process.env.OFM || 0.7);
const LEG = ['front_kick', 'low_kick', 'middle_kick', 'high_kick', 'side_kick', 'knee'];

function runCase(c, oppDist, out) {
  const det = new MoveDetector({ stance: c.stance, aspect: c.aspect });
  const map = new BodyMapper(Object.assign({ aspect: c.aspect }, process.env.MA ? { assist: +process.env.MA } : {}, process.env.SR ? { screenReach: +process.env.SR } : {})); // 기본은 게임과 같은 설정
  const com = new Combat({ assist: 0, stance: c.stance });
  com.oppDist = oppDist;
  const strike = !!c.expect, type = strike ? c.expect.split('/')[0] : null, leg = LEG.includes(type);
  const key = strike ? c.side + (leg ? 'Foot' : 'Hand') : null;
  const t0 = c.frames[0].t;
  let lastT = null;
  let landed = null, any = false, recog = null, truePeak = 9, mapPeak = 9;
  for (const f of c.frames) {
    const r = det.update(f.lm, f.world, f.t);
    for (const e of r.events) {
      com.noteStrike(e);
      if (strike && e.side === c.side && f.t >= c.impact - 150 && f.t <= c.impact + 330) recog = recog || e.type;
      // 게임처럼: 경로로 이름을 짐작한 타격은 0.22초 안에 인식이 오면 그 이름으로 바뀐다
      if (landed && landed.guessed && !landed.renamed && e.side === landed.side && (e.type.endsWith('kick') || e.type === 'knee') === !landed.arm && f.t - landed.t <= (landed.arm ? 220 : +(process.env.KW || 380))) { landed = Object.assign({}, landed, { type: e.type, renamed: true }); }
    }
    const o = map.update(f.lm, f.world, f.t);
    if (!o) continue;
    if (out && f.t - t0 > 500) {
      for (const k in END) {
        const l = o.limbs[k];
        if (!l || !l.visible) continue;
        const og = l.arm ? [11, 12] : [23, 24];
        const a = f.truth[og[0]], b = f.truth[og[1]], w = f.truth[END[k]];
        const tr = { x: w.x - (a.x + b.x) / 2, y: w.y - (a.y + b.y) / 2, z: w.z - (a.z + b.z) / 2 };
        const err = Math.hypot(-l.phys.x - tr.x, -l.phys.y - tr.y, l.phys.z - tr.z) * 100;
        const striking = strike && k === key && Math.abs(f.t - c.impact) < 200;
        (l.arm ? (striking ? out.handStrike : out.hand) : (striking ? out.footStrike : out.foot)).push(err);
        if (strike && k === key && !leg) { truePeak = Math.min(truePeak, tr.z); mapPeak = Math.min(mapPeak, l.phys.z); }
      }
    }
    if (OF > 0) { // 상대가 나를 따라 옆으로 움직인다 (게임의 발놀림처럼, 약간 늦게)
      const want = Math.max(-OFM, Math.min(OFM, o.head.x * OF));
      com.offset.x += (want - com.offset.x) * Math.min(1, (f.t - (lastT || f.t)) / 1000 / OFT);
    }
    lastT = f.t;
    com.addJoints(o.limbs);
    for (const h of com.update(o.limbs, f.t, o.head)) {
      any = true;
      if (strike && h.side === c.side && h.arm === !leg && f.t >= c.impact - 200 && f.t <= c.impact + 400) landed = landed || h;
    }
  }
  if (out && strike && !leg && truePeak < -0.15) out.reach.push((100 * mapPeak) / truePeak);
  return { landed, any, recog, type };
}

if (require.main === module) {
  const per = +process.argv[3] || 60, seed = +process.argv[4] || 1, only = process.argv[5] || 'all';
  const clips = REAL.loadAll(process.argv[2]);
  const keep = (i) => only !== 'test' || REAL.isTest(i);
  const items = REAL.pool(clips).filter(keep), quiet = REAL.quiet(clips).filter(keep);
  const out = { hand: [], handStrike: [], foot: [], footStrike: [], reach: [] };
  const st = {};
  let n = 0, frames = 0;
  const t0 = Date.now();
  for (const it of items) for (let k = 0; k < per; k++) {
    const c = REAL.makeRealCase(seed + n++, it);
    frames += c.frames.length;
    const far = runCase(c, 0.7, out), near = runCase(c, 0.45, null);
    const s = (st[it.s.label] = st[it.s.label] || { n: 0, far: 0, near: 0, recog: 0, name: 0, zone: {} });
    s.n++;
    if (far.landed) s.far++;
    const same = (a, b) => a === b || (a || '').replace('jab', 'straight') === (b || '').replace('jab', 'straight'); // 잽은 앞손 스트레이트
    if (near.landed) { s.near++; if (same(near.landed.type, far.type)) s.name++; }
    if (far.recog === far.type) s.recog++;
  }
  let qn = 0, qbad = 0;
  for (const it of quiet) for (let k = 0; k < Math.max(1, Math.round(per / 3)); k++) {
    const c = REAL.makeRealCase(seed + n++, it);
    frames += c.frames.length;
    const r = runCase(c, 0.7, out);
    qn++; if (r.any) qbad++;
  }
  const within = (a, cm) => (100 * a.filter((v) => v < cm).length) / Math.max(1, a.length);
  console.log(`실제 동작 ${n}회 (타격 ${items.length}개 × ${per}가지 카메라 조건 + 조용한 구간), 프레임 ${frames}장, ${((Date.now() - t0) / 1000).toFixed(0)}초`);
  console.log(`손 위치 일치  평소: 중앙값 ${pct(out.hand, 0.5).toFixed(1)}cm, 90% ${pct(out.hand, 0.9).toFixed(1)}cm, 10cm 안 ${within(out.hand, 10).toFixed(1)}%`);
  console.log(`손 위치 일치  타격 순간: 중앙값 ${pct(out.handStrike, 0.5).toFixed(1)}cm, 90% ${pct(out.handStrike, 0.9).toFixed(1)}cm, 10cm 안 ${within(out.handStrike, 10).toFixed(1)}%`);
  console.log(`발 위치 일치  평소: 중앙값 ${pct(out.foot, 0.5).toFixed(1)}cm, 10cm 안 ${within(out.foot, 10).toFixed(1)}%   차는 순간: 중앙값 ${pct(out.footStrike, 0.5).toFixed(1)}cm, 10cm 안 ${within(out.footStrike, 10).toFixed(1)}%`);
  console.log(`뻗는 거리 재현 (실제 대비) 중앙값 ${pct(out.reach, 0.5).toFixed(0)}%`);
  let N = 0, F = 0, NE = 0, RC = 0, NM = 0;
  for (const k of Object.keys(st)) {
    const s = st[k];
    N += s.n; F += s.far; NE += s.near; RC += s.recog; NM += s.name;
    console.log(`${k.padEnd(14)} ${String(s.n).padStart(5)}회  맞음(0.7m) ${((100 * s.far) / s.n).toFixed(1).padStart(5)}%  맞음(0.45m) ${((100 * s.near) / s.n).toFixed(1).padStart(5)}%  인식 ${((100 * s.recog) / s.n).toFixed(1).padStart(5)}%  맞았을 때 이름 일치 ${((100 * s.name) / Math.max(1, s.near)).toFixed(1).padStart(5)}%`);
  }
  console.log(`타격 전체 ${N}회  맞음(0.7m) ${((100 * F) / N).toFixed(1)}%  맞음(0.45m) ${((100 * NE) / N).toFixed(1)}%  인식 ${((100 * RC) / N).toFixed(1)}%  이름 일치 ${((100 * NM) / Math.max(1, NE)).toFixed(1)}%`);
  console.log(`가만히 있는 구간 ${qn}회 중 잘못 맞은 것 ${qbad}회 (${((100 * qbad) / Math.max(1, qn)).toFixed(1)}%)`);
}
module.exports = { runCase };
