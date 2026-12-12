// Packs samples/*.csv into app/sample-data.js so the page works by double-clicking it. Run: node tests/build_sample.js
const fs = require('fs'), path = require('path'), S = path.join(__dirname, '../samples');
const read = f => [f, fs.readFileSync(path.join(S, f), 'utf8')];
const all = fs.readdirSync(S).filter(f => f.endsWith('.csv')).sort();
const out = { november: all.filter(f => !f.startsWith('practice')).map(read), october: all.filter(f => f.startsWith('practice')).map(read) };
fs.writeFileSync(path.join(__dirname, '../app/sample-data.js'), '// Made by tests/build_sample.js. All invented data.\nwindow.SAMPLE = ' + JSON.stringify(out).replace(/</g, '\\u003c') + ';\n');
