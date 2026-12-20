// 몸 매핑: 웹캠 관절 좌표를 1인칭 게임 속 내 머리·손·발 위치로 옮긴다.
// 인식된 모션을 재생하는 게 아니라 실제 움직임을 그대로 따라가고, 보정만 얹는다.
//   1) 깊이 복원: 웹캠은 앞뒤 거리를 잘 못 재므로, 팔·다리 뼈 길이로 앞으로 뻗은 정도를 계산한다
//   2) 떨림 제거: 느릴 때는 부드럽게, 빠를 때는 지연 없이 따라가는 필터(One Euro)
// 좌표계(미터): 원점 = 평소 눈 위치, X = 내 오른쪽, Y = 위, Z = 뒤 (앞으로 뻗으면 Z가 음수)
(function (root) {
  'use strict';

  const REST_ON = !(typeof process !== 'undefined' && process.env && process.env.RZ === '0'); // 쉬는 손 깊이 보정
  const PERSP_H = !(typeof process !== 'undefined' && process.env && process.env.PH === '0'); // 높이를 원근 보정해서 잰다
  const P = {
    nose: 0, lEye: 2, rEye: 5, lEar: 7, rEar: 8, lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16,
    lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnkle: 27, rAnkle: 28,
  };
  const LIMBS = {
    leftHand: { a: P.lShoulder, b: P.lElbow, c: P.lWrist, arm: true, side: 'left' },
    rightHand: { a: P.rShoulder, b: P.rElbow, c: P.rWrist, arm: true, side: 'right' },
    leftFoot: { a: P.lHip, b: P.lKnee, c: P.lAnkle, arm: false, side: 'left' },
    rightFoot: { a: P.rHip, b: P.rKnee, c: P.rAnkle, arm: false, side: 'right' },
  };

  // 속도에 따라 부드러움을 바꾸는 필터
  class OneEuro {
    constructor(minCutoff, beta) {
      this.minCutoff = minCutoff;
      this.beta = beta;
      this.x = null;
      this.dx = 0;
    }
    static alpha(cutoff, dt) {
      const tau = 1 / (2 * Math.PI * cutoff);
      return 1 / (1 + tau / dt);
    }
    filter(v, dt) {
      if (this.x === null) {
        this.x = v;
        return v;
      }
      const dx = (v - this.x) / dt;
      this.dx += (dx - this.dx) * OneEuro.alpha(1.5, dt);
      const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
      this.x += (v - this.x) * OneEuro.alpha(cutoff, dt);
      return this.x;
    }
  }
  class Vec3Filter {
    constructor(minCutoff, beta) {
      this.f = [new OneEuro(minCutoff, beta), new OneEuro(minCutoff, beta), new OneEuro(minCutoff, beta)];
    }
    set(minCutoff, beta) {
      for (const f of this.f) {
        f.minCutoff = minCutoff;
        f.beta = beta;
      }
    }
    filter(p, dt) {
      // 앞뒤(z)는 웹캠이 가장 못 재는 방향이라 더 부드럽게 한다
      this.f[2].minCutoff = this.f[0].minCutoff * 0.6;
      return { x: this.f[0].filter(p.x, dt), y: this.f[1].filter(p.y, dt), z: this.f[2].filter(p.z, dt) };
    }
  }

  const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const lerp = (a, b, k) => a + (b - a) * k;

  class BodyMapper {
    constructor(opts = {}) {
      this.assist = opts.assist === undefined ? 0.5 : opts.assist; // 보정 강도 0(날것) ~ 1(강하게)
      this.aspect = opts.aspect || 1;
      this.reachGain = opts.reachGain || 2.2; // 가드 거리(reachFree)를 넘어 뻗은 만큼을 키워 상대에게 닿게 한다
      this.screenReach = opts.screenReach === undefined ? 1 : opts.screenReach; // 화면에서 잰 뻗은 거리를 쓰는 정도 (0이면 끔)
      this.focal = opts.focal || 0.87; // 초점거리 / 화면 너비 (일반 웹캠 시야각 약 60도)
      this.stepGain = opts.stepGain === undefined ? 2.5 : opts.stepGain; // 앞뒤 걸음 확대 배율
      this.maxFwd = opts.maxFwd === undefined ? 0.4 : opts.maxFwd; // 앞으로 갈 수 있는 한계 (상대와의 거리 - 0.3m)
      this.reachFree = 0.22; // 이 거리까지는 실제 그대로 (가드 자세가 상대에게 닿지 않게)
      this.spread = opts.spread || 1.5; // 손을 좌우로 벌려 시야를 덜 가리게 한다
      this.handScale = opts.handScale || 1.25; // 손을 조금 크게 그려 잘 보이게 한다
      this.minVis = 0.5;
      this.depthBlend = opts.depthBlend === undefined ? (typeof process !== 'undefined' && process.env.DB ? +process.env.DB : 0.5) : opts.depthBlend;
      this.lockBase = !!opts.lockBase; // 기준 자세를 잡은 뒤에는 기준 위치가 저절로 따라오지 않게 한다 (걸어간 자리에 그대로 있게)
      this.reset();
    }

    // 걸음 확대 곡선: 4cm까지는 무시, 그 뒤 20cm에 걸쳐 배율이 1배에서 stepGain배로 올라간다
    amp(m) {
      const a = Math.abs(m) - 0.04;
      if (a <= 0) return 0;
      const k = Math.min(1, a / 0.2), sm = k * k * (3 - 2 * k);
      return Math.sign(m) * a * (1 + (this.stepGain - 1) * sm);
    }

    reset() {
      this.bone = {}; // 뼈 길이 추정 (m)
      this.filters = {};
      this.prev = {};
      this.held = {};
      this.bone2 = {};
      this.faceD = null; this.faceD0 = null; this.moveOff = 0; this.iris = false; this.distSource = 'body';
      this.faceCal = { h: 92, v: 185 }; // 눈꼬리 사이, 이마~턱 (mm, 홍채로 보정되기 전 평균값)
      this.sideBase = null; this.sideShift = 0; this.sideHip = null; this.lastMove = undefined; this.sideAmpF = undefined;
      this.handBase = {};
      this.camDist = null;
      this.headHold = null;
      this.base = null;
      this.scale = null;
      this.scale0 = null; // 시작할 때의 몸 크기 (앞뒤 이동 기준)
      this.width3d = null;
      this.lastT = null;
      this.headZ = null;
      this.rot = null;
      this.rotF = null;
      this.pitch0 = null;
      this.hands = {};
      this.out = null;
    }

    limbLen(key, i, measured, typical) {
      // 뼈 길이: 측정값의 최댓값을 천천히 잊으면서 기억한다 (옆으로 뻗었을 때가 가장 정확)
      const id = key + i;
      const cur = this.bone[id] === undefined ? typical : this.bone[id];
      // 떨림 한 번에 길이가 튀지 않게, 더 길게 측정돼도 조금씩만 늘린다
      const EB = typeof process !== 'undefined' && process.env ? process.env : {};
      const next = measured > cur ? cur + (measured - cur) * +(EB.BR || 0.04) : cur * +(EB.BD || 0.9997);
      this.bone[id] = Math.min(Math.max(next, typical * 0.8), typical * 1.3);
      return this.bone[id];
    }

    /**
     * 얼굴 관절로 카메라까지 거리(m)를 잰다. 사람 홍채 지름은 거의 누구나 11.7mm라는 점을 쓴다 (MediaPipe Iris 방식).
     * 홍채는 멀리서 몇 픽셀밖에 안 돼 떨리므로, 홍채로는 내 얼굴의 실제 크기(눈꼬리 사이, 이마~턱)를 천천히 배우고
     * 매 프레임 거리는 훨씬 크게 보이는 얼굴 크기로 잰다. 고개를 돌리면 한쪽 길이만 줄어들므로 둘 중 가까운 값을 쓴다.
     * @returns {number|null} 얼굴을 쓸 수 없으면 null
     */
    faceDistance(face, raw, dt) {
      if (!face || face.length < 468) return null;
      const A = this.aspect, d = (i, j) => Math.hypot(face[i].x - face[j].x, (face[i].y - face[j].y) / A);
      const sh = d(33, 263), sv = d(10, 152);
      if (!(sh > 0.008) || !(sv > 0.015)) return null;
      // 가드 자세에서는 손이 늘 얼굴 앞에 있으므로 얼굴 자체는 계속 쓴다. 다만 손목이 얼굴 근처일 때는 홍채 보정(배우기)만 쉰다
      const nose = raw[0];
      let clear = true;
      for (const w of [raw[P.lWrist], raw[P.rWrist]]) {
        if (w && nose && Math.hypot(w.x - nose.x, (w.y - nose.y) / A) < sv * 0.9) clear = false;
      }
      const C = this.faceCal;
      if (face.length >= 478) {
        const iris = (d(469, 471) + d(470, 472) + d(474, 476) + d(475, 477)) / 4;
        if (clear && iris > 0.002) {
          this.iris = true;
          // 정면일 때 비율이 가장 크다: 큰 값은 빨리, 작은 값은 아주 천천히 받아들인다
          const learn = (k, v) => { if (v > 40 && v < 260) C[k] += (v - C[k]) * Math.min(1, dt / (v > C[k] ? 1.5 : 30)); };
          learn('h', (sh / iris) * 11.7);
          learn('v', (sv / iris) * 11.7);
        }
      }
      // 거리 = 초점거리 x 실제 크기 / 화면 크기 (화면 너비를 1로 둔 단위)
      // 얼굴 모양이 말이 안 되게 찌그러졌으면(가려져서 잘못 잡힌 경우) 버린다
      const shape = (sh / C.h) / (sv / C.v);
      if (shape < 0.45 || shape > 1.6) return null;
      const D = Math.min((this.focal * C.h) / 1000 / sh, (this.focal * C.v) / 1000 / sv);
      // 한 프레임에 거리가 25% 넘게 튀면 잘못 잡힌 것으로 본다 (3번 연속이면 받아들인다)
      if (this.faceD !== null && Math.abs(D / this.faceD - 1) > 0.25 && (this.faceBad = (this.faceBad || 0) + 1) < 3) return null;
      this.faceBad = 0;
      return D;
    }

    /**
     * @param {Array} raw 화면 좌표 관절 (x,y 0~1, visibility)
     * @param {Array} world 3D 관절 (m, 골반 원점, x 화면 오른쪽, y 아래, z 카메라 쪽이 음수)
     * @param {number} t ms
     * @param {object} [hands] 손가락 관절 { left: {world:[21]}, right: {...} } (없어도 된다)
     */
    update(raw, world, t, hands) {
      const ok = (i) => raw[i] && (raw[i].visibility === undefined || raw[i].visibility >= this.minVis);
      if (!raw || !world || !ok(P.lShoulder) || !ok(P.rShoulder)) return this.out;
      const dt = this.lastT === null ? 1 / 30 : Math.min(Math.max((t - this.lastT) / 1000, 0.004), 0.2);
      this.lastT = t;
      const a = this.assist;
      const sizeK = Math.min(Math.max(d3(world[P.lShoulder], world[P.rShoulder]) / 0.38, 0.75), 1.3);
      const depthBlend = this.depthBlend; // 뼈 길이로 복원한 깊이를 얼마나 믿을지 (실제 동작으로 재 보니 0.8은 가드한 손을 너무 앞으로 내보냈다)
      // 가만히 있을 때는 강하게 고르게 해서 떨림을 없애고, 빠르게 움직일 때는 바로 따라간다
      const cutoff = lerp(2.6, 0.8, a);
      const beta = lerp(7, 4.5, a);

      const sMid = {
        x: (world[P.lShoulder].x + world[P.rShoulder].x) / 2,
        y: (world[P.lShoulder].y + world[P.rShoulder].y) / 2,
        z: (world[P.lShoulder].z + world[P.rShoulder].z) / 2,
      };
      const hMid = {
        x: (world[P.lHip].x + world[P.rHip].x) / 2,
        y: (world[P.lHip].y + world[P.rHip].y) / 2,
        z: (world[P.lHip].z + world[P.rHip].z) / 2,
      };

      // ---- 머리: 화면에서 코가 움직인 만큼 게임 속 시점도 움직인다 (숙이기·피하기가 그대로 반영) ----
      const head = { x: 0, y: 0, z: 0 };
      if (ok(P.nose)) {
        const nx = raw[P.nose].x, ny = raw[P.nose].y / this.aspect;
        const sx = raw[P.lShoulder].x - raw[P.rShoulder].x, sy = (raw[P.lShoulder].y - raw[P.rShoulder].y) / this.aspect;
        const w2 = Math.hypot(sx, sy);
        const w3xy = Math.hypot(world[P.lShoulder].x - world[P.rShoulder].x, world[P.lShoulder].y - world[P.rShoulder].y);
        // 화면 길이 / 미터: 어깨, 몸통 옆선, 골반을 함께 써서 몸을 틀어도 흔들리지 않게 한다
        let sum2 = w2, sum3 = w3xy;
        if (ok(P.lHip) && ok(P.rHip)) {
          for (const [i, j] of [[P.lShoulder, P.lHip], [P.rShoulder, P.rHip], [P.lHip, P.rHip]]) {
            sum2 += Math.hypot(raw[i].x - raw[j].x, (raw[i].y - raw[j].y) / this.aspect);
            sum3 += Math.hypot(world[i].x - world[j].x, world[i].y - world[j].y);
          }
        }
        const k = sum2 / Math.max(sum3, 0.08);
        this.scale = this.scale === null ? k : this.scale + (k - this.scale) * Math.min(1, dt / 0.3);
        // 앞뒤 이동: 화면에서 몸이 커지면 카메라(상대) 쪽으로 다가간 것
        if (this.scale0 === null) {
          this.scale0 = this.scale;
          this.t0 = t;
        }
        const settling = t - this.t0 < 1500; // 처음 1.5초는 기준 크기를 잡는 시간
        const camDist = this.camDist = 0.75 / this.scale0; // 카메라까지 거리 추정 (m)
        let move = settling ? 0 : camDist * (1 - this.scale0 / this.scale);
        // 얼굴이 보이면 눈동자(홍채) 크기로 잰 거리로 앞뒤 이동을 구한다. 손이 얼굴을 가리면 몸통 크기로 잰 값으로 잇는다
        const fd = this.faceDistance(hands && hands.face, raw, dt);
        if (fd !== null) {
          this.faceD = this.faceD === null ? fd : this.faceD + (fd - this.faceD) * Math.min(1, dt / 0.15);
          if (this.faceD0 === null) this.faceD0 = this.faceD;
          const mf = this.faceD0 - this.faceD;
          if (settling || !this.lockBase) this.faceD0 += (this.faceD - this.faceD0) * Math.min(1, dt / (settling ? 0.4 : 60));
          if (!settling) {
            this.moveOff += (mf - move - this.moveOff) * Math.min(1, dt / 0.5);
            move = mf;
          }
          this.camDist = this.faceD;
          this.distSource = this.iris ? 'iris' : 'face';
        } else {
          move += this.moveOff;
          this.distSource = 'body';
        }
        // 숙이는 동안에는 얼굴·몸통 크기가 달라 보여 거리가 바뀐 것처럼 읽힌다: 8cm 넘게 숙였으면 숙이기 직전 값을 유지한다
        // 높이는 카메라 중심선에서 잰 실제 높이(m)로 본다: 화면 위치 / 크기. 카메라가 머리보다 낮으면 다가갈 때 머리가 화면 위로 올라가는데,
        // 화면 위치만 보면 그걸 일어선 것으로 읽어 시야가 갑자기 높아진다
        const cy = 0.5 / this.aspect, hNow = PERSP_H ? -(ny - cy) / this.scale : 0;
        const duckNow = this.base ? (PERSP_H ? hNow - this.base.h : -(ny - this.base.y) / this.scale) : 0;
        if (duckNow < -0.08 && this.lastMove !== undefined) move = this.lastMove;
        else this.lastMove = move;
        // 실제 걸음 확대: 작은 움직임(상체 흔들림, 체중 이동)은 거의 그대로 두고, 확실히 걸은 만큼만 stepGain배로 키운다.
        // 그래야 제자리에서는 화면이 출렁이지 않고, 한 걸음 디디면 원하는 만큼 다가간다. 상대 바로 앞(maxFwd)에서 멈춘다
        head.z = -Math.max(-1.5, Math.min(this.maxFwd, this.amp(move)));
        if (settling || !this.lockBase) this.scale0 += (this.scale - this.scale0) * Math.min(1, dt / (settling ? 0.4 : 60)); // 기준은 아주 천천히 따라간다
        if (!this.base) this.base = { x: nx, y: ny, h: hNow };
        if (this.base.h === undefined) this.base.h = hNow;
        head.x = -(nx - this.base.x) / this.scale; // 화면 오른쪽 = 내 왼쪽
        head.y = PERSP_H ? hNow - this.base.h : -(ny - this.base.y) / this.scale;
        // 선 자세보다 높이 올라가는 일은 거의 없다 (까치발 정도): 그보다 높게 읽히면 카메라 쪽으로 다가가거나 몸을 숙였다 편 착시다
        if (head.y > 0.05) head.y = 0.05 + (head.y - 0.05) * 0.15;
        // 사이드 스텝 확대: 골반(안 보이면 어깨) 중심이 옆으로 움직인 만큼을 걸음 배율로 키운다. 머리만 기울이는 피하기는 그대로 1배
        const hipOk = ok(P.lHip) && ok(P.rHip);
        const cx = hipOk ? (raw[P.lHip].x + raw[P.rHip].x) / 2 : (raw[P.lShoulder].x + raw[P.rShoulder].x) / 2;
        if (this.sideBase === null || this.sideHip !== hipOk) { this.sideBase = cx + (this.sideShift || 0) * this.scale; this.sideHip = hipOk; }
        let side = -(cx - this.sideBase) / this.scale;
        this.sideShift = side;
        if (!this.lockBase) this.sideBase += (cx - this.sideBase) * Math.min(1, dt / 60);
        // 주먹을 지르는 동안에는 몸이 쏠려도 옆걸음으로 키우지 않는다 (지른 주먹이 옆으로 빗나가지 않게)
        const sideAmp = Math.max(-1.2, Math.min(1.2, this.amp(side) - side));
        const punching = this.punchT !== undefined && t - this.punchT < 250;
        this.sideAmpF = this.sideAmpF === undefined ? sideAmp : this.sideAmpF + (sideAmp - this.sideAmpF) * Math.min(1, dt / (punching ? 1.2 : 0.15));
        head.x += this.sideAmpF;
        // 평소 위치는 천천히 따라간다. 크게 움직인 동안(피하는 중)에는 거의 멈춘다
        const moved = Math.hypot(head.x, head.y);
        const follow = this.lockBase && !settling ? Math.min(1, dt / 45) : Math.min(1, dt / (moved > 0.08 ? 8 : 1.5));
        this.base.x += (nx - this.base.x) * follow;
        this.base.y += (ny - this.base.y) * follow;
        this.base.h += (hNow - this.base.h) * follow;
      }
      // 시점은 손보다 훨씬 차분하게: 1cm 안쪽의 흔들림은 버리고, 천천히 따라간다
      const hd = this.headHold || (this.headHold = { x: 0, y: 0, z: 0 });
      for (const k of ['x', 'y', 'z']) { const d = head[k] - hd[k]; if (Math.abs(d) > 0.01) hd[k] += d - Math.sign(d) * 0.01; }
      const headF = this.filt('head', { x: hd.x, y: hd.y, z: hd.z }, dt, 0.7, 3);
      const headRot = this.headRotation(raw, ok, dt);
      // 펀치와 걸음 구분: 주먹을 지르면 상체가 쏠려 걸음처럼 읽힌다. 손이 빠른 동안과 직후 0.25초는 걸음을 천천히만 따라간다
      const pl = this.out && this.out.limbs;
      const hs = pl ? Math.max(pl.leftHand ? pl.leftHand.speed : 0, pl.rightHand ? pl.rightHand.speed : 0) : 0;
      if (hs > 2.2) this.punchT = t;
      const stepTau = this.punchT !== undefined && t - this.punchT < 250 ? 1.2 : 0.18;
      headF.z = this.headZ = this.headZ === undefined || this.headZ === null ? head.z : this.headZ + (head.z - this.headZ) * Math.min(1, dt / stepTau);

      // ---- 팔·다리 ----
      // 발목·무릎이 화면 밖이면 추정값일 뿐이다: 그런 다리로는 킥을 만들지 않는다 (서 있기만 해도 킥이 나가던 원인)
      const inFrame = (i) => raw[i].y < 0.985 && raw[i].y > 0 && raw[i].x > 0.01 && raw[i].x < 0.99;
      const out = { t, head: headF, headRot, limbs: {}, legsVisible: ok(P.lAnkle) && ok(P.rAnkle) && ok(P.lKnee) && ok(P.rKnee) && inFrame(P.lAnkle) && inFrame(P.rAnkle) && inFrame(P.lKnee) && inFrame(P.rKnee) };
      for (const key in LIMBS) {
        const L = LIMBS[key];
        // 손이 얼굴 가까이 가면 손목이 잘 안 보인다고 나오지만 위치 추정은 계속 쓸 만하다.
        // 그래서 팔은 어깨만 확실하면 낮은 확신도까지 받아 주고, 그래도 놓치면 0.8초 동안 마지막 자리를 지킨다.
        const okLo = (i) => raw[i] && (raw[i].visibility === undefined || raw[i].visibility >= 0.12);
        let visible = L.arm ? ok(L.a) && okLo(L.b) && okLo(L.c) : ok(L.a) && ok(L.b) && ok(L.c) && out.legsVisible;
        const held = this.held[key];
        if (!visible && L.arm && held && t - held.t < 800) {
          out.limbs[key] = Object.assign({}, held.limb, { vel: { x: 0, y: 0, z: 0 }, speed: 0, heldOver: true });
          continue;
        }
        this.signS = this.signS || {}; this.sx = this.sx || {}; this.handAx = this.handAx || {}; this.bendF = this.bendF || {};
        const ENVB = typeof process !== 'undefined' && process.env ? process.env : {};
        const BEND_C = +(ENVB.BC || 2.5), BEND_B = +(ENVB.BB || 0.6), SPIKE_ON = ENVB.SPK !== '0', SIGN_ON = ENVB.SG !== '0', SIGN_TAU = +(ENVB.SGT || 0.07), SIGN_HI = +(ENVB.SGH || 0.08), SIGN_LO = +(ENVB.SGL || 0.04);
        const typ = L.arm ? [0.29 * sizeK, 0.26 * sizeK] : [0.44 * sizeK, 0.43 * sizeK];
        const pa = world[L.a], pb = world[L.b], pc = world[L.c];
        const l1 = this.limbLen(key, 1, d3(pa, pb), typ[0]);
        const l2 = this.limbLen(key, 2, d3(pb, pc), typ[1]);
        // 깊이 복원: 화면에 보이는 길이가 뼈 길이보다 짧으면 그만큼 앞(또는 뒤)으로 뻗은 것
        const lift = (p, q, len, depthBlend, sk) => {
          const dxy = Math.hypot(q.x - p.x, q.y - p.y);
          const zmag = Math.sqrt(Math.max(len * len - dxy * dxy, 0));
          const dzRaw = q.z - p.z;
          // 확실히 뒤쪽일 때만 뒤로 본다. 경계 근처에서 웹캠 깊이가 떨리면 앞뒤가 프레임마다 뒤집혀 손이 수십 cm씩 튀므로,
          // 잠깐 평균한 값으로 보고, 한번 정해진 쪽은 확실히 넘어갈 때까지 유지한다
          const st = this.signS[sk] || (this.signS[sk] = { z: dzRaw, s: dzRaw > 0.06 ? 1 : -1 });
          st.z += (dzRaw - st.z) * (1 - Math.exp(-dt / SIGN_TAU));
          if (st.s < 0 && st.z > SIGN_HI) st.s = 1; else if (st.s > 0 && st.z < SIGN_LO) st.s = -1;
          const sign = SIGN_ON ? st.s : dzRaw > 0.06 ? 1 : -1;
          // 거의 옆으로 뻗은 자세에서는 계산이 떨림에 민감하므로 웹캠 깊이를 그대로 쓴다
          const fore = 1 - Math.min(dxy / len, 1);
          const k = Math.min(Math.max((fore - 0.04) / 0.22, 0), 1);
          return lerp(dzRaw, sign * zmag, depthBlend * k * k * (3 - 2 * k));
        };
        // 가만히 가드한 손은 깊이 복원을 약하게(앞으로 튀어나오지 않게), 빠르게 움직이는 손은 강하게(주먹이 끝까지 나가게) 한다.
        // 다리는 항상 강하게 하는 쪽이 잘 맞는다
        let dB = 0.8;
        if (L.arm) {
          const pl0 = this.out && this.out.limbs[key];
          const act = Math.min(Math.max(((pl0 ? pl0.speed : 0) - 0.8) / 1.6, 0), 1);
          this.act = this.act || {};
          // 움직임이 멎은 뒤 0.3초에 걸쳐 풀린다. 올라갈 때도 한 번에 뛰지 않게 한다 (천천히 내민 손이 갑자기 앞으로 튀어나가지 않게)
          const a0 = this.act[key] || 0, RISE = +(ENVB.AR || 0.06);
          this.act[key] = Math.max(Math.min(act, a0 + dt / RISE), a0 - dt / 0.3);
          dB = lerp(this.depthBlend, 0.9, this.act[key]);
        }
        let bz = pa.z + lift(pa, pb, l1, dB, key + '1');
        let cz = bz + lift(pb, pc, l2, dB, key + '2');
        let reach = Math.max(0, pa.z - cz);
        if (L.arm && this.scale && this.screenReach > 0) {
          // ---- 뻗은 거리를 화면에서 직접 잰다 ----
          // 웹캠의 깊이 값은 믿기 어렵다. 대신 화면에 보이는 팔 길이는 정확하다:
          // 팔이 카메라 쪽을 향할수록 화면에서는 짧아 보이므로, 줄어든 만큼이 앞으로 뻗은 거리다.
          const sc = this.scale, A = this.aspect;
          const q = (i) => ({ x: raw[i].x / sc, y: raw[i].y / A / sc });
          const qa = q(L.a), qb = q(L.b), qc = q(L.c);
          const l1s = Math.hypot(qb.x - qa.x, qb.y - qa.y), l2s = Math.hypot(qc.x - qb.x, qc.y - qb.y);
          // 뼈 길이는 3D 자세에서 배운 값을 쓴다 (화면 길이의 최댓값을 쓰면 떨림 때문에 점점 부풀어 가드도 뻗은 것으로 보인다)
          const B = { l1: l1, l2: l2 };
          const fw = (l, Lb) => {
            const r = Math.min(l / Lb, 1);
            const k = Math.min(Math.max((1 - r - 0.1) / 0.2, 0), 1); // 조금 짧아 보이는 정도는 떨림으로 본다
            return Lb * Math.sqrt(1 - r * r) * k * k * (3 - 2 * k);
          };
          // 방향(앞인지)은 웹캠 깊이의 부호를 믿고, 얼마나 뻗었는지는 화면에서 잰 값을 믿는다.
          // 깊이가 '조금이라도 앞'이라고 할 때만 화면 값을 쓴다 (가드나 팔을 뒤로 당긴 자세가 앞으로 튀어나가지 않게)
          const wgt = (dz) => { const k = Math.min(Math.max((-dz - 0.02) / 0.05, 0), 1) * this.screenReach; return k * k * (3 - 2 * k); };
          const w1 = wgt(pb.z - pa.z), w2 = wgt(pc.z - pb.z);
          const e0 = pa.z - bz, f0 = bz - cz; // 깊이 값으로 구한 위팔·아래팔의 앞쪽 성분
          const MG = typeof process !== 'undefined' && process.env.MG ? +process.env.MG : 0; // 이만큼 넘게 차이 날 때만 화면 값을 따른다 (작은 차이는 떨림)
          let elbowS = e0 + Math.max(0, fw(l1s, B.l1) - e0 - MG) * w1;
          let reachS = elbowS + f0 + Math.max(0, fw(l2s, B.l2) - f0 - MG) * w2;
          // 손이 카메라에 가까워지면 화면에서 커진다: 손 크기로도 잰다 (손가락 추적이 켜져 있을 때)
          const hd = hands && hands[L.side];
          if (hd && hd.lm && hd.lm.length >= 18) {
            const h = hd.lm, hl = (i, j) => Math.hypot(h[i].x - h[j].x, (h[i].y - h[j].y) / A) / sc;
            const size = Math.max(hl(0, 9), hl(5, 17) * 1.15);
            const hb = this.handBase;
            if (hb[key] === undefined) hb[key] = size;
            if (reachS < 0.12) hb[key] += (size - hb[key]) * Math.min(1, dt / 1.2); // 가드 때의 손 크기를 기준으로 삼는다
            const f3 = Math.min(0.75, Math.max(0, (this.camDist || 1.8) * (1 - hb[key] / Math.max(size, 1e-4))));
            // 손이 가드 때보다 확실히 커졌으면(12%~30%) 웹캠 깊이가 뭐라 하든 앞으로 뻗은 것으로 본다
            const grow = size / Math.max(hb[key], 1e-4), gk = Math.min(Math.max((grow - 1.12) / 0.18, 0), 1);
            if (f3 > reachS) reachS += (f3 - reachS) * 0.85 * Math.max(w1, w2, gk);
          }
          // 깊이 값으로 구한 것과 화면에서 잰 것 중 더 많이 뻗은 쪽을 따른다
          // 화면에서 잰 값은 한 프레임만 튀는 일이 있다 (손목·팔꿈치 점이 순간적으로 어긋날 때): 두 프레임 연속으로 나온 만큼만 더한다
          if (SPIKE_ON) {
            const sx = this.sx[key] || (this.sx[key] = { e: 0, r: 0 });
            const xe = Math.max(0, elbowS - (pa.z - bz)), xr = Math.max(0, reachS - (pa.z - cz));
            elbowS = pa.z - bz + Math.min(xe, sx.e); reachS = pa.z - cz + Math.min(xr, sx.r);
            sx.e = xe; sx.r = xr;
          }
          if (elbowS > pa.z - bz) bz = pa.z - elbowS;
          if (reachS > pa.z - cz) cz = pa.z - reachS;
          reach = Math.max(0, pa.z - cz);
        }
        const origin = L.arm ? sMid : hMid;
        // 앞으로 뻗은 거리는 자기 어깨(골반)에서 잰다: 어깨가 앞에 있는 만큼은 그대로, 팔을 뻗은 만큼만 키운다
        const aOff = pa.z - origin.z;
        let lastSpread = 1;
        const toGame = (p, z) => {
          let x = -(p.x - origin.x), y = -(p.y - origin.y);
          const zz = headF.z + aOff + this.gainZ(z - pa.z);
          if (L.arm) {
            // 손이 몸 가까이 있을 때만 좌우로 벌린다. 뻗을수록 실제 방향 그대로 (주먹이 상대 옆으로 빗나가지 않게)
            const fwd = Math.min(Math.max((pa.z - z) / 0.35, 0), 1);
            const sp = lerp(this.spread, 1, fwd);
            x *= sp;
            lastSpread = sp;
            // 원점(눈)에서 어깨 중심까지: 아래로 17cm (어깨 높이로 뻗은 주먹이 상대 얼굴에 닿는 높이)
            return { x: headF.x + x, y: headF.y - 0.17 * sizeK + y, z: 0.02 + zz };
          }
          // 골반 중심은 눈보다 약 72cm 아래
          return { x: headF.x * 0.3 + x, y: -0.72 * sizeK + y, z: zz };
        };
        const end = this.filt(key, toGame(pc, cz), dt, cutoff, beta);
        const mid = this.filt(key + 'mid', toGame(pb, bz), dt, cutoff, beta); // 팔꿈치도 손과 같은 빠르기로 따라간다
        // 쉬는 손(가드) 깊이 보정: 실제 웹캠은 얼굴 앞에 든 손을 실제보다 훨씬 앞(40cm 넘게)으로 읽는다.
        // 손이 느릴 때의 앞뒤 위치를 천천히 배워 두고, 그게 가드 자리(눈 앞 20cm)보다 앞이면 그만큼 당긴다. 뻗을수록 덜 당긴다
        if (L.arm && REST_ON) {
          const rz = this.restZ || (this.restZ = {});
          const rel = end.z - headF.z;
          if (rz[key] === undefined) rz[key] = -0.2;
          const pvs = this.prev[key] ? Math.hypot(end.x - this.prev[key].x, end.y - this.prev[key].y, end.z - this.prev[key].z) / dt : 0;
          if (visible && pvs < 0.8) rz[key] += (rel - rz[key]) * Math.min(1, dt / 4);
          const corr = Math.min(0.45, Math.max(0, -0.2 - rz[key]));
          if (corr > 0) {
            const ext = Math.max(0, rz[key] - rel), w = Math.min(1, Math.max(0.4, 1 - ext / 0.6));
            end.z += corr * w; mid.z += corr * w * 0.6;
          }
        }
        const rootPos = this.filt(key + 'root', toGame(pa, pa.z), dt, cutoff * 0.5, beta * 0.6); // 어깨(골반) 위치
        const pv = this.prev[key];
        const vel = pv ? { x: (end.x - pv.x) / dt, y: (end.y - pv.y) / dt, z: (end.z - pv.z) / dt } : { x: 0, y: 0, z: 0 };
        this.prev[key] = end;
        // 보정·확대를 뺀 실제 크기의 상대 위치 (정확도 측정용: 어깨/골반 중심 기준, 미터)
        const zz = aOff + this.ungainZ(end.z - (L.arm ? 0.02 : 0) - headF.z - aOff);
        const phys = L.arm
          ? { x: (end.x - headF.x) / lastSpread, y: end.y - headF.y + 0.17 * sizeK, z: zz }
          : { x: end.x - headF.x * 0.3, y: end.y + 0.72 * sizeK, z: zz };
        const limb = { pos: end, mid, root: rootPos, vel, speed: Math.hypot(vel.x, vel.y, vel.z), visible, side: L.side, arm: L.arm, phys, reach };
        // 관절이 실제로 접힌 각도 (팔꿈치·무릎): 위치와 따로 재서 넘긴다. 게임 속 위치는 앞뒤를 키우므로 위치만으로 각도를 구하면 틀어진다
        {
          const u = [pa.x - pb.x, pa.y - pb.y, pa.z - bz], v = [pc.x - pb.x, pc.y - pb.y, cz - bz];
          const cs = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(u[0], u[1], u[2]) * Math.hypot(v[0], v[1], v[2]) || 1);
          const bf = this.bendF[key] || (this.bendF[key] = new OneEuro(BEND_C, BEND_B));
          limb.bend = bf.filter(Math.acos(Math.max(-1, Math.min(1, cs))), dt); // 라디안: π면 쭉 편 것
        }
        if (L.arm) {
          this.mapHand(key, limb, hands && hands[L.side], t, dt);
          // 손목 꺾임과 손등 방향: 손가락 추적이 있으면 그 값으로, 없으면 몸 추적의 검지·새끼손가락 점으로 구한다
          const left = L.side === 'left';
          let A = null, B = null;
          if (limb.fingers) { A = limb.fingers[5]; B = limb.fingers[17]; }
          else {
            const iw = world[left ? 19 : 20], pw = world[left ? 17 : 18];
            if (iw && pw && okLo(left ? 19 : 20) && okLo(left ? 17 : 18)) {
              A = { x: -(iw.x - pc.x), y: -(iw.y - pc.y), z: iw.z - pc.z };
              B = { x: -(pw.x - pc.x), y: -(pw.y - pc.y), z: pw.z - pc.z };
            }
          }
          if (A && B) {
            const hm = this.handAx[key] || (this.handAx[key] = { d: null, n: null });
            let d = { x: A.x + B.x, y: A.y + B.y, z: A.z + B.z };
            let n = { x: A.y * B.z - A.z * B.y, y: A.z * B.x - A.x * B.z, z: A.x * B.y - A.y * B.x };
            if (!left) n = { x: -n.x, y: -n.y, z: -n.z };
            const nz = (v) => { const m = Math.hypot(v.x, v.y, v.z) || 1; return { x: v.x / m, y: v.y / m, z: v.z / m }; };
            d = nz(d); n = nz(n);
            const k = hm.d ? Math.min(1, dt / (limb.fingers ? 0.05 : 0.12)) : 1; // 몸 추적의 손가락 점은 더 떨리므로 더 천천히 따라간다
            hm.d = hm.d ? nz({ x: hm.d.x + (d.x - hm.d.x) * k, y: hm.d.y + (d.y - hm.d.y) * k, z: hm.d.z + (d.z - hm.d.z) * k }) : d;
            hm.n = hm.n ? nz({ x: hm.n.x + (n.x - hm.n.x) * k, y: hm.n.y + (n.y - hm.n.y) * k, z: hm.n.z + (n.z - hm.n.z) * k }) : n;
            limb.handDir = hm.d; limb.handBack = hm.n; limb.handSure = limb.fingers ? 1 : 0.6;
          }
        }
        out.limbs[key] = limb;
        if (visible) this.held[key] = { t, limb };
      }
      this.out = out;
      return out;
    }

    // 고개 방향: 코가 두 귀의 가운데에서 벗어난 정도로 좌우·상하 회전을, 두 눈을 잇는 선으로 기울기를 구한다
    headRotation(raw, ok, dt) {
      const cur = this.rot || (this.rot = { yaw: 0, pitch: 0, roll: 0 });
      if (!this.scale || !ok(P.nose) || !ok(P.lEar) || !ok(P.rEar) || !ok(P.lEye) || !ok(P.rEye)) return cur;
      const A = this.aspect;
      const hw = 0.15 * this.scale; // 머리 너비 약 15cm가 화면에서 차지하는 길이
      // 손이 얼굴을 가리면(가드) 눈·코·귀 위치가 엉뚱하게 튄다. 그동안은 고개 방향을 천천히 정면으로 되돌린다.
      // (예전에는 그대로 붙잡아 두어서, 손을 올리는 순간의 잘못 읽힌 값으로 가드 내내 시야가 위로 들려 있었다)
      for (const w of [P.lWrist, P.rWrist]) {
        if (raw[w] && Math.hypot(raw[w].x - raw[P.nose].x, (raw[w].y - raw[P.nose].y) / A) < hw * 1.4) {
          const k = Math.exp(-dt / 0.5);
          this.rot = { yaw: cur.yaw * k, pitch: cur.pitch * k, roll: cur.roll * k };
          return this.rot;
        }
      }
      const ex = (raw[P.lEar].x + raw[P.rEar].x) / 2, ey = (raw[P.lEar].y + raw[P.rEar].y) / 2 / A;
      const earW = Math.abs(raw[P.lEar].x - raw[P.rEar].x);
      const eyeDx = raw[P.lEye].x - raw[P.rEye].x;
      // 얼굴이 정상적으로 잡혔는지: 왼쪽 눈·귀가 화면 오른쪽에 있어야 하고, 귀 사이가 머리 너비와 비슷해야 한다
      if (eyeDx <= 0 || raw[P.lEar].x <= raw[P.rEar].x || earW < hw * 0.3 || earW > hw * 1.8) return cur;
      const clamp = (v, m) => Math.max(-m, Math.min(m, v));
      const rx = (raw[P.nose].x - ex) / hw, ry = (raw[P.nose].y / A - ey) / hw;
      if (this.pitch0 === null) this.pitch0 = ry;
      this.pitch0 += (ry - this.pitch0) * Math.min(1, dt / 3); // 평소 고개 높이는 천천히 따라간다
      const target = {
        yaw: clamp(Math.asin(clamp(rx / 0.6, 1)), 0.6), // +면 내 왼쪽을 본다
        pitch: Math.max(-0.1, clamp(0.5 * Math.asin(clamp((ry - this.pitch0) / 0.6, 1)), 0.3)), // +면 아래를 본다 (위로 젖히는 건 웹캠이 잘못 읽는 경우가 많아 작게)
        roll: clamp(Math.atan2((raw[P.lEye].y - raw[P.rEye].y) / A, eyeDx), 0.35), // +면 왼쪽 어깨 쪽으로 기울임
      };
      const f = this.rotF || (this.rotF = [new OneEuro(0.5, 0.6), new OneEuro(0.5, 0.6), new OneEuro(0.5, 0.6)]);
      const next = {};
      ['yaw', 'pitch', 'roll'].forEach((k, i) => {
        // 한 번에 크게 튀는 값은 조금씩만 따라간다 (초당 최대 약 100도)
        const lim = 1.8 * dt;
        next[k] = cur[k] + clamp(f[i].filter(target[k], dt) - cur[k], lim);
      });
      this.rot = next;
      return next;
    }

    // 손가락: 손목 위치에 손 모양(21개 관절)을 붙인다. 손을 못 잡은 프레임은 직전 모양을 잠깐 유지한다
    mapHand(key, limb, hand, t, dt) {
      const mem = this.hands[key] || (this.hands[key] = { rel: null, t: -1e9 });
      if (hand && hand.world && hand.world.length >= 21) {
        const w = hand.world, o = w[0], S = this.handScale;
        const k = mem.rel ? Math.min(1, dt / 0.04) : 1;
        const rel = [];
        for (let i = 0; i < 21; i++) {
          const p = { x: -(w[i].x - o.x) * S, y: -(w[i].y - o.y) * S, z: (w[i].z - o.z) * S };
          const q = mem.rel && mem.rel[i];
          rel.push(q ? { x: q.x + (p.x - q.x) * k, y: q.y + (p.y - q.y) * k, z: q.z + (p.z - q.z) * k } : p);
        }
        mem.rel = rel;
        mem.t = t;
      }
      const d = { x: limb.pos.x - limb.mid.x, y: limb.pos.y - limb.mid.y, z: limb.pos.z - limb.mid.z };
      const n = Math.hypot(d.x, d.y, d.z) || 1;
      if (mem.rel && t - mem.t < 400) {
        const r = mem.rel;
        limb.fingers = r; // 손목 기준 상대 위치
        const len = (a, b) => Math.hypot(r[a].x - r[b].x, r[a].y - r[b].y, r[a].z - r[b].z);
        let ratio = 0;
        for (const [tip, mcp] of [[8, 5], [12, 9], [16, 13], [20, 17]]) ratio += len(tip, 0) / (len(mcp, 0) || 1e-6) / 4;
        limb.fist = Math.max(0, Math.min(1, (1.75 - ratio) / 0.6)); // 1이면 주먹, 0이면 편 손
        // 때리는 지점: 주먹이면 손가락 뿌리(너클), 편 손이면 손바닥
        limb.strikeOff = { x: (r[5].x + r[9].x + r[13].x + r[17].x) / 4, y: (r[5].y + r[9].y + r[13].y + r[17].y) / 4, z: (r[5].z + r[9].z + r[13].z + r[17].z) / 4 };
      } else {
        limb.fingers = null;
        limb.fist = 1;
        limb.strikeOff = { x: (d.x / n) * 0.08, y: (d.y / n) * 0.08, z: (d.z / n) * 0.08 };
      }
    }

    // 앞으로 뻗은 거리 확대: 가까운 구간은 그대로, 그 너머만 키운다
    gainZ(z) {
      const f = -z;
      return f <= this.reachFree ? z : -(this.reachFree + (f - this.reachFree) * this.reachGain);
    }
    ungainZ(z) {
      const f = -z;
      return f <= this.reachFree ? z : -(this.reachFree + (f - this.reachFree) / this.reachGain);
    }

    filt(key, p, dt, cutoff, beta) {
      if (!this.filters[key]) this.filters[key] = new Vec3Filter(cutoff, beta);
      this.filters[key].set(cutoff, beta);
      return this.filters[key].filter(p, dt);
    }
  }

  BodyMapper.OneEuro = OneEuro;
  if (typeof module !== 'undefined' && module.exports) module.exports = BodyMapper;
  else root.BodyMapper = BodyMapper;
})(typeof window !== 'undefined' ? window : globalThis);
