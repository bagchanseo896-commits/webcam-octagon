// 전체 파이프라인 정확도 측정: 동작 인식 → 몸 매핑 → 보정 → 타격 판정
//   1) 손·발 위치 오차: 게임 속 손이 실제 손을 얼마나 정확히 따라가는가 (cm)
//   2) 타격 적중률: 상대를 향해 친 타격이 실제로 맞는 비율, 치지 않았는데 맞는 비율
// 사용법: node measure.js <횟수> <시드>
'use strict';
const path = require('path');
const MoveDetector = require(path.join(__dirname, '..', 'detector.js'));
const BodyMapper = require(path.join(__dirname, '..', 'bodymap.js'));
const Combat = require(path.join(__dirname, '..', 'combat.js'));
const { makeCase, STRIKES, DEFENSE, NEGATIVES } = require('./sim.js');

const pct = (arr, p) => {
  if (!arr.length) return NaN;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
};
const ORIGIN = { Hand: [11, 12], Foot: [23, 24] };
const END = { leftHand: 15, rightHand: 16, leftFoot: 27, rightFoot: 28 };

const ZC = process.env.ZC === undefined ? 1 : +process.env.ZC; // 팔 깊이 압축 비율 (1 = 그대로)
const BL = +(process.env.BL || 0);
const blurR = (() => { let x = 12345; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296); })();
function measure(count, seed0, assist) {
  const KINDS = [...STRIKES, ...STRIKES, ...DEFENSE, ...NEGATIVES];
  const res = { errIdle: [], errStrike: [], errFoot: [], reach: [], lag: [], hit: {}, falseHit: {}, zone: {} };
  for (let i = 0; i < count; i++) {
    const kind = KINDS[i % KINDS.length];
    const c = makeCase(seed0 + i, kind);
    const det = new MoveDetector({ stance: c.stance, aspect: c.aspect });
    const map = new BodyMapper({ aspect: c.aspect, assist, screenReach: process.env.SR === undefined ? undefined : +process.env.SR });
    const com = new Combat({ assist });
    if (process.env.OD) com.oppDist = +process.env.OD; // 상대와의 거리 (m)
    const isStrike = !!c.expect, kick = kind.endsWith('kick');
    const key = c.side + (kick ? 'Foot' : 'Hand');
    let landed = false, anyHit = false, zone = null;
    let truePeak = { z: 9, t: 0 }, mapPeak = { z: 9, t: 0 };
    const t0 = c.frames[0].t;
    let pf = null;
    for (const f of c.frames) {
      // 빠른 손의 흔들림(모션 블러) 흉내: 손목·팔꿈치가 빠르게 움직이면 확신도가 떨어지거나 위치가 뒤처진다 (BL = 확률)
      if (BL > 0 && pf) {
        f.lm = f.lm.slice(); f.world = f.world.slice();
        for (const i of [13, 14, 15, 16]) {
          const a = pf.lm[i], b = f.lm[i];
          const v = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(0.005, (f.t - pf.t) / 1000);
          if (v > 1.2 && blurR() < BL) {
            const lost = blurR() < 0.6;
            const k = 0.35 + 0.3 * blurR();
            f.lm[i] = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: 0, visibility: lost ? 0.03 + blurR() * 0.08 : b.visibility };
            const wa = pf.world[i], wb = f.world[i];
            f.world[i] = { x: wa.x + (wb.x - wa.x) * k, y: wa.y + (wb.y - wa.y) * k, z: wa.z + (wb.z - wa.z) * k, visibility: f.lm[i].visibility };
          }
        }
      }
      pf = f;
      if (ZC < 1) { // 실제 웹캠처럼 팔의 깊이가 눌려서(덜 나와서) 들어오는 상황을 흉내 낸다
        f.world = f.world.slice();
        for (const [sh, el, wr] of [[11, 13, 15], [12, 14, 16]]) {
          const z0 = f.world[sh].z;
          for (const i of [el, wr]) f.world[i] = Object.assign({}, f.world[i], { z: z0 + (f.world[i].z - z0) * ZC });
        }
      }
      const r = det.update(f.lm, f.world, f.t);
      for (const e of r.events) com.noteStrike(e);
      const o = map.update(f.lm, f.world, f.t);
      if (!o) continue;
      // 위치 오차 (처음 0.5초는 필터가 자리 잡는 시간이라 제외)
      if (f.t - t0 > 500) {
        for (const k in o.limbs) {
          const l = o.limbs[k];
          if (!l.visible) continue;
          const og = ORIGIN[l.arm ? 'Hand' : 'Foot'];
          const a = f.truth[og[0]], b = f.truth[og[1]], w = f.truth[END[k]];
          const tr = { x: w.x - (a.x + b.x) / 2, y: w.y - (a.y + b.y) / 2, z: w.z - (a.z + b.z) / 2 };
          // phys는 게임 좌표 방향(x 오른쪽, y 위)이므로 부호를 맞춘다
          const err = Math.hypot(-l.phys.x - tr.x, -l.phys.y - tr.y, l.phys.z - tr.z) * 100;
          if (!l.arm) { if (k === key || !isStrike) res.errFoot.push(err); }
          else if (isStrike && !kick && k === key) res.errStrike.push(err);
          else if (!isStrike) res.errIdle.push(err);
          if (isStrike && k === key && (kind === 'jab' || kind === 'straight')) {
            if (tr.z < truePeak.z) truePeak = { z: tr.z, t: f.t };
            if (l.phys.z < mapPeak.z) mapPeak = { z: l.phys.z, t: f.t };
          }
        }
      }
      com.addJoints(o.limbs);
      com.applyAssist(o.limbs, f.t);
      for (const h of com.update(o.limbs, f.t, o.head)) {
        anyHit = true;
        // 엘보·니킥은 팔꿈치·무릎으로 맞으므로 같은 쪽 팔(다리)의 관절 적중도 센다
        const jk = c.side + (kick || kind === 'knee' ? 'Knee' : 'Elbow');
        if (h.limb === key || ((kind === 'elbow' || kind === 'knee') && h.limb === jk)) { landed = true; zone = zone || h.zone; }
      }
    }
    if (isStrike) {
      const s = (res.hit[kind] = res.hit[kind] || { n: 0, ok: 0 });
      s.n++;
      if (landed) { s.ok++; res.zone[kind + ':' + zone] = (res.zone[kind + ':' + zone] || 0) + 1; }
      if (kind === 'jab' || kind === 'straight') {
        res.reach.push((mapPeak.z / truePeak.z) * 100);
        res.lag.push(mapPeak.t - truePeak.t);
      }
    } else {
      const s = (res.falseHit[kind] = res.falseHit[kind] || { n: 0, bad: 0 });
      s.n++;
      if (anyHit) s.bad++;
    }
  }
  return res;
}

function summarize(res) {
  const hitN = Object.values(res.hit).reduce((a, s) => a + s.n, 0), hitOk = Object.values(res.hit).reduce((a, s) => a + s.ok, 0);
  const fN = Object.values(res.falseHit).reduce((a, s) => a + s.n, 0), fBad = Object.values(res.falseHit).reduce((a, s) => a + s.bad, 0);
  return {
    errIdleMed: pct(res.errIdle, 0.5), errIdleP90: pct(res.errIdle, 0.9),
    errStrikeMed: pct(res.errStrike, 0.5), errStrikeP90: pct(res.errStrike, 0.9),
    errFootMed: pct(res.errFoot, 0.5), errFootP90: pct(res.errFoot, 0.9),
    reachMed: pct(res.reach, 0.5), lagMed: pct(res.lag, 0.5),
    hitRate: (100 * hitOk) / hitN, falseHitRate: (100 * fBad) / fN,
    hit: Object.fromEntries(Object.entries(res.hit).map(([k, s]) => [k, +((100 * s.ok) / s.n).toFixed(1)])),
    falseHit: Object.fromEntries(Object.entries(res.falseHit).map(([k, s]) => [k, +((100 * s.bad) / s.n).toFixed(1)])),
    zone: res.zone,
  };
}

module.exports = { measure, summarize };

if (require.main === module) {
  const count = +process.argv[2] || 3000, seed = +process.argv[3] || 2000000;
  for (const a of (process.argv[4] || '0,0.5,1').split(',').map(Number)) {
    const s = summarize(measure(count, seed, a));
    console.log(`\n=== 보정 강도 ${a} (${count}회) ===`);
    console.log(`손 위치 오차  평소: 중앙값 ${s.errIdleMed.toFixed(1)}cm / 90% ${s.errIdleP90.toFixed(1)}cm   타격 중: ${s.errStrikeMed.toFixed(1)}cm / ${s.errStrikeP90.toFixed(1)}cm`);
    console.log(`발 위치 오차  중앙값 ${s.errFootMed.toFixed(1)}cm / 90% ${s.errFootP90.toFixed(1)}cm`);
    console.log(`뻗는 거리 재현 ${s.reachMed.toFixed(0)}%   지연 ${s.lagMed.toFixed(0)}ms`);
    console.log(`타격 적중률 ${s.hitRate.toFixed(1)}%  `, JSON.stringify(s.hit));
    console.log(`안 쳤는데 맞음 ${s.falseHitRate.toFixed(2)}%  `, JSON.stringify(s.falseHit));
    console.log('맞은 부위', JSON.stringify(s.zone));
  }
}
