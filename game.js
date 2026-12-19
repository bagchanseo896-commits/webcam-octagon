// 1인칭 옥타곤 게임. 손·발·머리는 내 실제 움직임을 그대로 따라가고(bodymap.js),
// 타격은 실제로 상대 몸에 닿았는지와 속도로 판정한다(combat.js).
// 인식된 동작(detector.js)은 이름 표시와 약한 보정에만 쓴다.
(function (root) {
  'use strict';

  const EYE = 1.62; // 평소 눈높이 (m). bodymap 좌표의 원점
  const CAM_BACK = 0.2;
  const SIDE = { left: '왼', right: '오른' };

  class FightGame {
    /**
     * @param THREE three.js 모듈
     * @param {HTMLCanvasElement} canvas
     * @param {object} ui HUD 콜백: { health(p), move(text), hit(info), states(st), stats(s), ko(bool) }
     */
    constructor(THREE, canvas, ui, fx) {
      this.T = THREE;
      this.ui = ui;
      this.detector = new root.MoveDetector();
      this.mapper = new root.BodyMapper();
      this.combat = new root.Combat();
      this.targets = null; // 최신 몸 위치 (추적 프레임마다 갱신)
      this.stats = { hits: 0, damage: 0, ko: 0, best: 0 };
      this.shake = 0;
      this.koT = -1;
      this.clock = { last: performance.now() };
      this.sparks = [];
      this.audio = null;

      const T = THREE;
      this.renderer = new T.WebGLRenderer({ canvas, antialias: true });
      this.renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, 2));
      this.renderer.toneMapping = T.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.0;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = T.PCFSoftShadowMap;
      this.scene = new T.Scene();
      this.scene.background = new T.Color(0x07080b);
      this.scene.fog = new T.Fog(0x07080b, 14, 70);
      this.camera = new T.PerspectiveCamera(78, 16 / 9, 0.04, 90);
      this.camera.position.set(0, EYE, CAM_BACK);
      this.camera.rotation.order = 'YXZ';
      this.camRot = { yaw: 0, pitch: 0, roll: 0 };
      this.headLook = true; // 고개 방향을 시점에 반영할지

      this.buildArena();
      this.buildOpponent();
      this.buildPlayer();
      this.composer = null;
      this.high = true;
      if (fx && fx.EffectComposer) {
        try {
          const rt = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: 4 });
          const comp = new fx.EffectComposer(this.renderer, rt);
          comp.addPass(new fx.RenderPass(this.scene, this.camera));
          comp.addPass(new fx.UnrealBloomPass(new T.Vector2(640, 360), 0.22, 0.6, 0.95));
          comp.addPass(new fx.OutputPass());
          this.composer = comp;
        } catch (e) { console.warn('후처리를 켜지 못했어요', e); }
      }
      this.resize();
    }

    // ---------- 만들기 ----------
    buildArena() {
      this.arena = root.buildArena(this.T, this.scene);
    }

    // 두 점을 잇는 원기둥 (팔·다리)
    limb(r, mat) {
      const m = new this.T.Mesh(new this.T.CylinderGeometry(r, r * 0.85, 1, 12), mat);
      m.userData.up = new this.T.Vector3(0, 1, 0);
      return m;
    }
    setLimb(m, a, b) {
      const d = this.tmpV.subVectors(b, a);
      const len = d.length() || 1e-4;
      m.position.copy(a).addScaledVector(d, 0.5);
      m.scale.set(1, len, 1);
      m.quaternion.setFromUnitVectors(m.userData.up, d.multiplyScalar(1 / len));
    }

    // 상대 선수: tools/sculpt.js 로 조각해 둔 몸(fighter-data.js)을 불러와 뼈대를 붙인다
    buildOpponent() {
      const T = this.T, D = root.FIGHTER_DATA;
      this.tmpV = new T.Vector3();
      const opp = (this.opp = new T.Group());
      opp.position.set(0, 0, -this.combat.oppDist);
      this.scene.add(opp);

      const bones = D.bones.map((b) => { const o = new T.Bone(); o.name = b.name; return o; });
      D.bones.forEach((b, i) => {
        const p = b.parent < 0 ? [0, 0, 0] : D.bones[b.parent].pos;
        bones[i].position.set(b.pos[0] - p[0], b.pos[1] - p[1], b.pos[2] - p[2]);
        if (b.parent < 0) opp.add(bones[i]); else bones[b.parent].add(bones[i]);
      });
      opp.updateMatrixWorld(true);
      const skeleton = new T.Skeleton(bones);
      const byName = (n) => bones[D.bones.findIndex((b) => b.name === n)];
      this.oppUpper = byName('spine');
      this.oppHead = byName('head');
      this.oppBones = { armL: byName('armL'), foreL: byName('foreL'), armR: byName('armR'), foreR: byName('foreR') };

      const bytes = FightGame.bytes;
      const skinTex = this.texture(D.skinTex);
      const skinMat = () => new T.MeshPhysicalMaterial({ map: skinTex, color: skinTex ? new T.Color(0.8, 0.68, 0.6) : new T.Color(1, 1, 1), vertexColors: true, roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.42, sheen: 0.25, sheenColor: new T.Color(0x7a2a1c), sheenRoughness: 0.6 });
      const cloth = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
      const glove = new T.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.36, clearcoat: 0.55, clearcoatRoughness: 0.28 });
      this.flashMats = {};
      for (const part of D.parts) {
        const g = this.partGeometry(part);
        const skin = skinMat();
        const mats = [skin, cloth, glove];
        part.groups.forEach((gr, k) => g.addGroup(gr.start, gr.count, k));
        const mesh = new T.SkinnedMesh(g, part.groups.map((gr) => mats[gr.mat]));
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        opp.add(mesh);
        mesh.updateMatrixWorld(true);
        mesh.bind(skeleton);
        this.flashMats[part.name] = skin;
      }
      // 머리카락·눈썹·속눈썹 (그림의 투명한 부분은 잘라 낸다)
      for (const ex of D.extras || []) {
        const g = this.partGeometry(ex.part);
        const m = new T.MeshStandardMaterial({ map: this.texture(ex.tex), alphaTest: ex.alphaTest, side: ex.double ? T.DoubleSide : T.FrontSide, roughness: ex.rough, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const mesh = new T.SkinnedMesh(g, m);
        mesh.castShadow = ex.tex === 'hair';
        mesh.frustumCulled = false;
        opp.add(mesh);
        mesh.updateMatrixWorld(true);
        mesh.bind(skeleton);
      }
      // 눈알
      const hp = D.bones.find((b) => b.name === 'head').pos;
      const white = new T.MeshPhysicalMaterial({ color: 0xe6e0d8, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 });
      const iris = new T.MeshStandardMaterial({ color: 0x3a2416, roughness: 0.3 });
      const pupil = new T.MeshBasicMaterial({ color: 0x050505 });
      for (const e of D.eyes) {
        const eye = new T.Group();
        eye.position.set(e.pos[0] - hp[0], e.pos[1] - hp[1], e.pos[2] - hp[2]);
        eye.rotation.x = D.headTilt - 0.1; // 살짝 치켜뜨고 나를 본다
        eye.add(new T.Mesh(new T.SphereGeometry(e.r, 20, 14), white));
        const ir = new T.Mesh(new T.SphereGeometry(0.0062, 16, 12), iris);
        ir.position.z = e.r - 0.0046;
        const pu = new T.Mesh(new T.SphereGeometry(0.003, 12, 8), pupil);
        pu.position.z = e.r - 0.0012;
        eye.add(ir, pu);
        eye.userData.baseX = eye.rotation.x;
        (this.oppEyes || (this.oppEyes = [])).push(eye);
        this.oppHead.add(eye);
      }
      this.rig = { head: { x: 0, y: 0, vx: 0, vy: 0 }, body: { x: 0, y: 0, vx: 0, vy: 0 }, flash: { head: 0, body: 0 } };
    }

    // fighter-tex.js 에 들어 있는 그림(data URL)을 질감으로 만든다. 없으면 null (색칠만으로 그린다)
    texture(name) {
      const src = root.FIGHTER_TEX && root.FIGHTER_TEX[name];
      if (!src) return null;
      this.texCache = this.texCache || {};
      if (!this.texCache[name]) {
        const t = new this.T.TextureLoader().load(src);
        t.colorSpace = this.T.SRGBColorSpace;
        t.anisotropy = 8;
        this.texCache[name] = t;
      }
      return this.texCache[name];
    }

    static bytes(s) { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }

    // fighter-data.js 의 압축된 조각을 three.js 도형으로 푼다
    partGeometry(part) {
      const T = this.T, bytes = FightGame.bytes;
      const toLin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
      const p16 = new Uint16Array(bytes(part.pos).buffer), n8 = new Int8Array(bytes(part.nrm).buffer), c8 = bytes(part.col);
      const nv = p16.length / 3;
      const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
      for (let i = 0; i < nv * 3; i++) {
        const a = i % 3;
        pos[i] = part.min[a] + (p16[i] / 65535) * (part.max[a] - part.min[a]);
        nrm[i] = n8[i] / 127;
        col[i] = toLin(c8[i]);
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(pos, 3));
      g.setAttribute('normal', new T.BufferAttribute(nrm, 3));
      g.setAttribute('color', new T.BufferAttribute(col, 3));
      if (part.uv) {
        const u16 = new Uint16Array(bytes(part.uv).buffer), uv = new Float32Array(nv * 2);
        for (let i = 0; i < nv * 2; i++) uv[i] = u16[i] / 65535;
        g.setAttribute('uv', new T.BufferAttribute(uv, 2));
      }
      if (part.bi4) {
        const b4 = bytes(part.bi4), w4 = bytes(part.bw4);
        const si = new Uint16Array(nv * 4), sw = new Float32Array(nv * 4);
        for (let i = 0; i < nv * 4; i++) { si[i] = b4[i]; sw[i] = w4[i] / 255; }
        g.setAttribute('skinIndex', new T.BufferAttribute(si, 4));
        g.setAttribute('skinWeight', new T.BufferAttribute(sw, 4));
      }
      if (part.bi) {
        const bi = bytes(part.bi), bw = bytes(part.bw);
        const si = new Uint16Array(nv * 4), sw = new Float32Array(nv * 4);
        for (let i = 0; i < nv; i++) { si[i * 4] = bi[i * 2]; si[i * 4 + 1] = bi[i * 2 + 1]; sw[i * 4] = bw[i] / 255; sw[i * 4 + 1] = 1 - bw[i] / 255; }
        g.setAttribute('skinIndex', new T.BufferAttribute(si, 4));
        g.setAttribute('skinWeight', new T.BufferAttribute(sw, 4));
      }
      const ib = bytes(part.idx);
      g.setIndex(new T.BufferAttribute(part.big ? new Uint32Array(ib.buffer) : new Uint16Array(ib.buffer), 1));
      part.groups.forEach((gr, k) => g.addGroup(gr.start, gr.count, k));
      return g;
    }

    // 마디를 a에서 b로 놓되, 근육 방향(hint)까지 맞춘다
    setLimbTo(m, a, b, hint) {
      const y = this.tmpA.subVectors(b, a);
      const len = y.length() || 1e-4;
      y.multiplyScalar(1 / len);
      const z = this.tmpB.copy(hint).addScaledVector(y, -hint.dot(y));
      if (z.lengthSq() < 1e-6) z.set(1, 0, 0).addScaledVector(y, -y.x);
      z.normalize();
      const x = this.tmpC.crossVectors(y, z);
      this.tmpM.makeBasis(x, y, z);
      m.quaternion.setFromRotationMatrix(this.tmpM);
      m.position.copy(a);
      const nom = m.userData.len || len;
      m.scale.set(m.userData.flip || 1, len / nom, 1);
    }

    buildPlayer() {
      const T = this.T, D = root.FIGHTER_DATA.limbs;
      this.tmpA = new T.Vector3(); this.tmpB = new T.Vector3(); this.tmpC = new T.Vector3(); this.tmpM = new T.Matrix4();
      this.hintArm = new T.Vector3(0, 1, -1).normalize();
      const tone = this.texture(root.FIGHTER_DATA.skinTex) ? new T.Color(0.84, 0.72, 0.64) : new T.Color(1.06, 1.02, 1.0); // 내 피부는 상대보다 조금 밝게
      const skin = new T.MeshPhysicalMaterial({ map: this.texture(root.FIGHTER_DATA.skinTex), vertexColors: true, color: tone, roughness: 0.52, clearcoat: 0.2, clearcoatRoughness: 0.45, sheen: 0.25, sheenColor: new T.Color(0x7a2a1c), sheenRoughness: 0.6 });
      const cloth = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
      const glove = new T.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.36, clearcoat: 0.55, clearcoatRoughness: 0.28 });
      const mats = [skin, cloth, glove];
      const geo = {};
      for (const k in D) geo[k] = this.partGeometry(D[k]);
      const part = (name, flip) => {
        const m = new T.Mesh(geo[name], D[name].groups.map((gr) => mats[gr.mat]));
        m.userData.len = D[name].len || 0;
        m.userData.flip = flip ? -1 : 1;
        m.castShadow = true;
        m.visible = false;
        m.frustumCulled = false;
        this.scene.add(m);
        return m;
      };
      const flat = new T.MeshPhysicalMaterial({ color: 0xc99672, roughness: 0.55, clearcoat: 0.2, clearcoatRoughness: 0.45 });
      const gloveFlat = new T.MeshPhysicalMaterial({ color: 0xb8231a, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3 });
      this.me = {};
      for (const key of ['leftHand', 'rightHand', 'leftFoot', 'rightFoot']) {
        const arm = key.endsWith('Hand'), left = key.startsWith('left');
        // 조각한 마디: 위팔/허벅지(seg2), 아래팔/정강이(seg), 주먹/발(end). 왼쪽은 좌우를 뒤집어 쓴다.
        const end = part(arm ? 'fist' : 'foot', arm ? left : !left);
        const seg = part(arm ? 'forearm' : 'shin', left);
        const seg2 = part(arm ? 'upperarm' : 'thigh', left);
        const joint = new T.Object3D();
        this.me[key] = { end, seg, seg2, joint, pos: new T.Vector3(), mid: new T.Vector3(), root: new T.Vector3(), hint: new T.Vector3(0, 0, -1), has: false };
        if (arm) this.me[key].hand = (root.FIGHTER_DATA.hands && this.buildHandRig(left ? 'left' : 'right', mats)) || this.buildHand(flat, gloveFlat);
      }
      const ring = new T.RingGeometry(0.05, 0.075, 24);
      for (let i = 0; i < 6; i++) {
        const m = new T.Mesh(ring, new T.MeshBasicMaterial({ color: 0xfff1a8, transparent: true, opacity: 0, side: T.DoubleSide, depthTest: false }));
        m.visible = false;
        this.scene.add(m);
        this.sparks.push({ m, t: 1 });
      }
    }

    // 뼈 틀: 원점 a, y = a->b, z = 손바닥 법선(n)에서 y 성분을 뺀 것, x = y × z
    handFrame(out, a, b, n, sx, sy) {
      const y = this.tmpA.subVectors(b, a);
      const len = y.length() || 1e-5;
      y.multiplyScalar(1 / len);
      const z = this.tmpB.copy(n).addScaledVector(y, -n.dot(y));
      if (z.lengthSq() < 1e-8) z.set(0, 0, 1);
      z.normalize();
      const x = this.tmpC.crossVectors(y, z);
      out.makeBasis(x, y, z);
      if (sx !== undefined) { const e = out.elements; for (let i = 0; i < 3; i++) { e[i] *= sx; e[4 + i] *= sy; e[8 + i] *= sx; } }
      out.setPosition(a);
      return len;
    }

    // 손가락이 움직이는 내 손 (실제 손 모델): 웹캠의 손 관절 21개로 손 뼈 16개를 직접 놓는다
    buildHandRig(side, mats) {
      const T = this.T, D = root.FIGHTER_DATA.hands[side];
      if (!D) return null;
      const g = this.partGeometry(D.part);
      const mesh = new T.SkinnedMesh(g, D.part.groups.map((gr) => mats[gr.mat]));
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.scene.add(mesh);
      const n = new T.Vector3().fromArray(D.palm), a = new T.Vector3(), b = new T.Vector3(), M = new T.Matrix4();
      const bones = [], inv = [], rest = [];
      for (const d of D.bones) {
        const bone = new T.Bone();
        bone.matrixAutoUpdate = false;
        this.scene.add(bone);
        const len = this.handFrame(M, a.fromArray(d.head), b.fromArray(d.tail), n);
        bone.matrix.copy(M);
        bone.updateMatrixWorld(true);
        bones.push(bone);
        inv.push(M.clone().invert());
        rest.push(len);
      }
      mesh.bind(new T.Skeleton(bones, inv), new T.Matrix4());
      const dummy = () => new T.Object3D();
      const pts = []; for (let i = 0; i < 21; i++) pts.push(new T.Vector3());
      return { g: mesh, joints: pts.map(dummy), bones: [], pad: dummy(), kn: dummy(), pts, rig: { bones, def: D.bones, rest, n: new T.Vector3(), u: new T.Vector3(), v: new T.Vector3() } };
    }

    poseHandRig(hand) {
      const P = hand.pts, r = hand.rig;
      r.u.subVectors(P[5], P[0]); r.v.subVectors(P[17], P[0]);
      r.n.crossVectors(r.u, r.v);
      if (r.n.lengthSq() < 1e-10) return;
      r.n.normalize();
      const s = Math.min(1.4, Math.max(0.7, P[9].distanceTo(P[0]) / r.rest[0])); // 내 손 크기에 맞춘 굵기
      r.def.forEach((d, k) => {
        const bone = r.bones[k];
        const len = P[d.a].distanceTo(P[d.b]);
        this.handFrame(bone.matrix, P[d.a], P[d.b], r.n, s, Math.min(1.8, Math.max(0.4, len / r.rest[k])));
        bone.matrixWorldNeedsUpdate = true;
      });
    }

    // 손가락이 움직이는 손: 관절 21개를 마디마다 굵기가 다른 손가락으로 잇고, 손등에 오픈핑거 글러브를 씌운다
    buildHand(skin, glove) {
      const T = this.T;
      const g = new T.Group();
      g.visible = false;
      this.scene.add(g);
      // 손가락별 굵기 (엄지, 검지, 중지, 약지, 새끼)
      const R = [0.0112, 0.0095, 0.0099, 0.0092, 0.0081];
      const rad = (i) => { if (i === 0) return 0.02; const f = Math.floor((i - 1) / 4), k = (i - 1) % 4; return R[f] * [1.12, 1, 0.92, 0.8][k]; };
      const joints = [];
      const jg = new T.SphereGeometry(1, 14, 10);
      for (let i = 0; i < 21; i++) {
        const m = new T.Mesh(jg, skin);
        m.scale.setScalar(rad(i));
        m.castShadow = true;
        g.add(m);
        joints.push(m);
      }
      const bones = [];
      const add = (a, b, ra, rb, mat) => {
        const m = new T.Mesh(new T.CylinderGeometry(rb, ra, 1, 12, 1, true), mat);
        m.userData.up = new T.Vector3(0, 1, 0);
        m.castShadow = true;
        g.add(m);
        bones.push({ a, b, m });
      };
      for (const [a, b] of root.HAND_BONES || []) if (a !== 0 && !(a >= 5 && b >= 5 && (a - 1) % 4 === 0 && (b - 1) % 4 === 0)) add(a, b, rad(a), rad(b), skin);
      add(0, 1, 0.017, rad(1), skin);
      for (const b of [5, 9, 13, 17]) add(0, b, 0.019, 0.0125, skin); // 손바닥 뼈대
      for (const [a, b] of [[5, 9], [9, 13], [13, 17], [1, 5]]) add(a, b, 0.0115, 0.0115, skin); // 손바닥 살
      // 글러브: 손등 패드와 너클 패드
      const pad = new T.Mesh(new T.SphereGeometry(1, 20, 14), glove);
      const kn = new T.Mesh(new T.CapsuleGeometry(1, 1, 6, 14), glove);
      pad.castShadow = kn.castShadow = true;
      g.add(pad, kn);
      return { g, joints, bones, pad, kn, pts: joints.map(() => new T.Vector3()) };
    }

    // ---------- 설정 ----------
    // 고화질: 그림자와 빛 번짐. 끄면 가벼워진다.
    setQuality(high) {
      this.high = !!high;
      this.arena.key.castShadow = this.high;
      this.renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, this.high ? 2 : 1));
      this.resize();
    }
    setAssist(a) {
      // 끌어당김·밀어주기만 조절한다. 떨림 방지(부드러움)는 고정값으로 둔다
      this.combat.assist = a;
    }
    setOppDist(d) {
      this.combat.oppDist = d;
      this.mapper.maxFwd = Math.max(0, d - 0.3); // 상대를 뚫고 지나가지 않게
    }
    setStepGain(k) {
      this.mapper.stepGain = k;
    }
    setSensitivity(v) {
      this.detector.sensitivity = v;
    }
    setStance(s) {
      this.detector.stance = s;
    }
    setAspect(a) {
      this.detector.aspect = a;
      this.mapper.aspect = a;
    }
    recenter() {
      this.detector.reset();
      this.mapper.reset();
      this.combat.prev = {};
      this.combat.trail = {};
      this.targets = null;
    }
    resize() {
      const c = this.renderer.domElement;
      const w = c.clientWidth || 1280, h = c.clientHeight || 720;
      this.renderer.setSize(w, h, false);
      if (this.composer) { this.composer.setPixelRatio(this.renderer.getPixelRatio()); this.composer.setSize(w, h); }
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }

    // ---------- 추적 프레임 처리 ----------
    onPose(lm, world, t, hands) {
      const r = this.detector.update(lm, world, t);
      for (const e of r.events) {
        this.combat.noteStrike(e);
        this.ui.move(`${SIDE[e.side]}${e.type === 'knee' ? '무릎' : e.type === 'elbow' ? '팔꿈치' : e.type.endsWith('kick') ? '발' : '손'} ${root.MoveDetector.LABELS[e.type]}`);
      }
      this.ui.states(r.state);
      const o = this.mapper.update(lm, world, t, hands);
      if (!o) return;
      if (this.ui.reach) this.ui.reach(o.limbs.leftHand && o.limbs.leftHand.reach, o.limbs.rightHand && o.limbs.rightHand.reach, this.mapper.camDist, this.mapper.distSource);
      this.combat.addJoints(o.limbs);
      if (this.koT < 0) {
        this.combat.applyAssist(o.limbs, t);
        for (const h of this.combat.update(o.limbs, t)) this.onHit(h);
      }
      this.targets = o;
    }

    onHit(h) {
      const st = this.stats;
      st.hits++;
      st.damage += h.damage;
      st.best = Math.max(st.best, h.damage);
      const part = h.zone === 'head' ? 'head' : 'body';
      const rig = this.rig[part];
      const k = Math.min(1, h.damage / 20);
      // 맞은 방향으로 밀린다
      const lp = this.targets && this.targets.limbs[h.limb];
      const vx = lp && lp.vel ? lp.vel.x : 0, vy = lp && lp.vel ? lp.vel.y : 0;
      const n = Math.hypot(vx, vy) || 1;
      rig.vx += (vx / n) * (Math.abs(vx) > 1.5 ? 1 : 0.3) * 9 * k;
      rig.vy += 7 * k + Math.max(0, vy / n) * 3 * k;
      this.rig.flash[part] = 1;
      this.shake = Math.max(this.shake, 0.012 + 0.02 * k);
      this.spark(h.point);
      this.thud(k, h.zone === 'head');
      this.ui.health(this.combat.health / this.combat.maxHealth);
      this.ui.hit({ damage: h.damage, zone: h.zoneLabel, type: h.open ? '손바닥' : h.type ? root.MoveDetector.LABELS[h.type] : null, speed: h.speed, screen: this.project(h.point) });
      if (h.ko) {
        st.ko++;
        this.koT = 0;
        this.ui.ko(true);
      }
      this.ui.stats(st);
    }

    project(p) {
      const v = this.tmpV.set(p.x, p.y + EYE, p.z).project(this.camera);
      return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
    }

    spark(p) {
      const s = this.sparks.sort((a, b) => b.t - a.t)[0];
      s.t = 0;
      s.m.position.set(p.x, p.y + EYE, p.z + 0.05);
      s.m.visible = true;
    }

    thud(k, head) {
      try {
        const AC = root.AudioContext || root.webkitAudioContext;
        if (!AC) return;
        const ac = (this.audio = this.audio || new AC());
        if (ac.state === 'suspended') ac.resume();
        const now = ac.currentTime;
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(head ? 170 : 110, now);
        o.frequency.exponentialRampToValueAtTime(45, now + 0.12);
        g.gain.setValueAtTime(0.25 + 0.5 * k, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        o.connect(g).connect(ac.destination);
        o.start(now);
        o.stop(now + 0.2);
        const len = Math.floor(ac.sampleRate * 0.06), buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
        const nz = ac.createBufferSource(), ng = ac.createGain();
        nz.buffer = buf;
        ng.gain.value = 0.15 + 0.3 * k;
        nz.connect(ng).connect(ac.destination);
        nz.start(now);
      } catch (e) { /* 소리는 없어도 된다 */ }
    }

    // ---------- 그리기 ----------
    frame(now) {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.clock.last) / 1000));
      this.clock.last = now;
      const tt = now / 1000;
      const o = this.targets;
      const follow = 1 - Math.exp(-dt * 32); // 추적 프레임 사이를 부드럽게 잇는다

      // 내 시점
      const cam = this.camera;
      const hx = o ? o.head.x : 0, hy = o ? o.head.y : 0, hz = o ? o.head.z : 0;
      const camFollow = 1 - Math.exp(-dt * 12); // 시점은 손보다 차분하게 따라간다
      cam.position.x += (hx - cam.position.x) * camFollow;
      cam.position.y += (EYE + hy - cam.position.y) * camFollow;
      // 시점은 눈보다 조금 뒤에 둔다: 얼굴 가까이 올린 글러브가 화면을 다 가리지 않게
      cam.position.z += (hz + CAM_BACK - cam.position.z) * camFollow;
      this.shake *= Math.exp(-dt * 14);
      // 고개를 돌리거나 기울이면 시점도 같이 움직인다. 작은 흔들림(약 2도)은 무시하고, 범위를 넘지 않게 막는다
      const hr = (this.headLook && o && o.headRot) || { yaw: 0, pitch: 0, roll: 0 };
      const rot = this.camRot;
      const dz = (v, m) => { const a = Math.abs(v) - 0.035; return a <= 0 ? 0 : Math.sign(v) * Math.min(a, m); };
      const rf = 1 - Math.exp(-dt * 7);
      rot.yaw += (dz(hr.yaw, 0.55) - rot.yaw) * rf;
      rot.pitch += (dz(hr.pitch, 0.4) - rot.pitch) * rf;
      rot.roll += (dz(hr.roll, 0.3) * 0.5 - rot.roll) * rf;
      cam.rotation.set(-rot.pitch + (Math.random() - 0.5) * this.shake, rot.yaw + (Math.random() - 0.5) * this.shake, rot.roll);

      // 내 손과 발
      for (const key in this.me) {
        const m = this.me[key], l = o && o.limbs[key];
        const show = !!(l && l.visible && (l.arm || l.pos.y > -EYE + 0.3));
        m.end.visible = m.seg.visible = m.seg2.visible = m.joint.visible = show;
        if (!show) { m.has = false; if (m.hand) m.hand.g.visible = false; continue; }
        const tp = this.tmpV.set(l.pos.x, l.pos.y + EYE, l.pos.z);
        if (!m.has) m.pos.copy(tp); else m.pos.lerp(tp, follow);
        const tm = this.tmpV.set(l.mid.x, l.mid.y + EYE, l.mid.z);
        if (!m.has) m.mid.copy(tm); else m.mid.lerp(tm, follow);
        const tr = this.tmpV.set(l.root.x, l.root.y + EYE, l.root.z);
        if (!m.has) m.root.copy(tr); else m.root.lerp(tr, follow);
        m.has = true;
        // 어깨-팔꿈치-손목(골반-무릎-발목)을 따로 그려서 관절이 꺾이는 게 보이게 한다
        // 접히는 방향: 팔꿈치(무릎)가 어깨-손목 직선에서 벗어난 쪽의 반대가 안쪽
        const bend = this.tmpV.copy(m.root).add(m.pos).multiplyScalar(0.5).sub(m.mid);
        if (l.arm) {
          if (bend.lengthSq() > 0.0004) m.hint.lerp(bend.normalize(), 0.3).normalize(); else m.hint.lerp(this.hintArm, 0.1).normalize();
          this.setLimbTo(m.seg2, m.root, m.mid, m.hint); // 이두가 접히는 안쪽을 향한다
          this.setLimbTo(m.seg, m.mid, m.pos, this.hintArm); // 손등은 세운 팔에선 앞, 뻗은 팔에선 위를 본다
          m.end.position.copy(m.pos);
          m.end.quaternion.copy(m.seg.quaternion);
          m.end.scale.set(m.end.userData.flip, 1, 1);
        } else {
          if (bend.lengthSq() > 0.0004) m.hint.lerp(bend.normalize().negate(), 0.3).normalize(); // 무릎이 튀어나온 쪽이 앞
          this.setLimbTo(m.seg2, m.root, m.mid, m.hint);
          this.setLimbTo(m.seg, m.mid, m.pos, m.hint);
          m.end.position.copy(m.pos);
          m.end.quaternion.copy(m.seg.quaternion);
          m.end.rotateX(Math.PI / 2);
          m.end.scale.set(m.end.userData.flip, 1, 1);
        }
        if (m.hand) {
          const f = l.fingers;
          m.hand.g.visible = !!f;
          m.end.visible = !f; // 손가락을 못 잡으면 주먹 쥔 글러브로 보여 준다
          if (f) {
            for (let i = 0; i < 21; i++) {
              m.hand.pts[i].set(m.pos.x + f[i].x, m.pos.y + f[i].y, m.pos.z + f[i].z);
              m.hand.joints[i].position.copy(m.hand.pts[i]);
            }
            for (const b of m.hand.bones) this.setLimb(b.m, m.hand.pts[b.a], m.hand.pts[b.b]);
            if (m.hand.rig) this.poseHandRig(m.hand);
            // 손등 방향을 구해 글러브 패드를 얹는다
            const P = m.hand.pts, A = this.tmpA, B = this.tmpB, N = this.tmpC;
            A.subVectors(P[5], P[0]); B.subVectors(P[17], P[0]);
            N.crossVectors(A, B).normalize();
            if (key === 'rightHand') N.negate();
            const across = A.subVectors(P[5], P[17]);
            const wide = across.length() || 0.07;
            across.multiplyScalar(1 / wide);
            const mid = B.copy(P[5]).add(P[17]).multiplyScalar(0.5);
            const along = this.tmpV.subVectors(mid, P[0]);
            const long = along.length() || 0.09;
            along.multiplyScalar(1 / long);
            this.tmpM.makeBasis(across, along, N);
            m.hand.pad.quaternion.setFromRotationMatrix(this.tmpM);
            m.hand.pad.position.copy(P[0]).addScaledVector(along, long * 0.55).addScaledVector(N, 0.012);
            m.hand.pad.scale.set(wide * 0.62, long * 0.5, 0.017);
            m.hand.kn.quaternion.setFromRotationMatrix(this.tmpM.makeBasis(along, across, this.tmpA.crossVectors(along, across)));
            m.hand.kn.position.copy(mid).addScaledVector(N, 0.01).addScaledVector(along, 0.004);
            m.hand.kn.scale.set(0.0185, wide * 0.52, 0.0185);
          }
        }
      }

      // 상대
      const opp = this.opp, rig = this.rig;
      const sway = Math.sin(tt * 0.9) * 0.025, bob = Math.sin(tt * 2.2) * 0.012;
      opp.position.z += (-this.combat.oppDist - opp.position.z) * Math.min(1, dt * 8);
      for (const part of ['head', 'body']) {
        const r = rig[part];
        // 스프링: 밀렸다가 제자리로 돌아온다
        r.vx += (-90 * r.x - 11 * r.vx) * dt;
        r.vy += (-90 * r.y - 11 * r.vy) * dt;
        r.x += r.vx * dt;
        r.y += r.vy * dt;
        rig.flash[part] = Math.max(0, rig.flash[part] - dt * 6);
        this.flashMats[part].emissive.setRGB(rig.flash[part] * 0.9, rig.flash[part] * 0.1, rig.flash[part] * 0.05);
      }
      if (this.koT >= 0) {
        this.koT += dt;
        const k = Math.min(1, this.koT / 0.7);
        opp.rotation.x = -1.5 * k * k;
        opp.position.y = 0.12 * k;
        if (this.koT > 3.2) {
          this.koT = -1;
          this.combat.health = this.combat.maxHealth;
          opp.rotation.x = 0;
          opp.position.y = 0;
          this.ui.health(1);
          this.ui.ko(false);
        }
      } else {
        opp.position.x = sway;
        opp.position.y = bob;
      }
      // 숨쉬기: 가슴이 부풀었다 꺼지고 어깨가 살짝 오르내린다 (맞은 직후에는 숨이 가빠진다)
      this.breath = (this.breath || 0) + dt * (1.5 + Math.min(2.5, (Math.abs(rig.body.vx) + Math.abs(rig.body.vy)) * 2));
      const br = Math.sin(this.breath);
      this.oppUpper.scale.set(1 + 0.006 * br, 1 + 0.004 * br, 1 + 0.022 * br);
      this.oppUpper.rotation.set(-rig.body.y * 0.25 - 0.006 * br, 0, -rig.body.x * 0.22);
      // 눈은 내 얼굴(카메라)을 따라온다
      if (this.oppEyes) {
        const ex = Math.max(-0.35, Math.min(0.35, Math.atan2(cam.position.x - opp.position.x, Math.max(0.3, cam.position.z - opp.position.z)) - this.oppHead.rotation.y));
        const ey = Math.max(-0.25, Math.min(0.25, Math.atan2(cam.position.y - 1.6, Math.max(0.3, cam.position.z - opp.position.z))));
        for (const e of this.oppEyes) { e.rotation.y += (ex - e.rotation.y) * Math.min(1, dt * 10); e.rotation.x += (e.userData.baseX - ey - e.rotation.x) * Math.min(1, dt * 10); }
      }
      this.oppHead.rotation.set(-rig.head.y * 0.6, rig.head.x * 0.7, -rig.head.x * 0.45);
      this.oppHead.position.x = rig.head.x * 0.08;
      this.combat.offset = { x: this.koT >= 0 ? 0 : sway, y: this.koT >= 0 ? 0 : bob, z: 0 };

      for (const s of this.sparks) {
        if (s.t >= 1) { s.m.visible = false; continue; }
        s.t += dt * 5;
        s.m.scale.setScalar(1 + s.t * 3);
        s.m.material.opacity = Math.max(0, 1 - s.t);
        s.m.quaternion.copy(cam.quaternion);
      }
      this.arena.update(tt, this.opp ? this.opp.position : null);
      if (this.composer && this.high) this.composer.render();
      else this.renderer.render(this.scene, cam);
    }
  }

  root.FightGame = FightGame;
})(window);
