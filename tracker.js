// 웹캠 추적기: 몸(33개 관절) + 양손(손가락 21개 관절씩) + 얼굴을 한 번에 잡는다.
// MediaPipe Holistic을 쓰고, 불러오지 못하면 몸만 잡는 Pose로 내려간다.
(function (root) {
  'use strict';

  const CDN = root.MP_BASE || 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0';
  const MODELS = 'https://storage.googleapis.com/mediapipe-models';
  const HOLISTIC = MODELS + '/holistic_landmarker/holistic_landmarker/float16/latest/holistic_landmarker.task';
  const POSE = MODELS + '/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';

  // 손가락 뼈 연결 (0 손목, 4 엄지 끝, 8 검지 끝, 12 중지 끝, 16 약지 끝, 20 새끼 끝)
  const HAND_BONES = [
    [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
  ];
  const BODY_BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];

  /**
   * @param {object} opts { hands: true면 손가락·얼굴까지 (기본), false면 몸만 }
   * @returns {Promise<{mode, detect(video, nowMs)}>}
   *   detect 결과: { lm, world, hands: { left: {lm, world} | null, right: ... } } 또는 사람이 없으면 null
   */
  async function createTracker(opts = {}) {
    const mp = await import(CDN + '/vision_bundle.mjs');
    const fileset = await mp.FilesetResolver.forVisionTasks(CDN + '/wasm');
    const wantHands = opts.hands !== false;
    const make = async (Cls, model, extra) => {
      const o = (delegate) => Object.assign({ baseOptions: { modelAssetPath: model, delegate }, runningMode: 'VIDEO' }, extra);
      try {
        return await Cls.createFromOptions(fileset, o('GPU'));
      } catch (e) {
        console.warn('GPU 사용 실패, CPU로 전환', e);
        return await Cls.createFromOptions(fileset, o('CPU'));
      }
    };

    if (wantHands && mp.HolisticLandmarker) {
      try {
        const h = await make(mp.HolisticLandmarker, HOLISTIC, {});
        return {
          mode: 'holistic',
          detect(video, now) {
            const r = h.detectForVideo(video, now);
            const lm = r.poseLandmarks && r.poseLandmarks[0], world = r.poseWorldLandmarks && r.poseWorldLandmarks[0];
            if (!lm || !world) return null;
            const hand = (a, b) => (a && a[0] && b && b[0] ? { lm: a[0], world: b[0] } : null);
            return {
              lm, world,
              hands: { left: hand(r.leftHandLandmarks, r.leftHandWorldLandmarks), right: hand(r.rightHandLandmarks, r.rightHandWorldLandmarks), face: (r.faceLandmarks && r.faceLandmarks[0]) || null },
            };
          },
        };
      } catch (e) {
        console.warn('손가락 추적 모델을 불러오지 못해 몸만 추적합니다', e);
      }
    }
    const p = await make(mp.PoseLandmarker, POSE, { numPoses: 1 });
    return {
      mode: 'pose',
      detect(video, now) {
        const r = p.detectForVideo(video, now);
        const lm = r.landmarks[0], world = r.worldLandmarks[0];
        return lm && world ? { lm, world, hands: { left: null, right: null } } : null;
      },
    };
  }

  // 작은 화면에 뼈대를 그린다 (좌우 반전은 호출하는 쪽에서 한다)
  function drawSkeleton(ctx, w, h, res, color = '#ff4d3d') {
    const line = (pts, bones, width, minVis) => {
      ctx.lineWidth = width;
      for (const [a, b] of bones) {
        const p = pts[a], q = pts[b];
        if (!p || !q) continue;
        if (minVis && ((p.visibility !== undefined && p.visibility < minVis) || (q.visibility !== undefined && q.visibility < minVis))) continue;
        ctx.beginPath();
        ctx.moveTo(p.x * w, p.y * h);
        ctx.lineTo(q.x * w, q.y * h);
        ctx.stroke();
      }
    };
    ctx.strokeStyle = color;
    line(res.lm, BODY_BONES, 4, 0.5);
    if (res.hands) {
      ctx.strokeStyle = '#ffd166';
      for (const s of ['left', 'right']) if (res.hands[s]) line(res.hands[s].lm, HAND_BONES, 2, 0);
    }
    // 머리: 코와 두 귀
    const n = res.lm[0];
    if (n && (n.visibility === undefined || n.visibility > 0.5)) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(n.x * w, n.y * h, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  root.createTracker = createTracker;
  root.drawSkeleton = drawSkeleton;
  root.HAND_BONES = HAND_BONES;
})(window);
