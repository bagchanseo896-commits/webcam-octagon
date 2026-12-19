// 실제 사람의 모션 캡처(CMU Graphics Lab Motion Capture Database, BVH 변환본)를 읽어
// 타격 구간을 찾고, 웹캠에서 본 것처럼 바꿔 인식기에 넣을 수 있게 한다.
// 데이터는 저장소에 넣지 않는다. 받는 방법은 README 참고.
'use strict';
const fs = require('fs');
const path = require('path');
const DEG = Math.PI / 180;

// ---------- BVH 읽기 ----------
function parseBVH(text) {
  const tok = text.split(/\s+/).filter(Boolean);
  let i = 0;
  const joints = [];
  const stack = [];
  let nch = 0;
  while (tok[i] !== 'MOTION') {
    const t = tok[i];
    if (t === 'ROOT' || t === 'JOINT') {
      const j = { name: tok[i + 1], parent: stack.length ? stack[stack.length - 1] : -1, offset: [0, 0, 0], ch: [], at: 0 };
      joints.push(j); stack.push(joints.length - 1); i += 2;
    } else if (t === 'End') {
      const j = { name: joints[stack[stack.length - 1]].name + '_end', parent: stack[stack.length - 1], offset: [0, 0, 0], ch: [], at: 0 };
      joints.push(j); stack.push(joints.length - 1); i += 2;
    } else if (t === 'OFFSET') {
      joints[stack[stack.length - 1]].offset = [+tok[i + 1], +tok[i + 2], +tok[i + 3]]; i += 4;
    } else if (t === 'CHANNELS') {
      const n = +tok[i + 1], j = joints[stack[stack.length - 1]];
      j.ch = tok.slice(i + 2, i + 2 + n); j.at = nch; nch += n; i += 2 + n;
    } else if (t === '}') { stack.pop(); i++; } else i++;
  }
  const nf = +tok[i + 2], dt = +tok[i + 5];
  i += 6;
  const data = new Float32Array(nf * nch);
  for (let k = 0; k < data.length; k++) data[k] = +tok[i + k];
  return { joints, nch, nf, dt, data };
}

function mulM(a, b) {
  const r = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}
function rot(axis, deg) {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  if (axis === 'X') return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 'Y') return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
const NEED = { Hips: 'hips', LeftUpLeg: 23, RightUpLeg: 24, LeftLeg: 25, RightLeg: 26, LeftFoot: 27, RightFoot: 28, LeftArm: 11, RightArm: 12,
  LeftForeArm: 13, RightForeArm: 14, LeftHand: 15, RightHand: 16, Head: 'head', Head_end: 'top', LeftToeBase: 'ltoe', RightToeBase: 'rtoe' };

// 프레임마다 필요한 관절의 세계 좌표 (미터, y 위쪽, 처음 T자세에서 +z를 본다)
function loadClip(file) {
  const b = parseBVH(fs.readFileSync(file, 'utf8'));
  const J = b.joints, n = J.length;
  const frames = [];
  const R = new Array(n), P = new Array(n);
  for (let f = 1; f < b.nf; f++) { // 0번은 덧붙인 T자세
    const o = f * b.nch;
    const out = {};
    for (let k = 0; k < n; k++) {
      const j = J[k];
      let m = [1, 0, 0, 0, 1, 0, 0, 0, 1], tr = j.offset;
      for (let c = 0; c < j.ch.length; c++) {
        const name = j.ch[c], v = b.data[o + j.at + c];
        if (name.endsWith('rotation')) m = mulM(m, rot(name[0], v));
        else if (j.parent < 0) { tr = tr.slice(); tr['XYZ'.indexOf(name[0])] = v; }
      }
      if (j.parent < 0) { R[k] = m; P[k] = tr; }
      else {
        const pr = R[j.parent], pp = P[j.parent];
        P[k] = [pp[0] + pr[0] * tr[0] + pr[1] * tr[1] + pr[2] * tr[2], pp[1] + pr[3] * tr[0] + pr[4] * tr[1] + pr[5] * tr[2], pp[2] + pr[6] * tr[0] + pr[7] * tr[1] + pr[8] * tr[2]];
        R[k] = mulM(pr, m);
      }
      const key = NEED[j.name];
      if (key !== undefined) out[key] = P[k];
      if (j.name === 'Head') out.headR = R[k];
    }
    frames.push(out);
  }
  // 단위 맞추기: 선 자세의 머리 끝 높이를 키로 본다
  let top = [];
  for (const fr of frames) top.push(fr.top[1] - Math.min(fr[27][1], fr[28][1]));
  top.sort((a, b) => a - b);
  const hUnits = top[Math.floor(top.length * 0.9)];
  let floor = Infinity;
  for (const fr of frames) floor = Math.min(floor, fr.ltoe[1], fr.rtoe[1], fr[27][1], fr[28][1]);
  const k = 1.72 / hUnits;
  const res = [];
  for (const fr of frames) {
    const o = {};
    for (const key of [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) o[key] = [fr[key][0] * k, (fr[key][1] - floor) * k, fr[key][2] * k];
    // 코: 머리 관절과 머리 끝 사이에서 얼굴 앞쪽으로
    const h = fr.head, t = fr.top, m = fr.headR;
    const fwd = [m[2], m[5], m[8]];
    o[0] = [((h[0] + t[0]) / 2 + fwd[0] * hUnits * 0.055) * k, ((h[1] + t[1]) / 2 + fwd[1] * hUnits * 0.055 - floor) * k, ((h[2] + t[2]) / 2 + fwd[2] * hUnits * 0.055) * k];
    o.face = Math.atan2(fwd[0], fwd[2]); // 얼굴이 향하는 방향 (상대가 있는 쪽)
    res.push(o);
  }
  return { frames: res, dt: b.dt * 1000, name: path.basename(file, '.bvh') };
}

// ---------- 타격 구간 찾기 ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
function angle(a, b, c) {
  const u = sub(a, b), v = sub(c, b);
  return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (len(u) * len(v) + 1e-9)))) / DEG;
}
// 상대가 있는 방향: 얼굴이 향하는 쪽으로 본다 (몸통은 주먹을 낼 때마다 크게 돌기 때문). +z를 보면 0.
function yawOf(fr) { return fr.face; }
function toBody(v, yaw) { // 세계 벡터를 몸 기준 (x 왼쪽, y 위, z 앞)으로
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c];
}

function findStrikes(clip) {
  const F = clip.frames, dt = clip.dt, n = F.length;
  const w = Math.max(1, Math.round(25 / dt)); // 속도 계산 간격 (앞뒤 25ms)
  // 방향은 0.8초 평균으로
  const yawRaw = F.map(yawOf);
  for (let i = 1; i < n; i++) { let d = yawRaw[i] - yawRaw[i - 1]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; yawRaw[i] = yawRaw[i - 1] + d; }
  const yw = Math.round(400 / dt), yaw = new Array(n);
  let acc = 0; const pre = [0];
  for (let i = 0; i < n; i++) { acc += yawRaw[i]; pre.push(acc); }
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - yw), b = Math.min(n, i + yw + 1); yaw[i] = (pre[b] - pre[a]) / (b - a); }
  clip.yaw = yaw;
  const out = [];
  for (const [limb, end, midJ, root, ref] of [['arm', 15, 13, 11], ['arm', 16, 14, 12], ['leg', 27, 25, 23], ['leg', 28, 26, 24]]) {
    const side = end % 2 ? 'left' : 'right';
    // 몸통(골반 가운데) 기준 끝점 속도
    const rel = F.map((fr) => sub(fr[end], limb === 'arm' ? mid(mid(fr[11], fr[12]), mid(fr[23], fr[24])) : mid(fr[23], fr[24])));
    const sp = new Array(n).fill(0);
    for (let i = w; i < n - w; i++) sp[i] = len(sub(rel[i + w], rel[i - w])) / ((2 * w * dt) / 1000);
    const minSp = limb === 'arm' ? 2.8 : 3.2;
    let i = w;
    while (i < n - w) {
      if (sp[i] < minSp) { i++; continue; }
      // 봉우리 하나: 속도가 minSp의 절반 아래로 내려갈 때까지
      let a = i, b = i, pk = i;
      while (b < n - w && sp[b] > minSp * 0.5) { if (sp[b] > sp[pk]) pk = b; b++; }
      while (a > w && sp[a] > sp[pk] * 0.2) a--;
      // 끝나는 시점: 봉우리 뒤 속도가 35% 아래로 떨어지거나 뻗음이 최대가 되는 곳
      let e = pk;
      while (e < n - w - 1 && sp[e] > sp[pk] * 0.35) e++;
      const ext = (k) => len(sub(F[k][end], F[k][root]));
      let hit = pk;
      for (let k = pk; k <= e; k++) if (ext(k) > ext(hit)) hit = k;
      const y = yaw[a];
      const r0 = toBody(sub(F[a][end], F[a][root]), y), r1 = toBody(sub(F[hit][end], F[hit][root]), y);
      const d = sub(r1, r0);
      const vel = toBody(sub(rel[pk + w], rel[pk - w]), y);
      const vl = len(vel) + 1e-9;
      const s = { clip: clip.name, limb, side, a, pk, hit, b: e, t: hit * dt, peak: sp[pk], travel: len(d), d, dir: [vel[0] / vl, vel[1] / vl, vel[2] / vl],
        bend: angle(F[hit][root], F[hit][midJ], F[hit][end]), ext: ext(hit), endY: F[hit][end][1], endRel: r1,
        shY: mid(F[hit][11], F[hit][12])[1], hipY: mid(F[hit][23], F[hit][24])[1], kneeY: F[hit][midJ][1] };
      // 나가는 동작만 (돌아오는 동작은 몸에서 멀어지지 않는다)
      const out0 = ext(a), out1 = ext(hit);
      s.gain = out1 - out0;
      s.fwd = toBody(sub(rel[hit], rel[a]), y)[2]; // 상대 쪽으로 나간 거리
      out.push(s);
      i = b + 1;
    }
  }
  out.sort((p, q) => p.t - q.t);
  return out;
}

// 움직임의 모양만 보고 종류를 정한다. 애매하면 null.
const TITLE = { '135_07': 'round', '135_11': 'side_kick' };
function labelStrike(s) {
  const sg = s.side === 'left' ? 1 : -1;
  const [dx, dy, dz] = s.dir;
  const inward = -sg * dx; // 몸 가운데 쪽으로 가는 성분
  if (s.limb === 'arm') {
    if (s.fwd < 0.15 || s.travel < 0.25) return null; // 돌아오는 팔, 작은 움직임
    const head = s.endY > s.shY - 0.12;
    if (s.bend > 135 && dz > 0.6) return head ? 'straight' : 'body_straight';
    if (s.bend < 128 && s.bend > 60 && inward > 0.55 && Math.abs(dy) < 0.5 && s.peak > 3.5) return s.endY > s.shY - 0.22 ? 'hook' : 'body_hook';
    if (s.bend < 128 && s.bend > 50 && dy > 0.6 && s.endRel[2] > 0.15 && s.endY > s.hipY + 0.3 && s.peak > 3.5) return 'uppercut';
    return null;
  }
  if (s.endY < 0.35 || s.travel < 0.5 || s.fwd < 0.25) return null;
  const hgt = () => (s.endY > s.shY - 0.2 ? 'high_kick' : s.endY > s.hipY - 0.3 ? 'middle_kick' : 'low_kick');
  const t = TITLE[s.clip];
  if (t === 'round') return hgt();
  if (t) return t;
  if (s.bend > 135 && Math.abs(dx) < 0.5 && (dz > 0.5 || (dz > 0.2 && dy > 0.5))) return 'front_kick';
  if (s.bend > 135 && inward > 0.6 && s.peak > 5) return hgt();
  return null;
}

module.exports = { loadClip, findStrikes, labelStrike, yawOf, toBody };

if (require.main === module) {
  const dir = process.argv[2];
  const tally = {};
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.bvh')).sort()) {
    const clip = loadClip(path.join(dir, f));
    const st = findStrikes(clip);
    const c = {};
    for (const s of st) { const l = labelStrike(s) || (s.limb === 'arm' ? '?arm' : '?leg'); c[l] = (c[l] || 0) + 1; tally[l] = (tally[l] || 0) + 1; }
    console.log(clip.name.padEnd(8), (clip.frames.length * clip.dt / 1000).toFixed(0).padStart(4) + 's', JSON.stringify(c));
  }
  console.log(tally);
}
