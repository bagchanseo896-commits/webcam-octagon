// params.json의 기준값으로 채점한다: node evalp.js <횟수> <시드>
const fs = require('fs'), path = require('path');
const { evaluate, report } = require('./evaluate.js');
const f = path.join(__dirname, 'params.json');
const params = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)) : undefined;
console.log(report(evaluate(+process.argv[3] || 500000, +process.argv[2] || 2600, params)));
