// 기준값 자동 조정: 시뮬레이션 케이스를 반복해서 돌리며 정확도가 가장 높은 값을 찾는다 (좌표 하강법).
'use strict';
const fs = require('fs');
const path = require('path');
const MoveDetector = require(path.join(__dirname, '..', 'detector.js'));
const { makeCase, STRIKES, DEFENSE, NEGATIVES } = require('./sim.js');
const { runCase } = require('./evaluate.js');

const N = +process.argv[2] || 3000;
const PASSES = +process.argv[3] || 2;
const SEED = 100000;
const WEIGHTED = [...STRIKES, ...STRIKES, ...STRIKES, ...DEFENSE, ...DEFENSE, ...NEGATIVES];
const cases = [];
for (let i = 0; i < N; i++) cases.push(makeCase(SEED + i, WEIGHTED[i % WEIGHTED.length]));

const score = (params) => {
  let ok = 0;
  for (const c of cases) if (runCase(c, params).ok) ok++;
  return ok / cases.length;
};

const SKIP = new Set(['minVis', 'armCooldownMs', 'kickCooldownMs']);
const ONLY = process.argv[5] ? new Set(process.argv[5].split(',')) : null; // 일부 기준값만 조정할 때
const MULT = [0.55, 0.7, 0.82, 0.92, 1.08, 1.2, 1.4, 1.7];
let best = Object.assign({}, MoveDetector.DEFAULTS);
if (fs.existsSync(path.join(__dirname, 'params.json')) && process.argv[4] === 'resume') Object.assign(best, JSON.parse(fs.readFileSync(path.join(__dirname, 'params.json'))));
let bestScore = score(best);
console.log('start', (bestScore * 100).toFixed(2));
let runs = 1;
for (let pass = 0; pass < PASSES; pass++) {
  let improved = false;
  for (const key of Object.keys(best)) {
    if (SKIP.has(key) || (ONLY && !ONLY.has(key))) continue;
    const cur = best[key];
    for (const m of MULT) {
      const v = +(cur * m).toFixed(3);
      if (v === cur) continue;
      const s = score(Object.assign({}, best, { [key]: v }));
      runs++;
      if (s > bestScore + 1e-9) {
        bestScore = s;
        best[key] = v;
        improved = true;
      }
    }
    console.log(`pass ${pass + 1} ${key.padEnd(14)} = ${String(best[key]).padEnd(8)} acc ${(bestScore * 100).toFixed(2)}`);
    fs.writeFileSync(path.join(__dirname, 'params.json'), JSON.stringify(best, null, 2));
  }
  if (!improved) break;
}
console.log('done', (bestScore * 100).toFixed(2), 'evals', runs, 'cases/eval', N, 'total runs', runs * N);
