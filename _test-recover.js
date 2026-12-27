/*
 * _test-recover.js —— 出错时不丢东西、也不假装成功：自测
 *
 * 守住三件事（2026-12-26 复现过的真实缺陷）：
 *   ① 转写用的临时文件要删干净：以前每段 105 分钟的录音会在系统临时目录留下约 200 MB；
 *   ② 空的转写稿不算「达标」：重复次数为 0 曾被当成没有循环幻觉；
 *   ③ 长课分几段生成笔记，一段的 JSON 坏了要重试，其余已经付过钱的段不能丢。
 * 最后四项把整条流程真跑一遍（子进程里跑 make-notes.js），守住「重跑的是哪一份、付了几次钱」。
 *
 * 不联网、不跑 whisper：把 make-notes.js 复制到临时文件夹里跑，whisper 和 DeepSeek 都换成假的，
 * 不碰真实的 录音稿\ 日志\ 和 whisper\。需要 ffmpeg（切段是真切的）。
 * 用法：node _test-recover.js        （全绿退出码 0，有红退出码 1）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const assert = require('assert');

const { findFfmpeg, tempRoot } = require('./make-notes.js');
const ffmpeg = findFfmpeg();
if (!ffmpeg) { console.log('[X] 找不到 ffmpeg：Windows 先运行 安装Whisper.cmd，其他系统装好 ffmpeg 并放进 PATH'); process.exit(1); }

const BOX = fs.realpathSync(fs.mkdtempSync(path.join(tempRoot(), 'test-recover-'))); // 真实路径：临时目录可能是个链接，node 的 __dirname 却是真实路径
const APP = path.join(BOX, 'app'), PARTS = path.join(BOX, 'parts');
const TMP = path.join(BOX, 'whisper', 'tmp'), SYS = path.join(BOX, 'systemp'); // 该用的临时目录、不该用的系统临时目录
const mkfile = (p, body) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
fs.mkdirSync(TMP, { recursive: true });
fs.mkdirSync(SYS);
mkfile(path.join(APP, 'make-notes.js'), fs.readFileSync(path.join(__dirname, 'make-notes.js')));
mkfile(path.join(APP, 'config.json'), JSON.stringify({ ffmpeg: ffmpeg, chunkMinSec: 90, chunkSec: 60 })); // 超过 90 秒就分段，每段 60 秒
mkfile(path.join(BOX, 'whisper', 'src', 'cpu', 'Release', 'whisper-cli.exe'), '');
for (const m of ['ggml-large-v3-turbo-q5_0.bin', 'ggml-base.en.bin']) { // 魔数对、大小够，内容是空的
  mkfile(path.join(BOX, 'whisper', 'models', m), 'lmgg');
  fs.truncateSync(path.join(BOX, 'whisper', 'models', m), 9 * 1024 * 1024);
}
for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = SYS; // 从这里起，系统临时目录就是 SYS

/* ---------- 假的 whisper：每次调用从 script 里取一个结果 ---------- */
let script = null, calls = [];
const realSpawn = cp.spawnSync;
cp.spawnSync = function (cmd, args, opts) {
  if (!/whisper-cli/.test(String(cmd))) return realSpawn(cmd, args, opts);
  const get = (flag) => args[args.indexOf(flag) + 1];
  const call = { n: calls.length, wav: path.basename(get('-f')), model: path.basename(get('-m')), chunk: +((/out(\d+)/.exec(get('-of')) || [])[1] || 0) };
  calls.push(call);
  const r = script(call);
  if (r === 'FAIL') return { status: 1 };
  if (r !== null) { // null：判定没有语音，不写文件
    fs.writeFileSync(get('-of') + '.txt', r, 'utf8');
    fs.writeFileSync(get('-of') + '.srt', r ? M.srtOf(r.match(/[^.]+\./g).map((t, i) => ({ start: i * 2, end: i * 2 + 2, text: t })), 0, 1) : '', 'utf8');
  }
  return { status: 0 };
};
const M = require(path.join(APP, 'make-notes.js'));

/* ---------- 假的 DeepSeek ---------- */
let reply = null, asked = [];
global.fetch = async (url, req) => {
  const text = JSON.parse(req.body).messages[1].content;
  const part = +((/第 (\d+)\/\d+ 段/.exec(text) || [])[1] || 0);
  asked.push(part);
  const r = reply(part, asked.filter((x) => x === part).length);
  if (r.http) return { ok: false, status: r.http, text: async () => 'error' };
  return { ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: r }, finish_reason: 'stop' }] }) };
};
const realTimeout = global.setTimeout;
global.setTimeout = (f, ms, ...a) => realTimeout(f, ms >= 60000 ? ms : 0, ...a); // 失败重试之间不真等
const good = (part) => JSON.stringify({ course: 'DEMO', title: '第 ' + part + ' 段标题', notes: '第 ' + part + ' 段正文',
  keyPoints: ['要点 ' + part], bilingual: [], terms: [], qa: [], todos: [], mindmap: '' });
const BAD = '{"course": "DEMO", "notes": "没写完';

/* ---------- 小工具 ---------- */
let pass = 0, fail = 0, out = '';
const realLog = console.log;
async function check(name, fn) {
  calls = []; asked = []; out = '';
  console.log = (...a) => { out += a.join(' ') + '\n'; };
  try { await fn(); console.log = realLog; pass++; console.log('[√] ' + name); } catch (e) {
    console.log = realLog; fail++; console.log('[X] ' + name + '\n      ' + String(e.message).split('\n').join('\n      '));
  }
}
const left = () => fs.readdirSync(TMP).concat(fs.readdirSync(SYS));
const speech = (seed, n) => Array.from({ length: n }, (x, i) => 'Sentence ' + seed + ' number ' + i + ' explains one more idea about topic ' + (i * 7 + 3) + '.').join(' ');
const LOOP = 'I do not know how to read it. '.repeat(40).trim();
const audio = (name, filter, sec) => {
  const p = path.join(BOX, name);
  M.run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', filter, '-t', String(sec), '-ar', '16000', '-ac', '1', p], 'ffmpeg');
  return p;
};
const IN = path.join(APP, '录音稿');
const inFile = (f) => fs.readFileSync(path.join(IN, f), 'utf8');

(async () => {
  const long = audio('long.wav', 'sine=frequency=440', 150);      // 3 段
  const short = audio('short.wav', 'sine=frequency=440', 60);     // 不分段
  const silent = audio('silent.wav', 'anullsrc=r=16000:cl=mono', 60);
  /* 前 20 秒有声、后 40 秒静音：静音占比超过 55% */
  const mostlyQuiet = audio('quiet.wav', "aevalsrc='if(lt(t,20),0.2*sin(2*PI*440*t),0)':s=16000", 60);

  const hole = audio('hole.wav', "aevalsrc='if(between(t,60,120),0,0.2*sin(2*PI*440*t))':s=16000", 150);

  /* ---------- ① 临时文件 ---------- */
  await check('分段转写跑完，临时目录是空的', () => {
    script = (c) => speech('c' + c.chunk, 20);
    M.transcribeAudio(long, 'en', {});
    assert.strictEqual(calls.length, 3, '应该正好每段跑一次');
    assert.deepStrictEqual(left(), []);
  });
  await check('临时音频放在 whisper\\tmp，不进系统临时目录（有的电脑上 ffmpeg 写不进 %TEMP%）', () => {
    const seen = [];
    script = (c) => { seen.push([fs.readdirSync(TMP).length, fs.readdirSync(SYS).length]); return speech('c' + c.chunk, 20); };
    M.transcribeAudio(short, 'en', {});
    assert.deepStrictEqual(seen, [[1, 0]]);
  });
  await check('整段没声音、提前结束时，临时目录也是空的', () => {
    script = () => { throw new Error('不该调用 whisper'); };
    M.transcribeAudio(silent, 'en', {});
    assert.deepStrictEqual(left(), []);
  });
  await check('whisper 全部失败时报错，临时目录是空的，上一次的转写稿还在', () => {
    fs.writeFileSync(path.join(IN, 'long.txt'), 'OLD', 'utf8');
    fs.writeFileSync(path.join(IN, 'short.txt'), 'OLD', 'utf8');
    script = () => 'FAIL';
    assert.throws(() => M.transcribeAudio(long, 'en', {}), /转写失败/);
    assert.throws(() => M.transcribeAudio(short, 'en', {}), /转写失败/);
    assert.deepStrictEqual(left(), []);
    assert.deepStrictEqual([inFile('long.txt'), inFile('short.txt')], ['OLD', 'OLD']);
  });

  /* ---------- ② 质量门 ---------- */
  await check('质量门：空稿、几乎没字、循环重复都不达标；正常讲课达标', () => {
    const gate = (t, d) => M.passesGate(M.scoreText(t, d), d);
    assert.deepStrictEqual([gate('', 600), gate('Thank you.', 600), gate(LOOP, 600), gate(speech('x', 60), 600)], [false, false, false, true]);
    assert.deepStrictEqual([gate('', 0), gate('Thank you.', 0)], [false, true], '时长未知时只看有没有字');
  });
  await check('第一档转出空稿 → 换参数档（不是换模型），用后面有字的那一档，并提醒回听', () => {
    script = (c) => (c.chunk === 1 && c.n === 1 ? '' : speech('c' + c.chunk, 20));
    const r = M.transcribeAudio(long, 'en', {});
    assert.strictEqual(calls.length, 4);
    assert.strictEqual(calls[2].model, calls[1].model);
    assert.notStrictEqual(calls[2].wav, calls[1].wav);
    assert.ok(/c1 number 19/.test(r.text), '第 2 段的内容应该在');
    assert.ok(/前 1 档几乎没转出字、换档后才有/.test(out), out);
    assert.deepStrictEqual([r.gaps, r.doubts], [[], ['1–2 分钟']]);
  });
  await check('有一段怎么试都是空的 → 只试 3 档，标出是哪几分钟，其余段照常保留', () => {
    script = (c) => (c.chunk === 1 ? null : speech('c' + c.chunk, 20));
    const r = M.transcribeAudio(long, 'en', {});
    assert.strictEqual(calls.filter((c) => c.chunk === 1).length, 3);
    assert.strictEqual(r.gaps.length, 1);
    assert.ok(/^1–2 分钟（只有 0 字符/.test(r.gaps[0]), r.gaps[0]);
    assert.ok(/c0 number/.test(r.text) && /c2 number/.test(r.text));
    assert.ok(!/✓ 0 字符/.test(out), '空的一段不能打勾');
  });
  await check('有一段 whisper 一直失败 → 其余段照常保留，失败的那段也标出来', () => {
    script = (c) => (c.chunk === 1 ? 'FAIL' : speech('c' + c.chunk, 20));
    const r = M.transcribeAudio(long, 'en', {});
    assert.deepStrictEqual(r.gaps, ['1–2 分钟（转写失败）']);
    assert.ok(/c0 number/.test(r.text) && /c2 number/.test(r.text));
  });
  await check('中间一段没有声音 → 不跑 whisper，但要标出是哪几分钟', () => {
    script = (c) => speech('c' + c.chunk, 20);
    const r = M.transcribeAudio(hole, 'en', {});
    assert.deepStrictEqual([calls.map((c) => c.chunk), r.gaps], [[0, 2], ['1–2 分钟（几乎没有声音）']]);
  });
  await check('大半是静音的录音，转不出字是正常的：不反复重试，但照样标出来', () => {
    script = () => 'Thank you.';
    const r = M.transcribeAudio(mostlyQuiet, 'en', {});
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(r.gaps.length, 1);
  });
  await check('空稿不会顶掉带重复的真稿；文本和字幕取自同一档', () => {
    script = (c) => (c.n === 0 ? speech('real', 15) + ' ' + LOOP : null);
    const r = M.transcribeAudio(short, 'en', {});
    assert.deepStrictEqual(r.attempts.slice(1).map((a) => a.chars), [0, 0, 0], '没写文件的一档不能捡到上一档的结果');
    assert.ok(/real number 14/.test(r.text), r.text.slice(0, 80));
    assert.ok(/real number 14/.test(inFile('short.srt')), '字幕应该来自同一档');
  });
  await check('整条都是空的 → 不说「转写完成」，也不会把上一次的转写稿当成这次的结果', () => {
    fs.writeFileSync(path.join(IN, 'short.txt'), 'OLD', 'utf8');
    script = () => null;
    const r = M.transcribeAudio(short, 'en', {});
    assert.strictEqual(r.text, '');
    assert.ok(/转写稿是空的/.test(out) && !/转写完成/.test(out), out);
  });

  /* ---------- ③ 分段生成笔记 ---------- */
  const line = (i) => '[' + String(Math.floor(i / 6)).padStart(2, '0') + ':' + String((i % 6) * 10).padStart(2, '0') + '] ' + 'word '.repeat(20);
  const lesson = Array.from({ length: 480 }, (x, i) => line(i)).join('\n');  // 约 5.2 万字符 → 3 段
  const run = (o) => M.runAnalysis('key', 'DEMO', lesson, true, Object.assign({ partsDir: PARTS }, o));
  const saved = () => (fs.existsSync(PARTS) ? fs.readdirSync(PARTS) : []);
  const all = (d) => [1, 2, 3].map((n) => d.notes.indexOf('第 ' + n + ' 段正文') >= 0);

  await check('短稿：JSON 坏一次 → 自动重问，成功', async () => {
    reply = (p, n) => (n === 1 ? BAD : good(0));
    const d = await M.runAnalysis('key', 'DEMO', 'short text', false);
    assert.strictEqual(asked.length, 2);
    assert.strictEqual(d.notes, '第 0 段正文');
  });
  await check('长稿：第 2 段坏一次 → 只重问第 2 段，三段都在', async () => {
    reply = (p, n) => (p === 2 && n === 1 ? BAD : good(p));
    const d = await run();
    assert.deepStrictEqual(asked, [1, 2, 2, 3]);
    assert.deepStrictEqual(all(d), [true, true, true]);
    assert.deepStrictEqual(saved(), [path.basename(d.partsFile)]);
    assert.ok(!/partsFile/.test(JSON.stringify(d)), '暂存路径不能写进笔记 JSON');
    fs.rmSync(d.partsFile); // main 在笔记写好之后做这件事
  });
  await check('长稿：第 2 段一直坏 → 报错说明是哪一段；重跑只为第 2 段付费', async () => {
    reply = (p) => (p === 2 ? BAD : good(p));
    await assert.rejects(run(), /第 2\/3 段（\[\d+:\d\d\] 到 \[\d+:\d\d\]）.*其余 2 段已存好/);
    assert.deepStrictEqual(asked, [1, 2, 2, 3]);
    asked = []; reply = good;
    const d = await run();
    assert.deepStrictEqual(asked, [2]);
    assert.deepStrictEqual(all(d), [true, true, true]);
    fs.rmSync(d.partsFile);
  });
  await check('--force：缺第 1 段也能出笔记，标题取后面的段，缺口写进正文，暂存留着等补', async () => {
    reply = (p) => (p === 1 ? BAD : good(p));
    const d = await run({ force: true });
    assert.deepStrictEqual(all(d), [false, true, true]);
    assert.ok(/这一部分没有生成出来：第 1\/3 段/.test(d.notes), d.notes);
    assert.strictEqual(d.title, '第 2 段标题');
    assert.strictEqual(d.partsFile, null);
    assert.strictEqual(saved().length, 1);
    fs.rmSync(path.join(PARTS, saved()[0]));
  });
  await check('返回的 JSON 合法但是空的，也算没生成出来', async () => {
    reply = (p, n) => (p === 2 && n === 1 ? '{}' : good(p));
    const d = await run();
    assert.deepStrictEqual(asked, [1, 2, 2, 3]);
    assert.deepStrictEqual(all(d), [true, true, true]);
    fs.rmSync(d.partsFile);
  });
  await check('只有第 2 段被接口拒绝（HTTP 400）→ 后面的段照做，--force 能出笔记', async () => {
    reply = (p) => (p === 2 ? { http: 400 } : good(p));
    const d = await run({ force: true });
    assert.deepStrictEqual(all(d), [true, false, true]);
    fs.rmSync(path.join(PARTS, saved()[0]));
  });
  await check('暂存只给同一份转写稿用：换了内容、或有没有时间戳不同，都要重新生成', async () => {
    reply = (p) => (p === 2 ? BAD : good(p));
    await assert.rejects(run());
    reply = good;
    for (const [text, ts] of [[lesson.replace('word', 'fixed'), true], [lesson, false]]) {
      asked = [];
      const d = await M.runAnalysis('key', 'DEMO', text, ts, { partsDir: PARTS });
      assert.deepStrictEqual(asked, [1, 2, 3]);
      fs.rmSync(d.partsFile);
    }
    fs.writeFileSync(path.join(PARTS, saved()[0]), '{"parts": {"1": 5, "2": nu');  // 文件坏了：当作没有，不能崩
    asked = [];
    fs.rmSync((await run()).partsFile);
    assert.deepStrictEqual(asked, [1, 2, 3]);
  });
  await check('分段结果存不上时，不能说「已存好」', async () => {
    mkfile(path.join(BOX, 'not-a-dir'), '');
    reply = (p) => (p === 2 ? BAD : good(p));
    await assert.rejects(run({ partsDir: path.join(BOX, 'not-a-dir') }), (e) => /2 段没存上/.test(e.message) && !/已存好/.test(e.message));
  });
  await check('接口中途失败（没余额）→ 马上停，已生成的段存好，重跑从第 2 段开始', async () => {
    reply = (p) => (p === 2 ? { http: 402 } : good(p));
    await assert.rejects(run(), /HTTP 402/);
    assert.ok(asked.indexOf(3) < 0, '第 3 段不该再调用');
    asked = []; reply = good;
    const d = await run();
    assert.deepStrictEqual(asked, [2, 3]);
    assert.deepStrictEqual(all(d), [true, true, true]);
    fs.rmSync(d.partsFile);
  });

  /* ---------- 课件回改：只有数字的片段不当定位用 ---------- */
  await check('课件回改：片段只有「30%」就不改、并写明原因；带上文字的照改', () => {
    const mk = () => ({ notes: '迟交每天扣 30%', keyPoints: [], terms: [], qa: [], bilingual: [] });
    const patch = (find, replace) => [{ item: '权重', verdict: 'fixed', patches: [{ find: find, replace: replace }] }];
    const a = mk(), ra = M.applyHandoutPatches(a, patch('30%', '20%'));
    assert.strictEqual(a.notes, '迟交每天扣 30%');
    assert.ok(ra.skipped.length === 1 && /只有数字/.test(ra.skipped[0].reason));
    const b = mk();
    M.applyHandoutPatches(b, patch('每天扣 30%', '每天扣 5%'));
    assert.strictEqual(b.notes, '迟交每天扣 5%');
  });

  /* ---------- 整条流程：子进程里跑 make-notes.js ---------- */
  mkfile(path.join(BOX, 'stub.js'), `
    const cp = require('child_process'), fs = require('fs'), real = cp.spawnSync, plan = JSON.parse(process.env.PLAN);
    cp.spawn = () => ({ unref() {} }); // 不打开浏览器
    cp.spawnSync = (cmd, args, o) => {
      if (!/whisper-cli/.test(cmd)) return real(cmd, args, o);
      const out = args[args.indexOf('-of') + 1], text = plan.whisper[+((/out(\\d+)/.exec(out) || [])[1] || 0)];
      if (text) {
        fs.writeFileSync(out + '.txt', text);
        fs.writeFileSync(out + '.srt', require(process.argv[1]).srtOf(text.match(/[^.]+\\./g).map((t, i) => ({ start: i / 4, end: i / 4 + 0.2, text: t })), 0, 1));
      }
      return { status: 0 };
    };
    global.fetch = async (url, req) => {
      const part = +((/第 (\\d+)\\/\\d+ 段/.exec(JSON.parse(req.body).messages[1].content) || [])[1] || 0);
      console.log('[api] ' + part);
      const content = part === plan.bad ? '{"notes": "没写完' : JSON.stringify({ course: 'DEMO', title: 'T', notes: '第 ' + part + ' 段正文', keyPoints: ['要点'] });
      return { ok: true, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) };
    };`);
  const main = (plan, ...args) => {
    const env = Object.assign({}, process.env, { PLAN: JSON.stringify(plan), DEEPSEEK_API_KEY: plan.noKey ? '' : 'x', DSH_HOME: '', HOME: BOX, USERPROFILE: BOX,
      NODE_OPTIONS: '--require "' + path.join(BOX, 'stub.js').replace(/\\/g, '/') + '"' }); // 批量模式再起的子进程也要用假的
    const r = realSpawn(process.execPath, [path.join(APP, 'make-notes.js'), ...args, '--no-sync', '--no-pick'], { encoding: 'utf8', env });
    return { code: r.status, out: r.stdout + r.stderr, api: (r.stdout.match(/\[api\] \d+/g) || []).map((x) => +x.slice(6)) };
  };
  // 从输出里取出它让用户照抄的那条命令的参数
  const printed = (r) => (/生成笔记\.cmd (.+)/.exec(r.out)[1].match(/"[^"]*"|\S+/g)).map((x) => x.replace(/"/g, ''));
  // 每句话都不同，不然会被当成循环幻觉（判重时不看数字，所以用假词）
  const word = (n) => 'xx'.replace(/x/g, () => { n = (n * 7919 + 13) % 10007; return 'bdfgklmnprst'[n % 12] + 'aeiou'[n % 5]; });
  const talk = (from, n) => Array.from({ length: n || 480 }, (x, i) => Array.from({ length: 10 }, (y, k) => word(from + i * 10 + k)).join(' ') + '.').join(' ');
  const inbox = (rel, src) => { mkfile(path.join(APP, '录音', rel), fs.readFileSync(src)); return path.join(APP, '录音', rel); };
  const notesDir = path.join(APP, '笔记');
  const made = () => (fs.existsSync(notesDir) ? fs.readdirSync(notesDir, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).filter((f) => /\.md$/.test(f)) : []);

  await check('整篇都是循环幻觉 → 不生成笔记，不调用付费接口', () => {
    const r = main({ whisper: [LOOP] }, '--audio', short);
    assert.deepStrictEqual([r.code, r.api], [4, []], r.out);
  });
  await check('长课第 2 段失败 → 照抄提示的命令重跑：同一节课、同一个文件夹、只补第 2 段；缺口写进笔记，补齐后暂存删掉', () => {
    const whisper = [talk(0), null, talk(5000)];
    const stash = () => fs.readdirSync(path.join(APP, '日志')).filter((f) => /^分段暂存_/.test(f)).length;
    const notes = () => fs.readFileSync(path.join(notesDir, made()[0]), 'utf8');
    fs.rmSync(path.join(APP, '日志'), { recursive: true, force: true });
    const r1 = main({ whisper, bad: 2 }, '--audio', inbox('DEMO1006M/voice.wav', long), '--date', '2026-10-05 10:00');
    assert.deepStrictEqual([r1.code, r1.api, stash()], [1, [1, 2, 2, 3], 1], r1.out);
    assert.ok(/移进 录音\\已处理/.test(r1.out), '录音还在收件箱，要提醒');
    const newer = path.join(IN, '后一节课.txt');  // 批量跑：失败的那节之后，又转写了别的课
    fs.writeFileSync(newer, speech('other', 50));
    fs.utimesSync(newer, new Date(Date.now() + 60000), new Date(Date.now() + 60000));

    const r2 = main({ whisper: [], bad: 2 }, ...printed(r1), '--force');
    assert.deepStrictEqual([r2.code, r2.api, stash(), made()], [0, [2, 2], 1, ['DEMO1006M/2026-10-05/DEMO1006M_2026-10-05.md']], r2.out);
    assert.ok(/几乎没有转出文字.*1–2 分钟/.test(notes()) && /没有生成出来：第 2\/3 段/.test(notes()), notes().slice(0, 400));

    const r3 = main({ whisper: [] }, path.join(IN, 'DEMO1006M', '2026-10-05', 'DEMO1006M_2026-10-05.txt'));
    assert.deepStrictEqual([r3.code, r3.api, stash(), made().length], [0, [2], 0, 1], r3.out);
    assert.ok(/几乎没有转出文字.*1–2 分钟/.test(notes()) && !/没有生成出来/.test(notes()), notes().slice(0, 400));
    assert.ok(fs.existsSync(newer), '别的课的转写稿不能动');
    fs.rmSync(path.join(APP, '录音'), { recursive: true });
  });
  await check('不是英文课：提示的命令带上 --lang，照抄就能出笔记', () => {
    const zh = Array.from({ length: 60 }, (x, i) => '甲乙丙丁戊己庚辛'[i % 8] + '子丑寅卯辰巳午'[i % 7] + '这一点讲的是第' + word(i) + '个概念的来历.').join(' ');
    const r1 = main({ whisper: [zh], bad: 0 }, '--audio', short, '--lang', 'zh');
    assert.deepStrictEqual([r1.code, r1.api], [1, [0, 0]], r1.out);
    const r2 = main({ whisper: [] }, ...printed(r1));
    assert.deepStrictEqual([r2.code, r2.api], [0, [0]], r2.out);
  });
  await check('批量跑：没配 Key 时转写稿照样留下，打印重跑命令，退出码不是 0', () => {
    inbox('x_2026-10-06.wav', short);
    const r = main({ whisper: [talk(0, 40)], noKey: true }, '--all');
    assert.deepStrictEqual([r.code, r.api], [1, []], r.out);
    assert.strictEqual(path.basename(printed(r)[0]), 'x_2026-10-06.txt');
    assert.ok(/失败 1 个/.test(r.out), r.out);
  });

  cp.spawnSync = realSpawn;
  fs.rmSync(BOX, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  console.log('');
  console.log(fail ? ('结论：' + fail + ' 项未通过（通过 ' + pass + '）') : ('全部 ' + pass + ' 项通过'));
  process.exit(fail ? 1 : 0);
})();
