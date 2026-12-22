// ============================================================
// tests/undercover.test.mjs — 誰是臥底
//   node tests/run.mjs undercover
// ============================================================

import { test, assert, Sim, makePlayers, makeBag, HOST, ACT } from './lib.mjs';
import * as game from '../js/games/undercover/game.js';
import { mulberry32, clone } from '../js/core/engine-kit.js';

const { engine: E, config: C, meta, rules, internals: K } = game;

// ---------- fixtures ----------

const BANK = [
  { a: '蘋果', b: '雪梨', cat: '食物', level: 1 },
  { a: '的士', b: '巴士', cat: '交通', level: 1 },
  { a: '壽司', b: '刺身', cat: '日本旅行', level: 2 },
  { a: '烏冬', b: '拉麵', cat: '日本旅行', level: 3 },
  { a: '奶茶', b: '咖啡', cat: '飲品', level: 2 },
  { a: '足球', b: '籃球', cat: '運動', level: 1 },
];
const banks = { undercover: BANK };
const N_RANGE = [4, 5, 6, 7, 8, 9, 10, 11, 12];
const ROLE = { C: 'civilian', U: 'undercover', B: 'blank' };

/** Role counts in `cfg` without a preset mean 自訂 (a named preset would override them). */
const withCounts = (cfg) => (('undercovers' in cfg || 'blanks' in cfg) && !('preset' in cfg) ? { ...cfg, preset: 'custom' } : cfg);

function mk(n, { seed = 1, cfg = {}, bank = BANK, carry } = {}) {
  const config = { ...C.defaults(n), ...withCounts(cfg) };
  const sim = new Sim(game, { n, seed, config, banks: { undercover: bank } });
  if (carry) {           // Sim has no `carry`: deal again with it (same seed, same rng start)
    sim.rng = mulberry32(seed);
    sim.bag = makeBag({ undercover: bank }, mulberry32(seed + 7));
    sim.state = E.setup({ players: clone(sim.players), config: clone(config), ...sim.ctx(), carry });
  }
  return sim;
}

/** Fix the deal: `spec` is one letter per seat p1..pn (C civilian, U undercover, B blank). */
function rig(sim, spec, { starter = 'p1', civ = '蘋果', und = '雪梨' } = {}) {
  const s = sim.state;
  const pids = sim.players.map((p) => p.id);
  assert.equal(spec.length, pids.length, 'spec length');
  s.pair = { civ, und, accept: [civ], cat: '食物', level: 1 };
  pids.forEach((p, i) => {
    s.roles[p] = ROLE[spec[i]];
    s.words[p] = s.roles[p] === 'civilian' ? civ : s.roles[p] === 'undercover' ? und : null;
  });
  const count = (ch) => [...spec].filter((c) => c === ch).length;
  s.counts0 = { civilians: count('C'), undercovers: count('U'), blanks: count('B') };
  s.starter = starter;
  return sim;
}

const ready = (sim) => { for (const p of sim.players) sim.act(p.id, { type: 'ready' }); };

function speakAll(sim) {
  let guard = 0;
  while (sim.state.phase === 'speak' && guard++ < 100) {
    const s = sim.state;
    sim.act(s.order[s.turn], { type: 'done', at: s.phase === 'speak' ? E.view(s, null).speak.id : undefined });
  }
}

/** Discussion → vote: the alive seats tap 開始投票 in seat order until a majority opens it (D2). */
function openVote(sim) {
  for (const p of sim.players) {
    if (sim.state.phase !== 'discuss') break;
    if (sim.state.alive.includes(p.id) && !sim.state.absent?.[p.id]) sim.act(p.id, { type: 'start-vote' });
  }
}

/** ready → speak → discuss → vote */
function toVote(sim) {
  if (sim.state.phase === 'deal') ready(sim);
  speakAll(sim);
  assert.equal(sim.state.phase, 'discuss');
  openVote(sim);
  assert.equal(sim.state.phase, 'vote');
}

/** The result screen: every present seat taps 睇完 (D3). True if the game moved on. */
function goOn(sim) {
  const before = sim.state.phase === 'elim' ? sim.state.elim.seq : null;
  for (const p of sim.players) {
    if (sim.state.phase !== 'elim' || sim.state.elim.seq !== before || sim.state.elim.guess?.pending) break;
    if (!sim.state.absent?.[p.id]) sim.act(p.id, { type: 'continue' });
  }
  return sim.state.phase !== 'elim' || sim.state.elim.seq !== before;
}

/** `map` voter → target | null; missing voters vote for the first candidate that is not themselves. */
function castVotes(sim, map = {}) {
  for (const v of sim.state.voters.slice()) {
    if (sim.state.phase !== 'vote') break;
    const t = v in map ? map[v] : sim.state.candidates.find((c) => c !== v);
    sim.act(v, { type: 'vote', target: t });
  }
}

/** Everybody except `target` votes for `target`; `target` votes for someone else. */
function voteOut(sim, target) {
  const other = sim.state.candidates.find((c) => c !== target);
  const map = {};
  for (const v of sim.state.voters) map[v] = v === target ? other : target;
  castVotes(sim, map);
}

/** Play a whole round that eliminates `target`, then press 繼續 (unless a guess is pending). */
function roundOut(sim, target, { proceed = true } = {}) {
  toVote(sim);
  voteOut(sim, target);
  assert.equal(sim.state.phase, 'elim');
  assert.equal(sim.state.elim.out, target);
  if (proceed && !sim.state.elim.guess?.pending) goOn(sim);
}

const view = (sim, pid) => sim.view(pid);
const phase = (sim) => sim.state.phase;
const unchanged = (sim, pid, action) => {
  const before = JSON.stringify(sim.state);
  const changed = sim.act(pid, action);
  assert.equal(changed, false, `${JSON.stringify(action)} by ${pid} should do nothing in ${sim.state.phase}`);
  assert.equal(JSON.stringify(sim.state), before);
};

// ============================================================
// meta, rules, config
// ============================================================

test('undercover: meta and rules are well-formed', () => {
  assert.equal(meta.id, 'undercover');
  assert.deepEqual(meta.players, [4, 12]);
  assert.deepEqual(meta.banks, ['undercover']);
  assert.equal(meta.css, true);
  assert.equal(meta.singleDevice, 'full');
  assert.ok(['required', 'recommended', 'optional', 'none'].includes(meta.narration));
  assert.ok(meta.minutes[0] < meta.minutes[1]);
  assert.ok(rules.quick.length >= 4 && rules.quick.every((l) => typeof l === 'string' && l.length > 4));
  assert.deepEqual(rules.roles.map((r) => r.id), ['civilian', 'undercover', 'blank']);
  for (const r of rules.roles) assert.ok(r.name && r.emoji && r.team && r.text);
  assert.ok(rules.sections.length >= 4 && rules.sections.every((s) => s.title && s.body));
  for (const fn of ['setup', 'act', 'advance', 'view', 'cue', 'focus', 'autoAct', 'legalActions', 'result']) {
    assert.equal(typeof E[fn], 'function', fn);
  }
});

test('undercover: U1 — rules.quick is at most 6 short lines; every role says what you do and how you win', () => {
  assert.ok(rules.quick.length <= 6, `${rules.quick.length} quick lines`);
  for (const l of rules.quick) assert.ok([...l].length <= 32, `quick line too long: ${l}`);
  for (const r of rules.roles) {
    const [does, win] = r.text.split('點贏：');
    assert.ok(does && does.length >= 10, `${r.id}: what you do`);
    assert.ok(win && win.length >= 6, `${r.id}: how you win`);
    assert.ok([...r.text].length <= 80, `${r.id}: role text too long`);
  }
  // nobody is told their role, so the role texts say so
  assert.match(rules.roles[0].text, /唔知自己係平民/);
  assert.match(rules.roles[1].text, /一開始唔知/);
});

test('undercover: clue rule — the only hard ban is saying your own word (or a character of it); the rest are house rules', () => {
  const body = rules.sections.find((s) => s.title === '形容嘅規矩').body;
  const [hard, house] = body.split('好多人仲會加');
  assert.match(hard, /唯一硬規矩：唔可以講出自己個詞，或者入面任何一個字/);
  assert.doesNotMatch(hard, /翻譯|幾多個字|抄/, 'translation / length / repeats are not universal bans');
  assert.match(house, /翻譯/);
  assert.match(house, /幾多個字/);
  assert.match(house, /開波前講好/);
  assert.match(body, /臥底唔可以為咗收埋自己而亂講無關嘅嘢/, 'CN classic: the clue must be about your own word');
  assert.match(rules.quick.join(''), /唔可以講出個詞或者入面嘅字/);
  assert.doesNotMatch(rules.quick.join(''), /翻譯|字數/);
});

test('undercover: defaults are valid for every head-count and follow the research table', () => {
  const expectU = { 4: 1, 5: 1, 6: 1, 7: 2, 8: 2, 9: 2, 10: 3, 11: 3, 12: 3 };
  for (const n of N_RANGE) {
    const cfg = C.defaults(n);
    const v = C.validate(cfg, n);
    assert.ok(v.ok, `n=${n}: ${v.message}`);
    assert.equal(cfg.preset, 'std');
    assert.equal(cfg.undercovers, expectU[n], `n=${n}`);
    assert.equal(cfg.blanks, 0);
    assert.equal(cfg.win, 'parity');
    assert.equal(cfg.pkVoters, 'all', 'research default ALL_ALIVE');
    assert.equal(cfg.tie, 'pk');
    assert.equal(cfg.majority, false, 'plurality is the norm');
    assert.equal(cfg.guessWinner, 'team');
    assert.equal(cfg.blankNeverFirst, false, 'BACKLOG #20: random over all seats by default');
    assert.equal(cfg.antiStreak, false);
    assert.ok(Array.isArray(C.summary(cfg, n)) && C.summary(cfg, n).length >= 3);
  }
});

test('undercover: #8 — every preset at every head-count is a legal, undecided table with a reason', () => {
  const blankTable = { 5: [3, 1, 1], 6: [4, 1, 1], 7: [5, 1, 1], 8: [6, 1, 1], 9: [6, 2, 1], 10: [7, 2, 1], 11: [8, 2, 1], 12: [8, 3, 1] };
  for (const n of N_RANGE) {
    const field = C.fields(C.defaults(n), n).find((f) => f.key === 'preset');
    const ids = field.options.map((o) => o.value);
    assert.deepEqual(ids, n === 4 ? ['std', 'custom'] : ['std', 'blank', 'custom'], `n=${n}`);
    for (const o of field.options) {
      if (o.value === 'custom') { assert.equal(o.label, '自訂人數'); continue; }
      assert.match(o.label, new RegExp(`^${n} 人：\\d 臥底( \\+ \\d 白板)? — \\S+`), o.label);
    }
    for (const win of K.WIN_MODES) {
      for (const preset of ids.filter((id) => id !== 'custom')) {
        const cfg = { ...C.defaults(n), preset, win };
        const v = C.validate(cfg, n);
        assert.ok(v.ok, `n=${n} ${preset} ${win}: ${v.message}`);
        const pc = K.presetCounts(preset, n);
        assert.equal(K.infiltratorsWin(n - pc.undercovers - pc.blanks, pc.undercovers + pc.blanks, win, n), false);
        const help = C.fields(cfg, n).find((f) => f.key === 'preset').help;
        assert.match(help, /平民投錯/, `n=${n} ${preset}: the reason says how forgiving it is`);
        // the deal really has those counts
        const s = E.setup({ players: makePlayers(n), config: cfg, rng: mulberry32(n), now: 0, bag: makeBag(banks) });
        const count = (r) => Object.values(s.roles).filter((x) => x === r).length;
        assert.deepEqual([count('civilian'), count('undercover'), count('blank')], [n - pc.undercovers - pc.blanks, pc.undercovers, pc.blanks]);
      }
    }
    if (n >= 5) assert.deepEqual([n - K.presetCounts('blank', n).undercovers - 1, K.presetCounts('blank', n).undercovers, 1], blankTable[n], `research blank-on column, n=${n}`);
  }
  assert.match(C.fields({ ...C.defaults(5), preset: 'blank' }, 5).find((f) => f.key === 'preset').help, /投錯一次就輸/);
});

test('undercover: #8 — a preset that does not exist for this head-count is blocked, not silently changed', () => {
  const v = C.validate({ ...C.defaults(6), preset: 'blank' }, 4);
  assert.equal(v.ok, false);
  assert.match(v.message, /4 人唔可以加白板/);
  const s = E.setup({ players: makePlayers(4), config: { preset: 'blank' }, rng: mulberry32(1), now: 0, bag: makeBag(banks) });
  assert.equal(Object.values(s.roles).filter((r) => r !== 'civilian').length, 1, 'setup still deals a legal table');
  assert.equal(C.defaults(4, { ...C.defaults(6), preset: 'blank' }).preset, 'std', 'defaults() falls back');
});

test('undercover: #8 — named presets follow the head-count, 自訂 keeps its counts while they fit', () => {
  const six = C.defaults(6);
  assert.equal(C.defaults(7, six).undercovers, 2, 'std follows n');
  assert.equal(K.merge({ ...six, undercovers: 3 }, 6).undercovers, 1, 'a named preset ignores stale counts');
  const blank = C.defaults(9, { ...six, preset: 'blank' });
  assert.deepEqual([blank.preset, blank.undercovers, blank.blanks], ['blank', 2, 1]);
  const custom = C.defaults(9, { ...C.defaults(8), preset: 'custom', undercovers: 1, blanks: 1 });
  assert.deepEqual([custom.preset, custom.undercovers, custom.blanks], ['custom', 1, 1]);
  const tooBig = C.defaults(4, { ...C.defaults(12), preset: 'custom', undercovers: 3, blanks: 2 });
  assert.ok(C.validate(tooBig, 4).ok, 'falls back to a valid table');
  assert.deepEqual([tooBig.preset, tooBig.undercovers], ['std', 1]);
  const kept = C.defaults(6, { ...six, speakSec: 25, revealRole: false, tie: 'skip', pkVoters: 'others', words: { cats: ['食物'], levels: [1] } });
  assert.equal(kept.speakSec, 25);
  assert.equal(kept.revealRole, false);
  assert.equal(kept.tie, 'skip');
  assert.equal(kept.pkVoters, 'others');
  assert.deepEqual(kept.words, { cats: ['食物'], levels: [1] });
  // counts without a preset (old saved configs, API callers) mean 自訂
  assert.equal(K.merge({ undercovers: 2, blanks: 1 }, 9).preset, 'custom');
});

test('undercover: validate accepts exactly the legal role splits, for every threshold', () => {
  for (const n of N_RANGE) {
    const maxInf = Math.floor((n - 1) / 2);
    const maxBlank = n >= 10 ? 2 : 1;
    for (let u = 0; u <= 6; u++) {
      for (let b = 0; b <= 3; b++) {
        const legal = u + b >= 1 && b <= maxBlank && u + b <= maxInf;
        for (const win of K.WIN_MODES) {
          const v = C.validate({ ...C.defaults(n), preset: 'custom', undercovers: u, blanks: b, win }, n);
          assert.equal(v.ok, legal, `n=${n} u=${u} b=${b} ${win}: ${v.message}`);
          if (legal) {
            // never already decided at the deal
            assert.equal(K.infiltratorsWin(n - u - b, u + b, win, n), false, `n=${n} u=${u} b=${b} ${win}`);
          } else {
            assert.ok(v.message.length > 3);
          }
        }
      }
    }
  }
});

test('undercover: validate rejects head-counts outside 4..12 and coerces form strings', () => {
  assert.equal(C.validate(C.defaults(4), 3).ok, false);
  assert.equal(C.validate(C.defaults(12), 13).ok, false);
  assert.equal(C.validate({ ...C.defaults(8), preset: 'custom', undercovers: '2', blanks: '1' }, 8).ok, true);
  assert.equal(K.merge({ preset: 'custom', undercovers: '2', blanks: '1' }, 8).undercovers, 2);
  assert.equal(C.validate({ ...C.defaults(8), preset: 'custom', undercovers: 'abc' }, 8).ok, true, 'falls back to the recommendation');
  assert.equal(C.validate({ undercovers: -1 }, 8).ok, false);
  assert.equal(C.validate(null, 8).ok, true);
  assert.equal(K.merge({ preset: 'nope', win: 'nope', pkVoters: 5, guessWinner: {} }, 8).preset, 'std');
});

test('undercover: validate warns about lopsided tables but still allows them', () => {
  const w = (n, patch) => {
    const v = C.validate({ ...C.defaults(n), ...withCounts(patch) }, n);
    assert.ok(v.ok, v.message);
    return v.warnings.join('|');
  };
  assert.match(w(5, { preset: 'blank' }), /投錯 1 個平民/);
  assert.match(w(4, { win: 'last3' }), /投錯 1 個平民/);
  assert.match(w(4, { win: 'civ_le_2' }), /投錯 1 個平民/);
  assert.match(w(10, { undercovers: 1 }), /臥底方好難贏/);
  assert.match(w(5, { blanks: 1 }), /白板/);
  assert.match(w(7, { undercovers: 0, blanks: 1 }), /冇臥底/);
  assert.match(w(12, { win: 'last3' }), /剩 3 人或者人數追上/, '3 undercovers under pure last3');
  assert.doesNotMatch(w(12, { win: 'last3OrParity' }), /剩 3 人或者人數追上/);
  assert.match(w(8, { preset: 'blank', blankGuess: false }), /唔可以估詞/);
  assert.equal(w(8, {}), '');
});

test('undercover: thresholds — parity is equal-or-more; pure last3 fires later than parity with 2+ infiltrators; C == 0 always ends it', () => {
  const { infiltratorsWin: win } = K;
  assert.equal(win(3, 0, 'parity'), false);
  assert.equal(win(3, 1, 'parity'), false);
  assert.equal(win(2, 1, 'parity'), false);
  assert.equal(win(1, 1, 'parity'), true);
  assert.equal(win(2, 2, 'parity'), true, 'equal counts is enough');
  assert.equal(win(3, 1, 'last3'), false);           // 4 left
  assert.equal(win(2, 1, 'last3'), true, 'one undercover: last3 is one mis-vote earlier than parity');
  assert.equal(win(1, 2, 'last3'), true);
  assert.equal(win(2, 2, 'last3'), false, '2C v 2U: parity, but pure last3 plays on');
  assert.equal(win(3, 3, 'last3'), false);
  assert.equal(win(3, 3, 'parity'), true);
  assert.equal(win(1, 4, 'last3'), false, '4+ infiltrators: T <= 3 is unreachable');
  assert.equal(win(0, 4, 'last3'), true, 'safety net: nobody left to vote them out');
  for (const m of K.WIN_MODES) {
    assert.equal(win(0, 1, m, 12), true, `${m}: C == 0`);
    assert.equal(win(0, 5, m, 12), true, `${m}: C == 0`);
    assert.equal(win(5, 0, m, 12), false, `${m}: no infiltrators never wins for them`);
    assert.equal(win(1, 1, m, 12), true, `${m}: T = 2 always ends the game`);
    assert.equal(win(0, 2, m, 12), true, `${m}: T = 2 always ends the game`);
  }
});

test('undercover: thresholds — last3OrParity, civ_le_2, one_civ and size_based match the research table', () => {
  const { infiltratorsWin: win } = K;
  // last3OrParity: whichever first
  assert.equal(win(2, 2, 'last3OrParity'), true);
  assert.equal(win(2, 1, 'last3OrParity'), true);
  assert.equal(win(3, 2, 'last3OrParity'), false);
  // civ_le_2: same as last3 for 1 undercover, same as parity for 2, later than parity for 3+
  assert.equal(win(2, 1, 'civ_le_2'), true);
  assert.equal(win(3, 1, 'civ_le_2'), false);
  assert.equal(win(2, 2, 'civ_le_2'), true);
  assert.equal(win(3, 3, 'civ_le_2'), false, 'later than parity with 3');
  // one_civ: same as parity for 1, harder than parity for 2+
  assert.equal(win(1, 1, 'one_civ'), true);
  assert.equal(win(2, 1, 'one_civ'), false);
  assert.equal(win(2, 2, 'one_civ'), false);
  assert.equal(win(1, 2, 'one_civ'), true);
  // size_based (cutoff 7): small games last 2, large games last 3
  assert.equal(win(2, 1, 'size_based', 6), false);
  assert.equal(win(1, 1, 'size_based', 6), true);
  assert.equal(win(2, 1, 'size_based', 7), true);
  assert.equal(win(3, 1, 'size_based', 12), false);
  // mis-votes for every valid split, every threshold: the fatal one is exactly where the threshold starts to hold
  for (const n of N_RANGE) {
    for (let inf = 1; inf <= Math.floor((n - 1) / 2); inf++) {
      const civ = n - inf;
      assert.equal(K.lossAfter(civ, inf, 'parity', n), civ - inf, `parity mis-votes n=${n} inf=${inf}`);
      for (const m of K.WIN_MODES) {
        const l = K.lossAfter(civ, inf, m, n);
        assert.ok(l >= 1 && l <= civ, `${m} n=${n} inf=${inf}`);
        assert.equal(win(civ - l, inf, m, n), true);
        assert.equal(win(civ - l + 1, inf, m, n), false);
      }
      // research notation: pure last3 shifts the mis-votes by 2I - 3 while all infiltrators live (until unreachable)
      if (inf <= 3) assert.equal(K.lossAfter(civ, inf, 'last3', n), Math.min(civ, civ - inf + (2 * inf - 3)), `last3 n=${n} inf=${inf}`);
      else assert.equal(K.lossAfter(civ, inf, 'last3', n), civ, '4+ infiltrators: only the C == 0 net ends it');
    }
  }
});

test('undercover: fields describe the form and respect the head-count', () => {
  for (const n of N_RANGE) {
    const std = C.fields(C.defaults(n), n).map((f) => f.key);
    assert.ok(!std.includes('undercovers') && !std.includes('blanks'), 'a named preset hides the count steppers');
    assert.ok(!std.includes('blankGuess') && !std.includes('blankNeverFirst'), 'no white card, no white-card settings');
    const cfg = { ...C.defaults(n), preset: 'custom', blanks: n >= 5 ? 1 : 0 };
    const fields = C.fields(cfg, n);
    const keys = fields.map((f) => f.key);
    for (const k of ['preset', 'undercovers', 'blanks', 'win', 'tie', 'pkVoters', 'majority', 'revealRole', 'abstain', 'antiStreak', 'speakSec', 'discussSec', 'voteSec', 'words']) {
      assert.ok(keys.includes(k), `${k} missing`);
    }
    if (n >= 5) for (const k of ['blankGuess', 'guessWinner', 'blankNeverFirst']) assert.ok(keys.includes(k), `${k} missing`);
    assert.equal(new Set(keys).size, keys.length);
    for (const f of fields) {
      assert.ok(['int', 'bool', 'select', 'seconds', 'categories'].includes(f.type), f.type);
      assert.ok(f.label);
      if (f.type === 'select') assert.ok(f.options.length >= 2 && f.options.every((o) => 'value' in o && o.label));
    }
    assert.deepEqual(fields.find((f) => f.key === 'win').options.map((o) => o.value), K.WIN_MODES);
    const u = fields.find((f) => f.key === 'undercovers');
    assert.equal(u.max, Math.floor((n - 1) / 2) - cfg.blanks);
    const b = fields.find((f) => f.key === 'blanks');
    assert.equal(b.max, Math.min(n >= 10 ? 2 : 1, Math.floor((n - 1) / 2) - cfg.undercovers));
    const w = fields.find((f) => f.key === 'words');
    assert.equal(w.type, 'categories');
    assert.equal(w.bank, 'undercover');
    assert.ok(w.options.length >= 10);
    assert.equal(w.matches({ cats: ['交通'], levels: [] }, { a: 'x', b: 'y', cat: '交通', level: 3 }), true);
    assert.equal(w.matches({ cats: ['交通'], levels: [] }, { a: 'x', b: 'y', cat: '食物', level: 3 }), false);
    assert.equal(w.matches({ cats: [], levels: [1, 2] }, { cat: '食物', level: 3 }), false);
  }
});

test('undercover: the words field carries 已用/總數 when the lobby hands over the bag', () => {
  const bag = makeBag(banks);
  const none = C.fields(C.defaults(6), 6).find((f) => f.key === 'words');
  assert.equal(none.stats, undefined);
  const all = C.fields(C.defaults(6), 6, { bag }).find((f) => f.key === 'words');
  assert.deepEqual(all.stats, { used: 0, total: BANK.length });
  bag.draw('undercover', (e) => e.cat === '交通');
  const traffic = C.fields({ ...C.defaults(6), words: { cats: ['交通'], levels: [] } }, 6, { bag }).find((f) => f.key === 'words');
  assert.deepEqual(traffic.stats, { used: 1, total: 1 });
  const lv = C.fields({ ...C.defaults(6), words: { cats: [], levels: [1, 3] } }, 6, { bag }).find((f) => f.key === 'words');
  assert.equal(lv.stats.total, BANK.filter((e) => e.level !== 2).length);
  const broken = C.fields(C.defaults(6), 6, { bag: { stats() { throw new Error('bank not loaded'); } } }).find((f) => f.key === 'words');
  assert.equal(broken.stats, undefined);
});

test('undercover: summary lines mention what the host changed', () => {
  const cfg = {
    ...C.defaults(8), preset: 'blank', revealRole: false, abstain: true, win: 'last3', tie: 'skip', pkVoters: 'others', majority: true,
    guessWinner: 'blank', blankNeverFirst: true, antiStreak: true,
    speakSec: 30, discussSec: 90, voteSec: 20, words: { cats: ['食物', '飲品'], levels: [1, 2] },
  };
  const text = C.summary(cfg, 8).join('\n');
  for (const frag of [
    '平民 6', '臥底 1', '白板 1', '多啲變化', '剩 3 個人', '平票即係冇人出局', '食物、飲品', '簡單、中等', '唔公開身份', '容許棄票',
    '發言限時 30', '討論限時 90', '投票限時 20', '白板出局可以估詞', 'PK 淨係冇份 PK 嘅人投', '要過半數先出局', '淨係白板自己贏',
    '白板唔會第一個講', '避免同一個人連續做臥底',
  ]) {
    assert.ok(text.includes(frag), `summary lacks ${frag}\n${text}`);
  }
  const plain = C.summary(C.defaults(8), 8).join('\n');
  assert.match(plain, /平民 6 · 臥底 2（新手友善）/);
  for (const frag of ['白板', 'PK 淨係', '過半數', '連續', '第一個講']) assert.ok(!plain.includes(frag), `default summary mentions ${frag}`);
});

test('undercover: word filter normalisation accepts forms and garbage', () => {
  assert.deepEqual(K.normaliseWords(undefined), { cats: [], levels: [] });
  assert.deepEqual(K.normaliseWords(['食物', '食物', 5]), { cats: ['食物'], levels: [] });
  assert.deepEqual(K.normaliseWords({ cats: ['x'], levels: ['2', 3, 9, 'a'] }), { cats: ['x'], levels: [2, 3] });
  assert.deepEqual(K.normaliseWords('食物'), { cats: [], levels: [] });
  assert.equal(K.matches(undefined, { cat: 'anything' }), true);
});

// ============================================================
// setup
// ============================================================

test('undercover: setup deals the configured table with one shared civilian word', () => {
  for (const n of N_RANGE) {
    for (const blanks of [0, 1]) {
      const cfg = { ...C.defaults(n), preset: 'custom', blanks };
      if (!C.validate(cfg, n).ok) continue;
      const sim = mk(n, { seed: n * 10 + blanks, cfg });
      const s = sim.state;
      const by = { civilian: [], undercover: [], blank: [] };
      for (const p of sim.players) by[s.roles[p.id]].push(p.id);
      assert.equal(by.undercover.length, cfg.undercovers);
      assert.equal(by.blank.length, blanks);
      assert.equal(by.civilian.length, n - cfg.undercovers - blanks);
      assert.notEqual(s.pair.civ, s.pair.und);
      for (const p of by.civilian) assert.equal(s.words[p], s.pair.civ);
      for (const p of by.undercover) assert.equal(s.words[p], s.pair.und);
      for (const p of by.blank) assert.equal(s.words[p], null);
      assert.ok(BANK.some((e) => [e.a, e.b].includes(s.pair.civ) && [e.a, e.b].includes(s.pair.und)));
      assert.equal(s.phase, 'deal');
      assert.equal(s.round, 1);
    }
  }
});

test('undercover: which word the civilians get is random, roles are shuffled', () => {
  let civIsA = 0;
  const holder = new Set();
  for (let seed = 1; seed <= 80; seed++) {
    const sim = mk(6, { seed, bank: [BANK[0]] });
    if (sim.state.pair.civ === '蘋果') civIsA++;
    holder.add(Object.keys(sim.state.roles).find((p) => sim.state.roles[p] === 'undercover'));
  }
  assert.ok(civIsA > 20 && civIsA < 60, `orientation ${civIsA}/80`);
  assert.equal(holder.size, 6, 'every seat gets to be the undercover');
});

test('undercover: category and level filters narrow the draw', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const t = mk(6, { seed, cfg: { words: { cats: ['交通'], levels: [] } } });
    assert.ok(['的士', '巴士'].includes(t.state.pair.civ));
    assert.equal(E.view(t.state, 'p1').relaxed, undefined);
    const l = mk(6, { seed, cfg: { words: { cats: [], levels: [3] } } });
    assert.ok(['烏冬', '拉麵'].includes(l.state.pair.civ));
    const both = mk(6, { seed, cfg: { words: { cats: ['日本旅行'], levels: [2] } } });
    assert.ok(['壽司', '刺身'].includes(both.state.pair.civ));
  }
});

test('undercover: a filter that matches nothing is relaxed and flagged; an empty bank falls back', () => {
  const relaxed = mk(6, { cfg: { words: { cats: ['節日'], levels: [] } } });
  assert.ok(BANK.some((e) => e.a === relaxed.state.pair.civ || e.b === relaxed.state.pair.civ));
  assert.equal(E.view(relaxed.state, 'p1').relaxed, true);
  const empty = mk(6, { bank: [] });
  assert.ok(empty.state.pair.civ && empty.state.pair.und && empty.state.pair.civ !== empty.state.pair.und);
  const junk = mk(6, { bank: [{ a: '同', b: '同', cat: '食物', level: 1 }, { a: '', b: 'x' }] });
  assert.notEqual(junk.state.pair.civ, junk.state.pair.und);
  // a bank that never draws still works
  const noBag = E.setup({ players: makePlayers(6), config: C.defaults(6), rng: mulberry32(3), now: 0, bag: undefined });
  assert.equal(noBag.phase, 'deal');
});

test('undercover: #20 — the first speaker is random over ALL seats, undercover and white card included', () => {
  const N = 600;
  const byRole = { civilian: 0, undercover: 0, blank: 0 };
  const seats = new Set();
  for (let seed = 1; seed <= N; seed++) {
    const sim = mk(6, { seed, cfg: { preset: 'blank' } });          // 4 civilians, 1 undercover, 1 white card
    byRole[sim.state.roles[sim.state.starter]]++;
    seats.add(sim.state.starter);
  }
  assert.equal(seats.size, 6, 'every seat starts sometimes');
  // each role starts about as often as it has seats: 4/6, 1/6, 1/6 (generous bounds)
  assert.ok(byRole.undercover > N / 6 * 0.6 && byRole.undercover < N / 6 * 1.4, JSON.stringify(byRole));
  assert.ok(byRole.blank > N / 6 * 0.6 && byRole.blank < N / 6 * 1.4, JSON.stringify(byRole));
  assert.ok(byRole.civilian > N * 4 / 6 * 0.8, JSON.stringify(byRole));
  // the house rule narrows it — and is announced in the summary
  for (let seed = 1; seed <= 150; seed++) {
    const a = mk(6, { seed, cfg: { preset: 'blank', blankNeverFirst: true } });
    assert.notEqual(a.state.roles[a.state.starter], 'blank');
  }
  assert.ok(C.summary({ ...C.defaults(6), preset: 'blank', blankNeverFirst: true }, 6).includes('白板唔會第一個講'));
});

test('undercover: #20 — anti-streak keeps last game\'s undercover / white card civilian when the pool allows (off by default)', () => {
  const special = (s) => s.seats.filter((p) => s.roles[p] !== 'civilian');
  let repeatsOff = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const first = mk(8, { seed, cfg: { preset: 'blank', antiStreak: true } });
    const carry = { special: special(first.state) };              // 8 players, blank preset: 1 undercover + 1 white card
    const on = mk(8, { seed: seed + 1000, cfg: { preset: 'blank', antiStreak: true }, carry });
    for (const p of carry.special) assert.equal(on.state.roles[p], 'civilian', `seed ${seed}: ${p} special twice running`);
    const off = mk(8, { seed: seed + 1000, cfg: { preset: 'blank' }, carry });
    if (special(off.state).some((p) => carry.special.includes(p))) repeatsOff++;
  }
  assert.ok(repeatsOff > 20, `off by default: repeats happen naturally (${repeatsOff}/200)`);
  // the pool does not allow it: 4 of 5 seats were special last time, 2 are needed now
  const carry = { special: ['p1', 'p2', 'p3', 'p4'] };
  const tight = mk(5, { seed: 3, cfg: { preset: 'custom', undercovers: 2, blanks: 0, antiStreak: true }, carry });
  assert.equal(special(tight.state).filter((p) => p === 'p5').length, 1, 'the one fresh seat is special first');
  assert.equal(special(tight.state).length, 2, 'the counts still hold');
  // carry from the result, garbage carry is ignored
  const done = mk(6, { seed: 4, cfg: { antiStreak: true } });
  done.runRandom();
  assert.deepEqual(done.result().carry, { special: special(done.state) });
  for (const junk of [null, 5, { special: 'p1' }, { special: [7, 'ghost'] }]) {
    assert.doesNotThrow(() => E.setup({ players: makePlayers(6), config: { ...C.defaults(6), antiStreak: true }, rng: mulberry32(1), now: 0, bag: makeBag(banks), carry: junk }));
  }
});

test('undercover: setup survives nonsense config by clamping it', () => {
  for (const n of [4, 7, 12]) {
    const s = E.setup({ players: makePlayers(n), config: { undercovers: 99, blanks: 99, win: 'x', tie: 5 }, rng: mulberry32(1), now: 0, bag: makeBag(banks) });
    const infiltrators = Object.values(s.roles).filter((r) => r !== 'civilian').length;
    assert.ok(infiltrators <= Math.floor((n - 1) / 2));
    assert.ok(infiltrators >= 1);
    assert.equal(s.cfg.win, 'parity');
    assert.equal(s.cfg.tie, 'pk');
  }
  const s = E.setup({ players: makePlayers(6), config: { undercovers: 0, blanks: 0 }, rng: mulberry32(1), now: 0, bag: makeBag(banks) });
  assert.equal(Object.values(s.roles).filter((r) => r === 'undercover').length, 1);
});

// ============================================================
// deal
// ============================================================

test('undercover: nobody speaks until every seat has confirmed its word', () => {
  const sim = mk(5, { seed: 3 });
  rig(sim, 'CCCCU');
  assert.equal(phase(sim), 'deal');
  assert.deepEqual(sim.focus().pids, ['p1', 'p2', 'p3', 'p4', 'p5']);
  assert.ok(sim.act('p3', { type: 'ready' }));
  assert.equal(sim.act('p3', { type: 'ready' }), false, 'ready is idempotent');
  assert.deepEqual(sim.focus().pids, ['p1', 'p2', 'p4', 'p5']);
  for (const p of ['p1', 'p2', 'p4']) sim.act(p, { type: 'ready' });
  assert.equal(phase(sim), 'deal');
  assert.deepEqual(view(sim, null).deal, { ready: ['p1', 'p2', 'p3', 'p4'], total: 5 });
  sim.act('p5', { type: 'ready' });
  assert.equal(phase(sim), 'speak');
  assert.equal(sim.focus(), null);
  assert.equal(sim.state.round, 1);
  assert.equal(view(sim, null).speak.pid, 'p1');
});

test('undercover: foreign seats, garbage and out-of-phase actions change nothing', () => {
  const sim = mk(5, { seed: 3 });
  rig(sim, 'CCCCU');
  const junk = [
    undefined, null, 'ready', 7, {}, { type: 5 }, { type: 'nope' }, { type: 'vote', target: 'p2' }, { type: 'done' },
    { type: 'continue' }, { type: 'start-vote' }, { type: 'guess', word: '蘋果' }, { type: 'review-end' },
    { type: ACT.NEXT }, { type: ACT.CUE_DONE, id: 'x' }, { type: ACT.AUTO, pid: 'p1' },
  ];
  for (const a of junk) {
    unchanged(sim, 'p1', a);
    unchanged(sim, 'ghost', { type: 'ready' });
  }
  for (const pid of [undefined, null, 5, '@host-ish', '__proto__']) unchanged(sim, pid, { type: 'ready' });
  assert.throws(() => { throw new Error('x'); }); // sanity: assert.throws works in this harness
  assert.doesNotThrow(() => E.act(clone(sim.state), undefined, { rng: mulberry32(1), now: 1 }));
  assert.doesNotThrow(() => E.act(clone(sim.state), { pid: 'p1' }, { rng: mulberry32(1), now: 1 }));
});

// ============================================================
// speaking
// ============================================================

test('undercover: speaking starts at the starter, follows seat order and wraps', () => {
  const sim = mk(6, { seed: 4 });
  rig(sim, 'CCCCCU', { starter: 'p4' });
  ready(sim);
  assert.deepEqual(sim.state.order, ['p4', 'p5', 'p6', 'p1', 'p2', 'p3']);
  assert.equal(view(sim, 'p2').speak.pid, 'p4');
  assert.deepEqual(sim.legal('p4').map((a) => a.type).filter((t) => t === 'done'), ['done']);
  assert.deepEqual(sim.legal('p5').filter((a) => a.type === 'done'), []);
  speakAll(sim);
  assert.equal(phase(sim), 'discuss');
  assert.equal(view(sim, null).speak, undefined);
});

test('undercover: a stale or double tap on 講完喇 cannot skip the next speaker', () => {
  const sim = mk(5, { seed: 5 });
  rig(sim, 'CCCCU');
  ready(sim);
  const at0 = view(sim, 'p1').speak.id;
  assert.ok(sim.act('p1', { type: 'done', at: at0 }));
  unchanged(sim, 'p1', { type: 'done', at: at0 });
  assert.equal(sim.state.turn, 1);
  assert.ok(sim.act('p3', { type: 'done' }), 'any seat may press it (shared phone); no step id = unguarded');
  assert.equal(sim.state.turn, 2);
});

test('undercover: later rounds start after the previous first speaker and skip the eliminated', () => {
  const sim = mk(7, { seed: 6 });
  rig(sim, 'CCCCCUU', { starter: 'p3' });
  ready(sim);
  assert.deepEqual(sim.state.order, ['p3', 'p4', 'p5', 'p6', 'p7', 'p1', 'p2']);
  roundOut(sim, 'p4');                                   // civilian p4 leaves
  assert.equal(phase(sim), 'speak');
  assert.equal(sim.state.round, 2);
  assert.deepEqual(sim.state.order, ['p5', 'p6', 'p7', 'p1', 'p2', 'p3'], 'next alive after p3 is p5, dead p4 skipped');
  roundOut(sim, 'p5');
  assert.deepEqual(sim.state.order, ['p6', 'p7', 'p1', 'p2', 'p3'], 'rotation continues from the previous FIRST speaker');
  assert.ok(!sim.state.order.includes('p4') && !sim.state.order.includes('p5'));
});

test('undercover: speaking timer skips a slow speaker; no timer means no deadline', () => {
  const none = mk(5, { seed: 7 });
  rig(none, 'CCCCU');
  ready(none);
  assert.equal(none.state.deadline, null);
  assert.equal(view(none, 'p1').deadline, undefined);
  assert.equal(none.advance(), false);

  const sim = mk(5, { seed: 7, cfg: { speakSec: 20 } });
  rig(sim, 'CCCCU');
  ready(sim);
  const t0 = sim.now;
  assert.equal(sim.state.deadline, t0 + 20_000);
  assert.equal(view(sim, 'p2').timerLabel, '發言');
  assert.equal(E.advance(clone(sim.state), { rng: sim.rng, now: t0 + 19_999 }).turn, 0, 'too early is a no-op');
  assert.ok(sim.advance());
  assert.equal(sim.state.turn, 1);
  assert.equal(sim.state.deadline, sim.now + 20_000, 'every turn gets a fresh clock');
  while (phase(sim) === 'speak') sim.advance();
  assert.equal(phase(sim), 'discuss');
  assert.equal(sim.state.deadline, null, 'discussion is untimed by default');
});

test('undercover: discussion ends when a majority of the alive seats opens the vote, or when its timer runs out', () => {
  const sim = mk(5, { seed: 8, cfg: { discussSec: 60 } });
  rig(sim, 'CCCCU');
  ready(sim);
  speakAll(sim);
  assert.equal(phase(sim), 'discuss');
  assert.equal(sim.state.deadline, sim.now + 60_000);
  assert.equal(view(sim, 'p1').timerLabel, '討論');
  assert.ok(sim.advance());
  assert.equal(phase(sim), 'vote');

  const manual = mk(5, { seed: 8 });
  rig(manual, 'CCCCU');
  ready(manual);
  speakAll(manual);
  assert.deepEqual(view(manual, 'p1').discuss, { want: [], need: 3, total: 5 }, '5 alive: 3 is a majority');
  assert.ok(manual.act('p5', { type: 'start-vote' }));
  assert.equal(phase(manual), 'discuss', 'one eager seat does not end the talk for everybody');
  unchanged(manual, 'p5', { type: 'start-vote' });
  assert.deepEqual(manual.legal('p5').filter((a) => a.type !== 'swap'), [], 'a seat that asked has nothing more to do (換題 aside, round 1 only)');
  assert.ok(manual.act('p2', { type: 'start-vote' }));
  assert.deepEqual(view(manual, 'p3').discuss.want, ['p2', 'p5']);
  assert.ok(manual.act('p1', { type: 'start-vote' }));
  assert.equal(phase(manual), 'vote', 'the third of five opens the vote');
  unchanged(manual, 'p1', { type: 'start-vote' });
});

// ============================================================
// voting
// ============================================================

test('undercover: ballots are validated (self, dead, unknown, abstain, wrong phase)', () => {
  const sim = mk(6, { seed: 9 });
  rig(sim, 'CCCCCU');
  unchanged(sim, 'p1', { type: 'vote', target: 'p2' });             // not voting yet
  toVote(sim);
  unchanged(sim, 'p1', { type: 'vote', target: 'p1' });             // self
  unchanged(sim, 'p1', { type: 'vote', target: 'nobody' });
  unchanged(sim, 'p1', { type: 'vote', target: 7 });
  unchanged(sim, 'p1', { type: 'vote', target: null });             // abstain is off
  unchanged(sim, 'p1', { type: 'vote' });
  unchanged(sim, 'p1', { type: 'vote', target: { x: 1 } });
  unchanged(sim, 'ghost', { type: 'vote', target: 'p2' });
  assert.ok(sim.act('p1', { type: 'vote', target: 'p2' }));
  assert.equal(view(sim, 'p1').me.myVote, 'p2');
  assert.equal(view(sim, 'p2').me.myVote, undefined, 'a ballot is private');
  assert.deepEqual(view(sim, 'p3').vote.done, ['p1']);
  assert.equal(JSON.stringify(view(sim, 'p3')).includes('"p1":"p2"'), false);
});

test('undercover: a dead seat cannot be voted for or vote', () => {
  const sim = mk(7, { seed: 10 });
  rig(sim, 'CCCCCUU');
  roundOut(sim, 'p6');
  toVote(sim);
  assert.ok(!sim.state.voters.includes('p6'));
  assert.ok(!sim.state.candidates.includes('p6'));
  unchanged(sim, 'p6', { type: 'vote', target: 'p1' });
  unchanged(sim, 'p1', { type: 'vote', target: 'p6' });
  assert.equal(view(sim, 'p6').me.canVote, false);
  assert.deepEqual(view(sim, 'p6').me.targets, []);
  assert.deepEqual(view(sim, 'p1').me.targets, ['p2', 'p3', 'p4', 'p5', 'p7']);
});

test('undercover: abstaining only works when allowed; a ballot can be changed until the last one lands', () => {
  const sim = mk(6, { seed: 11, cfg: { abstain: true } });
  rig(sim, 'CCCCCU');
  toVote(sim);
  assert.ok(sim.act('p1', { type: 'vote', target: null }));
  assert.equal(view(sim, 'p1').me.myVote, null);
  assert.ok(sim.act('p1', { type: 'vote', target: 'p2' }), 'change of mind');
  assert.equal(sim.act('p1', { type: 'vote', target: 'p2' }), false, 'same ballot is no change');
  assert.equal(sim.focus().pids.includes('p1'), false);
  assert.deepEqual(sim.legal('p1').filter((a) => a.type === 'vote').map((a) => a.target).sort(), [null, 'p3', 'p4', 'p5', 'p6']);
});

test('undercover: the vote resolves the moment the last voter has voted', () => {
  const sim = mk(5, { seed: 12 });
  rig(sim, 'CCCCU');
  toVote(sim);
  for (const v of ['p1', 'p2', 'p3', 'p4']) {
    sim.act(v, { type: 'vote', target: 'p5' });
    assert.equal(phase(sim), 'vote');
  }
  assert.deepEqual(sim.focus().pids, ['p5']);
  sim.act('p5', { type: 'vote', target: 'p1' });
  assert.equal(phase(sim), 'elim');
  assert.equal(sim.state.elim.out, 'p5');
  assert.deepEqual(sim.state.elim.counts, { p5: 4, p1: 1 });
  assert.equal(sim.focus(), null);
});

test('undercover: a vote timer counts missing ballots as abstentions', () => {
  const sim = mk(5, { seed: 13, cfg: { voteSec: 30 } });
  rig(sim, 'CCCCU');
  toVote(sim);
  assert.equal(sim.state.deadline, sim.now + 30_000);
  assert.equal(view(sim, 'p1').timerLabel, '投票');
  sim.act('p1', { type: 'vote', target: 'p5' });
  sim.act('p2', { type: 'vote', target: 'p5' });
  assert.ok(sim.advance());
  assert.equal(phase(sim), 'elim');
  assert.equal(sim.state.elim.out, 'p5');
  assert.deepEqual(sim.state.elim.ballots, { p1: 'p5', p2: 'p5', p3: null, p4: null, p5: null });
});

test('undercover: nobody voting means nobody leaves', () => {
  const sim = mk(5, { seed: 14, cfg: { voteSec: 30 } });
  rig(sim, 'CCCCU');
  toVote(sim);
  sim.advance();
  assert.equal(sim.state.elim.kind, 'none');
  assert.equal(sim.state.elim.reason, 'nobody');
  assert.equal(sim.state.alive.length, 5);
  assert.match(sim.cue().text, /冇人投票/);
  goOn(sim);
  assert.equal(sim.state.round, 2);
  assert.equal(phase(sim), 'speak');
});

// ============================================================
// ties
// ============================================================

/** 8 players, p1..p4 vs p5..p8: a clean 4–4 split between p7 and p8 is impossible with 8 ballots on 2 targets only if nobody else is voted, so use 3/3/2. */
function tieMain(sim, a, b) {
  const voters = sim.state.voters.slice();
  const map = {};
  // first half votes a, second half votes b, last two voters vote each other's target so a and b tie
  const rest = voters.filter((v) => v !== a && v !== b);
  rest.forEach((v, i) => { map[v] = i % 2 === 0 ? a : b; });
  map[a] = b;
  map[b] = a;
  castVotes(sim, map);
}

test('undercover: a tie goes to PK — the tied speak again, then everybody re-votes between them', () => {
  const sim = mk(8, { seed: 15 });
  rig(sim, 'CCCCCCUU');
  toVote(sim);
  tieMain(sim, 'p7', 'p8');
  assert.equal(phase(sim), 'elim');
  const e = view(sim, 'p1').elim;
  assert.equal(e.kind, 'pk');
  assert.deepEqual(e.cands.slice().sort(), ['p7', 'p8']);
  assert.equal(e.out, null);
  assert.equal(sim.state.alive.length, 8, 'nobody left yet');
  assert.match(sim.cue().text, /平票/);
  goOn(sim);
  assert.equal(phase(sim), 'speak');
  assert.equal(sim.state.speakKind, 'pk');
  assert.deepEqual(sim.state.order, ['p7', 'p8'], 'only the tied, in the round order');
  assert.equal(sim.state.round, 1, 'PK belongs to the same round');
  assert.match(sim.cue().text, /再用一句嘢/);
  speakAll(sim);
  assert.equal(phase(sim), 'vote', 'no free discussion before the PK vote');
  assert.equal(sim.state.voteKind, 'pk');
  assert.deepEqual(sim.state.candidates, ['p7', 'p8']);
  assert.equal(sim.state.voters.length, 8, 'everybody alive votes (research default ALL_ALIVE)');
  unchanged(sim, 'p1', { type: 'vote', target: 'p2' });
  unchanged(sim, 'p7', { type: 'vote', target: 'p7' });
  assert.deepEqual(view(sim, 'p7').me.targets, ['p8'], 'a tied player can only vote for the other');
  assert.deepEqual(view(sim, 'p1').me.targets, ['p7', 'p8']);
  castVotes(sim, { p1: 'p7', p2: 'p7', p3: 'p7', p4: 'p7', p5: 'p8', p6: 'p8', p7: 'p8', p8: 'p7' });
  assert.equal(sim.state.elim.out, 'p7');
  assert.equal(sim.state.elim.voteKind, 'pk');
  assert.equal(sim.state.alive.length, 7);
});

test('undercover: PK voters — NON_TIED lets only the others vote; with a 2-way tie both settings agree', () => {
  const sim = mk(8, { seed: 15, cfg: { pkVoters: 'others' } });
  rig(sim, 'CCCCCCUU');
  toVote(sim);
  tieMain(sim, 'p7', 'p8');
  assert.match(sim.cue().text, /其他人再投一次/);
  goOn(sim);
  speakAll(sim);
  assert.equal(sim.state.voteKind, 'pk');
  assert.deepEqual(sim.state.voters, ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'], 'the tied do not vote');
  unchanged(sim, 'p7', { type: 'vote', target: 'p8' });
  assert.equal(view(sim, 'p7').me.canVote, false);
  assert.equal(view(sim, 'p7').hint, '你喺 PK 入面，今次由其他人投。');
  assert.deepEqual(sim.focus().pids, ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
  castVotes(sim, { p1: 'p7', p2: 'p7', p3: 'p7', p4: 'p7', p5: 'p8', p6: 'p8' });
  assert.equal(sim.state.elim.out, 'p7');

  // 2-way tie, no abstain: under ALL_ALIVE the two tied must vote for each other, so their ballots cancel
  for (let seed = 1; seed <= 40; seed++) {
    const outs = {};
    for (const pkVoters of ['all', 'others']) {
      const r = mk(8, { seed, cfg: { pkVoters } });
      rig(r, 'CCCCCCUU');
      toVote(r);
      tieMain(r, 'p7', 'p8');
      goOn(r);
      speakAll(r);
      const rng = mulberry32(seed);
      const map = {};
      for (const v of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) map[v] = rng() < 0.5 ? 'p7' : 'p8';
      map.p7 = 'p8';
      map.p8 = 'p7';
      castVotes(r, map);
      outs[pkVoters] = r.state.elim.out ?? 'none';
    }
    assert.equal(outs.all, outs.others, `seed ${seed}`);
  }
});

test('undercover: PK in a 3-way tie — everybody alive votes, the tied only for the other tied', () => {
  const sim = mk(9, { seed: 44 });
  rig(sim, 'CCCCCCCUU');
  toVote(sim);
  // p1, p2, p3 get 3 votes each
  castVotes(sim, { p1: 'p2', p2: 'p3', p3: 'p1', p4: 'p1', p5: 'p1', p6: 'p2', p7: 'p2', p8: 'p3', p9: 'p3' });
  assert.equal(sim.state.elim.kind, 'pk');
  assert.deepEqual(sim.state.elim.cands.slice().sort(), ['p1', 'p2', 'p3']);
  goOn(sim);
  speakAll(sim);
  assert.equal(sim.state.voters.length, 9);
  assert.deepEqual(view(sim, 'p1').me.targets, ['p2', 'p3']);
  assert.deepEqual(view(sim, 'p9').me.targets, ['p1', 'p2', 'p3']);
});

test('undercover: no-majority rule (optional) — without more than half the votes nobody is out, and it counts toward the streak', () => {
  const sim = mk(6, { seed: 45, cfg: { majority: true } });
  rig(sim, 'CCCCCU');
  toVote(sim);
  // p6 gets 3 of 6 — exactly half is not more than half
  castVotes(sim, { p1: 'p6', p2: 'p6', p3: 'p6', p4: 'p1', p5: 'p1', p6: 'p2' });
  assert.equal(sim.state.elim.kind, 'none');
  assert.equal(sim.state.elim.reason, 'nomajority');
  assert.equal(sim.state.noElimStreak, 1);
  assert.match(sim.cue().text, /冇人過半數，今輪冇人出局/);
  assert.match(view(sim, 'p1').hint, /今輪冇人出局/);
  goOn(sim);
  toVote(sim);
  castVotes(sim, { p1: 'p6', p2: 'p6', p3: 'p6', p4: 'p6', p5: 'p1', p6: 'p2' });
  assert.equal(sim.state.elim.out, 'p6', '4 of 6 is a majority');
  // a tie never reaches a PK when a majority is required
  const tie = mk(8, { seed: 46, cfg: { majority: true } });
  rig(tie, 'CCCCCCUU');
  toVote(tie);
  tieMain(tie, 'p7', 'p8');
  assert.equal(tie.state.elim.kind, 'none');
  assert.equal(tie.state.elim.reason, 'nomajority');
  // abstentions do not count: 2 of 3 cast ballots is a majority
  const abst = mk(5, { seed: 47, cfg: { majority: true, abstain: true } });
  rig(abst, 'CCCCU');
  toVote(abst);
  castVotes(abst, { p1: 'p5', p2: 'p5', p3: 'p1', p4: null, p5: null });
  assert.equal(abst.state.elim.out, 'p5');
  // plurality (the default) puts the top player out
  const plain = mk(6, { seed: 45 });
  rig(plain, 'CCCCCU');
  toVote(plain);
  castVotes(plain, { p1: 'p6', p2: 'p6', p3: 'p6', p4: 'p1', p5: 'p1', p6: 'p2' });
  assert.equal(plain.state.elim.out, 'p6');
});

test('undercover: a second tie ends the round with nobody out (pk), or picks at random (pk-random)', () => {
  const tieTwice = (cfg, seed) => {
    const sim = mk(8, { seed, cfg });
    rig(sim, 'CCCCCCUU');
    toVote(sim);
    tieMain(sim, 'p7', 'p8');
    goOn(sim);
    speakAll(sim);
    castVotes(sim, { p1: 'p7', p2: 'p7', p3: 'p7', p4: 'p8', p5: 'p8', p6: 'p8', p7: 'p8', p8: 'p7' });
    return sim;
  };
  const pk = tieTwice({}, 16);
  assert.equal(pk.state.elim.kind, 'none');
  assert.equal(pk.state.alive.length, 8);
  assert.equal(pk.state.noElimStreak, 1);
  assert.equal(pk.state.elim.reason, 'pktie');
  assert.match(pk.cue().text, /PK 再平票，今輪冇人出局/);
  goOn(pk);
  assert.equal(pk.state.round, 2);

  const outs = new Set();
  for (let seed = 1; seed <= 30; seed++) {
    const r = tieTwice({ tie: 'pk-random' }, seed);
    assert.equal(r.state.elim.kind, 'out');
    assert.equal(r.state.elim.random, true);
    assert.ok(['p7', 'p8'].includes(r.state.elim.out));
    assert.match(r.cue().text, /隨機抽中/);
    outs.add(r.state.elim.out);
  }
  assert.equal(outs.size, 2, 'both tied players get picked sometimes');
});

test('undercover: tie = skip means no PK, nobody leaves', () => {
  const sim = mk(8, { seed: 17, cfg: { tie: 'skip' } });
  rig(sim, 'CCCCCCUU');
  toVote(sim);
  tieMain(sim, 'p7', 'p8');
  assert.equal(sim.state.elim.kind, 'none');
  assert.equal(sim.state.elim.reason, 'tie');
  assert.match(sim.cue().text, /平票，今輪冇人出局/);
  goOn(sim);
  assert.equal(sim.state.round, 2);
  assert.equal(sim.state.speakKind, 'round');
});

test('undercover: a vote where everybody ties (a cycle) is not worth a PK', () => {
  const sim = mk(5, { seed: 18 });
  rig(sim, 'CCCCU');
  toVote(sim);
  castVotes(sim, { p1: 'p2', p2: 'p3', p3: 'p4', p4: 'p5', p5: 'p1' });
  assert.equal(sim.state.elim.kind, 'none');
  assert.equal(sim.state.elim.reason, 'alltied');
  assert.equal(sim.state.elim.top.length, 5);
  assert.equal(sim.state.alive.length, 5);
  assert.match(sim.cue().text, /全部人同票，今輪冇人出局/);
  assert.equal(sim.state.noElimStreak, 1, 'counts toward the streak');
});

test('undercover: after two rounds without an elimination the third must eliminate somebody', () => {
  const sim = mk(5, { seed: 19, cfg: { tie: 'skip' } });
  rig(sim, 'CCCCU');
  const cycle = { p1: 'p2', p2: 'p3', p3: 'p4', p4: 'p5', p5: 'p1' };
  for (let r = 1; r <= 2; r++) {
    toVote(sim);
    castVotes(sim, cycle);
    assert.equal(sim.state.elim.kind, 'none');
    assert.equal(sim.state.noElimStreak, r);
    goOn(sim);
    assert.equal(sim.state.round, r + 1);
  }
  toVote(sim);
  castVotes(sim, cycle);
  const e = sim.state.elim;
  assert.equal(e.kind, 'out');
  assert.equal(e.forced, true);
  assert.equal(sim.state.noElimStreak, 0);
  assert.equal(sim.state.alive.length, 4);
  assert.match(sim.cue().text, /連續幾輪冇人出局/);
  // and nobody voting at all is forced too
  const idle = mk(5, { seed: 20, cfg: { voteSec: 10 } });
  rig(idle, 'CCCCU');
  idle.state.noElimStreak = 2;
  toVote(idle);
  idle.advance();
  assert.equal(idle.state.elim.kind, 'out');
  assert.equal(idle.state.elim.forced, true);
});

// ============================================================
// elimination and reveal
// ============================================================

test('undercover: the eliminated role is announced by default', () => {
  const sim = mk(6, { seed: 21 });
  rig(sim, 'CCCCCU');
  roundOut(sim, 'p2', { proceed: false });
  for (const pid of [null, 'p1', 'p6']) {
    const v = view(sim, pid);
    assert.equal(v.elim.out, 'p2');
    assert.equal(v.elim.role, 'civilian');
    assert.deepEqual(v.outs, [{ pid: 'p2', round: 1, role: 'civilian' }]);
  }
  assert.match(sim.cue().text, /玩家2 出局。佢係平民/);
  assert.deepEqual(view(sim, 'p1').seats.filter((s) => !s.alive).map((s) => s.id), ['p2']);
});

test('undercover: with reveal off nothing is said about the role, except a white card that must guess', () => {
  const sim = mk(7, { seed: 22, cfg: { revealRole: false, blanks: 1, undercovers: 1 } });
  rig(sim, 'CCCCCUB');
  roundOut(sim, 'p2', { proceed: false });
  const v = view(sim, 'p1');
  assert.equal(v.elim.role, null);
  assert.deepEqual(v.outs, [{ pid: 'p2', round: 1, role: null }]);
  // (rolesInPlay is the deck — the public counts on the header — not anybody's role)
  assert.equal(/"(civilian|undercover|blank)"/.test(JSON.stringify({ ...v, rolesInPlay: undefined })), false);
  assert.deepEqual(v.rolesInPlay, [{ id: 'civilian', count: 5 }, { id: 'undercover', count: 1 }, { id: 'blank', count: 1 }]);
  assert.doesNotMatch(sim.cue().text, /平民|臥底|白板/);
  goOn(sim);
  roundOut(sim, 'p7', { proceed: false });
  assert.equal(view(sim, 'p3').elim.role, 'blank', 'the guess announces the white card');
  assert.equal(view(sim, 'p3').outs[1].role, 'blank');

  const noGuess = mk(7, { seed: 22, cfg: { revealRole: false, blanks: 1, undercovers: 1, blankGuess: false } });
  rig(noGuess, 'CCCCCUB');
  roundOut(noGuess, 'p7', { proceed: false });
  assert.equal(view(noGuess, 'p3').elim.role, null);
  assert.equal(view(noGuess, 'p3').elim.guess, null);
  assert.equal(noGuess.state.elim.next, 'round');
});

test('undercover: the history keeps every vote with who voted for whom, once it is over', () => {
  const sim = mk(6, { seed: 23 });
  rig(sim, 'CCCCCU');
  toVote(sim);
  voteOut(sim, 'p3');
  const h = view(sim, 'p1').history;
  assert.equal(h.length, 1);
  assert.equal(h[0].out, 'p3');
  assert.equal(h[0].outcome, 'out');
  assert.equal(h[0].role, 'civilian');
  assert.equal(h[0].ballots.p1, 'p3');
  assert.equal(h[0].ballots.p3, 'p1');
  assert.equal(h[0].counts.p3, 5);
});

// ============================================================
// white card guess
// ============================================================

function blankOut(cfg = {}, { seed = 24, spec = 'CCCCUB' } = {}) {
  const sim = mk(spec.length, { seed, cfg: { blanks: 1, undercovers: 1, ...cfg } });
  rig(sim, spec);
  roundOut(sim, `p${spec.indexOf('B') + 1}`, { proceed: false });
  return sim;
}

test('undercover: an eliminated white card must guess — everybody else waits', () => {
  const sim = blankOut();
  const e = sim.state.elim;
  assert.equal(e.guess.pending, true);
  assert.deepEqual(sim.focus(), { pids: ['p6'], step: `guess:${e.seq}`, label: '白板估詞' });
  assert.equal(view(sim, 'p6').me.mustGuess, true);
  assert.equal(view(sim, 'p1').me.mustGuess, undefined);
  assert.equal(view(sim, 'p1').elim.guess.pending, true);
  assert.equal(sim.state.deadline, sim.now + 90_000);
  assert.equal(view(sim, 'p1').timerLabel, '估詞');
  assert.match(sim.cue().text, /白板 玩家6.*打出/);
  unchanged(sim, 'p1', { type: 'continue' });
  unchanged(sim, 'p1', { type: 'guess', word: '蘋果' });
  unchanged(sim, 'p5', { type: 'guess', word: '蘋果' });
  assert.deepEqual(sim.legal('p1').filter((a) => a.type === 'continue' || a.type === 'guess'), []);
  assert.ok(sim.legal('p6').some((a) => a.type === 'guess'));
  assert.equal(JSON.stringify(view(sim, null)).includes('蘋果'), false, 'the word stays secret while the guess is open');
});

test('undercover: a correct guess wins for the infiltrators at once, even with civilians in the majority', () => {
  const sim = blankOut();
  assert.ok(sim.act('p6', { type: 'guess', word: '蘋果' }));
  assert.deepEqual(view(sim, 'p1').elim.guess, { pending: false, word: '蘋果', correct: true, timeout: false });
  assert.equal(sim.state.elim.next, 'over');
  assert.match(sim.cue().text, /估「蘋果」，估中喇/);
  assert.equal(sim.result(), null, 'the table sees the guess before the result');
  goOn(sim);
  assert.equal(phase(sim), 'over');
  const r = sim.result();
  assert.deepEqual(r.winners.sort(), ['p5', 'p6']);
  assert.match(r.lines[0], /白板 玩家6 出局之後估中平民嘅詞語「蘋果」，臥底方即刻贏/);
  assert.equal(sim.state.win.why, 'guess');
  assert.equal(sim.state.alive.length, 5, 'four civilians and an undercover were still alive');
});

test('undercover: Mr. White guess — the whole infiltrator side wins by default, the white card alone with guessWinner = blank', () => {
  const team = blankOut({}, { spec: 'CCCCUUB', seed: 48 });
  team.act('p7', { type: 'guess', word: '蘋果' });
  goOn(team);
  assert.deepEqual(team.result().winners.sort(), ['p5', 'p6', 'p7'], 'all impostors win (mrwhiteonline, louisvrd)');
  assert.deepEqual(team.result().points, { p5: 4, p6: 4, p7: 3 }, 'undercovers round(2 * 4 / 2) each, white card 3');

  const solo = blankOut({ guessWinner: 'blank' }, { spec: 'CCCCUUB', seed: 48 });
  assert.equal(view(solo, 'p7').flags.guessWinner, 'blank', 'the guess screen can say who wins');
  solo.act('p7', { type: 'guess', word: '蘋果' });
  assert.equal(solo.state.elim.next, 'over');
  goOn(solo);
  const r = solo.result();
  assert.deepEqual(r.winners, ['p7'], 'Mr. White alone wins (Yanstar, bestpartygames, MASJV)');
  assert.deepEqual(r.points, { p7: 3 });
  assert.equal(solo.state.win.side, 'blank');
  assert.match(r.summary, /^白板贏！/);
  assert.match(r.lines[0], /白板 玩家7 出局之後估中平民嘅詞語「蘋果」，白板自己贏/);
  assert.match(solo.cue().text, /遊戲完結，白板贏/);
  assert.equal(view(solo, 'p1').over.side, 'blank');

  // a wrong guess under either setting changes nothing
  const wrong = blankOut({ guessWinner: 'blank' }, { spec: 'CCCCUUB', seed: 48 });
  wrong.act('p7', { type: 'guess', word: '雪梨' });
  assert.equal(wrong.state.elim.next, 'round');
});

test('undercover: a wrong guess changes nothing else — and may hand the civilians the win', () => {
  // the white card was the last infiltrator
  const sim = blankOut({ undercovers: 0 }, { spec: 'CCCCCB' });
  sim.act('p6', { type: 'guess', word: '雪梨' });          // the undercover word is wrong too
  assert.equal(sim.state.elim.guess.correct, false);
  assert.equal(sim.state.elim.next, 'over');
  goOn(sim);
  assert.deepEqual(sim.result().winners, ['p1', 'p2', 'p3', 'p4', 'p5']);
  assert.match(sim.result().lines[0], /白板被投出局，平民贏/);

  // the game goes on when an undercover is still alive
  const on = blankOut();
  on.act('p6', { type: 'guess', word: '西瓜' });
  assert.equal(on.state.elim.next, 'round');
  assert.match(on.cue().text, /估「西瓜」，唔啱/);
  goOn(on);
  assert.equal(phase(on), 'speak');
  assert.equal(on.state.round, 2);
  assert.equal(on.state.alive.length, 5);
});

test('undercover: guesses ignore spaces, punctuation, width and case; blank or timed-out ones are wrong', () => {
  const tries = [
    ['蘋果', true], ['  蘋果 ', true], ['蘋 果', true], ['「蘋果」', true], ['蘋果。', true], ['雪梨', false],
    ['', false], ['   ', false], ['蘋', false], ['蘋果汁', false],
  ];
  for (const [word, ok] of tries) {
    const sim = blankOut();
    sim.act('p6', { type: 'guess', word });
    assert.equal(sim.state.elim.guess.correct, ok, JSON.stringify(word));
  }
  const wide = blankOut({}, { seed: 24 });
  wide.state.pair.civ = 'iPhone';
  wide.state.pair.accept = ['iPhone'];
  wide.act('p6', { type: 'guess', word: 'ＩＰＨＯＮＥ' });
  assert.equal(wide.state.elim.guess.correct, true);
  const alias = blankOut();
  alias.state.pair.accept = ['蘋果', '平果'];
  alias.act('p6', { type: 'guess', word: '平果' });
  assert.equal(alias.state.elim.guess.correct, true, 'bank aliases count');

  const notString = blankOut();
  unchanged(notString, 'p6', { type: 'guess', word: 42 });
  assert.equal(notString.state.elim.guess.pending, true, 'a malformed guess leaves the question open');
  const long = blankOut();
  long.act('p6', { type: 'guess', word: '蘋'.repeat(500) });
  assert.ok(long.state.elim.guess.word.length <= 40);

  const timeout = blankOut();
  assert.ok(timeout.advance());
  assert.deepEqual(timeout.state.elim.guess, { pending: false, word: '', correct: false, timeout: true });
  assert.match(timeout.cue().text, /冇作答/);
  assert.equal(timeout.state.elim.next, 'round');
});

test('undercover: one guess only, and only by the white card that was voted out', () => {
  const sim = blankOut();
  sim.act('p6', { type: 'guess', word: '西瓜' });
  unchanged(sim, 'p6', { type: 'guess', word: '蘋果' });
  assert.equal(sim.state.elim.guess.correct, false);
});

test('undercover: with guessing off the white card just leaves', () => {
  const sim = blankOut({ blankGuess: false });
  assert.equal(sim.state.elim.guess, null);
  assert.equal(sim.focus(), null);
  assert.equal(sim.state.elim.next, 'round');
  assert.ok(goOn(sim));
});

test('undercover: the host can skip a white card that will not answer', () => {
  const sim = blankOut();
  sim.host({ type: ACT.CUE_DONE, id: sim.cue().id });
  assert.ok(sim.host({ type: ACT.NEXT }));
  assert.equal(sim.state.elim.guess.timeout, true);
  assert.equal(sim.state.elim.next, 'round');
});

// ============================================================
// winning
// ============================================================

test('undercover: voting out the last undercover wins for the civilians', () => {
  const sim = mk(6, { seed: 25 });
  rig(sim, 'CCCCCU');
  roundOut(sim, 'p6', { proceed: false });
  assert.equal(sim.state.elim.next, 'over');
  assert.equal(sim.result(), null);
  goOn(sim);
  assert.equal(phase(sim), 'over');
  const r = sim.result();
  assert.deepEqual(r.winners, ['p1', 'p2', 'p3', 'p4', 'p5']);
  assert.match(r.summary, /^平民贏/);
  assert.match(r.lines[0], /所有臥底都被投出局/);
});

test('undercover: civilians must remove the undercover AND the white card', () => {
  const sim = mk(7, { seed: 26, cfg: { undercovers: 1, blanks: 1 } });
  rig(sim, 'CCCCCUB');
  roundOut(sim, 'p6');                                    // undercover out, white card still in
  assert.equal(phase(sim), 'speak');
  roundOut(sim, 'p7', { proceed: false });
  sim.act('p7', { type: 'guess', word: 'x' });
  goOn(sim);
  assert.equal(phase(sim), 'over');
  assert.match(sim.result().lines[0], /所有臥底同白板都被投出局/);
});

test('undercover: parity — infiltrators win when they are as many as the civilians left', () => {
  const sim = mk(5, { seed: 27 });
  rig(sim, 'CCCCU');
  roundOut(sim, 'p1');
  roundOut(sim, 'p2');                                    // 2 civilians vs 1: not yet
  assert.equal(phase(sim), 'speak');
  roundOut(sim, 'p3', { proceed: false });                // 1 v 1
  assert.equal(sim.state.elim.next, 'over');
  goOn(sim);
  const r = sim.result();
  assert.deepEqual(r.winners, ['p5']);
  assert.match(r.lines[0], /剩低 1 個平民、1 個臥底方，臥底方人數追上平民/);
  assert.match(r.summary, /^臥底方贏/);
});

test('undercover: last3 — infiltrators win as soon as 3 are left, parity is not enough', () => {
  const sim = mk(5, { seed: 28, cfg: { win: 'last3' } });
  rig(sim, 'CCCCU');
  roundOut(sim, 'p1');                                    // 4 left
  assert.equal(phase(sim), 'speak');
  roundOut(sim, 'p2', { proceed: false });                // 3 left, undercover still in
  assert.equal(sim.state.elim.next, 'over');
  goOn(sim);
  assert.match(sim.result().lines[0], /淨係剩 3 個人/);
  assert.deepEqual(sim.result().winners, ['p5']);

  // 6 players, 2 undercovers: parity would already be decided at 2 v 2, last3 plays on
  const par = mk(6, { seed: 28, cfg: { undercovers: 2, win: 'parity' } });
  rig(par, 'CCCCUU');
  roundOut(par, 'p1');
  roundOut(par, 'p2', { proceed: false });
  assert.equal(par.state.elim.next, 'over', 'parity: 2 v 2');
  const l3 = mk(6, { seed: 28, cfg: { undercovers: 2, win: 'last3' } });
  rig(l3, 'CCCCUU');
  roundOut(l3, 'p1');
  roundOut(l3, 'p2');
  assert.equal(phase(l3), 'speak', 'last3: 2 v 2 is still 4 players');
  roundOut(l3, 'p3', { proceed: false });
  assert.equal(l3.state.elim.next, 'over');
});

test('undercover: C == 0 safety net — pure last3 with 4 infiltrators alive ends only when no civilian is left', () => {
  const sim = mk(12, { seed: 49, cfg: { preset: 'custom', undercovers: 3, blanks: 1, win: 'last3', blankGuess: false } });
  rig(sim, 'CCCCCCCCUUUB');
  for (const p of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']) {
    roundOut(sim, p);
    assert.equal(phase(sim), 'speak', `${p} out: 4 infiltrators v ${8 - Number(p.slice(1))} civilians plays on`);
  }
  roundOut(sim, 'p8', { proceed: false });
  assert.equal(sim.state.elim.next, 'over');
  goOn(sim);
  assert.equal(sim.state.win.why, 'wipe');
  assert.match(sim.result().lines[0], /平民全部出局，臥底方贏/);
});

test('undercover: last3OrParity ends a multi-undercover game at parity, a 1-undercover game at 3 left', () => {
  const multi = mk(8, { seed: 50, cfg: { win: 'last3OrParity' } });          // 6 civilians v 2 undercovers
  rig(multi, 'CCCCCCUU');
  for (const p of ['p1', 'p2', 'p3']) roundOut(multi, p);
  roundOut(multi, 'p4', { proceed: false });                                   // 2 v 2
  assert.equal(multi.state.elim.next, 'over');
  goOn(multi);
  assert.equal(multi.state.win.why, 'parity');
  const pure = mk(8, { seed: 50, cfg: { win: 'last3' } });
  rig(pure, 'CCCCCCUU');
  for (const p of ['p1', 'p2', 'p3', 'p4']) roundOut(pure, p);
  assert.equal(phase(pure), 'speak', 'pure last3: 2 v 2 plays on');
  const one = mk(5, { seed: 51, cfg: { win: 'last3OrParity' } });
  rig(one, 'CCCCU');
  roundOut(one, 'p1');
  roundOut(one, 'p2', { proceed: false });                                      // 2 v 1, 3 left
  assert.equal(one.state.elim.next, 'over');
  goOn(one);
  assert.match(one.result().lines[0], /場上淨係剩 3 個人/);
});

test('undercover: civ_le_2, one_civ and size_based end the game where the research says', () => {
  const play = (n, spec, win, outs) => {
    const sim = mk(n, { seed: 52, cfg: { win } });
    rig(sim, spec);
    for (const p of outs.slice(0, -1)) { roundOut(sim, p); assert.equal(phase(sim), 'speak', `${win}: ${p}`); }
    roundOut(sim, outs[outs.length - 1], { proceed: false });
    assert.equal(sim.state.elim.next, 'over', win);
    goOn(sim);
    return sim;
  };
  assert.match(play(7, 'CCCCCUU', 'civ_le_2', ['p1', 'p2', 'p3']).result().lines[0], /平民淨係剩 2 個/);
  assert.match(play(7, 'CCCCCUU', 'one_civ', ['p1', 'p2', 'p3', 'p4']).result().lines[0], /平民淨係剩 1 個/);
  assert.match(play(6, 'CCCCCU', 'size_based', ['p1', 'p2', 'p3', 'p4']).result().lines[0], /場上淨係剩 2 個人/);
  assert.match(play(7, 'CCCCCCU', 'size_based', ['p1', 'p2', 'p3', 'p4']).result().lines[0], /場上淨係剩 3 個人/);
});

test('undercover: a game with only a white card (no undercover) works', () => {
  const sim = mk(6, { seed: 29, cfg: { undercovers: 0, blanks: 1 } });
  rig(sim, 'CCCCCB');
  assert.equal(sim.state.counts0.undercovers, 0);
  roundOut(sim, 'p6', { proceed: false });
  sim.act('p6', { type: 'guess', word: '蘋果' });
  goOn(sim);
  const r = sim.result();
  assert.deepEqual(r.winners, ['p6']);
  assert.equal(r.points.p6, 10, 'a lone white card is paid like an undercover');
  assert.match(r.lines.join('\n'), /今局冇臥底/);
  assert.doesNotMatch(r.summary, /臥底詞/);
});

// ============================================================
// result
// ============================================================

test('undercover: the result explains both words, who held what and what happened', () => {
  const sim = mk(7, { seed: 30, cfg: { undercovers: 1, blanks: 1 } });
  rig(sim, 'CCCCCUB', { civ: '壽司', und: '刺身' });
  sim.state.pair.cat = '日本旅行';
  roundOut(sim, 'p1');
  roundOut(sim, 'p7', { proceed: false });
  sim.act('p7', { type: 'guess', word: '壽司' });
  goOn(sim);
  assert.equal(phase(sim), 'over');
  const r = sim.result();
  const text = r.lines.join('\n');
  assert.match(r.summary, /臥底方贏！平民詞「壽司」，臥底詞「刺身」/);
  assert.ok(text.includes('詞語：平民「壽司」，臥底「刺身」（日本旅行）'));
  assert.ok(text.includes('平民：玩家1、玩家2、玩家3、玩家4、玩家5'));
  assert.ok(text.includes('臥底：玩家6'));
  assert.ok(text.includes('白板：玩家7'));
  assert.ok(text.includes('第 1 輪：玩家1 出局（平民，6 票）'));
  assert.ok(text.includes('第 2 輪：玩家7 出局（白板，5 票）；白板估「壽司」，估中'));
  assert.deepEqual(r.winners, ['p6', 'p7']);
  const o = view(sim, 'p3').over;
  assert.equal(o.civ, '壽司');
  assert.equal(o.und, '刺身');
  assert.equal(o.rows.length, 7);
  assert.equal(o.rows.find((x) => x.id === 'p7').role, 'blank');
  assert.equal(o.rows.find((x) => x.id === 'p7').word, null);
  assert.equal(o.rows.find((x) => x.id === 'p6').word, '刺身');
});

test('undercover: #10 — result lines explain why: mis-votes, roles hidden during play, ties and empty rounds', () => {
  const sim = mk(8, { seed: 53, cfg: { revealRole: false } });
  rig(sim, 'CCCCCCUU');
  roundOut(sim, 'p1');                                       // a civilian, nobody was told
  toVote(sim);
  castVotes(sim, { p2: 'p7', p3: 'p7', p4: 'p8', p5: 'p8', p6: 'p2', p7: 'p8', p8: 'p7' });   // 3 v 3 v 1
  assert.equal(sim.state.elim.kind, 'pk');
  goOn(sim);
  speakAll(sim);
  castVotes(sim, { p2: 'p7', p3: 'p7', p4: 'p7', p5: 'p8', p6: 'p8', p7: 'p8', p8: 'p7' });   // 4 v 3: p7 out
  assert.equal(sim.state.elim.out, 'p7');
  goOn(sim);
  roundOut(sim, 'p2');
  roundOut(sim, 'p3');
  roundOut(sim, 'p8', { proceed: false });
  goOn(sim);
  const r = sim.result();
  const text = r.lines.join('\n');
  assert.match(r.lines[0], /所有臥底都被投出局，平民贏/);
  assert.ok(text.includes('平民投走咗 3 個自己人：玩家1、玩家2、玩家3。'), text);
  assert.ok(text.includes('今局出局嗰陣冇公開身份，下面係真身份。'), text);
  assert.ok(text.includes('第 1 輪：玩家1 出局（平民，7 票）'), text);
  assert.ok(text.includes('第 2 輪：玩家7、玩家8 同票，要 PK'), text);
  assert.ok(text.includes('第 2 輪 PK：玩家7 出局（臥底，4 票）'), text);
  assert.ok(text.includes('（佢哋一開始都唔知自己係臥底）'));

  const clean = mk(6, { seed: 54 });
  rig(clean, 'CCCCCU');
  toVote(clean);
  castVotes(clean, { p1: 'p2', p2: 'p3', p3: 'p4', p4: 'p5', p5: 'p6', p6: 'p1' });   // everybody tied
  goOn(clean);
  roundOut(clean, 'p6', { proceed: false });
  goOn(clean);
  const lines = clean.result().lines.join('\n');
  // #32 (one-phone playtest): civilians voted for civilians in round 1 (nobody went out), so 「冇投錯」 would be false
  assert.ok(lines.includes('平民一個自己人都冇投走！'), lines);
  assert.ok(!lines.includes('冇投錯'), lines);
  assert.ok(lines.includes('第 1 輪：全部人同票，冇人出局'), lines);
  assert.ok(!lines.includes('冇公開身份'));
  // one undercover is 「佢」, two or more 「佢哋」
  assert.ok(lines.includes('（佢一開始都唔知自己係臥底）'), lines);
  assert.ok(!lines.includes('佢哋一開始'), lines);
  // …and 「冇投錯」 only when no civilian ballot ever landed on a civilian
  const spotless = mk(5, { seed: 55 });
  rig(spotless, 'CCCCU');
  toVote(spotless);
  castVotes(spotless, { p1: 'p5', p2: 'p5', p3: 'p5', p4: 'p5', p5: 'p1' });
  goOn(spotless);
  assert.equal(phase(spotless), 'over');
  assert.ok(spotless.result().lines.includes('平民一個自己人都冇投錯！'), spotless.result().lines.join('\n'));
});

test('undercover: points — civilians 2 each, undercovers share the table, a white card gets 3', () => {
  const civWin = mk(6, { seed: 31 });
  rig(civWin, 'CCCCCU');
  roundOut(civWin, 'p6', { proceed: false });
  goOn(civWin);
  assert.deepEqual(civWin.result().points, { p1: 2, p2: 2, p3: 2, p4: 2, p5: 2 });

  const infWin = mk(8, { seed: 31, cfg: { undercovers: 2 } });
  rig(infWin, 'CCCCCCUU');
  for (const p of ['p1', 'p2', 'p3']) roundOut(infWin, p);
  assert.equal(phase(infWin), 'speak');
  roundOut(infWin, 'p4', { proceed: false });
  goOn(infWin);
  assert.equal(phase(infWin), 'over', '2 v 2');
  assert.deepEqual(infWin.result().points, { p7: 6, p8: 6 }, 'round(2 * 6 / 2)');

  const mixed = mk(7, { seed: 31, cfg: { undercovers: 1, blanks: 1 } });
  rig(mixed, 'CCCCCUB');
  roundOut(mixed, 'p7', { proceed: false });
  mixed.act('p7', { type: 'guess', word: '蘋果' });
  goOn(mixed);
  assert.deepEqual(mixed.result().points, { p6: 10, p7: 3 });
});

test('undercover: result is null until the game is over', () => {
  const sim = mk(6, { seed: 32 });
  rig(sim, 'CCCCCU');
  assert.equal(sim.result(), null);
  ready(sim);
  assert.equal(sim.result(), null);
  toVote(sim);
  voteOut(sim, 'p6');
  assert.equal(sim.result(), null);
  assert.equal(view(sim, 'p1').over, undefined);
});

// ============================================================
// cues, focus, host actions
// ============================================================

test('undercover: every phase has a cue, ids are unique per step and never come back', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const sim = mk(6 + (seed % 3), { seed, cfg: { blanks: seed % 2 } });
    const seen = [];
    const record = () => {
      const c = sim.cue();
      assert.ok(c && c.id && c.text && c.minMs >= 0, `no cue in ${sim.state.phase}`);
      if (seen[seen.length - 1] !== c.id) {
        assert.equal(seen.includes(c.id), false, `cue id ${c.id} came back`);
        seen.push(c.id);
      }
    };
    record();
    sim.runRandom({ onStep: record });
    record();
    assert.ok(seen.length >= 5);
    assert.equal(sim.cue().id, 'over');
  }
});

test('undercover: cues never say a word, or a role of someone still in the game', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const sim = mk(7, { seed, cfg: { blanks: seed % 2 } });
    sim.runRandom({
      onStep: (s) => {
        const st = s.state;
        if (st.phase === 'over' || (st.phase === 'elim' && st.elim.guess && !st.elim.guess.pending)) return;
        const text = s.cue().text;
        // the words in play now, and every pair a 換題 put away
        for (const p of [st.pair, ...(st.swapped ?? [])]) assert.equal(text.includes(p.civ) || text.includes(p.und), false, text);
        if (st.phase !== 'elim') assert.doesNotMatch(text, /平民個|臥底個|白板個|佢係/);
      },
    });
  }
});

test('undercover: @next first finishes the narration line, only a second press skips the step', () => {
  const sim = mk(5, { seed: 33 });
  rig(sim, 'CCCCU');
  ready(sim);
  const id0 = sim.cue().id;
  assert.ok(sim.host({ type: ACT.NEXT }), 'first press: line read');
  assert.equal(sim.state.turn, 0);
  assert.equal(sim.state.cueDone, id0);
  assert.ok(sim.host({ type: ACT.NEXT }), 'second press: skips p1');
  assert.equal(sim.state.turn, 1);
  assert.notEqual(sim.cue().id, id0);
  assert.equal(sim.host({ type: ACT.CUE_DONE, id: 'old' }), false, 'a stale cue-done is ignored');
  assert.ok(sim.host({ type: ACT.CUE_DONE, id: sim.cue().id }));
  assert.ok(sim.host({ type: ACT.NEXT }));
  assert.equal(sim.state.turn, 2);
  // a seat cannot send host actions
  unchanged(sim, 'p1', { type: ACT.NEXT });
  unchanged(sim, 'p1', { type: ACT.CUE_DONE, id: sim.cue().id });
});

test('undercover: the host can push every step through with @next', () => {
  const sim = mk(5, { seed: 34, cfg: { abstain: true } });
  rig(sim, 'CCCCU');
  const next = () => { sim.host({ type: ACT.CUE_DONE, id: sim.cue().id }); return sim.host({ type: ACT.NEXT }); };
  assert.ok(next());                                       // deal → force start
  assert.equal(phase(sim), 'speak');
  for (let i = 0; i < 5; i++) next();                      // five turns skipped
  assert.equal(phase(sim), 'discuss');
  assert.ok(next());
  assert.equal(phase(sim), 'vote');
  sim.act('p1', { type: 'vote', target: 'p5' });
  assert.ok(next());                                       // vote resolved with the missing ballots abstaining
  assert.equal(phase(sim), 'elim');
  assert.equal(sim.state.elim.out, 'p5');
  assert.ok(next());                                       // continue
  assert.equal(phase(sim), 'over');
  assert.equal(next(), false);
});

test('undercover: focus names exactly the seats that must look at their phone', () => {
  const sim = mk(5, { seed: 35 });
  rig(sim, 'CCCCU');
  assert.deepEqual(sim.focus(), { pids: ['p1', 'p2', 'p3', 'p4', 'p5'], label: '睇詞語' });
  ready(sim);
  assert.equal(sim.focus(), null, 'speaking is public');
  speakAll(sim);
  assert.equal(sim.focus(), null, 'discussion is public');
  openVote(sim);
  // one-phone hints (§7.1): the gate names the step; a step key per ballot
  assert.deepEqual(sim.focus(), { pids: ['p1', 'p2', 'p3', 'p4', 'p5'], step: 'vote:1:main:0', label: '第 1 輪投票' });
  sim.act('p2', { type: 'vote', target: 'p5' });
  assert.deepEqual(sim.focus().pids, ['p1', 'p3', 'p4', 'p5']);
  assert.equal(sim.focus().anonymous, undefined, 'no eyes-closed prompts in this game');
  assert.equal(sim.focus().open, undefined, 'a ballot is private, never the public card');
});

test('undercover: autoAct gives a stalled seat a sensible move in every phase', () => {
  const rng = mulberry32(5);
  const sim = mk(5, { seed: 36 });
  rig(sim, 'CCCCU');
  const auto = (pid) => E.autoAct(clone(sim.state), pid, { rng, now: sim.now, bag: null });
  assert.deepEqual(auto('p2'), { type: 'ready' });
  sim.act('p2', { type: 'ready' });
  assert.equal(auto('p2'), null);
  for (const p of ['p1', 'p3', 'p4', 'p5']) sim.host({ type: ACT.AUTO, pid: p });
  assert.equal(phase(sim), 'speak');
  assert.equal(auto('p3'), null, 'only the speaker is stalling the table');
  assert.equal(auto('p1').type, 'done');
  sim.host({ type: ACT.AUTO, pid: 'p1' });
  assert.equal(sim.state.turn, 1);
  while (phase(sim) === 'speak') sim.host({ type: ACT.AUTO, pid: sim.state.order[sim.state.turn] });
  assert.equal(phase(sim), 'discuss');
  assert.equal(auto('p4').type, 'start-vote');
  sim.host({ type: ACT.AUTO, pid: 'p4' });
  assert.equal(phase(sim), 'discuss', 'one seat is not a majority');
  assert.equal(auto('p4'), null, 'nothing more to do for a seat that asked');
  sim.host({ type: ACT.AUTO, pid: 'p5' });
  sim.host({ type: ACT.AUTO, pid: 'p1' });
  assert.equal(phase(sim), 'vote');
  const v = auto('p4');
  assert.equal(v.type, 'vote');
  assert.ok(sim.state.candidates.includes(v.target) && v.target !== 'p4');
  for (const p of sim.state.voters.slice()) sim.host({ type: ACT.AUTO, pid: p });
  assert.equal(phase(sim), 'elim', 'auto-acting every voter completes the vote');
  assert.equal(auto('p1').type, 'continue');
  assert.equal(auto('ghost'), null);

  const abst = mk(5, { seed: 36, cfg: { abstain: true } });
  rig(abst, 'CCCCU');
  toVote(abst);
  assert.deepEqual(E.autoAct(clone(abst.state), 'p2', { rng }), { type: 'vote', target: null }, 'abstain when allowed');

  const guess = blankOut();
  assert.deepEqual(E.autoAct(clone(guess.state), 'p6', { rng }), { type: 'guess', word: '' });
  assert.equal(E.autoAct(clone(guess.state), 'p1', { rng }), null);
  guess.host({ type: ACT.AUTO, pid: 'p6' });
  assert.equal(guess.state.elim.guess.pending, false);
  assert.equal(guess.state.elim.guess.correct, false);
});

// ============================================================
// views never leak
// ============================================================

const ME_KEYS = ['id', 'alive', 'word', 'ready', 'blank', 'canVote', 'targets', 'myVote', 'mustGuess'];
const ROLE_WORDS = ['civilian', 'undercover', 'blank'];

/** The public part: everything but `me` and the per-seat hint. */
function stripMe(v) { const c = clone(v); delete c.me; delete c.hint; return c; }

/** The public facts a hint may depend on. Two seats with the same facts must get the same hint, whatever their roles. */
function hintFacts(s, pid) {
  return JSON.stringify([
    s.phase, s.alive.includes(pid), !!s.ready[pid], s.order?.[s.turn] === pid, s.speakKind,
    s.voters.includes(pid), pid in (s.ballots ?? {}), s.voteKind, s.elim?.out === pid, s.elim?.kind, !!s.elim?.guess?.pending,
    !!s.want?.[pid], !!s.seen?.[pid], !!s.absent?.[pid],
  ]);
}

/** Throws if any seat's view carries more than its own secret. */
function checkViews(sim) {
  const s = sim.state;
  const table = sim.view(null);
  assert.equal(table.me, null, 'the table view has no seat');
  const tableJson = JSON.stringify(stripMe(table));
  const over = s.phase === 'over';
  const guessShown = s.phase === 'elim' && s.elim.guess && !s.elim.guess.pending;
  if (!over) {
    if (!guessShown) {
      assert.equal(tableJson.includes(s.pair.civ) || tableJson.includes(s.pair.und), false, `a word is public in ${s.phase}`);
    }
    // role names may only appear where an eliminated player is announced
    const walk = (o, path) => {
      if (typeof o === 'string' && ROLE_WORDS.includes(o)) {
        // (rolesInPlay is the deck of the game — the public counts — not anybody's role)
        assert.ok(/^\$\.(outs\.\d+\.role|history\.\d+\.role|elim\.role|rolesInPlay\.\d+\.id)$/.test(path), `role leaked at ${path}`);
      } else if (o && typeof o === 'object') {
        for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`);
      }
    };
    walk(stripMe(table), '$');
    for (const o of table.outs) {
      const out = s.outs.find((x) => x.pid === o.pid);
      assert.equal(s.alive.includes(o.pid), false);
      assert.equal(o.role, s.cfg.revealRole || (out.role === 'blank' && s.cfg.blankGuess) ? out.role : null);
    }
  }
  assert.ok(typeof table.hint === 'string' && table.hint.length > 4, `table hint in ${s.phase}`);
  // 換題: a pair swapped out stays secret until the end, in every view (it would tell a seat which side it was on)
  if (!over) {
    const now = [s.pair.civ, s.pair.und];
    const old = (s.swapped ?? []).flatMap((p) => [p.civ, p.und]).filter((w) => !now.includes(w));
    for (const pid of [null, ...sim.players.map((p) => p.id)]) {
      const j = JSON.stringify(sim.view(pid));
      for (const w of old) assert.ok(!j.includes(w), `a swapped-out word (${w}) shows in ${pid ?? 'the table'}'s view`);
    }
  }
  const hintByFacts = new Map();
  for (const p of sim.players) {
    const v = sim.view(p.id);
    assert.deepEqual(stripMe(v), stripMe(table), `${p.id}: the public part must be identical for every seat`);
    // U1: one line, never a word, never a role-dependent difference
    assert.ok(typeof v.hint === 'string' && v.hint.length > 4 && !v.hint.includes('\n'), `${p.id} hint in ${s.phase}`);
    assert.ok([...v.hint].length <= 48, `hint too long: ${v.hint}`);
    assert.equal(v.hint.includes(s.pair.civ) || v.hint.includes(s.pair.und), false, v.hint);
    const facts = hintFacts(s, p.id);
    if (hintByFacts.has(facts)) assert.equal(v.hint, hintByFacts.get(facts), `hint depends on more than public facts in ${s.phase}`);
    hintByFacts.set(facts, v.hint);
    assert.equal(v.me.id, p.id);
    assert.equal(v.me.word, s.words[p.id] ?? null, 'own word only');
    assert.equal(!!v.me.blank, s.roles[p.id] === 'blank');
    for (const k of Object.keys(v.me)) assert.ok(ME_KEYS.includes(k), `unexpected me.${k}`);
    if (v.me.myVote !== undefined) assert.equal(s.phase, 'vote');
    if (v.me.mustGuess) assert.equal(s.elim.out, p.id);
    // the view is detached from the state
    const before = JSON.stringify(s);
    const copy = sim.view(p.id);
    const mutate = (o) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) { if (Array.isArray(o[k])) o[k].push('x'); mutate(o[k]); } };
    mutate(copy);
    assert.equal(JSON.stringify(s), before, 'a view aliases engine state');
  }
}

test('undercover: no view carries anything but its own seat\'s private facts, at every step', () => {
  for (const [n, blanks, seed] of [[5, 0, 1], [6, 1, 2], [8, 0, 3], [8, 1, 4], [10, 2, 5], [12, 1, 6]]) {
    const cfg = { preset: 'custom', blanks, revealRole: seed % 2 === 0, pkVoters: seed % 3 === 0 ? 'others' : 'all' };
    if (!C.validate({ ...C.defaults(n), ...cfg }, n).ok) continue;
    for (let s = 0; s < 4; s++) {
      const sim = mk(n, { seed: seed * 100 + s, cfg });
      checkViews(sim);
      sim.runRandom({ onStep: checkViews });
      checkViews(sim);
    }
  }
});

test('undercover: U1 — every phase has a one-line 「而家要做咩」 hint for a first-timer, the same for every role', () => {
  const sim = mk(6, { seed: 55, cfg: { preset: 'blank' } });
  rig(sim, 'CCCCUB');
  const hint = (pid) => sim.view(pid).hint;
  assert.equal(hint('p1'), '㩒住張卡睇你個詞，記住咗就㩒「記住喇」。唔識個詞？卡下面可以換題。');
  assert.equal(hint('p6'), hint('p1'), 'the white card is told the same thing');
  assert.equal(hint(null), '大家逐個睇緊自己個詞。');
  sim.act('p1', { type: 'ready' });
  assert.match(hint('p1'), /等其他人睇完/);
  ready(sim);
  assert.match(hint('p1'), /^輪到你：講一句形容你個詞，唔可以講出個詞或者入面嘅字/);
  assert.match(hint('p2'), /聽佢點講/);
  assert.equal(hint('p5'), hint('p2'), 'undercover and civilian listeners see the same hint');
  assert.equal(hint('p6'), hint('p2'));
  speakAll(sim);
  assert.match(hint('p3'), /自由傾/);
  sim.act('p1', { type: 'start-vote' });
  assert.match(hint('p1'), /等過半數/, 'a seat that asked is told it waits for the majority');
  openVote(sim);
  assert.match(hint('p3'), /揀一個你覺得係臥底嘅人/);
  sim.act('p3', { type: 'vote', target: 'p6' });
  assert.match(hint('p3'), /投咗喇，等其他人/);
  castVotes(sim, { p1: 'p6', p2: 'p6', p4: 'p6', p5: 'p6', p6: 'p1' });
  assert.equal(sim.state.elim.out, 'p6');
  assert.match(hint('p6'), /你係白板！打出你估嘅平民詞語/, 'announced white card');
  assert.equal(hint('p1'), '等白板估平民個詞。');
  sim.act('p6', { type: 'guess', word: '西瓜' });
  assert.match(hint('p6'), /你出局喇/);
  assert.match(hint('p2'), /㩒「睇完」/);
  sim.act('p2', { type: 'continue' });
  assert.match(hint('p2'), /等其他人睇完/);
  goOn(sim);
  assert.match(hint('p6'), /你出咗局，靜靜聽/);
  assert.ok(sim.view('p1').hint, 'the hint is in the view, the game UI never shows it by itself');
});

test('undercover: your own word shows up only in your own view', () => {
  const sim = mk(6, { seed: 40, cfg: { blanks: 1, undercovers: 1 } });
  rig(sim, 'CCCCUB', { civ: '烏冬', und: '拉麵' });
  const json = (p) => JSON.stringify(sim.view(p));
  assert.ok(json('p1').includes('烏冬') && !json('p1').includes('拉麵'));
  assert.ok(json('p5').includes('拉麵') && !json('p5').includes('烏冬'));
  assert.ok(!json('p6').includes('烏冬') && !json('p6').includes('拉麵'), 'the white card holds nothing');
  assert.equal(sim.view('p6').me.word, null);
  assert.equal(sim.view('p6').me.blank, true);
  assert.equal(sim.view('p5').me.blank, undefined);
  assert.ok(!JSON.stringify(sim.view(null)).includes('烏冬') && !JSON.stringify(sim.view(null)).includes('拉麵'));
  assert.deepEqual(sim.view('ghost').me, null, 'an unknown seat gets the table view');
  roundOut(sim, 'p1');
  assert.ok(!JSON.stringify(sim.view('p6')).includes('烏冬'), 'still hidden after the first round');
});

// ============================================================
// fuzz
// ============================================================

const VARIANTS = [
  {},
  { preset: 'blank' },
  { tie: 'pk-random', abstain: true },
  { tie: 'skip', revealRole: false },
  { win: 'last3' },
  { speakSec: 20, discussSec: 60, voteSec: 30 },
  { preset: 'blank', blankGuess: false, revealRole: false, blankNeverFirst: true },
  { preset: 'blank', win: 'last3', abstain: true, tie: 'pk-random' },
  { preset: 'custom', undercovers: 1, blanks: 1, voteSec: 15, speakSec: 10 },
  { win: 'last3OrParity', pkVoters: 'others' },
  { win: 'civ_le_2', majority: true },
  { preset: 'blank', win: 'one_civ', guessWinner: 'blank', pkVoters: 'others', abstain: true },
  { win: 'size_based', antiStreak: true },
  { preset: 'custom', undercovers: 3, blanks: 2, win: 'last3' },
];

function fuzzConfig(n, seed) {
  const patch = VARIANTS[seed % VARIANTS.length];
  const cfg = { ...C.defaults(n), ...patch };
  return C.validate(cfg, n).ok ? cfg : C.defaults(n);
}

/** Research: a PK never has zero voters, and no vote ever happens with 2 players left (every threshold ends it at T = 2). */
function voteInvariants(sim) {
  const s = sim.state;
  if (s.phase !== 'vote') return;
  assert.ok(s.alive.length >= 3, `a vote with ${s.alive.length} alive`);
  assert.ok(s.voters.length >= 1, 'a vote without voters');
  if (s.voteKind === 'pk') assert.ok(s.candidates.length < s.alive.length, 'a PK with everybody tied');
}

/**
 * The game without 換題 in legalActions: the rare-branch census below keeps the seeds that reach every branch (a swap
 * changes nothing after the first vote, only which random numbers the fuzzer draws). Swaps are fuzzed in their own test.
 */
const noSwapGame = { ...game, engine: { ...E, legalActions: (s, pid) => E.legalActions(s, pid).filter((a) => a.type !== 'swap') } };

test('undercover: random legal play ends for every head-count (9 counts x 140 seeds)', () => {
  const stats = { civilians: 0, infiltrators: 0, blank: 0, guess: 0, forced: 0, pk: 0, none: 0, nomajority: 0, wipe: 0, rounds: 0, games: 0 };
  for (const n of N_RANGE) {
    for (let seed = 1; seed <= 140; seed++) {
      const config = fuzzConfig(n, seed);
      const sim = new Sim(noSwapGame, { n, seed: n * 1000 + seed, config, banks });
      const { result } = sim.runRandom({ maxSteps: 40000, onStep: voteInvariants });
      stats.games++;
      stats.rounds += sim.state.round;
      assert.equal(sim.state.phase, 'over');
      const side = sim.state.win.side;
      stats[side]++;
      if (sim.state.win.why === 'guess') stats.guess++;
      if (sim.state.win.why === 'wipe') stats.wipe++;
      for (const h of sim.state.history) {
        if (h.forced) stats.forced++;
        if (h.outcome === 'pk') stats.pk++;
        if (h.outcome === 'none') stats.none++;
        if (h.reason === 'nomajority') stats.nomajority++;
      }
      // invariants of a finished game
      assert.ok(result.winners.length >= 1);
      const roles = result.winners.map((w) => sim.state.roles[w]);
      if (side === 'civilians') assert.ok(roles.every((r) => r === 'civilian'));
      else if (side === 'blank') assert.deepEqual(roles, ['blank']);
      else assert.ok(roles.every((r) => r !== 'civilian'));
      // role counts dealt = role counts configured (#8 invariant)
      const fitted = K.fit(config, n);
      const dealt = (r) => Object.values(sim.state.roles).filter((x) => x === r).length;
      assert.deepEqual([dealt('undercover'), dealt('blank')], [fitted.undercovers, fitted.blanks]);
      assert.ok(dealt('civilian') > dealt('undercover') + dealt('blank'), 'civilians are a strict majority');
      const total = Object.values(result.points).reduce((a, b) => a + b, 0);
      assert.ok(total > 0);
      assert.deepEqual(Object.keys(result.points).sort(), result.winners.slice().sort());
      assert.equal(sim.state.outs.length + sim.state.alive.length, n);
      assert.equal(new Set(sim.state.outs.map((o) => o.pid)).size, sim.state.outs.length);
      assert.equal(sim.focus(), null);
      assert.equal(sim.state.deadline, null);
      assert.ok(sim.cue().id === 'over');
      // the win condition really holds at the end
      const alive = sim.state.alive.map((p) => sim.state.roles[p]);
      const c = alive.filter((r) => r === 'civilian').length;
      const i = alive.length - c;
      if (side === 'civilians') assert.equal(i, 0);
      else if (sim.state.win.why !== 'guess') assert.equal(K.infiltratorsWin(c, i, K.fit(config, n).win, n), true, `n=${n} seed=${seed} c=${c} i=${i}`);
      else assert.ok(sim.state.history.some((h) => h.guess?.correct));
    }
  }
  assert.equal(stats.games, 9 * 140);
  assert.ok(stats.civilians > 100 && stats.infiltrators > 100, JSON.stringify(stats));
  assert.ok(stats.guess > 5 && stats.pk > 20 && stats.none > 20 && stats.blank >= 1 && stats.nomajority > 5 && stats.wipe > 0,
    `the fuzzer should reach the rare branches: ${JSON.stringify(stats)}`);
});

test('undercover: every action the engine lists is accepted, and nothing else is needed to finish', () => {
  for (const n of [4, 7, 12]) {
    for (let seed = 1; seed <= VARIANTS.length; seed++) {
      const sim = new Sim(game, { n, seed, config: fuzzConfig(n, seed), banks });
      sim.runRandom({
        maxSteps: 40000,
        onStep: (s) => {
          for (const p of s.players) {
            for (const a of s.legal(p.id)) {
              const next = E.act(clone(s.state), { pid: p.id, action: a }, s.ctx());
              assert.notEqual(JSON.stringify(next), JSON.stringify(s.state), `${JSON.stringify(a)} by ${p.id} in ${s.state.phase} is listed but does nothing`);
            }
          }
        },
      });
    }
  }
});

test('undercover: garbage thrown at every phase never throws and never changes the state', () => {
  const junk = (s) => [
    undefined, null, 0, 'x', [], {}, { type: null }, { type: {} }, { type: 'vote', target: s.seats[0] === 'p1' ? 'p99' : 'p1', extra: 1 },
    { type: 'vote', target: [] }, { type: 'guess', word: {} }, { type: 'done', at: 'nope' }, { type: '__proto__' }, { type: 'constructor' },
    { type: ACT.AUTO }, { type: ACT.NEXT },
  ];
  const sim = mk(6, { seed: 41, cfg: { blanks: 1, undercovers: 1 } });
  const probe = () => {
    const s = clone(sim.state);
    for (const a of junk(s)) {
      for (const pid of ['ghost', 'p1', 'p6', 5, null, undefined, '__proto__']) {
        const before = JSON.stringify(s);
        let out;
        assert.doesNotThrow(() => { out = E.act(clone(s), { pid, action: a }, { rng: mulberry32(1), now: 5, bag: null }); });
        const after = JSON.stringify(out ?? s);
        if (typeof a === 'object' && a && a.type === ACT.NEXT) continue;      // host-only types from a seat are ignored (checked below)
        assert.equal(after, before, `${JSON.stringify(a)} by ${String(pid)} in ${s.phase}`);
      }
    }
    for (const pid of ['p1', 'ghost', null]) {
      assert.doesNotThrow(() => { E.view(s, pid); E.legalActions(s, pid); E.autoAct(clone(s), pid, { rng: mulberry32(1) }); });
    }
    assert.doesNotThrow(() => { E.cue(s); E.focus(s); E.result(s); });
  };
  probe();
  sim.runRandom({ onStep: probe });
  probe();
});

test('undercover: the same seed plays out the same way', () => {
  for (const n of [5, 9]) {
    const a = new Sim(game, { n, seed: 77, config: fuzzConfig(n, 77), banks });
    const b = new Sim(game, { n, seed: 77, config: fuzzConfig(n, 77), banks });
    a.runRandom();
    b.runRandom();
    assert.deepEqual(a.state, b.state);
    assert.deepEqual(a.result(), b.result());
  }
});

test('undercover: engine state is plain JSON the session can snapshot and clone', () => {
  const sim = mk(7, { seed: 42, cfg: { blanks: 1 } });
  sim.runRandom({
    onStep: (s) => {
      assert.deepEqual(JSON.parse(JSON.stringify(s.state)), s.state, 'state must survive a JSON round trip');
    },
  });
});

test('undercover: act returns the state it was given (the session clones before calling)', () => {
  const sim = mk(5, { seed: 43 });
  const s = clone(sim.state);
  const out = E.act(s, { pid: 'p1', action: { type: 'ready' } }, sim.ctx());
  assert.equal(out, s);
  assert.equal(E.act(s, { pid: 'p1', action: { type: 'nope' } }, sim.ctx()), s);
});

// ============================================================
// ui.js on a minimal fake DOM, with the real RoleCard (playtest: the word card is a 詞語卡, not a 角色牌)
// ============================================================

class UNode {}
class UText extends UNode {
  constructor(t) { super(); this.data = String(t); this.parentNode = null; }
  get textContent() { return this.data; }
}
class UEl extends UNode {
  constructor(tag) {
    super();
    this.tag = tag; this.parentNode = null; this.children = []; this.attrs = {}; this.listeners = {};
    this.cls = new Set(); this.styleMap = {}; this.hidden = false; this.disabled = false; this.dataset = {}; this.value = '';
    const self = this;
    this.style = new Proxy({}, {
      get: (_, k) => (k === 'setProperty' ? (n, v) => { self.styleMap[n] = String(v); }
        : k === 'removeProperty' ? (n) => { delete self.styleMap[n]; } : self.styleMap[k]),
      set: (_, k, v) => { self.styleMap[k] = String(v); return true; },
    });
    this.classList = {
      add: (...c) => c.forEach((x) => self.cls.add(x)),
      remove: (...c) => c.forEach((x) => self.cls.delete(x)),
      toggle: (c, on) => { const want = on === undefined ? !self.cls.has(c) : !!on; if (want) self.cls.add(c); else self.cls.delete(c); return want; },
      contains: (c) => self.cls.has(c),
    };
  }
  get className() { return [...this.cls].join(' '); }
  set className(v) { this.cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.replaceChildren(...(String(v) === '' ? [] : [new UText(v)])); }
  get offsetWidth() { return 0; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(t, fn, capture) { (this.listeners[t] ||= []).push({ fn, capture: !!capture }); }
  append(...kids) { for (const k of kids) this.appendChild(k instanceof UNode ? k : new UText(k)); }
  appendChild(k) { k.parentNode?.removeChild(k); k.parentNode = this; this.children.push(k); return k; }
  removeChild(k) { const i = this.children.indexOf(k); if (i >= 0) { this.children.splice(i, 1); k.parentNode = null; } return k; }
  replaceChildren(...kids) { for (const c of this.children) c.parentNode = null; this.children = []; this.append(...kids); }
  remove() { this.parentNode?.removeChild(this); }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  focus() {}
  blur() {}
}
/** Dispatch like a browser: capture listeners root → target, then the target, then bubbling, honouring stopPropagation. */
function uDispatch(target, type, extra = {}) {
  let stopped = false;
  const ev = { type, target, pointerId: 1, preventDefault() {}, stopPropagation() { stopped = true; }, ...extra };
  const path = [];
  for (let x = target; x; x = x.parentNode) path.unshift(x);
  const above = path.slice(0, -1);
  for (const n of above) {
    for (const l of n.listeners[type] ?? []) if (l.capture) l.fn(ev);
    if (stopped) return ev;
  }
  for (const l of target.listeners[type] ?? []) l.fn(ev);
  if (stopped) return ev;
  for (const n of above.reverse()) {
    for (const l of n.listeners[type] ?? []) if (!l.capture) l.fn(ev);
    if (stopped) return ev;
  }
  return ev;
}
const uClick = (n) => { for (const l of n.listeners.click ?? []) l.fn({}); };
const uWalk = (n, fn) => { fn(n); for (const c of n.children ?? []) uWalk(c, fn); };
const uFind = (root, pred) => { const out = []; uWalk(root, (n) => { if (n instanceof UEl && pred(n)) out.push(n); }); return out; };
const uShown = (n) => { for (let x = n; x; x = x.parentNode) if (x.hidden) return false; return true; };
/** Every word a player can see or hear: text, aria-labels and titles of everything not hidden (a hidden node is neither shown nor read out). */
const uWords = (root) => {
  const out = [];
  const go = (n) => {
    if (n instanceof UText) { out.push(n.data); return; }
    if (n.hidden) return;
    out.push(n.attrs['aria-label'] ?? '', n.attrs.title ?? '');
    for (const c of n.children) go(c);
  };
  go(root);
  return out.join('\n');
};

async function withUndercoverUi(fn) {
  const saved = { document: globalThis.document, window: globalThis.window, Node: globalThis.Node };
  globalThis.document = { createElement: (t) => new UEl(t), createTextNode: (t) => new UText(t), addEventListener() {}, hidden: false };
  globalThis.window = { addEventListener() {}, AudioContext: undefined };
  globalThis.Node = UNode;
  try {
    const { RoleCard } = await import('../js/ui/components/RoleCard.js');
    const ui = await import('../js/games/undercover/ui.js');
    const stub = () => { const el = new UEl('div'); return { el, update() {}, destroy() { el.remove(); } }; };
    return await fn(ui, { RoleCard, VotePanel: stub, Timer: stub });
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  }
}

test('undercover ui: the word card is a 詞語卡 everywhere (lock, refusal, label) and the lock still works', async () => {
  await withUndercoverUi(async (ui, comps) => {
    const sim = mk(5, { seed: 61 });
    rig(sim, 'CCCCU');
    const toasts = [];
    const sent = [];
    const root = new UEl('div');
    const handle = ui.mount(root, {
      me: 'p2', players: sim.players, isHost: false, meta, config: sim.state.cfg,
      send: (a) => { sent.push(a); sim.act('p2', a); }, now: () => sim.now, sfx() {}, toast: (t) => toasts.push(t), components: comps,
    });
    const show = () => handle.update(sim.view('p2'), { focus: sim.focus(), paused: false });
    show();
    const lockBtns = () => uFind(root, (n) => n.tag === 'button' && uShown(n) && n.textContent.includes('鎖'));
    const cover = () => uFind(root, (n) => n.cls.has('c-cover'))[0];

    assert.ok(!uWords(root).includes('角色牌'), `no 角色牌 on the deal screen: ${uWords(root)}`);
    assert.equal(cover().attrs['aria-label'], '㩒住睇詞語');
    assert.deepEqual(lockBtns().map((b) => b.textContent), ['🔓 鎖定詞語卡'], 'exactly one lock button, worded for a word card');
    const lead = uFind(root, (n) => n.cls.has('uc-lead'))[0].textContent;
    assert.ok(!lead.includes('放手即刻冚返'), 'the peek instruction is said once (the card hint), not twice');

    // peeking works while unlocked
    uDispatch(cover(), 'pointerdown');
    assert.ok(cover().cls.has('open'), 'the card opens while held');
    uDispatch(cover(), 'pointerup');
    assert.ok(!cover().cls.has('open'));

    // lock it with the game's own button
    uClick(lockBtns()[0]);
    assert.deepEqual(lockBtns().map((b) => b.textContent), ['🔒 已鎖 — 㩒一下解鎖']);
    assert.ok(cover().cls.has('locked'), 'the cover shows as locked');
    // a press on the locked card is refused with the word-card message, and the card stays shut
    uDispatch(cover(), 'pointerdown');
    assert.ok(!cover().cls.has('open'), 'a locked card does not open');
    assert.deepEqual(toasts, ['詞語卡鎖咗，要自己解鎖']);
    // unlock, then 記住喇 locks it again and sends ready
    uClick(lockBtns()[0]);
    assert.ok(!cover().cls.has('locked'));
    uClick(uFind(root, (n) => n.tag === 'button' && n.textContent.includes('記住喇'))[0]);
    assert.deepEqual(sent, [{ type: 'ready', at: 0 }], '記住喇 names the word it was made on (換題 count 0)');
    show();
    assert.ok(cover().cls.has('locked'), '記住喇 locks the card');
    assert.deepEqual(lockBtns().map((b) => b.textContent), ['🔒 已鎖 — 㩒一下解鎖']);

    // later, 睇返我個詞: the same card, the same words
    for (const p of sim.players) if (p.id !== 'p2') sim.act(p.id, { type: 'ready' });
    assert.equal(sim.state.phase, 'speak');
    show();
    uClick(uFind(root, (n) => n.cls.has('uc-wordtoggle'))[0]);
    assert.ok(uShown(cover()), 'the card is in the 睇返我個詞 panel');
    assert.ok(!uWords(root).includes('角色牌'), 'no 角色牌 in the word panel either');
    assert.equal(cover().attrs['aria-label'], '㩒住睇詞語');
    handle.destroy();
  });
});

// ============================================================
// decisions 2026-10-04: D2 開始投票 by majority, D3 睇完 n / m, D4 absent seats, D6 secret own vote
// ============================================================

const ABSENT = (pid) => ({ type: '@absent', pid });
const PRESENT = (pid) => ({ type: '@present', pid });

test('undercover D2: dead seats cannot open the vote; a majority of the ALIVE seats is needed; the host and the timer still force it', () => {
  const sim = mk(6, { seed: 401 });
  rig(sim, 'CCCCCU');
  roundOut(sim, 'p1');                                   // p1 is out, five alive
  speakAll(sim);
  assert.equal(phase(sim), 'discuss');
  assert.deepEqual(view(sim, 'p2').discuss, { want: [], need: 3, total: 5 });
  unchanged(sim, 'p1', { type: 'start-vote' });          // the eliminated seat has no say
  assert.deepEqual(sim.legal('p1'), []);
  assert.equal(E.autoAct(clone(sim.state), 'p1', {}), null);
  assert.equal(E.blocking(sim.state, 'p2'), false, 'nobody is waited on during the talk');
  sim.act('p2', { type: 'start-vote' });
  sim.act('p3', { type: 'start-vote' });
  assert.equal(phase(sim), 'discuss');
  for (const p of sim.players) assert.deepEqual(view(sim, p.id).discuss, { want: ['p2', 'p3'], need: 3, total: 5 }, 'the same count on every phone');
  sim.act('p6', { type: 'start-vote' });
  assert.equal(phase(sim), 'vote');
  // the host forces it: first 下一步 finishes the line, the second opens the vote
  const h = mk(5, { seed: 402 });
  rig(h, 'CCCCU');
  ready(h);
  speakAll(h);
  h.act('p1', { type: 'start-vote' });
  h.host({ type: ACT.CUE_DONE, id: h.cue().id });
  assert.ok(h.host({ type: ACT.NEXT }));
  assert.equal(phase(h), 'vote');
  // a passed-round phone taps once for its seats; dead or unknown ones are ignored
  const sh = mk(4, { seed: 403 });
  rig(sh, 'CCCU');
  ready(sh);
  speakAll(sh);
  assert.ok(sh.act('p1', { type: 'start-vote', seats: ['ghost', 9] }));
  assert.equal(phase(sh), 'discuss', 'one of four is not a majority');
  assert.ok(sh.act('p2', { type: 'start-vote', seats: ['p3'] }));
  assert.equal(phase(sh), 'vote', 'three of four (p1, p2 and the p3 that shares p2’s phone)');
});

test('undercover D3: the result stays until every present seat has tapped 睇完 — no 20 s clock; the host can force it', () => {
  const sim = mk(5, { seed: 410 });
  rig(sim, 'CCCCU');
  toVote(sim);
  castVotes(sim, { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p1', p5: 'p2' });
  assert.equal(phase(sim), 'elim');
  assert.equal(sim.state.deadline, null, 'no clock moves the result on');
  assert.equal(sim.advance(), false);
  assert.deepEqual(view(sim, 'p3').elim.seen, { who: [], total: 5 });
  assert.ok(sim.act('p1', { type: 'continue' }), 'the eliminated seat reads it too');
  assert.ok(sim.act('p3', { type: 'continue' }));
  unchanged(sim, 'p3', { type: 'continue' });
  assert.deepEqual(sim.legal('p3'), []);
  assert.equal(E.blocking(sim.state, 'p3'), false);
  assert.equal(E.blocking(sim.state, 'p2'), true, 'a reader still to tap is waited on');
  assert.deepEqual(view(sim, 'p2').elim.seen, { who: ['p1', 'p3'], total: 5 });
  assert.equal(phase(sim), 'elim');
  assert.ok(sim.act('p2', { type: 'continue', seats: ['p4'] }), 'a shared phone counts for both its seats');
  assert.equal(phase(sim), 'elim');
  assert.ok(sim.act('p5', { type: 'continue' }));
  assert.equal(phase(sim), 'speak', 'the last reader moves everybody on');
  assert.equal(sim.state.round, 2);
  // the host's 下一步 forces it
  toVote(sim);
  castVotes(sim, { p2: 'p3', p3: 'p2', p4: 'p3', p5: 'p3' });
  assert.equal(phase(sim), 'elim');
  sim.act('p2', { type: 'continue' });
  sim.host({ type: ACT.CUE_DONE, id: sim.cue().id });
  assert.ok(sim.host({ type: ACT.NEXT }));
  assert.notEqual(phase(sim), 'elim');
});

test('undercover D4: an absent seat skips its clue turn, does not vote, and is not waited on anywhere', () => {
  const sim = mk(6, { seed: 420 });
  rig(sim, 'CCCCCU');
  for (const p of ['p1', 'p2', 'p3', 'p4', 'p5']) sim.act(p, { type: 'ready' });
  assert.equal(phase(sim), 'deal');
  assert.ok(sim.host(ABSENT('p6')));
  assert.equal(phase(sim), 'speak', 'the deal was only waiting on the seat that left');
  assert.deepEqual(view(sim, 'p1').absent, ['p6']);
  assert.equal(view(sim, 'p1').deal, undefined);
  // p6 is skipped when its turn comes; a speaker who leaves mid-turn is skipped at once
  assert.equal(sim.state.order[sim.state.turn], 'p1');
  assert.ok(sim.host(ABSENT('p1')));
  assert.equal(sim.state.order[sim.state.turn], 'p2', 'the speaker who left is passed over');
  assert.ok(!view(sim, 'p2').speak.spoke.includes('p1'), 'a turn skipped while away is not shown as spoken');
  for (const p of ['p2', 'p3', 'p4']) sim.act(p, { type: 'done', at: view(sim, null).speak.id });
  if (sim.state.order.indexOf('p6') < sim.state.order.indexOf('p5')) {
    assert.ok(!view(sim, 'p2').speak.spoke.includes('p6'), 'nor one passed over when it came round');
  }
  assert.ok(sim.host(PRESENT('p1')) && !view(sim, 'p2').speak.spoke.includes('p1'), 'not even once the seat is back');
  assert.ok(sim.host(ABSENT('p1')));
  sim.act('p5', { type: 'done', at: view(sim, null).speak.id });
  assert.deepEqual(sim.state.skipped, ['p1', 'p6'], 'both skipped turns are on record (mid-turn and when it came round)');
  assert.equal(phase(sim), 'discuss', 'p6 never had to speak');
  assert.deepEqual(view(sim, 'p2').discuss, { want: [], need: 3, total: 4 }, 'four alive at the table: three is a majority');
  unchanged(sim, 'p1', { type: 'start-vote' });
  assert.deepEqual(sim.legal('p1'), []);
  sim.act('p2', { type: 'start-vote' });
  sim.act('p3', { type: 'start-vote' });
  assert.equal(phase(sim), 'discuss');
  assert.ok(sim.host(ABSENT('p4')), 'a third seat leaves: three alive at the table, two is a majority');
  assert.equal(phase(sim), 'vote');
  assert.deepEqual(sim.state.voters, ['p2', 'p3', 'p5']);
  assert.ok(sim.state.candidates.includes('p6'), 'an absent seat can still be voted out');
  unchanged(sim, 'p4', { type: 'vote', target: 'p6' });
  assert.deepEqual(sim.focus().pids, ['p2', 'p3', 'p5']);
  // back in time for the ballot: it votes too
  assert.ok(sim.host(PRESENT('p4')));
  assert.deepEqual(sim.state.voters, ['p2', 'p3', 'p4', 'p5']);
  sim.act('p2', { type: 'vote', target: 'p6' });
  sim.act('p3', { type: 'vote', target: 'p6' });
  sim.act('p4', { type: 'vote', target: 'p6' });
  assert.equal(phase(sim), 'vote', 'p5 has not voted');
  assert.ok(sim.host(ABSENT('p5')));
  assert.equal(phase(sim), 'elim', 'a voter who leaves closes the ballot it was holding up');
  assert.equal(sim.state.elim.out, 'p6');
  assert.deepEqual(Object.keys(sim.state.elim.ballots).sort(), ['p2', 'p3', 'p4'], 'no abstention is invented for the absent');
  assert.equal(phase(sim), 'elim');
  // the end: civilians win, the absent ones with their side
  assert.equal(sim.state.elim.next, 'over');
  goOn(sim);
  assert.equal(phase(sim), 'over');
  assert.ok(sim.result().winners.includes('p1') && sim.result().winners.includes('p5'), 'absent civilians win with their side');
});

test('undercover D4: an absent white card forfeits its guess; @absent is refused below two alive seats; junk is ignored', () => {
  const sim = blankOut();
  assert.equal(sim.state.elim.guess.pending, true);
  assert.ok(sim.host(ABSENT('p6')));
  assert.equal(sim.state.elim.guess.timeout, true, 'treated as no answer');
  assert.equal(sim.state.elim.guess.correct, false);
  // dead seats may always be marked away (only 睇完 is affected); alive ones only while two would stay
  const small = mk(4, { seed: 430 });
  rig(small, 'CCCU');
  assert.ok(small.host(ABSENT('p1')));
  assert.ok(small.host(ABSENT('p2')));
  assert.equal(small.host(ABSENT('p3')), false, 'one alive seat at the table cannot play');
  for (const junk of [null, undefined, 'ghost', 3, {}]) assert.equal(small.host(ABSENT(junk)), false);
  assert.equal(small.host(PRESENT('p3')), false, 'a seat that is here cannot come back');
  unchanged(small, 'p1', { type: 'ready' });
});

test('undercover D4: fuzz — random @absent / @present mid-game keep legalActions honest and every game finishing', () => {
  for (const n of [4, 6, 9]) {
    for (let seed = 1; seed <= 30; seed++) {
      const sim = new Sim(game, { n, seed: 7000 + n * 100 + seed, config: fuzzConfig(n, seed), banks });
      const rng = mulberry32(seed);
      let k = 0;
      sim.runRandom({
        maxSteps: 40000,
        onStep(s) {
          if (++k % 7) return;
          const pid = s.players[Math.floor(rng() * n)].id;
          if (rng() < 0.6) s.host(ABSENT(pid)); else s.host(PRESENT(pid));
          const st = s.state;
          if (st.phase === 'over') return;
          for (const p of s.players) {
            if (st.absent[p.id]) {
              assert.deepEqual(s.legal(p.id), [], 'an absent seat has nothing to do');
              assert.equal(E.blocking(st, p.id), false, 'nobody waits on an absent seat');
            }
          }
          const f = s.focus();
          if (f) assert.ok(!f.pids.some((p) => st.absent[p]), 'focus never names an absent seat');
          if (st.phase === 'speak') assert.ok(!st.absent[st.order[st.turn]], 'the turn never rests on an absent speaker');
          if (st.phase === 'vote') assert.ok(st.voters.every((v) => !st.absent[v] || v in st.ballots), 'an absent voter is only kept for a ballot it cast');
          // (the leak walker reads the config value guessWinner: 'blank' as a role, so those tables skip it)
          if (k % 49 === 0 && st.cfg.guessWinner !== 'blank') checkViews(s);
        },
      });
      assert.equal(sim.state.phase, 'over');
    }
  }
});

test('undercover ui D2/D3/D6: 開始投票 n / need, 睇完 n / m after a short lock, a secret own vote, 💤 for absent seats', async () => {
  const saved = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const queue = [];
  globalThis.setTimeout = (f) => { queue.push(f); return queue.length; };
  globalThis.clearTimeout = () => {};
  try {
    await withUndercoverUi(async (ui, comps) => {
      let voteProps = null;
      const VotePanel = (p) => { voteProps = p; const el = new UEl('div'); return { el, update(q) { voteProps = q; }, destroy() { el.remove(); } }; };
      const sim = mk(5, { seed: 440 });
      rig(sim, 'CCCCU');
      sim.players = sim.players.map((p, i) => ({ ...p, deviceId: i >= 3 ? 'shared' : `own${i}` }));
      const mount = (pid) => {
        const root = new UEl('div');
        const sent = [];
        const handle = ui.mount(root, {
          me: pid, players: sim.players, isHost: pid === 'p1', meta, config: sim.state.cfg,
          send: (a) => sent.push(a), now: () => sim.now, sfx() {}, toast() {}, components: { ...comps, VotePanel },
        });
        const show = () => handle.update(sim.view(pid), { focus: sim.focus(), paused: false });
        show();
        return { root, sent, handle, show };
      };
      const btn = (root, text) => uFind(root, (n) => n.tag === 'button' && uShown(n) && n.textContent.includes(text))[0];
      ready(sim);
      speakAll(sim);
      const a = mount('p2');
      assert.ok(uWords(a.root).includes('想開始投票 0 / 3'), uWords(a.root));
      uClick(btn(a.root, '開始投票'));
      assert.deepEqual(a.sent, [{ type: 'start-vote' }], 'a phone of its own sends just its own tap');
      assert.ok(!btn(a.root, '開始投票'), 'the button is gone once tapped');
      sim.act('p2', a.sent[0]);
      a.show();
      assert.ok(uWords(a.root).includes('✓ 你想開始投票'));
      assert.ok(uWords(a.root).includes('想開始投票 1 / 3'));
      const b = mount('p4');
      uClick(btn(b.root, '開始投票'));
      assert.deepEqual(b.sent, [{ type: 'start-vote', seats: ['p5'] }], 'a shared phone taps for both its seats');
      sim.act('p4', b.sent[0]);
      assert.equal(phase(sim), 'vote');
      a.show();
      assert.equal(voteProps.secretChoice, true, 'D6: the ballot never prints whom you picked');
      castVotes(sim, { p1: 'p5', p2: 'p5', p3: 'p5', p4: 'p5', p5: 'p1' });
      assert.equal(phase(sim), 'elim');
      a.show();
      assert.ok(uWords(a.root).includes('睇完 0 / 5'), uWords(a.root));
      const seenBtn = () => btn(a.root, '睇完 ✓');
      assert.ok(seenBtn().disabled, 'locked for a moment so a stray tap cannot skip the result');
      while (queue.length) queue.shift()();
      assert.ok(!seenBtn().disabled);
      uClick(seenBtn());
      assert.deepEqual(a.sent.pop(), { type: 'continue' });
      assert.ok(!seenBtn(), 'tapped: the button gives way to 「✓ 睇完 · 等緊其他人」');
      assert.ok(uWords(a.root).includes('✓ 睇完 · 等緊其他人'));
      sim.act('p2', { type: 'continue' });
      a.show();
      assert.ok(uWords(a.root).includes('睇完 1 / 5 · 等緊：玩家1、玩家3、玩家4、玩家5'), uWords(a.root));
      a.handle.destroy();
      b.handle.destroy();
      // 💤: the seat strip and the absent phone itself
      const c = mk(5, { seed: 441 });
      rig(c, 'CCCCU');
      c.host(ABSENT('p3'));
      sim.state = c.state;
      const d = mount('p3');
      assert.ok(uWords(d.root).includes('房主當咗你唔喺度'), 'the absent phone is told why it has nothing to do');
      assert.ok(!btn(d.root, '記住喇'));
      const e = mount('p1');
      const chip = uFind(e.root, (n) => n.cls.has('uc-seat') && n.textContent.includes('玩家3'))[0];
      assert.ok(chip.textContent.includes('💤') && chip.cls.has('is-away'));
      assert.ok(!uWords(e.root).includes('等緊：玩家1、玩家2、玩家3'), 'the deal does not wait on the absent seat');
      d.handle.destroy();
      e.handle.destroy();
    });
  } finally {
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
  }
});

// ============================================================
// one phone in the middle (DESIGN §7.1; one-phone playtest undercover C1–C6, #2, #5, #22, #32, U5)
// ============================================================

test('undercover one phone: whole-table taps (`table: true`) count every listed seat — even carried by a dead or already-done seat', () => {
  const sim = mk(5, { seed: 450 });
  rig(sim, 'CCCCU');
  roundOut(sim, 'p1');                                   // p1 (a civilian) is out: four alive
  speakAll(sim);
  assert.equal(phase(sim), 'discuss');
  const all = sim.players.map((p) => p.id);
  // a seat's own tap: a dead seat still has no say (D2)
  unchanged(sim, 'p1', { type: 'start-vote', seats: all });
  // the table screen's tap is sent as the phone's first seat — dead p1 here — and speaks for every seat it lists
  assert.ok(sim.act('p1', { type: 'start-vote', seats: all, table: true }));
  assert.equal(phase(sim), 'vote', 'the whole table opened the vote with one (confirmed) tap');
  castVotes(sim, { p2: 'p5', p3: 'p5', p4: 'p5', p5: 'p2' });
  assert.equal(phase(sim), 'elim');
  assert.ok(sim.act('p2', { type: 'continue' }));
  unchanged(sim, 'p2', { type: 'continue', seats: all });   // a seat that is done cannot tap again for the others…
  assert.ok(sim.act('p2', { type: 'continue', seats: all, table: true }), '…but the table screen counts everybody');
  assert.equal(phase(sim), 'over');
});

test('undercover one phone: the gate names every private step, and the white card who casts the last ballot is gated again to guess (#2, #33)', async () => {
  const { focusSig } = await import('../js/ui/logic.js');
  const sim = mk(6, { seed: 451, cfg: { blanks: 1, undercovers: 1 } });
  rig(sim, 'CCCCUB');
  toVote(sim);
  // everybody votes the white card out, and the white card itself votes last
  for (const p of ['p1', 'p2', 'p3', 'p4', 'p5']) sim.act(p, { type: 'vote', target: 'p6' });
  const last = sim.focus();
  assert.deepEqual(last, { pids: ['p6'], step: 'vote:1:main:0', label: '第 1 輪投票' });
  sim.act('p6', { type: 'vote', target: 'p1' });
  const guess = sim.focus();
  assert.deepEqual(guess.pids, ['p6']);
  assert.equal(guess.label, '白板估詞');
  assert.notEqual(focusSig(guess), focusSig(last), 'a new step for the same seat: the shared phone gates it again');
  assert.equal(mk(5, { seed: 452 }).focus().label, '睇詞語');
});

test('undercover one phone: the deal cue and the rules never say 「用自己部手機」; the 單機玩法 text matches the table screen', () => {
  const sim = mk(5, { seed: 453 });
  assert.ok(!sim.cue().text.includes('自己部手機'), sim.cue().text);
  assert.match(sim.cue().text, /逐個睇自己個詞/);
  const steps = rules.sections.find((s) => s.title === '點玩').body;
  assert.ok(!steps.includes('用自己部手機'), steps);
  assert.match(steps, /一部機輪流傳/);
  const one = rules.sections.find((s) => s.title === '單機玩法').body;
  for (const bit of ['枱中間', '🃏 睇返我個詞', '📱 擺返中間', '㩒兩下']) assert.ok(one.includes(bit), bit);
});

/** A shared phone's mount: the table screen (pid null) or a seat, with the §7.1 api members faked and logged. */
function mountUndercoverShared(ui, comps, sim, pid, { wholeTable = true, ctx = {} } = {}) {
  const root = new UEl('div');
  const log = { sent: [], table: [], asks: [], toTable: 0, confirms: [], toasts: [], armedOn: [] };
  let armed = null;
  const all = sim.players.map((p) => p.id);
  const handle = ui.mount(root, {
    me: pid, players: sim.players, isHost: true, meta, config: sim.state.cfg,
    send: (a) => { log.sent.push(a); return Promise.resolve(true); },
    now: () => sim.now, sfx() {}, toast: (t) => log.toasts.push(t), components: comps,
    shared: true, wholeTable, atTable: pid == null, mySeats: wholeTable ? all : all.slice(0, 2),
    // the shell's tableSend: `confirm` arms the button first on a whole-table phone (re-run #2), else it sends at once
    tableSend: (a, o = {}) => {
      if (o.confirm && wholeTable) {
        if (armed !== o.confirm) { armed = o.confirm; log.confirms.push(o.confirm); log.armedOn.push(o.node ?? null); return false; }
        armed = null;
      }
      log.table.push(a);
      return Promise.resolve(true);
    },
    askWho: (o) => { log.asks.push(o); return Promise.resolve(null); },
    toTable: () => { log.toTable += 1; return true; },
    handTo: () => true,
    confirm: (text) => { if (armed === text) { armed = null; return true; } armed = text; log.confirms.push(text); return false; },
  });
  const show = (extra = {}) => handle.update(sim.view(pid), {
    focus: sim.focus(), paused: false, shared: true, wholeTable, atTable: pid == null, tableLocked: false, asked: null, ...ctx, ...extra,
  });
  show();
  return { root, handle, log, show };
}

test('undercover ui one phone: the table screen of the deal says the phone goes round — never 「你嘅詞語」 to the table (#20)', async () => {
  await withUndercoverUi(async (ui, comps) => {
    const sim = mk(5, { seed: 459 });
    const t = mountUndercoverShared(ui, comps, sim, null);
    const words = uWords(t.root);
    assert.ok(!words.includes('你嘅詞語') && !words.includes('旁觀'), words);
    assert.ok(words.includes('睇詞語') && words.includes('部手機逐個傳'), words);
    t.handle.destroy();
  });
});

test('undercover ui one phone: the table screen runs the speaking round, opens the vote with a second tap (U5) and closes the result for everybody (#5)', async () => {
  const saved = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const queue = [];
  globalThis.setTimeout = (f) => { queue.push(f); return queue.length; };
  globalThis.clearTimeout = () => {};
  try {
    await withUndercoverUi(async (ui, comps) => {
      const sim = mk(5, { seed: 460 });
      rig(sim, 'CCCCU', { starter: 'p1' });
      const btn = (root, text) => uFind(root, (n) => n.tag === 'button' && uShown(n) && n.textContent.includes(text))[0];
      const all = sim.players.map((p) => p.id);
      const asTable = (a) => sim.act('p1', { ...a, seats: all, table: true });
      ready(sim);
      // speaking: the phone lies in the middle, anyone taps for the speaker who finished — a whole-table tap
      const t = mountUndercoverShared(ui, comps, sim, null);
      assert.ok(uWords(t.root).includes('玩家1 講緊…'), uWords(t.root));
      t.show({ tableLocked: true });
      assert.ok(btn(t.root, '玩家1 講完喇').disabled, 'locked while the 「擺返中間」 card is up (U5)');
      t.show();
      uClick(btn(t.root, '玩家1 講完喇'));
      assert.deepEqual(t.log.table, [{ type: 'done', at: 'speak:1:round:0' }]);
      assert.deepEqual(t.log.sent, [], 'nothing goes out as the seat that happened to be on screen');
      assert.ok(btn(t.root, '睇返我個詞'), 'the table offers the word re-peek through a name pick');
      uClick(btn(t.root, '睇返我個詞'));
      assert.deepEqual(t.log.asks.map((a) => a.key), ['word'], '#22: askWho, never the word on the public screen');
      assert.ok(!uFind(t.root, (n) => n.cls.has('c-cover')).some(uShown), 'no word card on the table screen');
      speakAll(sim);
      // discussion: 開始投票 needs a second tap on a whole-table phone, and the n / need count is not shown there
      t.show();
      assert.ok(!uWords(t.root).includes('想開始投票'), uWords(t.root));
      uClick(btn(t.root, '開始投票'));
      assert.deepEqual(t.log.confirms, ['開始投票？全枱傾夠未？'], 'N3: the armed label still says what the second tap does');
      assert.equal(t.log.armedOn[0], btn(t.root, '開始投票'), 'the shell arms the very button');
      assert.equal(t.log.table.length, 1, 'the first tap only arms');
      uClick(btn(t.root, '開始投票'));
      assert.deepEqual(t.log.table.at(-1), { type: 'start-vote' });
      assert.ok(asTable(t.log.table.at(-1)));
      assert.equal(phase(sim), 'vote');
      t.show();
      assert.ok(uWords(t.root).includes('大家輪流投緊票'), uWords(t.root));
      assert.ok(!btn(t.root, '睇返我個詞'), 'not while the ballots go round');
      // a result that does not end the game: 「大家睇完 ✓（一下就得）」, no waiting list
      const s2 = mk(5, { seed: 461 });
      rig(s2, 'CCCCU');
      toVote(s2);
      castVotes(s2, { p1: 'p2', p2: 'p1', p3: 'p2', p4: 'p2', p5: 'p2' });
      assert.equal(phase(s2), 'elim');
      const r = mountUndercoverShared(ui, comps, s2, null);
      const seen = () => btn(r.root, '大家睇完 ✓（一下就得）');
      assert.ok(seen().disabled, 'locked for a moment, like every phone');
      while (queue.length) queue.shift()();
      r.show({ tableLocked: true });
      assert.ok(seen().disabled, 'and while the table card is up');
      r.show();
      assert.ok(!seen().disabled);
      assert.ok(!uWords(r.root).includes('等緊：'), 'no 「等緊：five names」 on the one phone');
      uClick(seen());
      assert.deepEqual(r.log.table, [{ type: 'continue' }]);
      assert.ok(s2.act('p1', { ...r.log.table[0], seats: s2.players.map((p) => p.id), table: true }));
      assert.equal(phase(s2), 'speak', 'one tap read it for the whole table');
      t.handle.destroy();
      r.handle.destroy();
    });
  } finally {
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
  }
});

test('undercover one phone: re-run #2 N1 — 「X 講完喇」 cannot double-advance: a stale step is dropped, a bare table tap is ignored, the next button is locked for a moment (shared phones only)', async () => {
  // engine: every tap carries the step it was made on
  const sim = mk(5, { seed: 480 });
  rig(sim, 'CCCCU', { starter: 'p1' });
  ready(sim);
  const all = sim.players.map((p) => p.id);
  const asTable = (a) => sim.act('p3', { ...a, seats: all, table: true });
  assert.equal(asTable({ type: 'done', at: 'speak:1:round:0' }), true);
  assert.equal(sim.state.turn, 1);
  assert.equal(asTable({ type: 'done', at: 'speak:1:round:0' }), false, 'a second tap on the old step does nothing');
  assert.equal(asTable({ type: 'done' }), false, 'a whole-table tap without its step is never trusted');
  assert.equal(sim.state.turn, 1);
  assert.equal(sim.act('p2', { type: 'done' }), true, 'the speaker on a phone of their own: unchanged');
  assert.equal(sim.state.turn, 2);

  const saved = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const queue = [];
  globalThis.setTimeout = (f) => { queue.push(f); return queue.length; };
  globalThis.clearTimeout = () => {};
  try {
    await withUndercoverUi(async (ui, comps) => {
      const s2 = mk(5, { seed: 481 });
      rig(s2, 'CCCCU', { starter: 'p1' });
      ready(s2);
      const btn = (root, text) => uFind(root, (n) => n.tag === 'button' && uShown(n) && n.textContent.includes(text))[0];
      const t = mountUndercoverShared(ui, comps, s2, null);
      const who = () => uFind(t.root, (n) => n.cls.has('uc-who'))[0];
      assert.ok(!btn(t.root, '玩家1 講完喇').disabled, 'the first paint is live (nothing was just tapped)');
      uClick(btn(t.root, '玩家1 講完喇'));
      assert.ok(s2.act('p1', { ...t.log.table[0], seats: all, table: true }));
      t.show();
      const next = btn(t.root, '玩家2 講完喇');
      assert.ok(next.disabled, 'rebuilt in the same spot for the next speaker, dead for a moment');
      assert.ok(who().cls.has('is-new'), 'the new name pulses meanwhile');
      uClick(next);
      assert.equal(t.log.table.length, 1, 'a double tap does not end 玩家2\'s turn');
      t.show({ tableLocked: true });
      assert.ok(next.disabled);
      while (queue.length) queue.shift()();
      t.show();
      assert.ok(!next.disabled && !who().cls.has('is-new'), 'live again after the lock');
      uClick(next);
      assert.deepEqual(t.log.table.at(-1), { type: 'done', at: 'speak:1:round:1' }, 'each tap carries the step it was made on');
      t.handle.destroy();

      // a phone of your own: the speaker's 講完喇 is live the moment the turn reaches them (multi-phone unchanged)
      const s3 = mk(5, { seed: 482 });
      rig(s3, 'CCCCU', { starter: 'p1' });
      ready(s3);
      const root = new UEl('div');
      const own = ui.mount(root, {
        me: 'p2', players: s3.players, isHost: false, meta, config: s3.state.cfg,
        send: () => Promise.resolve(true), now: () => s3.now, sfx() {}, toast() {}, components: comps,
      });
      const showOwn = () => own.update(s3.view('p2'), { focus: s3.focus(), paused: false });
      showOwn();
      s3.act('p1', { type: 'done', at: 'speak:1:round:0' });
      showOwn();
      assert.ok(!btn(root, '講完喇').disabled, 'no lock on a phone of your own');
      own.destroy();
    });
  } finally {
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
  }
});

test('undercover one phone: re-run #2 N2 — the 💡 role list names only the roles dealt (no 白板 line without a white card)', async () => {
  const { hintRoles } = await import('../js/ui/logic.js');
  const std = mk(5, { seed: 483 });
  for (const pid of [null, 'p1']) {
    const h = hintRoles(std.view(pid), rules);
    assert.equal(h.inPlay, true);
    assert.deepEqual(h.roles.map((r) => r.name), ['平民', '臥底'], `${pid}: ${h.roles.map((r) => r.name)}`);
    assert.deepEqual(h.roles.map((r) => r.count), [4, 1]);
  }
  const withBlank = mk(8, { seed: 484, cfg: { preset: 'blank' } });
  const names = hintRoles(withBlank.view(null), rules).roles.map((r) => r.name);
  assert.ok(names.includes('白板'), names.join());
  const onlyBlank = mk(6, { seed: 485, cfg: { undercovers: 0, blanks: 1 } });
  assert.deepEqual(hintRoles(onlyBlank.view(null), rules).roles.map((r) => r.name), ['平民', '白板']);
});

test('undercover ui one phone: a shared phone that is not the whole table taps 開始投票 once, for its own seats', async () => {
  await withUndercoverUi(async (ui, comps) => {
    const sim = mk(5, { seed: 463 });
    rig(sim, 'CCCCU');
    ready(sim);
    speakAll(sim);
    const btn = (root, text) => uFind(root, (n) => n.tag === 'button' && uShown(n) && n.textContent.includes(text))[0];
    const t = mountUndercoverShared(ui, comps, sim, null, { wholeTable: false });
    assert.ok(uWords(t.root).includes('想開始投票 0 / 3'), 'the majority count stays: other phones still decide too');
    uClick(btn(t.root, '開始投票'));
    assert.deepEqual(t.log.confirms, [], 'one tap: only the whole table takes two');
    assert.deepEqual(t.log.table, [{ type: 'start-vote' }]);
    t.handle.destroy();
  });
});

test('undercover ui one phone: a seat handed the phone for 睇返我個詞 peeks at once and puts it back; seats never say 「你」 to the table (#20, #22)', async () => {
  await withUndercoverUi(async (ui, comps) => {
    const sim = mk(5, { seed: 462 });
    rig(sim, 'CCCCU', { starter: 'p2' });
    ready(sim);
    const btn = (root, text) => uFind(root, (n) => n.tag === 'button' && uShown(n) && n.textContent.includes(text))[0];
    const cover = (root) => uFind(root, (n) => n.cls.has('c-cover'))[0];
    const s = mountUndercoverShared(ui, comps, sim, 'p2', { ctx: { asked: { key: 'word', pid: 'p2' } } });
    assert.ok(cover(s.root) && uShown(cover(s.root)), 'the card is ready to peek');
    assert.ok(!cover(s.root).cls.has('locked'), 'unlocked: the hand-over card already sent the others away');
    uDispatch(cover(s.root), 'pointerdown');
    assert.ok(cover(s.root).cls.has('open'));
    uDispatch(cover(s.root), 'pointerup');
    assert.ok(cover(s.root).cls.has('locked'), 'it locks again after the peek (shared phone)');
    assert.ok(!uWords(s.root).includes('輪到你講'), 'the speaker on screen is named, not 「你」');
    assert.ok(uWords(s.root).includes('玩家2 講緊…'));
    uClick(btn(s.root, '📱 睇完 · 擺返中間'));
    assert.equal(s.log.toTable, 1);
    // a shared seat picked any other way: the plain toggle, no 「淨係 X 本人好㩒」 left on it
    const o = mountUndercoverShared(ui, comps, sim, 'p3');
    assert.ok(btn(o.root, '🃏 睇返我個詞'));
    assert.ok(!uWords(o.root).includes('本人好㩒'));
    assert.ok(!btn(o.root, '擺返中間'));
    s.handle.destroy();
    o.handle.destroy();
  });
});

// ---------- one phone through the REAL play screen (js/ui/screens/play.js) and this game's real UI ----------
// A whole-table phone driven by a Sim: state.views / table / focus come from the engine (focus filtered the way the room
// filters it), app.act feeds the Sim (the room's `seats` / `table` clean-up changes nothing for one device holding every
// seat). This checks that the engine's focus, the shell's gates and this UI fit together (DESIGN §7.1).

class ShNode {
  constructor() { this.parentNode = null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === shDoc.body; }
}
class ShText extends ShNode {
  constructor(t) { super(); this.data = String(t); }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
}
class ShEl extends ShNode {
  constructor(tag) {
    super();
    this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.cls = new Set();
    this.styleMap = {}; this.hidden = false; this.disabled = false; this.dataset = {}; this.open = false; this.value = '';
    const self = this;
    this.style = new Proxy({}, {
      get: (_, k) => (k === 'setProperty' ? (n, v) => { self.styleMap[n] = String(v); }
        : k === 'removeProperty' ? (n) => { delete self.styleMap[n]; } : self.styleMap[k]),
      set: (_, k, v) => { self.styleMap[k] = String(v); return true; },
    });
    this.classList = {
      add: (...c) => c.forEach((x) => self.cls.add(x)),
      remove: (...c) => c.forEach((x) => self.cls.delete(x)),
      toggle: (c, on) => { const want = on === undefined ? !self.cls.has(c) : !!on; if (want) self.cls.add(c); else self.cls.delete(c); return want; },
      contains: (c) => self.cls.has(c),
    };
  }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] ?? null; }
  get firstElementChild() { return this.children.find((c) => c instanceof ShEl) ?? null; }
  get lastElementChild() { return [...this.children].reverse().find((c) => c instanceof ShEl) ?? null; }
  get offsetWidth() { return 0; }
  get offsetHeight() { return 0; }
  get className() { return [...this.cls].join(' '); }
  set className(v) { this.cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.replaceChildren(...(String(v) === '' ? [] : [new ShText(v)])); }
  get outerHTML() { return `<${this.tag} ${JSON.stringify([...this.cls])} ${JSON.stringify(this.attrs)} ${this.hidden} ${this.disabled}>${this.children.map((c) => (c instanceof ShEl ? c.outerHTML : c.data)).join('')}</${this.tag}>`; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
  removeEventListener() {}
  setPointerCapture() {}
  releasePointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; }
  scrollIntoView() {}
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  focus() {}
  blur() {}
  append(...kids) { for (const k of kids) this.appendChild(k instanceof ShNode ? k : new ShText(k)); }
  appendChild(k) { k.parentNode?.removeChild(k); k.parentNode = this; this.children.push(k); return k; }
  insertBefore(k, ref) {
    if (!ref) return this.appendChild(k);
    k.parentNode?.removeChild(k);
    const i = this.children.indexOf(ref);
    k.parentNode = this;
    this.children.splice(i < 0 ? this.children.length : i, 0, k);
    return k;
  }
  removeChild(k) { const i = this.children.indexOf(k); if (i >= 0) { this.children.splice(i, 1); k.parentNode = null; } return k; }
  replaceChildren(...kids) { for (const c of this.children) c.parentNode = null; this.children = []; this.append(...kids); }
  remove() { this.parentNode?.removeChild(this); }
}
const shFind = (root, pred) => { const out = []; const w = (n) => { if (n instanceof ShEl && pred(n)) out.push(n); for (const c of n.children ?? []) w(c); }; w(root); return out; };
const shDoc = {
  createElement: (t) => new ShEl(t),
  createTextNode: (t) => new ShText(t),
  getElementById: (id) => shFind(shDoc.body, (n) => n.attrs.id === id)[0] ?? null,
  addEventListener() {}, removeEventListener() {},
  hidden: false,
  body: new ShEl('body'), head: new ShEl('head'),
};
const shShown = (n) => { for (let x = n; x; x = x.parentNode) if (x.hidden) return false; return true; };
/** What a person could read: hidden subtrees left out. */
const shText = (n) => (n instanceof ShText ? n.data : !n || n.hidden ? '' : n.children.map(shText).join(''));
const shTap = (n) => {
  assert.ok(n, 'nothing to tap');
  assert.ok(!n.disabled && shShown(n), `tapped a disabled / hidden control (${n.className} "${n.textContent}")`);
  for (const f of n.listeners.click ?? []) f({ preventDefault() {}, currentTarget: n, target: n });
};
const shSettle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

async function withShell(fn) {
  const saved = { document: globalThis.document, Node: globalThis.Node, window: globalThis.window, raf: globalThis.requestAnimationFrame };
  globalThis.document = shDoc;
  globalThis.Node = ShNode;
  globalThis.window = { addEventListener() {}, AudioContext: undefined, scrollTo() {} };
  globalThis.requestAnimationFrame = (f) => f();
  shDoc.body.replaceChildren();
  const dom = await import('../js/ui/dom.js?v=1');
  try {
    return await fn(dom);
  } finally {
    dom.disarmConfirm?.();
    const { PassGate } = await import('../js/ui/components/PassGate.js?v=1');
    PassGate.hide();
    for (const [k, v] of Object.entries({ document: saved.document, Node: saved.Node, window: saved.window, requestAnimationFrame: saved.raf })) {
      if (v === undefined) delete globalThis[k]; else globalThis[k] = v;
    }
  }
}

/** The whole table on one phone, through the real play screen. `mount` = this game's real ui.mount. */
async function onePhoneShell(dom, sim, mount) {
  const { mountPlay } = await import('../js/ui/screens/play.js?v=1');
  const { filterFocus } = await import('../js/core/room.js?v=1');
  const seats = sim.players.map((p) => p.id);
  const players = sim.players.map((p) => ({ ...p, connected: true, deviceId: 'dev', isHost: p.id === 'p1', spectator: false }));
  const st = {
    mode: 'local', isHost: true, mySeats: seats.slice(), activeSeat: null, conn: 'online',
    views: {}, table: null, focus: null, cue: null, waiting: false, hostActions: [], canInk: [],
    room: {
      phase: 'playing', gameId: game.meta.id, players, paused: false, narration: { mode: 'voice' }, stalled: [], idle: [], absent: [],
      singleDevice: true, clockHeld: false, config: sim.config,
    },
  };
  const sync = () => {
    st.views = Object.fromEntries(seats.map((p) => [p, sim.view(p)]));
    st.table = sim.view(null);
    st.focus = filterFocus(sim.focus(), seats);
  };
  const acts = [];
  let screen = null;
  const render = async () => { sync(); screen.update(st); await shSettle(); screen.update(st); await shSettle(); };
  const app = {
    state: st,
    hostCtl: {
      next: () => true, voidRound: () => false, pause() {}, resume() {}, autoAct: () => true, markAbsent: () => true, markPresent: () => true,
      holdClock: () => true,
    },
    narration: { setMode() {} },
    act: (pid, action) => { acts.push({ pid, action }); const ok = sim.act(pid, action); return Promise.resolve(ok); },
    ink() {}, clock: { now: () => sim.now },
    setActiveSeat(pid) { if (pid === null ? st.mySeats.length < 2 : !st.mySeats.includes(pid)) return; st.activeSeat = pid; },
  };
  const gameMod = { ...game, ui: { mount } };
  const sh = {
    app, narrator: { cancel() {}, prime() {}, speak() {} }, cameFrom: null,
    timer: { button: () => new ShEl('button'), strip: () => new ShEl('div'), available: () => false, open() {}, openBig() {} },
    soundButton: () => new ShEl('button'),
    sound: { isOn: () => true, toggle() {}, night() {}, ambient() {} },
    gameMeta: () => game.meta, cached: () => gameMod, loadGame: async () => gameMod,
    confirm: (text, node = null, opts = {}) => dom.confirmTap(text, { node, ...opts }),
    leave: () => false,
  };
  screen = mountPlay(sh);
  shDoc.body.append(screen.el);
  await render();
  const gateEl = () => shFind(shDoc.body, (n) => n.cls.has('c-passgate'))[0] ?? null;
  const gameEl = () => shFind(screen.el, (n) => n.cls.has('play-game'))[0];
  const tap = async (n) => { shTap(n); await shSettle(); await render(); };
  return {
    st, acts, render, tap,
    gate: () => gateEl()?.attrs['data-gate'] ?? null,
    gateText: () => gateEl()?.textContent ?? '',
    tapGate: async () => tap(shFind(gateEl(), (n) => n.tag === 'button' && n.cls.has('btn-primary'))[0]),
    game: gameEl,
    text: () => shText(gameEl()),
    find: (pred) => shFind(gameEl(), pred),
    button: (text) => shFind(gameEl(), (n) => n.tag === 'button' && shShown(n) && n.textContent.includes(text))[0],
    tapIn: async (text) => tap(shFind(gameEl(), (n) => n.tag === 'button' && shShown(n) && n.textContent.includes(text))[0]),
    sheetButton: (text) => shFind(shDoc.body, (n) => n.cls.has('menu-sheet')).flatMap((m) => shFind(m, (n) => n.tag === 'button' && n.textContent.includes(text)))[0],
    destroy: () => screen.destroy(),
  };
}

const shWait = (ms) => new Promise((r) => setTimeout(r, ms));

test('undercover, one phone through the real play screen: the private deal walk, the table runs the clues, 開始投票 takes two taps, the first ballot is gated, one tap reads the result, 睇返我個詞 goes by name (#1, #2, #5, #22, U5)', async () => {
  await withShell(async (dom) => {
    const { mount } = await import('../js/games/undercover/ui.js?v=1');
    const sim = mk(4, { seed: 470 });
    rig(sim, 'CCCU', { starter: 'p1' });
    const ph = await onePhoneShell(dom, sim, mount);
    const name = (pid) => sim.players.find((p) => p.id === pid).name;
    assert.equal(ph.st.activeSeat, null, 'the phone starts in the middle');
    // the deal: one private gate per seat, named for the step
    for (const pid of ['p1', 'p2', 'p3', 'p4']) {
      assert.equal(ph.gate(), 'private', `${pid}: ${ph.gateText()}`);
      assert.ok(ph.gateText().includes(`交俾 ${name(pid)}`) && ph.gateText().includes('睇詞語'), ph.gateText());
      await ph.tapGate();
      assert.equal(ph.st.activeSeat, pid);
      await ph.tapIn('記住喇');
    }
    assert.equal(phase(sim), 'speak');
    // the clues: the phone goes back to the middle behind the public table card; anyone taps for the speaker
    assert.equal(ph.gate(), 'table');
    assert.equal(ph.st.activeSeat, null);
    assert.ok(ph.button('講完喇').disabled, 'locked while the card is up (U5)');
    await ph.tapGate();
    assert.ok(!ph.text().includes('輪到你'), ph.text());
    // re-run #2 N1: the next speaker's button is rebuilt in the same spot, dead for a moment — a double tap ends one turn
    for (const pid of ['p1', 'p2', 'p3', 'p4']) {
      await ph.tapIn(`${name(pid)} 講完喇`);
      if (pid === 'p4') break;
      const next = ph.button('講完喇');
      assert.ok(next.disabled && next.textContent.includes('講完喇') && !next.textContent.includes(name(pid)), next.textContent);
      assert.equal(sim.state.turn, ['p1', 'p2', 'p3'].indexOf(pid) + 1, 'one turn per tap');
      await shWait(1600);
      await ph.render();
    }
    assert.equal(phase(sim), 'discuss');
    assert.equal(ph.gate(), null, 'still in the middle: no card for a public step that follows a public step');
    // 開始投票: the whole table's call, so a second tap
    await ph.tapIn('開始投票');
    assert.equal(phase(sim), 'discuss', 'the first tap only arms');
    await shWait(400);
    await ph.tapIn('全枱傾夠未');
    assert.equal(phase(sim), 'vote');
    assert.ok(ph.acts.at(-1).action.table === true && ph.acts.at(-1).action.seats.length === 4, JSON.stringify(ph.acts.at(-1)));
    // the first ballot is behind a private gate, named 第 1 輪投票 (#2, #33)
    assert.equal(ph.gate(), 'private');
    assert.ok(ph.gateText().includes('第 1 輪投票'), ph.gateText());
    const plan = { p1: 'p2', p2: 'p3', p3: 'p2', p4: 'p2' };   // p2 (a civilian) goes out; the game goes on
    while (phase(sim) === 'vote') {
      assert.equal(ph.gate(), 'private');
      await ph.tapGate();
      const pid = ph.st.activeSeat;
      sim.act(pid, { type: 'vote', target: plan[pid] });
      await ph.render();
    }
    assert.equal(phase(sim), 'elim');
    assert.equal(ph.gate(), 'table', 'the result goes to the middle');
    await ph.tapGate();
    await shWait(1600);                                          // the short lock every result has
    await ph.render();
    assert.ok(!ph.text().includes('等緊：'), ph.text());
    await ph.tapIn('大家睇完 ✓（一下就得）');
    assert.equal(phase(sim), 'speak', 'one tap read it for the whole table');
    assert.equal(sim.state.round, 2);
    // 睇返我個詞 from the middle: pick the name, take the phone behind a hand-over card, peek, put it back
    await ph.tapIn('睇返我個詞');
    await ph.tap(ph.sheetButton(name('p3')));
    assert.equal(ph.gate(), 'switch');
    await ph.tapGate();
    assert.equal(ph.st.activeSeat, 'p3');
    const cover = ph.find((n) => n.cls.has('c-cover'))[0];
    assert.ok(cover && shShown(cover), 'the card is there to peek');
    await ph.tapIn('📱 睇完 · 擺返中間');
    assert.equal(ph.st.activeSeat, null);
    assert.equal(ph.gate(), 'table');
    ph.destroy();
  });
});

// ============================================================
// 換題 — a fresh word pair without restarting (player feedback 「當唔熟悉個卡牌嘅時候可以換題目，唔使重開」)
// ============================================================

const SWAP = (at) => ({ type: 'swap', at });
/** A pair as the bag keys it: the two words, in either order. */
const pairKeyOf = (p) => [p.civ, p.und].sort().join('|');

test('undercover 換題: a fresh pair for the SAME roles — new words, never one of this game\'s, the old pair stays used', () => {
  let civIsA = 0;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const sim = mk(6, { seed, cfg: { preset: 'blank' } });
    const roles = clone(sim.state.roles);
    const seen = [pairKeyOf(sim.state.pair)];
    const usedBefore = sim.bag.stats('undercover').used;
    for (let k = 1; k <= 3; k++) {
      const asker = sim.players[(seed + k) % 6].id;
      assert.ok(sim.act(asker, SWAP(k - 1)), `swap ${k}`);
      const s = sim.state;
      assert.deepEqual(s.roles, roles, 'nobody changes side: a swap cannot re-roll a role');
      assert.equal(seen.includes(pairKeyOf(s.pair)), false, `swap ${k} brought back one of this game's pairs`);
      seen.push(pairKeyOf(s.pair));
      const entry = BANK.find((e) => pairKeyOf({ civ: e.a, und: e.b }) === pairKeyOf(s.pair));
      assert.ok(entry, 'drawn from the bank');
      if (s.pair.civ === entry.a) civIsA++;
      for (const p of s.seats) {
        const want = roles[p] === 'civilian' ? s.pair.civ : roles[p] === 'undercover' ? s.pair.und : null;
        assert.equal(s.words[p], want, `${p} holds the new word of its own side`);
        assert.equal(sim.view(p).me.word, want);
      }
      assert.deepEqual(s.pair.accept, [s.pair.civ], 'the white card now has to guess the NEW civilian word');
      assert.equal(s.pair.cat, entry.cat);
      assert.equal(s.swaps, k);
      assert.equal(s.swapped.length, k);
      assert.equal(sim.bag.stats('undercover').used, usedBefore + k, 'every pair drawn stays used: the old one is not put back');
    }
  }
  assert.ok(civIsA > 3 && civIsA < 21, `which side of the new pair the civilians get is a coin: ${civIsA}/24`);
});

test('undercover 換題: nothing new in the chosen categories → any category (flagged); nothing new at all, or no bank → refused', () => {
  // 交通 has a single pair: the swap goes to another category and says so, like a deal whose filter ran dry
  const cat = mk(6, { seed: 3, cfg: { words: { cats: ['交通'], levels: [] } } });
  assert.equal(cat.state.pair.cat, '交通');
  assert.equal(cat.view('p1').relaxed, undefined);
  assert.ok(cat.act('p1', SWAP(0)));
  assert.notEqual(cat.state.pair.cat, '交通');
  assert.equal(cat.view('p1').relaxed, true);
  // a two-pair bank: one swap, then nothing new is left — refused, nothing changes (the bag would reshuffle the old ones)
  const two = mk(5, { seed: 4, bank: BANK.slice(0, 2) });
  assert.ok(two.act('p2', SWAP(0)));
  unchanged(two, 'p3', SWAP(1));
  assert.equal(two.host({ type: '@swap', at: 1 }), false);
  // no bag, or a bank that is not loaded (core bag.draw throws): refused, never thrown
  const s = mk(5, { seed: 5 }).state;
  for (const bag of [null, undefined, {}, { draw() { throw new Error('bank not loaded: undercover'); } }]) {
    const before = JSON.stringify(s);
    let out;
    assert.doesNotThrow(() => { out = E.act(clone(s), { pid: 'p1', action: SWAP(0) }, { rng: mulberry32(1), now: 1, bag }); });
    assert.equal(JSON.stringify(out), before);
  }
});

test('undercover 換題: everybody looks again, then the describing restarts from the first speaker', () => {
  const sim = mk(6, { seed: 7, cfg: { speakSec: 30 } });
  rig(sim, 'CCCCCU', { starter: 'p4' });
  ready(sim);
  const done = () => sim.act(sim.state.order[sim.state.turn], { type: 'done', at: view(sim, null).speak.id });
  done();
  done();
  assert.equal(view(sim, null).speak.pid, 'p6');
  const oldAt = view(sim, null).speak.id;
  assert.ok(sim.act('p2', SWAP(0)));
  assert.equal(phase(sim), 'deal', 'back to the cards');
  assert.deepEqual(view(sim, null).deal, { ready: [], total: 6 }, 'nobody has seen the new word yet');
  assert.equal(sim.state.deadline, null, 'no speaking clock runs over the cards');
  assert.equal(view(sim, null).speak, undefined);
  // a 記住喇 made on the old word does not count for the new one; one made on the new word (or a bare one) does
  unchanged(sim, 'p1', { type: 'ready', at: 0 });
  assert.ok(sim.act('p1', { type: 'ready', at: 1 }));
  for (const p of ['p2', 'p3', 'p4', 'p5', 'p6']) sim.act(p, { type: 'ready' });
  assert.equal(phase(sim), 'speak');
  assert.equal(sim.state.round, 1, 'still round 1');
  assert.deepEqual(sim.state.order, ['p4', 'p5', 'p6', 'p1', 'p2', 'p3'], 'from the same first speaker, in seat order');
  assert.equal(sim.state.turn, 0);
  assert.deepEqual(view(sim, 'p1').speak.spoke, [], 'nobody has described the new word yet');
  assert.equal(sim.state.deadline, sim.now + 30_000, 'the first speaker gets a full clock');
  // a 講完喇 made before the swap is stale, even for the same turn number
  assert.equal(view(sim, null).speak.id, 'speak:1:round:0:swap1');
  unchanged(sim, 'p4', { type: 'done', at: oldAt });
  unchanged(sim, 'p4', { type: 'done', at: 'speak:1:round:0' });
  // a swap in the discussion: the 開始投票 taps start over as well
  speakAll(sim);
  assert.equal(phase(sim), 'discuss');
  sim.act('p1', { type: 'start-vote' });
  sim.act('p2', { type: 'start-vote' });
  assert.ok(sim.act('p3', SWAP(1)));
  assert.equal(phase(sim), 'deal');
  ready(sim);
  assert.deepEqual(sim.state.order, ['p4', 'p5', 'p6', 'p1', 'p2', 'p3']);
  speakAll(sim);
  assert.deepEqual(view(sim, 'p1').discuss.want, [], '開始投票 taps from before the swap are gone');
  openVote(sim);
  assert.equal(phase(sim), 'vote');
  assert.equal(sim.state.round, 1, 'the first vote is still the vote of round 1');
});

test('undercover 換題: announced without naming who asked; fresh cue ids, so the narrator reads every line and 下一步 never skips one', () => {
  const sim = mk(5, { seed: 9 });
  rig(sim, 'CCCCU');
  ready(sim);
  const before = sim.cue().id;
  assert.equal(before, 'speak:1:round:0');
  assert.ok(sim.host({ type: ACT.CUE_DONE, id: before }));
  assert.ok(sim.act('p3', SWAP(0)));
  const c = sim.cue();
  assert.equal(c.id, 'deal:swap:1');
  assert.match(c.text, /^有人唔識個詞，換咗新題目。/);
  assert.match(c.text, /再睇一次自己個詞/);
  for (const p of sim.players) assert.ok(!c.text.includes(p.name) && !c.text.includes(p.id), `no name in 「${c.text}」`);
  // 💡: public, the same for every seat whatever its role
  assert.match(sim.view('p1').hint, /換咗新題目/);
  assert.equal(sim.view('p5').hint, sim.view('p1').hint, 'the undercover is told the same thing');
  assert.match(sim.view(null).hint, /換咗新題目/);
  ready(sim);
  assert.equal(sim.cue().id, 'speak:1:round:0:swap1', 'a new line for the first speaker');
  assert.ok(sim.host({ type: ACT.NEXT }));
  assert.equal(sim.state.turn, 0, 'the first 下一步 finishes the fresh line, it does not skip the speaker');
  speakAll(sim);
  assert.equal(sim.cue().id, 'discuss:1:swap1');
  assert.ok(sim.act('p1', SWAP(1)));
  assert.equal(sim.cue().id, 'deal:swap:2', 'every swap is its own line');
});

test('undercover 換題: only until the first vote opens, at most 3 times, once however many confirm together', () => {
  const sim = mk(6, { seed: 11 });
  rig(sim, 'CCCCCU');
  assert.deepEqual(view(sim, 'p1').swap, { n: 0, left: 3, open: true });
  assert.deepEqual(sim.legal('p1').filter((a) => a.type === 'swap'), [{ type: 'swap', at: 0 }]);
  // two phones confirm at the same moment: one swap
  assert.ok(sim.act('p1', SWAP(0)));
  unchanged(sim, 'p2', SWAP(0));
  // garbage counts, foreign seats, the host's own type from a seat
  for (const at of [undefined, null, '1', 1.5, 2, -1, {}, [1]]) unchanged(sim, 'p2', { type: 'swap', at });
  unchanged(sim, 'ghost', SWAP(1));
  unchanged(sim, 'p2', { type: '@swap', at: 1 });
  for (const junk of [{ type: '@swap' }, { type: '@swap', at: '1' }, { type: '@swap', at: 0 }]) assert.equal(sim.host(junk), false);
  assert.ok(sim.host({ type: '@swap', at: 1 }));
  ready(sim);
  assert.ok(sim.act('p6', SWAP(2)), 'the speaking of round 1 is still in the window');
  assert.deepEqual(view(sim, null).swap, { n: 3, left: 0, open: false });
  unchanged(sim, 'p1', SWAP(3));
  assert.equal(sim.host({ type: '@swap', at: 3 }), false);
  assert.deepEqual(sim.legal('p1').filter((a) => a.type === 'swap'), []);
  assert.deepEqual(E.hostActions(sim.state), []);
  assert.equal(new Set([sim.state.pair, ...sim.state.swapped].map(pairKeyOf)).size, 4, 'four different pairs');
  // the window closes the moment the first vote opens, and never comes back
  const w = mk(6, { seed: 12 });
  rig(w, 'CCCCCU');
  toVote(w);
  assert.equal(view(w, 'p1').swap.open, false);
  unchanged(w, 'p1', SWAP(0));
  assert.equal(w.host({ type: '@swap', at: 0 }), false);
  voteOut(w, 'p1');                                         // a civilian goes; the game goes on
  assert.equal(view(w, 'p1').swap.open, false);
  goOn(w);
  assert.equal(phase(w), 'speak');
  assert.equal(w.state.round, 2);
  unchanged(w, 'p2', SWAP(0));
  assert.deepEqual(view(w, 'p2').swap, { n: 0, left: 3, open: false });
  assert.deepEqual(w.legal('p2').filter((a) => a.type === 'swap'), []);
  // a PK straight after the first vote is past the window too
  const p = mk(6, { seed: 13 });
  rig(p, 'CCCCCU');
  toVote(p);
  castVotes(p, { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p2', p5: 'p3', p6: 'p4' });
  assert.equal(p.state.elim.kind, 'pk');
  goOn(p);
  assert.equal(phase(p), 'speak');
  unchanged(p, 'p1', SWAP(0));
});

test('undercover 換題: the host swaps from ⋯ — engine.hostActions offers it, counting down, only while a swap can be asked for', () => {
  const sim = mk(5, { seed: 14 });
  rig(sim, 'CCCCU');
  const menu = () => E.hostActions(sim.state);
  assert.equal(typeof E.hostActions, 'function');
  assert.deepEqual(menu(), [{ label: '🔄 換題（仲可以換 3 次）', action: { type: '@swap', at: 0 } }]);
  assert.ok(sim.host(menu()[0].action));
  assert.equal(sim.state.swaps, 1);
  assert.equal(phase(sim), 'deal');
  assert.deepEqual(menu(), [{ label: '🔄 換題（仲可以換 2 次）', action: { type: '@swap', at: 1 } }]);
  for (const h of menu()) assert.ok([...h.label].length <= 24 && h.action.type.startsWith('@'), 'what the session keeps (≤ 24 chars, an @ type)');
  ready(sim);
  assert.equal(menu().length, 1, 'during the speaking too');
  toVote(sim);
  assert.deepEqual(menu(), [], 'gone once the vote opens');
});

test('undercover 換題: absent seats — the new deal does not wait for them, their card holds the new word, they cannot ask', () => {
  const sim = mk(6, { seed: 15 });
  rig(sim, 'CCCCCU', { starter: 'p1' });
  ready(sim);
  assert.ok(sim.host(ABSENT('p5')));
  unchanged(sim, 'p5', SWAP(0));
  assert.deepEqual(sim.legal('p5'), [], 'an absent seat has nothing to do, 換題 included');
  assert.ok(sim.act('p2', SWAP(0)));
  assert.deepEqual(sim.focus().pids, ['p1', 'p2', 'p3', 'p4', 'p6'], 'the new deal does not wait for the absent seat');
  assert.equal(view(sim, null).deal.total, 5);
  assert.equal(E.blocking(sim.state, 'p5'), false);
  assert.equal(sim.view('p5').me.word, sim.state.pair.civ, 'its card holds the new word for when it comes back');
  assert.equal(sim.view('p6').me.word, sim.state.pair.und);
  for (const p of ['p1', 'p2', 'p3', 'p4', 'p6']) sim.act(p, { type: 'ready', at: 1 });
  assert.equal(phase(sim), 'speak', 'the deal was only waiting on the seats at the table');
  // back during the new deal: it is waited on again, and may ask too
  const back = mk(6, { seed: 16 });
  rig(back, 'CCCCCU');
  assert.ok(back.host(ABSENT('p6')));
  assert.ok(back.act('p1', SWAP(0)));
  assert.ok(back.host(PRESENT('p6')));
  assert.ok(back.focus().pids.includes('p6'));
  assert.ok(back.act('p6', SWAP(1)));
});

test('undercover 換題 one phone: every seat is handed the phone again — a new gate step named for the new word (§7.1)', () => {
  const sim = mk(4, { seed: 17 });
  rig(sim, 'CCCU');
  sim.act('p1', { type: 'ready' });
  sim.act('p2', { type: 'ready' });
  assert.deepEqual(sim.focus(), { pids: ['p3', 'p4'], label: '睇詞語' });
  assert.ok(sim.act('p3', SWAP(0)));
  assert.deepEqual(sim.focus(), { pids: ['p1', 'p2', 'p3', 'p4'], step: 'deal:swap:1', label: '新題目，再睇詞語' },
    'the seats that had looked are called again, the one on screen too (a new step)');
  for (const p of sim.players) assert.equal(E.blocking(sim.state, p.id), true);
  sim.act('p1', { type: 'ready', at: 1 });
  assert.deepEqual(sim.focus().pids, ['p2', 'p3', 'p4']);
  assert.ok(sim.act('p2', SWAP(1)));
  assert.equal(sim.focus().step, 'deal:swap:2', 'every swap is a step of its own');
});

test('undercover 換題: nothing secret in any view or the snapshot — who asked is stored nowhere, the old words come out only at the end', () => {
  const make = () => {
    const s = mk(6, { seed: 18, cfg: { preset: 'blank' } });
    rig(s, 'CCCCUB', { civ: '蘋果', und: '雪梨' });
    ready(s);
    return s;
  };
  // the same swap asked by a civilian, the undercover, the white card or the host leaves the very same state
  const sims = ['p1', 'p5', 'p6'].map((pid) => { const s = make(); assert.ok(s.act(pid, SWAP(0))); return s; });
  const host = make();
  assert.ok(host.host({ type: '@swap', at: 0 }));
  for (const s of [...sims.slice(1), host]) assert.deepEqual(s.state, sims[0].state, 'who asked leaves no trace');
  const sim = sims[0];
  checkViews(sim);                                           // public part identical, own word only, old pair nowhere
  assert.deepEqual(view(sim, null).swap, { n: 1, left: 2, open: true });
  const tableJson = JSON.stringify(view(sim, null));
  for (const w of ['蘋果', '雪梨', sim.state.pair.civ, sim.state.pair.und]) assert.ok(!tableJson.includes(w), `${w} on the table`);
  for (const p of sim.players) assert.ok(!JSON.stringify(sim.view(p.id)).includes('蘋果') && !JSON.stringify(sim.view(p.id)).includes('雪梨'));
  // a resync (snapshot → JSON → restore) shows the same thing
  const restored = JSON.parse(JSON.stringify(sim.state));
  for (const pid of [null, 'p1', 'p5', 'p6']) assert.deepEqual(E.view(restored, pid), sim.view(pid));
  // a snapshot from before 換題 existed (no swaps / swapped) still plays, and can swap
  const legacy = make();
  delete legacy.state.swaps;
  delete legacy.state.swapped;
  assert.deepEqual(view(legacy, null).swap, { n: 0, left: 3, open: true });
  assert.equal(legacy.cue().id, 'speak:1:round:0');
  assert.ok(legacy.act('p2', SWAP(0)));
  assert.equal(legacy.state.swaps, 1);
  assert.equal(legacy.state.swapped.length, 1);
  // the end: the result says what was swapped (now it is harmless)
  roundOut(sim, 'p5');
  assert.equal(phase(sim), 'speak', 'the undercover is out; the white card is still in');
  roundOut(sim, 'p6', { proceed: false });
  sim.act('p6', { type: 'guess', word: '西瓜' });
  goOn(sim);
  assert.equal(phase(sim), 'over');
  const res = sim.result();
  assert.ok(res.lines.includes('中途換過 1 次題目，之前：平民「蘋果」、臥底「雪梨」'), res.lines.join('\n'));
  assert.ok(res.lines[1].startsWith('詞語：平民「') && !res.lines[1].includes('蘋果'), 'the words line is the pair that was played');
});

test('undercover 換題: random play that swaps (the fuzzer asks for it) — roles never move, every pair is new, views stay clean, games end', () => {
  let swaps = 0;
  for (const n of [4, 6, 9, 12]) {
    for (let seed = 1; seed <= 14; seed++) {
      const sim = new Sim(game, { n, seed: 9000 + n * 50 + seed, config: fuzzConfig(n, seed), banks });
      const roles = clone(sim.state.roles);
      let k = 0;
      sim.runRandom({
        maxSteps: 40000,
        onStep(s) {
          const st = s.state;
          assert.deepEqual(st.roles, roles, 'a swap never re-rolls a role');
          const keys = [st.pair, ...st.swapped].map(pairKeyOf);
          assert.equal(new Set(keys).size, keys.length, 'no pair twice in one game');
          assert.ok(st.swaps <= 3 && st.swaps === st.swapped.length);
          if (st.history.length) {
            assert.ok(s.players.every((p) => !s.legal(p.id).some((a) => a.type === 'swap')), 'no swap after the first vote');
            assert.deepEqual(E.hostActions(st), []);
          }
          // (the leak walker reads the config value guessWinner: 'blank' as a role, so those tables skip it)
          if (++k % 3 === 0 && st.cfg.guessWinner !== 'blank') checkViews(s);
        },
      });
      swaps += sim.state.swaps;
      assert.equal(sim.state.phase, 'over');
      if (sim.state.swaps) assert.ok(sim.result().lines.some((l) => l.startsWith(`中途換過 ${sim.state.swaps} 次題目`)));
    }
  }
  assert.ok(swaps > 30, `the fuzzer should swap: ${swaps}`);
});

test('undercover 📖 rules: 換題 is explained — two taps, nobody named, roles kept, from the first speaker, 3 per game, not after the first vote', () => {
  const body = rules.sections.find((s) => s.title === '換題')?.body ?? '';
  for (const bit of ['唔識呢個詞？換題', '㩒兩下', '唔會講係邊個', '有人唔識個詞，換咗新題目', '身份唔變', '第一個講嘅人', '最多換 3 次', '第一次投票開始之後就唔可以再換', '⋯']) {
    assert.ok(body.includes(bit), `${bit} in 「${body}」`);
  }
  assert.match(rules.sections.find((s) => s.title === '單機玩法').body, /換題/);
});

/** A seat's own phone (one seat, one phone): the UI with a plain api. `send` acts on the sim unless told otherwise. */
function mountOwnPhone(ui, comps, sim, pid, { send, confirm } = {}) {
  const root = new UEl('div');
  const log = { sent: [], toasts: [], sfx: [] };
  const handle = ui.mount(root, {
    me: pid, players: sim.players, isHost: false, meta, config: sim.state.cfg,
    send: (a) => { log.sent.push(a); return send ? send(a) : sim.act(pid, a); },
    now: () => sim.now, sfx: (n) => log.sfx.push(n), toast: (t) => log.toasts.push(t), components: comps,
    ...(confirm ? { confirm } : {}),
  });
  const show = () => handle.update(sim.view(pid), { focus: sim.focus(), paused: false });
  show();
  return { root, handle, log, show };
}

test('undercover ui 換題: a small two-tap control under your own word card; every phone flips to the new word with a notice', async () => {
  await withUndercoverUi(async (ui, comps) => {
    const sim = mk(6, { seed: 19, cfg: { preset: 'blank' } });
    rig(sim, 'CCCCUB', { starter: 'p1' });
    const swapBtn = (root) => uFind(root, (n) => n.tag === 'button' && n.cls.has('uc-swap-btn'))[0];
    const shownSwap = (root) => { const b = swapBtn(root); return !!b && uShown(b); };
    const a = mountOwnPhone(ui, comps, sim, 'p2');
    const u = mountOwnPhone(ui, comps, sim, 'p5');            // the undercover
    const w = mountOwnPhone(ui, comps, sim, 'p6');            // the white card
    // the deal: the same quiet control on every card — the white card's too (a missing one would be a tell)
    for (const m of [a, u, w]) {
      assert.ok(shownSwap(m.root), 'shown on the deal screen');
      assert.equal(swapBtn(m.root).textContent, '🔄 唔識呢個詞？換題');
      assert.ok(swapBtn(m.root).cls.has('btn-sm') && !swapBtn(m.root).cls.has('btn-primary'), 'small, not a big button');
    }
    assert.ok(!uWords(a.root).includes('新題目'), 'no notice before any swap');
    // the speaking: it sits with the card in 睇返我個詞, not on the speaking screen itself
    ready(sim);
    for (const m of [a, u, w]) m.show();
    assert.ok(!shownSwap(a.root), 'closed panel: no control');
    uClick(uFind(a.root, (n) => n.cls.has('uc-wordtoggle'))[0]);
    assert.ok(shownSwap(a.root), 'with the card in 睇返我個詞');
    // two taps: the first only arms
    uClick(swapBtn(a.root));
    assert.equal(sim.state.swaps, 0, 'one tap does nothing yet');
    assert.equal(swapBtn(a.root).textContent, '再㩒一次：換新題目？');
    uClick(swapBtn(a.root));
    assert.deepEqual(a.log.sent, [{ type: 'swap', at: 0 }]);
    assert.equal(sim.state.swaps, 1);
    assert.equal(phase(sim), 'deal');
    // every phone flips to the deal with the notice, the card unlocked for one hold, one sound for everybody
    for (const m of [a, u, w]) {
      m.show();
      const words = uWords(m.root);
      assert.ok(words.includes('🔄 新題目！再睇一次張牌') && words.includes('有人唔識個詞，換咗新題目'), words);
      const notice = uWords(uFind(m.root, (n) => n.cls.has('uc-swapped'))[0]);
      for (const p of sim.players) assert.ok(!notice.includes(p.name), `nobody is named as having asked: ${notice}`);
      const cover = uFind(m.root, (n) => n.cls.has('c-cover'))[0];
      assert.ok(cover && uShown(cover) && !cover.cls.has('locked'), 'the new word is one hold away');
      assert.ok(m.log.sfx.includes('deal'));
      assert.equal(swapBtn(m.root).textContent, '🔄 唔識呢個詞？換題', 'the control is back, unarmed');
    }
    // 記住喇 names the new word's swap count
    uClick(uFind(a.root, (n) => n.tag === 'button' && uShown(n) && n.textContent.includes('記住喇'))[0]);
    assert.deepEqual(a.log.sent.at(-1), { type: 'ready', at: 1 });
    // two more swaps (the host's): then 「用晒」 instead of the control, while round 1 lasts
    sim.host({ type: '@swap', at: 1 });
    sim.host({ type: '@swap', at: 2 });
    for (const m of [a, u, w]) m.show();
    assert.ok(!shownSwap(a.root));
    assert.ok(uWords(a.root).includes('今局換題次數用晒（最多 3 次）'));
    // after the first vote opens: neither
    toVote(sim);
    a.show();
    uClick(uFind(a.root, (n) => n.cls.has('uc-wordtoggle'))[0]);
    assert.ok(!uWords(a.root).includes('換題'), uWords(a.root));
    for (const m of [a, u, w]) m.handle.destroy();
  });
});

test('undercover ui 換題: a refused swap says so; a shared phone\'s table screen never offers it, a seat\'s screen does (the shell\'s confirm)', async () => {
  await withUndercoverUi(async (ui, comps) => {
    const sim = mk(5, { seed: 20 });
    rig(sim, 'CCCCU');
    const swapBtn = (root) => uFind(root, (n) => n.tag === 'button' && n.cls.has('uc-swap-btn'))[0];
    // the room said no (somebody else's swap got there first, the bank had nothing new, the game is paused): a toast
    const no = mountOwnPhone(ui, comps, sim, 'p1', { send: () => Promise.resolve(false) });
    uClick(swapBtn(no.root));
    uClick(swapBtn(no.root));
    assert.deepEqual(no.log.sent, [{ type: 'swap', at: 0 }]);
    assert.ok(swapBtn(no.root).disabled, 'no second request while the first is on its way');
    for (let i = 0; i < 5; i++) await Promise.resolve();
    assert.deepEqual(no.log.toasts, ['而家換唔到題目']);
    assert.equal(swapBtn(no.root).disabled, false, 'it can be asked again');
    no.handle.destroy();
    // armed, then somebody else's swap lands: the second tap is not a yes to swapping the NEW word as well
    const race = mk(5, { seed: 21 });
    rig(race, 'CCCCU');
    const late = mountOwnPhone(ui, comps, race, 'p2');
    uClick(swapBtn(late.root));
    assert.ok(race.host({ type: '@swap', at: 0 }));
    late.show();
    assert.equal(swapBtn(late.root).textContent, '🔄 唔識呢個詞？換題', 'disarmed when the swap landed');
    uClick(swapBtn(late.root));
    assert.deepEqual(late.log.sent, [], 'that tap only arms again');
    uClick(swapBtn(late.root));
    assert.deepEqual(late.log.sent, [{ type: 'swap', at: 1 }]);
    assert.equal(race.state.swaps, 2);
    late.handle.destroy();
    // the same with the shell's confirm, which keeps its own arm: a yes to an arm made on the old word is not sent
    const race2 = mk(5, { seed: 22 });
    rig(race2, 'CCCCU');
    let armed = false;
    const shellConfirm = () => { if (armed) { armed = false; return true; } armed = true; return false; };
    const sh = mountOwnPhone(ui, comps, race2, 'p4', { confirm: shellConfirm });
    uClick(swapBtn(sh.root));
    assert.ok(race2.host({ type: '@swap', at: 0 }));
    sh.show();
    uClick(swapBtn(sh.root));
    assert.deepEqual(sh.log.sent, [], 'not sent: the arm was made on the old word');
    assert.equal(race2.state.swaps, 1);
    uClick(swapBtn(sh.root));
    uClick(swapBtn(sh.root));
    assert.deepEqual(sh.log.sent, [{ type: 'swap', at: 1 }], 'two fresh taps do it');
    assert.equal(race2.state.swaps, 2);
    sh.handle.destroy();
    // one phone: the table screen (the phone in the middle) has no card, so no 換題; a seat's own screen has it,
    // armed through the shell's confirm (api.confirm)
    const t = mountUndercoverShared(ui, comps, sim, null);
    assert.ok(!uWords(t.root).includes('換題'), uWords(t.root));
    t.handle.destroy();
    const s = mountUndercoverShared(ui, comps, sim, 'p3');
    assert.ok(swapBtn(s.root) && uShown(swapBtn(s.root)));
    uClick(swapBtn(s.root));
    assert.deepEqual(s.log.confirms, ['換新題目？'], 'the first tap arms through the shell');
    assert.deepEqual(s.log.sent, []);
    uClick(swapBtn(s.root));
    assert.deepEqual(s.log.sent, [{ type: 'swap', at: 0 }]);
    s.handle.destroy();
  });
});

test('undercover 換題, one phone through the real play screen: 睇返我個詞 → 換題 (two taps) → every seat is handed the phone again for the new word', async () => {
  await withShell(async (dom) => {
    const { mount } = await import('../js/games/undercover/ui.js?v=1');
    const sim = mk(4, { seed: 472 });
    rig(sim, 'CCCU', { starter: 'p1' });
    const ph = await onePhoneShell(dom, sim, mount);
    const name = (pid) => sim.players.find((p) => p.id === pid).name;
    for (const pid of ['p1', 'p2', 'p3', 'p4']) {
      assert.equal(ph.gate(), 'private', `${pid}: ${ph.gateText()}`);
      await ph.tapGate();
      assert.ok(ph.button('唔識呢個詞？換題'), 'each seat\'s own card offers it');
      await ph.tapIn('記住喇');
    }
    assert.equal(phase(sim), 'speak');
    assert.equal(ph.gate(), 'table');
    await ph.tapGate();
    assert.ok(!ph.button('換題'), 'the table screen never offers it: only a seat\'s own card');
    await ph.tapIn(`${name('p1')} 講完喇`);
    assert.equal(sim.state.turn, 1);
    // 小美 (p3) does not know the word: 睇返我個詞 → her own card → 換題, two taps
    await ph.tapIn('睇返我個詞');
    await ph.tap(ph.sheetButton(name('p3')));
    await ph.tapGate();
    assert.equal(ph.st.activeSeat, 'p3');
    await ph.tapIn('唔識呢個詞？換題');
    assert.equal(sim.state.swaps, 0, 'the first tap only arms');
    await shWait(400);
    await ph.tapIn('換新題目');
    assert.equal(sim.state.swaps, 1);
    assert.equal(phase(sim), 'deal');
    // every seat gets its private gate again — the one holding the phone first, then round the table
    const order = [];
    for (let guard = 0; phase(sim) === 'deal' && guard < 8; guard++) {
      assert.equal(ph.gate(), 'private', ph.gateText());
      assert.ok(ph.gateText().includes('新題目，再睇詞語'), ph.gateText());
      await ph.tapGate();
      order.push(ph.st.activeSeat);
      assert.ok(ph.text().includes('新題目！再睇一次張牌'), ph.text());
      await ph.tapIn('記住喇');
    }
    assert.deepEqual(order, ['p3', 'p4', 'p1', 'p2']);
    assert.equal(phase(sim), 'speak');
    assert.equal(view(sim, null).speak.pid, 'p1', 'the describing starts again from the first speaker');
    assert.equal(ph.gate(), 'table', 'and the phone goes back to the middle');
    ph.destroy();
  });
});

test('undercover 換題 missed re-deal: a seat that never looked is told its word changed (marked absent through it, or the host skipped the deal)', () => {
  // marked absent through the new deal, then back: round 1 is already running
  const sim = mk(5, { seed: 21 });
  rig(sim, 'CCCCU');
  ready(sim);
  assert.ok(sim.act('p1', SWAP(0)));
  assert.ok(sim.host(ABSENT('p3')));
  for (const p of ['p1', 'p2', 'p4', 'p5']) sim.act(p, { type: 'ready', at: 1 });
  assert.equal(phase(sim), 'speak');
  assert.ok(sim.host(PRESENT('p3')));
  const v3 = sim.view('p3');
  assert.equal(v3.me.newWord, true);
  assert.equal(v3.me.word, sim.state.pair.civ, 'its card holds the new word');
  assert.ok(/新題目/.test(v3.hint), v3.hint);
  assert.equal(sim.view('p2').me.newWord, undefined, 'the seats that looked are not nagged');
  assert.equal(JSON.stringify(view(sim, null)).includes('newWord'), false, 'the table never learns who');
  assert.deepEqual(sim.focus(), { pids: ['p3'], step: 'deal:swap:1', label: '新題目，再睇詞語' }, 'a shared phone hands it to that seat');
  assert.ok(sim.legal('p3').some((a) => a.type === 'ready'));
  assert.equal(E.blocking(sim.state, 'p3'), false, 'the speaking is not held up for it');
  assert.ok(sim.act('p3', { type: 'ready', at: 1 }));
  assert.equal(phase(sim), 'speak', 'a late 記住喇 moves nothing');
  assert.equal(sim.view('p3').me.newWord, undefined);
  assert.equal(sim.focus(), null);

  // the host pressed 下一步 through the deal
  const sk = mk(5, { seed: 22 });
  rig(sk, 'CCCCU');
  ready(sk);
  assert.ok(sk.act('p1', SWAP(0)));
  sk.act('p1', { type: 'ready', at: 1 });
  assert.ok(sk.host({ type: ACT.NEXT }));
  if (phase(sk) === 'deal') assert.ok(sk.host({ type: ACT.NEXT }));
  assert.equal(phase(sk), 'speak');
  assert.equal(sk.view('p1').me.newWord, undefined);
  for (const p of ['p2', 'p3', 'p4', 'p5']) assert.equal(sk.view(p).me.newWord, true, p);
  for (const p of ['p2', 'p3', 'p4', 'p5']) sk.act(p, { type: 'ready', at: 1 });
  assert.equal(sk.focus(), null);

  // no swap: skipping the deal never raises the notice
  const plain = mk(5, { seed: 23 });
  rig(plain, 'CCCCU');
  assert.ok(plain.host({ type: ACT.NEXT }));
  if (phase(plain) === 'deal') plain.host({ type: ACT.NEXT });
  assert.equal(plain.view('p2').me.newWord, undefined);
});
