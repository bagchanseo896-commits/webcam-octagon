// 1인칭 옥타곤 게임. 손·발·머리는 내 실제 움직임을 그대로 따라가고(bodymap.js),
// 타격은 실제로 상대 몸에 닿았는지와 속도로 판정한다(combat.js).
// 인식된 동작(detector.js)은 이름 표시와 약한 보정에만 쓴다.
(function (root) {
  'use strict';

  const EYE = 1.62; // 평소 눈높이 (m). bodymap 좌표의 원점

  const AI_LEVELS = { easy: { wind: 0.85, gap: [3.6, 6], dmg: 0.7, combo: 0, stop: 0 }, mid: { wind: 0.6, gap: [2.2, 4], dmg: 1, combo: 0.25, stop: 7 }, hard: { wind: 0.42, gap: [1.3, 2.6], dmg: 1.3, combo: 0.5, stop: 12 } };
  const CAM_BACK = 0.2;
  const SIDE = { left: '왼', right: '오른' };

  const left0 = (key) => key.startsWith('left');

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
      // 주먹 발동 판정 (팔을 뻗는 동작을 잡아 바로 주먹을 내보낸다). 끄면 예전처럼 닿았는지로만 판정
      this.ptrig = root.PunchTrigger ? new root.PunchTrigger() : null;
      this.punchOn = true;
      this.pm = { left: null, right: null }; // 날아가는 중인 주먹
      this.km = { left: null, right: null }; // 나가는 중인 발차기·무릎
      // 상대의 가드: 얼굴을 연달아 맞으면 가드를 올리고(얼굴은 막히고 몸통이 빈다), 몸통을 연달아 맞으면 팔을 내린다(몸통은 막히고 얼굴이 빈다).
      // 공격은 하지 않는다. 막고, 비우고, 휘청이는 반응만 한다
      const G = this;
      this.oppGuard = {
        mode: 'mid', until: 0, h: 0, l: 0, hits: [], next: 0, pend: null,
        set(mode, now, dur, delay) { this.pend = { mode, at: now + (delay || 0), dur }; },
        blocks(p, now) {
          if ((G.dazeT || 0) > 0) return false;
          if (G.ai && (G.ai.st === 'strike' || G.ai.st === 'recover')) return false; // 주먹을 내는 중에는 막지 못한다
          if (p.height === 'head' && this.h > 0.6) return p.kind !== 'upper'; // 올린 가드 사이로 어퍼컷은 들어간다
          if (p.height === 'body' && this.l > 0.6) return true;
          return false;
        },
        bonus(p, now) {
          if ((G.dazeT || 0) > 0) return 1.25;
          if (p.height === 'body' && this.h > 0.6) return 1.6;
          if (p.height === 'head' && this.l > 0.6) return 1.5;
          return 1;
        },
        onHit(zone, damage, now) {
          this.hits = this.hits.filter((x) => now - x.t < 2600); this.hits.push({ t: now, zone });
          const nh = this.hits.filter((x) => x.zone === 'head').length, nb = this.hits.length - nh;
          // 단계가 높을수록 가드가 빨리 올라온다 (상급: 한 대만 맞아도 바로 막는다)
          const lv = G.ai ? G.ai.level : 'mid', dl = lv === 'hard' ? 150 : lv === 'mid' ? 260 : 420, need = lv === 'hard' ? 1 : 2;
          if (zone === 'head' && this.mode !== 'high' && (nh >= need || damage >= 14)) { this.set('high', now, 2200 + Math.random() * 900, dl); this.hits = []; }
          else if (zone !== 'head' && this.mode !== 'low' && (nb >= need || damage >= 12)) { this.set('low', now, 2000 + Math.random() * 800, dl); this.hits = []; }
        },
        // 막아도 계속 두들기면 가드가 무너진다: 3초 안에 세 번 막으면 손이 풀려 잠깐 무방비가 된다
        onBlocked(now) {
          this.blk = (this.blk || []).filter((x) => now - x < 3000); this.blk.push(now);
          if (this.blk.length >= 3) { this.blk = []; this.mode = 'mid'; this.pend = null; this.next = now + 3200; this.until = 0; G.dazeT = Math.max(G.dazeT || 0, 1.0); return true; }
          this.until = Math.max(this.until, now + 500);
          return false;
        },
        tick(dt, now, active) {
          if (!active || (G.dazeT || 0) > 0) { this.mode = 'mid'; this.pend = null; }
          else {
            if (this.pend && now >= this.pend.at) { this.mode = this.pend.mode; this.until = now + this.pend.dur; this.pend = null; this.next = this.until + 3500 + Math.random() * 4000; }
            if (this.mode !== 'mid' && now > this.until) { this.mode = 'mid'; this.next = now + 3500 + Math.random() * 4000; }
            // 가만히 있어도 가끔 스스로 가드를 바꾼다 (읽고 빈 곳을 치게)
            if (this.mode === 'mid' && !this.pend && now > this.next) { if (this.next) this.set(Math.random() < 0.6 ? 'high' : 'low', now, 1800 + Math.random() * 1200, 0); else this.next = now + 3000; }
          }
          const hu = G.hurt || 0, k = 1 - Math.exp(-dt * (9 - 5 * hu)); // 지치면 가드가 느려지고 다 올라오지 못한다
          this.h += ((this.mode === 'high' ? 1 - 0.3 * hu : 0) - this.h) * k;
          this.l += ((this.mode === 'low' ? 1 - 0.3 * hu : 0) - this.l) * k;
        },
      };
      // 이동 방식: 'mix' = 주먹 연타로 압박 전진 + 고개 기울여 돌기 + 확실히 걸으면 천천히 이동 (Boxing Bob 참고), 'step' = 예전 실제 걸음 확대
      this.moveMode = 'mix';
      // 상대 AI: 단계(off 연습 / easy 초 / mid 중 / hard 상)에 따라 예비 동작 길이·공격 간격·세기가 달라진다
      this.ai = { level: 'easy', st: 'idle', t: 0, next: 3.5, arm: 'L', kind: 'jab', w: 0, k: 0, lunge: 0, dur: 0.7 };
      this.playerHealth = 100; this.playerMax = 100; this.pko = 0; this.pHitT = -1e9;
      this.fightStyle = 'press'; // 'press' 압박(붙어서 싸운다) / 'out' 아웃파이팅(긴 거리를 지킨다): 한 손을 머리 위로 들어 고른다
      this.walkStep = false; // 실제 걸음으로 앞뒤 이동 (지금은 쓰지 않는다: 거리는 싸움 방식이 자동으로 맞춘다)
      this.mv = { X: 0, vx: 0, vz: 0, x: 0, z: 0, holdX: 0, holdZ: 0, sx: 0, sz: 0, close: 0, base: 0.86, throws: [] };
      this.combat.oppDist = 0.86;
      this.mapper.stepGain = 1;
      this.targets = null; // 최신 몸 위치 (추적 프레임마다 갱신)
      this.stats = { hits: 0, damage: 0, ko: 0, best: 0 };
      this.shake = 0;
      this.koT = -1;
      this.clock = { last: performance.now() };
      this.sparks = [];
      this.audio = null;
      this.calT = -1; // 기준 자세 잡는 중이면 남은 시간 (초)
      this.hitStop = 0; // 세게 맞은 순간 아주 잠깐 멈칫하는 시간 (초)
      this.foot = { x: 0, z: 0, tx: 0, tz: 0, next: 1.5, vx: 0, vz: 0, back: 0, lean: 0, dip: 0 }; // 상대의 발놀림
      this.fov = 78;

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
      this.camera = new T.PerspectiveCamera(74, 16 / 9, 0.04, 90);
      this.camera.position.set(0, EYE, CAM_BACK);
      this.camera.rotation.order = 'YXZ';
      this.camRot = { yaw: 0, pitch: 0, roll: 0 };
      this.headLook = true; // 고개 방향을 시점에 반영할지

      this.buildArena();
      this.buildOpponent();
      // 경기장과 상대는 한 묶음(world)으로 둔다: 경기 전 입장 장면에서는 이 묶음을 옮겨 내가 걸어 들어가는 것처럼 보이게 한다
      this.world = new T.Group();
      for (const c of [...this.scene.children]) this.world.add(c);
      this.scene.add(this.world);
      this.camLocal = new T.Vector3();
      this.buildPlayer();
      this.pre = root.PreFight ? new root.PreFight(this) : null;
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
      const glove = new T.MeshPhysicalMaterial({ color: 0x1b46c4, roughness: 0.36, clearcoat: 0.55, clearcoatRoughness: 0.28 }); // 상대는 블루 코너: 파란 글러브 (내 빨간 글러브와 헷갈리지 않게)
      this.flashMats = {};
      for (const part of D.parts) {
        const g = this.partGeometry(part);
        const skin = skinMat();
        const mats = [skin, cloth, glove];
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
      const tone = this.texture(root.FIGHTER_DATA.skinTex) ? new T.Color(0.62, 0.52, 0.46) : new T.Color(0.8, 0.76, 0.74); // 카메라 바로 앞이라 조명을 세게 받는다: 하얗게 뜨지 않게 톤을 낮춘다
      const skin = new T.MeshPhysicalMaterial({ map: this.texture(root.FIGHTER_DATA.skinTex), vertexColors: true, color: tone, roughness: 0.52, clearcoat: 0.2, clearcoatRoughness: 0.45, sheen: 0.25, sheenColor: new T.Color(0x7a2a1c), sheenRoughness: 0.6 });
      const cloth = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
      const glove = new T.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.36, clearcoat: 0.55, clearcoatRoughness: 0.28 });
      const mats = [skin, cloth, glove];
      // 위팔과 어깨는 눈 바로 옆에 있어서 그대로 그리면 화면 가장자리를 크게 가린다: 카메라에서 32cm 안쪽은 그리지 않는다
      this.nearClip = new T.Plane(new T.Vector3(0, 0, -1), 0);
      this.renderer.localClippingEnabled = true;
      const upMats = mats.map((m) => { const c = m.clone(); c.clippingPlanes = [this.nearClip]; c.side = T.DoubleSide; return c; });
      const geo = {};
      for (const k in D) geo[k] = this.partGeometry(D[k]);
      // 위팔 조각에는 어깨와 가슴 살이 넓게 붙어 있어서 1인칭에서는 팔 옆에 지느러미처럼 튀어나온다: 팔 굵기로 다듬는다
      if (geo.upperarm) {
        const pa = geo.upperarm.attributes.position;
        for (let i = 0; i < pa.count; i++) {
          const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i), r = Math.hypot(x, z), rm = 0.072;
          const lim = y < 0.04 ? 0.05 : rm; // 어깨 끝은 둥근 어깨 살(capS) 안으로 들어가게 오므린다
          if (y < 0.16 && r > lim) pa.setXYZ(i, (x * lim) / r, Math.max(y, 0), (z * lim) / r);
          else if (y < 0) pa.setY(i, 0);
        }
        // 팔꿈치 쪽: 위팔 조각이 팔꿈치를 7cm 넘어 이어져 있어서, 팔을 굽히면 아래팔 밖으로 계단처럼 삐져나온다. 팔꿈치에서 둥글게 끝낸다
        const L1 = D.upperarm.len || 0.266;
        for (let i = 0; i < pa.count; i++) {
          const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i), r = Math.hypot(x, z);
          if (y > L1 - 0.03) {
            const k = Math.min(1, (y - (L1 - 0.03)) / 0.1);
            const lim = 0.062 - 0.012 * k;
            const f = r > lim ? lim / r : 1;
            pa.setXYZ(i, x * f, Math.min(y, L1 + 0.012), z * f);
          }
        }
        pa.needsUpdate = true;
      }
      // 아래팔 뿌리: 팔꿈치 뒤로 불룩 튀어나온 살(반지름 8cm)을 팔꿈치 덮개 안으로 줄인다
      if (geo.forearm) {
        const pf = geo.forearm.attributes.position;
        for (let i = 0; i < pf.count; i++) {
          const x = pf.getX(i), y = pf.getY(i), z = pf.getZ(i), r = Math.hypot(x, z);
          if (y < 0.03) {
            const lim = 0.056;
            const f = r > lim ? lim / r : 1;
            pf.setXYZ(i, x * f, Math.max(y, -0.025), z * f);
          }
        }
        pf.needsUpdate = true;
      }
      const part = (name, flip) => {
        const m = new T.Mesh(geo[name], D[name].groups.map((gr) => (name === 'upperarm' ? upMats : mats)[gr.mat]));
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
      // 팔꿈치·어깨의 이음매를 덮는 살 (마디 사이가 끊겨 보이지 않게)
      const capMat = new T.MeshPhysicalMaterial({ color: new T.Color(0.37, 0.245, 0.185), roughness: 0.6, sheen: 0.25, sheenColor: new T.Color(0x7a2a1c), sheenRoughness: 0.6 });
      const capGeo = new T.SphereGeometry(1, 20, 14);
      const capMatS = capMat.clone(); capMatS.clippingPlanes = [this.nearClip];
      for (const key of ['leftHand', 'rightHand']) {
        const m = this.me[key];
        m.capE = new T.Mesh(capGeo, capMatS); m.capS = new T.Mesh(capGeo, capMatS);
        m.capE.scale.setScalar(0.05); m.capS.scale.set(0.078, 0.082, 0.078);
        for (const c of [m.capE, m.capS]) { c.visible = false; c.castShadow = true; c.frustumCulled = false; this.scene.add(c); }
        // 위팔이 잘린 자리를 막는 살색 단면 (속이 빈 조각으로 보이지 않게)
        m.cut = new T.Mesh(new T.CircleGeometry(1, 24), new T.MeshBasicMaterial({ color: new T.Color(0.33, 0.21, 0.16), side: T.DoubleSide }));
        m.cut.visible = false; m.cut.frustumCulled = false; this.scene.add(m.cut);
        m.L1 = m.seg2.userData.len || 0.28; m.L2 = m.seg.userData.len || 0.266;
        m.pole = new T.Vector3(left0(key) ? -0.5 : 0.5, -0.8, 0.2).normalize();
        // 내 팔 그림자가 상대 가슴에 얼룩처럼 떨어져 지저분해 보인다: 팔은 그림자를 드리우지 않는다
        for (const o of Object.values(m)) if (o && o.isObject3D) o.traverse((c) => { c.castShadow = false; });
      }
      // 맞을 때 튀는 땀방울
      const N = 90, pos = new Float32Array(N * 3).fill(-99);
      const dg = new T.BufferGeometry();
      dg.setAttribute('position', new T.BufferAttribute(pos, 3));
      this.drops = { n: N, pos, vel: new Float32Array(N * 3), life: new Float32Array(N), next: 0,
        pts: new T.Points(dg, new T.PointsMaterial({ color: 0xdfe8f0, size: 0.007, transparent: true, opacity: 0.55, depthWrite: false, sizeAttenuation: true })) };
      this.drops.pts.frustumCulled = false;
      this.scene.add(this.drops.pts);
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
      this.mv.base = d;
    }
    setStepGain(k) {
      this.stepGainSet = k;
      this.mapper.stepGain = this.moveMode === 'step' ? k : 1;
    }
    setSensitivity(v) {
      this.detector.sensitivity = v;
    }
    setStance(s) {
      this.combat.stance = s;
      this.detector.stance = s;
    }
    setAspect(a) {
      this.detector.aspect = a;
      this.mapper.aspect = a;
    }
    // 기준 자세 잡기: sec초 동안 가드 자세로 서 있으면 그 자리와 자세를 기준(0)으로 삼는다
    calibrate(sec) {
      this.calT = Math.max(1.8, sec === undefined ? 3 : sec);
      this.calSeen = false;
      this.mapper.lockBase = true;
    }
    initAudio() {
      try {
        const AC = root.AudioContext || root.webkitAudioContext;
        if (!AC) return null;
        const ac = (this.audio = this.audio || new AC());
        if (ac.state === 'suspended') ac.resume();
        if (!this.noise) {
          // 흰 소음 2초 (타격음·관중 소리의 재료)
          const len = ac.sampleRate * 2, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
          for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
          this.noise = buf;
          this.master = ac.createGain();
          this.master.gain.value = 0.9;
          const comp = ac.createDynamicsCompressor();
          this.master.connect(comp).connect(ac.destination);
          // 관중 웅성거림 (계속 깔린다)
          const src = ac.createBufferSource(), bp = ac.createBiquadFilter(), g = ac.createGain();
          src.buffer = buf; src.loop = true;
          bp.type = 'bandpass'; bp.frequency.value = 520; bp.Q.value = 0.5;
          g.gain.value = 0.035;
          const lp = ac.createBiquadFilter(); // 라커룸·통로에서는 벽 너머로 먹먹하게 들린다
          lp.type = 'lowpass'; lp.frequency.value = 9000; lp.Q.value = 0.3;
          src.connect(bp).connect(g).connect(lp).connect(this.master);
          src.start();
          this.crowdGain = g;
          this.crowdLP = lp;
        }
        return ac;
      } catch (e) { return null; }
    }
    // 소음 한 토막: 걸러서 짧게 낸다
    burst(freq, q, dur, vol, type, when, sweepTo) {
      const ac = this.audio;
      const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
      src.buffer = this.noise;
      f.type = type || 'bandpass'; f.frequency.setValueAtTime(freq, when); f.Q.value = q;
      if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, when + dur);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), when + Math.min(0.008, dur * 0.2));
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      src.connect(f).connect(g).connect(this.master);
      src.start(when, Math.random() * 1.5, dur + 0.05);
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

    // 시계: 재생 도구가 가짜 시계(vclock)를 넣으면 그것을 쓴다
    wall() { return this.vclock !== undefined ? this.vclock : performance.now(); }
    // 추적 프레임 시각 기준의 지금 (추적 프레임 사이도 이어서 흐른다)
    poseNow() { return (this.tNow || 0) + (this.wall() - (this.tAt === undefined ? this.wall() : this.tAt)); }

    // ---------- 추적 프레임 처리 ----------
    onPose(lm, world, t, hands) {
      this.tNow = t; this.tAt = this.wall();
      this.gestureTick(lm, world, t);
      const r = this.detector.update(lm, world, t);
      for (const e of r.events) {
        this.combat.noteStrike(e);
        this.renameHit(e);
        const armEv = !/kick|knee|elbow/.test(e.type);
        // 발차기·무릎 이름은 실제로 맞았을 때만 띄운다 (서 있기만 해도 '앞차기'가 뜨던 문제)
        if (!(armEv && this.punchOn !== false) && !(/kick|knee/.test(e.type) && this.punchOn !== false)) this.ui.move(`${SIDE[e.side]}${e.type === 'knee' ? '무릎' : e.type === 'elbow' ? '팔꿈치' : e.type.endsWith('kick') ? '발' : '손'} ${root.MoveDetector.LABELS[e.type]}`);
      }
      this.ui.states(r.state);
      this.lastState = r.state;
      const o = this.mapper.update(lm, world, t, hands);
      if (!o) return;
      this.armDirTick(world, lm, t);
      if (!(o.legsVisible || (r.state && r.state.legsVisible))) this.cropKickTick(lm, t);
      const fighting = this.koT < 0 && this.calT < 0 && !(this.pre && this.pre.active);
      if (this.ptrig && this.punchOn !== false) {
        const locker = !!(this.pre && this.pre.active && this.pre.phase === 'locker');
        for (const e of this.ptrig.update(lm, world, t)) {
          if (fighting || locker) this.punchEvent(e, o, t);
          if (locker && e.type === 'punch' && this.pre.trigPunch) this.pre.trigPunch(e.side, t); // 라커룸 미트도 같은 주먹 판정으로 받는다
        }
        if (!fighting) for (const sd of ['left', 'right']) { const p = this.pm[sd]; if (p && !locker) this.pm[sd] = null; }
      }
      if (this.ui.reach) this.ui.reach(o.limbs.leftHand && o.limbs.leftHand.reach, o.limbs.rightHand && o.limbs.rightHand.reach, this.mapper.camDist, this.mapper.distSource);
      this.combat.addJoints(o.limbs);
      this.swing(o.limbs, t);
      const pre = this.pre && this.pre.active;
      if (pre) this.pre.onLimbs(o.limbs, t, r.events);
      if (this.koT < 0 && this.calT < 0 && !pre) {
        this.combat.applyAssist(o.limbs, t);
        let hs = this.combat.update(o.limbs, t, o.head);
        // 주먹 발동으로 이미 나간 손은 닿음 판정으로 한 번 더 맞히지 않는다
        // 손 타격은 모두 '주먹 내기'로 통일한다: 닿음 판정이나 동작 인식이 잡은 주먹도 글러브가 날아가 닿는 순간에 맞는다
        if (this.punchOn !== false) {
          const KIND = { hook: 'hook', body_hook: 'hook', uppercut: 'upper' };
          hs = hs.filter((h) => {
            if (!h.arm && !/Elbow/.test(h.limb) && this.km[h.side] && t - this.km[h.side].t0 < 900) { this.combat.health = Math.min(this.combat.maxHealth, this.combat.health + h.damage); return false; } // 나가는 중인 발차기는 닿는 순간에 한 번만 맞는다
            if (!h.arm || /Elbow/.test(h.limb) || h.type === 'elbow') return true;
            this.combat.health = Math.min(this.combat.maxHealth, this.combat.health + h.damage); // 판정기가 이미 깎은 체력을 되돌린다
            this.startPunch(h.side, KIND[h.type] || 'straight', h.zone === 'head' ? 'head' : 'body', Math.max(0.3, Math.min(1, (h.speed - 2) / 5)), t);
            return false;
          });
          for (const e of r.events) {
            if (/kick|knee/.test(e.type)) { if (r.state && r.state.legsVisible && this.startKick(e.side, e.type, t)) hs = hs.filter((h) => { if (h.arm || h.side !== e.side || /Elbow/.test(h.limb)) return true; this.combat.health = Math.min(this.combat.maxHealth, this.combat.health + h.damage); return false; }); continue; }
            if (/elbow/.test(e.type)) continue;
            this.startPunch(e.side, KIND[e.type] || 'straight', /^body_/.test(e.type) ? 'body' : 'head', 0.6, t);
          }
        }
        for (const h of hs) { if (!h.arm && !h.trig) (this.lastLegHit || (this.lastLegHit = {}))[h.side] = t; if (h.arm) this.lastContact = Object.assign(this.lastContact || {}, { [h.side]: t }); this.onHit(h); }
        if (this.pre && this.pre.phase === 'fight' && this.coachOn !== false) this.pre.corner(o.limbs, t, hs);
        if (this.pre && this.pre.phase === 'fight') this.pre.breathe(o.limbs, t);
      } else if (this.koT >= 0 && this.pre && this.pre.phase === 'fight') this.pre.corner(o.limbs, t, []); // KO 뒤 두 손 들기
      this.targets = o;
    }

    // ---------- 팔 방향 (Boxing Bob 방식) ----------
    // 1인칭 팔은 손 위치를 따라가지 않고, 웹캠이 본 위팔·아래팔의 '방향'만 가져와 게임 팔(길이 고정)에 붙인다.
    // 웹캠이 잘 못 재는 앞뒤 거리 대신 관절 방향을 쓰니 팔꿈치가 실제처럼 굽고, 어깨에서 이어진 내 팔처럼 보인다.
    armDirTick(world, lm, t) {
      if (!world || !lm) return;
      const OE = root.BodyMapper.OneEuro;
      this.adir = this.adir || {};
      const dt = this.adirT ? Math.max(0.001, Math.min(0.1, (t - this.adirT) / 1000)) : 0.033;
      this.adirT = t;
      const vis = (i) => (lm[i].visibility === undefined ? 1 : lm[i].visibility);
      const ZB = this.armZBoost || 1.35; // 웹캠은 앞뒤 성분을 작게 읽는다: 앞뒤 방향을 조금 키운다
      const dirOf = (a, b) => {
        let x = -(world[b].x - world[a].x), y = -(world[b].y - world[a].y), z = (world[b].z - world[a].z) * ZB;
        const n = Math.hypot(x, y, z) || 1;
        return [x / n, y / n, z / n];
      };
      for (const [side, S, E, W] of [['left', 11, 13, 15], ['right', 12, 14, 16]]) {
        const a = this.adir[side] || (this.adir[side] = { ok: false, fu: [0, 1, 2].map(() => new OE(1, 4)), ff: [0, 1, 2].map(() => new OE(1.2, 5)), up: [0, -1, 0], fo: [0, 0.4, -0.9], lost: 0 });
        const ok = vis(S) > 0.5 && vis(E) > 0.12 && vis(W) > 0.12;
        if (!ok) {
          // 팔을 놓치면 사라지게 두지 않고 가드 자세로 천천히 돌아간다 (화면 밖으로 나가도 내 팔은 늘 보인다)
          a.lost += dt;
          if (a.lost > 0.3) {
            const sx = side === 'left' ? -1 : 1, k = 1 - Math.exp(-dt * 5);
            const ru = [sx * 0.22, -0.9, -0.37], rf = [-sx * 0.3, 0.62, -0.72];
            const mix = (cur, r) => { const v = cur.map((c, i) => c + (r[i] - c) * k), n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
            a.up = mix(a.up, ru); a.fo = mix(a.fo, rf); a.ok = true; a.rest = true;
            for (const f of a.fu.concat(a.ff)) { f.x = null; f.dx = 0; }
          }
          continue;
        }
        a.rest = false;
        a.lost = 0;
        const u = dirOf(S, E), f = dirOf(E, W);
        const fu = u.map((v, i) => a.fu[i].filter(v, dt)), fo = f.map((v, i) => a.ff[i].filter(v, dt));
        const nu = Math.hypot(...fu) || 1, nf = Math.hypot(...fo) || 1;
        // 가만히 있을 때의 잔떨림은 버린다: 방향이 약 3도(팔 끝에서 1.5cm) 넘게 바뀔 때만 그 넘는 만큼 따라간다
        const hold = (cur, nv) => {
          const dd = Math.hypot(nv[0] - cur[0], nv[1] - cur[1], nv[2] - cur[2]), DB = this.armDead === undefined ? 0.055 : this.armDead;
          if (!a.ok || dd <= DB) return a.ok ? cur : nv;
          const k = (dd - DB) / dd, r = cur.map((v, i) => v + (nv[i] - v) * k), n = Math.hypot(...r) || 1;
          return r.map((v) => v / n);
        };
        a.up = hold(a.up, fu.map((v) => v / nu)); a.fo = hold(a.fo, fo.map((v) => v / nf));
        a.ok = true;
      }
    }
    // 노트북처럼 카메라가 허벅지에서 잘릴 때의 킥·니킥: 평소엔 무릎이 화면 밖에 있다가, 무릎을 차올리면 화면 안으로 빠르게 올라온다.
    // 무릎이 골반 가까이까지 올라오면 니킥, 그때 상체가 반대쪽으로 기울거나 뒤로 젖혀지면(돌려차기의 균형 잡기) 미들킥으로 본다
    cropKickTick(lm, t) {
      if (this.cropKick === false || !lm || lm.length < 27) return;
      const vis = (i) => (lm[i].visibility === undefined ? 1 : lm[i].visibility);
      if (vis(11) < 0.5 || vis(12) < 0.5) return;
      const sw = Math.abs(lm[11].x - lm[12].x) || 0.1;
      const ck = this.ck || (this.ck = { left: { h: [], last: -1e9 }, right: { h: [], last: -1e9 } });
      for (const [side, H, K, other] of [['left', 23, 25, 24], ['right', 24, 26, 23]]) {
        const c = ck[side];
        const hipY = vis(H) > 0.3 && lm[H].y < 1 ? lm[H].y : Math.max(lm[11].y, lm[12].y) + sw * 1.5;
        const inK = vis(K) > 0.45 && lm[K].y < 0.97 && lm[K].y > 0;
        const rel = inK ? (lm[K].y - hipY) / sw : 3; // 골반 아래로 몇 어깨너비인가 (화면 밖이면 3)
        c.h = c.h.filter((x) => t - x.t <= 400); c.h.push({ t, rel });
        if (t - c.last < 800 || t - ck[side === 'left' ? 'right' : 'left'].last < 500) continue;
        const was = Math.max(...c.h.map((x) => x.rel));
        if (rel < 0.75 && was - rel > 0.6) {
          c.last = t;
          // 상체 기울기: 어깨 중심이 골반 중심에서 차는 발 반대쪽으로 쏠렸는지
          const shX = (lm[11].x + lm[12].x) / 2, hpX = vis(H) > 0.3 && vis(other) > 0.3 ? (lm[23].x + lm[24].x) / 2 : shX;
          const away = (shX - hpX) / sw * (lm[K].x > hpX ? -1 : 1);
          const type = away > 0.25 ? 'middle_kick' : 'knee';
          this.lastCropKick = { t, side, type, rel, away };
          const fighting = this.koT < 0 && this.calT < 0 && !(this.pre && this.pre.active);
          if (fighting && this.punchOn !== false && this.startKick(side, type, t)) this.km[side].crop = true;
        }
      }
    }
    // 선수 모델(fighter.glb)의 다리를 떼어 1인칭 킥 다리로 쓴다: 허벅지(반바지 포함)와 정강이+발을 뼈 가중치로 갈라 굳은 조각으로 만든다.
    // 조각마다 위쪽 관절을 원점, 아래 관절 쪽을 +Y로 맞춰 두고, 발끝이 향하는 쪽(앞)을 기억해 둔다
    buildLegPieces(sk) {
      const T = this.T, g0 = sk.geometry, P = g0.attributes.position, SI = g0.attributes.skinIndex, SW = g0.attributes.skinWeight, idx = g0.index;
      const bones = sk.skeleton.bones, inv = sk.skeleton.boneInverses;
      const bi = (n) => bones.findIndex((b) => b.name.replace(/^mixamorig:?/, '') === n);
      const bp = (i) => new T.Vector3().setFromMatrixPosition(inv[i].clone().invert());
      const dom = new Int16Array(P.count);
      for (let v = 0; v < P.count; v++) { let best = 0, bw = -1; for (let k = 0; k < 4; k++) { const w = SW.getComponent(v, k); if (w > bw) { bw = w; best = SI.getComponent(v, k); } } dom[v] = best; }
      const unit = 1.86 / (bp(bi('Head')).distanceTo(bp(bi('LeftFoot'))) * 1.1);
      const mat = (Array.isArray(sk.material) ? sk.material[0] : sk.material).clone();
      const out = { unit };
      for (const [side, S] of [['left', 'Left'], ['right', 'Right']]) {
        const iU = bi(S + 'UpLeg'), iL = bi(S + 'Leg'), iF = bi(S + 'Foot'), iT = bi(S + 'ToeBase');
        if (iU < 0 || iL < 0 || iF < 0) return false;
        const lower = new Set([iL, iF]); bones.forEach((b, i) => { if (new RegExp('^(mixamorig:?)?' + S + 'Toe').test(b.name)) lower.add(i); });
        const pU = bp(iU), pL = bp(iL), pF = bp(iF), toe = iT >= 0 ? bp(iT).sub(pF) : new T.Vector3(1, 0, 0);
        const make = (set, A, B) => {
          const tris = [];
          for (let i = 0; i < idx.count; i += 3) { const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2); if ((set.has(dom[a]) ? 1 : 0) + (set.has(dom[b]) ? 1 : 0) + (set.has(dom[c]) ? 1 : 0) >= 2) tris.push(a, b, c); }
          const g = new T.BufferGeometry();
          for (const k of ['position', 'normal', 'uv']) if (g0.attributes[k]) g.setAttribute(k, g0.attributes[k].clone());
          g.setIndex(tris);
          const dir = B.clone().sub(A), len = dir.length(); dir.normalize();
          const q = new T.Quaternion().setFromUnitVectors(dir, new T.Vector3(0, 1, 0));
          g.translate(-A.x, -A.y, -A.z); g.applyQuaternion(q);
          const front = toe.clone().applyQuaternion(q); front.y = 0; if (front.lengthSq() < 1e-8) front.set(0, 0, 1); front.normalize();
          const mesh = new T.Mesh(g, mat); mesh.frustumCulled = false; mesh.visible = false; mesh.matrixAutoUpdate = false; mesh.castShadow = false;
          this.scene.add(mesh);
          return { mesh, len: len * unit, front };
        };
        out[side] = { thigh: make(new Set([iU]), pU, pL), shin: make(lower, pL, pF) };
      }
      this.legGlb = out;
      return true;
    }
    // 다리가 화면에 안 잡히는 킥(카메라가 허벅지에서 잘릴 때): 내 다리를 화면 아래에서 차올라오는 모양으로 그린다 (허벅지·정강이·발)
    cropLegTick() {
      const T = this.T, cam = this.camera;
      if (!this.cropLeg) {
        const skin = new T.MeshStandardMaterial({ color: new T.Color(0.62, 0.47, 0.38), roughness: 0.6 });
        const shorts = new T.MeshStandardMaterial({ color: 0x1a1a22, roughness: 0.85 });
        const mk = (r, len, mat) => { const g = new T.CapsuleGeometry(r, len, 6, 14); g.translate(0, len / 2 + r, 0); const m = new T.Mesh(g, mat); m.frustumCulled = false; m.visible = false; m.userData.len = len + 2 * r; this.scene.add(m); return m; };
        const foot = new T.Mesh(new T.BoxGeometry(0.1, 0.07, 0.24).translate(0, 0, 0.08), skin); foot.visible = false; foot.frustumCulled = false; this.scene.add(foot);
        this.cropLeg = { thigh: mk(0.085, 0.3, shorts), shin: mk(0.055, 0.32, skin), foot };
      }
      const C = this.cropLeg;
      let k = null; for (const sd of ['left', 'right']) if (this.km[sd] && (this.km[sd].crop || (this.legGlb && this.legModelOn !== false))) k = this.km[sd]; // 선수 모델 다리가 있으면 다리가 보이는 킥도 그 다리로 그린다
      const LG = this.legGlb;
      if (LG) for (const sd of ['left', 'right']) { LG[sd].thigh.mesh.visible = false; LG[sd].shin.mesh.visible = false; }
      if (!k) { C.thigh.visible = C.shin.visible = C.foot.visible = false; return; }
      const sx = k.side === 'left' ? -1 : 1;
      cam.updateMatrixWorld();
      const Hp = (this.tmpLH || (this.tmpLH = new T.Vector3())).set(sx * 0.13, -0.8, 0.08); cam.localToWorld(Hp);
      const F0 = (this.tmpLF || (this.tmpLF = new T.Vector3())).set(sx * 0.16, -1.55, -0.15); cam.localToWorld(F0);
      const fp = this.kickPos(k.side, { x: F0.x, y: F0.y - EYE, z: F0.z });
      const F = (this.tmpLF2 || (this.tmpLF2 = new T.Vector3())).set(fp.x, fp.y + EYE, fp.z);
      if (!k.crop) { // 다리가 보이는 킥: 추적한 발 자리(이미 목표로 날아가는 중)를 쓰고, 예전 다리 그림은 숨긴다
        const mf = this.me[k.side === 'left' ? 'leftFoot' : 'rightFoot'], mk = this.me[k.side === 'left' ? 'leftKnee' : 'rightKnee'];
        if (mf && mf.has && mf.pos) F.copy(mf.pos);
        for (const mm of [mf, mk]) if (mm) for (const part of ['seg', 'seg2', 'end', 'joint']) if (mm[part] && mm[part].visible !== undefined) mm[part].visible = false;
      }
      const K = this.tmpLK || (this.tmpLK = new T.Vector3());
      if (k.type === 'knee') { K.copy(F); F.set(K.x + sx * 0.02, K.y - 0.36, K.z + 0.12); }
      else { K.lerpVectors(Hp, F, 0.5); K.x += sx * 0.32; K.y -= 0.04; }
      if (LG && this.legModelOn !== false) {
        // 선수 모델의 다리: 골반 -> 무릎 -> 발목을 실제 다리 길이로 풀고 조각을 맞춰 놓는다
        const G = LG[k.side], L1 = G.thigh.len, L2 = G.shin.len;
        C.thigh.visible = C.shin.visible = C.foot.visible = false;
        if (k.type !== 'knee') {
          const dv = this.tmpA.subVectors(F, Hp); let d = dv.length() || 1e-3; dv.multiplyScalar(1 / d);
          const maxR = (L1 + L2) * 0.985;
          if (d > maxR) { Hp.addScaledVector(dv, d - maxR); d = maxR; } // 멀면 골반이 따라 나간다
          const pole = this.tmpB.set(sx * 0.6, 0.8, 0).transformDirection(cam.matrixWorld); pole.addScaledVector(dv, -pole.dot(dv)).normalize();
          const ax = (L1 * L1 - L2 * L2 + d * d) / (2 * d), hh = Math.sqrt(Math.max(0, L1 * L1 - ax * ax));
          K.copy(Hp).addScaledVector(dv, ax).addScaledVector(pole, hh);
        }
        const hint = (this.tmpLHint || (this.tmpLHint = new T.Vector3())), Y = this.tmpLY || (this.tmpLY = new T.Vector3()), X = this.tmpLX || (this.tmpLX = new T.Vector3()), Z = this.tmpLZ || (this.tmpLZ = new T.Vector3());
        const Mw = this.tmpLMw || (this.tmpLMw = new T.Matrix4()), Ml = this.tmpLMl || (this.tmpLMl = new T.Matrix4());
        const put = (pc, a, b) => {
          Y.subVectors(b, a); const L = Y.length() || 1e-3; Y.multiplyScalar(1 / L);
          hint.set(0, 1, -0.5).transformDirection(cam.matrixWorld); // 무릎·정강이 앞면은 위(와 조금 앞)를 본다
          Z.copy(hint).addScaledVector(Y, -hint.dot(Y)); if (Z.lengthSq() < 1e-6) Z.set(0, 0, -1).transformDirection(cam.matrixWorld); Z.normalize();
          X.crossVectors(Y, Z);
          Mw.makeBasis(X, Y, Z);
          const f = pc.front; Ml.makeBasis(X.set(0, 1, 0).cross(f), Y.set(0, 1, 0), f).transpose(); // 조각의 (옆, 축, 앞) -> 표준 축
          Mw.multiply(Ml);
          const u = LG.unit; Mw.scale(X.set(u, u * L / pc.len, u)); Mw.setPosition(a);
          pc.mesh.matrix.copy(Mw); pc.mesh.visible = true;
        };
        put(G.thigh, Hp, K); put(G.shin, K, F);
        return;
      }
      const seg = (m, a, b) => { const d = this.tmpA.subVectors(b, a), L = d.length() || 1e-3; m.position.copy(a); m.quaternion.setFromUnitVectors(this.tmpB.set(0, 1, 0), d.multiplyScalar(1 / L)); m.scale.set(1, L / m.userData.len, 1); m.visible = true; };
      seg(C.thigh, Hp, K); seg(C.shin, K, F);
      C.foot.position.copy(F); C.foot.quaternion.copy(C.shin.quaternion); C.foot.visible = true;
    }
    // 팔꿈치가 가드 때보다 얼마나 더 펴졌는지 (0~1). 가드 각도는 사람마다 달라서 낮은 쪽을 빠르게, 높은 쪽을 느리게 따라가는 기준선으로 잡는다
    realExtTick(l, follow, ad) {
      const r = this.rext || (this.rext = {}), e = r[l.side] || (r[l.side] = { base: null, v: 0, t: 0 });
      if (this.realExt === false || l.bend === undefined || !isFinite(l.bend)) { e.v *= 0.8; return e.v; }
      const now = this.poseNow(), dt = e.t ? Math.max(0.001, Math.min(0.12, (now - e.t) / 1000)) : 0.033; e.t = now;
      const b = l.bend * 57.3;
      if (e.base === null) e.base = b;
      e.base += (b - e.base) * Math.min(1, dt / (b < e.base ? 0.35 : 3.5));
      const lo = this.realExtLo || 9, span = this.realExtSpan || 20;
      // 팔을 축 늘어뜨려도 팔꿈치는 펴진다: 아래팔이 바닥 쪽을 가리키면(손을 내린 것) 뻗은 걸로 치지 않는다
      const cl = (v) => Math.max(0, Math.min(1, v)), gate = ad ? cl((ad.fo[1] + 0.6) / 0.25) * cl((0.75 - ad.fo[1]) / 0.25) * cl((0.2 - ad.up[1]) / 0.3) : 1; // 팔을 머리 위로 든 것도 뻗기가 아니다
      const x = gate * Math.max(0, Math.min(1, (b - e.base - lo) / span));
      e.v += (x - e.v) * Math.min(1, dt * (x > e.v ? 30 : 12)); // 뻗을 때는 바로, 접을 때는 조금 부드럽게
      // 그릴 팔꿈치 각도: 잰 각도를 그대로 쓴다. 다만 웹캠은 앞으로 뻗는 팔을 덜 펴진 것으로 읽으므로, 그 사람이 가장 많이 폈을 때(최근 1분의 최대)가
      // 다 편 팔(172도)이 되도록 가드 각도 위쪽만 조금 늘린다 (실제로 다 펴지는 사람은 그대로 1:1)
      e.mx = Math.max((e.mx || 0) * Math.exp(-dt / 60), b - e.base);
      const kk = Math.max(1, Math.min(this.bendGainMax || 1.6, (172 - e.base) / Math.max(40, e.mx)));
      const bm = b <= e.base ? b : Math.min(176, e.base + (b - e.base) * kk);
      // 프레임이 낮으면 팔이 가장 펴진 순간이 프레임 사이에 빠진다: 펴지는 중이면 그 속도로 조금 앞을 내다보고, 가장 펴진 값을 0.1초 붙잡아 둔다
      const rate = e.bRaw === undefined ? 0 : (bm - e.bRaw) / dt; e.bRaw = bm;
      const lead = dt > 0.04 && rate > 120 ? Math.min(25, rate * Math.min(0.06, dt * 0.8)) : 0;
      const bp = Math.min(176, bm + lead);
      if (bp >= (e.pk || 0) || now - (e.pkT || 0) > 100) { e.pk = bp; e.pkT = now; }
      const bt = Math.max(bp, now - e.pkT <= 100 ? e.pk : 0);
      e.bm = e.bm === undefined ? bt : e.bm + (bt - e.bm) * Math.min(1, dt * 40);
      e.gate = gate;
      return e.v;
    }
    // 방향으로 그린 팔: 어깨(몸에 붙은 고정 위치) -> 팔꿈치 -> 손. 주먹이 날아가는 중이면 손을 목표로 보내고 팔꿈치는 두 마디 IK로 푼다
    armByDir(m, l, ad, o, follow) {
      const T = this.T, sx = l.side === 'left' ? -1 : 1;
      const hd = o ? o.head : { x: 0, y: 0, z: 0 };
      const hz = this.moveMode !== 'step' ? Math.max(-0.1, Math.min(0.25, hd.z)) : hd.z;
      const S = this.tmpS || (this.tmpS = new T.Vector3());
      // 팔은 시점(카메라)에 붙여 그린다: 어깨는 화면 바로 아래에 있고, 가드를 올리면 글러브가 화면 아래쪽 양옆에 늘 보인다
      const AA = this.armAnchor || (this.armAnchor = { x: 0.17, y: -0.2, z: -0.07 });
      const cam = this.camera; cam.updateMatrixWorld();
      const E = this.tmpE || (this.tmpE = new T.Vector3()), H = this.tmpH || (this.tmpH = new T.Vector3());
      S.set(sx * AA.x, AA.y, AA.z);
      // 실제 팔을 얼마나 뻗었는지 (팔꿈치 각도): 웹캠은 앞으로 뻗는 깊이를 작게 읽으므로, 그 사람의 가드 각도에서 얼마나 더 펴졌는지로 본다
      const rx = this.realExtTick(l, follow, ad);
      E.set(S.x + ad.up[0] * m.L1, S.y + ad.up[1] * m.L1, S.z + ad.up[2] * m.L1);
      H.set(E.x + ad.fo[0] * m.L2, E.y + ad.fo[1] * m.L2, E.z + ad.fo[2] * m.L2);
      // 가드를 올려도 글러브가 화면 한가운데를 가리지 않게 한다: 눈앞 한가운데로 들어온 손은 아래·바깥으로 비켜 그린다 (1인칭 게임의 관례)
      { const fr = this.armFree !== false; // 팔 방향을 실제 팔 그대로 (위로 들면 위로, 내리면 화면 아래로 빠진다). false면 예전처럼 가드 자리에 묶는다
        const lim = fr ? -0.06 : -0.17, wide = fr ? 0.12 : 0.25, kc = fr ? 0.6 : 0.25;
        if (H.y > lim) H.y = lim + (H.y - lim) * kc;
        if (sx * H.x < wide) H.x = sx * (wide - (wide - sx * H.x) * kc);
        if (H.z > -0.42) H.z = -0.42 + (H.z + 0.42) * 0.3;
        // 주먹이 나가지 않는 동안에는 글러브가 늘 화면 아래 양옆(가드 자리)에 크게 보이게 한다: 손을 내리거나 앞으로 뻗고 있어도 멀리 작게 떠 있지 않는다.
        // 그래야 주먹을 낼 때 '가까이 있던 글러브가 뻗어 나갔다가 접혀 돌아오는' 움직임이 뚜렷하다
        if (this.guardBox !== false && !fr) {
          if (H.z < -0.47) H.z = -0.47 + (H.z + 0.47) * 0.2;
          if (H.y < -0.235) H.y = -0.235 + (H.y + 0.235) * 0.2;
          if (H.y < -0.27) H.y = -0.27 + (H.y + 0.27) * 0.15; if (H.y < -0.31) H.y = -0.31; if (H.z > -0.4) H.z = -0.4; // 손을 축 늘어뜨려도 글러브 윗부분은 화면 아래에 남는다
          if (sx * H.x > 0.36) H.x = sx * (0.36 + (sx * H.x - 0.36) * 0.3);
        } else if (fr) { if (H.z > -0.3) H.z = -0.3 + (H.z + 0.3) * 0.4; } // 눈 바로 앞으로만 오지 않게
        // 손을 내리고 있어도 글러브는 화면 아래쪽에 남는다: 팔이 아예 안 보이면 내 팔이 따라오는지 알 수 없다 (game.armFloor=false 로 끈다)
        if (fr && this.armFloor !== false) { if (H.y < -0.25) H.y = -0.25 + (H.y + 0.25) * 0.2; if (H.y < -0.3) H.y = -0.3; if (H.z > -0.4) H.z = -0.4; this.armFl = true; } else this.armFl = false;
        // 팔꿈치 각도와 팔 거리를 실제 팔과 같게: 어깨에서 손까지의 거리를 잰 팔꿈치 각도로 정한다 (그러면 그려지는 팔꿈치도 그 각도로 꺾인다).
        // 방향은 추적한 팔 방향을 쓰되, 앞으로 뻗을수록 상대 쪽을 겨눈다 (웹캠은 앞뒤 방향을 잘 못 읽는다). 주먹이 날아가는 중에는 목표가 따로 있다
        const rb = this.rext && this.rext[l.side];
        if (rb && rb.bm !== undefined && this.bendReach !== false && !(this.punchOn !== false && this.pm[l.side])) {
          const L1 = m.L1, L2 = m.L2, bm = rb.bm / 57.3, maxR = (L1 + L2) * 0.995;
          const R = Math.min(maxR, Math.sqrt(Math.max(0.01, L1 * L1 + L2 * L2 - 2 * L1 * L2 * Math.cos(bm))));
          let dx = H.x - S.x, dy = H.y - S.y, dz = H.z - S.z; const d0 = Math.hypot(dx, dy, dz) || 1e-3; dx /= d0; dy /= d0; dz /= d0;
          const w = rx * (2 - rx) * 0.9;
          if (w > 0.01) { // 앞으로 뻗는 중: 상대 쪽(화면 가운데 조금 아래)을 겨눈다. 손의 좌우·높이는 조금 남긴다
            const fx = sx * 0.11 + (H.x - sx * 0.25) * 0.35, fy = -0.1 + (H.y + 0.25) * 0.6, fz = -Math.sqrt(Math.max(0.05, maxR * maxR * 1.12 - fx * fx));
            let ax = fx - S.x, ay = fy - S.y, az = fz - S.z; const an = Math.hypot(ax, ay, az) || 1; ax /= an; ay /= an; az /= an;
            dx += (ax - dx) * w; dy += (ay - dy) * w; dz += (az - dz) * w; const n = Math.hypot(dx, dy, dz) || 1; dx /= n; dy /= n; dz /= n;
          }
          // 손을 늘어뜨리거나 머리 위로 든 곧은 팔은 화면 밖으로 나가는 팔이라 가드 자리 제한을 그대로 둔다
          const ext0 = Math.max(0, Math.min(1, (rb.bm - 110) / 40)), g = this.bendAll !== false ? 1 : Math.max(rb.gate === undefined ? 1 : rb.gate, 1 - ext0);
          const dist = d0 + (R - d0) * g;
          H.set(S.x + dx * dist, S.y + dy * dist, S.z + dz * dist);
          if (H.z > (fr ? -0.26 : -0.36)) H.z = fr ? -0.26 : -0.36; { const fl = this.bendAll !== false && this.armFloor === false ? -0.75 : -0.3; if (H.y < fl) { const c = Math.min(1, (fl - H.y) / 0.2); H.y = fl; H.z = Math.max(H.z, -0.42 * c + H.z * (1 - c)); } } // 내린 손은 앞으로 뻗은 것처럼 보이지 않게 화면 아래 가까이에 둔다 if (this.armFloor !== false && H.z > -0.38 && H.y < -0.2) H.z = -0.38; // 눈 바로 앞이나 화면 아래로 사라지지는 않게
        }
        // 상대 주먹을 가드로 받으면 내 글러브가 얼굴 쪽으로 밀렸다 돌아온다 (맞은 쪽이 더)
        const gk = this.gKnock; if (gk && gk.v > 0.01) { const w = gk.v * (gk.side === l.side ? 1 : 0.5); H.z += 0.09 * w; H.y -= 0.03 * w; H.x -= sx * 0.03 * w; } }
      // 떨림 잡기: 가만히 있을 때의 잔떨림(1~2cm)은 거의 지우고, 크게 움직이면 바로 따라간다. 주먹이 나가는 중에는 쓰지 않는다 (game.armCalm=false 로 끈다)
      if (this.armCalm !== false && !(this.punchOn !== false && this.pm[l.side])) {
        const c = m.calm || (m.calm = { H: H.clone(), E: E.clone(), ok: false });
        if (!c.ok) { c.H.copy(H); c.E.copy(E); c.ok = true; }
        // 손만 거르고 팔꿈치는 같은 만큼 따라 옮긴다 (팔꿈치를 따로 거르면 꺾인 각도가 실제와 달라진다)
        { const d = H.distanceTo(c.H), dead = 0.006, a = d < dead ? 0.04 : Math.min(1, 0.1 + 0.9 * Math.pow(Math.min(1, (d - dead) / 0.04), 1.5));
          c.H.lerp(H, a); E.x += c.H.x - H.x; E.y += c.H.y - H.y; E.z += c.H.z - H.z; H.copy(c.H); }
      } else if (m.calm) m.calm.ok = false;
      cam.localToWorld(S); cam.localToWorld(E); cam.localToWorld(H);
      const pm = this.punchOn !== false && this.pm[l.side];
      {
        let hp = { x: H.x, y: H.y - EYE, z: H.z };
        if (pm) hp = this.punchPos(l.side, hp);
        // 상대 몸을 뚫지 않는다
        if (this.koT < 0 && !(this.pre && this.pre.active)) for (const z of this.combat.zones()) {
          const d2 = (hp.x - z.x) ** 2 + (hp.y - z.y) ** 2, R = z.r * 0.85 + 0.1; // 손목 기준: 글러브 두께만큼 앞에서 멈춘다
          if (d2 < R * R) hp.z = Math.max(hp.z, z.z + Math.sqrt(R * R - d2));
        }
        H.set(hp.x, hp.y + EYE, hp.z);
        // 손이 움직였으면 팔꿈치를 다시 푼다 (팔꿈치는 원래 방향 쪽으로 꺾인다)
        const dv = this.tmpA.subVectors(H, S); let dist = dv.length() || 1e-4; dv.multiplyScalar(1 / dist);
        const maxR = (m.L1 + m.L2) * 0.995;
        if (dist > maxR) {
          const drive = pm ? Math.min(0.14, dist - maxR) : 0; // 주먹을 낼 때는 (화면 밖의) 어깨가 14cm까지 따라 나간다
          S.addScaledVector(dv, drive);
          H.copy(S).addScaledVector(dv, maxR); dist = maxR;
        } // 주먹을 낼 때는 (화면 밖의) 어깨가 따라 나가 팔이 끝까지 뻗는다
        const pole = this.tmpB.subVectors(E, S); pole.addScaledVector(dv, -pole.dot(dv));
        if (pole.lengthSq() < 1e-6) pole.set(sx, -1, 0).addScaledVector(dv, -dv.y);
        pole.normalize();
        // 팔꿈치가 꺾이는 방향을 사람 팔답게 잡는다: 추적값이 튀어 팔꿈치가 안쪽·위쪽으로 뒤집히는 일이 없게 '바깥·아래' 쪽으로 반쯤 끌어 두고, 시간에 따라 부드럽게 따라간다
        if (this.poleFix !== false) {
          const d0 = (this.tmpD0 || (this.tmpD0 = new T.Vector3())).set(sx * 0.55, -0.8, 0.12).transformDirection(cam.matrixWorld);
          d0.addScaledVector(dv, -d0.dot(dv));
          if (d0.lengthSq() > 1e-4) { d0.normalize(); const back = pole.dot(d0) < 0; pole.lerp(d0, back ? 0.85 : 0.45).normalize(); }
          const ps = m.poleS || (m.poleS = pole.clone());
          ps.lerp(pole, Math.min(1, follow * 0.45)); ps.addScaledVector(dv, -ps.dot(dv));
          if (ps.lengthSq() > 1e-4) { ps.normalize(); pole.copy(ps); }
        }
        // 팔꿈치가 눈높이 가까이 올라오면 위팔이 화면을 크게 가린다: 그럴수록 팔꿈치를 아래로 돌려 화면 밖에 둔다 (팔 길이는 그대로)
        { const C = this.tmpC.copy(E); cam.worldToLocal(C);
          const w = Math.max(0, Math.min(1, (C.y + 0.22) / 0.14));
          if (w > 0) {
            const dn = (this.tmpDn || (this.tmpDn = new T.Vector3())).set(sx * 0.35, -1, 0.15).transformDirection(cam.matrixWorld);
            dn.addScaledVector(dv, -dn.dot(dv));
            if (dn.lengthSq() > 1e-4) { dn.normalize(); pole.lerp(dn, w * w * (3 - 2 * w)).normalize(); }
          } }
        const ax = (m.L1 * m.L1 - m.L2 * m.L2 + dist * dist) / (2 * dist), hh = Math.sqrt(Math.max(0, m.L1 * m.L1 - ax * ax));
        E.copy(S).addScaledVector(dv, ax).addScaledVector(pole, hh);
      }
      if (!m.hasD) { m.root.copy(S); m.mid.copy(E); m.pos.copy(H); m.hasD = true; }
      else { m.root.lerp(S, follow); m.mid.lerp(E, follow); m.pos.lerp(H, follow); }
    }

    // ---------- 상대 선수 모델 (fighter.glb, 표준 뼈대) ----------
    // 기존 상대 뼈대(골반·척추·머리·팔)는 그대로 움직이고(가드·공격·맞는 반응·KO가 다 여기에 짜여 있다), 그 회전을 새 모델 뼈대에 옮겨 그린다.
    // 쉬는 자세가 다르니(새 모델은 T자) 팔은 처음에 기존 가드 자세 방향으로 맞춰 둔 뒤 기존 뼈대가 돈 만큼 같이 돌린다
    setOppModel(gltf) {
      const T = this.T, D = root.FIGHTER_DATA, opp = this.opp;
      const model = gltf.scene; let sk = null;
      model.traverse((o) => { if (o.isSkinnedMesh) { sk = o; o.frustumCulled = false; o.castShadow = o.receiveShadow = true; } });
      if (!sk) return false;
      const box = new T.Box3().setFromObject(model), h = box.max.y - box.min.y;
      model.scale.setScalar(1.86 / h);
      model.rotation.y = this.oppGlbYaw !== undefined ? this.oppGlbYaw : -Math.PI / 2; // 모델은 +X를 보고 있다: 나(+Z)를 보게 돌린다
      opp.add(model); opp.updateMatrixWorld(true);
      const nb = (n) => sk.skeleton.bones.find((b) => b.name.replace(/^mixamorig:?/, '') === n); // 불러오면서 ':'가 빠진다
      // 기존 몸의 글러브 중심 (쉬는 자세에서 손이 있는 곳) = 팔뚝 방향을 정하는 데 쓴다
      const gc = { L: new T.Vector3(), R: new T.Vector3() }, gn = { L: 0, R: 0 };
      for (const part of D.parts) { const g = this.partGeometry(part); const P = g.attributes.position; for (const gr of part.groups) { if (gr.mat !== 2) continue; const ix = g.index; for (let i = gr.start; i < gr.start + gr.count; i++) { const v = ix ? ix.getX(i) : i, x = P.getX(v), k = x > 0 ? 'L' : 'R'; gc[k].x += x; gc[k].y += P.getY(v); gc[k].z += P.getZ(v); gn[k]++; } } }
      for (const k of ['L', 'R']) if (gn[k]) gc[k].multiplyScalar(1 / gn[k]);
      const ob = this.oppBones, W = (o) => o.getWorldPosition(new T.Vector3()), Q = (o) => o.getWorldQuaternion(new T.Quaternion());
      const oppQ = Q(opp), toWorldDir = (v) => v.clone().applyQuaternion(oppQ);
      const pairs = [];
      // 처음(T자) 자세를 기억해 둔다: KO 때 팔다리를 이 자세 쪽으로 풀어 바닥에 대자로 뻗게 한다
      const bind = {}; for (const n of ['LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm', 'Hips', 'Spine', 'Spine2']) { const b = nb(n); if (b) bind[n] = { b, q: b.quaternion.clone() }; }
      const add = (oldB, newB, oldDir, newChild) => {
        const nrq = Q(newB);
        let align = new T.Quaternion();
        if (oldDir && newChild) { const nd = W(newChild).sub(W(newB)).normalize(); align.setFromUnitVectors(nd, oldDir.clone().normalize()); }
        const base = align.multiply(nrq);
        pairs.push({ o: oldB, n: newB, orq: Q(oldB), base });
        // 바로 그 자세로 돌려 둔다: 아래 마디(팔뚝)의 쉬는 방향을 이 자세 기준으로 재야 한다
        newB.quaternion.copy(Q(newB.parent).invert().multiply(base)); newB.updateMatrixWorld(true);
      };
      const armDir = (k) => { const a = W(ob['arm' + k]), f = W(ob['fore' + k]); return f.sub(a); };
      const foreDir = (k) => { const f = W(ob['fore' + k]); return opp.localToWorld(gc[k].clone()).sub(f); };
      add(this.oppUpper, nb('Spine1'));
      add(this.oppHead, nb('Head'));
      for (const k of ['L', 'R']) {
        const side = k === 'L' ? 'Left' : 'Right';
        add(ob['arm' + k], nb(side + 'Arm'), armDir(k), nb(side + 'ForeArm'));
        add(ob['fore' + k], nb(side + 'ForeArm'), foreDir(k), nb(side + 'Hand'));
      }
      // 다리: 살짝 벌리고 무릎을 굽힌 싸움 자세 (발은 오소독스로 왼발이 앞)
      this.oppLegs = { lu: nb('LeftUpLeg'), ll: nb('LeftLeg'), ru: nb('RightUpLeg'), rl: nb('RightLeg'), lu0: nb('LeftUpLeg').quaternion.clone(), ll0: nb('LeftLeg').quaternion.clone(), ru0: nb('RightUpLeg').quaternion.clone(), rl0: nb('RightLeg').quaternion.clone() };
      // 기존 몸은 숨긴다 (뼈대는 계속 움직인다)
      const mine = new Set(); model.traverse((o) => mine.add(o));
      opp.traverse((c) => { if (!mine.has(c) && (c.isSkinnedMesh || c.isMesh)) { c.visible = false; (this.oppOld || (this.oppOld = [])).push(c); } });
      if (this.oppEyes) for (const e of this.oppEyes) e.visible = false;
      this.oppGlb = { model, sk, pairs, bind };
      try { this.buildLegPieces(sk); } catch (e) { console.warn('다리 모델', e); }
      return true;
    }
    oppGlbTick() {
      const G = this.oppGlb; if (!G || !G.model.visible) return;
      const T = this.T;
      this.opp.updateMatrixWorld(true);
      const q = this.tmpQ1 || (this.tmpQ1 = new T.Quaternion()), d = this.tmpQ2 || (this.tmpQ2 = new T.Quaternion()), pq = this.tmpQ3 || (this.tmpQ3 = new T.Quaternion());
      // KO: 쓰러지면서 가드가 풀리고 팔이 바닥으로 늘어진다 (일어날 때 다시 가드)
      const ko = this.koT >= 0 ? Math.min(Math.max(0, (this.koT - 0.25) / 0.9), Math.max(0, (7.5 - this.koT) / 1.2), 1) : 0;
      const koW = ko * ko * (3 - 2 * ko);
      // 공격할 때 골반이 같이 돈다: 오른손(크로스·오른 훅)은 오른쪽 골반이 앞으로, 왼 훅은 반대로. 바디샷은 무릎을 더 굽혀 자세를 낮춘다
      const ai = this.ai, H = G.bind && G.bind.Hips;
      if (H) {
        let yaw = 0, drop = 0;
        if (ai && ai.w > 0.01 && ai.kind !== 'kick') {
          const pow = ai.st === 'wind' ? -0.35 * ai.w : ai.k; // 예비 동작에서 살짝 감았다가 치면서 돌린다
          yaw = (ai.arm === 'R' ? 1 : -1) * (ai.kind === 'jab' ? 0.12 : ai.kind === 'hook' ? 0.42 : 0.3) * pow;
          if (ai.kind === 'body') drop = ai.w;
        }
        G.hy = (G.hy || 0) + (yaw - (G.hy || 0)) * 0.35; G.hd = (G.hd || 0) + (drop - (G.hd || 0)) * 0.2;
        H.b.quaternion.copy(H.q).multiply(q.setFromAxisAngle(this.tmpUpY || (this.tmpUpY = new T.Vector3(0, 1, 0)), G.hy * (1 - koW)));
        G.drop = G.hd;
      }
      // 허리: 치는 쪽으로 체중을 싣고(앞으로 숙이며 비튼다), 서 있을 때는 리듬을 타며 좌우로 흔들고, 휘청일 때는 크게 흔들린다
      const SP = G.bind && G.bind.Spine;
      if (SP) {
        const tt = (this.tNow || 0) / 1000, daze = (this.dazeT || 0) > 0 ? 1 : Math.min(1, (this.hurt || 0) * 1.2);
        let lean = 0, side = Math.sin(tt * 2.6) * 0.035 + Math.sin(tt * 1.1 + 1) * 0.02;
        if (ai && ai.w > 0.01 && ai.kind !== 'kick') { const pw = ai.st === 'wind' ? -0.25 * ai.w : ai.k; lean = (ai.kind === 'jab' ? 0.08 : ai.kind === 'body' ? 0.3 : 0.2) * pw; side += (ai.arm === 'R' ? -1 : 1) * (ai.kind === 'hook' ? 0.18 : 0.07) * pw; }
        side += daze * Math.sin(tt * 3.3) * 0.12; lean += daze * (0.1 + Math.sin(tt * 2.1) * 0.06);
        G.sl = (G.sl || 0) + (lean - (G.sl || 0)) * 0.3; G.ss = (G.ss || 0) + (side - (G.ss || 0)) * 0.25;
        const e0 = this.tmpE4 || (this.tmpE4 = new T.Euler());
        SP.b.quaternion.copy(SP.q).multiply(q.setFromEuler(e0.set(G.sl * (1 - koW), 0, G.ss * (1 - koW))));
        G.bounce = Math.sin(tt * 5.2) * 0.035 * (1 - daze) * (ai && ai.st === 'idle' ? 1 : 0.3); // 제자리에서 가볍게 뛰는 리듬
      }
      for (const p of G.pairs) {
        p.o.getWorldQuaternion(q);
        d.copy(q).multiply(pq.copy(p.orq).invert()); // 기존 뼈대가 쉬는 자세에서 돈 만큼 (세상 기준)
        q.copy(d).multiply(p.base); // 새 뼈대가 가져야 할 세상 기준 회전
        p.n.parent.getWorldQuaternion(pq);
        p.n.quaternion.copy(pq.invert().multiply(q));
        p.n.updateMatrixWorld(true);
      }
      if (koW > 0.001 && G.bind) for (const n of ['LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm']) { const B = G.bind[n]; if (B) B.b.quaternion.slerp(B.q, koW * (/Fore/.test(n) ? 0.85 : 0.75)); }
      const L = this.oppLegs; if (L) {
        const k = 0.22 + 0.04 * Math.sin((this.breath || 0)) + 0.22 * (G.drop || 0) + (G.bounce || 0);
        // 발놀림: 움직이는 만큼 두 다리가 번갈아 앞뒤로 딛는다 (미끄러지듯 움직이지 않게)
        const ft = this.foot, sp = ft ? Math.min(1, Math.hypot(ft.vx, ft.vz) / 0.6) : 0;
        this.stepPh = (this.stepPh || 0) + sp * 0.016 * 11; this.stepA = (this.stepA || 0) + (sp - (this.stepA || 0)) * 0.15;
        const sw = Math.sin(this.stepPh) * 0.32 * this.stepA, lift = Math.max(0, Math.cos(this.stepPh)) * 0.35 * this.stepA, lift2 = Math.max(0, -Math.cos(this.stepPh)) * 0.35 * this.stepA;
        const e = this.tmpE2 || (this.tmpE2 = new T.Euler());
        L.lu.quaternion.copy(L.lu0).multiply(q.setFromEuler(e.set(-0.25 - k - sw - lift * 0.5, 0, 0.06)));
        L.ll.quaternion.copy(L.ll0).multiply(q.setFromEuler(e.set(0.45 + k + lift, 0, 0)));
        L.ru.quaternion.copy(L.ru0).multiply(q.setFromEuler(e.set(0.18 - k * 0.5 + sw - lift2 * 0.5, 0, -0.06)));
        L.rl.quaternion.copy(L.rl0).multiply(q.setFromEuler(e.set(0.4 + k + lift2, 0, 0)));
        // 오른발 미들킥: 예비 동작에서 무릎을 들고, 차면서 정강이를 옆으로 휘둘러 내 옆구리로 넣는다
        const ai = this.ai;
        if (ai && ai.kind === 'kick' && ai.w > 0.01) {
          const lift = ai.w * (ai.st === 'wind' ? Math.min(1, ai.t / Math.max(0.1, ai.dur)) * 0.6 : 1), sw = ai.k;
          L.ru.quaternion.copy(L.ru0).multiply(q.setFromEuler(e.set(-1.2 * lift, 0.5 * sw, -0.9 * lift * sw - 0.3 * lift)));
          L.rl.quaternion.copy(L.rl0).multiply(q.setFromEuler(e.set(1.6 * lift * (1 - sw) + 0.15, 0, 0)));
          G.model.rotation.y = (this.oppGlbYaw !== undefined ? this.oppGlbYaw : -Math.PI / 2) + 0.5 * lift * (0.4 + sw);
        } else G.model.rotation.y = this.oppGlbYaw !== undefined ? this.oppGlbYaw : -Math.PI / 2;
        if (koW > 0.001) { const e2 = this.tmpE3 || (this.tmpE3 = new T.Euler());
          L.lu.quaternion.slerp(q.copy(L.lu0).multiply(pq.setFromEuler(e2.set(-0.15, 0, 0.12))), koW);
          L.ru.quaternion.slerp(q.copy(L.ru0).multiply(pq.setFromEuler(e2.set(-0.5, 0, -0.1))), koW);
          L.ll.quaternion.slerp(q.copy(L.ll0).multiply(pq.setFromEuler(e2.set(0.25, 0, 0))), koW);
          L.rl.quaternion.slerp(q.copy(L.rl0).multiply(pq.setFromEuler(e2.set(0.9, 0, 0))), koW); }
      }
    }
    // ---------- 1인칭 팔 모델 (P가 만든 arms.glb: 팔뚝 + 글러브 두 개) ----------
    // 모델은 팔꿈치가 위(y=1), 주먹이 아래(y=0)인 팔 두 개가 z 방향으로 떨어져 있다. 뼈대는 쓰지 않고 팔마다 한 덩어리로 잘라
    // 팔꿈치를 원점, 손목 띠를 +Y로 맞춰 둔다. 그리면서 팔꿈치(m.mid) -> 손목(m.pos)에 맞춰 돌리고 늘인다
    setArmModel(gltf) {
      const T = this.T;
      let src = null; gltf.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
      if (!src) return false;
      const g0 = src.geometry, P = g0.attributes.position, idx = g0.index;
      const out = {};
      for (const sg of [-1, 1]) {
        const tris = [];
        for (let i = 0; i < idx.count; i += 3) { const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2); if (Math.sign(P.getZ(a) + P.getZ(b) + P.getZ(c)) === sg) tris.push(a, b, c); }
        const g = new T.BufferGeometry();
        for (const k of ['position', 'normal', 'uv']) if (g0.attributes[k]) g.setAttribute(k, g0.attributes[k].clone());
        g.setIndex(tris);
        // 팔꿈치 중심(맨 위 5%)과 손목 띠 중심(y 0.18~0.26)
        const E0 = new T.Vector3(), W0 = new T.Vector3(); let ne = 0, nw = 0;
        const used = new Set(tris);
        for (const v of used) { const y = P.getY(v); if (y > 0.93) { E0.x += P.getX(v); E0.y += y; E0.z += P.getZ(v); ne++; } else if (y > 0.18 && y < 0.26) { W0.x += P.getX(v); W0.y += y; W0.z += P.getZ(v); nw++; } }
        E0.multiplyScalar(1 / ne); W0.multiplyScalar(1 / nw);
        const len = W0.distanceTo(E0), dir = W0.clone().sub(E0).normalize();
        g.translate(-E0.x, -E0.y, -E0.z);
        g.applyQuaternion(new T.Quaternion().setFromUnitVectors(dir, new T.Vector3(0, 1, 0)));
        // 쓰지 않는 꼭짓점까지 남아 있어도 그리지 않으니 괜찮다
        const mat = Array.isArray(src.material) ? src.material[0].clone() : src.material.clone();
        mat.side = T.FrontSide;
        const mesh = new T.Mesh(g, mat); mesh.frustumCulled = false; mesh.visible = false; mesh.castShadow = false;
        mesh.matrixAutoUpdate = false;
        this.scene.add(mesh);
        out[sg] = { mesh, len };
      }
      // 어느 쪽이 왼팔인지: 기본은 z가 -인 쪽을 왼팔로 둔다 (armSwap으로 바꾼다)
      this.armGlb = { left: out[-1], right: out[1] };
      if (this.armRoll === undefined) this.armRoll = { left: Math.PI / 2, right: Math.PI / 2 } // 모델의 오른팔은 왼팔과 다르게 돌아가 있어서 손등이 나를 보게 90도 돌린다;
      return true;
    }
    armGlbTick() {
      const A = this.armGlb; if (!A) return;
      const T = this.T, cam = this.camera;
      const up = (this.tmpUp || (this.tmpUp = new T.Vector3())).set(0, 1, 0).transformDirection(cam.matrixWorld);
      for (const side of ['left', 'right']) {
        const key = side === 'left' ? 'leftHand' : 'rightHand', m = this.me[key], a = A[this.armSwap ? (side === 'left' ? 'right' : 'left') : side];
        const on = !!(m && m.has && m.hasD && m.seg.visible !== undefined && (m.end.visible || (m.hand && m.hand.g.visible)) && this.armModelOn !== false);
        a.mesh.visible = on;
        if (!on) { if (a.up) a.up.visible = a.el.visible = false; continue; }
        if (m.end) m.end.visible = false; if (m.hand) m.hand.g.visible = false; if (m.seg) m.seg.visible = false;
        const Y = (this.tmpY || (this.tmpY = new T.Vector3())).subVectors(m.pos, m.mid); const L = Y.length() || 1e-3; Y.multiplyScalar(1 / L);
        // 팔의 돌아간 정도(손등 방향) 기준: 화면 위쪽 + 내 쪽(뒤). 위쪽만 쓰면 팔뚝을 세웠을 때 기준이 팔뚝과 나란해져 팔이 홱 돌아가거나 떨린다
        const back = (this.tmpBk || (this.tmpBk = new T.Vector3())).set(0, 0, 1).transformDirection(cam.matrixWorld);
        const sxr = side === 'left' ? -1 : 1, ext = Math.min(1, Math.max(0, (-Y.dot(back) - 0.35) / 0.45)); // 팔뚝이 앞을 향할수록(뻗을수록) 1
        const rgt = (this.tmpRg || (this.tmpRg = new T.Vector3())).set(1, 0, 0).transformDirection(cam.matrixWorld);
        // 손등이 향하는 쪽: 가드(팔뚝을 세움)에서는 바깥쪽이라 내 눈에는 엄지 쪽 옆면이 보이고, 뻗으면 주먹이 돌아가 손등이 위를 본다 (game.handRoll=false 면 늘 손등이 나를 봄)
        const Z = (this.tmpZ || (this.tmpZ = new T.Vector3())); if (this.handRoll === false) Z.copy(up).addScaledVector(back, 0.85); else Z.copy(rgt).multiplyScalar(sxr * (1 - ext)).addScaledVector(up, 0.25 + 0.75 * ext).addScaledVector(back, 0.2 * (1 - ext)); Z.addScaledVector(Y, -Z.dot(Y)); if (Z.lengthSq() < 1e-4) Z.copy(up); Z.normalize();
        { const zs = a.zs || (a.zs = { v: new T.Vector3(), has: false }), il = (this.tmpIl || (this.tmpIl = new T.Vector3())).copy(Z).transformDirection((this.tmpCI2 || (this.tmpCI2 = new T.Matrix4())).copy(cam.matrixWorld).invert());
          if (!zs.has) { zs.v.copy(il); zs.has = true; } else zs.v.lerp(il, 0.25).normalize(); // 화면 기준으로 천천히 따라가게 해서 떨림을 없앤다
          Z.copy(zs.v).transformDirection(cam.matrixWorld); Z.addScaledVector(Y, -Z.dot(Y)); if (Z.lengthSq() < 1e-4) Z.copy(up); Z.normalize(); }
        const X = (this.tmpX || (this.tmpX = new T.Vector3())).crossVectors(Y, Z);
        const M = a.mesh.matrix.makeBasis(X, Y, Z);
        const r = (this.armRoll && this.armRoll[side]) || 0;
        if (r) M.multiply((this.tmpRM || (this.tmpRM = new T.Matrix4())).makeRotationY(r));
        // 손목은 추적한 손 자리에 두고, 팔 길이는 모델 비율을 지킨다 (짧게 눌리지 않게 팔꿈치가 화면 밖 뒤로 빠진다)
        const w = this.armWidth || 0.56, sy = Math.max(L / a.len, w * 0.92);
        M.scale((this.tmpSc || (this.tmpSc = new T.Vector3())).set(w, sy, w));
        M.setPosition((this.tmpP0 || (this.tmpP0 = new T.Vector3())).copy(m.pos).addScaledVector(Y, -a.len * sy));
        a.mesh.matrixWorldNeedsUpdate = true;
        // 위팔과 팔꿈치: 팔 모델은 팔뚝까지만 있어서, 어깨에서 팔꿈치까지를 같은 살색으로 이어 그린다. 이게 없으면 팔이 막대 하나로 보여 팔꿈치가 꺾이는 게 안 보인다
        if (this.upperArmOn !== false) {
          if (!a.up) { const um = new T.MeshStandardMaterial({ color: this.upperArmColor || 0x8e6248, roughness: 0.62, metalness: 0 });
            a.up = new T.Mesh(new T.CylinderGeometry(0.047, 0.058, 1, 14, 1, false).translate(0, 0.5, 0), um); a.el = new T.Mesh(new T.SphereGeometry(0.05, 14, 10), um);
            for (const q of [a.up, a.el]) { q.frustumCulled = false; q.castShadow = false; this.scene.add(q); } }
          const el = this.tmpP0, ud = (this.tmpUd || (this.tmpUd = new T.Vector3())).subVectors(el, m.root), ul = ud.length() || 1e-3;
          a.el.position.copy(el); a.up.position.copy(m.root);
          a.up.quaternion.setFromUnitVectors((this.tmpUy || (this.tmpUy = new T.Vector3(0, 1, 0))), ud.multiplyScalar(1 / ul)); a.up.scale.set(1, ul, 1);
          a.up.visible = a.el.visible = true;
          if (m.seg2) m.seg2.visible = false; if (m.capE) m.capE.visible = false; if (m.capS) m.capS.visible = false; if (m.joint) m.joint.visible = false; if (m.cut) m.cut.visible = false;
        }
        // 잔상: 실제 1인칭 영상처럼 빠르게 움직이는 팔은 흐려 보인다. 앞선 두 프레임의 자리에 옅은 팔을 겹쳐 그린다 (화면 기준 자리라 고개를 돌려도 번지지 않는다)
        if (this.armTrail === true) {
          const gh = a.ghost || (a.ghost = [0.3, 0.15].map((op) => { const mt = a.mesh.material.clone(); mt.transparent = true; mt.opacity = op; mt.depthWrite = false; const gm = new T.Mesh(a.mesh.geometry, mt); gm.matrixAutoUpdate = false; gm.frustumCulled = false; gm.visible = false; gm.castShadow = false; this.scene.add(gm); return { mesh: gm, rel: new T.Matrix4(), has: false }; }));
          const inv = (this.tmpCamInv || (this.tmpCamInv = new T.Matrix4())).copy(cam.matrixWorld).invert();
          const rel = (this.tmpRel || (this.tmpRel = new T.Matrix4())).multiplyMatrices(inv, M);
          const dxm = rel.elements[12] - gh[0].rel.elements[12], dym = rel.elements[13] - gh[0].rel.elements[13], dzm = rel.elements[14] - gh[0].rel.elements[14];
          const fast = gh[0].has && Math.hypot(dxm, dym, dzm) > (this.armTrailMin || 0.06);
          for (const g of gh) { g.mesh.visible = fast && g.has; if (g.mesh.visible) { g.mesh.matrix.multiplyMatrices(cam.matrixWorld, g.rel); g.mesh.matrixWorldNeedsUpdate = true; } }
          gh[1].rel.copy(gh[0].rel); gh[1].has = gh[0].has; gh[0].rel.copy(rel); gh[0].has = true;
        } else if (a.ghost) for (const g of a.ghost) g.mesh.visible = false; // 잔상은 P가 빼 달라고 해서 기본으로 끈다 (game.armTrail=true 로 켠다)
      }
      if (A.left.ghost && !A.left.mesh.visible) for (const g of A.left.ghost) g.mesh.visible = false;
      if (A.right.ghost && !A.right.mesh.visible) for (const g of A.right.ghost) g.mesh.visible = false;
    }
    // ---------- 주먹 발동 (Boxing Bob 방식) ----------
    // 'start': 글러브를 바로 상대 쪽으로 내보낸다. 'punch': 0.11초 뒤 종류(스트레이트/훅/어퍼)와 높이가 정해진다.
    punchEvent(e, o, t) {
      const side = e.side, key = side === 'left' ? 'leftHand' : 'rightHand';
      if (e.type === 'start') {
        const l = o.limbs[key];
        if (this.gst && this.gst.up[side]) return; // 싸움 방식을 고르려고 손을 드는 중
        if (this.startPunch(side, null, l && l.pos.y < -0.2 ? 'body' : 'head', e.power || 0.6, t)) this.pm[side].fwd = /[zr]/.test(e.why || ''); // 앞으로 뻗는 게 분명하면 종류가 정해지길 기다리지 않고 바로 맞힌다
        return;
      }
      const p = this.pm[side];
      if (e.type === 'cancel') { // 주먹이 아니었다(팔만 들었다): 글러브를 거둔다
        if (p && !p.done && !p.settled) { p.done = true; p.miss = true; p.hold = 0; p.out = Math.max(30, this.poseNow() - p.t0); }
        return;
      }
      if (p && e.over && !p.over) { p.over = true; if (p.done && !p.miss && !p.blocked && p.height !== 'body') this.ui.move(`${SIDE[side]}손 ${root.MoveDetector.LABELS.overhand}`); } // 위로 넘겨 친 주먹: 이미 닿았으면 이름만 바로잡는다
      if (!p || p.done || p.settled) return;
      p.kind = e.kind; p.height = e.height; p.power = e.power; p.settled = true;
      if (!p.done) p.out = e.kind === 'straight' ? 95 : 125;
    }
    // 주먹 한 번을 시작한다. kind가 null이면 종류는 곧 정해진다(발동 판정). 같은 손이 이미 나가 있으면 무시한다
    startPunch(side, kind, height, power, t) {
      const cur = this.pm[side];
      if (cur && (!cur.done || t - cur.t0 < 240)) return false; // 앞 주먹이 닿고 돌아오는 중이면 같은 손으로 바로 다시 낼 수 있다 (더블 잽)
      const mv = this.mv;
      mv.X = Math.min(2.5, mv.X + 0.45);
      mv.throws = mv.throws.filter((x) => t - x < 1600); mv.throws.push(t);
      if (mv.throws.length >= 4) { mv.throws = []; this.foot.back = Math.max(this.foot.back, 0.2 + Math.random() * 0.15); } // 연타를 맞으면 상대가 물러난다
      this.pm[side] = { t0: t, side, key: side === 'left' ? 'leftHand' : 'rightHand', kind: kind || 'straight', height, power, out: kind && kind !== 'straight' ? 125 : 95, hold: 0, settled: !!kind, done: false };
      this.swingSound && this.swingSound(side, power);
      // 중급·상급 상대는 가끔 머리를 빼서 스트레이트를 흘린다 (훅·어퍼컷·바디는 못 피한다). 연달아 피하지는 않는다
      { const L = AI_LEVELS[this.ai.level], p = this.pm[side], fighting = this.koT < 0 && !(this.pre && this.pre.active);
        if (L && fighting && L.combo > 0 && height !== 'body' && (!kind || kind === 'straight') && this.ai.st === 'idle' && !((this.dazeT || 0) > 0) && (this.hurt || 0) < 0.3 && t - (this.slipT || -1e9) > 2500 && Math.random() < L.combo * 0.45) {
          p.slipped = true; this.slipT = t; const sg = side === 'left' ? 1 : -1;
          this.rig.body.vx += sg * 7; this.rig.head.vx = (this.rig.head.vx || 0) + sg * 6;
        } }
      return true;
    }
    // 섞은 이동: 연타 압박으로 들어가고, 고개를 옆으로 기울이고 있으면 옆으로 돌고, 앞뒤로 한 걸음 옮기면 게임에서도 한 걸음 간다.
    // 작은 상체 흔들림이나 카메라 거리 오차로는 위치가 바뀌지 않는다. 상대는 압박이 없으면 원래 거리로 돌아온다
    // ---------- 상대 AI 공격 ----------
    // ---------- 라운드와 판정 ----------
    // 3라운드 경기. 라운드가 끝나면 종이 울리고 코너에서 쉰 뒤 다음 라운드. 끝까지 가면 라운드별 10점 만점 채점으로 판정한다.
    // 상대를 쓰러뜨리면 KO 승, 내가 세 번 다운되면 TKO 패
    // 맞았을 때 짧게 새는 신음 ("윽"). 크지 않게, 제대로 맞았을 때만. who: 'm' 나, 'o' 상대
    // 무엇을 맞았느냐에 따라 다르다: 얼굴은 짧게 끊기는 '윽/읍', 몸통은 숨이 빠지는 '흡/후욱', 킥이나 아주 센 타격은 길고 낮은 '으윽/크윽'
    grunt(who, k, part) {
      if (this.gruntOn === false) return;
      try {
        const now = this.wall(), g = this.gr || (this.gr = { m: 0, o: 0, a: {} });
        if (now - g[who] < 650) return; g[who] = now;
        const set = part === 'kick' || (part === 'head' && k >= 0.97) ? [3, 5] : part === 'body' ? [2, 4] : [0, 1];
        const f = 'voice/g' + who + set[Math.floor(Math.random() * set.length)] + '.mp3';
        const a = g.a[f] || (g.a[f] = new Audio(f));
        a.volume = Math.min(0.5, (who === 'm' ? 0.26 : 0.2) + 0.2 * Math.min(1, k || 0)); a.playbackRate = (part === 'body' ? 0.86 : part === 'kick' ? 0.9 : 0.98) + Math.random() * 0.12; a.currentTime = 0;
        const pr = a.play(); if (pr && pr.catch) pr.catch(() => { /* 소리는 없어도 된다 */ });
      } catch (e) { /* */ }
    }
    roundStart() {
      this.wear = null;
      const len = this.roundLen || 180, n = this.roundCount || 3;
      this.rd = { n: 1, of: n, len, left: len, phase: 'fight', sc: [], dealt: 0, taken: 0, kd: 0, kdR: 0, h0: this.combat.health, p0: this.playerHealth, warn: false };
      if (this.ui.round) this.ui.round(1, n, len, 'fight');
      if (this.ui.result) this.ui.result(null);
    }
    roundBusy() { return !!(this.rd && this.roundsOn !== false && this.rd.phase !== 'fight'); }
    roundTick(dt) {
      const r = this.rd; if (!r || this.roundsOn === false) return;
      const say = (t, who) => { try { if (this.pre && this.pre.speak) this.pre.speak(t, who); } catch (e) { /* */ } };
      const bell = (n) => { try { if (this.pre && this.pre.bell) this.pre.bell(n); } catch (e) { /* */ } };
      if (r.phase === 'fight') {
        const h = this.combat.health, p = this.playerHealth;
        if (h < r.h0) r.dealt += r.h0 - h; r.h0 = h;
        if (p < r.p0) r.taken += r.p0 - p; r.p0 = p;
        if (this.koT >= 0 || this.pko > 0) return; // 다운 중에는 시계가 멈춘다
        r.left -= dt;
        if (!r.warn && r.left <= 10) { r.warn = true; try { const ac = this.initAudio(); if (ac) { const t0 = ac.currentTime; this.burst(1800, 3, 0.03, 1.4, 'bandpass', t0); this.burst(1800, 3, 0.03, 1.4, 'bandpass', t0 + 0.16); } } catch (e) { /* */ } } // 10초 전 딱딱이
        if (this.ui.round) this.ui.round(r.n, r.of, Math.max(0, r.left), 'fight');
        if (r.left > 0) return;
        // 라운드 채점 (10점 만점제): 더 많이 때린 쪽이 10, 진 쪽이 9. 크게 밀렸거나 다운이 있으면 8
        const a = r.dealt / this.combat.maxHealth, b = r.taken / this.playerMax;
        let me = 10, op = 10;
        if (a > b * 1.05 + 0.01) op = a > b * 2.5 && a > 0.5 ? 8 : 9; else if (b > a * 1.05 + 0.01) me = b > a * 2.5 && b > 0.5 ? 8 : 9;
        if (r.kdR) me = Math.max(7, Math.min(me, 9) - (r.kdR > 1 ? 1 : 0) - (op === 10 ? 0 : 0)), op = 10;
        r.sc.push([me, op]);
        bell(2); this.pm.left = this.pm.right = null;
        if (r.n >= r.of) { this.roundDecision(); return; }
        r.phase = 'rest'; r.rest = this.restLen || 15;
        say('스톱! 코너로!', 'ref');
        setTimeout(() => say(r.n + 1 >= r.of ? '마지막 라운드다. 남김없이 다 쏟아부어!' : '좋아, 잘하고 있어. 숨 고르고 잽부터 다시 가', 'coach'), 2500);
        // 쉬는 동안 둘 다 조금 회복한다
        this.combat.health = Math.min(this.combat.maxHealth, this.combat.health + 0.15 * this.combat.maxHealth); this.ui.health(this.combat.health / this.combat.maxHealth);
        this.playerHealth = Math.min(this.playerMax, this.playerHealth + 0.4 * this.playerMax); if (this.ui.playerHealth) this.ui.playerHealth(this.playerHealth / this.playerMax);
        if (this.wear) for (const k in this.wear) this.wear[k] *= 0.75;
        if (this.ui.round) this.ui.round(r.n, r.of, r.rest, 'rest');
      } else if (r.phase === 'rest') {
        r.rest -= dt;
        if (this.ui.round) this.ui.round(r.n, r.of, Math.max(0, r.rest), 'rest');
        if (r.rest > 0) return;
        r.n++; r.left = r.len; r.dealt = r.taken = 0; r.kdR = 0; r.warn = false; r.h0 = this.combat.health; r.p0 = this.playerHealth; r.phase = 'fight';
        this.ai.next = 2; say('파이트!', 'ref'); bell(1);
        if (this.ui.round) this.ui.round(r.n, r.of, r.left, 'fight');
      }
    }
    roundDecision() {
      const r = this.rd; r.phase = 'over';
      const me = r.sc.reduce((x, v) => x + v[0], 0), op = r.sc.reduce((x, v) => x + v[1], 0);
      const res = me > op ? 'win' : me < op ? 'loss' : 'draw';
      const line = res === 'win' ? '판정 결과입니다. 심판 전원 일치, 판정승! 승자, 홍코너 도전자!' : res === 'loss' ? '판정 결과입니다. 심판 전원 일치, 판정승! 승자, 청코너, 마커스 더 해머 스틸!' : '판정 결과, 무승부입니다!';
      setTimeout(() => { try { if (this.pre && this.pre.speak) this.pre.speak(line, 'ann'); } catch (e) { /* */ } if (res === 'win') this.cheer(1); }, 1800);
      if (this.ui.result) this.ui.result({ title: res === 'win' ? '판정승' : res === 'loss' ? '판정패' : '무승부', sub: `${me} : ${op}`, rounds: r.sc, res });
    }
    // 상대가 KO된 뒤(쓰러졌다 일어난 뒤) 경기 종료 화면을 띄운다
    roundKO() {
      const r = this.rd; if (!r || this.roundsOn === false || r.phase === 'over') return;
      const el = Math.max(1, Math.round(r.len - r.left)); r.phase = 'over';
      if (this.ui.result) this.ui.result({ title: 'KO 승', sub: `${r.n}라운드 ${Math.floor(el / 60)}:${String(el % 60).padStart(2, '0')}`, res: 'win' });
    }
    roundTKO() {
      const r = this.rd; if (!r || r.phase === 'over') return; r.phase = 'over';
      const el = Math.max(1, Math.round(r.len - r.left));
      try { if (this.pre && this.pre.speak) this.pre.speak('레퍼리 스톱! 티케이오! 승자, 청코너, 마커스 더 해머 스틸!', 'ann'); } catch (e) { /* */ }
      if (this.ui.result) this.ui.result({ title: 'TKO 패', sub: `${r.n}라운드 ${Math.floor(el / 60)}:${String(el % 60).padStart(2, '0')} · 세 번 다운`, res: 'loss' });
    }
    // 다시 하기: 입장 없이 1라운드부터
    roundRestart() {
      this.koT = -1; this.pko = 0; this.bruise = 0; this.combat.reset(); this.ui.health(1);
      this.playerHealth = this.playerMax; if (this.ui.playerHealth) this.ui.playerHealth(1); if (this.ui.playerKO) this.ui.playerKO(false);
      this.roundStart(); this.ai.next = 2.5;
      try { if (this.pre) { this.pre.fightT0 = Date.now(); this.pre.speak('파이트!', 'ref'); this.pre.bell(1); } } catch (e) { /* */ }
    }
    setAI(level) { if (AI_LEVELS[level] || level === 'off') { this.ai.level = level; { const c = this.combat, k = c.health / c.maxHealth; c.maxHealth = this.oppHp || { off: 140, easy: 380, mid: 520, hard: 680 }[level]; c.health = k * c.maxHealth; } // 3분 3라운드를 버티는 체력. 난이도가 높을수록 잘 안 쓰러진다
      this.ai.st = 'idle'; this.ai.next = 2.5; if (this.ui.aiLevel) this.ui.aiLevel(level); } }
    aiTick(dt) {
      const ai = this.ai, L = AI_LEVELS[ai.level];
      // 내가 쓰러졌을 때: 잠깐 화면이 어두워졌다가 둘 다 회복하고 다시 시작한다
      if (this.pko > 0) {
        this.pko -= dt;
        if (this.pko <= 0) { if (this.rd && this.roundsOn !== false && this.rd.kd >= 3) this.roundTKO(); this.pko = 0; if (this.rd && this.roundsOn !== false) { this.playerHealth = 0.5 * this.playerMax; } else { this.playerHealth = this.playerMax; this.combat.reset(); this.bruise = 0; this.ui.health(1); } if (this.ui.playerHealth) this.ui.playerHealth(this.playerHealth / this.playerMax); if (this.ui.playerKO) this.ui.playerKO(false); ai.next = 3; }
      }
      const active = !!L && this.koT < 0 && this.calT < 0 && !(this.pre && this.pre.active) && !(this.pko > 0) && !this.roundBusy();
      const ease = (to, r) => { ai.w += (to - ai.w) * Math.min(1, dt * r); };
      if (!active) { ai.st = 'idle'; ease(0, 10); ai.lunge *= Math.exp(-dt * 10); ai.next = Math.max(ai.next, 1.5); return; }
      // 맞지 않고 4초가 지나면 조금씩 회복한다
      { const cap = this.playerMax * (1 - 0.45 * Math.min(1, this.wear ? this.wear.ph + this.wear.pb : 0)); if (this.wall() - this.pHitT > 4000 && this.playerHealth < cap) { this.playerHealth = Math.min(cap, this.playerHealth + 2.5 * dt); if (this.ui.playerHealth) this.ui.playerHealth(this.playerHealth / this.playerMax); } }
      if ((this.dazeT || 0) > 0 && ai.st !== 'idle' && ai.st !== 'recover') { ai.st = 'idle'; ai.next = Math.max(ai.next, 0.9); } // 휘청이는 동안은 공격하지 못한다
      ai.t += dt;
      if (this.targets) this.hxAvg = this.hxAvg === undefined ? this.targets.head.x : this.hxAvg + (this.targets.head.x - this.hxAvg) * Math.min(1, dt / 1.2);
      const out = this.fightStyle === 'out';
      if (ai.st === 'idle') {
        ease(0, 8); ai.lunge *= Math.exp(-dt * 8); ai.k = 0;
        if ((this.dazeT || 0) <= 0) ai.next -= dt * (1 - 0.4 * Math.min(1, ((this.wear && this.wear.body) || 0) * 2.2)); // 몸통을 많이 맞으면 지쳐서 공격 간격이 길어진다
        if (ai.next <= 0) {
          const r = Math.random();
          const cb = ai.comboNext; ai.comboNext = null;
          ai.kind = cb && !(out && (cb === 'hook' || cb === 'body')) ? cb : out ? (r < 0.6 ? 'jab' : 'cross') : r < 0.38 ? 'jab' : r < 0.62 ? 'cross' : r < 0.82 ? 'hook' : 'body';
          if (!cb && this.oppLegs && L.combo > 0 && Math.random() < 0.18) ai.kind = 'kick'; // 다리가 있는 선수 모델이면 가끔 오른발 미들킥
          ai.arm = ai.kind === 'kick' ? 'R' : ai.kind === 'jab' ? 'L' : ai.kind === 'cross' ? 'R' : cb ? (ai.arm === 'L' ? 'R' : 'L') : Math.random() < 0.5 ? 'L' : 'R';
          ai.st = 'wind'; ai.t = 0; ai.res = null; ai.feint = !cb && L.combo > 0 && Math.random() < L.combo * 0.3; // 중급·상급은 가끔 치는 척만 한다 (페인트) ai.dur = (L.wind * (ai.kind === 'jab' ? 0.8 : 1) + (out ? 0.15 : 0)) * (cb ? 0.62 : 1); // 이어 치는 주먹은 예비 동작이 짧다 (원투, 원투 훅)
          if (this.oppGuard) this.oppGuard.until = 0;
        }
      } else if (ai.st === 'wind') { // 예비 동작: 주먹을 당기고 어깨를 튼다 (이걸 보고 막거나 피한다)
        ease(1, 14); ai.k = 0; ai.lunge += (-0.05 - ai.lunge) * Math.min(1, dt * 8);
        if (ai.feint && ai.t >= ai.dur * 0.55) { ai.st = 'idle'; ai.feint = false; ai.next = 0.35 + Math.random() * 0.4; ai.comboNext = Math.random() < 0.5 ? 'cross' : 'hook'; ai.chain = 1; } // 움찔하게 만든 뒤 바로 진짜를 넣는다
        else if (ai.t >= ai.dur) { ai.st = 'strike'; ai.t = 0; try { this.swingSound('opp', 0.8); } catch (e) { /* */ } }
      } else if (ai.st === 'strike') {
        ai.w = 1; ai.k = Math.min(1, ai.t / 0.11); ai.lunge += ((out ? 0.3 : 0.2) - ai.lunge) * Math.min(1, dt * 30);
        if (ai.t >= 0.11) { ai.st = 'recover'; ai.t = 0; this.aiResolve(L); }
      } else { // 주먹을 거두는 동안은 비어 있다: 이때 치면 카운터
        ai.k = Math.max(0, 1 - ai.t / 0.3); ease(ai.t > 0.25 ? 0 : 1, 9); ai.lunge *= Math.exp(-dt * 6);
        if (ai.t >= 0.5) { ai.st = 'idle'; const more = (ai.chain || 0) < 2 && Math.random() < L.combo; ai.chain = more ? (ai.chain || 0) + 1 : 0; ai.comboNext = more ? { jab: 'cross', cross: 'hook', hook: 'body', body: 'hook' }[ai.kind] : null; ai.next = more ? 0.05 : L.gap[0] + Math.random() * (L.gap[1] - L.gap[0]); }
      }
    }
    // 상대 주먹이 다 뻗은 순간: 내가 막았는지·피했는지·맞았는지
    aiResolve(L) {
      const ai = this.ai, head = ai.kind !== 'body' && ai.kind !== 'kick', st = this.lastState || {};
      const fb = Math.max(0, this.foot ? this.foot.z : 0), d = this.combat.oppDist + fb;
      if (d > (ai.kind === 'kick' ? 1.45 : ai.kind === 'hook' || ai.kind === 'body' ? 1.0 : 1.2)) return; // 닿지 않는 거리
      const punching = ['left', 'right'].some((sd) => this.pm[sd] && !this.pm[sd].done);
      const guard = !punching && ((this.gst && this.gst.guard) || st.guard);
      // 피하기: 인식기가 숙이기·빠지기로 본 경우, 옆으로 돌아 나가는 중, 또는 머리가 최근 자리에서 옆으로 12cm·아래로 12cm 넘게 빠진 경우 (실제 슬립·더킹)
      const o = this.targets, hx = o ? o.head.x - (this.hxAvg || 0) : 0, hd = o && this.hy0 !== undefined ? o.head.y - this.hy0 : 0;
      const hook = ai.kind === 'hook', moved = (hook ? hd < -0.1 : Math.abs(hx) > 0.12 || hd < -0.12); // 훅은 옆으로 빠져도 따라온다: 숙여야 피한다
      const dodge = head && (st.duck || (st.slip && !hook) || Math.abs(this.mv.vx) > 0.45 || moved);
      const base = { jab: 6, cross: 10, hook: 12, body: 8, kick: 13 }[ai.kind] * L.dmg;
      ai.res = dodge ? 'dodge' : guard && head ? 'block' : 'hit';
      if (dodge) { if (this.ui.playerHit) this.ui.playerHit('dodge'); this.stats.dodged = (this.stats.dodged || 0) + 1; return; }
      if (guard && head) { this.playerHit(1, ai.kind, true); return; }
      this.playerHit(Math.round(base * (guard ? 0.5 : 1)), ai.kind, false);
    }
    // 내가 맞았다 (blocked: 가드 위로 맞음)
    playerHit(dmg, kind, blocked) {
      this.pHitT = this.wall();
      if (this.wearOn !== false && !blocked) { // 나도 마찬가지: 맞은 게 쌓일수록 같은 주먹이 더 아프고, 쉬어도 다 회복되지 않는다
        const w = this.wear || (this.wear = { head: 0, body: 0, leg: 0, ph: 0, pb: 0 }), z = kind === 'body' || kind === 'kick' ? 'pb' : 'ph';
        const base = dmg; dmg = Math.round(dmg * (1 + Math.min(0.6, w[z] * 1.6))); w[z] = Math.min(1, w[z] + base / this.playerMax * 0.45);
      }
      this.playerHealth = Math.max(0, this.playerHealth - dmg);
      const k = blocked ? 0.25 : Math.min(1, 0.45 + dmg / 20);
      this.shake = Math.max(this.shake, blocked ? 0.012 : 0.03 + 0.03 * k);
      if (blocked) this.gKnock = { v: 1, side: this.ai.arm === 'L' ? 'right' : 'left' }; // 상대 왼손은 내 오른쪽 가드에 맞는다
      this.pKick = { x: (Math.random() - 0.5) * 0.1 * k + (kind === 'hook' ? (this.ai.arm === 'L' ? -1 : 1) * 0.12 * k : 0), y: (kind === 'body' || kind === 'kick' ? -0.05 : 0.07) * k, r: blocked ? 0 : (this.ai.arm === 'L' ? -1 : 1) * (0.06 + 0.1 * k) * (kind === 'body' || kind === 'kick' ? 0.4 : 1) }; // 맞으면 화면이 맞은 쪽으로 기운다
      this.downSide = this.ai.arm === 'L' ? -1 : 1;
      try {
        const ac = this.initAudio();
        if (ac) { const now = ac.currentTime;
          if (blocked) { this.burst(900, 0.8, 0.05, 1.6, 'bandpass', now); this.burst(260, 0.7, 0.08, 1.2, 'lowpass', now); }
          else { this.burst(700, 0.7, 0.07, 1.3 + k, 'bandpass', now); this.burst(160, 0.7, 0.2, 1.6 + k, 'lowpass', now); this.burst(2400, 1.2, 0.03, 0.7 * k, 'bandpass', now); } }
      } catch (e) { /* 소리는 없어도 된다 */ }
      if (!blocked && (k >= 0.8 || kind === 'body' || kind === 'kick')) this.grunt('m', k, kind === 'body' ? 'body' : kind === 'kick' ? 'kick' : 'head');
      if (this.ui.playerHit) this.ui.playerHit(blocked ? 'block' : 'hit', k, kind);
      if (this.ui.playerHealth) this.ui.playerHealth(this.playerHealth / this.playerMax);
      this.stats.taken = (this.stats.taken || 0) + (blocked ? 0 : 1);
      if (this.playerHealth <= 0 && !(this.pko > 0)) { if (this.rd) { this.rd.kd++; this.rd.kdR++; } this.pko = 5; this.pm.left = this.pm.right = null; if (this.ui.playerKO) this.ui.playerKO(true); this.cheer(1); try { if (this.pre && this.pre.speak) this.pre.speak('일어나! 다시 간다', 'coach'); } catch (e) { /* */ } }
    }
    // 싸움 방식 고르기: 왼손을 머리 위로 들면 아웃파이팅, 오른손을 머리 위로 들면 압박 (0.45초 유지)
    setStyle(style, how) {
      if (style !== 'press' && style !== 'out') return;
      const changed = this.fightStyle !== style;
      this.fightStyle = style;
      if (this.ui.style) this.ui.style(style, changed, how);
      if (changed) { try { const ac = this.initAudio(); if (ac) { this.burst(style === 'press' ? 520 : 880, 6, 0.12, 0.5, 'bandpass', ac.currentTime); } if (this.pre && this.pre.speak && this.coachOn !== false) this.pre.speak(style === 'press' ? '압박! 붙어!' : '거리 벌려, 길게 싸워', 'coach'); } catch (e) { /* 소리는 없어도 된다 */ } }
    }
    // 손동작(싸움 방식)과 고개 기울임(좌우로 돌기)을 화면 좌표에서 읽는다
    gestureTick(lm, world, t) {
      if (!lm || !world || !lm[16] || !world[16]) return;
      const g = this.gst || (this.gst = { hold: { left: 0, right: 0 }, done: { left: false, right: false }, up: { left: false, right: false }, t, tilt: null });
      const dt = Math.min(0.2, Math.max(0, (t - g.t) / 1000)); g.t = t;
      const vis = (i) => (lm[i].visibility === undefined ? 1 : lm[i].visibility);
      const A = (this.mapper && this.mapper.aspect) || 16 / 9;
      // 고개 기울임: 두 귀를 잇는 선의 기울기. 손이 얼굴을 가리면 값이 튀므로 그때는 읽지 않는다
      const le = lm[7], re = lm[8], n = lm[0];
      const earW = Math.hypot(le.x - re.x, (le.y - re.y) / A);
      let ok = vis(7) > 0.5 && vis(8) > 0.5 && le.x > re.x && earW > 0.01;
      for (const wi of [15, 16]) if (Math.hypot(lm[wi].x - n.x, (lm[wi].y - n.y) / A) < earW * 1.3) ok = false;
      g.tilt = ok ? -Math.atan2((le.y - re.y) / A, le.x - re.x) : null; // + = 내 오른쪽으로 기울임
      // 한 손만 머리 위로 (코보다 22cm 넘게 위)
      // 높은 가드나 훅과 헷갈리지 않게: 손목이 머리 위(화면에서도 코보다 머리 하나만큼 위), 팔꿈치가 어깨 위, 손목이 팔꿈치 위여야 한다
      const upOne = (w, e, sh) => vis(w) > 0.5 && world[w].y < world[0].y - 0.22 && lm[w].y < n.y - earW * A * 0.9 && world[e].y < world[sh].y - 0.02 && world[w].y < world[e].y - 0.12;
      const low = { left: world[15].y > world[11].y - 0.05, right: world[16].y > world[12].y - 0.05 }; // 반대 손은 어깨 아래에 있어야 한다
      const up = { left: upOne(15, 13, 11), right: upOne(16, 14, 12) };
      g.up = { left: vis(15) > 0.3 && world[15].y < world[0].y - 0.1, right: vis(16) > 0.3 && world[16].y < world[0].y - 0.1 }; // 손을 드는 중에는 주먹을 내보내지 않는다
      g.guard = vis(15) > 0.4 && vis(16) > 0.4 && lm[15].y < lm[11].y + 0.02 && lm[16].y < lm[12].y + 0.02; // 두 손이 어깨 위로 올라와 있으면 가드
      const can = this.koT < 0 && !(this.pre && this.pre.active);
      for (const sd of ['left', 'right']) {
        const other = sd === 'left' ? 'right' : 'left';
        g.hold[sd] = up[sd] && !up[other] && low[other] ? g.hold[sd] + dt : 0;
        if (!up[sd]) g.done[sd] = false;
        if (can && g.hold[sd] > 0.55 && !g.done[sd]) { g.done[sd] = true; this.setStyle(sd === 'left' ? 'out' : 'press', 'hand'); }
      }
    }
    moveTick(dt, o) {
      const mv = this.mv, cl = (v, a, b) => Math.max(a, Math.min(b, v));
      mv.X *= Math.exp(-dt / 0.9);
      let vz = 0, vx = 0; // vz > 0 = 앞으로
      const fb = Math.max(0, this.foot ? this.foot.z : 0); // 상대가 맞고 물러난 만큼은 따라 들어갈 수 있다
      const out = this.fightStyle === 'out';
      // 싸우는 거리: 압박은 바짝 붙고(상대가 물러나면 따라 들어간다), 아웃파이팅은 스트레이트만 닿는 긴 거리를 지킨다
      const want = out ? mv.base + 0.16 : Math.max(0.78 - fb * 0.8, mv.base - 0.03 - fb);
      if (!out && mv.X > 0.8 && this.combat.oppDist + fb > 0.84) vz += Math.min(1, (mv.X - 0.8) * 1.4) * 1.1;
      { const dNow = this.combat.oppDist, e = dNow - want;
        if (!out && e > 0.02) vz += Math.min(1.3, e * 4.5); // 압박: 내가 걸어 들어간다
        if (out && e < -0.02) vz += Math.max(-1.3, e * 4.5); } // 아웃파이팅: 내가 빠진다
      // 걸음: 0.6초 안에 15cm 넘게 앞뒤로 옮기면 한 걸음(35cm)을 간다. 천천히 쏠리는 값(몸을 틀 때 생기는 거리 오차)은 무시한다
      const rz = o ? o.head.z : 0, now = this.tNow || 0;
      mv.zh = (mv.zh || []).filter((h) => now - h.t <= 600); mv.zh.push({ t: now, z: rz });
      const dzs = rz - mv.zh[0].z;
      const punching = ['left', 'right'].some((sd) => this.pm[sd]); // 주먹 칠 때 머리가 앞으로 쏠리는 건 걸음이 아니다
      // 한 걸음의 남은 움직임이 두 번째 걸음으로 세어지지 않게, 걸음 직후 0.9초 동안은 움직임을 다시 모으지 않는다
      if (!this.walkStep || punching || now - (mv.lastStep || -1e9) < 900) mv.zh = [{ t: now, z: rz }];
      if (!punching && Math.abs(dzs) > 0.15 && now - (mv.lastStep || -1e9) > 900) { mv.lastStep = now; mv.step = (mv.step || 0) - Math.sign(dzs) * 0.28; mv.zh = []; }
      if (mv.step) { const sv = Math.sign(mv.step) * Math.min(0.9, Math.abs(mv.step) * 4 + 0.2); vz += sv; mv.step -= sv * dt; if (Math.abs(mv.step) < 0.01) mv.step = 0; }
      // 옆으로 기울임은 평소 서 있는 자리(3초 평균)에서 벗어난 만큼만 본다: 한쪽에 치우쳐 서 있다고 계속 돌지 않는다
      const hxRaw = o ? o.head.x : 0;
      mv.hx0 = mv.hx0 === undefined ? hxRaw : mv.hx0 + (hxRaw - mv.hx0) * (1 - Math.exp(-dt / 3));
      const hx = hxRaw - mv.hx0;
      // 고개를 기울이면 그쪽으로 돌아 나간다 (평소 기울기는 3초 평균으로 빼고, 주먹을 치는 동안은 읽지 않는다)
      const tl = this.gst ? this.gst.tilt : null;
      if (tl !== null && tl !== undefined) mv.tl0 = mv.tl0 === undefined ? tl : mv.tl0 + (tl - mv.tl0) * (1 - Math.exp(-dt / 3));
      const tv = tl !== null && tl !== undefined && !punching ? tl - mv.tl0 : 0;
      mv.tv = tv;
      if (this.tiltCircle) { // 예전 방식 (고개 기울이기로 돌기): game.tiltCircle = true
        const sx = Math.abs(tv) > 0.3 ? Math.sign(tv) : Math.abs(hx) > 0.18 ? Math.sign(hx) : 0;
        mv.holdX = sx && sx === mv.sx ? mv.holdX + dt : 0; mv.sx = sx;
        if (mv.holdX > 0.35) vx = sx * Math.min(1, Math.max((Math.abs(hx) - 0.15) * 6, (Math.abs(tv) - 0.22) * 5)) * 1.0;
      } else {
        // 실제 사이드 스텝: 0.6초 안에 옆으로 12cm 넘게 옮겨서 0.2초 넘게 그 자리에 있으면 그쪽으로 한 걸음(40cm) 돈다.
        // 고개만 살짝 빼는 슬립(금방 돌아온다)이나 주먹 칠 때의 몸 쏠림은 걸음이 아니다. 걸음 뒤에는 옮긴 자리가 새 기준이 된다
        mv.xh = (mv.xh || []).filter((h) => now - h.t <= 600); mv.xh.push({ t: now, x: hxRaw });
        if (punching || now - (mv.lastSide || -1e9) < 700) { mv.xh = [{ t: now, x: hxRaw }]; mv.sideHold = 0; }
        const x0 = mv.xh[0].x, dxs = hxRaw - x0, SS = this.sideStepMin || 0.12;
        if (Math.abs(dxs) > SS) { mv.sideHold = (mv.sideHold || 0) + dt; if (mv.sideHold > (this.sideStepHold || 0.3) && Math.sign(dxs) * (hxRaw - mv.hx0) > SS * 0.7) { mv.lastSide = now; mv.lastSideD = dxs; mv.side = (mv.side || 0) + Math.sign(dxs) * (this.sideStepLen || 0.4); mv.xh = []; mv.sideHold = 0; mv.hx0 = hxRaw; } }
        else mv.sideHold = 0;
        if (mv.side) { const sv = Math.sign(mv.side) * Math.min(1.1, Math.abs(mv.side) * 4 + 0.25); vx = sv; mv.side -= sv * dt; if (Math.abs(mv.side) < 0.01 || Math.sign(mv.side) !== Math.sign(sv)) mv.side = 0; }
      }
      const k = 1 - Math.exp(-dt * 8);
      mv.vz += (vz - mv.vz) * k; mv.vx += (vx - mv.vx) * k;
      let d = this.combat.oppDist - mv.vz * dt;
      // 상대는 스스로 싸우는 거리를 지킨다: 내가 물러나거나 다가가도 0.5초쯤 뒤부터 다시 제 거리로 들어오거나 빠진다
      mv.still = Math.abs(vz) < 0.05 ? (mv.still || 0) + dt : 0;
      if (out ? d > want : mv.still > 0.5) d += (want - d) * (1 - Math.exp(-dt / (out ? 0.5 : 0.7))); // 아웃파이팅에서 멀어지면 상대가 따라 들어온다
      // 헛친 직후에는 거리가 빨리 좁혀진다 (헛친 주먹을 따라 들어간다): 다음 주먹은 닿는다
      if (mv.rush > 0) { mv.rush -= dt; if (!out && d > want) d += (want - d) * (1 - Math.exp(-dt / 0.22)); }
      mv.close = d + fb < 0.8 ? mv.close + dt : 0;
      if (mv.close > 1.4) { mv.close = 0; this.foot.back = Math.max(this.foot.back, 0.3); } // 너무 붙으면 떨어진다
      this.combat.oppDist = cl(d, 0.78 - fb * 0.8, 1.3);
      mv.z = cl(mv.z + mv.vz * dt, -2, 2);
      mv.x = cl(mv.x + mv.vx * dt, -2.2, 2.2);
    }
    // 주먹의 목표 지점 (상대 얼굴이나 몸통 표면을 살짝 지나는 곳)
    punchTarget(p) {
      const pad = this.pre && this.pre.active && this.pre.calledPad && this.pre.calledPad();
      if (pad) return { x: pad.x, y: pad.y - EYE, z: pad.z + 0.03, zone: { name: 'pad', label: '미트', mult: 1 } };
      const zs = this.combat.zones();
      const z = p.height === 'body' ? zs[1] : zs[0];
      const sx = p.side === 'left' ? -1 : 1;
      // 손목 기준이라 글러브는 이보다 조금 위·앞에 온다: 얼굴은 코와 턱 사이, 몸통은 명치를 겨눈다
      // 훅은 옆얼굴(옆구리)에, 어퍼컷은 턱 밑에 꽂힌다
      const hk = p.kind === 'hook' ? 1 : 0, up = p.kind === 'upper' ? 1 : 0;
      return { x: z.x + sx * (0.03 + 0.05 * hk), y: z.y + (p.height === 'body' ? -0.03 * up : -0.07 - 0.04 * up), z: z.z + z.r * (0.6 - 0.2 * hk), zone: z };
    }
    // ---------- 발차기·무릎: 인식되면 발이 상대의 그 높이로 날아가 닿는 순간에 맞는다 (주먹과 같은 방식) ----------
    startKick(side, type, t) {
      const k = this.km[side];
      if ((k && t - k.t0 < 800) || this.koT >= 0 || (this.pre && this.pre.active) || this.pko > 0) return false;
      this.km[side] = { t0: t, side, type, out: type === 'knee' ? 140 : 170, hold: 0, done: false, noHit: !!(this.lastLegHit && t - (this.lastLegHit[side] || -1e9) < 500) }; // 방금 닿음 판정으로 맞은 발차기는 모양만 보여 준다 (두 번 맞지 않게)
      try { this.swingSound(side, 0.9); } catch (e) { /* */ }
      return true;
    }
    kickTarget(k) {
      const zs = this.combat.zones(), sx = k.side === 'left' ? -1 : 1;
      const z = k.type === 'high_kick' ? zs[0] : k.type === 'low_kick' ? zs[sx < 0 ? 5 : 6] : k.type === 'middle_kick' || k.type === 'side_kick' ? zs[1] : zs[2];
      const round = /low|middle|high/.test(k.type); // 돌려차기는 옆에서 들어간다
      return { x: z.x + (round ? sx * z.r * 0.6 : 0), y: z.y - (k.type === 'high_kick' ? 0.12 : 0), z: z.z + z.r * (round ? 0.35 : 0.75), zone: z, round };
    }
    kickFrame() {
      const now = this.poseNow();
      for (const side of ['left', 'right']) {
        const k = this.km[side];
        if (!k) continue;
        const a = now - k.t0;
        if (a > k.out + k.hold + 380) { this.km[side] = null; continue; }
        if (k.done || a < k.out) continue;
        k.done = true;
        if (k.noHit) { k.hold = 90; continue; }
        if (this.koT >= 0 || this.roundBusy()) { k.miss = true; continue; }
        const tg = this.kickTarget(k), sx = side === 'left' ? -1 : 1;
        const d = this.combat.oppDist + Math.max(0, this.foot ? this.foot.z : 0);
        this.ui.move(`${SIDE[side]}${k.type === 'knee' ? '무릎' : '발'} ${root.MoveDetector.LABELS[k.type]}`);
        if (d > (k.type === 'knee' ? 0.95 : 1.5)) { k.miss = true; k.hold = 40; if (this.ui.missed) this.ui.missed(); continue; }
        const high = k.type === 'high_kick';
        const blocked = high && this.oppGuard && this.oppGuard.blocks({ side, kind: 'hook', height: 'head', power: 1 }, now);
        const dir = tg.round ? { x: -sx, y: high ? 0.2 : 0, z: -0.3 } : { x: 0, y: k.type === 'knee' ? 0.6 : 0.1, z: -1 };
        if (blocked) { k.hold = 90; this.onBlock({ side, point: { x: tg.x, y: tg.y, z: tg.z }, power: 1, dir, height: 'head', type: k.type }); continue; }
        const base = { low_kick: 8, middle_kick: 12, high_kick: 13, front_kick: 10, side_kick: 11, knee: 13 }[k.type] || 9;
        const counter = this.ai && (this.ai.st === 'recover' || this.ai.st === 'strike');
        const damage = Math.max(1, Math.round(base * tg.zone.mult * (counter ? 1.35 : 1)));
        this.combat.health = Math.max(0, this.combat.health - damage);
        k.hold = 110;
        this.onHit({ limb: side + 'Foot', side, arm: false, zone: tg.zone.name, zoneLabel: tg.zone.label, speed: 7, damage, point: { x: tg.x, y: tg.y, z: tg.z }, type: k.type, open: false, t: now, ko: this.combat.health <= 0, trig: true, dir, clean: counter });
      }
    }
    // 그려질 발 위치: 지금 발 자리에서 목표로 나가 닿고, 잠깐 붙었다가 돌아온다
    kickPos(side, pos) {
      const k = this.km[side], a = this.poseNow() - k.t0, tg = this.kickTarget(k), sx = side === 'left' ? -1 : 1;
      let u = a < k.out ? a / k.out : a < k.out + k.hold ? 1 : Math.max(0, 1 - (a - k.out - k.hold) / 300);
      u = u * u * (3 - 2 * u);
      const stop = k.miss ? 0.75 : 1; // 안 닿는 거리면 상대 앞에서 멈춘다
      const arc = tg.round ? Math.sin(Math.PI * Math.min(1, a / k.out) * 0.5 + (a >= k.out ? Math.PI / 2 : 0)) : 0;
      return { x: pos.x + (tg.x - pos.x) * u * stop + (tg.round && a < k.out ? sx * 0.3 * Math.sin(Math.PI * u) : 0) * (arc ? 1 : 0), y: pos.y + (tg.y - pos.y) * u, z: pos.z + (tg.z - pos.z) * u * stop };
    }
    // 화면 프레임마다: 글러브가 목표에 닿는 바로 그 순간에 타격을 낸다 (닿은 뒤 잠깐 붙어 있다가 돌아온다)
    punchFrame() {
      const now = this.poseNow();
      const lead = this.combat.stance === 'southpaw' ? 'right' : 'left';
      const locker = !!(this.pre && this.pre.active);
      for (const side of ['left', 'right']) {
        const p = this.pm[side];
        if (!p) continue;
        const a = now - p.t0;
        // 실제 팔을 아직 뻗고 있으면 화면의 팔도 뻗은 채로 둔다 (실제로 접을 때 같이 접힌다). 뻗은 모습이 적어도 몇 프레임은 보이게 최소로 잠깐 머문다
        if (p.done && !p.miss && a < p.out + 900) { const rv = this.rext && this.rext[side]; if (rv && rv.v > 0.4 && a > p.out + p.hold) p.hold = a - p.out; }
        if (p.done && p.hold < 130 && !p.extMin) { p.extMin = true; p.hold = Math.max(p.hold, 130); }
        if (a > p.out + p.hold + 360) { this.pm[side] = null; continue; }
        if (p.done || a < p.out || (!p.settled && !p.fwd && a < 125)) continue;
        p.done = true; p.out = a; // 지금이 닿는 순간
        if (locker) { if (this.pre.padHit && this.pre.padHit(side, p.power, p.kind)) p.hold = 60; else { p.miss = true; p.hold = 0; } continue; } // 라커룸: 글러브가 닿는 순간 미트가 터진다
        if (this.koT >= 0 || this.roundBusy()) { p.miss = true; p.hold = 0; continue; } // 쓰러진 상대에게는 주먹이 들어가지 않는다 (KO가 다시 시작되거나 '안 닿음'이 뜨지 않게)
        const tg = this.punchTarget(p);
        const sx = side === 'left' ? -1 : 1;
        if (p.slipped && p.height !== 'body' && p.kind === 'straight') { // 상대가 머리를 빼서 피했다: 바로 받아칠 틈을 노린다
          p.miss = true; p.hold = 40; if (this.ui.slipped) this.ui.slipped(); this.ai.next = Math.min(this.ai.next, 0.3); this.ai.comboNext = Math.random() < 0.5 ? 'cross' : 'hook'; continue; }
        // 사거리: 팔이 닿는 거리 밖이면 헛친다 (글러브가 상대 앞에서 멈추는 게 보인다)
        const cp = this.camera.position, far = Math.hypot(tg.x - cp.x, tg.y + EYE - cp.y, tg.z - cp.z);
        const type = p.over && p.kind === 'straight' && p.height !== 'body' ? 'overhand' : p.kind === 'hook' ? (p.height === 'body' ? 'body_hook' : 'hook') : p.kind === 'upper' ? 'uppercut'
          : (side === lead ? (p.height === 'body' ? 'body_jab' : 'jab') : (p.height === 'body' ? 'body_straight' : 'straight'));
        this.ui.move(`${SIDE[side]}손 ${root.MoveDetector.LABELS[type]}`); // 화면의 동작 이름은 실제로 나간 주먹과 같게
        if (far > (p.kind === 'hook' || p.kind === 'upper' ? 1.08 : 1.26)) { p.miss = true; // 훅·어퍼컷은 붙어야 닿고, 스트레이트는 긴 거리에서도 닿는다
           p.hold = 50; this.lastMiss = { far, d: this.combat.oppDist, fz: this.foot.z, wz: this.world.position.z, cz: cp.z }; this.mv.X = Math.min(2.5, this.mv.X + 0.5); this.mv.rush = 0.8; this.mv.step = Math.max(0, this.mv.step || 0); if (this.ui.missed) this.ui.missed(); continue; } // 헛치면 그만큼 더 밀고 들어간다
        // 상대가 막았는지: 가드가 그 높이를 지키고 있으면 글러브에 걸린다
        const blocked = this.oppGuard && this.oppGuard.blocks(p, now);
        const dir = p.kind === 'hook' ? { x: -sx, y: 0.05, z: -0.35 } : p.kind === 'upper' ? { x: -sx * 0.15, y: 1, z: -0.4 } : { x: -sx * 0.45, y: 0.05, z: -1 };
        if (blocked) { p.hold = 80; p.blocked = true; this.onBlock({ side, point: { x: tg.x, y: tg.y, z: tg.z }, power: p.power, dir, height: p.height, type }); continue; }
        const mult = tg.zone.mult, base = type === 'overhand' ? 9 : { straight: 6, hook: 9, upper: 10 }[p.kind] || 6;
        const counter = this.ai && (this.ai.st === 'recover' || this.ai.st === 'strike');
        const cnt = (this.oppGuard ? this.oppGuard.bonus(p, now) : 1) * (counter ? 1.35 : 1); // 가드가 열린 곳을 치면 더 아프다. 상대가 주먹을 낸 직후에 치면 카운터
        const damage = Math.max(1, Math.round(base * (0.45 + p.power * 0.8) * mult * cnt));
        this.combat.health = Math.max(0, this.combat.health - damage);
        p.hold = 80 + 80 * Math.min(1, damage / 18);
        this.onHit({ limb: p.key, side, arm: true, zone: tg.zone.name, zoneLabel: tg.zone.label, speed: 3 + p.power * 5, damage, point: { x: tg.x, y: tg.y, z: tg.z }, type, open: false, t: now, ko: this.combat.health <= 0, trig: true, dir, clean: cnt > 1 });
      }
    }
    // 그려질 글러브 위치: 추적 위치에서 목표로 빠르게 나가 닿고, 잠깐 붙었다가 돌아온다 (훅은 옆으로 돌고, 어퍼는 밑에서 올라온다)
    punchPos(side, pos) {
      const p = this.pm[side];
      if (!p) return pos;
      const jab = p.kind === 'straight' && !p.over && side === (this.combat.stance === 'southpaw' ? 'right' : 'left');
      const RET = jab ? 250 : p.kind === 'hook' ? 420 : 360; // 잽은 빠르게 튕겨 돌아오고, 훅은 몸이 돌아간 만큼 늦게 돌아온다
      const a = this.poseNow() - p.t0;
      let s, back = 0, q = 0; // back: 돌아오는 구간, q: 그 진행도
      if (!p.done) s = Math.pow(Math.min(1, a / Math.max(p.out, 125 * (p.settled ? 0 : 1), 1)), 1.4);
      else if (a < p.out + p.hold) s = 1;
      else { q = Math.min(1, (a - p.out - p.hold) / RET); s = 1; back = 1; }
      s = Math.max(0, Math.min(1, s));
      p.s = back ? 1 - q : s; p.jab = jab;
      const tg = this.punchTarget(p);
      if (p.blocked || (!p.done && !p.miss && this.oppGuard && this.koT < 0 && !(this.pre && this.pre.active) && this.oppGuard.blocks(p))) tg.z += 0.16; // 상대 글러브에 걸려 얼굴 앞에서 멈춘다
      const r = { x: pos.x + (tg.x - pos.x) * s, y: pos.y + (tg.y - pos.y) * s, z: pos.z + (Math.min(tg.z, pos.z) - pos.z) * s };
      if (back) {
        // 돌아올 때는 뻗은 자리에서 바로 추적 위치로 가지 않고, 먼저 턱 옆 가드 자리로 팔을 접어 당긴다 (실제 손이 아직 뻗어 있어도 팔이 접히는 게 보인다)
        const sxg = side === 'left' ? -1 : 1, G = (this.tmpG || (this.tmpG = new this.T.Vector3())).set(sxg * 0.25, -0.18, -0.36);
        this.camera.localToWorld(G);
        const sm = (v) => { v = Math.max(0, Math.min(1, v)); return v * v * (3 - 2 * v); };
        const k1 = sm(q / 0.7), k2 = sm((q - 0.6) / 0.4);
        const bx = r.x + (G.x - r.x) * k1, by = r.y + (G.y - EYE - r.y) * k1, bz = r.z + (G.z - r.z) * k1;
        r.x = bx + (pos.x - bx) * k2; r.y = by + (pos.y - by) * k2; r.z = bz + (pos.z - bz) * k2;
        return r;
      }
      const sx = side === 'left' ? -1 : 1, arc = Math.sin(s * Math.PI);
      // 기술마다 궤적이 확실히 다르다 (game.punchStyle=false 면 예전의 약한 차이)
      const big = this.punchStyle !== false, cm = this.camera, add = (lx, ly, lz) => { const v = (this.tmpPS || (this.tmpPS = new this.T.Vector3())).set(lx, ly, lz).transformDirection(cm.matrixWorld); r.x += v.x * Math.hypot(lx, ly, lz); r.y += v.y * Math.hypot(lx, ly, lz); r.z += v.z * Math.hypot(lx, ly, lz); };
      if (!big) { if (p.kind === 'hook') r.x += sx * 0.2 * arc; if (p.kind === 'upper') r.y -= 0.16 * arc; if (p.over && p.kind === 'straight') r.y += 0.1 * arc; return r; }
      if (p.kind === 'hook') { add(sx * 0.42 * arc, 0, 0.2 * arc); add(-sx * 0.1 * s * s, 0, 0); } // 훅: 옆으로 크게 돌아서 가로로 들어가 중심을 지나친다
      else if (p.kind === 'upper') { add(0, -0.34 * Math.pow(arc, 0.8), 0.16 * arc); } // 어퍼컷: 아래로 내렸다가 몸 가까이에서 위로 올려친다
      else if (p.over) { add(sx * 0.14 * arc, 0.24 * arc, 0.06 * arc); } // 오버핸드: 크게 위로 넘겨 내리꽂는다
      else if (!jab) { add(sx * 0.05 * arc, -0.03 * arc, -0.06 * s); } // 뒷손 스트레이트: 어깨가 돌아 들어가며 더 깊이 꽂힌다
      // 잽은 그대로 일직선으로 짧고 빠르게
      return r;
    }
    // 막혔을 때: 글러브끼리 부딪히는 소리와 작은 흔들림만 있고 대미지는 없다
    onBlock(b) {
      const broke = this.oppGuard.onBlocked(this.poseNow());
      // 막고 바로 받아친다 (중급·상급): 실제 선수처럼 내 주먹이 돌아가는 틈을 노린다
      { const L = AI_LEVELS[this.ai.level]; if (L && !broke && this.ai.st === 'idle' && Math.random() < L.combo * 1.2) { this.ai.next = Math.min(this.ai.next, 0.22); this.ai.comboNext = Math.random() < 0.5 ? 'cross' : 'hook'; } }
      // 막혀도 주먹의 무게는 전해진다: 가드째로 고개가 밀리고 살짝 물러난다
      this.shake = Math.max(this.shake, 0.007 + 0.007 * b.power);
      this.rig.body.vy += 2.2 * b.power; this.rig.head.vy += 2.8 * b.power;
      this.hitStop = Math.max(this.hitStop, 0.03);
      this.foot.back = Math.min(0.2, this.foot.back + 0.05 * b.power);
      this.impactFx(b.point, 0.25, true);
      try { const ac = this.initAudio(); if (ac) { const now = ac.currentTime, v = 0.3 + 0.4 * b.power; this.burst(900, 0.8, 0.05, 2.6 * v, 'bandpass', now); this.burst(260, 0.7, 0.08, 1.8 * v, 'lowpass', now); } } catch (e) { /* */ }
      if (this.ui.blocked) this.ui.blocked(this.project(b.point), broke);
      if (broke) { this.cheer(0.5); this.shake = Math.max(this.shake, 0.015); this.foot.back = Math.max(this.foot.back, 0.15); }
      this.stats.blocked = (this.stats.blocked || 0) + 1;
    }
    // 맞는 순간의 섬광: 닿은 자리에서 짧게 번쩍인다
    impactFx(pt, k, dull) {
      const T = this.T;
      if (!this.fxPool) {
        const c = document.createElement('canvas'); c.width = c.height = 64;
        const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,240,200,0.75)'); gr.addColorStop(1, 'rgba(255,200,120,0)');
        g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
        const tex = new T.CanvasTexture(c);
        this.fxPool = [0, 1, 2, 3].map(() => { const m = new T.Sprite(new T.SpriteMaterial({ map: tex, blending: T.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true })); m.visible = false; m.renderOrder = 50; this.scene.add(m); return { m, t: 1, k: 0 }; });
        this.fxNext = 0;
      }
      const f = this.fxPool[this.fxNext = (this.fxNext + 1) % this.fxPool.length];
      f.m.position.set(pt.x, pt.y + EYE, pt.z + 0.06); f.t = 0; f.k = dull ? k * 0.6 : k; f.m.visible = true;
    }

    // 맞은 자리에 대미지와 기술 이름을 띄운다. 이름을 경로로 짐작한 타격은 인식 결과가 곧(0.22초 안에) 오면 그 이름으로 바꿔 띄운다
    hitText(h) {
      const show = (hh) => {
        this.ui.hit({ damage: hh.damage, zone: hh.zoneLabel, type: hh.open ? '손바닥' : hh.type ? root.MoveDetector.LABELS[hh.type] : null, speed: hh.speed, screen: hh.screen, clean: hh.clean });
        if (hh.type && (hh.guessed || !hh.arm)) this.ui.move(`${SIDE[hh.side]}${hh.arm ? '손' : '발'} ${root.MoveDetector.LABELS[hh.type]}`);
      };
      const hh = Object.assign({}, h, { screen: this.project(h.point) });
      if (!h.guessed) { show(hh); return; }
      if (this.pendName) { clearTimeout(this.pendName.timer); show(this.pendName.h); }
      const pn = (this.pendName = { h: hh, show, timer: setTimeout(() => { if (this.pendName === pn) { this.pendName = null; show(hh); } }, h.arm ? 220 : 380) }); // 발차기는 인식이 다리를 거둔 뒤에 와서 조금 더 기다린다
    }
    renameHit(e) {
      const pn = this.pendName;
      if (!pn) return;
      const leg = e.type.endsWith('kick') || e.type === 'knee';
      if (pn.h.side !== e.side || pn.h.arm === leg) return;
      clearTimeout(pn.timer);
      this.pendName = null;
      pn.h.type = e.type; pn.h.guessed = false;
      pn.show(pn.h);
    }
    onHit(h) {
      const st = this.stats;
      // 누적 대미지: 같은 부위를 계속 맞으면 그 부위가 약해져서 같은 주먹도 더 크게 들어간다 (최대 +60%). 라운드 사이에도 다 낫지 않는다
      if (this.wearOn !== false && h.damage > 3 && this.koT < 0) {
        const w = this.wear || (this.wear = { head: 0, body: 0, leg: 0, ph: 0, pb: 0 }), z = h.zone === 'head' ? 'head' : h.zone === 'leg' ? 'leg' : 'body';
        const extra = Math.round(h.damage * Math.min(0.6, w[z] * 1.6));
        w[z] = Math.min(1, w[z] + h.damage / this.combat.maxHealth * (z === 'head' ? 1 : 1.3));
        if (extra > 0) { h.damage += extra; this.combat.health = Math.max(0, this.combat.health - extra); if (this.combat.health <= 0) h.ko = true; }
      }
      st.hits++;
      st.damage += h.damage;
      st.best = Math.max(st.best, h.damage);
      const part = h.zone === 'head' ? 'head' : 'body';
      const rig = this.rig[part];
      let k = h.damage <= 3 ? h.damage / 20 : Math.min(1, 0.25 + h.damage / 24); // 제대로 맞은 주먹은 약해도 고개가 눈에 띄게 돌아가야 맞힌 느낌이 난다
      // 타격마다 따로 본다: 스친 정도의 약한 타격은 소리만 나고 상대가 흔들리지 않는다.
      // 제대로 들어간 강한 타격은 상대를 휘청이게 한다 (물러나고, 고개가 흔들리고, 발이 느려진다)
      const light = h.damage <= 3;
      if (light) k *= 0.25;
      // 연타: 1.1초 안에 이어서 맞으면 상대가 점점 더 크게 흔들리고 뒤로 밀린다
      const nowH = this.wall(), cb = this.combo || (this.combo = { n: 0, t: -1e9 });
      cb.n = !light && nowH - cb.t < 1100 ? cb.n + 1 : light ? cb.n : 1; if (!light) cb.t = nowH;
      const ck = 1 + 0.22 * Math.min(3, Math.max(0, cb.n - 1));
      k = Math.min(1.25, k * ck);
      if (part === 'head' && !light) this.bruise = Math.min(1, (this.bruise || 0) + h.damage / 90);
      if ((h.damage >= 15 || (cb.n >= 3 && h.damage >= 7)) && h.zone !== 'leg') this.dazeT = Math.max(this.dazeT || 0, 1.2 + 1.6 * Math.min(1, (h.damage - 15) / 12));
      // 맞은 방향으로 밀린다: 옆에서 들어온 주먹은 고개가 돌아가고, 정면으로 들어온 주먹은 뒤로 젖혀진다
      const lp = this.targets && this.targets.limbs[h.limb];
      const vx = h.dir ? h.dir.x : lp && lp.vel ? lp.vel.x : 0, vy = h.dir ? h.dir.y : lp && lp.vel ? lp.vel.y : 0, vz = h.dir ? h.dir.z : lp && lp.vel ? lp.vel.z : -1;
      const n = Math.hypot(vx, vy, vz) || 1;
      rig.vx += (vx / n) * 16 * k + (Math.random() - 0.5) * 2 * k;
      rig.vy += (4 + 9 * Math.max(0, -vz / n) + 4 * Math.max(0, vy / n)) * k;
      if (part === 'head') { this.rig.body.vx += (vx / n) * 4 * k; this.rig.body.vy += 3 * k; }
      else if (h.zone === 'body' && !light) { const fo = this.rig.fold || (this.rig.fold = { x: 0, v: 0 }); fo.v += 7 * k; rig.vy *= 0.35; } // 몸통을 맞으면 뒤로 젖혀지지 않고 '윽' 하며 앞으로 접힌다
      this.rig.flash[part] = 0.14 * Math.min(1, k); // 맞은 자리가 살짝 붉어지는 정도만
      this.impactFx(h.point, 0.35 + 0.65 * k);
      if (this.oppGuard && h.zone !== 'leg') this.oppGuard.onHit(h.zone, h.damage, this.poseNow());
      { const ai = this.ai, L = AI_LEVELS[ai.level]; if (L && ai.st === 'wind' && h.damage >= L.stop) { ai.st = 'idle'; ai.next = 0.9 + Math.random() * 0.8; } } // 예비 동작 중에 먼저 맞히면 공격이 끊긴다
      if (this.oppGuard && part === 'head' && !light) this.oppGuard.knock = Math.max(this.oppGuard.knock || 0, Math.min(1, 0.45 + 0.55 * k));
      this.shake = Math.max(this.shake, 0.006 + 0.022 * k);
      this.hitStop = Math.max(this.hitStop, k > 0.35 ? 0.03 + 0.07 * k : 0);
      if (light) { this.thud(k, h.zone); this.ui.health(this.combat.health / this.combat.maxHealth); this.hitText(h); this.ui.stats(st); return; }
      if (h.zone !== 'leg' && (h.damage >= 9 || (h.zone === 'body' && h.damage >= 6))) this.grunt('o', k, /kick|knee/.test(h.type || '') || !h.arm ? 'kick' : h.zone === 'head' ? 'head' : 'body');
      this.fovKick = Math.max(this.fovKick || 0, 2.2 * k);
      // 세게 맞으면 한 발 물러난다
      this.foot.back = Math.min(0.28, this.foot.back + 0.2 * k * (h.zone === 'leg' ? 0.3 : 1));
      this.foot.next = Math.min(this.foot.next, 0.35);
      this.spray(h.point, vx / n, vy / n, vz / n, k, h.zone);
      this.thud(k, h.zone);
      this.ui.health(this.combat.health / this.combat.maxHealth);
      this.hitText(h);
      if (h.ko) {
        st.ko++;
        this.koT = 0;
        this.ui.ko(true);
        this.cheer(1);
        if (this.pre) this.pre.onKO();
      } else if (k > 0.6) { this.cheer(Math.min(1, k * 0.6 + (cb.n >= 3 ? 0.25 : 0))); if (this.pre) this.pre.flashBurst(30 * k); }
      this.ui.stats(st);
    }

    project(p) {
      const v = this.tmpV.set(p.x, p.y + EYE, p.z).project(this.camera);
      return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
    }

    // 땀방울: 맞은 자리에서 주먹이 지나간 방향으로 튄다
    spray(p, dx, dy, dz, k, zone) {
      const d = this.drops, n = zone === 'head' ? Math.round(5 + 16 * k) : Math.round(2 + 6 * k);
      for (let i = 0; i < n; i++) {
        const j = d.next; d.next = (d.next + 1) % d.n;
        d.pos[j * 3] = p.x + (Math.random() - 0.5) * 0.08;
        d.pos[j * 3 + 1] = p.y + EYE + (Math.random() - 0.5) * 0.08;
        d.pos[j * 3 + 2] = p.z + 0.04;
        const sp = 1.2 + 3.2 * k * Math.random();
        d.vel[j * 3] = dx * sp + (Math.random() - 0.5) * 1.4;
        d.vel[j * 3 + 1] = dy * sp + Math.random() * 1.4;
        d.vel[j * 3 + 2] = -Math.abs(dz) * sp * 0.7 - Math.random() * 0.6; // 내 쪽이 아니라 상대 뒤쪽으로 튄다
        d.life[j] = 0.25 + Math.random() * 0.3;
      }
    }

    // 피격음: 부위마다 다르다. 머리는 '탁' 하는 날카로운 소리, 몸통은 둔탁한 '퍽', 다리는 '짝' 하는 소리
    thud(k, zone) {
      try {
        const ac = this.initAudio();
        if (!ac) return;
        const now = ac.currentTime, v = 0.6 + 0.6 * k, pitch = 0.9 + Math.random() * 0.2;
        const tone = (f0, f1, dur, vol) => {
          const o = ac.createOscillator(), g = ac.createGain();
          o.type = 'sine';
          o.frequency.setValueAtTime(f0 * pitch, now);
          o.frequency.exponentialRampToValueAtTime(f1, now + dur * 0.8);
          g.gain.setValueAtTime(vol, now);
          g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
          o.connect(g).connect(this.master);
          o.start(now); o.stop(now + dur + 0.02);
        };
        if (zone === 'head') {
          this.burst(1900 * pitch, 0.9, 0.05, 0.9 * v, 'bandpass', now); // 글러브가 얼굴에 붙는 소리
          this.burst(700 * pitch, 0.7, 0.09, 0.7 * v, 'bandpass', now);
          tone(160, 55, 0.14, 0.7 * v);
          if (k > 0.55) { tone(85, 36, 0.26, 1.0 * v); this.burst(3200 * pitch, 1.2, 0.03, 0.6 * v, 'bandpass', now); } // 제대로 들어간 주먹은 묵직한 저음이 깔린다
        } else if (zone === 'leg') {
          this.burst(2600 * pitch, 1.2, 0.045, 0.8 * v, 'bandpass', now); // 정강이가 허벅지를 때리는 '짝'
          this.burst(420 * pitch, 0.8, 0.1, 0.6 * v, 'lowpass', now);
          tone(120, 50, 0.12, 0.5 * v);
        } else {
          this.burst(380 * pitch, 0.7, 0.13, 1.0 * v, 'lowpass', now); // 몸통: 둔탁한 '퍽'
          this.burst(1100 * pitch, 0.8, 0.04, 0.35 * v, 'bandpass', now);
          tone(95, 42, 0.2, 0.9 * v);
          if (k > 0.55) tone(60, 30, 0.3, 1.0 * v);
        }
      } catch (e) { /* 소리는 없어도 된다 */ }
    }
    // 관중 함성: 큰 타격이나 KO 때 부풀었다 가라앉는다
    cheer(k) {
      try {
        const ac = this.initAudio();
        if (!ac || !this.crowdGain) return;
        const now = ac.currentTime, g = this.crowdGain.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(Math.max(0.035, g.value), now);
        g.linearRampToValueAtTime(0.035 + 0.22 * k, now + 0.25);
        g.linearRampToValueAtTime(0.035, now + 1.2 + 1.8 * k);
        this.burst(900, 0.4, 1.0 + k, 0.12 * k, 'bandpass', now + 0.05, 1500);
      } catch (e) { /* 없어도 된다 */ }
    }
    // 주먹이 나가는 순간 바람 가르는 소리
    swingSound(side, power) {
      try {
        const ac = this.initAudio();
        if (!ac || !this.noise) return;
        this.swingT = this.swingT || {};
        this.swingT[side + 'Hand'] = this.poseNow();
        this.burst(1000, 1.4, 0.11, 0.7 + 0.7 * (power || 0.5), 'bandpass', ac.currentTime, 2600);
      } catch (e) { /* 소리는 없어도 된다 */ }
    }
    // 주먹·발을 빠르게 휘두르면 바람 가르는 소리
    swing(limbs, t) {
      if (!this.audio || !this.noise) return;
      this.swingT = this.swingT || {};
      for (const key of ['leftHand', 'rightHand', 'leftFoot', 'rightFoot']) {
        const l = limbs[key];
        if (!l || !l.visible || l.heldOver || l.speed < (l.arm ? 4.5 : 5.5) || t - (this.swingT[key] || -1e9) < 380) continue;
        this.swingT[key] = t;
        const now = this.audio.currentTime, v = Math.min(1, (l.speed - 3.5) / 6);
        this.burst(l.arm ? 900 : 600, 1.4, l.arm ? 0.11 : 0.16, 0.5 + 0.7 * v, 'bandpass', now, l.arm ? 2400 : 1700);
      }
    }

    // ---------- 그리기 ----------
    frame(now) {
      const NC = 0.13; // 위팔은 눈앞 13cm 안쪽만 잘라 낸다 (잘린 면이 화면 가장자리 밖에 있게)
      const dt = Math.min(0.05, Math.max(0.001, (now - this.clock.last) / 1000));
      this.clock.last = now;
      const tt = now / 1000;
      const o = this.targets;
      const follow = 1 - Math.exp(-dt * 32); // 추적 프레임 사이를 부드럽게 잇는다
      // 기준 자세 잡기: 몸이 보이는 동안에만 시간이 간다. 끝나면 그 자리와 자세가 기준이 된다
      if (this.calT >= 0) {
        if (o || this.calSeen) {
          this.calSeen = true;
          const before = this.calT;
          this.calT -= dt;
          if (before > 1.7 && this.calT <= 1.7) this.recenter(); // 마지막 1.7초의 자세로 기준을 잡는다
        }
        if (this.calT < 0) {
          this.calSeen = false;
          this.combat.reset();
          this.ui.health(1);
          if (this.ui.calib) this.ui.calib(null);
        } else if (this.ui.calib) this.ui.calib(this.calSeen ? Math.ceil(this.calT) : 0);
      }
      this.hitStop = Math.max(0, this.hitStop - dt);
      const adt = this.hitStop > 0 ? dt * 0.06 : dt; // 세게 맞은 순간 상대의 움직임이 아주 잠깐 멈칫한다

      // 내 시점
      const cam = this.camera;
      const mixMove = this.moveMode !== 'step';
      // 눈높이도 오래 유지되는 값(서 있는 자세가 바뀜, 카메라에서 멀어짐)은 5초에 걸쳐 기준으로 삼는다: 잠깐 숙이는 동작만 시점을 낮춘다
      if (o && mixMove) this.hy0 = this.hy0 === undefined ? o.head.y : this.hy0 + (o.head.y - this.hy0) * (1 - Math.exp(-dt / 5));
      const hx = o ? o.head.x : 0, hy = o ? (mixMove ? Math.max(-0.4, Math.min(0.12, o.head.y - (this.hy0 || 0))) : o.head.y) : 0; // 숙이는 깊이는 40cm까지만 (화면 밖으로 몸이 나가도 바닥까지 꺼지지 않게)
      // 섞은 이동에서는 몸을 숙이거나 젖힌 만큼만 시점이 움직이고, 실제 위치 이동은 moveTick이 맡는다
      // 서 있는 자리가 바뀌면 그 자리가 새 기준이 된다: 머리 앞뒤 값은 2.5초 평균에서 벗어난 만큼만 쓴다 (뒤로 물러선 채로 있어도 계속 멀리 있지 않게)
      if (o && mixMove) this.hz0 = this.hz0 === undefined ? o.head.z : this.hz0 + (o.head.z - this.hz0) * (1 - Math.exp(-dt / ((this.tNow || 0) - ((this.mv && this.mv.lastStep) || -1e9) < 900 ? 0.25 : 2.5))); // 걸음으로 센 움직임은 화면 앞뒤 쏠림에 또 더하지 않는다
      const hz = o ? (mixMove ? Math.max(-0.06, Math.min(0.25, o.head.z - (this.hz0 || 0))) : o.head.z) : 0;
      const camFollow = 1 - Math.exp(-dt * 12); // 시점은 손보다 차분하게 따라간다
      cam.position.x += (hx - cam.position.x) * camFollow;
      cam.position.y += (EYE + hy - (EYE - 0.16) * (this.downS || 0) - cam.position.y) * camFollow; // 쓰러지면 얼굴이 바닥 바로 위까지 내려간다
      // 시점은 눈보다 조금 뒤에 둔다: 얼굴 가까이 올린 글러브가 화면을 다 가리지 않게
      // 주먹을 낼 때 몸이 실려 시점이 살짝 앞으로 나간다
      let lunge = 0;
      { const pn = this.poseNow(); for (const sd of ['left', 'right']) { const p = this.pm[sd]; if (p) { const a = (pn - p.t0) / (p.out + p.hold + 200); if (a >= 0 && a <= 1) lunge = Math.max(lunge, Math.sin(a * Math.PI) * 0.11); } } }
      this.lungeS = (this.lungeS || 0) + (lunge - (this.lungeS || 0)) * (1 - Math.exp(-dt * 30));
      cam.position.z += (hz + (this.armMode !== 'old' ? 0.02 : CAM_BACK) - cam.position.z) * camFollow;
      const lungeD = this.lungeS - (this.lungeP || 0); this.lungeP = this.lungeS; cam.position.z -= lungeD;
      this.shake *= Math.exp(-dt * 14);
      // 고개를 돌리거나 기울이면 시점도 같이 움직인다. 작은 흔들림(약 2도)은 무시하고, 범위를 넘지 않게 막는다
      const hr0 = (this.headLook && o && o.headRot) || { yaw: 0, pitch: 0, roll: 0 };
      // 계속 유지되는 고개 각도(비스듬히 선 자세, 기울어진 카메라)는 2.5초에 걸쳐 기준으로 삼아 화면이 수평·정면으로 돌아온다.
      // 고개 기울임(roll)은 화면이 비뚤어져 어지러우므로 조금만 반영한다
      const rb = this.rotBase || (this.rotBase = { yaw: 0, pitch: 0, roll: 0 }), rk = 1 - Math.exp(-dt / 2.5);
      for (const k of ['yaw', 'pitch', 'roll']) rb[k] += (hr0[k] - rb[k]) * rk;
      const hr = { yaw: (hr0.yaw - rb.yaw) * 0.7, pitch: (hr0.pitch - rb.pitch) * 0.7, roll: 0 };
      const rot = this.camRot;
      const dz = (v, m) => { const a = Math.abs(v) - 0.035; return a <= 0 ? 0 : Math.sign(v) * Math.min(a, m); };
      const rf = 1 - Math.exp(-dt * 7);
      // 주먹을 내는 동안 어깨가 돌면서 고개도 같이 돈다: 그때 화면까지 돌아가면 상대가 옆으로 밀려 맞히는 순간이 안 보인다
      const punching = this.punchOn !== false && this.pm && (this.pm.left || this.pm.right);
      this.yawK = (this.yawK === undefined ? 1 : this.yawK) + ((punching ? 0.3 : 1) - (this.yawK === undefined ? 1 : this.yawK)) * (1 - Math.exp(-dt * (punching ? 25 : 3)));
      rot.yaw += (dz(hr.yaw * this.yawK, 0.55) - rot.yaw) * rf;
      rot.pitch += (dz(hr.pitch, 0.4) - rot.pitch) * rf;
      rot.roll += (dz(hr.roll, 0.3) * 0.5 - rot.roll) * rf;
      // KO: 쓰러진 상대를 내려다본다
      const koLook = this.koT >= 0 ? Math.min(1, Math.max(0, (this.koT - 0.25) / 0.7)) * Math.min(1, Math.max(0, (6.3 - this.koT) / 0.8)) : 0;
      this.koLook = (this.koLook || 0) + (koLook - (this.koLook || 0)) * (1 - Math.exp(-dt * 5));
      if (this.gKnock) this.gKnock.v *= Math.exp(-dt * 9);
      const pk = this.pKick || (this.pKick = { x: 0, y: 0 }); pk.x *= Math.exp(-dt * 7); pk.y *= Math.exp(-dt * 7); pk.r = (pk.r || 0) * Math.exp(-dt * 5); // 맞으면 고개가 돌아간다
      // 내가 쓰러지면 시점이 무너져 바닥에서 올려다보다가, 일어나며 돌아온다
      this.downS = (this.downS || 0) + ((this.pko > 1.3 ? 1 : 0) - (this.downS || 0)) * (1 - Math.exp(-dt * (this.pko > 1.3 ? 5 : 2.4)));
      const dn = this.downS;
      // 주먹을 낼 때 몸이 따라 도는 것: 잽은 거의 그대로, 뒷손 스트레이트는 어깨가 돌아 들어가고, 훅은 몸통이 크게 돌고, 어퍼컷은 숙였다가 솟는다
      { let ty = 0, tp = 0, tr = 0; if (this.punchStyle !== false) for (const sd of ['left', 'right']) { const pp = this.pm[sd]; if (!pp) continue; const sx2 = sd === 'left' ? -1 : 1, e = Math.sin(Math.min(1, pp.s || 0) * Math.PI / 2);
          if (pp.kind === 'hook') { ty += sx2 * 0.13 * e; tr += sx2 * 0.05 * e; } else if (pp.kind === 'upper') { tp += 0.07 * e; tr += sx2 * 0.03 * e; } else if (pp.over) { ty += sx2 * 0.08 * e; tp -= 0.05 * e; tr += sx2 * 0.05 * e; } else if (!pp.jab) { ty += sx2 * 0.075 * e; tr += sx2 * 0.03 * e; } else ty += sx2 * 0.012 * e; }
        const tw = this.pTw || (this.pTw = { y: 0, p: 0, r: 0 }), kf = 1 - Math.exp(-dt * 22); tw.y += (ty - tw.y) * kf; tw.p += (tp - tw.p) * kf; tw.r += (tr - tw.r) * kf; }
      cam.rotation.set(-rot.pitch - (mixMove ? 0.09 : 0) - 0.42 * this.koLook + pk.y + this.pTw.p + 0.12 * dn + (Math.random() - 0.5) * this.shake, rot.yaw + pk.x + this.pTw.y + (Math.random() - 0.5) * this.shake, rot.roll + pk.x * 0.6 + (pk.r || 0) + this.pTw.r + 1.32 * dn * (this.downSide || 1)); // 실제 1인칭 KO 영상처럼: 옆으로 누워 화면이 90도 가까이 돌아가고 상대의 발이 보인다
      this.fovKick = (this.fovKick || 0) * Math.exp(-dt * 9);
      cam.getWorldDirection(this.nearClip.normal);
      this.nearClip.constant = -(this.nearClip.normal.dot(cam.position) + (this.armMode !== 'old' ? -5 : NC)); // 방향으로 그리는 팔은 자르지 않는다 (어깨가 화면 밖 아래에 있다)
      const fov = 74 - this.fovKick;
      if (Math.abs(fov - cam.fov) > 0.02) { cam.fov = fov; cam.updateProjectionMatrix(); }

      // 경기 전 장면 진행 (세상을 옮긴다). 상대·심판이 나를 보게 내 위치를 경기장 좌표로 바꿔 둔다
      const preOn = !!(this.pre && this.pre.active);
      if (preOn) this.pre.update(dt, tt);
      this.world.updateMatrixWorld(true);
      this.camLocal.copy(cam.position);
      this.world.worldToLocal(this.camLocal);
      if (this.punchOn !== false) { this.punchFrame(); this.kickFrame(); }
      if (this.fxPool) for (const f of this.fxPool) { if (f.t >= 1) { f.m.visible = false; continue; } f.t += dt / 0.09; const sc = (0.08 + 0.2 * f.k) * (0.6 + 1.0 * f.t); f.m.scale.set(sc, sc, 1); f.m.material.opacity = Math.max(0, 1 - f.t) * (0.5 + 0.5 * f.k); }
      // 내 손과 발
      for (const key in this.me) {
        const m = this.me[key], l = o && o.limbs[key];
        const dirArm = !!(l && l.arm && this.armMode !== 'old' && this.adir && this.adir[l.side] && this.adir[l.side].ok);
        const show = !!(l && (l.visible || dirArm) && (l.arm || l.pos.y > -EYE + 0.3 || (/Foot/.test(key) && this.km[l.side])));
        m.end.visible = m.seg.visible = m.seg2.visible = m.joint.visible = show;
        if (m.capE) m.capE.visible = m.capS.visible = show;
        if (!show) { m.has = false; m.hasD = false; if (m.hand) m.hand.g.visible = false; if (m.cut) m.cut.visible = false; continue; }
        const lp0 = l.arm && this.punchOn !== false && this.pm[l.side] ? this.punchPos(l.side, l.pos) : !l.arm && /Foot/.test(key) && this.km[l.side] ? this.kickPos(l.side, l.pos) : l.pos;
        const tp = this.tmpV.set(lp0.x, lp0.y + EYE, lp0.z);
        // 글러브와 발은 상대 몸을 뚫고 들어가지 않는다: 닿은 자리에서 멈춘다
        if (this.koT < 0 && !preOn) {
          const rr = l.arm ? 0.05 : 0.07;
          for (const z of this.combat.zones()) {
            const d2 = (lp0.x - z.x) ** 2 + (lp0.y - z.y) ** 2, R = z.r * 0.8 + rr;
            if (d2 < R * R) tp.z = Math.max(tp.z, z.z + Math.sqrt(R * R - d2));
          }
        }
        const adir = l.arm && this.armMode !== 'old' && this.adir && this.adir[l.side], adirOk = !!(adir && adir.ok && m.hasD);
        if (adirOk) { /* 방향으로 그리는 팔은 아래 armByDir에서 위치를 정한다 */ } else {
        if (!m.has) m.pos.copy(tp); else m.pos.lerp(tp, follow);
        const tm = this.tmpV.set(l.mid.x, l.mid.y + EYE, l.mid.z);
        if (!m.has) m.mid.copy(tm); else m.mid.lerp(tm, follow);
        const tr = this.tmpV.set(l.root.x, l.root.y + EYE, l.root.z);
        if (!m.has) m.root.copy(tr); else m.root.lerp(tr, follow);
        }
        // 발차기 중에는 무릎을 골반과 발 사이에 둔다: 정강이만 길게 늘어난 막대처럼 보이지 않게
        if (!l.arm && /Foot/.test(key) && this.km[l.side]) { m.mid.copy(m.root).lerp(m.pos, 0.52); m.mid.y += 0.08; if (/low|middle|high/.test(this.km[l.side].type)) m.mid.x += (l.side === 'left' ? -1 : 1) * 0.2; }
        m.has = true;
        // 어깨-팔꿈치-손목(골반-무릎-발목)을 따로 그려서 관절이 꺾이는 게 보이게 한다
        // 접히는 방향: 팔꿈치(무릎)가 어깨-손목 직선에서 벗어난 쪽의 반대가 안쪽
        const bend = this.tmpV.copy(m.root).add(m.pos).multiplyScalar(0.5).sub(m.mid);
        if (l.arm && adir && adir.ok) {
          this.armByDir(m, l, adir, o, follow);
          m.capE.position.copy(m.mid);
          m.capS.position.copy(m.root);
        } else if (l.arm) {
          m.hasD = false;
          // 팔은 길이가 변하지 않는 두 마디로 맞춘다 (늘어나거나 끊겨 보이지 않게).
          // 손 위치는 그대로 두고, 팔꿈치는 추적된 팔꿈치가 있는 쪽으로 꺾는다. 팔 길이보다 멀리 뻗으면 어깨가 따라 나간다.
          const L1 = m.L1, L2 = m.L2, dv = this.tmpA.subVectors(m.pos, m.root);
          let dist = dv.length() || 1e-4;
          dv.multiplyScalar(1 / dist);
          const maxR = (L1 + L2) * 0.985, minR = Math.abs(L1 - L2) + 0.03;
          if (l.bend !== undefined && this.bendTrack !== false) {
            // 팔꿈치가 접힌 각도는 따로 잰 실제 각도를 따른다: 손은 제자리에 두고, 그 각도가 되도록 (화면 밖의) 어깨를 옮긴다.
            // 게임 속 손 위치는 앞뒤를 키운 값이라, 위치만으로 맞추면 가드한 팔이 펴져 보이거나 뻗은 팔이 굽어 보인다
            m.bend = m.has2 ? m.bend + (l.bend - m.bend) * follow : l.bend; m.has2 = true;
            const want = Math.min(maxR, Math.max(minR, Math.sqrt(Math.max(0, L1 * L1 + L2 * L2 - 2 * L1 * L2 * Math.cos(m.bend)))));
            let nd = dist + Math.min(0.5, Math.max(-0.5, want - dist));
            // 어깨는 화면 안으로 들어오지 않게 한다 (눈보다 22cm 넘게 앞으로 나가지 않는다)
            const nrm = this.nearClip.normal, along = dv.dot(nrm);
            if (along > 0.05) nd = Math.max(nd, (this.tmpC.subVectors(m.pos, cam.position).dot(nrm) - 0.08) / along);
            m.root.copy(m.pos).addScaledVector(dv, -nd); dist = nd;
          }
          if (dist > maxR) { m.root.copy(m.pos).addScaledVector(dv, -maxR); dist = maxR; }
          else if (dist < minR) { m.root.copy(m.pos).addScaledVector(dv, -minR); dist = minR; }
          const pole = this.tmpB.subVectors(m.mid, m.root);
          pole.addScaledVector(dv, -pole.dot(dv));
          if (pole.lengthSq() > 0.0009) m.pole.lerp(pole.normalize(), 1 - Math.exp(-dt * 20)).normalize(); // 팔꿈치 방향은 떨림이 커서 조금 천천히 따라간다
          m.pole.addScaledVector(dv, -m.pole.dot(dv));
          if (m.pole.lengthSq() < 1e-6) m.pole.set(0, -1, 0).addScaledVector(dv, dv.y);
          m.pole.normalize();
          { const pp = l.arm && this.pm[l.side], ps = pp && this.punchStyle !== false ? (pp.s || 0) : 0; // 훅은 팔꿈치를 옆으로 들어 팔뚝이 가로로 눕고, 어퍼컷은 팔꿈치가 아래로 붙는다
            if (ps > 0.02 && (pp.kind === 'hook' || pp.kind === 'upper')) { const sx2 = l.side === 'left' ? -1 : 1, want = this.tmpC.set(pp.kind === 'hook' ? sx2 : sx2 * 0.15, pp.kind === 'hook' ? 0.25 : -1, pp.kind === 'hook' ? 0.5 : 0.3).transformDirection(cam.matrixWorld);
              want.addScaledVector(dv, -want.dot(dv)); if (want.lengthSq() > 1e-4) { m.pole.lerp(want.normalize(), Math.min(1, ps * 1.3)).normalize(); } } }
          // 어깨 끝은 절대 화면 안에 나오지 않게 한다: 눈보다 8cm 넘게 앞에 있으면 그만큼 뒤로 물리고 위팔이 그 사이를 잇는다
          const sa = this.tmpC.subVectors(m.root, cam.position).dot(this.nearClip.normal);
          if (sa > 0.08) {
            m.root.addScaledVector(this.nearClip.normal, 0.08 - sa);
            dv.subVectors(m.pos, m.root); dist = dv.length() || 1e-4; dv.multiplyScalar(1 / dist);
            m.pole.addScaledVector(dv, -m.pole.dot(dv)); if (m.pole.lengthSq() < 1e-6) m.pole.set(0, -1, 0).addScaledVector(dv, dv.y); m.pole.normalize();
          }
          // 팔꿈치 각도는 실제로 잰 각도를 지킨다: 어깨가 뒤로 물려 손까지 거리가 멀어졌으면 (화면 밖으로 잘리는) 위팔을 늘려서 맞춘다.
          // 이렇게 안 하면 가드처럼 손이 얼굴 앞에 있을 때 팔꿈치가 펴진 채로 보인다
          let L1v = L1;
          if (m.has2 && this.bendTrack !== false) {
            const b = m.bend, sb = L2 * Math.sin(b), q = dist * dist - sb * sb;
            if (q > 0) L1v = Math.min(0.75, Math.max(0.12, L2 * Math.cos(b) + Math.sqrt(q)));
          }
          if (dist > L1v + L2 - 0.005) L1v = dist - L2 + 0.005;
          const ax = (L1v * L1v - L2 * L2 + dist * dist) / (2 * dist), hh = Math.sqrt(Math.max(0, L1v * L1v - ax * ax));
          m.mid.copy(m.root).addScaledVector(dv, ax).addScaledVector(m.pole, hh);
          m.capE.position.copy(m.mid);
          m.capS.position.copy(m.root);
        }
        if (l.arm) {
          // 팔꿈치가 눈 가까이 있으면 위팔은 거의 다 잘려 조각만 남는다: 그럴 때는 위팔을 아예 그리지 않는다
          const ahead = this.tmpC.subVectors(m.mid, cam.position).dot(this.nearClip.normal);
          m.seg2.visible = m.hasD || ahead > NC + 0.1;
          m.capS.visible = m.seg2.visible && !m.hasD && this.armMode === 'old'; // 방향으로 그린 팔은 어깨가 화면 바로 밑이라 어깨 끝을 그리지 않는다
          m.capE.visible = m.hasD || ahead > NC + 0.02;
          // 위팔이 잘리는 면에 단면을 놓는다
          m.cut.visible = false;
          if (m.seg2.visible && !m.hasD) {
            const n = this.nearClip.normal, dr = this.tmpC.subVectors(m.root, cam.position).dot(n) - NC, dm = ahead - NC;
            if (dr < 0 && dm > 0) {
              const k = dr / (dr - dm), ax2 = this.tmpB.subVectors(m.mid, m.root).normalize(), cs = Math.max(0.3, Math.abs(ax2.dot(n)));
              m.cut.position.copy(m.root).lerp(m.mid, k).addScaledVector(n, 0.002);
              // 단면은 팔 축이 기운 쪽으로 길어진 타원이다
              const side = this.tmpA.copy(ax2).addScaledVector(n, -ax2.dot(n));
              if (side.lengthSq() < 1e-6) side.set(1, 0, 0); side.normalize();
              const upv = this.tmpC.crossVectors(n, side).normalize();
              this.mat4 = this.mat4 || new this.T.Matrix4();
              m.cut.quaternion.setFromRotationMatrix(this.mat4.makeBasis(side, upv, n));
              m.cut.scale.set(0.05 / cs, 0.05, 1);
              m.cut.visible = true;
            }
          }
          bend.copy(m.root).add(m.pos).multiplyScalar(0.5).sub(m.mid);
          if (bend.lengthSq() > 0.0004) m.hint.lerp(bend.normalize(), 0.3).normalize(); else m.hint.lerp(this.hintArm, 0.1).normalize();
          this.setLimbTo(m.seg2, m.root, m.mid, m.hint); // 이두가 접히는 안쪽을 향한다
          // 팔뚝 비틀림: 손등이 향하는 쪽으로 팔뚝도 같이 돈다 (추적이 없으면 세운 팔에선 앞, 뻗은 팔에선 위)
          const T3 = this.T.Vector3;
          m.twist = m.twist || new T3().copy(this.hintArm); m.wrist = m.wrist || new T3(); m.fwd = m.fwd || new T3();
          const fa = m.fwd.subVectors(m.pos, m.mid).normalize();
          const sure = l.handBack && this.wristTrack !== false ? l.handSure || 0.6 : 0;
          const wantN = this.tmpV.copy(this.hintArm);
          if (sure) wantN.lerp(this.tmpA.set(l.handBack.x, l.handBack.y, l.handBack.z), 0.75 * sure).normalize();
          m.twist.lerp(wantN, 1 - Math.exp(-dt * 14)).normalize();
          this.setLimbTo(m.seg, m.mid, m.pos, m.twist);
          if (this.armMode !== 'old') { m.seg.scale.x *= 0.84; m.seg.scale.z = 0.84; } // 아래팔이 화면을 너무 차지하지 않게 조금 가늘게
          m.end.position.copy(m.pos);
          // 손목 꺾임: 주먹은 팔뚝과 일직선이 아니라 손이 실제로 향하는 쪽을 본다 (최대 약 50도)
          const wd = this.tmpV.copy(fa);
          if (sure && l.handDir) {
            wd.set(l.handDir.x, l.handDir.y, l.handDir.z);
            const c = wd.dot(fa), lim = 0.64;
            if (c < lim) { wd.addScaledVector(fa, -c).normalize().multiplyScalar(Math.sqrt(1 - lim * lim)).addScaledVector(fa, lim); }
            wd.lerp(fa, 1 - sure).normalize();
          }
          if (m.wrist.lengthSq() < 0.5) m.wrist.copy(wd); else m.wrist.lerp(wd, 1 - Math.exp(-dt * 16)).normalize();
          const zv = this.tmpB.copy(m.twist).addScaledVector(m.wrist, -m.twist.dot(m.wrist));
          if (zv.lengthSq() < 1e-6) zv.set(0, 1, 0).addScaledVector(m.wrist, -m.wrist.y);
          zv.normalize();
          const xv = this.tmpC.crossVectors(m.wrist, zv);
          this.tmpM.makeBasis(xv, m.wrist, zv);
          m.end.quaternion.setFromRotationMatrix(this.tmpM);
          m.end.scale.set(m.end.userData.flip * 1.15, 1.15, 1.15); // 글러브는 조금 크게 보여 준다 (1인칭에서 존재감)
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
          const fistOn = this.armMode !== 'old' || !f || l.fist === undefined || l.fist > 0.2 || !!(this.punchOn !== false && this.pm[l.side]); // 주먹을 쥐었거나 손가락을 못 잡으면 주먹 쥔 글러브로 보여 준다
          m.hand.g.visible = !fistOn;
          m.end.visible = fistOn;
          if (f && !fistOn) {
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
      const bob = Math.sin(tt * 2.2) * 0.012;
      // 발놀림: 1~2.5초마다 좌우·앞뒤로 조금씩 자리를 옮기며 나를 따라 돈다 (공격은 하지 않는다)
      const ft = this.foot;
      this.dazeT = Math.max(0, (this.dazeT || 0) - adt);
      const dazed = this.dazeT > 0;
      if (dazed) ft.back = Math.max(ft.back, 0.22); // 휘청이는 동안은 거리를 벌린다
      if (this.koT < 0 && this.calT < 0 && !preOn) {
        ft.next -= adt;
        // 실제 선수처럼 나를 늘 정면에 두려고 한다: 내가 옆으로 크게 움직이면 곧바로 따라 돈다
        const px = Math.max(-1.6, Math.min(1.6, this.camLocal.x * 0.9));
        if (Math.abs(px - ft.tx) > 0.22 && !dazed) ft.next = Math.min(ft.next, 0.15);
        if (ft.next <= 0) {
          ft.next = (1.0 + Math.random() * 1.6) * (dazed ? 1.8 : 1);
          ft.tx = Math.max(-1.7, Math.min(1.7, px + (Math.random() - 0.5) * 0.24));
          ft.tz = (Math.random() - 0.4) * 0.2; // 살짝 물러났다 들어왔다
        }
      } else { ft.tx = 0; ft.tz = 0; }
      ft.back *= Math.exp(-adt * 1.6);
      const gx = ft.tx, gz = ft.tz + ft.back;
      // 걸음: 목표 자리로 부드럽게 가되 사람 걸음 빠르기(약 0.9m/s)를 넘지 않는다
      ft.vx += ((gx - ft.x) * 26 - ft.vx * 9) * adt;
      ft.vz += ((gz - ft.z) * 26 - ft.vz * 9) * adt;
      const fsp = Math.hypot(ft.vx, ft.vz), fmax = (dazed ? 0.55 : 0.9 - 0.3 * (this.hurt || 0)) + ft.back * 4;
      if (fsp > fmax) { ft.vx *= fmax / fsp; ft.vz *= fmax / fsp; }
      ft.x += ft.vx * adt; ft.z += ft.vz * adt;
      ft.lean += (ft.vx * 0.09 - ft.lean) * Math.min(1, adt * 8);
      ft.dip += (Math.min(0.035, fsp * 0.04) - ft.dip) * Math.min(1, adt * 10); // 걸을 때 무릎을 굽혀 살짝 낮아진다
      const fightNow = this.koT < 0 && this.calT < 0 && !preOn;
      if (this.moveMode !== 'step' && fightNow) this.moveTick(adt, o);
      if (!preOn && (!this.pre || this.pre.phase === 'fight' || !this.pre.phase)) {
        if (this.moveMode !== 'step') this.world.position.set(-this.mv.x, 0, this.mv.z);
        else this.world.position.set(0, 0, 0);
      }
      const wz = this.world.position.z;
      const oz = -this.combat.oppDist - ft.z - wz;
      this.mapper.maxFwd = this.moveMode !== 'step' ? 0.6 : Math.max(0, -oz - 0.3); // 상대를 뚫고 지나가지 않게
      for (const part of ['head', 'body']) {
        const r = rig[part];
        // 스프링: 밀렸다가 제자리로 돌아온다
        r.vx += (-90 * r.x - 11 * r.vx) * adt;
        r.vy += (-90 * r.y - 11 * r.vy) * adt;
        r.x += r.vx * adt;
        r.y += r.vy * adt;
        rig.flash[part] = Math.max(0, rig.flash[part] - dt * 4);
        const fl = rig.flash[part] + (part === 'head' ? (this.bruise || 0) * 0.05 : 0); // 맞을수록 얼굴이 붉게 달아오른다
        this.flashMats[part].emissive.setRGB(fl * 0.5, fl * 0.06, fl * 0.04);
      }
      // 새 선수 모델은 몸 전체가 한 재질이다: 머리·몸 중 센 쪽만큼 살짝 붉어진다
      if (this.oppGlb) { const fl = Math.max(rig.flash.head + (this.bruise || 0) * 0.04, rig.flash.body) * 0.6; this.oppGlb.sk.material.emissive && this.oppGlb.sk.material.emissive.setRGB(fl * 0.5, fl * 0.06, fl * 0.04); }
      if (preOn) {
        this.pre.placeOpp(opp, tt, adt);
      } else if (this.koT >= 0) {
        this.koT += dt * (this.koT < 0.45 ? 0.5 : 1); // 쓰러지는 첫 순간은 느리게 보인다
        // 무릎이 먼저 풀리고(0.25초) 뒤로 쓰러져 바닥에서 한 번 튄다. 끝 무렵 천천히 일어난다.
        const T = this.koT, KO_LEN = 7.5;
        const kn = Math.min(1, T / 0.25), fall = Math.min(1, Math.max(0, (T - 0.12) / 0.6));
        const land = T > 0.72 ? Math.exp(-(T - 0.72) * 9) * Math.abs(Math.sin((T - 0.72) * 22)) * 0.12 : 0;
        const up = Math.min(1, Math.max(0, (T - (KO_LEN - 1.4)) / 1.2));
        opp.rotation.x = (-1.5 * fall * fall + land) * (1 - up);
        opp.position.y = (0.12 * fall - 0.22 * kn * (1 - fall)) * (1 - up);
        opp.position.z = oz - 0.12 * fall * (1 - up);
        if (this.koT > KO_LEN) {
          this.koT = -1; this.bruise = 0;
          this.combat.health = this.combat.maxHealth;
          this.roundKO();
          opp.rotation.x = 0;
          opp.position.y = 0;
          this.ui.health(1);
          this.ui.ko(false);
        }
      } else {
        opp.position.x = ft.x;
        opp.position.z = oz + (this.ai ? this.ai.lunge : 0); // 공격할 때 몸이 같이 들어온다
        opp.position.y = bob - ft.dip;
        opp.rotation.z = -ft.lean;
        // 항상 나를 바라본다
        const want = Math.atan2(this.camLocal.x - opp.position.x, Math.max(0.3, this.camLocal.z - opp.position.z));
        opp.rotation.y += (want - opp.rotation.y) * Math.min(1, adt * 5);
      }
      // 상대 가드 자세
      if (this.oppBones && !preOn) {
        const og = this.oppGuard, ob = this.oppBones;
        og.tick(adt, this.poseNow(), this.koT < 0 && this.calT < 0);
        const dzg = Math.min(1, (this.dazeT || 0) / 0.6); // 휘청이면 손이 풀려 내려온다
        og.knock = Math.max(0, (og.knock || 0) - adt * 3.2); // 얼굴을 맞으면 가드하던 손이 순간 벌어졌다 돌아온다
        const kn = og.knock * og.knock * (3 - 2 * og.knock);
        const ay = -0.5 * og.h + 0.3 * og.l + 0.22 * kn, fx = -0.25 * og.h - 0.3 * og.l + 0.3 * dzg + 0.08 * kn, fz = 0.08 * og.h + 0.5 * og.l, ax = 0.6 * og.l + 0.5 * dzg + 0.12 * kn, az = 0; // 내린 가드: 팔뚝을 명치 앞에 포갠다
        const q = this.poseTest; // 자세 시험용: [ax, ay, az, fx, fy, fz]
        if (q && q.length) { ob.armL.rotation.set(q[0], q[1], q[2]); ob.armR.rotation.set(q[0], -q[1], -q[2]); ob.foreL.rotation.set(q[3], q[4], q[5]); ob.foreR.rotation.set(q[3], -q[4], -q[5]); }
        else { ob.armL.rotation.set(ax, ay, az); ob.armR.rotation.set(ax, -ay, -az); ob.foreL.rotation.set(fx, 0, fz); ob.foreR.rotation.set(fx, 0, -fz); }
        // 공격하는 팔: 가드 자세 위에 예비 동작(당김) -> 뻗음 자세를 덮어쓴다
        if (!preOn && this.calT < 0) { if (!this.rd && this.roundsOn !== false) this.roundStart(); this.roundTick(adt); }
        this.aiTick(adt);
        { const ai = this.ai;
          if (ai.w > 0.01 && !(q && q.length) && ai.kind !== 'kick') {
            const WIND = { jab: [0.3, 0.1, -0.5, 0], cross: [0.5, 0.3, -0.9, 0], hook: [-0.35, 0.75, -0.5, 0], body: [0.55, 0.25, -0.8, 0] }[ai.kind];
            const HIT = { jab: [-0.45, -0.22, 1.0, 0], cross: [-0.45, -0.3, 1.05, 0], hook: [-0.5, -0.55, 0.1, 0], body: [-0.12, -0.28, 1.15, 0] }[ai.kind];
            const kk = ai.k * ai.k * (3 - 2 * ai.k), P = WIND.map((v, i) => v + (HIT[i] - v) * kk);
            const sg = ai.arm === 'L' ? 1 : -1, arm = ai.arm === 'L' ? ob.armL : ob.armR, fore = ai.arm === 'L' ? ob.foreL : ob.foreR, w = ai.w;
            arm.rotation.set(arm.rotation.x + (P[0] - arm.rotation.x) * w, arm.rotation.y + (sg * P[1] - arm.rotation.y) * w, arm.rotation.z * (1 - w));
            fore.rotation.set(fore.rotation.x + (P[2] - fore.rotation.x) * w, 0, fore.rotation.z * (1 - w));
          } }
        // 날아오는 주먹: 상대 어깨에서 내 얼굴(바디는 배) 앞까지 글러브와 팔뚝이 뻗어 온다. 뼈대 자세만으로는 화면 밖으로 사라져 맞는 순간이 안 보였다
        { const ai = this.ai, T = this.T;
          if (!this.inc) {
            const gm = new T.MeshPhysicalMaterial({ color: 0x1b46c4, roughness: 0.36, clearcoat: 0.55, clearcoatRoughness: 0.28 });
            const am = new T.MeshStandardMaterial({ color: 0xb98a6c, roughness: 0.7 });
            const g = new T.Group();
            { const ball = new T.Mesh(new T.SphereGeometry(1, 20, 14), gm); ball.scale.set(0.078, 0.07, 0.085); g.add(ball);
              const kn = new T.Mesh(new T.CapsuleGeometry(0.034, 0.085, 6, 12), gm); kn.rotation.z = Math.PI / 2; kn.position.set(0, 0.022, 0.05); g.add(kn);
              const th = new T.Mesh(new T.SphereGeometry(0.034, 12, 10), gm); th.position.set(0.062, -0.012, 0.025); g.add(th);
              const cuff = new T.Mesh(new T.CylinderGeometry(0.047, 0.052, 0.09, 16), new T.MeshStandardMaterial({ color: 0x0c1c4d, roughness: 0.6 })); cuff.rotation.x = Math.PI / 2; cuff.position.z = -0.1; g.add(cuff); }
            const a = new T.Mesh(new T.CylinderGeometry(0.036, 0.046, 1, 14), am);
            g.visible = a.visible = false; this.world.add(g, a);
            this.inc = { g, a, s: new T.Vector3(), p: new T.Vector3(), up: new T.Vector3(0, 1, 0), d: new T.Vector3() };
          }
          const I = this.inc, on = ai.kind !== 'kick' && ai.k > 0.04 && (ai.st === 'strike' || ai.st === 'recover') && this.koT < 0;
          I.g.visible = I.a.visible = on;
          if (on) {
            const sg = ai.arm === 'L' ? 1 : -1, cl = this.camLocal, kk = ai.k * ai.k * (3 - 2 * ai.k);
            const fy = opp.rotation.y, cs = Math.cos(fy), sn = Math.sin(fy);
            I.s.set(opp.position.x + sg * 0.2 * cs + 0.1 * sn, EYE - 0.2 + (rig.body ? 0 : 0), opp.position.z - sg * 0.2 * sn + 0.1 * cs);
            const body = ai.kind === 'body', hook = ai.kind === 'hook';
            const miss = ai.res === 'dodge' ? 0.3 * sg : 0, stop = ai.res === 'block' ? -0.1 : 0;
            const tx = cl.x + (hook ? -sg * 0.03 : sg * 0.035) + miss, ty = cl.y + (body ? -0.42 : -0.03), tz = cl.z - (body ? 0.3 : 0.24) + stop;
            const arc = Math.sin(Math.PI * Math.min(1, kk)) * (hook ? 0.34 : 0);
            I.p.set(I.s.x + (tx - I.s.x) * kk + sg * arc, I.s.y + (ty - I.s.y) * kk + (body ? -0.12 * Math.sin(Math.PI * kk) : 0), I.s.z + (tz - I.s.z) * kk);
            I.g.position.copy(I.p); I.g.lookAt(this.world.localToWorld(I.d.set(2 * I.p.x - I.s.x, 2 * I.p.y - I.s.y, 2 * I.p.z - I.s.z)));
            I.d.subVectors(I.p, I.s); const len = Math.max(0.05, I.d.length() - 0.06);
            I.a.position.copy(I.s).addScaledVector(I.d, 0.5 * len / (len + 0.06)); I.a.scale.set(1, len, 1);
            I.a.quaternion.setFromUnitVectors(I.up, I.d.normalize());
          }
        }
      }
      // 숨쉬기: 가슴이 부풀었다 꺼지고 어깨가 살짝 오르내린다 (맞은 직후에는 숨이 가빠진다)
      this.breath = (this.breath || 0) + adt * (1.5 + 2.2 * (this.hurt || 0) + Math.min(2.5, (Math.abs(rig.body.vx) + Math.abs(rig.body.vy)) * 2));
      const br = Math.sin(this.breath);
      this.oppUpper.scale.set(1 + 0.006 * br, 1 + 0.004 * br, 1 + 0.022 * br);
      const fo = rig.fold || (rig.fold = { x: 0, v: 0 });
      fo.v += (-38 * fo.x - 7.5 * fo.v) * adt; fo.x += fo.v * adt;
      // 공격할 때 어깨가 돈다: 예비 동작에서 치는 쪽 어깨를 뒤로 뺐다가(이게 보이면 막거나 피할 때), 칠 때 앞으로 던진다
      const tw = this.ai ? (this.ai.arm === 'L' ? 1 : -1) * this.ai.w * (0.3 - 0.75 * this.ai.k) * (this.ai.kind === 'jab' ? 0.5 : 1) : 0;
      this.twS = (this.twS || 0) + (tw - (this.twS || 0)) * Math.min(1, adt * 25);
      this.oppUpper.rotation.set(-rig.body.y * 0.45 - 0.006 * br + fo.x * 0.55, this.twS, -rig.body.x * 0.35);
      // 눈은 내 얼굴(카메라)을 따라온다
      if (this.oppEyes) {
        const cl = this.camLocal;
        const ex = Math.max(-0.35, Math.min(0.35, Math.atan2(cl.x - opp.position.x, Math.max(0.3, cl.z - opp.position.z)) - opp.rotation.y - this.oppHead.rotation.y));
        const ey = Math.max(-0.25, Math.min(0.25, Math.atan2(cl.y - 1.6, Math.max(0.3, cl.z - opp.position.z))));
        for (const e of this.oppEyes) { e.rotation.y += (ex - e.rotation.y) * Math.min(1, dt * 10); e.rotation.x += (e.userData.baseX - ey - e.rotation.x) * Math.min(1, dt * 10); }
      }
      this.oppHead.rotation.set(-rig.head.y * 1.0 + fo.x * 0.35, rig.head.x * 1.1, -rig.head.x * 0.6);
      this.oppHead.position.x = rig.head.x * 0.1;
      // 머리는 가만히 있지 않고 조금씩 움직인다 (맞히기 쉬운 고정 표적이 되지 않게, 그러나 과하지 않게)
      // 체력이 3분의 1 아래로 떨어지면 계속 비틀거린다 (다리가 풀리고 고개가 처진다)
      const hurt = this.koT >= 0 ? 0 : Math.max(0, Math.min(1, (0.36 - this.combat.health / this.combat.maxHealth) / 0.2));
      this.hurt = hurt;
      const dz2 = Math.max(hurt * 0.45, Math.min(1, (this.dazeT || 0) / 0.8)); // 휘청임: 상체와 고개가 크게 흔들린다
      const hsx = this.koT >= 0 ? 0 : Math.sin(tt * 1.3) * 0.02 + Math.sin(tt * 0.47 + 1) * 0.025 + dz2 * Math.sin(tt * 3.1) * 0.07;
      this.oppHead.rotation.x += dz2 * (0.22 + 0.08 * Math.sin(tt * 2.3));
      this.oppHead.rotation.z += dz2 * 0.18 * Math.sin(tt * 2.7);
      this.oppUpper.rotation.z += -hsx * 0.9;
      this.combat.offset = { x: opp.position.x + this.world.position.x + hsx * 0.5, y: this.koT >= 0 ? 0 : bob - ft.dip, z: -ft.z };
      // 땀방울
      const dr = this.drops;
      for (let i = 0; i < dr.n; i++) {
        if (dr.life[i] <= 0) continue;
        dr.life[i] -= dt;
        dr.vel[i * 3 + 1] -= 9.8 * dt;
        dr.pos[i * 3] += dr.vel[i * 3] * dt; dr.pos[i * 3 + 1] += dr.vel[i * 3 + 1] * dt; dr.pos[i * 3 + 2] += dr.vel[i * 3 + 2] * dt;
        if (dr.life[i] <= 0) dr.pos[i * 3 + 1] = -99;
      }
      dr.pts.geometry.attributes.position.needsUpdate = true;

      for (const s of this.sparks) {
        if (s.t >= 1) { s.m.visible = false; continue; }
        s.t += dt * 5;
        s.m.scale.setScalar(1 + s.t * 3);
        s.m.material.opacity = Math.max(0, 1 - s.t);
        s.m.quaternion.copy(cam.quaternion);
      }
      if (this.pre && !preOn) this.pre.referee(dt, tt);
      this.arena.update(tt, this.opp ? this.opp.position : null);
      if (this.noDraw) return;
      this.armGlbTick();
      if (this.punchOn !== false) this.cropLegTick();
      if (this.oppGlb) this.oppGlbTick();
      if (this.composer && this.high) this.composer.render();
      else this.renderer.render(this.scene, cam);
    }
  }

  root.FightGame = FightGame;
})(window);
