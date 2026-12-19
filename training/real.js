// 실제 사람의 모션 캡처에서 찾은 타격을 웹캠 화면처럼 바꿔 인식기를 채점한다.
// 실행: node training/real.js <BVH 폴더> [타격마다 카메라 조건 수=4] [seed=1]
'use strict';
const fs = require('fs');
const path = require('path');
const MoveDetector = require(path.join(__dirname, '..', 'detector.js'));
const { rng } = require('./sim.js');
const { loadClip, findStrikes, labelStrike, toBody } = require('./mocap.js');
const DEG = Math.PI / 180;
const IDS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const SWAP = { 11: 12, 12: 11, 13: 14, 14: 13, 15: 16, 16: 15, 23: 24, 24: 23, 25: 26, 26: 25, 27: 28, 28: 27, 0: 0 };
const LEGK = ['front_kick', 'low_kick', 'middle_kick', 'high_kick', 'side_kick', 'knee'];

function loadAll(dir) {
  const clips = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.bvh')).sort()) {
    const clip = loadClip(path.join(dir, f));
    clip.strikes = findStrikes(clip);
    for (const s of clip.strikes) s.label = labelStrike(s);
    clips.push(clip);
  }
  return clips;
}

// 깨끗한 구간만 고른다: 타격 앞 0.45초 이상, 그 사이에 다른 빠른 동작이 끝나 있어야 한다.
function pool(clips) {
  const out = [];
  for (const clip of clips) {
    const S = clip.strikes;
    for (let i = 0; i < S.length; i++) {
      const s = S[i];
      if (!s.label) continue;
      let start = s.t - 900;
      for (const o of S) if (o !== s && o.t < s.t && o.peak > 3.5 && o.limb === s.limb) start = Math.max(start, o.t + 250);
      start = Math.max(start, 0);
      if (s.a * clip.dt - start < 300) continue;
      out.push({ clip, s, start, end: Math.min(s.t + 330, (clip.frames.length - 2) * clip.dt) });
    }
  }
  return out;
}
// 빠른 동작이 전혀 없는 구간 (걷기, 자세 잡기 등): 여기서 타격이 뜨면 오인식
function quiet(clips) {
  const out = [];
  for (const clip of clips) {
    const total = (clip.frames.length - 2) * clip.dt;
    const busy = clip.strikes.filter((s) => s.peak > 2.8).map((s) => [s.a * clip.dt - 150, s.b * clip.dt + 250]);
    for (let t = 300; t + 1500 < total; t += 1500) if (!busy.some(([a, b]) => a < t + 1500 && b > t)) out.push({ clip, start: t, end: t + 1500 });
  }
  return out;
}

function poseAt(clip, t) {
  const x = t / clip.dt, i = Math.max(0, Math.min(clip.frames.length - 2, Math.floor(x))), k = Math.min(1, Math.max(0, x - i));
  const a = clip.frames[i], b = clip.frames[i + 1], o = {};
  for (const id of IDS) o[id] = [a[id][0] + (b[id][0] - a[id][0]) * k, a[id][1] + (b[id][1] - a[id][1]) * k, a[id][2] + (b[id][2] - a[id][2]) * k];
  return o;
}

// 구간 하나를 웹캠 프레임으로. sim.js 와 같은 카메라/센서 모델을 쓴다.
function makeRealCase(seed, item, opts = {}) {
  const R = rng(seed);
  const { clip, s, start, end } = item;
  const mirror = opts.mirror === undefined ? R() < 0.5 : opts.mirror;
  const sc = R.range(0.9, 1.1) * (1.75 / 1.72);
  const wr = R.range(0.8, 1.25);
  const warp = opts.warp ? wr : 1; // 학습할 때는 빠르기도 조금씩 바꾼다
  const i0 = Math.round(start / clip.dt);
  // 카메라(= 화면 속 상대)가 있는 방향: 뻗는 타격은 실제로 친 방향, 나머지는 얼굴이 향한 방향. 사람이 완벽히 겨누지는 않으므로 조금 어긋나게 한다
  let yaw = clip.yaw[s ? s.a : i0];
  if (s && ['straight', 'body_straight', 'front_kick', 'side_kick'].includes(s.label)) {
    const fh = clip.frames[s.hit], e = s.limb === 'arm' ? (s.side === 'left' ? 15 : 16) : (s.side === 'left' ? 27 : 28);
    const cx = (fh[23][0] + fh[24][0]) / 2, cz = (fh[23][2] + fh[24][2]) / 2;
    let d = Math.atan2(fh[e][0] - cx, fh[e][2] - cz) - yaw;
    while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    yaw += Math.max(-0.6, Math.min(0.6, d));
  }
  yaw += R.range(-9, 9) * DEG;
  // 구간 동안 걸어 다녀도 화면 밖으로 나가지 않게, 구간 전체의 가운데를 원점으로 잡는다
  let mx = 0, mz = 0, mn = 0;
  for (let i = i0; i <= Math.min(clip.frames.length - 1, Math.round(end / clip.dt)); i += 6) { const fr = clip.frames[i]; mx += (fr[23][0] + fr[24][0]) / 2; mz += (fr[23][2] + fr[24][2]) / 2; mn++; }
  const org = [mx / mn, 0, mz / mn];
  const sk = (t) => {
    const p = poseAt(clip, start + t * warp), o = {};
    for (const id of IDS) {
      const v = toBody([p[id][0] - org[0], p[id][1], p[id][2] - org[2]], yaw);
      o[mirror ? SWAP[id] : id] = [(mirror ? -v[0] : v[0]) * sc, v[1] * sc, v[2] * sc];
    }
    return o;
  };
  const total = (end - start) / warp;
  const kind = s ? s.label : 'quiet';
  const side = s ? (mirror ? (s.side === 'left' ? 'right' : 'left') : s.side) : null;
  const needLegs = LEGK.includes(kind) || R() < 0.35;
  const b0 = sk(0);
  const stance = b0[27][2] >= b0[28][2] ? 'orthodox' : 'southpaw'; // 앞에 나온 발 쪽이 앞손

  const aspect = R() < 0.75 ? 16 / 9 : 4 / 3;
  const hfov = R.range(55, 78) * DEG;
  const f = 0.5 / Math.tan(hfov / 2);
  const vfov = 2 * Math.atan(Math.tan(hfov / 2) / aspect);
  const height = 1.75 * sc;
  const minFull = (height * 1.12) / (2 * Math.tan(vfov / 2));
  let D = needLegs ? R.range(minFull + 0.3, minFull + 1.6) : R.range(Math.max(1.3, minFull * 0.55), minFull + 1.2);
  const camH = R.range(0.7, 1.5);
  const full = needLegs || D >= minFull;
  const aimK = full ? R.range(0.46, 0.56) : R.range(0.72, 0.8), tiltE = R.range(-3, 3) * DEG;
  let pitch = 0;
  // 구간 내내 필요한 관절이 화면 안에 있을 때까지 물러선다 (웹캠 앞의 사람은 화면 안에서 움직인다)
  const needIds = full ? IDS : [0, 11, 12, 13, 14, 15, 16, 23, 24];
  for (let it = 0; it < 30; it++) {
    pitch = Math.atan2(height * aimK - camH, D) + tiltE;
    const c0 = Math.cos(pitch), s0 = Math.sin(pitch);
    let okAll = true;
    for (let tt = 0; tt <= total && okAll; tt += 70) {
      const p = sk(tt);
      for (const i of needIds) {
        const vy = p[i][1] - camH, vz = D - p[i][2];
        const dd = -vy * s0 + vz * c0, x = 0.5 + (f * p[i][0]) / dd, y = 0.5 - (f * aspect * (vy * c0 + vz * s0)) / dd;
        if (dd < 0.4 || x < 0.03 || x > 0.97 || y < 0.03 || y > 0.97) { okAll = false; break; }
      }
    }
    if (okAll) break;
    D += 0.2;
  }
  const ENV = typeof process !== 'undefined' && process.env ? process.env : {}; // 시험용: FPS=<고정 프레임 수>, LOWFPS=1 (느린 컴퓨터도 섞기)
  const fps = ENV.FPS ? +ENV.FPS : R.pick(ENV.LOWFPS ? [12, 14, 16, 18, 20, 24, 30, 30, 30, 45, 60] : [20, 24, 30, 30, 30, 30, 45, 60]) * R.range(0.85, 1.05);
  const nScr = R.range(0.0008, 0.0045), nXY = R.range(0.004, 0.014), nZ = R.range(0.01, 0.04);
  const zComp = R.range(0.7, 1.0), lag = R.range(0.5, 1.0);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const frames = [];
  let prev = null, t = R.range(0, 1000 / fps);
  const dummy = { x: 0.5, y: 0.5, z: 0, visibility: 0 };
  while (t < total) {
    const p = sk(t), cam = {};
    for (const i of IDS) { const vy = p[i][1] - camH, vz = D - p[i][2]; cam[i] = [p[i][0], vy * cp + vz * sp, -vy * sp + vz * cp]; }
    const hip = [(cam[23][0] + cam[24][0]) / 2, (cam[23][1] + cam[24][1]) / 2, (cam[23][2] + cam[24][2]) / 2];
    const lm = new Array(33).fill(dummy), world = new Array(33).fill(dummy);
    for (const i of IDS) {
      const c = cam[i], blur = i >= 13 && i <= 16 ? 1.5 : 1;
      let x = 0.5 + (f * c[0]) / c[2] + R.gauss() * nScr * blur;
      let y = 0.5 - (f * aspect * c[1]) / c[2] + R.gauss() * nScr * aspect * blur;
      let wx = c[0] - hip[0] + R.gauss() * nXY, wy = -(c[1] - hip[1]) + R.gauss() * nXY, wz = (c[2] - hip[2]) * zComp + R.gauss() * nZ;
      if (prev) {
        const a = prev.lm[i], b = prev.world[i];
        x = a.x + (x - a.x) * lag; y = a.y + (y - a.y) * lag;
        wx = b.x + (wx - b.x) * lag; wy = b.y + (wy - b.y) * lag; wz = b.z + (wz - b.z) * lag;
      }
      const inFrame = x > -0.02 && x < 1.02 && y > -0.02 && y < 1.02;
      const visibility = inFrame ? R.range(0.82, 0.99) : R.range(0.02, 0.3);
      lm[i] = { x, y, z: 0, visibility };
      world[i] = { x: wx, y: wy, z: wz, visibility };
    }
    // 떨림을 넣기 전의 실제 위치 (정확도 측정용)
    const truth = {};
    for (const i of IDS) truth[i] = { x: cam[i][0] - hip[0], y: -(cam[i][1] - hip[1]), z: cam[i][2] - hip[2] };
    prev = { lm, world };
    frames.push({ t, lm, world, truth, hold: false, base: false });
    t += (1000 / fps) * R.range(0.85, 1.2);
  }
  const lead = stance === 'southpaw' ? 'right' : 'left';
  let type = kind;
  if (s && side === lead) type = kind === 'straight' ? 'jab' : kind === 'body_straight' ? 'body_jab' : kind;
  return { kind: s ? (type === 'jab' || type === 'body_jab' ? type : kind) : 'quiet', side, stance, aspect, frames, impact: s ? (s.t - start) / warp : null,
    expect: s ? type + '/' + side : null, hasHold: false, guardType: null, real: true, clip: clip.name };
}

function score(c, model) {
  const det = new MoveDetector({ stance: c.stance, aspect: c.aspect, model });
  const ev = [];
  for (const f of c.frames) for (const e of det.update(f.lm, f.world, f.t).events) ev.push({ k: e.type + '/' + e.side, t: e.t });
  if (!c.expect) return ev.length ? 'false:' + ev[0].k.split('/')[0] : 'ok';
  const near = ev.filter((e) => e.t >= c.impact - 150 && e.t <= c.impact + 330);
  if (near.some((e) => e.k === c.expect)) return 'ok';
  if (!near.length) return 'miss';
  const [ty, sd] = near[0].k.split('/');
  return 'as:' + ty + (sd !== c.side ? '(반대쪽)' : '');
}

function evaluateReal(items, quietItems, per, seed, model) {
  const st = {};
  let n = 0;
  for (const it of items) for (let k = 0; k < per; k++) {
    const c = makeRealCase(seed + n++, it);
    const r = score(c, model);
    const key = it.s.label;
    const s = (st[key] = st[key] || { n: 0, ok: 0, why: {} });
    s.n++; if (r === 'ok') s.ok++; else s.why[r] = (s.why[r] || 0) + 1;
  }
  const q = { n: 0, ok: 0, why: {} };
  for (const it of quietItems) { const r = score(makeRealCase(seed + n++, it), model); q.n++; if (r === 'ok') q.ok++; else q.why[r] = (q.why[r] || 0) + 1; }
  st.quiet = q;
  return st;
}
function report(st) {
  let N = 0, OK = 0;
  const rows = Object.keys(st).map((k) => {
    const s = st[k];
    if (k !== 'quiet') { N += s.n; OK += s.ok; }
    const why = Object.entries(s.why).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w, n]) => `${w}×${n}`).join(' ');
    return `${k.padEnd(14)} ${String(s.ok).padStart(5)}/${String(s.n).padEnd(5)} ${((100 * s.ok) / Math.max(1, s.n)).toFixed(1).padStart(5)}%  ${why}`;
  });
  return rows.join('\n') + `\n타격 전체 ${((100 * OK) / N).toFixed(1)}% (${N}회)`;
}

// 학습에 쓰지 않고 시험용으로 남겨 두는 촬영분. 15, 17, 80번은 학습에 전혀 나오지 않는 사람이다.
const TEST = ['14_03', '144_21', '144_10', '86_04', '135_09', '13_18', '74_06', '15_13', '17_10', '80_10'];
const UNSEEN = ['15_13', '17_10', '80_10'];
const isTest = (it) => TEST.includes(it.clip.name);

module.exports = { TEST, UNSEEN, isTest, loadAll, pool, quiet, makeRealCase, evaluateReal, report, score };

if (require.main === module) {
  const clips = loadAll(process.argv[2]);
  const items = pool(clips), q = quiet(clips);
  const per = +process.argv[3] || 4, seed = +process.argv[4] || 1;
  const model = process.argv[5] ? require(path.resolve(process.argv[5])) : undefined;
  console.log('실제 타격', items.length, '개, 조용한 구간', q.length, '개');
  console.log('--- 시험용 (학습에 쓰지 않은 촬영분) ---');
  console.log(report(evaluateReal(items.filter(isTest), q.filter(isTest), per, seed, model)));
  console.log('--- 그중 학습에 전혀 없는 사람 ---');
  console.log(report(evaluateReal(items.filter((i) => UNSEEN.includes(i.clip.name)), [], per, seed, model)));
  console.log('--- 학습용 촬영분 ---');
  console.log(report(evaluateReal(items.filter((i) => !isTest(i)), q.filter((i) => !isTest(i)), per, seed, model)));
}
