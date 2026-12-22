// ============================================================
// tests/true-artist.test.mjs — rules, scoring, one phone, absent seats, voids, secrecy, the ink grid, a fuzzer
// and a UI smoke test for 真畫家 (true-artist).   node tests/run.mjs true-artist
// ============================================================

import { test, assert, Sim, HOST, ACT, makePlayers, paths } from './lib.mjs';
import { createBag } from '../js/core/bag.js';
import { mulberry32, clone } from '../js/core/engine-kit.js';
import * as game from '../js/games/true-artist/game.js';
import * as S from '../js/games/true-artist/script.js';
import * as G from '../js/games/true-artist/grid.js';
import { TOPICS } from '../js/data/true-artist-topics.js';

const { engine, config, meta, rules } = game;

// ---------- fixtures ----------

// every topic and clue carries a unique, delimiter-wrapped token so substring leak checks are exact
const BANK = Array.from({ length: 40 }, (_, i) => ({
  w: `題目【T${i}】`, cat: `類別${i % 4}`, level: 1 + (i % 3),
  clues: Array.from({ length: 8 }, (_, j) => `線索【C${i}-${j}】`),
}));
const banks = { 'true-artist': BANK };

function mk(n, seed = 1, over = {}, b = banks, opts = {}) {
  const cfg = { ...config.defaults(n, undefined, { singleDevice: !!opts.singleDevice }), ...over };
  return new Sim(game, { n, seed, banks: b, config: cfg, ...opts });
}

const phase = (sim) => sim.state.phase;
const R = (sim) => sim.state.round;
const G0 = (sim) => R(sim).guesser;
const fakesOf = (sim) => R(sim).painters.filter((p) => p !== R(sim).real);

/** Everybody looks at their card. */
function dealOut(sim) {
  assert.equal(phase(sim), 'deal');
  for (const p of [G0(sim), ...R(sim).painters]) sim.act(p, { type: 'ready' });
  assert.equal(phase(sim), 'draw');
}
/** Everybody draws and taps 畫好喇. */
function drawOut(sim) {
  for (const p of R(sim).painters) sim.act(p, { type: 'done' });
  assert.notEqual(phase(sim), 'draw');
}
/** Every painter explains, in whatever order the mode asks. */
function explainOut(sim) {
  let guard = 0;
  while (phase(sim) === 'explain' && guard++ < 30) {
    const r = R(sim);
    const mode = sim.state.cfg.speakOrder;
    if (mode === 'free') {
      const p = r.painters.find((x) => !r.spoken.includes(x));
      sim.act(p, { type: 'done' });
    } else if (mode === 'judge') {
      if (!r.speaker) sim.act(G0(sim), { type: 'call', target: r.painters.find((x) => !r.spoken.includes(x)) });
      else sim.act(r.speaker, { type: 'done', turn: r.turnNo });
    } else sim.act(r.speaker, { type: 'done', turn: r.turnNo });
  }
  assert.equal(phase(sim), 'guess');
}
function toGuess(sim) {
  dealOut(sim);
  drawOut(sim);
  if (phase(sim) === 'explain') explainOut(sim);
  assert.equal(phase(sim), 'guess');
}

// ---------- meta, rules, bank ----------

test('true-artist: meta, rules and engine shape', () => {
  assert.equal(meta.id, 'true-artist');
  assert.equal(meta.name, '真畫家');
  assert.deepEqual(meta.players, [4, 10]);
  assert.deepEqual(meta.minutes, [15, 30]);
  assert.equal(meta.singleDevice, 'full');
  assert.equal(meta.narration, 'optional');
  assert.deepEqual(meta.banks, ['true-artist']);
  assert.equal(meta.paperMode, true);
  assert.deepEqual(rules.roles.map((r) => r.id), ['guesser', 'real', 'fake']);
  assert.ok(rules.quick.length <= 6 && rules.quick.every((l) => l.length <= 40), 'quick rules: ≤ 6 short lines');
  for (const r of rules.roles) assert.match(r.text, /做乜：.*點贏：/, `${r.id}: 做乜 / 點贏`);
  for (const s of rules.sections) assert.ok(s.title && s.body);
  for (const k of ['setup', 'act', 'advance', 'view', 'cue', 'focus', 'autoAct', 'legalActions', 'result', 'blocking',
    'canVoid', 'canInk', 'hostActions']) assert.equal(typeof engine[k], 'function', k);
});

test('true-artist: the topic bank (stub or full) has the agreed shape: 8 distinct clues, none containing the topic', () => {
  assert.ok(Array.isArray(TOPICS) && TOPICS.length >= 12);
  const seen = new Set();
  for (const e of TOPICS) {
    assert.ok(typeof e.w === 'string' && e.w.trim(), 'w');
    assert.ok(!seen.has(e.w), `duplicate topic ${e.w}`);
    seen.add(e.w);
    assert.ok(typeof e.cat === 'string' && e.cat, `${e.w}: cat`);
    assert.ok([1, 2, 3].includes(e.level), `${e.w}: level`);
    assert.equal(e.clues.length, 8, `${e.w}: 8 clues`);
    assert.equal(new Set(e.clues).size, 8, `${e.w}: clues distinct`);
    for (const c of e.clues) assert.ok(typeof c === 'string' && c.trim() && !c.includes(e.w), `${e.w}: clue 「${c}」`);
    for (const c of e.clues) assert.ok(!c.includes(e.cat) && !e.cat.includes(c), `${e.w}: clue 「${c}」 repeats the category 「${e.cat}」`);
  }
});

test('true-artist: works with the real core/bag.js (named TOPICS export, no repeats, persisted keys)', async () => {
  const m = new Map();
  const bag = createBag({ storage: m, rng: mulberry32(3) });
  const n = await bag.load('true-artist');
  assert.equal(n, TOPICS.length);
  const sim = new Sim(game, { n: 5, seed: 2, config: config.defaults(5) });
  // swap the harness bag for the real one and play several rounds
  sim.bag = bag;
  const s = engine.setup({ players: makePlayers(5), config: config.defaults(5), rng: mulberry32(5), now: 0, bag });
  const words = [s.round.topic.w];
  let st = s;
  for (let i = 0; i < 4; i++) {
    st = engine.act(clone(st), { pid: HOST, action: { type: ACT.VOID_ROUND } }, { rng: mulberry32(10 + i), now: 0, bag });
    words.push(st.round.topic.w);
  }
  assert.equal(new Set(words).size, words.length, 'no topic twice while the bank has enough');
  assert.equal(JSON.parse(m.get('bgb:bag:true-artist')).length, words.length, 'used keys persisted per bank');
  assert.ok(words.every((w) => TOPICS.some((e) => e.w === w)), 'drawn from the bank');
});

// ---------- config ----------

test('true-artist: config.defaults — phone, 60 s, explain, 系統派, category on, topic hidden; one phone → paper', () => {
  const d = config.defaults(6);
  assert.deepEqual(d, { laps: 1, drawMode: 'phone', drawSecs: 60, explain: true, speakOrder: 'system',
    showCategory: true, guesserSeesTopic: false, passPhone: false });
  const one = config.defaults(6, undefined, { singleDevice: true });
  assert.equal(one.passPhone, true);
  assert.equal(one.drawMode, 'paper');
  // phones of their own again: the forced paper goes, other tastes stay
  const back = config.defaults(6, { ...one, laps: 2 }, { singleDevice: false });
  assert.equal(back.passPhone, false);
  assert.equal(back.drawMode, 'phone');
  assert.equal(back.laps, 2);
  // junk is ignored, strings from <select> are coerced
  const c = config.defaults(5, { laps: '3', drawSecs: '90', drawMode: 'paper', speakOrder: 'judge', bogus: 1, explain: 'yes' });
  assert.equal(c.laps, 3);
  assert.equal(c.drawSecs, 90);
  assert.equal(c.drawMode, 'paper');
  assert.equal(c.speakOrder, 'judge');
  assert.equal(c.explain, true);
  assert.ok(!('bogus' in c));
  for (let n = meta.players[0]; n <= meta.players[1]; n++) {
    assert.equal(config.validate(config.defaults(n), n).ok, true, `defaults valid for ${n}`);
    assert.equal(config.validate(config.defaults(n, undefined, { singleDevice: true }), n, { singleDevice: true }).ok, true);
  }
});

test('true-artist: config.validate — head-count, bad values, one phone refuses the phone board; warnings', () => {
  assert.equal(config.validate(config.defaults(4), 3).ok, false);
  assert.equal(config.validate(config.defaults(4), 11).ok, false);
  for (const bad of [{ laps: 0 }, { laps: 4 }, { drawSecs: 20 }, { drawSecs: 121 }, { drawSecs: 45.5 }, { drawMode: 'ink' },
    { speakOrder: 'loud' }, { explain: 'no' }, { showCategory: 1 }]) {
    const v = config.validate({ ...config.defaults(5), ...bad }, 5);
    assert.equal(v.ok, false, JSON.stringify(bad));
    assert.match(v.message, /設定唔啱/);
  }
  for (const ok of [{ drawSecs: 0 }, { drawSecs: 30 }, { drawSecs: '75' }, { drawSecs: 120 }]) {
    assert.equal(config.validate({ ...config.defaults(5), ...ok }, 5).ok, true, JSON.stringify(ok));
  }
  const one = config.validate({ ...config.defaults(5), drawMode: 'phone' }, 5, { singleDevice: true });
  assert.equal(one.ok, false);
  assert.match(one.message, /紙筆/);
  const w = config.validate({ ...config.defaults(9), guesserSeesTopic: true, showCategory: false, laps: 3 }, 9).warnings.join('|');
  assert.match(w, /估嘅人都知道題目/);
  assert.match(w, /冇類別/);
  assert.match(w, /一共 27 輪/);
  assert.match(w, /畫板會滿/);
});

test('true-artist: config.fields and summary follow the settings', () => {
  const keys = (cfg, n = 5) => config.fields(cfg, n).map((f) => f.key);
  assert.deepEqual(keys(config.defaults(5)), ['laps', 'drawMode', 'drawSecs', 'explain', 'speakOrder', 'showCategory', 'guesserSeesTopic']);
  assert.ok(!keys({ ...config.defaults(5), explain: false }).includes('speakOrder'), 'no order without the explain step');
  assert.ok(!keys(config.defaults(5, undefined, { singleDevice: true })).includes('drawMode'), 'one phone: paper only, no field');
  const secs = config.fields(config.defaults(5), 5).find((f) => f.key === 'drawSecs');
  assert.deepEqual(secs.options.map((o) => o.value), ['0', '30', '45', '60', '90', '120']);
  for (const f of config.fields(config.defaults(5), 5)) {
    if (f.type === 'select') for (const o of f.options) assert.equal(config.validate({ ...config.defaults(5), [f.key]: o.value }, 5).ok, true, `${f.key}=${o.value}`);
  }
  const sum = config.summary(config.defaults(6), 6);
  assert.match(sum[0], /6 人：1 估嘅人 \+ 1 真畫家 \+ 4 個假畫家/);
  assert.ok(sum.includes('共 6 輪（每人做 1 次估嘅人）'));
  assert.ok(sum.includes('📱 手機畫板'));
  assert.ok(sum.includes('畫畫時間 60 秒'));
  assert.ok(config.summary({ ...config.defaults(6), explain: false, drawSecs: 0, showCategory: false, guesserSeesTopic: true }, 6)
    .join('|').includes('亮畫之後直接揀'));
  assert.ok(config.summary(config.defaults(6, undefined, { singleDevice: true }), 6).includes('一部手機：用紙筆畫'));
});

// ---------- dealing ----------

test('true-artist: rotation — every seat guesses `laps` times, round the table from a random first seat', () => {
  const firsts = new Set();
  for (const laps of [1, 2, 3]) {
    for (let seed = 1; seed <= 12; seed++) {
      const sim = mk(5, seed, { laps });
      const order = sim.state.order;
      const js = sim.state.judges;
      assert.equal(js.length, 5 * laps);
      for (let i = 1; i < js.length; i++) assert.equal(order.indexOf(js[i]), (order.indexOf(js[i - 1]) + 1) % 5, 'goes to the left');
      for (const p of order) assert.equal(js.filter((x) => x === p).length, laps);
      if (laps === 1) firsts.add(js[0]);
      // and the rounds follow that plan
      const seen = [];
      while (sim.state.phase !== 'over') {
        seen.push(G0(sim));
        toGuess(sim);
        sim.act(G0(sim), { type: 'pick', target: R(sim).painters[0] });
        sim.act(G0(sim), { type: 'next' });
      }
      assert.deepEqual(seen, js);
    }
  }
  assert.ok(firsts.size >= 3, 'the first 估嘅人 is random');
});

test('true-artist: one real painter among the others, never the 估嘅人; every fake a distinct clue of the topic', () => {
  const reals = new Map();
  for (const n of [4, 6, 8, 10]) {
    for (let seed = 1; seed <= 30; seed++) {
      const sim = mk(n, seed);
      const r = R(sim);
      assert.equal(r.painters.length, n - 1);
      assert.ok(!r.painters.includes(r.guesser));
      assert.ok(r.painters.includes(r.real));
      const fakes = fakesOf(sim);
      assert.deepEqual(Object.keys(r.clues).sort(), fakes.slice().sort(), 'every fake, and only fakes, hold a clue');
      const clues = fakes.map((p) => r.clues[p]);
      assert.equal(new Set(clues).size, clues.length, 'clues are distinct within a round');
      const entry = BANK.find((e) => e.w === r.topic.w);
      for (const c of clues) assert.ok(entry.clues.includes(c) && !c.includes(r.topic.w), 'a clue of this topic');
      const k = `${n}:${r.painters.indexOf(r.real)}`;
      reals.set(k, (reals.get(k) ?? 0) + 1);
    }
  }
  assert.ok([...reals.keys()].filter((k) => k.startsWith('10:')).length >= 5, 'the real painter is spread over the seats');
});

test('true-artist: never more fakes than clues — short topics are skipped; an empty bank uses the emergency cards', () => {
  const short = [{ w: '短題', cat: '類', level: 1, clues: ['一', '二', '三'] }, ...BANK.slice(0, 2)];
  for (let seed = 1; seed <= 20; seed++) {
    const sim = mk(8, seed, {}, { 'true-artist': short });
    assert.notEqual(R(sim).topic.w, '短題', '7 fakes cannot share 3 clues');
    const four = mk(4, seed, {}, { 'true-artist': [short[0]] });
    assert.equal(four.state.round.topic.w, '短題', '3 painters (2 fakes) fit 3 clues');
  }
  // a clue that names the topic, or repeats, is never dealt
  const dirty = [{ w: '貓', cat: '動物', level: 1, clues: ['貓仔', '四隻腳', '四隻腳', '鬚', '喵', '尾', '爪', '魚', '瞓'] }];
  for (let seed = 1; seed <= 20; seed++) {
    const sim = mk(6, seed, {}, { 'true-artist': dirty });
    const dealt = Object.values(R(sim).clues);
    assert.ok(!dealt.includes('貓仔'));
    assert.equal(new Set(dealt).size, dealt.length);
  }
  for (const b of [{}, { 'true-artist': [] }]) {
    const sim = mk(10, 3, {}, b);
    assert.ok(R(sim).topic.w && R(sim).topic.clues.length === 8, 'emergency card');
    sim.runRandom();
  }
  // a bag that throws (bank never loaded) still deals
  const s = engine.setup({ players: makePlayers(5), config: config.defaults(5), rng: mulberry32(1), now: 0,
    bag: { draw() { throw new Error('bank not loaded: true-artist'); } } });
  assert.ok(s.round.topic.w);
});

test('true-artist: a game never repeats a topic while the bank has enough', () => {
  const sim = mk(8, 4, { laps: 3 });
  const seen = [];
  while (phase(sim) !== 'over') {
    seen.push(R(sim).topic.w);
    toGuess(sim);
    sim.act(G0(sim), { type: 'pick', target: R(sim).real });
    sim.act(G0(sim), { type: 'next' });
  }
  assert.equal(seen.length, 24);
  assert.equal(new Set(seen).size, 24);
});

// ---------- full rounds and scoring ----------

for (const n of [4, 8]) {
  test(`true-artist: full game for ${n} players — deal, draw, explain, guess, result, over`, () => {
    const sim = mk(n, 7);
    const total = sim.state.totalRounds;
    for (let k = 0; k < total; k++) {
      assert.equal(phase(sim), 'deal');
      assert.equal(sim.view(G0(sim)).title, `第 ${k + 1}/${total} 輪`);
      dealOut(sim);
      assert.ok(sim.state.deadline != null, 'the drawing clock runs');
      for (const p of R(sim).painters) assert.equal(engine.canInk(sim.state, p), true);
      assert.equal(engine.canInk(sim.state, G0(sim)), false, 'the 估嘅人 never draws');
      sim.advance();
      assert.equal(phase(sim), 'explain');
      explainOut(sim);
      const pick = k % 2 ? R(sim).real : fakesOf(sim)[0];
      sim.act(G0(sim), { type: 'pick', target: pick });
      assert.equal(phase(sim), 'result');
      const v = sim.view(null);
      assert.equal(v.result.pick, pick);
      assert.equal(v.result.real, R(sim).real);
      assert.equal(v.result.clues.length, n - 2);
      sim.act(G0(sim), { type: 'next' });
    }
    assert.equal(phase(sim), 'over');
    const res = sim.result();
    assert.ok(res.winners.length >= 1);
    assert.deepEqual(Object.keys(res.points).sort(), sim.players.map((p) => p.id).sort());
    assert.ok(res.lines.some((l) => typeof l === 'object' && l.h?.startsWith(`第 ${total}/${total} 輪`)));
    assert.equal(res.linesTitle, '分數點嚟');
  });
}

test('true-artist: scoring — hit: 估嘅人 +D and 真畫家 +D; miss: the picked 假畫家 +D; D = the topic\'s stars', () => {
  for (const level of [1, 2, 3]) {
    const b = { 'true-artist': BANK.filter((e) => e.level === level) };
    // hit
    let sim = mk(6, 3, {}, b);
    toGuess(sim);
    const g = G0(sim);
    const real = R(sim).real;
    sim.act(g, { type: 'pick', target: real });
    for (const p of sim.state.order) {
      assert.equal(sim.state.scores[p], p === g || p === real ? level : 0, `hit ${p}`);
    }
    assert.equal(sim.view(null).result.correct, true);
    assert.deepEqual(sim.view(null).result.changes.map((c) => c.delta), [level, level]);
    // miss
    sim = mk(6, 3, {}, b);
    toGuess(sim);
    const fake = fakesOf(sim)[1];
    sim.act(G0(sim), { type: 'pick', target: fake });
    for (const p of sim.state.order) assert.equal(sim.state.scores[p], p === fake ? level : 0, `miss ${p}`);
    assert.equal(sim.view(null).result.correct, false);
  }
});

test('true-artist: the result explains every final score; awards and every round\'s truth are in the recap', () => {
  const sim = mk(5, 11, { laps: 2 });
  let k = 0;
  while (phase(sim) !== 'over') {
    toGuess(sim);
    sim.act(G0(sim), { type: 'pick', target: k++ % 3 ? R(sim).real : fakesOf(sim)[0] });
    sim.act(G0(sim), { type: 'next' });
  }
  const res = sim.result();
  const nm = (pid) => sim.players.find((p) => p.id === pid).name;
  for (const p of sim.state.order) {
    const line = res.lines.find((l) => typeof l === 'string' && l.includes(`${nm(p)} ${sim.state.scores[p]} 分`));
    assert.ok(line, `breakdown for ${p}`);
    const sum = [...line.matchAll(/\+(\d+)/g)].reduce((a, m) => a + Number(m[1]), 0);
    assert.equal(sum, sim.state.scores[p], `${line} adds up`);
  }
  for (const h of sim.state.history) {
    assert.ok(res.lines.includes(`題目：${h.topic}（${h.cat}） ${S.stars(h.d)}`));
    for (const c of h.clues) assert.ok(res.lines.includes(`假畫家 ${nm(c.pid)}：「${c.clue}」`));
  }
  assert.ok(res.lines.some((l) => typeof l === 'string' && l.startsWith('🔍 最準估嘅人')));
  const top = Math.max(...Object.values(sim.state.scores));
  assert.deepEqual(res.winners, sim.state.order.filter((p) => sim.state.scores[p] === top));
});

// ---------- the draw ----------

test('true-artist: draw — the clock ends it, 畫好喇 from every painter ends it early, the 估嘅人 may stop it, ＋30 秒', () => {
  let sim = mk(5, 2);
  dealOut(sim);
  const d0 = sim.state.deadline;
  assert.equal(d0, sim.now + 60000);
  assert.deepEqual(engine.hostActions(sim.state), [{ label: '＋30 秒畫畫時間', action: { type: '@more-time' } }]);
  sim.host({ type: '@more-time' });
  assert.equal(sim.state.deadline, d0 + 30000);
  assert.equal(sim.act(R(sim).painters[0], { type: '@more-time' }), false, 'a seat cannot add time');
  const [a, b] = R(sim).painters;
  sim.act(a, { type: 'done' });
  assert.equal(engine.canInk(sim.state, a), false, 'done = pen down for good');
  assert.equal(sim.act(a, { type: 'done' }), false);
  assert.equal(engine.canInk(sim.state, b), true);
  const early = engine.advance(clone(sim.state), { ...sim.ctx(), now: sim.state.deadline - 1 });
  assert.equal(early.phase, 'draw', 'not before the deadline');
  sim.advance();
  assert.equal(phase(sim), 'explain');
  assert.deepEqual(engine.hostActions(sim.state), []);
  // the 估嘅人 stops it
  sim = mk(5, 2);
  dealOut(sim);
  assert.equal(sim.act(R(sim).painters[0], { type: 'stop' }), false, 'only the 估嘅人 stops the drawing');
  sim.act(G0(sim), { type: 'stop' });
  assert.equal(phase(sim), 'explain');
  // no clock: only 畫好喇 (or the host) ends it
  sim = mk(5, 2, { drawSecs: 0, explain: false });
  dealOut(sim);
  assert.equal(sim.state.deadline, null);
  assert.deepEqual(engine.hostActions(sim.state), []);
  drawOut(sim);
  assert.equal(phase(sim), 'guess', 'explain off → straight to the guess');
  // paper: nobody inks
  sim = mk(5, 2, { drawMode: 'paper' });
  dealOut(sim);
  for (const p of sim.state.order) assert.equal(engine.canInk(sim.state, p), false);
  assert.equal(sim.focus(), null, 'paper: the phone calls nobody while everybody draws');
});

test('true-artist: inkEpoch moves on with every deal in phone mode (a fresh picture), never in paper mode', () => {
  const sim = mk(4, 5);
  const e0 = sim.state.inkEpoch;
  toGuess(sim);
  sim.act(G0(sim), { type: 'pick', target: R(sim).real });
  sim.act(G0(sim), { type: 'next' });
  assert.equal(sim.state.inkEpoch, e0 + 1);
  sim.host({ type: ACT.VOID_ROUND });
  assert.equal(sim.state.inkEpoch, e0 + 2, 'a redeal is a fresh picture too');
  const paper = mk(4, 5, { drawMode: 'paper' });
  const p0 = paper.state.inkEpoch;
  toGuess(paper);
  paper.act(G0(paper), { type: 'pick', target: R(paper).real });
  paper.act(G0(paper), { type: 'next' });
  assert.equal(paper.state.inkEpoch, p0);
});

// ---------- explaining ----------

test('true-artist: 系統派 — a random queue independent of the real painter; the speaker or the 估嘅人 ends a turn', () => {
  const firstIsReal = [0, 0];
  for (let seed = 1; seed <= 200; seed++) {
    const sim = mk(5, seed);
    dealOut(sim);
    drawOut(sim);
    const r = R(sim);
    assert.deepEqual(r.queue.slice().sort(), r.painters.slice().sort());
    firstIsReal[r.queue[0] === r.real ? 0 : 1] += 1;
    if (seed > 3) continue;
    const other = r.painters.find((p) => p !== r.speaker);
    assert.equal(sim.act(other, { type: 'done', turn: r.turnNo }), false, 'only the speaker or the 估嘅人');
    assert.equal(sim.act(r.speaker, { type: 'done', turn: r.turnNo + 3 }), false, 'a stale turn number is ignored');
    const s0 = r.speaker;
    sim.act(G0(sim), { type: 'done', turn: r.turnNo });
    assert.ok(R(sim).spoken.includes(s0));
    assert.equal(sim.act(G0(sim), { type: 'call', target: R(sim).painters[0] }), false, 'no calling in 系統派');
  }
  assert.ok(firstIsReal[0] > 20 && firstIsReal[0] < 80, `the real painter is first about 1/4 of the time (${firstIsReal[0]}/200)`);
});

test('true-artist: 估嘅人揀 and 自己決定 — calling, ticking off, and 我要揀 at any time', () => {
  let sim = mk(6, 4, { speakOrder: 'judge' });
  dealOut(sim);
  drawOut(sim);
  let r = R(sim);
  assert.equal(r.speaker, null);
  assert.equal(sim.act(r.painters[0], { type: 'call', target: r.painters[1] }), false, 'only the 估嘅人 calls');
  sim.act(G0(sim), { type: 'call', target: r.painters[3] });
  assert.equal(R(sim).speaker, r.painters[3]);
  sim.act(r.painters[3], { type: 'done', turn: R(sim).turnNo });
  assert.ok(R(sim).spoken.includes(r.painters[3]));
  assert.equal(sim.act(G0(sim), { type: 'call', target: r.painters[3] }), false, 'not twice');
  sim.act(G0(sim), { type: 'decide' });
  assert.equal(phase(sim), 'guess', '我要揀 skips the rest');

  sim = mk(6, 4, { speakOrder: 'free' });
  dealOut(sim);
  drawOut(sim);
  r = R(sim);
  assert.equal(r.speaker, null);
  sim.act(r.painters[2], { type: 'done' });
  assert.deepEqual(R(sim).spoken, [r.painters[2]]);
  sim.act(G0(sim), { type: 'done', target: r.painters[4] });
  assert.ok(R(sim).spoken.includes(r.painters[4]));
  assert.equal(sim.act(r.painters[0], { type: 'done', target: r.painters[1] }), false, 'a painter ticks off only themselves');
  for (const p of r.painters) sim.act(p, { type: 'done' });
  assert.equal(phase(sim), 'guess');
});

// ---------- guess and result ----------

test('true-artist: only the 估嘅人 picks, one painter, once; only they move on (anybody if they are 💤)', () => {
  const sim = mk(5, 6);
  toGuess(sim);
  const p = R(sim).painters;
  assert.equal(sim.act(p[0], { type: 'pick', target: p[1] }), false);
  assert.equal(sim.act(G0(sim), { type: 'pick', target: G0(sim) }), false, 'never the 估嘅人 themselves');
  assert.equal(sim.act(G0(sim), { type: 'pick', target: 'nobody' }), false);
  assert.equal(sim.act(G0(sim), { type: 'pick', target: p[1], table: true, seats: [G0(sim)] }), false, 'never a table tap');
  sim.act(G0(sim), { type: 'pick', target: p[1] });
  assert.equal(phase(sim), 'result');
  assert.equal(sim.act(G0(sim), { type: 'pick', target: p[2] }), false, 'once');
  assert.equal(sim.act(p[0], { type: 'next' }), false, 'a painter cannot move on for the 估嘅人');
  assert.deepEqual(engine.canVoid(sim.state).ok, false);
  sim.host({ type: ACT.ABSENT, pid: G0(sim) });
  assert.equal(phase(sim), 'result', 'a scored round is never voided');
  assert.deepEqual(sim.legal(p[0]), [{ type: 'next' }]);
  sim.act(p[0], { type: 'next' });
  assert.equal(phase(sim), 'deal');
});

// ---------- secrecy ----------

/** Every view (seats and the table) at this step: nobody reads the topic or anybody else's clue before the result. */
function leakCheck(sim) {
  const s = sim.state;
  const r = s.round;
  const open = s.phase === 'result' || s.phase === 'over';
  const fakes = r.painters.filter((p) => p !== r.real);
  for (const me of [...sim.players.map((p) => p.id), null]) {
    const text = JSON.stringify(sim.view(me));
    if (!open) {
      const mayTopic = me === r.real || (me === r.guesser && s.cfg.guesserSeesTopic);
      assert.equal(text.includes(r.topic.w), mayTopic, `${me} in ${s.phase}: topic on screen`);
      for (const f of fakes) assert.equal(text.includes(r.clues[f]), me === f, `${me} in ${s.phase}: ${f}'s clue`);
      if (me !== r.real && me !== r.guesser) {
        // a fake (or the table) can never tell who is real: no view names the real painter
        assert.ok(!paths(sim.view(me), (x) => x === r.real).some((p) => /real/.test(p)), `${me}: who is real`);
      }
    } else {
      assert.ok(text.includes(r.topic.w), 'the result is public');
    }
  }
  const c = sim.cue();
  if (c && !open) assert.ok(!c.text.includes(r.topic.w) && !fakes.some((f) => c.text.includes(r.clues[f])), `cue leaks: ${c.text}`);
  for (const me of sim.players.map((p) => p.id)) {
    const h = sim.view(me).hint;
    assert.ok(typeof h === 'string' && h.length > 0 && h.length <= 45, `hint for ${me} in ${s.phase}: ${h}`);
    if (!open) assert.ok(!h.includes(r.topic.w));
  }
}

test('true-artist: secrecy — the topic only on the real painter\'s phone, each clue only on its fake\'s, at every step', () => {
  for (const over of [{}, { guesserSeesTopic: true }, { showCategory: false }, { drawMode: 'paper', speakOrder: 'free' }]) {
    for (let seed = 1; seed <= 6; seed++) {
      const sim = mk(7, seed, over);
      leakCheck(sim);
      sim.runRandom({ onStep: leakCheck });
    }
  }
  // the category: public by default (the 估嘅人 too), hidden when switched off — until the result
  const on = mk(5, 1);
  for (const me of [...on.players.map((p) => p.id), null]) assert.equal(on.view(me).category, R(on).topic.cat);
  const off = mk(5, 1, { showCategory: false });
  for (const me of [...off.players.map((p) => p.id), null]) {
    assert.equal(off.view(me).category, null);
    assert.ok(!JSON.stringify(off.view(me)).includes(R(off).topic.cat), `${me}: category hidden`);
  }
  // the 估嘅人 sees no topic by default, the real painter does, a fake sees only its clue
  const sim = mk(5, 9);
  assert.equal(sim.view(G0(sim)).mine.topic, null);
  assert.equal(sim.view(R(sim).real).mine.topic, R(sim).topic.w);
  const f = fakesOf(sim)[0];
  assert.deepEqual(sim.view(f).mine, { role: 'fake', topic: null, clue: R(sim).clues[f], cat: R(sim).topic.cat });
  assert.equal(sim.view(null).mine, null);
});

test('true-artist: views are fresh objects; state is plain JSON; games are deterministic per seed', () => {
  const sim = mk(6, 3);
  const v = sim.view('p1');
  v.painters.push('x');
  v.scores.p1 = 99;
  if (v.mine) v.mine.role = 'x';
  assert.notEqual(sim.state.round.painters.at(-1), 'x');
  assert.equal(sim.state.scores.p1, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(sim.state)), sim.state);
  const a = mk(6, 42);
  const b = mk(6, 42);
  a.runRandom();
  b.runRandom();
  assert.deepEqual(a.state, b.state);
});

// ---------- one phone (§7.1) ----------

test('true-artist: one phone — paper only, a private walk for the cards, the 估嘅人\'s steps are public, the result calls nobody', () => {
  const sim = mk(6, 2, {}, banks, { singleDevice: true });
  assert.equal(sim.state.cfg.passPhone, true);
  assert.equal(sim.state.cfg.drawMode, 'paper');
  // even a stray drawMode: 'phone' is played on paper when passPhone is set
  const forced = engine.setup({ players: makePlayers(6), config: { ...config.defaults(6), passPhone: true, drawMode: 'phone' },
    rng: mulberry32(1), now: 0, bag: null });
  assert.equal(forced.cfg.drawMode, 'paper');
  // deal: every seat of the round, private (no open), shrinking as they look
  let f = sim.focus();
  assert.deepEqual(f.pids.slice().sort(), sim.state.order.slice().sort());
  assert.ok(!f.open);
  assert.equal(f.label, '睇卡');
  assert.match(sim.cue().text, /部手機逐個傳/);
  const first = f.pids[0];
  sim.act(first, { type: 'ready' });
  assert.ok(!sim.focus().pids.includes(first));
  assert.equal(sim.act(first, { type: 'ready', table: true, seats: sim.state.order }), false, 'a table tap never reads a card');
  for (const p of sim.focus().pids) sim.act(p, { type: 'ready' });
  // draw: the phone lies in the middle with the clock; one table tap (for every seat of the phone) ends it
  assert.equal(phase(sim), 'draw');
  assert.equal(sim.focus(), null);
  for (const p of sim.state.order) assert.equal(engine.canInk(sim.state, p), false);
  sim.act(sim.state.order[0], { type: 'done', table: true, seats: sim.state.order.slice() });
  assert.equal(phase(sim), 'explain');
  // explain and guess: the 估嘅人 holds the phone face up
  f = sim.focus();
  assert.deepEqual(f, { pids: [G0(sim)], open: true, label: `${sim.players.find((x) => x.id === R(sim).speaker).name} 講緊` });
  assert.notEqual(R(sim).speaker, G0(sim), 'the label names the speaker, never the 估嘅人 who only holds the phone');
  // one phone: the speaker is never the one the table waits on (the 估嘅人 holds the phone)
  assert.equal(engine.blocking(sim.state, R(sim).speaker), false);
  explainOut(sim);
  assert.deepEqual(sim.focus(), { pids: [G0(sim)], open: true, label: '揀真畫家' });
  sim.act(G0(sim), { type: 'pick', target: R(sim).real });
  assert.equal(sim.focus(), null, 'the result: the phone goes to the middle');
  assert.match(sim.view(G0(sim)).hint, /擺返|睇總結|下一輪/);
  // the table's 下一輪: one tap counts for the 估嘅人 sitting on this phone
  sim.act(sim.state.order[0], { type: 'next', table: true, seats: sim.state.order.slice() });
  assert.equal(phase(sim), 'deal');
  // a lone seat's table tap cannot speak for the 估嘅人
  const sim2 = mk(6, 2, {}, banks, { singleDevice: true });
  toGuess(sim2);
  sim2.act(G0(sim2), { type: 'pick', target: R(sim2).real });
  const other = sim2.state.order.find((p) => p !== G0(sim2));
  assert.equal(sim2.act(other, { type: 'next', table: true, seats: [other] }), false);
});

test('true-artist: one phone — the whole game plays through table taps and private looks', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const sim = mk(5, seed, { speakOrder: ['system', 'judge', 'free'][seed % 3] }, banks, { singleDevice: true });
    const all = sim.state.order.slice();
    let guard = 0;
    while (phase(sim) !== 'over' && guard++ < 200) {
      const f = sim.focus();
      switch (phase(sim)) {
        case 'deal': sim.act(f.pids[0], { type: 'ready' }); break;
        case 'draw': sim.act(all[0], { type: 'done', table: true, seats: all }); break;
        case 'explain': explainOut(sim); break;
        case 'guess': sim.act(f.pids[0], { type: 'pick', target: R(sim).painters[seed % R(sim).painters.length] }); break;
        case 'result': sim.act(all[0], { type: 'next', table: true, seats: all }); break;
        default: break;
      }
      leakCheck(sim);
    }
    assert.equal(phase(sim), 'over');
  }
});

// ---------- 💤 absent seats, 呢輪作廢 ----------

test('true-artist: 💤 the 估嘅人 — the round is void, the seat moves on, their turns are dropped; no card for them later', () => {
  const sim = mk(6, 3, { laps: 2 });
  const g = G0(sim);
  const before = sim.state.totalRounds;
  dealOut(sim);
  sim.host({ type: ACT.ABSENT, pid: g });
  assert.equal(phase(sim), 'deal');
  assert.notEqual(G0(sim), g);
  assert.equal(sim.state.round.n, 1, 'the same round number, a fresh deal');
  assert.ok(!R(sim).painters.includes(g), 'no card for a seat that is away');
  assert.deepEqual(sim.view(null).absent, [g]);
  assert.equal(sim.view(G0(sim)).redo.how, 'absent');
  assert.ok(sim.state.totalRounds < before);
  let guard = 0;
  while (phase(sim) !== 'over' && guard++ < 50) {
    assert.notEqual(G0(sim), g);
    assert.ok(!R(sim).painters.includes(g));
    toGuess(sim);
    sim.act(G0(sim), { type: 'pick', target: R(sim).real });
    sim.act(G0(sim), { type: 'next' });
  }
  const res = sim.result();
  assert.ok(res.lines.some((l) => typeof l === 'string' && l.includes('唔喺度')), 'the recap says so');
});

test('true-artist: 💤 a painter — while the cards are out the round is dealt again without them, whoever they were', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const sim = mk(6, seed);
    const g = G0(sim);
    const pid = R(sim).painters[seed % 5];
    const oldTopic = R(sim).topic.w;
    sim.act(pid, { type: 'ready' });
    sim.host({ type: ACT.ABSENT, pid });
    assert.equal(phase(sim), 'deal');
    assert.equal(G0(sim), g, 'same 估嘅人');
    assert.ok(!R(sim).painters.includes(pid));
    assert.notEqual(R(sim).topic.w, oldTopic, 'a fresh topic');
    assert.deepEqual(R(sim).acks, [], 'everybody looks again');
    assert.equal(sim.view(g).redo.how, 'away');
    assert.equal(sim.act(pid, { type: 'ready' }), false, 'a seat that is away cannot act');
    sim.host({ type: ACT.PRESENT, pid });
    assert.ok(!R(sim).painters.includes(pid), 'back mid-deal: in from the next deal');
  }
});

test('true-artist: 💤 a painter while drawing or explaining is not waited on; their card stands for the guess', () => {
  let sim = mk(6, 2, { drawSecs: 0 });
  dealOut(sim);
  const [a, ...rest] = R(sim).painters;
  for (const p of rest) sim.act(p, { type: 'done' });
  assert.equal(phase(sim), 'draw');
  assert.equal(engine.blocking(sim.state, a), true, 'no clock: the table waits on the last painter');
  sim.host({ type: ACT.ABSENT, pid: a });
  assert.equal(phase(sim), 'explain', 'the last painter went away: the drawing is over');
  assert.equal(engine.blocking(sim.state, a), false);
  assert.ok(R(sim).spoken.includes(a), 'never their turn');
  explainOut(sim);
  assert.ok(sim.legal(G0(sim)).some((x) => x.type === 'pick' && x.target === a), 'still a candidate');
  // explaining: the speaker goes away → the next one
  sim = mk(6, 2);
  dealOut(sim);
  drawOut(sim);
  const sp = R(sim).speaker;
  sim.host({ type: ACT.ABSENT, pid: sp });
  assert.notEqual(R(sim).speaker, sp);
  assert.ok(R(sim).spoken.includes(sp));
  // a non-speaker goes away: passed over, the turn number stays
  const t = R(sim).turnNo;
  const later = R(sim).queue.find((p) => p !== R(sim).speaker && !R(sim).spoken.includes(p));
  sim.host({ type: ACT.ABSENT, pid: later });
  assert.equal(R(sim).turnNo, t);
  assert.ok(R(sim).spoken.includes(later));
});

test('true-artist: 💤 is refused when fewer than 3 seats would be left; @present brings a seat back next round', () => {
  const sim = mk(4, 1);
  const [a, b] = R(sim).painters;
  assert.equal(sim.host({ type: ACT.ABSENT, pid: a }), true);
  assert.equal(sim.host({ type: ACT.ABSENT, pid: b }), false, 'three seats left: refused');
  assert.equal(sim.host({ type: ACT.ABSENT, pid: 'nobody' }), false);
  sim.host({ type: ACT.PRESENT, pid: a });
  assert.deepEqual(sim.state.absent, []);
  toGuess(sim);
  sim.act(G0(sim), { type: 'pick', target: R(sim).real });
  sim.act(G0(sim), { type: 'next' });
  assert.ok(R(sim).painters.includes(a) || G0(sim) === a, 'dealt in again');
});

test('true-artist: 呢輪作廢 — redeal under the same 估嘅人 (no score, fresh cue ids); stuck in the guess hands the seat on', () => {
  let sim = mk(5, 4);
  dealOut(sim);
  const g = G0(sim);
  const cue0 = sim.cue().id;
  const t0 = R(sim).topic.w;
  sim.host({ type: ACT.VOID_ROUND });
  assert.equal(phase(sim), 'deal');
  assert.equal(G0(sim), g);
  assert.notEqual(R(sim).topic.w, t0);
  assert.notEqual(sim.cue().id, cue0, 'fresh cue ids');
  assert.equal(R(sim).key, '1v1');
  assert.deepEqual(Object.values(sim.state.scores), [0, 0, 0, 0, 0]);
  assert.equal(sim.view(g).redo.how, 'redeal');
  // stuck in the guess: the next seat guesses now, the stuck one later in the lap
  sim = mk(5, 4);
  toGuess(sim);
  const stuck = G0(sim);
  sim.host({ type: ACT.VOID_ROUND });
  assert.notEqual(G0(sim), stuck);
  assert.equal(sim.state.judges.at(-1), stuck, 'their turn moved to the end of the lap');
  assert.equal(sim.state.totalRounds, 5);
  // the host may name the stuck seat
  sim = mk(5, 4);
  dealOut(sim);
  sim.host({ type: ACT.VOID_ROUND, pid: G0(sim) });
  assert.equal(sim.state.voids.at(-1).how, 'stuck');
  // a scored round is left alone; canVoid says why
  toGuess(sim);
  sim.act(G0(sim), { type: 'pick', target: R(sim).real });
  assert.equal(sim.host({ type: ACT.VOID_ROUND }), false);
  assert.match(engine.canVoid(sim.state).message, /計咗分/);
});

test('true-artist: blocking names exactly the seat the table waits on; autoAct unsticks every phase', () => {
  const sim = mk(5, 8, { drawSecs: 0, speakOrder: 'judge' });
  const r = R(sim);
  for (const p of sim.state.order) assert.equal(engine.blocking(sim.state, p), true, 'deal: everybody who has not looked');
  sim.act(r.painters[0], { type: 'ready' });
  assert.equal(engine.blocking(sim.state, r.painters[0]), false);
  let guard = 0;
  while (phase(sim) !== 'over' && guard++ < 300) {
    const stuck = sim.state.order.filter((p) => engine.blocking(sim.state, p));
    if (!stuck.length) { sim.host({ type: ACT.NEXT }); continue; }
    const a = engine.autoAct(sim.state, stuck[0], sim.ctx());
    assert.ok(a, `autoAct for ${stuck[0]} in ${phase(sim)}`);
    assert.equal(sim.act(stuck[0], a), true, `${JSON.stringify(a)} in ${phase(sim)}`);
  }
  assert.equal(phase(sim), 'over');
});

test('true-artist: @next skips every step but the guess; cues are unique, acknowledged ones disappear', () => {
  const sim = mk(5, 3);
  const ids = new Set();
  let guard = 0;
  while (phase(sim) !== 'over' && guard++ < 400) {
    const c = sim.cue();
    if (c) {
      assert.ok(!ids.has(c.id), `cue ${c.id} twice`);
      ids.add(c.id);
      sim.cueDone();
      assert.equal(sim.cue(), null);
    }
    if (phase(sim) === 'guess') {
      assert.equal(sim.host({ type: ACT.NEXT }), false, 'the guess needs the 估嘅人');
      sim.act(G0(sim), { type: 'pick', target: R(sim).painters[0] });
    } else sim.host({ type: ACT.NEXT });
  }
  assert.equal(phase(sim), 'over');
  assert.ok([...ids].some((id) => /:explain:\d/.test(id)), '系統派 names every next speaker');
});

// ---------- fuzz ----------

test('true-artist: fuzz — every head-count and mode plays to a well-formed result without leaks', () => {
  const modes = [{}, { drawMode: 'paper' }, { speakOrder: 'judge' }, { speakOrder: 'free', guesserSeesTopic: true },
    { explain: false, drawSecs: 0, showCategory: false }, { laps: 2 }];
  for (let n = meta.players[0]; n <= meta.players[1]; n++) {
    for (const over of modes) {
      for (let seed = 1; seed <= 4; seed++) mk(n, seed, over).runRandom({ onStep: seed === 1 ? leakCheck : undefined });
    }
    for (let seed = 1; seed <= 4; seed++) mk(n, seed, {}, banks, { singleDevice: true }).runRandom();
  }
});

test('true-artist: fuzz — random voids, absences and returns never leak, never stall, keep one turn per seat per lap', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const n = 4 + (seed % 7);
    const sim = mk(n, seed, { laps: 1 + (seed % 2), speakOrder: ['system', 'judge', 'free'][seed % 3] });
    const rng = mulberry32(seed * 13);
    let guard = 0;
    while (phase(sim) !== 'over' && guard++ < 3000) {
      const x = rng();
      if (x < 0.03) sim.host({ type: ACT.VOID_ROUND });
      else if (x < 0.06) sim.host({ type: ACT.ABSENT, pid: sim.state.order[Math.floor(rng() * n)] });
      else if (x < 0.08) sim.host({ type: ACT.PRESENT, pid: sim.state.order[Math.floor(rng() * n)] });
      else {
        const movers = sim.state.order.filter((p) => sim.legal(p).length);
        if (movers.length && rng() < 0.85) {
          const p = movers[Math.floor(rng() * movers.length)];
          const acts = sim.legal(p);
          assert.equal(sim.act(p, acts[Math.floor(rng() * acts.length)]), true);
        } else if (!(sim.cue() && sim.cueDone()) && !sim.advance()) sim.host({ type: ACT.NEXT });
      }
      if (phase(sim) !== 'over') {
        leakCheck(sim);
        const r = R(sim);
        assert.ok(!isAwayNow(sim, r.guesser) || phase(sim) === 'result', 'an away 估嘅人 never guesses');
      }
    }
    assert.equal(phase(sim), 'over', `seed ${seed} stalled`);
    const counts = {};
    for (const h of sim.state.history) counts[h.guesser] = (counts[h.guesser] ?? 0) + 1;
    for (const c of Object.values(counts)) assert.ok(c <= sim.state.cfg.laps);
  }
});
const isAwayNow = (sim, pid) => (sim.state.absent ?? []).includes(pid);

test('true-artist: legalActions are all accepted and each changes the state', () => {
  for (const over of [{}, { speakOrder: 'judge' }, { speakOrder: 'free' }, { drawMode: 'paper', explain: false }]) {
    for (let seed = 1; seed <= 6; seed++) {
      const sim = mk(6, seed, over);
      const rng = mulberry32(seed);
      for (let i = 0; i < 300 && !sim.result(); i++) {
        for (const p of sim.players) {
          for (const a of sim.legal(p.id)) {
            const out = engine.act(clone(sim.state), { pid: p.id, action: a }, sim.ctx());
            assert.notEqual(JSON.stringify(out), JSON.stringify(sim.state), `${p.id} ${JSON.stringify(a)} in ${phase(sim)} is a no-op`);
          }
        }
        const movers = sim.players.filter((p) => sim.legal(p.id).length);
        if (movers.length && rng() < 0.9) {
          const m = movers[Math.floor(rng() * movers.length)];
          const acts = sim.legal(m.id);
          sim.act(m.id, acts[Math.floor(rng() * acts.length)]);
        } else if (!(sim.cue() && sim.cueDone())) { if (!sim.advance()) sim.host({ type: ACT.NEXT }); }
      }
    }
  }
});

test('true-artist: garbage, wrong phase, wrong seat never change state or throw', () => {
  const sim = mk(5, 1);
  const junk = [null, 1, 'x', {}, { type: 5 }, { type: 'pick' }, { type: 'pick', target: 'p99' }, { type: 'call', target: 'p1' },
    { type: 'done', turn: 'x' }, { type: 'next' }, { type: 'stop' }, { type: '@more-time' }, { type: 'decide' }];
  for (const a of junk) {
    for (const pid of [...sim.state.order, 'p99', null, 7]) {
      const before = JSON.stringify(sim.state);
      const out = engine.act(clone(sim.state), { pid, action: a }, sim.ctx());
      if (!(a && a.type === 'ready')) assert.equal(JSON.stringify(out), before, `${pid} ${JSON.stringify(a)}`);
    }
  }
  assert.equal(engine.act(clone(sim.state), null, sim.ctx()).phase, 'deal');
  for (const a of [{ type: ACT.ABSENT }, { type: ACT.ABSENT, pid: 7 }, { type: '@unknown' }]) assert.equal(sim.host(a), false);
});

// ---------- the ink grid (grid.js) ----------

test('true-artist grid: cells tile the square without overlap; a point round-trips within a few units', () => {
  for (const count of [2, 3, 4, 5, 7, 9]) {
    const boxes = Array.from({ length: count }, (_, i) => G.cellBox(i, count));
    for (const b of boxes) {
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.size <= 1000 && b.y + b.size <= 1000);
      for (const o of boxes) {
        if (o === b) continue;
        const apart = b.x + b.size <= o.x || o.x + o.size <= b.x || b.y + b.size <= o.y || o.y + o.size <= b.y;
        assert.ok(apart, `cells overlap for ${count}`);
      }
    }
    for (const pt of [[0, 0], [1000, 1000], [123, 877], [500, 1]]) {
      const back = G.fromCell(G.toCell(pt, boxes[count - 1]), boxes[count - 1]);
      assert.ok(Math.abs(back[0] - pt[0]) <= 4 && Math.abs(back[1] - pt[1]) <= 4, `${pt} → ${back}`);
    }
  }
  assert.equal(G.gridSide(4), 2);
  assert.equal(G.gridSide(5), 3);
  assert.equal(G.gridSide(9), 3);
});

test('true-artist grid: the encoder thins points, keeps the last one, carries style to the first batch it sends', () => {
  const box = G.cellBox(4, 9);
  const enc = G.createCellEncoder(box, { step: 3 });
  const pts = Array.from({ length: 100 }, (_, i) => [100 + i, 300]);        // 100 points, one unit apart
  const a = enc({ stroke: 's1', pts: pts.slice(0, 50), color: '#e4573d', width: 20 });
  assert.equal(a.stroke, 's1');
  assert.equal(a.color, '#e4573d');
  assert.equal(a.width, Math.round(20 * box.scale));
  assert.ok(a.pts.length < 25, `thinned: ${a.pts.length}`);
  for (const p of a.pts) assert.ok(p[0] >= box.x && p[0] <= box.x + box.size && p[1] >= box.y && p[1] <= box.y + box.size);
  const b = enc({ stroke: 's1', pts: pts.slice(50), end: true });
  assert.equal(b.end, true);
  assert.ok(!('color' in b), 'style only once');
  assert.deepEqual(b.pts.at(-1), G.toCell(pts.at(-1), box), 'the last point always goes');
  // a tap: one point, sent with its style
  const t = enc({ stroke: 's2', pts: [[10, 10]], end: true, color: '#17140e', width: 9 });
  assert.deepEqual(t.pts, [G.toCell([10, 10], box)]);
  assert.equal(t.end, true);
  assert.equal(t.color, '#17140e');
  // undo passes, clear never leaves (it would wipe everybody's cell), junk is dropped
  assert.deepEqual(enc({ op: 'undo' }), { op: 'undo' });
  assert.equal(enc({ op: 'clear' }), null);
  assert.equal(enc(null), null);
  assert.equal(enc({ stroke: 's3', pts: [] }), null);
  // what the session would store maps back into the painter's tile
  const ink = { epoch: 3, strokes: [{ id: 's1', pid: 'p5', pts: [...a.pts, ...b.pts], end: true, color: '#e4573d', width: a.width },
    { id: 'x', pid: 'p6', pts: [[0, 0]], end: true }] };
  const mine = G.painterInk(ink, 'p5', box);
  assert.equal(mine.epoch, 3);
  assert.equal(mine.strokes.length, 1);
  assert.ok(Math.abs(mine.strokes[0].pts[0][0] - 100) <= 4 && Math.abs(mine.strokes[0].pts[0][1] - 300) <= 4);
  assert.ok(Math.abs(mine.strokes[0].width - 20) <= 4);
  assert.equal(G.pointsOf(ink, 'p5'), a.pts.length + b.pts.length);
  assert.equal(G.strokesOf(ink, 'p6'), 1);
  assert.equal(G.inkShare(9), Math.floor(G.PICTURE_PTS / 9));
});

test('true-artist grid: nine fast painters stay inside the session\'s 12,000-point picture (per-painter cap)', async () => {
  const { normalizeInk, applyInkBatch } = await import('../js/core/session.js');
  const ink = { epoch: 1, strokes: [] };
  const rng = mulberry32(7);
  let refused = 0;
  for (let k = 0; k < 9; k++) {
    const box = G.cellBox(k, 9);
    const pid = `p${k}`;
    const enc = G.createCellEncoder(box, { step: G.minStep(9), limit: () => G.inkShare(9) - G.pointsOf(ink, pid) });
    // 60 s at 60 Hz of a finger moving about 16+ units a frame, in 60 strokes, shading hard
    for (let s = 0; s < 60; s++) {
      let x = 100 + rng() * 800;
      let y = 100 + rng() * 800;
      for (let b = 0; b < 6; b++) {
        const pts = [];
        for (let i = 0; i < 10; i++) { x = Math.max(0, Math.min(1000, x + (rng() - 0.5) * 48)); y = Math.max(0, Math.min(1000, y + (rng() - 0.5) * 48)); pts.push([x, y]); }
        const w = enc({ stroke: `${pid}-a.${s}`, pts, end: b === 5, ...(b === 0 ? { color: '#17140e', width: 9 } : {}) });
        if (!w) continue;
        if (!applyInkBatch(ink, normalizeInk(pid, w))) refused++;
      }
    }
    assert.ok(G.pointsOf(ink, pid) <= G.inkShare(9), `painter ${k} ${G.pointsOf(ink, pid)}`);
  }
  const total = ink.strokes.reduce((a, s) => a + s.pts.length, 0);
  assert.ok(total < 12000, `${total} points`);
  assert.equal(refused, 0);
});

test('true-artist grid: the cell encoder closes a stroke at the cap and sends nothing after it', () => {
  const enc = G.createCellEncoder(G.cellBox(0, 4), { step: 2, limit: () => 3 });
  const w = enc({ stroke: 's1', pts: [[0, 0], [100, 100], [200, 200], [300, 300], [400, 400]], color: '#000', width: 5 });
  assert.equal(w.pts.length, 3);
  assert.equal(w.end, true);
  assert.equal(enc({ stroke: 's1', pts: [[500, 500]], end: true }), null);
});

// ---------- UI smoke test (tiny DOM shim; no browser) ----------

function installDom() {
  class FakeNode {
    constructor(tag) {
      this.tagName = tag; this.children = []; this.parent = null; this.attrs = {}; this.listeners = {};
      this.style = { cssText: '' }; this._text = ''; this.hidden = false; this.disabled = false; this.className = '';
      const set = new Set();
      this.classList = {
        add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c),
        toggle: (c, on = !set.has(c)) => { if (on) set.add(c); else set.delete(c); return on; },
      };
    }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    append(...kids) {
      for (const k of kids) {
        const n = k instanceof FakeNode ? k : FakeNode.text(String(k));
        n.remove();
        n.parent = this;
        this.children.push(n);
      }
    }
    replaceChildren(...kids) { for (const c of this.children) c.parent = null; this.children = []; this._text = ''; this.append(...kids); }
    remove() { if (this.parent) { this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; } }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
    click() { if (!this.disabled) for (const fn of this.listeners.click ?? []) fn({}); }
    visibleText() { return this.hidden ? '' : this._text + this.children.map((c) => c.visibleText()).join(''); }
    all() { return [this, ...this.children.flatMap((c) => c.all())]; }
    static text(s) { const n = new FakeNode('#text'); n._text = s; return n; }
  }
  const prev = { Node: globalThis.Node, document: globalThis.document };
  globalThis.Node = FakeNode;
  globalThis.document = { createElement: (t) => new FakeNode(t), createTextNode: (s) => FakeNode.text(s) };
  return { FakeNode, restore() { globalThis.Node = prev.Node; globalThis.document = prev.document; } };
}

function fakeComponents(FakeNode) {
  const pickers = [];
  const canvases = [];
  return {
    pickers,
    canvases,
    components: {
      Cover(props) {
        const el = new FakeNode('div');
        el.append(props.front);
        return { el, update() {}, close() {}, destroy() { el.remove(); } };
      },
      PlayerPicker() {
        const el = new FakeNode('div');
        const me = { el, props: null, update(p) { me.props = p; el.textContent = p.players.map((x) => x.name).join(','); }, destroy() {} };
        pickers.push(me);
        return me;
      },
      Timer() { const el = new FakeNode('div'); return { el, update() {}, destroy() {} }; },
      Canvas(props) {
        const el = new FakeNode('div');
        const me = { el, props, update(p) { me.props = p; }, destroy() { me.dead = true; el.remove(); } };
        canvases.push(me);
        return me;
      },
    },
  };
}

const buttons = (root) => root.all().filter((n) => n.tagName === 'button' && !n.hidden);
const button = (root, text) => buttons(root).find((b) => b.textContent.includes(text));

test('true-artist: UI renders every phase for every seat and never shows the topic or a clue to the wrong seat', async () => {
  const dom = installDom();
  const mounted = [];
  try {
    const { mount } = await import('../js/games/true-artist/ui.js');
    for (const [over, opts] of [[{}, {}], [{ speakOrder: 'judge', guesserSeesTopic: true }, {}], [{ speakOrder: 'free', drawMode: 'paper' }, {}],
      [{ explain: false, showCategory: false }, {}], [{}, { singleDevice: true }]]) {
      for (let seed = 1; seed <= 2; seed++) {
        const sim = mk(5, seed, over, banks, opts);
        const seats = [...sim.players.map((p) => p.id), null];
        const uis = seats.map((me) => {
          const root = new dom.FakeNode('div');
          const sent = [];
          const fc = fakeComponents(dom.FakeNode);
          const shared = !!opts.singleDevice;
          const ui = mount(root, { me, players: sim.players, isHost: me === 'p1', send: (a) => sent.push(a), ink() {},
            tableSend: (a) => sent.push({ ...a, table: true }), sfx() {}, toast() {}, now: () => sim.now, components: fc.components,
            meta, config: sim.config, shared, atTable: shared && !me, mySeats: shared ? sim.players.map((p) => p.id) : [me] });
          mounted.push(ui);
          return { me, root, ui, sent, fc };
        });
        const paint = () => {
          const s = sim.state;
          const r = s.round;
          const open = s.phase === 'result' || s.phase === 'over';
          for (const u of uis) {
            u.ui.update(sim.view(u.me), { focus: sim.focus(), paused: false, ink: { epoch: s.inkEpoch, strokes: [] } });
            const text = u.root.textContent;   // hidden nodes too: a Cover keeps its front in the DOM
            assert.ok(u.root.visibleText().length > 0, `empty screen for ${u.me} in ${s.phase}`);
            if (open || s.phase === 'over') continue;
            const mayTopic = u.me === r.real || (u.me === r.guesser && s.cfg.guesserSeesTopic);
            assert.equal(text.includes(r.topic.w), mayTopic, `${u.me} in ${s.phase}: topic on screen`);
            for (const f of r.painters.filter((p) => p !== r.real)) {
              assert.equal(text.includes(r.clues[f]), u.me === f, `${u.me} in ${s.phase}: ${f}'s clue`);
            }
          }
        };
        paint();
        sim.runRandom({ onStep: paint });
      }
    }
  } finally {
    for (const ui of mounted) ui.destroy();
    dom.restore();
  }
});

test('true-artist: UI wiring — 睇好喇, the board (cell ink, 清除 as undos), 畫好喇, 我講完, 我要揀, the pick, 下一輪, the table taps', async () => {
  const dom = installDom();
  const mounted = [];
  try {
    const { mount } = await import('../js/games/true-artist/ui.js');
    const sim = mk(5, 3);
    const inkSent = [];
    const seatUi = (pid, extra = {}) => {
      const root = new dom.FakeNode('div');
      const sent = [];
      const fc = fakeComponents(dom.FakeNode);
      const ui = mount(root, { me: pid, players: sim.players, isHost: true, send: (a) => sent.push(a), ink: (p) => inkSent.push(p),
        sfx() {}, toast() {}, now: () => sim.now, components: fc.components, meta, config: sim.config, ...extra });
      mounted.push(ui);
      return { root, sent, fc, show(ink = { epoch: 1, strokes: [] }) { ui.update(sim.view(pid), { ink }); } };
    };
    const real = seatUi(R(sim).real);
    real.show();
    assert.match(real.root.textContent, new RegExp(R(sim).topic.w.replace(/[【】]/g, '.')));
    button(real.root, '睇好喇').click();
    assert.deepEqual(real.sent.pop(), { type: 'ready' });
    dealOut(sim);
    // the board: strokes go into my cell, 清除 becomes undos
    real.show();
    const board = real.fc.canvases.at(-1);
    assert.equal(board.props.tools, 'full');
    assert.equal(board.props.canDraw, true);
    board.props.onInk({ stroke: 'a.1', pts: [[0, 0], [500, 500], [1000, 1000]], end: true, color: '#17140e', width: 9 });
    const box = G.cellBox(R(sim).painters.indexOf(R(sim).real), R(sim).painters.length);
    const w = inkSent.pop();
    assert.deepEqual(w.pts[0], G.toCell([0, 0], box));
    assert.deepEqual(w.pts.at(-1), G.toCell([1000, 1000], box));
    const ink = { epoch: 1, strokes: [{ id: 'a.1', pid: R(sim).real, pts: w.pts, end: true }, { id: 'b', pid: 'zz', pts: [[1, 1]], end: true }] };
    real.show(ink);
    assert.equal(real.fc.canvases.at(-1).props.ink.strokes.length, 1, 'my canvas shows only my strokes');
    real.fc.canvases.at(-1).props.onInk({ op: 'clear' });
    assert.deepEqual(inkSent.splice(0), [{ op: 'undo' }, { op: 'undo' }], 'one undo per stroke of mine (+1 spare)');
    const done = button(real.root, '畫好喇');
    done.click();
    assert.equal(real.sent.length, 0, '畫好喇 asks twice');
    button(real.root, '確定畫好').click();
    assert.deepEqual(real.sent.pop(), { type: 'done' });
    // the 估嘅人 may stop the drawing
    const guesser = seatUi(G0(sim));
    guesser.show();
    button(guesser.root, '夠鐘').click();
    button(guesser.root, '確定停').click();
    assert.deepEqual(guesser.sent.pop(), { type: 'stop' });
    sim.act(G0(sim), { type: 'stop' });
    // explain: the gallery shows every painter's tile, the speaker taps 我講完, the 估嘅人 我要揀
    const speaker = seatUi(R(sim).speaker);
    speaker.show(ink);
    const tiles = speaker.fc.canvases.filter((c) => !c.dead && c.props.canDraw === false);
    assert.equal(tiles.length, R(sim).painters.length, 'one tile per painter');
    button(speaker.root, '我講完').click();
    assert.deepEqual(speaker.sent.pop(), { type: 'done', turn: R(sim).turnNo });
    guesser.show(ink);
    button(guesser.root, '下一位').click();
    assert.deepEqual(guesser.sent.pop(), { type: 'done', turn: R(sim).turnNo });
    button(guesser.root, '我要揀').click();
    button(guesser.root, '唔使再聽').click();
    assert.deepEqual(guesser.sent.pop(), { type: 'decide' });
    sim.act(G0(sim), { type: 'decide' });
    guesser.show(ink);
    guesser.fc.pickers.at(-1).props.onConfirm([R(sim).painters[1]]);
    assert.deepEqual(guesser.sent.pop(), { type: 'pick', target: R(sim).painters[1] });
    sim.act(G0(sim), { type: 'pick', target: R(sim).painters[1] });
    guesser.show(ink);
    assert.match(guesser.root.visibleText(), /假畫家嘅線索/);
    button(guesser.root, '下一輪').click();
    assert.deepEqual(guesser.sent.pop(), { type: 'next' });

    // one phone: the table's 全部畫好 and 下一輪 are table taps; no 「（你）」 anywhere
    const one = mk(5, 3, {}, banks, { singleDevice: true });
    const tableSent = [];
    const root = new dom.FakeNode('div');
    const fc = fakeComponents(dom.FakeNode);
    const ui = mount(root, { me: null, players: one.players, isHost: true, send() {}, ink() {}, sfx() {}, toast() {},
      tableSend: (a, o) => tableSent.push([a, o]), now: () => one.now, components: fc.components, meta, config: one.config,
      shared: true, atTable: true, mySeats: one.players.map((p) => p.id) });
    mounted.push(ui);
    dealOut(one);
    ui.update(one.view(null), { tableLocked: false });
    button(root, '全部畫好').click();
    assert.deepEqual(tableSent.pop(), [{ type: 'done' }, { confirm: '全部畫好？' }]);
    one.act(one.state.order[0], { type: 'done', table: true, seats: one.state.order.slice() });
    explainOut(one);
    one.act(G0(one), { type: 'pick', target: R(one).real });
    ui.update(one.view(null), { tableLocked: false });
    assert.ok(!root.visibleText().includes('（你）'));
    button(root, '大家睇完').click();
    assert.deepEqual(tableSent.pop(), [{ type: 'next' }, undefined]);
  } finally {
    for (const ui of mounted) ui.destroy();
    dom.restore();
  }
});

test('true-artist: the closed card looks the same for the real painter and a fake (deal, draw, paper and phone)', async () => {
  const dom = installDom();
  const mounted = [];
  try {
    const { mount } = await import('../js/games/true-artist/ui.js');
    for (const over of [{}, { drawMode: 'paper' }]) {
      const sim = mk(5, 4, over);
      const fakeId = fakesOf(sim)[0];
      const seat = (pid) => {
        const root = new dom.FakeNode('div');
        const fc = fakeComponents(dom.FakeNode);
        // a CLOSED cover: the front (the card's words) is not on screen, only what is around it
        const Cover = (props) => { const el = new dom.FakeNode('div'); return { el, update() {}, close() {}, destroy() { el.remove(); } }; };
        const ui = mount(root, { me: pid, players: sim.players, isHost: false, send() {}, ink() {}, tableSend() {}, sfx() {}, toast() {},
          now: () => sim.now, components: { ...fc.components, Cover }, meta, config: sim.config, shared: false, mySeats: [pid] });
        mounted.push(ui);
        return { root, show: () => ui.update(sim.view(pid), { focus: sim.focus(), paused: false, ink: { epoch: sim.state.inkEpoch, strokes: [] } }) };
      };
      const real = seat(R(sim).real);
      const fake = seat(fakeId);
      for (const step of ['deal', 'draw']) {
        assert.equal(phase(sim), step);
        real.show(); fake.show();
        assert.ok(real.root.textContent.length > 0);
        assert.equal(real.root.textContent, fake.root.textContent, `${step}: closed card leaks the role`);
        for (const w of ['照住題目畫', '靠呢條線索', '扮真畫家']) assert.ok(!real.root.textContent.includes(w), w);
        if (step === 'deal') dealOut(sim);
      }
    }
  } finally {
    for (const ui of mounted) ui.destroy();
    dom.restore();
  }
});
