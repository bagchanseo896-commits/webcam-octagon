// 동작 시뮬레이터: 가상의 사람 뼈대로 펀치·킥·방어·일상 동작을 만들고,
// 웹캠 + MediaPipe가 내놓을 법한 관절 좌표(노이즈 포함)로 바꿔 준다.
// 체형, 거리, 카메라 높이·각도·화각, 몸 방향, 속도, 프레임 속도, 노이즈를 매번 무작위로 바꾼다.
'use strict';

function rng(seed) {
  let a = seed >>> 0;
  const f = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.range = (lo, hi) => lo + (hi - lo) * f();
  f.pick = (arr) => arr[Math.floor(f() * arr.length)];
  f.gauss = () => Math.sqrt(-2 * Math.log(f() + 1e-12)) * Math.cos(2 * Math.PI * f());
  return f;
}

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1e-9));
const rotY = (v, ang) => {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};
const smooth = (k) => k * k * (3 - 2 * k);
const DEG = Math.PI / 180;
const lerp1 = (a, b, k) => a + (b - a) * k;

// 두 마디 관절(어깨-팔꿈치-손목, 골반-무릎-발목) 역기구학
function ik(s, target, a, b, pole) {
  const d = sub(target, s);
  const L = Math.min(Math.max(len(d), Math.abs(a - b) + 1e-3), a + b - 1e-3);
  const dir = norm(d);
  const cosA = (a * a + L * L - b * b) / (2 * a * L);
  const h = a * Math.sqrt(Math.max(0, 1 - cosA * cosA));
  let pp = sub(pole, mul(dir, dot(pole, dir)));
  if (len(pp) < 1e-6) pp = [0, -1, 0];
  pp = norm(pp);
  return { mid: add(add(s, mul(dir, a * cosA)), mul(pp, h)), end: add(s, mul(dir, L)) };
}

// 기준 체형 (미터). x: 사람 기준 왼쪽, y: 위, z: 앞(카메라 쪽)
const DIM = { hipH: 0.93, hipHalf: 0.09, torso: 0.5, shHalf: 0.19, upper: 0.29, fore: 0.26, thigh: 0.44, shin: 0.43, ankleH: 0.08 };
const SGN = { left: 1, right: -1 };
const OTHER = { left: 'right', right: 'left' };

// 자세 값: 숫자와 3차원 벡터의 묶음. 키프레임 사이를 부드럽게 잇는다.
function lerpPose(a, b, k) {
  const o = {};
  for (const key in a) {
    const x = a[key], y = b[key];
    o[key] = Array.isArray(x) ? [x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k, x[2] + (y[2] - x[2]) * k] : x + (y - x) * k;
  }
  return o;
}
function poseAt(keys, t) {
  if (t <= keys[0].t) return keys[0].q;
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i].t) {
      const k = (t - keys[i - 1].t) / (keys[i].t - keys[i - 1].t || 1);
      return lerpPose(keys[i - 1].q, keys[i].q, smooth(k));
    }
  }
  return keys[keys.length - 1].q;
}

function skeleton(q, sc) {
  const D = DIM;
  const H = [q.hx, (D.hipH + q.hy) * sc, q.hz];
  const lH = add(H, [D.hipHalf * sc, 0, 0]), rH = add(H, [-D.hipHalf * sc, 0, 0]);
  const C = add(H, [q.leanX * sc, (D.torso + q.dTorso) * sc, q.leanZ * sc]);
  const lS = add(C, rotY([D.shHalf * sc, 0, 0], q.twist)), rS = add(C, rotY([-D.shHalf * sc, 0, 0], q.twist));
  const nose = add(C, rotY([0, 0.17 * sc, 0.09 * sc], q.twist * 0.5));
  const arm = (S, w, pole) => ik(S, add(S, rotY(mul(w, sc), q.twist)), D.upper * sc, D.fore * sc, rotY(pole, q.twist));
  const la = arm(lS, q.lw, q.lp), ra = arm(rS, q.rw, q.rp);
  const leg = (Hp, a, pole) => ik(Hp, [a[0] * sc + q.hx * 0, a[1] * sc, a[2] * sc], D.thigh * sc, D.shin * sc, pole);
  const ll = leg(lH, q.la, q.lkp), rl = leg(rH, q.ra, q.rkp);
  return { 0: nose, 11: lS, 12: rS, 13: la.mid, 14: ra.mid, 15: la.end, 16: ra.end, 23: lH, 24: rH, 25: ll.mid, 26: rl.mid, 27: ll.end, 28: rl.end };
}

const STRIKES = ['jab', 'straight', 'hook', 'uppercut', 'overhand', 'body_jab', 'body_straight', 'body_hook', 'elbow',
  'front_kick', 'low_kick', 'middle_kick', 'high_kick', 'side_kick', 'knee'];
const LEG_STRIKES = ['front_kick', 'low_kick', 'middle_kick', 'high_kick', 'side_kick', 'knee'];
const DEFENSE = ['duck', 'slip', 'guard', 'guard_philly', 'guard_long', 'guard_cross', 'guard_down', 'guard_one'];
const GUARD_TYPE = { guard: 'high', guard_philly: 'philly', guard_long: 'long', guard_cross: 'cross', guard_down: 'none', guard_one: 'none' };
const NEGATIVES = ['idle', 'lower_arms', 'slow_reach', 'touch_head', 'march', 'side_step', 'bounce', 'step_fwd_back', 'turn', 'feint'];

/**
 * 한 번의 동작(케이스)을 만든다.
 * @returns {{kind, side, stance, aspect, expect, frames:[{t,lm,world,phase}]}}
 */
function makeCase(seed, kind) {
  const R = rng(seed);
  // 실제 사람 동작(모션 캡처)에서 본 특징을 절반의 동작에 넣는다:
  // 몸을 더 옆으로 틀고 서고, 칠 때 몸통이 훨씬 크게 돌며, 연타 중이라 반대 손이 돌아오는 도중에 친다.
  const R2 = rng(seed * 7 + 13);
  const realStyle = R2() < 0.5;
  const TW = realStyle ? R2.range(1, 1.9) : 1;
  const sc = R.range(0.85, 1.15); // 키 약 150~200cm
  const stance = R() < 0.75 ? 'orthodox' : 'southpaw';
  const lead = stance === 'orthodox' ? 'left' : 'right';
  const rear = OTHER[lead];
  const isKick = LEG_STRIKES.includes(kind);
  const needLegs = isKick || ['march', 'side_step', 'step_fwd_back', 'bounce'].includes(kind) || R() < 0.5;

  // 어느 손/발로 하는가
  let side = R.pick(['left', 'right']);
  if (kind === 'jab' || kind === 'body_jab' || kind === 'guard_philly' || kind === 'guard_long') side = lead;
  if (kind === 'straight' || kind === 'body_straight') side = rear;
  const sg = SGN[side];

  // ----- 기본 자세 -----
  const guardW = (s) => [-SGN[s] * R.range(0.05, 0.15), R.range(-0.02, 0.12), R.range(0.14, 0.26)];
  const guardP = (s) => [SGN[s] * R.range(0.2, 0.6), -1, R.range(-0.1, 0.2)];
  const footZ = R.range(0.08, 0.2);
  const base = {
    hx: 0, hy: -R.range(0, 0.06), hz: 0, leanX: 0, leanZ: R.range(-0.02, 0.06), dTorso: 0, twist: 0,
    lw: guardW('left'), rw: guardW('right'), lp: guardP('left'), rp: guardP('right'),
    la: [R.range(0.1, 0.22), DIM.ankleH, SGN[lead] * footZ], ra: [-R.range(0.1, 0.22), DIM.ankleH, -SGN[lead] * footZ],
    lkp: [0.1, 0.2, 1], rkp: [-0.1, 0.2, 1],
  };
  const clone = (q) => lerpPose(q, q, 0);
  const W = side === 'left' ? 'lw' : 'rw', Pk = side === 'left' ? 'lp' : 'rp';
  const A = side === 'left' ? 'la' : 'ra', KP = side === 'left' ? 'lkp' : 'rkp';
  const armLen = DIM.upper + DIM.fore;

  const yaw0 = -SGN[lead] * R.range(0, 32) * DEG + R.range(-10, 10) * DEG - (realStyle ? SGN[lead] * R2.range(0, 26) * DEG : 0); // 옆으로 선 정도
  // 타격은 몸이 틀어져 있어도 화면 속 상대(카메라 방향)를 향한다
  const aim = (v, tw = 0) => rotY(v, -(yaw0 + tw));
  const pre = R.range(700, 1300); // 동작 전 대기
  const keys = [{ t: 0, q: base }, { t: pre, q: base }];
  let T = pre;
  const push = (dt, q) => { T += dt; keys.push({ t: T, q }); return q; };
  let hold = null; // 방어 자세 유지 구간 [시작, 끝]
  let impact = null; // 타격이 닿는 시각
  let yawDrift = 0, zDrift = 0, xDrift = 0, driftT = [pre, pre + 500];

  const punchBack = () => push(R.range(150, 350), base);
  // 연타: 반대 손이 방금 친 자리에서 돌아오는 도중에 이 타격이 시작된다
  let comboIn = false;
  if (realStyle && STRIKES.includes(kind) && !isKick && R2() < 0.45) {
    comboIn = true;
    const Wo = side === 'left' ? 'rw' : 'lw', so = -sg;
    const ext = clone(base);
    ext.twist = -so * R2.range(10, 45) * DEG;
    ext[Wo] = aim([-so * R2.range(0.03, 0.19), R2.range(-0.3, 0.12), armLen * R2.range(0.7, 0.97)], ext.twist);
    keys.length = 0;
    keys.push({ t: 0, q: ext }, { t: pre - R2.range(140, 300), q: ext }, { t: pre - R2.range(0, 50), q: base });
  }
  switch (kind) {
    case 'jab':
    case 'straight': {
      const q = clone(base);
      q.twist = (-sg * (kind === 'jab' ? R.range(4, 20) : R.range(12, 38)) * DEG) * TW;
      q[W] = aim([-sg * R.range(0.03, 0.19), R.range(-0.06, 0.12), armLen * R.range(0.86, 0.99)], q.twist); // 가운데 선의 상대를 향해 뻗는다
      q.leanZ += R.range(0, 0.08);
      push(R.range(90, 220), q);
      impact = T;
      if (R() < 0.4) push(R.range(20, 70), q);
      punchBack();
      break;
    }
    case 'hook': {
      const wind = clone(base);
      wind[W] = [sg * R.range(0.04, 0.2), R.range(-0.06, 0.06), R.range(0.16, 0.3)];
      wind[Pk] = [sg, R.range(-0.5, 0.1), -0.2];
      wind.twist = (sg * R.range(5, 20) * DEG) * TW;
      push(R.range(100, 220), wind);
      const q = clone(base);
      q.twist = (-sg * R.range(15, 40) * DEG) * TW;
      q.leanZ += R.range(0.04, 0.14); // 훅은 몸을 실어 안쪽으로 들어가며 친다
      q[W] = aim([-sg * R.range(0.2, 0.34), R.range(-0.04, 0.1), R.range(0.24, 0.38)], q.twist);
      q[Pk] = [sg, R.range(-0.3, 0.3), -0.2];
      push(R.range(90, 200), q);
      impact = T;
      punchBack();
      break;
    }
    case 'uppercut': {
      const dip = clone(base);
      dip[W] = [-sg * R.range(-0.04, 0.06), R.range(-0.42, -0.26), R.range(0.12, 0.26)];
      dip.hy -= R.range(0.02, 0.1);
      dip.twist = (sg * R.range(0, 15) * DEG) * TW;
      push(R.range(120, 260), dip);
      const q = clone(base);
      q.twist = (-sg * R.range(10, 30) * DEG) * TW;
      q.leanZ += R.range(0.04, 0.14);
      q[W] = aim([-sg * R.range(0.04, 0.16), R.range(0.08, 0.24), R.range(0.24, 0.4)], q.twist);
      q[Pk] = [sg * 0.3, -1, -0.3];
      push(R.range(90, 200), q);
      impact = T;
      punchBack();
      break;
    }
    case 'overhand': {
      // 오버핸드: 손이 뒤에서 머리 위로 크게 돌아 넘어와 내리꽂힌다. 팔꿈치가 높고 몸이 반대쪽으로 숙여진다
      const wind = clone(base);
      wind[W] = [sg * R.range(0.02, 0.16), R.range(0.1, 0.24), R.range(0.0, 0.12)];
      wind[Pk] = [sg, R.range(0.2, 0.8), -0.3];
      wind.twist = (sg * R.range(5, 20) * DEG) * TW;
      push(R.range(110, 220), wind);
      const arc = clone(base);
      arc.twist = (-sg * R.range(8, 20) * DEG) * TW;
      arc[W] = aim([sg * R.range(-0.04, 0.08), R.range(0.26, 0.4), R.range(0.22, 0.36)], arc.twist);
      arc[Pk] = [sg, 1, 0];
      push(R.range(60, 120), arc);
      const q = clone(base);
      q.twist = (-sg * R.range(25, 45) * DEG) * TW;
      q.leanX = -sg * R.range(0.08, 0.2);
      q.leanZ += R.range(0.06, 0.16);
      q.hy -= R.range(0.02, 0.1);
      q[W] = aim([-sg * R.range(0.1, 0.24), R.range(-0.08, 0.1), armLen * R.range(0.72, 0.9)], q.twist);
      q[Pk] = [sg, 1, 0.2];
      push(R.range(70, 140), q);
      impact = T;
      punchBack();
      break;
    }
    case 'body_jab':
    case 'body_straight': {
      // 보디 스트레이트: 무릎을 굽혀 높이를 낮추고 배 높이로 뻗는다
      const q = clone(base);
      q.twist = (-sg * (kind === 'body_jab' ? R.range(4, 20) : R.range(12, 38)) * DEG) * TW;
      q.hy -= R.range(0.06, 0.2);
      q.leanZ += R.range(0.04, 0.14);
      q[W] = aim([-sg * R.range(0.03, 0.19), -R.range(0.3, 0.5), armLen * R.range(0.84, 0.97)], q.twist);
      push(R.range(100, 230), q);
      impact = T;
      if (R() < 0.4) push(R.range(20, 70), q);
      punchBack();
      break;
    }
    case 'body_hook': {
      const wind = clone(base);
      wind[W] = [sg * R.range(0.06, 0.22), -R.range(0.26, 0.42), R.range(0.1, 0.24)];
      wind[Pk] = [sg, R.range(-0.6, -0.1), -0.3];
      wind.twist = (sg * R.range(5, 20) * DEG) * TW;
      wind.hy -= R.range(0.04, 0.14);
      push(R.range(110, 230), wind);
      const q = clone(wind);
      q.twist = (-sg * R.range(15, 40) * DEG) * TW;
      q.leanZ += R.range(0.04, 0.14);
      q.leanX = sg * R.range(0, 0.1);
      q[W] = aim([-sg * R.range(0.2, 0.34), -R.range(0.3, 0.46), R.range(0.24, 0.38)], q.twist);
      q[Pk] = [sg, R.range(-0.6, 0), -0.3];
      push(R.range(90, 200), q);
      impact = T;
      punchBack();
      break;
    }
    case 'elbow': {
      // 엘보: 손은 접어 둔 채 팔꿈치가 앞으로 가로질러 나간다
      const wind = clone(base);
      wind[W] = [sg * R.range(0, 0.1), R.range(0.0, 0.14), R.range(0.08, 0.18)];
      wind[Pk] = [sg, R.range(-0.4, 0.2), -0.4];
      wind.twist = (sg * R.range(5, 20) * DEG) * TW;
      push(R.range(100, 200), wind);
      const q = clone(base);
      q.twist = (-sg * R.range(25, 50) * DEG) * TW;
      q.leanZ += R.range(0.06, 0.16);
      q[W] = [-sg * R.range(0.2, 0.33), R.range(-0.02, 0.14), R.range(0.02, 0.12)];
      q[Pk] = [-sg * R.range(0, 0.4), R.range(-0.1, 0.5), 1];
      push(R.range(90, 190), q);
      impact = T;
      punchBack();
      break;
    }
    case 'knee': {
      // 니킥: 정강이를 접은 채 무릎이 앞으로 솟는다
      const up = R.range(220, 420);
      const q = clone(base);
      q[A] = aim([sg * R.range(0.02, 0.12), R.range(0.42, 0.72), R.range(0.08, 0.3)]);
      q[KP] = [sg * R.range(0, 0.2), R.range(0.5, 1), 1];
      q.leanZ -= R.range(0.02, 0.14);
      q.hy += R.range(0, 0.05);
      push(up, q);
      impact = T;
      if (R() < 0.3) push(R.range(20, 80), q);
      push(R.range(160, 300), base);
      break;
    }
    case 'side_kick': {
      // 옆차기: 몸을 옆으로 돌리고 무릎을 접었다가 발바닥으로 밀어 찬다
      const up = R.range(300, 520);
      const tw = sg * R.range(50, 80) * DEG;
      const ch = clone(base);
      ch[A] = [sg * R.range(0.0, 0.1), R.range(0.5, 0.72), R.range(0.05, 0.2)];
      ch[KP] = [sg * 0.3, 0.8, 0.6];
      ch.twist = (tw * 0.6) * TW;
      push(up * 0.5, ch);
      const q = clone(ch);
      q.twist = (tw) * TW;
      q.leanX = -sg * R.range(0.14, 0.3);
      q.leanZ -= R.range(0.06, 0.18);
      q.dTorso = -R.range(0, 0.05);
      q[A] = aim([sg * R.range(0.0, 0.14), DIM.hipH + R.range(-0.2, 0.18), R.range(0.66, 0.84)]);
      q[KP] = [sg * 0.6, 0.6, 0.3];
      push(up * 0.5, q);
      impact = T;
      if (R() < 0.3) push(R.range(20, 80), q);
      push(R.range(120, 220), ch);
      push(R.range(140, 260), base);
      break;
    }
    case 'front_kick':
    case 'low_kick':
    case 'middle_kick':
    case 'high_kick': {
      const up = R.range(260, 480);
      const ch = clone(base);
      ch[A] = [sg * R.range(0.08, 0.2), R.range(0.35, 0.55), R.range(0.05, 0.25)];
      ch[KP] = kind === 'front_kick' ? [sg * 0.1, 0.3, 1] : [sg * 0.8, 0.5, 0.5];
      let q = clone(ch);
      if (kind === 'front_kick') {
        q[A] = aim([sg * R.range(0.02, 0.16), DIM.hipH + R.range(-0.28, 0.12), R.range(0.62, 0.82)]);
        q.leanZ -= R.range(0.04, 0.16);
      } else {
        const hi = kind === 'high_kick', lo = kind === 'low_kick';
        if (lo) ch[A] = [ch[A][0], R.range(0.2, 0.34), ch[A][2]];
        q[A] = aim([sg * R.range(0.34, 0.62), lo ? R.range(0.2, 0.42) : DIM.hipH + (hi ? R.range(0.32, 0.7) : R.range(-0.3, 0.14)), R.range(0.25, 0.55)]);
        q[KP] = [sg * 0.6, 0.8, 0.4];
        q.leanX = -sg * (hi ? R.range(0.16, 0.32) : lo ? R.range(0, 0.1) : R.range(0.05, 0.2));
        q.dTorso = -(hi ? R.range(0.02, 0.08) : R.range(0, 0.03));
        q.twist = (sg * R.range(10, 40) * DEG) * TW;
      }
      push(up * 0.45, ch);
      if (kind === 'front_kick') {
        push(up * 0.55, q);
        impact = T;
      } else {
        // 돌려차기: 발이 옆으로 돌아 나온 뒤(q) 앞쪽 가운데의 상대를 맞힌다(hit)
        const hit = clone(q);
        hit[A] = aim([sg * R.range(-0.05, 0.2), q[A][1], R.range(0.5, 0.75)]);
        q[A] = [q[A][0], lerp1(ch[A][1], q[A][1], R.range(0.65, 0.9)), q[A][2]];
        push(up * 0.3, q);
        push(up * 0.25, hit);
        impact = T;
        q = hit;
      }
      if (R() < 0.3) push(R.range(20, 80), q);
      push(R.range(120, 220), ch);
      push(R.range(120, 240), base);
      break;
    }
    case 'duck': {
      const q = clone(base);
      q.hy -= R.range(0.22, 0.42);
      q.leanZ += R.range(0, 0.12);
      q.dTorso -= R.range(0, 0.06);
      push(R.range(180, 380), q);
      hold = [T, T + R.range(350, 700)];
      push(hold[1] - hold[0], q);
      push(R.range(200, 400), base);
      break;
    }
    case 'slip': {
      const q = clone(base);
      q.leanX = sg * R.range(0.2, 0.34);
      q.dTorso = -R.range(0.02, 0.08);
      push(R.range(150, 320), q);
      hold = [T, T + R.range(300, 600)];
      push(hold[1] - hold[0], q);
      push(R.range(200, 400), base);
      break;
    }
    case 'idle':
      push(R.range(1200, 2200), base);
      break;
    case 'guard': {
      // 가드를 올린 채 서 있기 (살짝 움직이는 정도)
      const q = clone(base);
      q.lw = guardW('left');
      q.rw = guardW('right');
      push(R.range(200, 400), q);
      hold = [pre, T + R.range(600, 1200)];
      push(hold[1] - T, q);
      break;
    }
    case 'guard_philly':
    case 'guard_long':
    case 'guard_cross': {
      const q = clone(base);
      const Wl = lead === 'left' ? 'lw' : 'rw', Pl = lead === 'left' ? 'lp' : 'rp', sl = SGN[lead];
      if (kind === 'guard_philly') {
        // 필리 쉘: 앞손은 배 앞을 가로질러 내리고, 앞어깨를 올려 턱을 가린다. 뒷손은 턱 옆
        q[Wl] = [-sl * R.range(0.2, 0.36), -R.range(0.26, 0.42), R.range(0.08, 0.2)];
        q[Pl] = [sl, -0.6, -0.2];
        q.twist = (-sl * R.range(10, 32) * DEG) * TW;
        q.leanZ -= R.range(0, 0.06);
      } else if (kind === 'guard_long') {
        // 롱 가드: 앞손을 길게 뻗어 거리를 재고, 뒷손은 턱 옆
        q[Wl] = aim([-sl * R.range(0.0, 0.16), R.range(-0.02, 0.16), armLen * R.range(0.8, 0.96)]);
      } else {
        // 크로스 가드: 두 팔을 얼굴 앞에서 교차
        q.lw = [-R.range(0.26, 0.4), R.range(0.0, 0.16), R.range(0.14, 0.24)];
        q.rw = [R.range(0.26, 0.4), R.range(-0.06, 0.12), R.range(0.14, 0.24)];
        q.lp = [0.3, -1, 0.3]; q.rp = [-0.3, -1, 0.3];
      }
      push(kind === 'guard_long' ? R.range(450, 850) : R.range(350, 700), q); // 롱 가드는 잽보다 확실히 느리게 뻗는다
      hold = [T, T + R.range(600, 1100)];
      push(hold[1] - hold[0], q);
      push(R.range(350, 700), base);
      break;
    }
    case 'guard_down':
    case 'guard_one': {
      // 두 손(guard_down) 또는 한 손(guard_one)을 내리고 있기: 가드가 아니어야 한다
      const q = clone(base);
      const low = (s) => (R() < 0.5
        ? [SGN[s] * R.range(0, 0.1), -R.range(0.4, 0.54), R.range(0, 0.12)] // 옆으로 늘어뜨림
        : [-SGN[s] * R.range(0, 0.12), -R.range(0.18, 0.38), R.range(0.12, 0.28)]); // 가슴·배 높이
      for (const s of kind === 'guard_down' ? ['left', 'right'] : [side]) q[s === 'left' ? 'lw' : 'rw'] = low(s);
      push(R.range(400, 800), q);
      hold = [T, T + R.range(500, 1000)];
      push(hold[1] - hold[0], q);
      push(R.range(400, 800), base);
      break;
    }
    case 'lower_arms': {
      const q = clone(base);
      const both = R() < 0.5;
      for (const s of both ? ['left', 'right'] : [side]) {
        q[s === 'left' ? 'lw' : 'rw'] = [SGN[s] * R.range(0, 0.1), -R.range(0.4, 0.54), R.range(0, 0.12)];
      }
      push(R.range(250, 800), q);
      push(R.range(200, 600), q);
      push(R.range(300, 800), base);
      break;
    }
    case 'slow_reach': {
      const q = clone(base);
      q[W] = [-sg * R.range(0, 0.1), R.range(-0.1, 0.1), armLen * R.range(0.85, 0.98)];
      push(R.range(850, 1500), q);
      push(R.range(700, 1200), base);
      break;
    }
    case 'touch_head': {
      const q = clone(base);
      q[W] = [-sg * R.range(0.05, 0.16), R.range(0.2, 0.3), R.range(0.08, 0.2)];
      push(R.range(350, 700), q);
      push(R.range(200, 500), q);
      push(R.range(350, 700), base);
      break;
    }
    case 'march': {
      for (let i = 0; i < 4; i++) {
        const q = clone(base);
        const k = i % 2 === 0 ? A : A === 'la' ? 'ra' : 'la';
        q[k] = [q[k][0], DIM.ankleH + R.range(0.05, 0.16), q[k][2] + R.range(-0.05, 0.1)];
        push(R.range(180, 320), q);
        push(R.range(180, 320), base);
      }
      break;
    }
    case 'side_step': {
      const q = clone(base);
      q[A] = [q[A][0] + sg * R.range(0.15, 0.3), DIM.ankleH + R.range(0.03, 0.1), q[A][2]];
      push(R.range(180, 350), q);
      xDrift = sg * R.range(0.2, 0.35);
      driftT = [pre, T + 300];
      push(R.range(250, 450), base);
      break;
    }
    case 'bounce': {
      for (let i = 0; i < 5; i++) {
        const q = clone(base);
        q.hy += R.range(0.03, 0.07);
        push(R.range(120, 200), q);
        push(R.range(120, 200), base);
      }
      break;
    }
    case 'step_fwd_back':
      zDrift = R.pick([-1, 1]) * R.range(0.2, 0.4);
      driftT = [pre, pre + R.range(350, 700)];
      push(R.range(900, 1400), base);
      break;
    case 'turn':
      yawDrift = R.pick([-1, 1]) * R.range(12, 30) * DEG;
      driftT = [pre, pre + R.range(400, 800)];
      push(R.range(900, 1400), base);
      break;
    case 'feint': {
      // 어깨만 살짝 넣는 속임 동작: 팔은 조금만 나간다
      const q = clone(base);
      q[W] = [q[W][0], q[W][1], q[W][2] + R.range(0.05, 0.12)];
      q.twist = (-sg * R.range(5, 15) * DEG) * TW;
      push(R.range(100, 200), q);
      push(R.range(150, 300), base);
      break;
    }
    default:
      throw new Error('unknown kind ' + kind);
  }
  push(R.range(500, 800), base);
  const total = T;

  // ----- 카메라와 사람 위치 -----
  const aspect = R() < 0.75 ? 16 / 9 : 4 / 3;
  const hfov = R.range(55, 78) * DEG;
  const f = 0.5 / Math.tan(hfov / 2); // 화면 폭 기준 초점거리
  const vfov = 2 * Math.atan(Math.tan(hfov / 2) / aspect);
  const height = 1.75 * sc;
  const minFull = (height * 1.12) / (2 * Math.tan(vfov / 2)); // 전신이 들어오는 최소 거리
  let D = needLegs ? R.range(minFull, minFull + 1.6) : R.range(Math.max(1.1, minFull * 0.5), minFull + 1.2);
  const camH = R.range(0.7, 1.5);
  const full = needLegs || D >= minFull;
  let aimK = full ? R.range(0.46, 0.56) : R.range(0.72, 0.8);
  let tiltErr = R.range(-3, 3) * DEG;
  const maxD = D + 1.5;
  let pitch = 0; // 카메라가 위/아래로 기울어진 각도
  for (let i = 0; i < 40; i++) {
    pitch = Math.atan2(height * aimK - camH, D) + tiltErr;
    // 발끝(상반신만 찍는 경우에는 골반)과 머리끝이 화면 안에 들어올 때까지 뒤로 물러선다
    const yImg = (py, pz) => {
      const vy = py - camH, vz = D - pz;
      return 0.5 - (f * aspect * (vy * Math.cos(pitch) + vz * Math.sin(pitch))) / (-vy * Math.sin(pitch) + vz * Math.cos(pitch));
    };
    if (yImg(full ? 0 : DIM.hipH * sc * 0.97, 0.25) < 0.96 && yImg(height * 1.02, 0) > 0.03) break;
    if (D < maxD) D += 0.15;
    else {
      // 더 물러설 수 없으면 카메라 방향을 몸 가운데로 맞춘다
      tiltErr *= 0.5;
      aimK += ((full ? 0.5 : 0.76) - aimK) * 0.5;
      if (i > 30) D += 0.15;
    }
  }
  const ox = R.range(-0.25, 0.25) * D * 0.3;
  const bobA = R.range(0, 0.015), bobF = R.range(0.8, 2.2), bobP = R.range(0, 6.28);
  const swayA = R.range(0, 0.012), swayF = R.range(0.3, 1.2);

  // ----- 센서 특성 -----
  const ENV = typeof process !== 'undefined' && process.env ? process.env : {}; // 시험용: FPS=<고정 프레임 수>, LOWFPS=1 (느린 컴퓨터도 섞기)
  const fps = ENV.FPS ? +ENV.FPS : R.pick(ENV.LOWFPS ? [12, 14, 16, 18, 20, 24, 30, 30, 30, 45, 60] : [20, 24, 30, 30, 30, 30, 45, 60]) * R.range(0.85, 1.05);
  const nScr = R.range(0.0008, 0.0045); // 화면 좌표 떨림 (폭 대비)
  const nXY = R.range(0.004, 0.014), nZ = R.range(0.01, 0.04); // 3D 좌표 떨림 (m)
  const zComp = R.range(ENV.ZCW ? +ENV.ZCW : 0.7, 1.0); // MediaPipe는 깊이를 실제보다 얕게 추정하는 경향
  const lag = R.range(0.5, 1.0); // 추적 필터의 지연 (1이면 지연 없음)
  const cp = Math.cos(pitch), sp = Math.sin(pitch);

  const frames = [];
  let prev = null;
  let t = R.range(0, 1000 / fps);
  const IDS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
  const dummy = { x: 0.5, y: 0.5, z: 0, visibility: 0 };
  while (t < total) {
    const q = clone(poseAt(keys, t));
    q.hy += bobA * Math.sin((bobF * t * 6.283) / 1000 + bobP);
    q.leanX += swayA * Math.sin((swayF * t * 6.283) / 1000);
    const sk = skeleton(q, sc);
    const dk = smooth(Math.min(1, Math.max(0, (t - driftT[0]) / (driftT[1] - driftT[0] || 1))));
    const yaw = yaw0 + yawDrift * dk;
    const cam = {};
    for (const i of IDS) {
      let p = rotY(sk[i], yaw);
      p = [p[0] + ox + xDrift * dk, p[1], p[2] + zDrift * dk];
      // 카메라 좌표: 오른쪽 x, 위 y, 깊이 d
      const vy = p[1] - camH, vz = D - p[2];
      cam[i] = [p[0], vy * cp + vz * sp, -vy * sp + vz * cp];
    }
    const hip = mul(add(cam[23], cam[24]), 0.5);
    const lm = new Array(33).fill(dummy), world = new Array(33).fill(dummy);
    for (const i of IDS) {
      const c = cam[i];
      const blur = i >= 13 && i <= 16 ? 1.5 : 1;
      let x = 0.5 + (f * c[0]) / c[2] + R.gauss() * nScr * blur;
      let y = 0.5 - (f * aspect * c[1]) / c[2] + R.gauss() * nScr * aspect * blur;
      let wx = c[0] - hip[0] + R.gauss() * nXY;
      let wy = -(c[1] - hip[1]) + R.gauss() * nXY;
      let wz = (c[2] - hip[2]) * zComp + R.gauss() * nZ;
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
    // 노이즈 없는 실제 위치 (정확도 측정용)
    const truth = {};
    for (const i of IDS) truth[i] = { x: cam[i][0] - hip[0], y: -(cam[i][1] - hip[1]), z: cam[i][2] - hip[2] };
    prev = { lm, world };
    frames.push({ t, lm, world, truth, hold: hold ? t >= hold[0] + 60 && t <= hold[1] : false, base: !comboIn && t < pre - 80 });
    t += (1000 / fps) * R.range(0.85, 1.2);
  }

  const expect = STRIKES.includes(kind) ? kind + '/' + side : null;
  return { kind, side, stance, aspect, expect, frames, hasHold: !!hold, impact, guardType: GUARD_TYPE[kind] || null, meta: { fps, lag, zComp, yaw: yaw0 / DEG, D, sc, nZ, nScr, full } };
}

module.exports = { makeCase, STRIKES, LEG_STRIKES, DEFENSE, NEGATIVES, GUARD_TYPE, rng };
