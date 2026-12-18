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

    buildOpponent() {
      const T = this.T;
      this.tmpV = new T.Vector3();
      const SKIN = 0xb9805f;
      const skinMat = () => new T.MeshPhysicalMaterial({ color: SKIN, roughness: 0.52, clearcoat: 0.22, clearcoatRoughness: 0.45 });
      const skin = skinMat();
      const headMat = skinMat();
      const dark = new T.MeshStandardMaterial({ color: 0x141210, roughness: 0.85 });
      const glove = new T.MeshPhysicalMaterial({ color: 0x1f4fbf, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3 });
      const wrap = new T.MeshStandardMaterial({ color: 0x0f1116, roughness: 0.7 });
      const opp = (this.opp = new T.Group());
      opp.position.set(0, 0, -this.combat.oppDist);
      this.scene.add(opp);
      const V = (x, y, z) => new T.Vector3(x, y, z);
      const add = (parent, mesh) => { parent.add(mesh); return mesh; };
      const sphere = (r, mat) => new T.Mesh(new T.SphereGeometry(r, 28, 20), mat);
      const up = V(0, 1, 0);
      // a에서 b로 가늘어지는 팔다리 마디, 양끝은 둥글게
      const seg = (parent, a, b, ra, rb, mat) => {
        const m = add(parent, new T.Mesh(new T.CylinderGeometry(rb, ra, 1, 20), mat));
        m.userData.up = up;
        this.setLimb(m, a, b);
        add(parent, sphere(ra, mat)).position.copy(a);
        add(parent, sphere(rb, mat)).position.copy(b);
        return m;
      };
      const blob = (parent, p, r, sx, sy, sz, mat) => { const m = add(parent, sphere(r, mat)); m.position.copy(p); m.scale.set(sx, sy, sz); return m; };
      const canvasTex = (w, h, draw) => {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        draw(c.getContext('2d'), w, h);
        const t = new T.CanvasTexture(c);
        t.colorSpace = T.SRGBColorSpace;
        return t;
      };

      // ----- 하체: 왼발을 앞에 둔 자세 -----
      const lower = (this.oppLower = add(opp, new T.Group()));
      const legs = [
        { sx: 1, hip: V(0.1, 0.92, 0.0), knee: V(0.15, 0.5, 0.17), ankle: V(0.16, 0.08, 0.1), yaw: 0.15 },   // 앞다리(왼쪽)
        { sx: -1, hip: V(-0.1, 0.92, 0.0), knee: V(-0.17, 0.5, -0.02), ankle: V(-0.2, 0.08, -0.2), yaw: -0.6 } // 뒷다리
      ];
      const shortsTex = canvasTex(512, 128, (g, w, h) => {
        g.fillStyle = '#0d0e12'; g.fillRect(0, 0, w, h);
        g.fillStyle = '#1f4fbf'; g.fillRect(0, 0, w, 20);
        g.fillStyle = '#f4f5f7'; g.font = '900 15px "Arial Black", Arial, sans-serif'; g.textAlign = 'center';
        for (let i = 0; i < 4; i++) g.fillText('PFC', 64 + i * 128, 15);
        g.fillStyle = '#1f4fbf'; g.fillRect(0, h - 8, w, 8);
      });
      const shortsMat = new T.MeshStandardMaterial({ map: shortsTex, roughness: 0.85 });
      const shortsPlain = new T.MeshStandardMaterial({ color: 0x0d0e12, roughness: 0.85 });
      for (const L of legs) {
        seg(lower, L.hip, L.knee, 0.092, 0.06, skin);
        seg(lower, L.knee, L.ankle, 0.058, 0.04, skin);
        const calf = L.knee.clone().lerp(L.ankle, 0.3); calf.z -= 0.022;
        blob(lower, calf, 0.058, 0.95, 1.7, 1.05, skin);
        const foot = blob(lower, V(L.ankle.x + Math.sin(L.yaw) * 0.07, 0.04, L.ankle.z + Math.cos(L.yaw) * 0.07), 0.05, 0.95, 0.72, 2.5, skin);
        foot.rotation.y = L.yaw;
        // 반바지 가랑이
        const mid = L.hip.clone().lerp(L.knee, 0.62);
        const leg = add(lower, new T.Mesh(new T.CylinderGeometry(0.1, 0.108, 1, 20, 1, false), shortsPlain));
        leg.userData.up = up;
        this.setLimb(leg, mid, L.hip.clone().add(V(0, 0.04, 0)));
      }
      const hips = add(lower, new T.Mesh(new T.CylinderGeometry(0.168, 0.185, 0.24, 28), shortsMat));
      hips.position.set(0, 0.96, 0);
      hips.scale.z = 0.72;

      // ----- 상체 (맞으면 꺾인다): 골반 높이가 회전축 -----
      const upper = (this.oppUpper = add(opp, new T.Group()));
      upper.position.y = 1.0;
      const pose = add(upper, new T.Group()); // 몸을 살짝 틀어 선 자세
      pose.rotation.y = -0.28;
      pose.rotation.x = 0.1;
      const torsoTex = canvasTex(512, 512, (g, w, h) => {
        g.fillStyle = '#b9805f'; g.fillRect(0, 0, w, h);
        const soft = (fn, color, blur) => { g.save(); g.shadowColor = color; g.shadowBlur = blur; g.shadowOffsetX = 2000; g.translate(-2000, 0); g.fillStyle = g.strokeStyle = '#000'; fn(); g.restore(); };
        const dk = 'rgba(70,34,20,0.55)', lt = 'rgba(255,226,200,0.35)';
        const cx = w / 2;
        // 옆구리와 등은 어둡게
        const sg = g.createLinearGradient(0, 0, w, 0);
        sg.addColorStop(0, 'rgba(60,30,18,0.38)'); sg.addColorStop(0.3, 'rgba(60,30,18,0.2)'); sg.addColorStop(0.5, 'rgba(0,0,0,0)');
        sg.addColorStop(0.7, 'rgba(60,30,18,0.2)'); sg.addColorStop(1, 'rgba(60,30,18,0.38)');
        g.fillStyle = sg; g.fillRect(0, 0, w, h);
        // 아래가 v=0 이므로 y는 위에서부터: 가슴은 위쪽
        const Y = (v) => h * (1 - v);
        // 가슴 밑선과 가운데 골
        soft(() => { g.lineWidth = 7; for (const s of [-1, 1]) { g.beginPath(); g.ellipse(cx + s * 44, Y(0.74), 40, 34, 0, s > 0 ? 0.15 : 0.5, s > 0 ? Math.PI - 0.5 : Math.PI - 0.15); g.stroke(); } }, dk, 9);
        soft(() => { g.fillRect(cx - 2, Y(0.86), 4, Y(0.1) - Y(0.86)); }, dk, 8);
        // 복근 가로선
        soft(() => { g.lineWidth = 4; for (const v of [0.5, 0.38, 0.26]) { g.beginPath(); g.moveTo(cx - 40, Y(v) - 3); g.quadraticCurveTo(cx, Y(v) + 5, cx + 40, Y(v) - 3); g.stroke(); } }, dk, 7);
        // 복근 바깥선과 갈비 아래
        soft(() => { g.lineWidth = 4; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(cx + s * 46, Y(0.6)); g.quadraticCurveTo(cx + s * 52, Y(0.35), cx + s * 34, Y(0.08)); g.stroke(); } }, 'rgba(70,34,20,0.4)', 9);
        // 밝은 볼륨
        soft(() => { for (const s of [-1, 1]) { g.beginPath(); g.ellipse(cx + s * 44, Y(0.8), 26, 16, 0, 0, 6.3); g.fill(); for (const v of [0.56, 0.44, 0.32]) { g.beginPath(); g.ellipse(cx + s * 21, Y(v), 12, 9, 0, 0, 6.3); g.fill(); } } }, lt, 14);
        // 쇄골
        soft(() => { g.lineWidth = 4; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(cx + s * 8, Y(0.93)); g.quadraticCurveTo(cx + s * 50, Y(0.955), cx + s * 92, Y(0.94)); g.stroke(); } }, dk, 6);
        // 배꼽, 젖꼭지
        g.fillStyle = 'rgba(60,28,18,0.7)'; g.beginPath(); g.ellipse(cx, Y(0.17), 3, 4.5, 0, 0, 6.3); g.fill();
        g.fillStyle = 'rgba(120,62,48,0.75)'; for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * 50, Y(0.725), 4, 0, 6.3); g.fill(); }
      });
      const bodyMat = skinMat();
      bodyMat.map = torsoTex;
      bodyMat.color.set(0xffffff);
      const prof = [[0.132, 0], [0.136, 0.06], [0.146, 0.15], [0.166, 0.26], [0.19, 0.36], [0.196, 0.42], [0.17, 0.475], [0.1, 0.51], [0.06, 0.53]].map((p) => new T.Vector2(p[0], p[1]));
      const torso = add(pose, new T.Mesh(new T.LatheGeometry(prof, 40, Math.PI, Math.PI * 2), bodyMat));
      torso.scale.z = 0.66;
      this.oppTorso = torso;
      // 가슴 근육, 승모근
      const chest = [];
      for (const sx of [-1, 1]) {
        chest.push(blob(pose, V(sx * 0.085, 0.365, 0.075), 0.1, 1, 0.72, 0.5, skin));
        blob(pose, V(sx * 0.1, 0.5, -0.02), 0.075, 1.5, 0.6, 0.8, skin).rotation.z = -sx * 0.5;
      }
      const neck = add(pose, new T.Mesh(new T.CylinderGeometry(0.058, 0.07, 0.13, 18), skin));
      neck.position.set(0, 0.55, 0.005);

      // 머리
      const head = (this.oppHead = add(upper, new T.Group()));
      head.position.set(0, 0.6, 0.04);
      const tilt = add(head, new T.Group());
      tilt.rotation.x = 0.16; // 턱을 당긴다
      const skull = blob(tilt, V(0, 0.03, -0.005), 0.1, 0.92, 1.08, 1.06, headMat);
      this.oppSkull = skull;
      blob(tilt, V(0, -0.045, 0.02), 0.078, 0.95, 0.9, 1.0, headMat); // 턱
      blob(tilt, V(0, -0.012, 0.1), 0.013, 0.95, 1.7, 0.9, headMat); // 코
      for (const sx of [-1, 1]) {
        blob(tilt, V(sx * 0.093, 0.005, -0.01), 0.026, 0.4, 1.1, 0.75, headMat); // 귀
        const eye = blob(tilt, V(sx * 0.036, 0.012, 0.089), 0.0125, 1.25, 0.7, 0.6, new T.MeshStandardMaterial({ color: 0xe9e4dc, roughness: 0.3 }));
        blob(tilt, V(sx * 0.036, 0.012, 0.096), 0.0065, 1, 1, 0.5, dark);
        const brow = add(tilt, new T.Mesh(new T.BoxGeometry(0.042, 0.009, 0.012), dark));
        brow.position.set(sx * 0.038, 0.03, 0.094);
        brow.rotation.z = -sx * 0.22;
        void eye;
      }
      const mouth = add(tilt, new T.Mesh(new T.BoxGeometry(0.04, 0.005, 0.01), new T.MeshStandardMaterial({ color: 0x5a2a22, roughness: 0.6 })));
      mouth.position.set(0, -0.062, 0.088);
      // 짧게 깎은 머리와 수염 자국
      const hairGeo = new T.SphereGeometry(0.102, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.4);
      const hair = add(tilt, new T.Mesh(hairGeo, new T.MeshStandardMaterial({ color: 0x1a1613, roughness: 0.95 })));
      hair.position.set(0, 0.034, -0.012);
      hair.scale.set(0.94, 1.08, 1.08);
      hair.rotation.x = -0.2;
      const beard = add(tilt, new T.Mesh(new T.SphereGeometry(0.08, 24, 12, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45),
        new T.MeshStandardMaterial({ color: 0x2a211c, roughness: 0.95, transparent: true, opacity: 0.45 })));
      beard.position.set(0, -0.045, 0.02);
      beard.scale.set(0.96, 0.92, 1.01);

      // 가드 올린 팔
      for (const sx of [-1, 1]) {
        const lead = sx > 0;
        const sh = V(sx * 0.2, 0.43, 0), el = V(sx * 0.235, 0.17, lead ? 0.15 : 0.1), wr = V(sx * (lead ? 0.1 : 0.085), lead ? 0.44 : 0.47, lead ? 0.3 : 0.2);
        blob(pose, sh, 0.078, 1, 1.05, 1, skin); // 어깨
        seg(pose, sh, el, 0.058, 0.045, skin);
        blob(pose, sh.clone().lerp(el, 0.45).add(V(0, 0, 0.012)), 0.056, 1, 1.7, 1.05, skin); // 이두
        seg(pose, el, wr, 0.047, 0.034, skin);
        const dir = wr.clone().sub(el).normalize();
        const cuff = add(pose, new T.Mesh(new T.CylinderGeometry(0.04, 0.04, 0.06, 16), wrap));
        cuff.userData.up = up;
        this.setLimb(cuff, wr.clone().addScaledVector(dir, -0.03), wr.clone().addScaledVector(dir, 0.03));
        cuff.scale.x = cuff.scale.z = 1;
        const fist = add(pose, new T.Group());
        fist.position.copy(wr).addScaledVector(dir, 0.075);
        fist.quaternion.setFromUnitVectors(up, dir);
        blob(fist, V(0, 0, 0), 0.052, 1.05, 1.0, 0.95, skin); // 주먹
        blob(fist, V(0, 0.022, 0.012), 0.05, 1.12, 0.75, 0.95, glove); // 너클 패드
        blob(fist, V(0, -0.02, 0.0), 0.05, 1.08, 0.7, 1.0, glove); // 손등 패드
        blob(fist, V(-sx * 0.045, -0.005, 0.02), 0.02, 1, 1.6, 1, skin); // 엄지
      }
      opp.traverse((m) => { if (m.isMesh && !m.material.transparent) { m.castShadow = true; m.receiveShadow = true; } });
      this.flashMats = { head: headMat, body: bodyMat };
      this.rig = { head: { x: 0, y: 0, vx: 0, vy: 0 }, body: { x: 0, y: 0, vx: 0, vy: 0 }, flash: { head: 0, body: 0 } };
      void chest; void neck;
    }

    buildPlayer() {
      const T = this.T;
      const glove = new T.MeshPhysicalMaterial({ color: 0xb8231a, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3 });
      const skin = new T.MeshPhysicalMaterial({ color: 0xc99672, roughness: 0.55, clearcoat: 0.2, clearcoatRoughness: 0.45 });
      this.me = {};
      for (const key of ['leftHand', 'rightHand', 'leftFoot', 'rightFoot']) {
        const arm = key.endsWith('Hand');
        const end = new T.Mesh(arm ? new T.SphereGeometry(0.07, 20, 14) : new T.BoxGeometry(0.1, 0.08, 0.25), arm ? glove : skin);
        if (arm) end.scale.set(1, 1.1, 1.25);
        const seg = this.limb(arm ? 0.04 : 0.055, skin); // 아래팔 / 정강이
        const seg2 = this.limb(arm ? 0.05 : 0.075, skin); // 위팔 / 허벅지
        const joint = new T.Mesh(new T.SphereGeometry(arm ? 0.047 : 0.065, 14, 10), skin); // 팔꿈치 / 무릎
        end.castShadow = seg.castShadow = seg2.castShadow = joint.castShadow = true;
        end.visible = seg.visible = seg2.visible = joint.visible = false;
        this.scene.add(end, seg, seg2, joint);
        this.me[key] = { end, seg, seg2, joint, pos: new T.Vector3(), mid: new T.Vector3(), root: new T.Vector3(), has: false };
        if (arm) this.me[key].hand = this.buildHand(skin, glove);
      }
      const ring = new T.RingGeometry(0.05, 0.075, 24);
      for (let i = 0; i < 6; i++) {
        const m = new T.Mesh(ring, new T.MeshBasicMaterial({ color: 0xfff1a8, transparent: true, opacity: 0, side: T.DoubleSide, depthTest: false }));
        m.visible = false;
        this.scene.add(m);
        this.sparks.push({ m, t: 1 });
      }
    }

    // 손가락이 움직이는 손: 관절 21개와 그 사이의 뼈, 너클 위의 오픈핑거 글러브 패드
    buildHand(skin, glove) {
      const T = this.T;
      const g = new T.Group();
      g.visible = false;
      this.scene.add(g);
      const joints = [];
      const jg = new T.SphereGeometry(1, 10, 8);
      for (let i = 0; i < 21; i++) {
        const pad = i === 5 || i === 9 || i === 13 || i === 17;
        const m = new T.Mesh(jg, pad ? glove : skin);
        m.scale.setScalar(pad ? 0.021 : i === 0 ? 0.022 : 0.0125);
        g.add(m);
        joints.push(m);
      }
      const bones = [];
      const add = (a, b, r, mat) => { const m = this.limb(r, mat); g.add(m); bones.push({ a, b, m }); };
      for (const [a, b] of root.HAND_BONES || []) add(a, b, 0.0115, skin);
      for (const [a, b] of [[0, 9], [0, 13], [0, 5]]) add(a, b, 0.017, skin); // 손바닥을 채운다
      for (const [a, b] of [[5, 9], [9, 13], [13, 17]]) add(a, b, 0.02, glove); // 글러브 패드
      return { g, joints, bones, pts: joints.map(() => new T.Vector3()) };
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
      this.mapper.assist = a;
      this.combat.assist = a;
    }
    setOppDist(d) {
      this.combat.oppDist = d;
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
        this.ui.move(`${SIDE[e.side]}${e.type.endsWith('kick') ? '발' : '손'} ${root.MoveDetector.LABELS[e.type]}`);
      }
      this.ui.states(r.state);
      const o = this.mapper.update(lm, world, t, hands);
      if (!o) return;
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
      const vx = lp ? lp.vel.x : 0, vy = lp ? lp.vel.y : 0;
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
      cam.position.x += (hx - cam.position.x) * follow;
      cam.position.y += (EYE + hy - cam.position.y) * follow;
      // 시점은 눈보다 조금 뒤에 둔다: 얼굴 가까이 올린 글러브가 화면을 다 가리지 않게
      cam.position.z += (hz + CAM_BACK - cam.position.z) * follow;
      this.shake *= Math.exp(-dt * 14);
      // 고개를 돌리거나 기울이면 시점도 같이 움직인다 (화면을 계속 봐야 하므로 실제보다 조금 크게)
      const hr = (o && o.headRot) || { yaw: 0, pitch: 0, roll: 0 };
      const rot = this.camRot;
      rot.yaw += (hr.yaw * 1.4 - rot.yaw) * follow;
      rot.pitch += (hr.pitch * 1.4 - rot.pitch) * follow;
      rot.roll += (hr.roll * 0.8 - rot.roll) * follow;
      cam.rotation.set(-rot.pitch + (Math.random() - 0.5) * this.shake, rot.yaw + (Math.random() - 0.5) * this.shake, rot.roll - cam.position.x * 0.25);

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
        this.setLimb(m.seg2, m.root, m.mid);
        m.joint.position.copy(m.mid);
        m.end.position.copy(m.pos);
        this.setLimb(m.seg, m.mid, m.pos);
        m.end.quaternion.copy(m.seg.quaternion);
        if (!l.arm) m.end.rotateX(Math.PI / 2);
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
      this.oppUpper.rotation.set(-rig.body.y * 0.25, 0, -rig.body.x * 0.22);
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
