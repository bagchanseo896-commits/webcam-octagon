// 경기 전 체험: 라커룸 몸풀기(코치 미트) → 입장 통로 → 워크아웃 → 케이지 입장 → 선수 소개 → 글러브 터치 → 파이트
// 내 몸은 늘 제자리(카메라 원점)에 있고, 주변 세상이 움직인다: 경기장(game.world)을 옮겨서 걸어 들어가는 것처럼 보이게 한다.
// 경기장 좌표(game.world 안): 경기 때 내 자리가 원점, 상대는 -z 쪽, 케이지 중심은 z = -0.6.
(function (root) {
  'use strict';
  const EYE = 1.62;
  const STAGE_H = 1.2;

  function canvasTex(T, w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }
  function rnd(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
  const ease = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));
  const lerp = (a, b, k) => a + (b - a) * k;

  // ---------- 질감 ----------
  function concrete(T, tint, seed, blocks) {
    return canvasTex(T, 512, 512, (g, w, h) => {
      const r = rnd(seed);
      g.fillStyle = tint; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 9000; i++) { const v = r(); g.fillStyle = `rgba(${v < 0.5 ? '0,0,0' : '255,255,255'},${0.02 + r() * 0.04})`; g.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 3); }
      if (blocks) {
        g.strokeStyle = 'rgba(0,0,0,0.22)'; g.lineWidth = 3;
        for (let y = 0; y <= h; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
        for (let y = 0; y < h; y += 64) for (let x = (y / 64) % 2 ? 64 : 0; x <= w; x += 128) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 64); g.stroke(); }
      }
      // 아래쪽 때 (바닥과 만나는 곳이 어둡다)
      const gr = g.createLinearGradient(0, h * 0.75, 0, h); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.25)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    });
  }
  function rubber(T) {
    return canvasTex(T, 512, 512, (g, w, h) => {
      const r = rnd(7);
      g.fillStyle = '#1b1c1f'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 14000; i++) { const c = r() < 0.07 ? '#4a4d55' : r() < 0.5 ? '#26272b' : '#131416'; g.fillStyle = c; g.fillRect(r() * w, r() * h, 2, 2); }
      g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2);
    });
  }
  function lockerTex(T) {
    return canvasTex(T, 256, 512, (g, w, h) => {
      g.fillStyle = '#3c4654'; g.fillRect(0, 0, w, h);
      const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, 'rgba(255,255,255,0.08)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.25)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#1d232b'; g.lineWidth = 6; g.strokeRect(3, 3, w - 6, h - 6);
      g.fillStyle = '#1d232b';
      for (let i = 0; i < 6; i++) g.fillRect(w * 0.25, 40 + i * 14, w * 0.5, 6); // 환기구
      for (let i = 0; i < 6; i++) g.fillRect(w * 0.25, h - 120 + i * 14, w * 0.5, 6);
      g.fillStyle = '#9aa3ad'; g.fillRect(w * 0.78, h * 0.45, 14, 60); // 손잡이
      g.fillStyle = '#d8d8d0'; g.fillRect(w * 0.3, 130, w * 0.4, 36);
      g.fillStyle = '#222'; g.font = 'bold 22px sans-serif'; g.textAlign = 'center'; g.fillText('PFC', w / 2, 156);
    });
  }
  function signTex(T, lines, bg, fg, w, h) {
    return canvasTex(T, w || 1024, h || 256, (g, W, H) => {
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
      lines.forEach((l, i) => { g.font = `${l.bold ? 'bold ' : ''}${l.size}px sans-serif`; g.fillText(l.text, W / 2, H * ((i + 1) / (lines.length + 1))); });
    });
  }
  function padFace(T) {
    return canvasTex(T, 256, 256, (g, w, h) => {
      g.fillStyle = '#111215'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#c4231b'; g.beginPath(); g.arc(w / 2, h / 2, w * 0.3, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#eee'; g.lineWidth = 8; g.beginPath(); g.arc(w / 2, h / 2, w * 0.3, 0, Math.PI * 2); g.stroke();
      g.fillStyle = '#fff'; g.font = 'bold 40px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('PFC', w / 2, h / 2);
    });
  }

  // 팔을 팔 뼈에 붙인다: 원래 몸은 엉덩이·척추·머리 뼈에만 붙어 있어 팔을 움직일 수 없다.
  // 어깨-팔꿈치-손목 선분에 가까운 정점을 위팔/아래팔 뼈에, 글러브 정점은 아래팔 뼈에 붙인다.
  function reskinArms(geo, bonesData) {
    const pos = geo.attributes.position, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
    if (!pos || !si || !sw || geo.userData.armSkinned) return;
    geo.userData.armSkinned = true;
    const B = (n) => { const i = bonesData.findIndex((b) => b.name === n); return { i, p: bonesData[i].pos }; };
    const glove = new Uint8Array(pos.count);
    const idx = geo.index;
    const gg = geo.groups.filter((g) => g.materialIndex === 2);
    for (const g of gg) for (let k = g.start; k < g.start + g.count; k++) glove[idx ? idx.getX(k) : k] = 1;
    const segD = (p, a, b) => {
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
      const t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2])));
      return [Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t), t];
    };
    for (const [arm, fore, sg] of [['armL', 'foreL', 1], ['armR', 'foreR', -1]]) {
      const A = B(arm), F = B(fore);
      // 손목: 이쪽 글러브 정점의 가운데
      let c = [0, 0, 0], n = 0;
      for (let v = 0; v < pos.count; v++) if (glove[v] && pos.getX(v) * sg > 0) { c[0] += pos.getX(v); c[1] += pos.getY(v); c[2] += pos.getZ(v); n++; }
      if (!n) continue;
      const W = [c[0] / n, c[1] / n, c[2] / n];
      for (let v = 0; v < pos.count; v++) {
        const p = [pos.getX(v), pos.getY(v), pos.getZ(v)];
        if (p[0] * sg < 0.05) continue;
        let bone = -1;
        if (glove[v]) bone = F.i;
        else {
          const [df, tf] = segD(p, F.p, W), [da, ta] = segD(p, A.p, F.p);
          if (df < 0.085 && tf > 0.02) bone = F.i;
          else if (da < 0.09 && p[0] * sg > 0.13 + 0.06 * (1 - ta)) bone = A.i;
        }
        if (bone < 0) continue;
        si.setXYZW(v, bone, 0, 0, 0); sw.setXYZW(v, 1, 0, 0, 0);
      }
    }
    si.needsUpdate = sw.needsUpdate = true;
  }

  class PreFight {
    constructor(game) {
      this.g = game;
      const T = (this.T = game.T);
      this.phase = null;
      this.t = 0;
      this.say = [];
      // 상대도 팔을 움직일 수 있게 (글러브 터치)
      game.opp.traverse((m) => { if (m.isSkinnedMesh && m.geometry.groups.some((gr) => gr.materialIndex === 2)) reskinArms(m.geometry, root.FIGHTER_DATA.bones); });
      this.buildLocker();
      this.buildTunnel();
      this.buildArenaExtras();
      this.buildOverlay();
      this.locker.visible = this.tunnel.visible = false;
      this.up = new T.Vector3(0, 1, 0);
      this.tmp = new T.Vector3();
    }

    // ---------- 사람 (코치·심판): 상대 선수와 같은 몸에 옷만 다르게 입힌다 ----------
    person(opts) {
      const T = this.T, game = this.g, D = root.FIGHTER_DATA;
      const grp = new T.Group();
      const bones = D.bones.map((b) => { const o = new T.Bone(); o.name = b.name; return o; });
      D.bones.forEach((b, i) => {
        const p = b.parent < 0 ? [0, 0, 0] : D.bones[b.parent].pos;
        bones[i].position.set(b.pos[0] - p[0], b.pos[1] - p[1], b.pos[2] - p[2]);
        if (b.parent < 0) grp.add(bones[i]); else bones[b.parent].add(bones[i]);
      });
      grp.updateMatrixWorld(true);
      const skeleton = new T.Skeleton(bones);
      const byName = (n) => bones[D.bones.findIndex((b) => b.name === n)];
      const skinTex = game.texture(D.skinTex);
      const skin = new T.MeshPhysicalMaterial({ map: skinTex, color: skinTex ? new T.Color(opts.skinTone || 0.78, 0.66, 0.58) : new T.Color(1, 1, 1), vertexColors: true, roughness: 0.55, clearcoat: 0.15 });
      const shirt = new T.MeshStandardMaterial({ color: opts.shirt, roughness: 0.85 });
      const pants = new T.MeshStandardMaterial({ color: opts.pants || opts.shirt, roughness: 0.85 });
      const hands = opts.hands === 'skin' ? new T.MeshStandardMaterial({ color: 0xb08068, roughness: 0.6 }) : new T.MeshStandardMaterial({ color: opts.hands, roughness: 0.5 });
      for (const part of D.parts) {
        const g = game.partGeometry(part);
        const mats = part.name === 'head' ? [skin] : [shirt, pants, hands];
        if (part.name !== 'head') reskinArms(g, D.bones);
        const mesh = new T.SkinnedMesh(g, part.groups.map((gr) => mats[gr.mat]));
        mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
        grp.add(mesh); mesh.updateMatrixWorld(true); mesh.bind(skeleton);
      }
      for (const ex of D.extras || []) {
        if (ex.tex === 'hair' && !opts.hair) continue;
        const g = game.partGeometry(ex.part);
        const m = new T.MeshStandardMaterial({ map: game.texture(ex.tex), alphaTest: ex.alphaTest, side: ex.double ? T.DoubleSide : T.FrontSide, roughness: ex.rough, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const mesh = new T.SkinnedMesh(g, m);
        mesh.frustumCulled = false;
        grp.add(mesh); mesh.updateMatrixWorld(true); mesh.bind(skeleton);
      }
      // 몸은 선수 체형(근육질)으로 만들어져 있다: 심판·코치는 어깨와 몸통 폭을 줄여 보통 체형으로 보이게 한다
      const sc = opts.scale || 1, slim = opts.slim || 1;
      grp.scale.set(sc * slim, sc, sc * (slim < 1 ? slim * 0.96 : 1));
      return { g: grp, bone: byName };
    }

    // ---------- 라커룸 ----------
    buildLocker() {
      const T = this.T, L = (this.locker = new T.Group());
      this.g.scene.add(L);
      const W = 6.4, Dp = 8, H = 3.0, z0 = 2.6; // 방: x -3.2~3.2, z 2.6 ~ -5.4
      const floorT = rubber(T); floorT.wrapS = floorT.wrapT = T.RepeatWrapping; floorT.repeat.set(4, 5);
      const floor = new T.Mesh(new T.PlaneGeometry(W, Dp), new T.MeshStandardMaterial({ map: floorT, roughness: 0.9 }));
      floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, z0 - Dp / 2); floor.receiveShadow = true; L.add(floor);
      const wallT = concrete(T, '#8f938d', 3, true); wallT.wrapS = wallT.wrapT = T.RepeatWrapping; wallT.repeat.set(3, 1.4);
      const wallM = new T.MeshStandardMaterial({ map: wallT, roughness: 0.95 });
      const wall = (w, x, z, ry) => { const m = new T.Mesh(new T.PlaneGeometry(w, H), wallM); m.position.set(x, H / 2, z); m.rotation.y = ry; m.receiveShadow = true; L.add(m); return m; };
      wall(W, 0, z0 - Dp, 0); wall(W, 0, z0, Math.PI); wall(Dp, -W / 2, z0 - Dp / 2, Math.PI / 2); wall(Dp, W / 2, z0 - Dp / 2, -Math.PI / 2);
      const ceil = new T.Mesh(new T.PlaneGeometry(W, Dp), new T.MeshStandardMaterial({ color: 0x8d8f8c, roughness: 1 }));
      ceil.rotation.x = Math.PI / 2; ceil.position.set(0, H, z0 - Dp / 2); L.add(ceil);
      // 띠 페인트와 리그 이름
      const stripe = new T.Mesh(new T.PlaneGeometry(W, 0.14), new T.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.7 }));
      stripe.position.set(0, 1.25, z0 - Dp + 0.01); L.add(stripe);
      const logo = new T.Mesh(new T.PlaneGeometry(2.6, 0.65), new T.MeshStandardMaterial({ map: signTex(T, [{ text: 'PFC FIGHT NIGHT', size: 120, bold: true }], 'rgba(0,0,0,0)', '#1a1a1a'), transparent: true, roughness: 0.9 }));
      logo.position.set(-0.9, 2.15, z0 - Dp + 0.02); L.add(logo);
      // 문 (입장 통로로 나가는 문)
      const door = new T.Mesh(new T.PlaneGeometry(1.1, 2.15), new T.MeshStandardMaterial({ color: 0x2c3138, roughness: 0.5, metalness: 0.4 }));
      door.position.set(1.9, 1.075, z0 - Dp + 0.02); L.add(door);
      const exitS = new T.Mesh(new T.PlaneGeometry(0.9, 0.24), new T.MeshBasicMaterial({ map: signTex(T, [{ text: 'TO OCTAGON  →', size: 90, bold: true }], '#0d6b2f', '#e8ffe8', 1024, 256) }));
      exitS.position.set(1.9, 2.4, z0 - Dp + 0.03); L.add(exitS);
      // 사물함 줄과 벤치 (왼쪽 벽)
      const lt = lockerTex(T), lm = new T.MeshStandardMaterial({ map: lt, roughness: 0.45, metalness: 0.35 });
      const side = new T.MeshStandardMaterial({ color: 0x2f3742, roughness: 0.5, metalness: 0.3 });
      for (let i = 0; i < 9; i++) {
        const b = new T.Mesh(new T.BoxGeometry(0.42, 1.9, 0.5), [side, side, side, side, lm, side]);
        b.rotation.y = Math.PI / 2; b.position.set(-W / 2 + 0.26, 0.95, z0 - 0.7 - i * 0.44); b.castShadow = b.receiveShadow = true; L.add(b);
      }
      const wood = new T.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.6 });
      const bench = new T.Mesh(new T.BoxGeometry(0.36, 0.06, 3.6), wood); bench.position.set(-W / 2 + 0.95, 0.45, z0 - 2.4); bench.castShadow = bench.receiveShadow = true; L.add(bench);
      for (const dz of [-1.5, 0, 1.5]) { const leg = new T.Mesh(new T.BoxGeometry(0.06, 0.45, 0.3), side); leg.position.set(-W / 2 + 0.95, 0.22, z0 - 2.4 + dz); L.add(leg); }
      // 벤치 위 수건, 물병, 가방
      const towel = new T.Mesh(new T.BoxGeometry(0.34, 0.05, 0.5), new T.MeshStandardMaterial({ color: 0xeeeeea, roughness: 1 })); towel.position.set(-W / 2 + 0.95, 0.5, z0 - 1.4); L.add(towel);
      const bottleM = new T.MeshPhysicalMaterial({ color: 0x88bbee, roughness: 0.1, transmission: 0.4, transparent: true, opacity: 0.8 });
      for (let i = 0; i < 3; i++) { const b = new T.Mesh(new T.CylinderGeometry(0.035, 0.035, 0.22, 14), bottleM); b.position.set(-W / 2 + 0.9 + (i % 2) * 0.06, 0.59, z0 - 3.2 - i * 0.12); L.add(b); }
      const bag = new T.Mesh(new T.CapsuleGeometry(0.17, 0.45, 6, 12), new T.MeshStandardMaterial({ color: 0x15161a, roughness: 0.7 })); bag.rotation.x = Math.PI / 2; bag.position.set(-W / 2 + 1.1, 0.17, z0 - 3.8); L.add(bag);
      // 오른쪽 벽: 경기 중계 화면 (다음 순서 안내)
      this.tvTex = signTex(T, [{ text: 'PFC FIGHT NIGHT', size: 70, bold: true }, { text: 'MAIN EVENT  ·  NEXT', size: 56 }, { text: 'RED  YOU   vs   M. STEEL  BLUE', size: 60, bold: true }], '#0b1020', '#ffffff', 1024, 576);
      const tv = new T.Mesh(new T.PlaneGeometry(1.6, 0.9), new T.MeshBasicMaterial({ map: this.tvTex }));
      tv.rotation.y = -Math.PI / 2; tv.position.set(W / 2 - 0.03, 2.0, z0 - 2.0); L.add(tv);
      const tvFrame = new T.Mesh(new T.BoxGeometry(0.05, 0.98, 1.68), new T.MeshStandardMaterial({ color: 0x050505 })); tvFrame.position.set(W / 2 - 0.06, 2.0, z0 - 2.0); L.add(tvFrame);
      // 형광등
      const tubeM = new T.MeshBasicMaterial({ color: new T.Color(0.9, 0.92, 0.95) });
      for (const [x, z] of [[-1.3, -0.2], [1.3, -0.2], [-1.3, -3.2], [1.3, -3.2]]) {
        const tube = new T.Mesh(new T.BoxGeometry(0.16, 0.04, 1.3), tubeM); tube.position.set(x, H - 0.03, z); L.add(tube);
      }
      L.add(new T.HemisphereLight(0xf0f4ff, 0x3a3833, 0.32));
      const p1 = new T.PointLight(0xf4f6ff, 3.2, 9, 1.6); p1.position.set(0, 2.85, -0.4); L.add(p1);
      const p2 = new T.PointLight(0xf4f6ff, 2.4, 9, 1.6); p2.position.set(0, 2.85, -3.3); L.add(p2);
      const sp = new T.SpotLight(0xfff3e0, 7, 7, 0.9, 0.7, 1.4); sp.position.set(0.6, 2.9, 0.4); sp.target.position.set(0, 0.8, -1.2); sp.castShadow = true; sp.shadow.mapSize.set(1024, 1024); sp.shadow.bias = -0.002; sp.shadow.normalBias = 0.03; L.add(sp, sp.target);

      // 코치: 미트를 들고 내 앞에 선다
      const coach = (this.coach = this.person({ shirt: 0x7a1414, pants: 0x15171c, hands: 0x101114, hair: true, skinTone: 0.72, scale: 0.95, slim: 0.9 }));
      coach.g.position.set(0, 0, -1.1);
      L.add(coach.g);
      // 미트: 손 위치에 둔다 (내 쪽에서 보아 왼쪽이 내 왼손용)
      const faceT = padFace(T);
      faceT.center.set(0.5, 0.5); faceT.rotation = Math.PI / 2;
      const padSide = new T.MeshStandardMaterial({ color: 0x111215, roughness: 0.6 });
      const padFaceM = (k) => new T.MeshStandardMaterial({ map: faceT, roughness: 0.55, emissive: new T.Color(0xff2a10), emissiveIntensity: 0, color: 0xffffff, name: 'pad' + k });
      this.pads = ['L', 'R'].map((k) => {
        const geo = new T.CylinderGeometry(0.135, 0.14, 0.06, 28);
        const fm = padFaceM(k);
        const m = new T.Mesh(geo, [padSide, fm, padSide]);
        m.rotation.order = 'YXZ'; m.rotation.x = Math.PI / 2; m.castShadow = true;
        L.add(m);
        return { k, m, fm, home: new T.Vector3(k === 'L' ? -0.19 : 0.19, EYE - 0.03, -0.6), off: 0, v: 0, glow: 0, hk: 0 };
      });
    }

    // ---------- 입장 통로 ----------
    buildTunnel() {
      const T = this.T, U = (this.tunnel = new T.Group());
      this.g.scene.add(U);
      const len = 16, W = 2.6, H = 2.7;
      const wt = concrete(T, '#6f7277', 11, false); wt.wrapS = wt.wrapT = T.RepeatWrapping; wt.repeat.set(5, 1);
      const wm = new T.MeshStandardMaterial({ map: wt, roughness: 0.95 });
      const ft = rubber(T); ft.wrapS = ft.wrapT = T.RepeatWrapping; ft.repeat.set(1.5, 8);
      const floor = new T.Mesh(new T.PlaneGeometry(W, len), new T.MeshStandardMaterial({ map: ft, roughness: 0.7, metalness: 0.1 }));
      floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, 2 - len / 2); U.add(floor);
      for (const s of [-1, 1]) { const w = new T.Mesh(new T.PlaneGeometry(len, H), wm); w.rotation.y = -s * Math.PI / 2; w.position.set(s * W / 2, H / 2, 2 - len / 2); U.add(w); }
      const ceil = new T.Mesh(new T.PlaneGeometry(W, len), new T.MeshStandardMaterial({ color: 0x2b2d31, roughness: 1 })); ceil.rotation.x = Math.PI / 2; ceil.position.set(0, H, 2 - len / 2); U.add(ceil);
      const back = new T.Mesh(new T.PlaneGeometry(W, H), wm); back.position.set(0, H / 2, 2); back.rotation.y = Math.PI; U.add(back);
      // 천장 조명이 줄지어 지나간다
      const lm = new T.MeshBasicMaterial({ color: 0xdfe7ff });
      for (let z = 0; z > -len + 2; z -= 2.4) { const l = new T.Mesh(new T.BoxGeometry(0.5, 0.03, 0.9), lm); l.position.set(0, H - 0.02, z); U.add(l); }
      for (let z = -1; z > -len + 2; z -= 4.8) { const p = new T.PointLight(0xdfe7ff, 5, 6, 1.8); p.position.set(0, H - 0.2, z); U.add(p); }
      U.add(new T.HemisphereLight(0x9fb0d0, 0x202020, 0.25));
      // 벽의 배너: 리그 이름과 '입장' 안내
      const ban = signTex(T, [{ text: 'PFC', size: 150, bold: true }, { text: 'FIGHT NIGHT', size: 64 }], '#7d1410', '#ffffff', 512, 768);
      for (const [s, z] of [[-1, -3], [1, -6.5], [-1, -10]]) {
        const b = new T.Mesh(new T.PlaneGeometry(0.8, 1.2), new T.MeshStandardMaterial({ map: ban, roughness: 0.8 }));
        b.rotation.y = -s * Math.PI / 2; b.position.set(s * (W / 2 - 0.02), 1.6, z); U.add(b);
      }
      // 끝: 경기장 빛이 쏟아지는 입구 (밝은 판과 커튼 사이 빛)
      const glow = new T.Mesh(new T.PlaneGeometry(W, H), new T.MeshBasicMaterial({ color: new T.Color(3.2, 3.0, 2.8) }));
      glow.position.set(0, H / 2, 2 - len + 0.01); U.add(glow);
      const curtM = new T.MeshStandardMaterial({ color: 0x050507, roughness: 1 });
      for (const s of [-1, 1]) { const c = new T.Mesh(new T.PlaneGeometry(W * 0.36, H), curtM); c.position.set(s * W * 0.32, H / 2, 2 - len + 0.05); U.add(c); }
      const endL = new T.PointLight(0xfff2dd, 30, 10, 1.4); endL.position.set(0, 1.6, 2 - len + 1); U.add(endL);
      this.tunnelLen = len;
    }

    // ---------- 경기장에 덧붙이는 것: 입장 게이트, 통로, 계단, 철망 문, 심판, 따라오는 조명 ----------
    buildArenaExtras() {
      const T = this.T, Wd = this.g.world;
      const X = (this.extra = new T.Group());
      Wd.add(X);
      const FY = -STAGE_H;
      // 관중석 카메라 플래시: 관중석 곳곳에서 짧게 번쩍인다 (입장, 소개, 큰 타격 때)
      {
        const N = 260, pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
        for (let i = 0; i < N; i++) {
          const a = Math.random() * Math.PI * 2, k = Math.random(), up = Math.random() < 0.75;
          const r = up ? 11.8 + k * 9 : 21.8 + k * 7, y = up ? FY + 1.6 + k * 5 : 8.4 + k * 5.4;
          pos[i * 3] = Math.cos(a) * r; pos[i * 3 + 1] = y + 0.5; pos[i * 3 + 2] = Math.sin(a) * r;
        }
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.BufferAttribute(pos, 3));
        geo.setAttribute('color', new T.BufferAttribute(col, 3));
        const cv = document.createElement('canvas'); cv.width = cv.height = 64;
        const cx = cv.getContext('2d'), gr = cx.createRadialGradient(32, 32, 0, 32, 32, 32);
        gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.4, 'rgba(200,220,255,0.25)'); gr.addColorStop(1, 'rgba(200,220,255,0)');
        cx.fillStyle = gr; cx.fillRect(0, 0, 64, 64);
        const tex = new T.CanvasTexture(cv); tex.colorSpace = T.SRGBColorSpace;
        const mat = new T.PointsMaterial({ size: 1.4, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: T.AdditiveBlending, sizeAttenuation: true, toneMapped: false });
        this.flash = { pts: new T.Points(geo, mat), col, N, rate: 0 };
        this.flash.pts.frustumCulled = false;
        Wd.add(this.flash.pts);
      }
      // 게이트 (관중석 아래 입구)
      const black = new T.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.6 });
      const gz = 11.25;
      for (const s of [-1, 1]) { const p = new T.Mesh(new T.BoxGeometry(0.5, 3.4, 0.5), black); p.position.set(s * 1.6, FY + 1.7, gz); X.add(p); }
      const sign = new T.Mesh(new T.BoxGeometry(3.7, 0.9, 0.4), [black, black, black, black, new T.MeshBasicMaterial({ map: signTex(T, [{ text: 'PFC  FIGHT NIGHT', size: 120, bold: true }], '#0a0a0c', '#f2c94c') }), black]);
      sign.position.set(0, FY + 3.4 + 0.45, gz); X.add(sign);
      const cur = new T.Mesh(new T.PlaneGeometry(2.7, 3.4), new T.MeshStandardMaterial({ color: 0x050506, roughness: 1 }));
      cur.position.set(0, FY + 1.7, gz + 0.3); cur.rotation.y = Math.PI; X.add(cur);
      // 통로 카펫과 양옆 LED 띠
      const aisleLen = gz - 5.6;
      const carpet = new T.Mesh(new T.PlaneGeometry(1.6, aisleLen), new T.MeshStandardMaterial({ color: 0x18191d, roughness: 0.95 }));
      carpet.rotation.x = -Math.PI / 2; carpet.position.set(0, FY + 0.005, 5.6 + aisleLen / 2); carpet.receiveShadow = true; X.add(carpet);
      this.ledMat = new T.MeshBasicMaterial({ color: new T.Color(2.4, 0.35, 0.25) });
      for (const s of [-1, 1]) { const led = new T.Mesh(new T.BoxGeometry(0.06, 0.05, aisleLen), this.ledMat); led.position.set(s * 0.85, FY + 0.03, 5.6 + aisleLen / 2); X.add(led); }
      // 울타리 (관중과 통로 사이)
      const railM = new T.MeshStandardMaterial({ color: 0x2a2c31, roughness: 0.5, metalness: 0.5 });
      for (const s of [-1, 1]) for (let z = 6.2; z < gz - 0.4; z += 1.0) { const r = new T.Mesh(new T.BoxGeometry(0.05, 1.0, 0.95), railM); r.position.set(s * 1.3, FY + 0.5, z + 0.5); X.add(r); }
      // 무대로 오르는 계단
      const stepM = new T.MeshStandardMaterial({ color: 0x1c1e23, roughness: 0.8 });
      const nSteps = 5, sh = STAGE_H / nSteps, sd = 0.3;
      for (let i = 0; i < nSteps; i++) {
        const s = new T.Mesh(new T.BoxGeometry(1.3, sh * (i + 1), sd), stepM);
        s.position.set(0, FY + (sh * (i + 1)) / 2, 5.55 + (nSteps - i - 0.5) * sd); s.castShadow = s.receiveShadow = true; X.add(s);
      }
      this.stairTop = 5.55; this.stairBottom = 5.55 + nSteps * sd;
      // 나를 따라오는 조명 (워크아웃 때 무대 위에서 비춘다)
      const fol = (this.follow = new T.SpotLight(0xfff4e6, 0, 30, 0.13, 0.5, 1.0));
      fol.position.set(0, 13, 4);
      X.add(fol, fol.target);
      // 심판
      const ref = (this.ref = this.person({ shirt: 0x0c0d10, pants: 0x0c0d10, hands: 0x2f6fb5, hair: true, skinTone: 0.75, scale: 0.96, slim: 0.86 }));
      // 팔을 내린 자세 (가드 자세에서 위팔을 아래로 돌린다)
      ref.armL = ref.bone('armL'); ref.armR = ref.bone('armR'); ref.foreL = ref.bone('foreL'); ref.foreR = ref.bone('foreR');
      X.add(ref.g);
      ref.g.position.set(2.1, 0, -1.6);
      // 심판 셔츠의 리그 표시 (등과 가슴)
      this.setRefPose(0);
    }

    setRefPose(k) {
      // k: 0 = 팔 내림, 1 = 한 손을 앞으로 뻗어 '파이트'
      const r = this.ref;
      if (!r) return;
      const A = +(root.REF_A || 0.5), F = +(root.REF_F || 2.3);
      r.armL.rotation.set(A, 0, 0.08); r.armR.rotation.set(A, 0, -0.08);
      r.foreL.rotation.set(F, 0, 0); r.foreR.rotation.set(F, 0, 0);
      // '파이트': 오른팔을 앞으로 뻗었다가 위로 쳐 올린다
      if (k > 0) { r.armR.rotation.set(lerp(A, -1.15, k), 0, -0.08); r.foreR.rotation.set(F, 0, 0); }
    }

    // ---------- 화면 글자 ----------
    buildOverlay() {
      const host = this.g.renderer.domElement.parentElement || document.body;
      const ov = (this.ov = document.createElement('div'));
      ov.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:6;font-family:system-ui,sans-serif;color:#fff;text-align:center';
      ov.innerHTML = `<div data-k="fade" style="position:absolute;inset:0;background:#000;opacity:0;transition:none"></div>
        <div data-k="cap" style="position:absolute;left:0;right:0;top:24%;font-size:clamp(28px,5vw,64px);font-weight:800;letter-spacing:.02em;text-shadow:0 4px 18px rgba(0,0,0,.8);opacity:0;transition:opacity .25s"></div>
        <div data-k="sub" style="position:absolute;left:0;right:0;bottom:15%;font-size:clamp(15px,2vw,22px);text-shadow:0 2px 8px rgba(0,0,0,.9);opacity:0;transition:opacity .25s"></div>
        <div data-k="lower" style="position:absolute;left:6%;bottom:9%;text-align:left;opacity:0;transition:opacity .35s, transform .35s;transform:translateX(-30px)"></div>
        <button data-k="skip" style="position:absolute;right:18px;bottom:18px;pointer-events:auto;background:rgba(0,0,0,.55);color:#fff;border:1px solid rgba(255,255,255,.35);border-radius:8px;padding:8px 14px;font-size:14px;cursor:pointer;display:none">건너뛰기 (Enter)</button>`;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      host.appendChild(ov);
      const q = (k) => ov.querySelector(`[data-k="${k}"]`);
      this.el = { fade: q('fade'), cap: q('cap'), sub: q('sub'), lower: q('lower'), skip: q('skip') };
      this.el.skip.onclick = () => this.skip();
      addEventListener('keydown', (e) => { if (e.key === 'Enter' && this.active) { e.preventDefault(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); this.skip(); } }, true);
    }
    caption(text, sub) {
      const c = this.el.cap, s = this.el.sub;
      if (text !== undefined) { c.textContent = text || ''; c.style.opacity = text ? 1 : 0; }
      if (sub !== undefined) { s.textContent = sub || ''; s.style.opacity = sub ? 1 : 0; }
    }
    // 두 선수 비교표 (계체 기록처럼 가운데에 띄운다)
    tape(on) {
      let el = this.el.tape;
      if (!el) {
        el = this.el.tape = document.createElement('div');
        el.style.cssText = 'position:absolute;right:2%;top:8%;min-width:min(36vw,430px);background:rgba(8,9,12,.82);border-top:3px solid #c9a24a;color:#fff;font-family:inherit;opacity:0;transition:opacity .5s;pointer-events:none;padding:10px 18px 12px';
        const rows = [['MARCUS STEEL', '', 'YOU'], ['18승 3패', '전적', '0승 0패'], ['188cm', '신장', '-'], ['92.9kg', '계체', '93.0kg 이하'], ['193cm', '리치', '-'], ['오소독스', '스탠스', this.g.combat.stance === 'southpaw' ? '사우스포' : '오소독스'], ['노스윈드 짐', '소속', '픽셀 짐']];
        el.innerHTML = '<div style="text-align:center;font-weight:800;letter-spacing:.2em;font-size:clamp(11px,1.2vw,15px);color:#c9a24a;margin-bottom:6px">TALE OF THE TAPE · 라이트헤비급</div>' + rows.map((r, i) => `<div style="display:grid;grid-template-columns:1fr auto 1fr;gap:14px;align-items:center;padding:3px 0;font-size:${i ? 'clamp(11px,1.25vw,16px)' : 'clamp(13px,1.6vw,20px)'};font-weight:${i ? 600 : 900}"><span style="text-align:right;color:${i ? '#fff' : '#6f9bff'}">${r[0]}</span><span style="color:#9aa3b2;font-size:.75em;min-width:4em;text-align:center">${r[1]}</span><span style="text-align:left;color:${i ? '#fff' : '#ff6a5c'}">${r[2]}</span></div>`).join('');
        this.el.lower.parentNode.appendChild(el);
      }
      el.style.opacity = on ? 1 : 0;
    }
    lower(corner, name, note) {
      const l = this.el.lower;
      if (!corner) { l.style.opacity = 0; l.style.transform = 'translateX(-30px)'; return; }
      const col = corner === 'RED' ? '#c62a1f' : '#2b5bc4';
      l.innerHTML = `<div style="display:inline-block;background:${col};padding:4px 12px;font-weight:800;font-size:clamp(13px,1.6vw,18px);letter-spacing:.12em">${corner} CORNER</div>
        <div style="background:rgba(8,9,12,.85);padding:8px 16px 10px;font-weight:900;font-size:clamp(26px,4vw,50px);letter-spacing:.02em">${name}</div>
        <div style="background:rgba(8,9,12,.7);padding:5px 16px;font-size:clamp(12px,1.4vw,16px);color:#d6d9e0">${note}</div>`;
      l.style.opacity = 1; l.style.transform = 'none';
    }

    // ---------- 소리 ----------
    speak(text, who) {
      // 녹음된 음성이 있으면 그걸 튼다 (아나운서는 앞 대사가 끝난 뒤 이어서, 심판·코치는 앞 대사를 끊고 바로)
      try {
        const V = root.PFC_VOICE, f = V && !this.mute && this.recVoice !== false && V[text];
        if (f) {
          const vs = this.vs || (this.vs = { q: [], cur: null, who: null });
          const play = (it) => {
            const a = new Audio('voice/' + it.f); a.volume = it.who === 'ann' ? 1 : 0.95; vs.cur = a; vs.who = it.who;
            const next = () => { if (vs.cur !== a) return; vs.cur = null; const n = vs.q.shift(); if (n) play(n); };
            let fell = false; const fall = () => { if (fell) return; fell = true; next(); this.speakTTS(it.text, it.who); }; // 파일이 없거나 재생이 막히면 브라우저 음성으로
            a.onended = next; a.onerror = fall;
            const pr = a.play(); if (pr && pr.catch) pr.catch(fall);
          };
          if (who === 'ann' && vs.cur && vs.who === 'ann') { vs.q.push({ f, who, text }); return; }
          if (vs.cur) { try { vs.cur.pause(); } catch (e) { /* */ } vs.cur = null; vs.q.length = 0; }
          try { root.speechSynthesis && root.speechSynthesis.cancel(); } catch (e) { /* */ }
          play({ f, who, text });
          return;
        }
      } catch (e) { /* 아래 브라우저 음성으로 */ }
      this.speakTTS(text, who);
    }
    speakTTS(text, who) {
      try {
        const S = root.speechSynthesis;
        if (!S || this.mute) return;
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'ko-KR';
        // 목소리 고르기: 사람처럼 들리는 음성(Natural/Online/Neural, 그다음 Google)을 먼저 쓴다. 아나운서·심판은 남성 음성, 코치는 다른 음성
        const v = (S.getVoices() || []).filter((x) => /ko/i.test(x.lang));
        const score = (x) => (/natural|neural/i.test(x.name) ? 4 : 0) + (/online/i.test(x.name) ? 2 : 0) + (/google/i.test(x.name) ? 1 : 0);
        v.sort((p1, p2) => score(p2) - score(p1));
        const male = v.filter((x) => /injoon|hyunsu|gookmin|bongjin|male|남/i.test(x.name)), natural = v.length && score(v[0]) >= 4;
        if (v.length) {
          if (who === 'coach') u.voice = (male[1] && score(male[1]) >= score(v[0]) - 1 ? male[1] : v.find((x) => x !== (male[0] || v[0]))) || v[0];
          else u.voice = (male[0] && score(male[0]) >= score(v[0]) - 2 ? male[0] : v[0]);
        }
        // 기계 음성은 낮게 깔아야 덜 어색하고, 자연스러운 음성은 손대지 않는 편이 사람 같다
        u.rate = who === 'ann' ? (natural ? 1.02 : 0.92) : who === 'ref' ? 1.08 : 1.15;
        u.pitch = natural ? (who === 'ann' ? 0.95 : 1) : who === 'ann' ? 0.7 : who === 'ref' ? 0.85 : 1.0;
        u.volume = 1;
        if (who !== 'ann') S.cancel();
        S.speak(u);
      } catch (e) { /* 음성이 없어도 글자로 나온다 */ }
    }
    crowd(gain, lp, sec) {
      const g = this.g;
      try {
        const ac = g.initAudio();
        if (!ac || !g.crowdGain) return;
        const now = ac.currentTime;
        g.crowdGain.gain.cancelScheduledValues(now);
        g.crowdGain.gain.setValueAtTime(g.crowdGain.gain.value, now);
        g.crowdGain.gain.linearRampToValueAtTime(gain, now + (sec || 1));
        if (g.crowdLP) { g.crowdLP.frequency.cancelScheduledValues(now); g.crowdLP.frequency.setValueAtTime(g.crowdLP.frequency.value, now); g.crowdLP.frequency.exponentialRampToValueAtTime(lp, now + (sec || 1)); }
      } catch (e) { /* 없어도 된다 */ }
    }
    roar(k, sec) {
      const g = this.g;
      try {
        const ac = g.initAudio(); if (!ac) return;
        const now = ac.currentTime;
        g.burst(700, 0.35, sec || 2.5, 0.12 * k, 'bandpass', now, 1400);
        g.burst(1800, 0.5, (sec || 2.5) * 0.8, 0.06 * k, 'bandpass', now + 0.1, 2600);
      } catch (e) { /* */ }
    }
    // 입장 음악: 직접 만든 단순한 비트(킥, 스네어, 베이스, 신스). 터널에서는 벽 너머처럼 먹먹하게.
    musicSet(gain, lp, sec) {
      const g = this.g;
      try {
        const ac = g.initAudio(); if (!ac) return;
        if (!this.mus) {
          const lpf = ac.createBiquadFilter(); lpf.type = 'lowpass'; lpf.frequency.value = 300; lpf.Q.value = 0.7;
          const gn = ac.createGain(); gn.gain.value = 0.0001;
          lpf.connect(gn).connect(g.master);
          this.mus = { lp: lpf, gain: gn, next: ac.currentTime + 0.1, step: 0 };
        }
        const m = this.mus, now = ac.currentTime, d = sec || 1;
        m.gain.gain.cancelScheduledValues(now); m.gain.gain.setValueAtTime(Math.max(0.0001, m.gain.gain.value), now);
        m.gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), now + d);
        m.lp.frequency.cancelScheduledValues(now); m.lp.frequency.setValueAtTime(m.lp.frequency.value, now);
        m.lp.frequency.exponentialRampToValueAtTime(lp, now + d);
        m.on = gain > 0.001; if (!m.on) m.offAt = now + d;
      } catch (e) { /* */ }
    }
    musicTick() {
      const m = this.mus, g = this.g;
      if (!m || !g.audio || (!m.on && (!m.offAt || g.audio.currentTime > m.offAt))) return;
      const ac = g.audio, spb = 60 / 98 / 4; // 98 BPM, 16분음표
      const bass = [41.2, 0, 41.2, 0, 0, 41.2, 0, 49, 41.2, 0, 41.2, 0, 55, 0, 49, 0];
      const lead = [329.6, 0, 0, 293.7, 0, 0, 246.9, 0, 329.6, 0, 0, 392, 0, 370, 0, 0];
      while (m.next < ac.currentTime + 0.25) {
        const t0 = m.next, s = m.step % 16, bar = Math.floor(m.step / 16) % 4;
        const hit = (type, f0, f1, v, dur, filt) => {
          const o = ac.createOscillator(), gg = ac.createGain();
          o.type = type; o.frequency.setValueAtTime(f0, t0); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur * 0.6);
          gg.gain.setValueAtTime(0.0001, t0); gg.gain.exponentialRampToValueAtTime(v, t0 + 0.005); gg.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
          if (filt) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filt; o.connect(f).connect(gg); } else o.connect(gg);
          gg.connect(m.lp); o.start(t0); o.stop(t0 + dur + 0.02);
        };
        const nz = (freq, q, dur, v, type) => {
          if (!g.noise) return;
          const src = ac.createBufferSource(), f = ac.createBiquadFilter(), gg = ac.createGain();
          src.buffer = g.noise; f.type = type; f.frequency.value = freq; f.Q.value = q;
          gg.gain.setValueAtTime(0.0001, t0); gg.gain.exponentialRampToValueAtTime(v, t0 + 0.004); gg.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
          src.connect(f).connect(gg).connect(m.lp); src.start(t0, Math.random() * 1.5, dur + 0.05);
        };
        if (s % 4 === 0) hit('sine', 140, 42, 0.9, 0.32);                       // 킥
        if (s === 4 || s === 12) { nz(1800, 0.9, 0.16, 0.5, 'bandpass'); hit('triangle', 220, 160, 0.25, 0.1); } // 스네어
        if (s % 2 === 1) nz(8000, 1.2, 0.04, 0.12, 'highpass'); // 하이햇
        const b = bass[s] * (bar === 3 ? 1.122 : 1);
        if (b) hit('sawtooth', b, 0, 0.32, spb * 1.8, 420);
        const l = lead[s] * (bar === 3 ? 1.122 : 1);
        if (l && bar >= 2) hit('square', l, 0, 0.06, spb * 2.6, 2200);
        m.next += spb; m.step++;
      }
    }
    bell(n) {
      const g = this.g;
      try {
        const ac = g.initAudio(); if (!ac) return;
        for (let i = 0; i < (n || 1); i++) {
          const t0 = ac.currentTime + i * 0.32;
          for (const [f, v, d] of [[523, 0.5, 2.4], [1247, 0.32, 1.6], [1893, 0.2, 1.1], [2741, 0.12, 0.7]]) {
            const o = ac.createOscillator(), gg = ac.createGain();
            o.type = 'sine'; o.frequency.value = f;
            gg.gain.setValueAtTime(0.0001, t0); gg.gain.exponentialRampToValueAtTime(v, t0 + 0.004); gg.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
            o.connect(gg).connect(g.master); o.start(t0); o.stop(t0 + d + 0.05);
          }
        }
      } catch (e) { /* */ }
    }
    step(k) {
      const g = this.g;
      try { const ac = g.initAudio(); if (!ac) return; g.burst(160, 0.7, 0.09, 0.12 * (k || 1), 'lowpass', ac.currentTime); } catch (e) { /* */ }
    }
    padPop(k, hard) {
      const g = this.g;
      try {
        const ac = g.initAudio(); if (!ac) return;
        const now = ac.currentTime, v = (0.4 + 0.6 * k) * (hard ? 2.2 : 1);
        g.burst(1500, 1.1, 0.045, 0.9 * v, 'bandpass', now); // 미트가 '팡'
        g.burst(500, 0.8, 0.08, 0.6 * v, 'lowpass', now);
        if (hard) { g.burst(2800, 1.4, 0.02, 0.8 * v, 'bandpass', now); g.burst(140, 0.7, 0.14, 0.9 * v, 'lowpass', now); } // 가죽이 터지는 날카로운 소리 + 묵직한 울림
      } catch (e) { /* */ }
    }

    // ---------- 진행 ----------
    get active() { return !!this.phase && this.phase !== 'fight'; }

    hud(on) {
      const b = document.getElementById('bar');
      if (b && b.parentElement) b.parentElement.style.visibility = on ? '' : 'hidden';
    }
    start() {
      try { if (root.speechSynthesis) root.speechSynthesis.getVoices(); } catch (e) { /* 음성 목록을 미리 불러 둔다 */ }
      this.hud(false);
      this.g.world.visible = false;
      this.locker.visible = true;
      this.tunnel.visible = false;
      this.el.skip.style.display = '';
      this.go('locker');
      this.crowd(0.03, 260, 0.5);
    }
    go(phase) {
      this.phase = phase;
      this.t = 0;
      this.cue = 0;
      this.hbNext = 0;
      this.oppWave = 0;
      if (phase === 'locker') { this.drill = { n: 0, i: -1, seq: null, wait: 1.5, done: 0, combo: 0 }; }
    }
    // 시험용: 특정 장면으로 바로 간다
    jump(phase) {
      if (!this.phase) this.start();
      this.locker.visible = phase === 'locker'; this.tunnel.visible = phase === 'tunnel';
      this.g.world.visible = phase === 'walk' || phase === 'cage';
      this.oppS = { x: 0, z: -4.2, tx: 0, tz: -4.2 };
      this.el.fade.style.opacity = 0; this.el.fade.style.background = '#000';
      this.go(phase);
      if (phase === 'cage') this.place(0, 0, 3.1, 0);
    }
    skip() {
      if (!this.active) return;
      if (root.speechSynthesis) try { root.speechSynthesis.cancel(); } catch (e) { /* */ }
      this.finish(true);
    }
    finish(quick) {
      const g = this.g;
      this.locker.visible = this.tunnel.visible = false;
      g.world.visible = true;
      g.world.position.set(0, 0, 0); g.world.rotation.set(0, 0, 0);
      this.extra.visible = true;
      this.follow.intensity = 0;
      this.caption('', '');
      if (this.el.tape) this.el.tape.style.opacity = 0; this.lower(null);
      this.el.fade.style.opacity = 0;
      this.el.skip.style.display = 'none';
      this.hud(true);
      this.ref.g.position.set(2.1, 0, -1.6);
      this.setRefPose(0);
      // 상대는 '파이트' 직후 거리를 벌린 채 시작해 다가온다
      const ft = g.foot;
      ft.x = ft.vx = ft.vz = 0; ft.z = quick ? 0 : 0.35;
      g.combat.reset(); g.ui.health(1);
      g.playerHealth = g.playerMax; if (g.ui.playerHealth) g.ui.playerHealth(1);
      if (g.roundStart) g.roundStart();
      this.fightT0 = Date.now(); // 경기 시간: 승리 발표 때 '1라운드 몇 분 몇 초'로 읽는다
      this.phase = 'fight';
      this.crowd(0.035, 9000, 1.5);
      if (this.mus && this.mus.on) this.musicSet(0, 7000, 0.8);
      if (this.flash) this.flash.base = 1.2;
    }

    // 플레이어 경로(경기장 좌표)를 받아 세상을 옮긴다: 내가 P에 서서 yaw 방향을 보는 것처럼
    place(px, py, pz, yaw, bob) {
      const W = this.g.world;
      W.rotation.set(0, -yaw, 0);
      const v = this.tmp.set(px, py, pz).applyAxisAngle(this.up, -yaw);
      W.position.set(-v.x, -v.y + (bob || 0), -v.z);
    }

    // 상대 자리 (경기 전): 경기장 좌표
    placeOpp(opp, tt, dt) {
      const s = this.oppS || (this.oppS = { x: 0, z: -4.2, tz: -4.2, tx: 0 });
      s.x += (s.tx - s.x) * Math.min(1, dt * 2.2);
      s.z += (s.tz - s.z) * Math.min(1, dt * 2.2);
      const bounce = this.phase === 'cage' && this.t < 21 ? Math.abs(Math.sin(tt * 4.2)) * 0.05 : Math.sin(tt * 2.2) * 0.012;
      opp.position.set(s.x, bounce, s.z);
      opp.rotation.z = 0; opp.rotation.x = 0;
      const cl = this.g.camLocal;
      const want = Math.atan2(cl.x - s.x, Math.max(0.3, cl.z - s.z));
      opp.rotation.y += (want - opp.rotation.y) * Math.min(1, dt * 4);
      const ob = this.g.oppBones;
      this.oppReachF = (this.oppReachF || 0) + ((this.oppReach || 0) - (this.oppReachF || 0)) * Math.min(1, dt * 5);
      const reach = this.oppReachF;
      if (ob) { const A = root.OPP_A !== undefined ? root.OPP_A : -0.55, F = root.OPP_F !== undefined ? root.OPP_F : -0.9; ob.armL.rotation.x = A * reach; ob.armR.rotation.x = A * reach; ob.foreL.rotation.x = F * reach; ob.foreR.rotation.x = F * reach;
        // 소개될 때 한 손을 들어 관중에게 인사한다
        const wv = this.oppWave ? Math.max(0, Math.min(1, (this.t - this.oppWave) / 0.35, (this.oppWave + 2.6 - this.t) / 0.5)) : 0;
        if (wv > 0) { ob.armR.rotation.x = lerp(0, -1.5, wv) + Math.sin(tt * 7) * 0.12 * wv; ob.foreR.rotation.x = lerp(0, 0.6, wv); }
      }
    }

    // 라커룸: 미트를 친다
    // 지금 코치가 부른 미트의 위치 (없으면 null)
    calledPad() {
      if (this.phase !== 'locker' || !this.drill || !this.drill.seq) return null;
      const want = this.drill.seq[this.drill.i];
      const pd = this.pads && this.pads.find((q) => q.k === want);
      return pd ? pd.m.position : null;
    }
    // 주먹 발동 판정에서 주먹이 나왔다: 부른 미트에 맞은 것으로 친다
    trigPunch(side, t) {
      const rh = this.recHook || (this.recHook = { left: -1e9, right: -1e9 });
      if (!(this.g && this.g.punchOn !== false)) rh[side] = t;
      if (this.phase !== 'locker' || !this.drill || !this.drill.seq) return;
      const want = this.drill.seq[this.drill.i], pd = this.pads && this.pads.find((q) => q.k === want);
      if (pd && !(this.g && this.g.punchOn !== false)) pd.near = { side, t }; // 발사 판정을 쓰면 글러브가 닿는 순간(padHit)에 맞힌다
    }
    // 발사된 글러브가 미트에 닿는 순간 (game.punchFrame이 부른다): 미트가 뒤로 밀리고 '팡' 소리가 난다
    padHit(side, power, kind) {
      if (this.phase !== 'locker' || !this.drill || !this.drill.seq) return false;
      const d = this.drill, want = d.seq[d.i], pd = this.pads && this.pads.find((q) => q.k === want);
      if (!pd) return false;
      const g = this.g, k = Math.max(0.35, Math.min(1, power || 0.6));
      pd.lastT = g.tNow || 0;
      pd.v -= 1.5 + 1.9 * k; // 코치 팔이 밀려났다 돌아온다
      pd.tw = (pd.tw || 0) + (pd.k === 'L' ? 1 : -1) * (0.25 + 0.35 * k);
      this.padPop(0.55 + 0.45 * k, true);
      g.shake = Math.max(g.shake || 0, 0.008 + 0.014 * k);
      g.fovKick = Math.max(g.fovKick || 0, 1.6 * k);
      if (g.impactFx) g.impactFx({ x: pd.m.position.x, y: pd.m.position.y - EYE, z: pd.m.position.z }, 0.3 + 0.5 * k);
      this.coachJolt = Math.max(this.coachJolt || 0, 0.5 + 0.5 * k);
      d.i++;
      if (d.i >= d.seq.length) { d.seq = null; d.combo++; d.wait = 0.9; this.caption('', ['좋아!', '그렇지!', '좋아, 빠르다!', '바로 그거야!'][d.combo % 4]); if (d.combo % 2 === 0) this.speak(['좋아', '그렇지'][d.combo % 2 === 0 ? 0 : 1], 'coach'); }
      return true;
    }
    onLimbs(limbs, t, events) {
      const rh = this.recHook || (this.recHook = { left: -1e9, right: -1e9 });
      if (events) for (const e of events) if (!/kick|knee|elbow/.test(e.type)) rh[e.side] = t; // 인식된 주먹 (종류 무관)
      if (this.phase === 'locker' && this.drill && this.drill.seq) {
        const d = this.drill, want = d.seq[d.i], wantHook = d.hk && d.hk[d.i];
        for (const key of ['leftHand', 'rightHand']) {
          const l = limbs[key];
          if (!l || !l.visible || l.heldOver) continue;
          const so = l.strikeOff || { x: 0, y: 0, z: 0 };
          const p = { x: l.pos.x + so.x, y: l.pos.y + so.y + EYE, z: l.pos.z + so.z };
          for (const pd of this.pads) {
            const c = pd.m.position;
            const dd = Math.hypot(p.x - c.x, p.y - c.y, Math.max(0, p.z - c.z - 0.03));
            const isHook = wantHook && pd.k === want;
            const called = pd.k === want;
            if (called && dd < 0.26) pd.near = { side: l.side, t };
            // 주먹으로 인식되면 (인식은 주먹을 다 뻗은 뒤에 온다) 조금 전에 부른 미트 가까이 지나간 것도 맞힌 것으로 친다 (웹캠이 깊이를 얕게 잴 때)
            const recog = called && t - rh[l.side] < 350 && (dd < 0.26 || (pd.near && pd.near.side === l.side && t - pd.near.t < 400));
            if (!recog && (dd > 0.17 || l.speed < (isHook ? 2.5 : 1.5))) continue;
            if (pd.lastT && t - pd.lastT < 220) continue;
            pd.lastT = t;
            pd.v -= 0.9 + Math.min(1.5, l.speed * 0.12);
            const k = Math.min(1, (l.speed - 1) / 6);
            this.padPop(k);
            if (want && pd.k === want) {
              d.i++;
              if (d.i >= d.seq.length) { d.seq = null; d.combo++; d.wait = 0.9; this.caption('', ['좋아!', '그렇지!', '좋아, 빠르다!', '바로 그거야!'][d.combo % 4]); if (d.combo % 2 === 0) this.speak(['좋아', '그렇지'][d.combo % 2 === 0 ? 0 : 1], 'coach'); }
            }
          }
        }
      }
      // 글러브 터치: 두 손 중 하나를 가운데로 뻗으면
      if (this.phase === 'cage' && this.touchOpen && !this.touched) {
        for (const key of ['leftHand', 'rightHand']) {
          const l = limbs[key];
          if (l && l.visible && l.pos.z < -0.42 && Math.abs(l.pos.x) < 0.35 && l.pos.y > -0.55) { this.touched = true; this.padPop(0.3); this.caption('글러브 터치', ''); this.roar(0.6, 1.5); setTimeout(() => { this.oppReach = 0; }, 700); if (this.t < 28.6) this.t = 28.6; break; }
        }
      }
    }

    update(dt, tt) {
      if (!this.active) return;
      this.t += dt;
      const t = this.t, g = this.g;
      const fade = (v) => (this.el.fade.style.opacity = v);
      this.musicTick();
      this.flashTick(dt);
      if (this.phase === 'locker') {
        fade(Math.max(0, 1 - t / 0.8));
        // 코치: 숨쉬듯 흔들고 나를 본다
        const c = this.coach.g;
        this.coachJolt = (this.coachJolt || 0) * Math.exp(-dt * 7); // 미트를 맞으면 코치 몸이 살짝 밀린다
        c.position.y = Math.sin(tt * 2.0) * 0.01;
        c.position.z = -1.1 - 0.05 * this.coachJolt;
        c.rotation.y = Math.sin(tt * 0.6) * 0.05;
        for (const pd of this.pads) {
          pd.v += (-120 * pd.off - 14 * pd.v) * dt; pd.off += pd.v * dt;
          const d = this.drill, active = d.seq && d.seq[d.i] === pd.k;
          pd.glow += ((active ? 1 : 0) - pd.glow) * Math.min(1, dt * 12);
          pd.fm.emissiveIntensity = pd.glow * (0.35 + 0.2 * Math.sin(tt * 14));
          // 훅을 부를 때 코치는 미트를 가운데 쪽으로 당겨 옆으로 돌려 잡는다 (옆에서 돌아 들어오는 주먹을 받게)
          const hook = active && d.hk && d.hk[d.i];
          pd.hk += ((hook ? 1 : 0) - pd.hk) * Math.min(1, dt * 8);
          const sx = pd.k === 'L' ? 1 : -1;
          pd.m.position.set(pd.home.x + sx * 0.08 * pd.hk + Math.sin(tt * 1.7 + (pd.k === 'L' ? 0 : 2)) * 0.015, pd.home.y - 0.02 * pd.hk + Math.sin(tt * 2.1) * 0.012, pd.home.z + 0.1 * pd.hk + pd.off);
          pd.tw = (pd.tw || 0) * Math.exp(-dt * 9);
          pd.m.rotation.y = -sx * 0.85 * pd.hk + pd.tw;
        }
        if (g.calT >= 0) { this.caption('', '코치 앞에서 가드 자세로 서세요'); return; }
        const d = this.drill;
        if (!d.started) { d.started = true; this.caption('라커룸', '코치가 부르는 대로 빨갛게 빛나는 미트를 치세요'); this.speak('몸 풀자. 내가 부르는 대로 쳐', 'coach'); d.wait = 2.6; }
        if (!d.seq) {
          d.wait -= dt;
          if (d.wait <= 0) {
            if (d.combo >= 6 || t > 60) { this.go('leave'); return; }
            const lead = g.combat.stance === 'southpaw' ? 'R' : 'L', rear = lead === 'L' ? 'R' : 'L';
            const calls = [['잽', [lead]], ['원투', [lead, rear]], ['잽 잽', [lead, lead]], ['투', [rear]], ['원투 원', [lead, rear, lead]], ['훅', [lead], [1]], ['원투', [lead, rear]], ['잽 투 훅', [lead, rear, lead], [0, 0, 1]]];
            const c2 = calls[d.n++ % calls.length];
            d.seq = c2[1]; d.hk = c2[2] || null; d.i = 0; d.callT = t;
            this.caption(c2[0] + '!', '');
            this.speak(c2[0], 'coach');
          }
        } else if (t - d.callT > 6) { d.seq = null; d.wait = 0.3; } // 6초 안에 못 치면 다음으로
        return;
      }
      if (this.phase === 'leave') {
        if (t < 0.1) { this.caption('', '경기 시간이다. 가자!'); this.speak('좋아, 몸 다 풀렸다. 가자!', 'coach'); for (const pd of this.pads) pd.fm.emissiveIntensity = 0; }
        fade(ease((t - 1.8) / 1.0));
        if (t > 2.9) {
          this.locker.visible = false; this.tunnel.visible = true; this.tunnel.position.z = 0;
          this.go('tunnel');
          this.crowd(0.05, 420, 2);
          this.musicSet(0.25, 280, 1.5); // 벽 너머로 들리는 입장 음악
        }
        return;
      }
      if (this.phase === 'tunnel') {
        fade(Math.max(0, 1 - t / 0.8));
        if (t < 0.1) this.caption('', '입장 통로');
        const walk = Math.max(0, Math.min(t - 0.6, 8)) * 1.35;
        this.tunnel.position.z = walk;
        this.tunnel.position.y = -Math.abs(Math.sin(walk * 2.85)) * 0.025;
        if (Math.floor(walk / 0.55) !== this.lastStep) { this.lastStep = Math.floor(walk / 0.55); if (walk > 0) this.step(0.7); }
        this.crowd(0.05 + 0.02 * walk, 400 + walk * 160, 0.3);
        if (t > 0.6) this.musicSet(0.25 + 0.03 * walk, 280 + walk * 90, 0.3);
        if (t > 8.2) { fade(Math.min(1, (t - 8.2) / 0.5)); this.el.fade.style.background = '#fff'; }
        if (t > 8.8) {
          this.tunnel.visible = false; g.world.visible = true; this.extra.visible = true;
          this.go('walk');
          this.roar(1, 3.5); this.crowd(0.2, 9000, 0.6);
          this.musicSet(0.55, 7000, 0.5);
          this.oppS = { x: 0, z: -4.2, tx: 0, tz: -4.2 };
          this.ref.g.position.set(0.9, 0, -0.6);
          this.place(0, -STAGE_H, 11.2, 0);
        }
        return;
      }
      if (this.phase === 'walk') {
        const f = this.el.fade;
        f.style.opacity = Math.max(0, 1 - t / 0.7);
        if (t > 0.8) f.style.background = '#000';
        if (t < 0.1) { this.caption('', ''); this.follow.intensity = 90; if (this.flash) { this.flash.base = 14; this.flashBurst(60); } }
        // 경로: 게이트 → 통로 → 계단 → 철망 문 → 내 코너
        // 실제 입장 순서: 통로를 걸어와 케이지 옆에서 멈춰 검사를 받고, 계단을 올라 문으로 들어간다
        const P = [[0, -STAGE_H, 11.2, 0.0], [0, -STAGE_H, this.stairBottom + 0.1, 7.0], [0, -STAGE_H, this.stairBottom + 0.1, 10.4], [0, 0, this.stairTop - 0.3, 12.8], [0, 0, 3.1, 15.2]];
        let i = 0; while (i < P.length - 2 && t > P[i + 1][3]) i++;
        const a = P[i], b = P[i + 1], k = Math.min(1, Math.max(0, (t - a[3]) / (b[3] - a[3])));
        const px = lerp(a[0], b[0], k), py = lerp(a[1], b[1], i === 2 ? ease(k) : k), pz = lerp(a[2], b[2], i === 3 || i === 0 ? ease(Math.min(1, k * 1.0)) * 0.25 + k * 0.75 : k);
        const moving = t < P[P.length - 1][3] && !(t > 7.0 && t < 10.4);
        const stepPh = t * 5.2;
        const bob = moving ? -Math.abs(Math.sin(stepPh)) * 0.03 : 0;
        // 걸으며 관중석을 둘러본다 (머리 추적과 별개로 살짝)
        const look = moving ? Math.sin(t * 0.55) * 0.22 * Math.min(1, t / 2) * (1 - ease((t - 5.5) / 1.5)) : 0;
        if (t > 7.1 && !this.chk) { this.chk = 1; this.caption('케이지 사이드', '검사관이 글러브와 마우스피스를 확인합니다'); this.speak('숨 크게 쉬어. 준비한 대로만 하면 돼', 'coach'); }
        if (t > 10.3 && this.chk === 1) { this.chk = 2; this.caption('', ''); this.roar(0.8, 2.5); }
        this.place(px, py, pz, look, bob);
        if (moving && Math.floor(stepPh / Math.PI) !== this.lastStep) { this.lastStep = Math.floor(stepPh / Math.PI); this.step(0.5); }
        this.follow.position.set(px + 2, 12, pz + 3);
        this.follow.target.position.set(px, py, pz);
        this.follow.intensity = moving || t < 15.2 ? 90 : Math.max(0, this.follow.intensity - dt * 200);
        this.ledMat.color.setRGB(2.4 + Math.sin(tt * 6) * 0.6, 0.35, 0.25);
        // 철망 문: 다가가면 열리고 들어가면 닫힌다
        const door = g.arena.door;
        if (door) door.rotation.y = (t > 11.4 && t < 15.0 ? 1 : 0) * -1.35 * ease(Math.min((t - 11.4) / 0.7, (15.0 - t) / 0.5, 1));
        if (t > 1.0 && t < 1.2) this.caption('', '관중이 당신을 부릅니다');
        if (t > 3.5 && t < 3.6) this.caption('', '');
        if (t > 16.0) { this.chk = 0; this.go('cage'); this.touched = false; this.touchOpen = false; this.hbNext = 0; }
        return;
      }
      if (this.phase === 'cage') {
        const D = 21.5; // 선수 소개(체급·신장·체중·리치·전적)가 길어진 만큼 뒤 순서를 민다
        const cues = [
          [0.3, () => { this.musicSet(0, 7000, 2.5); if (this.flash) this.flash.base = 8; this.caption('', ''); this.speak('신사 숙녀 여러분! 오늘 밤의 메인 이벤트! 라이트헤비급, 3라운드 경기입니다!', 'ann'); this.caption('MAIN EVENT', '라이트헤비급 · 5분 3라운드'); this.roar(0.6, 2.5); }],
          [8.2, () => { this.caption('', ''); this.tape(true); }],
          [8.6, () => { this.lower('BLUE', 'MARCUS "THE HAMMER" STEEL', '188cm · 92.9kg · 리치 193cm · 18승 3패 (12KO) · 노스윈드 짐'); this.flashBurst(50); this.oppWave = this.t; this.speak('먼저 청코너! 신장 188센티미터, 체중 92.9킬로그램, 리치 193센티미터! 전적 18승 3패, 12번의 케이오승! 노스윈드 짐 소속! 마커스, 더 해머, 스틸!', 'ann'); this.roar(0.7, 2.2); }],
          [23.0, () => { this.lower(null); this.roar(0.8, 2); }],
          [23.6, () => { this.lower('RED', 'YOU', '라이트헤비급 · PFC 데뷔전 · 0승 0패 · 픽셀 짐'); this.flashBurst(90); this.speak('그리고 홍코너! 오늘 밤 피에프씨 데뷔전을 치르는 도전자! 픽셀 짐 소속!', 'ann'); this.roar(1.0, 3.2); this.crowd(0.25, 9000, 0.4); }],
          [10.2 + D, () => { this.lower(null); this.tape(false); this.crowd(0.1, 9000, 1.5); this.speak('두 선수, 가운데로', 'ref'); this.caption('', '심판: 두 선수 가운데로'); this.oppS.tz = -1.05; }],
          [12.0 + D, () => { this.speak('규칙은 대기실에서 설명했다. 내 지시에 따르고, 깨끗하게 싸워. 글러브 터치', 'ref'); this.caption('', '주먹을 앞으로 뻗어 글러브를 맞대세요'); this.touchOpen = true; this.oppReach = 1; }],
          [17.5 + D, () => { if (!this.touched) this.caption('', ''); }],
          [18.0 + D, () => { this.touchOpen = false; this.oppReach = 0; this.oppS.tz = -1.4; this.caption('', ''); this.speak('청코너 준비됐나? 홍코너 준비됐나?', 'ref'); }],
          [20.4 + D, () => { this.caption('FIGHT!', ''); this.speak('파이트!', 'ref'); this.bell(1); this.roar(1, 3); this.refFight = 1; this.flashBurst(70); }],
          [21.6 + D, () => { this.finish(false); }],
        ];
        while (this.cue < cues.length && t >= cues[this.cue][0]) { cues[this.cue][1](); this.cue++; }
        // 내 심장 소리: 선수 소개부터 점점 빨라지고 커지다가 '파이트'에서 멈춘다
        if (t > 23 && t < 20.4 + D) this.heart(t - D);
        if (this.touched && this.touchOpen && !this.touchDoneT) { this.touchDoneT = t; }
        if (this.touchDoneT && t - this.touchDoneT > 1.2 && this.cue < 8) { this.cue = 8; this.touchDoneT = 0; }
        // 코너 → 가운데: 내 자리를 경기 시작 자리(원점)로 옮긴다
        const k = ease((t - 10.4 - D) / 1.8);
        this.place(0, 0, lerp(3.1, 0, k), 0, t > 10.4 + D && t < 12.2 + D ? -Math.abs(Math.sin(t * 5.2)) * 0.02 : 0);
        // 심판: 가운데에서 둘 사이 옆으로
        const r = this.ref.g;
        const rx = lerp(0.9, 1.45, k), rz = lerp(-0.6, -1.25, k);
        r.position.set(rx, Math.sin(tt * 1.8) * 0.006, rz);
        const cl = g.camLocal;
        r.rotation.y = Math.atan2(cl.x - rx, cl.z - rz) * 0.6 + (-Math.PI / 2) * 0.4;
        this.refFight = Math.max(0, (this.refFight || 0) - dt * 0.6);
        this.setRefPose(this.refFight > 0 ? Math.min(1, this.refFight * 2) : 0);
        return;
      }
    }

    // 경기 중 심판은 케이지 가장자리에서 둘을 지켜본다
    // 플래시: rate = 초당 번쩍이는 수
    flashTick(dt) {
      const f = this.flash; if (!f) return;
      const c = f.col, dec = Math.exp(-dt * 22);
      let any = false;
      for (let i = 0; i < c.length; i++) { c[i] *= dec; if (c[i] > 0.01) any = true; }
      let n = f.rate * dt; f.acc = (f.acc || 0) + n; n = Math.floor(f.acc); f.acc -= n;
      for (let j = 0; j < n; j++) { const i = (Math.random() * f.N) | 0; c[i * 3] = c[i * 3 + 1] = 2.2; c[i * 3 + 2] = 2.4; any = true; }
      f.pts.geometry.attributes.color.needsUpdate = true;
      f.pts.visible = any;
      f.rate = Math.max(f.base || 0, f.rate - dt * 25);
    }
    flashBurst(r) { if (this.flash) this.flash.rate = Math.max(this.flash.rate, r); }

    heart(t) {
      const g = this.g;
      if (!g.audio) return;
      const k = Math.min(1, (t - 6.5) / 12), bpm = 78 + 50 * k;
      if (this.hbNext && t < this.hbNext) return;
      this.hbNext = t + 60 / bpm;
      const now = g.audio.currentTime, v = 0.18 + 0.32 * k;
      for (const [dt, a] of [[0, 1], [0.16, 0.7]]) {
        const o = g.audio.createOscillator(), gg = g.audio.createGain();
        o.type = 'sine'; o.frequency.setValueAtTime(62, now + dt); o.frequency.exponentialRampToValueAtTime(38, now + dt + 0.12);
        gg.gain.setValueAtTime(0.0001, now + dt); gg.gain.exponentialRampToValueAtTime(v * a, now + dt + 0.012); gg.gain.exponentialRampToValueAtTime(0.0001, now + dt + 0.16);
        o.connect(gg).connect(g.master); o.start(now + dt); o.stop(now + dt + 0.2);
      }
    }

    // 내 숨소리: 많이 치고 움직일수록 숨이 거칠고 빨라진다. 주먹을 낼 때마다 짧게 '츳' 하고 내뱉는다
    breathe(limbs, t) {
      const g = this.g, b = this.br || (this.br = { e: 0, next: t + 2000, prevT: t, inh: true, fast: {} });
      const dt = Math.min(0.2, (t - b.prevT) / 1000); b.prevT = t;
      if (!g.audio || g.calT >= 0 || this.breathOff) return;
      let work = 0;
      for (const key of ['leftHand', 'rightHand', 'leftFoot', 'rightFoot']) {
        const l = limbs[key]; if (!l || !l.visible) continue;
        const sp = l.speed || 0;
        if (sp > 2.5) work += sp - 2;
        const f = sp > 4.2;
        if (f && !b.fast[key] && t - (b.lastSnap || 0) > 180) { b.lastSnap = t; try { g.burst(2600, 0.8, 0.07, 0.05, 'bandpass', g.audio.currentTime, 1700); } catch (e) { /* */ } }
        b.fast[key] = f;
      }
      b.e = Math.min(1, Math.max(0, b.e + work * dt * 0.25 - dt * 0.035));
      if (t < b.next) return;
      const e = b.e, now = g.audio.currentTime;
      const dur = b.inh ? 0.55 - 0.25 * e : 0.6 - 0.3 * e, vol = 0.012 + 0.07 * e;
      try { g.burst(b.inh ? 900 : 650, 0.6, dur, vol, 'bandpass', now, b.inh ? 1300 : 420); } catch (e2) { /* */ }
      b.next = t + (dur + (b.inh ? 0.15 : 0.9 - 0.6 * e)) * 1000;
      b.inh = !b.inh;
    }

    // 경기 중 내 코너 코치의 외침: 손이 내려가 있거나, 오래 안 치거나, 뻗은 손을 안 거두거나, 연타가 들어가면
    corner(limbs, t, hits) {
      const g = this.g, c = this.cs || (this.cs = { say: t + 6000, low: 0, idle: t, ext: 0, streak: [], prevT: t });
      const dt = Math.min(0.2, (t - c.prevT) / 1000); c.prevT = t;
      if (g.koT >= 0) {
        // KO 뒤에 두 손을 번쩍 들면 관중이 더 크게 환호한다
        const L0 = limbs.leftHand, R0 = limbs.rightHand;
        if (!c.cheered && g.koT > 0.8 && L0 && R0 && L0.visible && R0.visible && L0.pos.y > 0.08 && R0.pos.y > 0.08) {
          c.cheered = true; this.roar(1.4, 3.5); this.crowd(0.32, 9000, 0.3); this.flashBurst(180);
        }
        c.idle = t; c.low = 0; return;
      }
      c.cheered = false;
      if (g.calT >= 0) { c.idle = t; c.low = 0; return; }
      if ((g.hurt || 0) < 0.05) c.fin = false;
      const L = limbs.leftHand, R = limbs.rightHand;
      if (!L || !R || !L.visible || !R.visible) return;
      const fast = (L.speed || 0) > 2.5 || (R.speed || 0) > 2.5;
      if (fast || hits.length) c.idle = t;
      const low = L.pos.y < -0.42 && R.pos.y < -0.42 && !fast;
      c.low = low ? c.low + dt : 0;
      const ext = (L.reach || 0) > 0.42 || (R.reach || 0) > 0.42;
      c.ext = ext && !fast ? c.ext + dt : 0;
      for (const h of hits) c.streak.push(t);
      c.streak = c.streak.filter((x) => t - x < 1600);
      if (g.oppGuard && g.oppGuard.mode === 'mid') c.tip = null;
      if (t < c.say) return;
      let line = null;
      if ((g.hurt || 0) > 0.5 && !c.fin) { line = ['비틀거린다, 끝내!', '지금이야, 몰아쳐!'][Math.floor(t / 1000) % 2]; c.fin = true; this.crowd && this.crowd(0.12, 2500, 0.4); }
      else if (c.streak.length >= 3) { line = ['좋아, 그거야!', '계속 몰아붙여!', '좋아, 연타!'][Math.floor(t / 1000) % 3]; c.streak.length = 0; }
      else if (g.oppGuard && g.oppGuard.mode === 'high' && g.oppGuard.h > 0.7 && c.tip !== 'high') { line = ['얼굴 막았다, 몸통 쳐!', '가드 올렸어, 보디!'][Math.floor(t / 1000) % 2]; c.tip = 'high'; }
      else if (g.oppGuard && g.oppGuard.mode === 'low' && g.oppGuard.l > 0.7 && c.tip !== 'low') { line = ['손 내렸다, 얼굴!', '얼굴 비었어, 쳐!'][Math.floor(t / 1000) % 2]; c.tip = 'low'; }
      else if (t - c.idle > 7000) line = ['잽 던져! 거리 재!', '먼저 쳐! 잽!', '움직여, 머리 흔들고!'][Math.floor(t / 1000) % 3];
      if (!line) return;
      this.speak(line, 'coach');
      this.caption(undefined, '코치: ' + line);
      clearTimeout(this.csT); this.csT = setTimeout(() => this.caption(undefined, ''), 1800);
      c.say = t + 3500; c.idle = t; c.low = 0; c.ext = 0;
    }

    // KO: 심판이 뛰어들어 경기를 멈추고, 종이 울리고, 아나운서가 승자를 부른다
    onKO() {
      this.koS = { t: 0, cue: 0 };
      if (this.cs) this.cs.cheered = false;
      this.bell(3);
      this.roar(1.2, 4);
      this.flashBurst(140);
      this.crowd(0.3, 9000, 0.3);
    }
    koUpdate(dt) {
      const s = this.koS, g = this.g;
      if (g.koT < 0) { this.koS = null; this.lower(null); this.caption('', ''); this.setRefPose(0); this.crowd(0.035, 9000, 2); return; }
      s.t += dt;
      const cues = [
        [0.4, () => this.speak('그만!', 'ref')],
        [2.2, () => { this.caption(undefined, '심판이 경기를 중단했습니다'); }],
        [3.4, () => { const el = Math.max(1, Math.round((Date.now() - (this.fightT0 || Date.now())) / 1000)), rd = Math.floor(el / 300) + 1, mm = Math.floor((el % 300) / 60), ss = el % 60;
          this.speak(root.PFC_VOICE && this.recVoice !== false ? '레퍼리 스톱! 케이오 승! 승자, 홍코너 도전자!' : `레퍼리 스톱! ${rd}라운드 ${mm ? mm + '분 ' : ''}${ss}초, 케이오 승! 승자, 홍코너 도전자!`, 'ann'); this.lower('RED', 'YOU', `KO 승 · ${rd}R ${mm}:${String(ss).padStart(2, '0')}`); this.roar(1, 3); this.crowd(0.12, 9000, 2.5); this.fightT0 = Date.now() + 4000; }],
        [6.6, () => { this.lower(null); this.caption(undefined, ''); }],
      ];
      while (s.cue < cues.length && s.t >= cues[s.cue][0]) cues[s.cue++][1]();
    }
    referee(dt, tt) {
      const r = this.ref.g, g = this.g;
      this.flashTick(dt);
      if (this.koS) {
        this.koUpdate(dt);
        if (this.koS) {
          // 쓰러진 상대 옆으로 뛰어든다
          const o = g.opp.position, sx = o.x > 0.6 ? -1 : 1, tx = o.x + 0.9 * sx, tz = o.z - 0.9;
          r.position.x += (tx - r.position.x) * Math.min(1, dt * 3.5);
          r.position.z += (tz - r.position.z) * Math.min(1, dt * 3.5);
          r.position.y = 0;
          r.rotation.y = Math.atan2(g.camLocal.x - r.position.x, g.camLocal.z - r.position.z);
          // 두 팔을 머리 위로 흔들어 경기 끝을 알린다
          const t = this.koS.t, k = Math.min(1, t / 0.35) * (t < 3.2 ? 1 : Math.max(0, 1 - (t - 3.2) / 0.5));
          const A = +(root.REF_A || 0.5), F = +(root.REF_F || 2.3), w = Math.sin(t * 9) * 0.25 * k;
          this.ref.armL.rotation.set(lerp(A, -1.9, k) + w, 0, 0.08 + 0.12 * k);
          this.ref.armR.rotation.set(lerp(A, -1.9, k) - w, 0, -0.08 - 0.12 * k);
          this.ref.foreL.rotation.set(lerp(F, 0.3, k), 0, 0); this.ref.foreR.rotation.set(lerp(F, 0.3, k), 0, 0);
          return;
        }
      }
      // 심판은 두 선수 옆 2.7m쯤, 상대 뒤쪽으로 물러난 자리를 지킨다 (내가 움직여도 화면 앞을 막지 않는다)
      const cx = (g.camLocal.x + g.opp.position.x) * 0.5, cz = (g.camLocal.z + g.opp.position.z) * 0.5;
      const want = { x: cx + 2.7 + Math.sin(tt * 0.21) * 0.3, z: cz - 2.3 + Math.sin(tt * 0.17) * 0.4 };
      r.position.x += (want.x - r.position.x) * Math.min(1, dt * 1.6);
      r.position.z += (want.z - r.position.z) * Math.min(1, dt * 1.6);
      r.position.y = Math.sin(tt * 1.8) * 0.006;
      const mid = { x: (g.opp.position.x) * 0.5, z: g.opp.position.z * 0.5 };
      r.rotation.y = Math.atan2(mid.x - r.position.x, mid.z - r.position.z);
    }
  }

  root.PreFight = PreFight;
})(window);
