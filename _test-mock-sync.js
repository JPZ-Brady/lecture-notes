/*
 * 自测：离线样例（make-notes.js --mock）不进学习台。
 *   node _test-mock-sync.js
 * 不联网；只在系统临时目录里造假笔记，不碰真实的 笔记\ 和 ..\English Learning\。
 * 背景（2026-12-18）：README 快速上手里的 --mock 曾把样例卡写进 ../English Learning/notes-cards.js；
 * 之后每次正常同步，全量重建也会把 笔记\示例课程（离线测试）\ 里的样例卡再带回去。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { parseArgs } = require('./make-notes.js');
const sync = require('./sync-fsrs.js');

let fails = 0;
function check(name, fn) {
  try { fn(); console.log('√ ' + name); } catch (e) { fails++; console.log('✗ ' + name + '：' + e.message); }
}

check('--mock 自动等于 --no-sync', () => assert.strictEqual(parseArgs(['--mock']).noSync, true));
check('普通运行照常同步', () => assert.ok(!parseArgs(['录音稿/x.txt']).noSync));
check('显式 --no-sync 仍然有效', () => assert.strictEqual(parseArgs(['--no-sync']).noSync, true));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-sync-'));
try {
  const put = (rel, obj) => {
    const p = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(obj), 'utf8');
  };
  const note = (course, term, q) => ({
    course: course, title: course, bilingual: [],
    terms: [{ en: term, zh: '测试' }], qa: [{ q: q, a: 'answer' }],
  });
  put(sync.MOCK_COURSE + '/2026-12-18/' + sync.MOCK_COURSE + '_2026-12-18.json',
    note(sync.MOCK_COURSE, 'zzmock sample term', 'zzmock sample question?'));
  put('DEMO1001M/2026-12-01/DEMO1001M_2026-12-01.json',
    note('DEMO1001M', 'zzreal lecture term', 'zzreal lecture question?'));

  const r = sync.build({ notesDir: tmp });
  const all = JSON.stringify(r.terms) + JSON.stringify(r.qas);
  check('样例课程被跳过（1 份）', () => assert.strictEqual(r.skippedMock, 1));
  check('真课照常扫描（1 份）', () => assert.strictEqual(r.scanned, 1));
  check('词库里没有样例卡', () => assert.ok(!/zzmock/.test(all), all));
  check('真课的术语卡和问答卡都在', () => assert.ok(/zzreal lecture term/.test(all) && /zzreal lecture question/.test(all), all));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (fails) { console.log('[X] ' + fails + ' 项失败'); process.exit(1); }
console.log('[√] 全部通过');
