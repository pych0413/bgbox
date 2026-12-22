// ============================================================
// 真畫家 (true-artist) — PURE module: meta, rules, config, engine.
// No DOM, no Math.random, no Date. Flow, wording and scoring: docs/games/true-artist.md.
//
// Played like 瞎掰王 9upper (js/games/9upper): one 估嘅人 per round (rotating in seat order); among the others ONE
// 真畫家 knows the topic, every 假畫家 holds a DIFFERENT clue of it; everybody draws at the same time; the 估嘅人
// (who sees only the category) picks who the real painter is.
//
// Per round:  deal → draw → explain (optional) → guess → result   (then the next round, or `over`).
// Drawings never enter state: phone mode streams ink (DESIGN §15.10), each painter in their own cell of the
// round's one picture (grid.js); `inkEpoch` moves on with every deal. Paper mode: no ink at all.
// Host tools: 呢輪作廢 (@void-round) redeals, or hands the 估嘅人 seat on when the 估嘅人 is the stuck seat;
// 💤 (@absent / @present) stops waiting on a seat; 「＋30 秒」 (hostActions) while the drawing clock runs.
// ============================================================

import { HOST, ACT, rint, shuffle, sample, seatOrder } from '../../core/engine-kit.js?v=20261222200537';
import * as S from './script.js?v=20261222200537';

// ---------- constants ----------

const ABSENT = ACT.ABSENT ?? '@absent';
const PRESENT = ACT.PRESENT ?? '@present';
const VOID = ACT.VOID_ROUND ?? '@void-round';
const MORE = '@more-time';             // host action 「＋30 秒」 (hostActions; only the host can send an @ type)
const MORE_MS = 30000;
const MAX_LEFT_MS = 5 * 60000;          // 「＋30 秒」 stops once five minutes are left on the clock
const MIN_PRESENT = 3;                  // a 估嘅人 and two painters (one real, one fake): fewer and 💤 is refused
const CLUES_PER_TOPIC = 8;              // the bank's shape; a topic with fewer usable clues than fakes is never dealt
// voidRound kinds that keep the 估嘅人 and deal again (fresh topic, roles, clues); the others hand the seat on
const REDEALS = ['redeal', 'away'];
const DRAW_MODES = ['phone', 'paper'];
// Who decides the order of the one-line explanations (mirrors 9upper's 發言次序):
//   system 系統派 — a fresh random order every round, drawn independently of who the 真畫家 is
//   judge  估嘅人揀 — the 估嘅人 calls painters by name, in any order
//   free   自己決定 — the table sorts it out; the app only ticks people off
const SPEAK_ORDERS = ['system', 'judge', 'free'];
export const DRAW_SECS = [0, 30, 45, 60, 90, 120];   // the choices offered; any whole number 30–120 (or 0) is valid
const LAPS = [1, 3];
const BOOLS = ['explain', 'showCategory', 'guesserSeesTopic', 'passPhone'];

// Only used when the bank cannot be loaded at all (offline first run, empty bank), so a round never dies.
const FALLBACK_TOPICS = [
  { w: '長頸鹿', cat: '動物', level: 1,
    clues: ['頸好長', '身上有啡色斑', '住喺非洲草原', '食樹頂啲葉', '頭頂有兩隻短角', '四隻腳好高', '條脷係紫色', '企喺度瞓覺'] },
  { w: '雨傘', cat: '日用品', level: 1,
    clues: ['落雨用', '開開合合', '有柄', '遮太陽都得', '濕咗要晾乾', '成日唔見', '彎彎嘅手把', '骨架'] },
  { w: '火山', cat: '自然', level: 2,
    clues: ['好高', '會爆', '岩漿', '冒煙', '紅色嘅熱', '山頂有個口', '地底', '周圍落滿灰'] },
];

// ---------- meta ----------

export const meta = {
  id: 'true-artist',
  name: '真畫家',
  emoji: '🖼️',
  accent: '#38bdf8',
  players: [4, 10],
  minutes: [15, 30],
  narration: 'optional',
  paperMode: true,
  singleDevice: 'full',
  banks: ['true-artist'],
  css: true,
  blurb: '得一個真畫家知道畫乜，其他人靠一條線索扮 — 邊個先係真？',
};

// ---------- rules text ----------

export const rules = {
  quick: [
    '每輪一個人做估嘅人；其他人得一個係真畫家，其餘係假畫家。',
    '大家都知類別；真畫家知題目，每個假畫家各有一條唔同嘅線索。',
    '全部畫家同一時間畫，夠鐘就亮畫。',
    '每人用一句講吓自己畫咗乜（可以喺設定熄咗佢）。',
    '揀中真畫家：估嘅人同真畫家得分；揀錯：被揀中嘅假畫家得分。',
    '輪流做估嘅人，最後最高分贏。',
  ],
  roles: [
    { id: 'guesser', name: '估嘅人', emoji: '🔍', team: 'neutral',
      text: '做乜：你唔知題目，淨係知類別。睇晒啲畫、聽晒大家講，揀邊個先係真畫家。'
        + '點贏：揀中真畫家，你同佢各得題目分（⭐ 數）。' },
    { id: 'real', name: '真畫家', emoji: '🖼️', team: 'good',
      text: '做乜：每輪得一個，你知道真正題目。照住題目畫，畫到估嘅人認得出你。'
        + '點贏：估嘅人揀中你，你同佢各得題目分。' },
    { id: 'fake', name: '假畫家', emoji: '🎭', team: 'bad',
      text: '做乜：你唔知題目，得一條線索（每個假畫家都唔同）。靠線索估個題目，扮真畫家咁畫。'
        + '點贏：估嘅人揀錯咗你，淨係你得題目分。' },
  ],
  sections: [
    { title: '玩法流程', body:
      '1. 估嘅人係公開嘅，每輪順住座位傳落去。其他人之中，手機隨機揀一個做真畫家，其餘全部係假畫家。\n'
      + '2. 睇卡：真畫家見到題目；每個假畫家見到一條線索（每人唔同，都係題目嘅一部分）；估嘅人淨係見到類別。類別大家都見到（設定可以熄）。\n'
      + '3. 畫：全部畫家同一時間畫，預設 60 秒。手機畫板就喺自己部電話畫；紙筆就用真紙真筆。\n'
      + '4. 亮畫：手機畫板會將每個人嘅畫排晒出嚟（㩒一幅睇大啲）；紙筆就大家一齊亮出張紙。\n'
      + '5. 講一句：每個畫家用一句講吓自己畫咗乜（設定可以熄）。次序可以係系統派、估嘅人揀，或者自己決定。\n'
      + '6. 估嘅人揀邊個係真畫家，揭曉題目、真畫家同每個假畫家嘅線索，計分，下一位做估嘅人。' },
    { title: '計分', body:
      '每個人由 0 分開始。題目有 1 至 3 粒星，D＝星數。\n'
      + '・揀中真畫家：估嘅人 +D，真畫家 +D。\n'
      + '・揀錯（揀咗假畫家）：被揀中嗰個假畫家 +D，估嘅人同真畫家冇分。\n'
      + '・預設每人做 1 次估嘅人（設定可以改 1–3 次）。玩完最高分贏，同分就一齊贏。' },
    { title: '用一部手機玩', body:
      '一部手機一定用紙筆畫。睇卡嗰陣部手機由估嘅人左手邊開始逐個傳，每人㩒住張卡睇，睇完㩒「睇好喇」再交俾下一位。\n'
      + '之後部手機擺返枱中間計時，大家一齊畫；畫完任何一個人㩒「全部畫好」。\n'
      + '講一句同揀人嗰陣，部手機交俾估嘅人（大家都睇到），揭曉嗰陣擺返中間一齊睇。' },
    { title: '有人唔喺度', body:
      '房主可以：\n'
      + '・🗑️ 呢輪作廢：唔計分，重新派題目同身份。如果卡喺估嘅人度（揀人），就換下一位做估嘅人，佢今個圈最尾先做。\n'
      + '・💤 唔喺度：唔再等佢。佢係估嘅人就換人做；睇卡嗰陣有畫家唔喺度，就重新派過（唔理佢係咩身份）；畫緊或者講緊就唔等佢，佢張畫照計。返嚟再㩒一下就得。\n'
      + '・＋30 秒：畫畫時間唔夠，房主可以加時。' },
    { title: '小貼士', body:
      '・真畫家：畫出題目最有特色嘅地方，但唔使畫得太盡。\n'
      + '・假畫家：由線索估個題目，大膽畫埋其他部分；講嗰句要似知道答案。\n'
      + '・估嘅人：搵晒啲畫嘅共通點，邊幅包得最齊，就最似真畫家。\n'
      + '・睇卡嗰陣唔好露出表情。' },
  ],
};

// ---------- config ----------

const DEFAULTS = Object.freeze({
  laps: 1, drawMode: 'phone', drawSecs: 60, explain: true, speakOrder: 'system',
  showCategory: true, guesserSeesTopic: false,
  // hidden (no field): one phone holds every seat — set by config.defaults from env.singleDevice (DESIGN §7.1 #3)
  passPhone: false,
});

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

function asInt(v) {
  const x = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof x === 'number' && Number.isInteger(x) ? x : NaN;
}

const secsOk = (v) => { const x = asInt(v); return x === 0 || (x >= 30 && x <= 120); };

function keyOk(key, v) {
  switch (key) {
    case 'laps': { const x = asInt(v); return x >= LAPS[0] && x <= LAPS[1]; }
    case 'drawSecs': return secsOk(v);
    case 'drawMode': return DRAW_MODES.includes(String(v));
    case 'speakOrder': return SPEAK_ORDERS.includes(String(v));
    default: return BOOLS.includes(key) && typeof v === 'boolean';
  }
}

/** Fill gaps and coerce (the shell's <select> hands back strings). Never throws. */
function clean(cfg) {
  const c = isObj(cfg) ? cfg : {};
  const out = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    if (!(key in c) || !keyOk(key, c[key])) continue;
    out[key] = key === 'laps' || key === 'drawSecs' ? asInt(c[key]) : key === 'drawMode' || key === 'speakOrder' ? String(c[key]) : c[key];
  }
  return out;
}

/** What the engine plays: one phone always draws on paper. */
function norm(cfg) {
  const out = clean(cfg);
  if (out.passPhone) out.drawMode = 'paper';
  return out;
}

const totalRoundsFor = (cfg, n) => n * cfg.laps;

function headcountLine(n) {
  const why = n === 4 ? '人少，三幅畫揀一幅，要睇得好仔細'
    : n <= 6 ? '最啱玩嘅人數'
      : '好熱鬧，假畫家多，估嘅人最難揀';
  return `${n} 人：1 估嘅人 + 1 真畫家 + ${n - 2} 個假畫家 — ${why}`;
}

const SECS_LABEL = (s) => (s ? `${s} 秒` : '唔限時');
const ORDER_LABEL = { system: '系統派（每輪隨機）', judge: '估嘅人揀', free: '自己決定（大家自己傾）' };
const ORDER_SUMMARY = { system: '講一句：系統隨機派次序', judge: '講一句：估嘅人揀次序', free: '講一句：自己決定次序' };
const ONE_PHONE_PAPER = '一部手機玩要用紙筆畫：大家一齊畫，部手機淨係計時。';

function orderHelp(mode) {
  switch (mode) {
    case 'judge': return '估嘅人㩒名叫人講，次序由佢話事。';
    case 'free': return '大家自己傾邊個先講；講完㩒「我講完」，或者估嘅人㩒佢個名。';
    default: return '電話每輪隨機派人（同邊個係真畫家冇關）；講完㩒「我講完」。';
  }
}

export const config = {
  defaults(n, prev, env) {
    const out = clean(prev);
    if (env && env.singleDevice) {
      out.passPhone = true;
      out.drawMode = 'paper';
    } else if (env && env.singleDevice === false && out.passPhone) {
      // phones of their own again: the one-phone paper was forced, not chosen
      out.passPhone = false;
      out.drawMode = DEFAULTS.drawMode;
    }
    return out;
  },

  validate(cfg, n, env) {
    const warnings = [];
    if (!Number.isInteger(n) || n < meta.players[0] || n > meta.players[1]) {
      return { ok: false, message: `真畫家要 ${meta.players[0]}–${meta.players[1]} 個人玩。`, warnings };
    }
    const c = isObj(cfg) ? cfg : {};
    const label = {
      laps: '做估嘅人次數', drawMode: '畫法', drawSecs: '畫畫時間', explain: '講一句', speakOrder: '講嘢次序',
      showCategory: '顯示類別', guesserSeesTopic: '估嘅人知題目', passPhone: '一部手機',
    };
    for (const key of Object.keys(DEFAULTS)) {
      if (key in c && !keyOk(key, c[key])) return { ok: false, message: `「${label[key]}」設定唔啱。`, warnings };
    }
    const m = clean(c);
    if (env && env.singleDevice && m.drawMode === 'phone') return { ok: false, message: ONE_PHONE_PAPER, warnings };
    if (m.guesserSeesTopic) warnings.push('估嘅人都知道題目：易玩好多，適合第一次玩。');
    if (!m.showCategory) warnings.push('冇類別：假畫家淨係靠一條線索，會好難扮。');
    if (m.drawMode === 'phone' && n >= 9) warnings.push(`${n - 1} 個人一齊用手機畫，每人嘅畫會細啲；畫得太仔細，畫板會滿。`);
    if (totalRoundsFor(m, n) > 20) warnings.push(`一共 ${totalRoundsFor(m, n)} 輪，會玩好耐。`);
    return { ok: true, message: '', warnings };
  },

  fields(cfg, n) {
    const m = norm(cfg);
    const out = [
      { key: 'laps', label: '每人做幾次估嘅人', type: 'int', min: LAPS[0], max: LAPS[1],
        help: `${n} 人共 ${totalRoundsFor(m, n)} 輪。` },
    ];
    if (!m.passPhone) {
      out.push({ key: 'drawMode', label: '畫法', type: 'select',
        options: [{ value: 'phone', label: '📱 手機畫板' }, { value: 'paper', label: '📝 實體紙筆' }],
        help: m.drawMode === 'phone' ? '每人喺自己部電話畫，亮畫嗰陣每部電話都見到晒。' : '大家用真紙真筆畫，手機負責派卡、計時同計分。' });
    }
    out.push(
      { key: 'drawSecs', label: '畫畫時間', type: 'select',
        options: DRAW_SECS.map((s) => ({ value: String(s), label: SECS_LABEL(s) })),
        help: m.drawSecs ? '夠鐘自動亮畫；房主可以㩒「＋30 秒」。' : '唔限時：全部畫家㩒「畫好喇」先亮畫。' },
      { key: 'explain', label: '亮畫之後每人講一句', type: 'bool', help: '每個畫家用一句講吓自己畫咗乜。' },
    );
    if (m.explain) {
      out.push({ key: 'speakOrder', label: '講嘢次序', type: 'select', help: orderHelp(m.speakOrder),
        options: SPEAK_ORDERS.map((id) => ({ value: id, label: ORDER_LABEL[id] })) });
    }
    out.push(
      { key: 'showCategory', label: '大家都見到類別', type: 'bool', help: '包括估嘅人。熄咗會難好多。' },
      { key: 'guesserSeesTopic', label: '估嘅人都知道題目', type: 'bool', help: '易玩版：估嘅人知道答案，淨係要搵邊個係真。' },
    );
    return out;
  },

  summary(cfg, n) {
    const m = norm(cfg);
    const lines = [headcountLine(n), `共 ${totalRoundsFor(m, n)} 輪（每人做 ${m.laps} 次估嘅人）`];
    lines.push(m.passPhone ? '一部手機：用紙筆畫' : m.drawMode === 'phone' ? '📱 手機畫板' : '📝 實體紙筆');
    lines.push(m.drawSecs ? `畫畫時間 ${m.drawSecs} 秒` : '畫畫唔限時');
    lines.push(m.explain ? ORDER_SUMMARY[m.speakOrder] : '亮畫之後直接揀');
    if (!m.showCategory) lines.push('唔顯示類別');
    if (m.guesserSeesTopic) lines.push('估嘅人都知道題目');
    return lines;
  },
};

// ---------- engine helpers ----------

const nameOf = (s, pid) => s.players.find((p) => p.id === pid)?.name ?? '?';
const namer = (s) => (pid) => nameOf(s, pid);
const isAway = (s, pid) => (s.absent ?? []).includes(pid);
const presentOf = (s, list) => list.filter((p) => !isAway(s, p));
const drop = (list, pid) => { const i = list.indexOf(pid); if (i >= 0) list.splice(i, 1); };

/** Seats after `pid`, going round the table, excluding `pid`. */
function after(order, pid) {
  const i = order.indexOf(pid);
  return [...order.slice(i + 1), ...order.slice(0, i)];
}

const isLast = (s) => !s.judges.slice(s.roundNo).some((p) => !isAway(s, p));
const plannedTotal = (s) => s.roundNo + presentOf(s, s.judges.slice(s.roundNo)).length;

function clearTimer(s) {
  s.deadline = null;
  s.timerLabel = '';
}

/** A topic's clues the engine may deal: distinct non-empty strings that do not contain the topic. */
function cluesOf(e) {
  if (!e || !Array.isArray(e.clues)) return [];
  const out = [];
  for (const c of e.clues) {
    if (typeof c !== 'string') continue;
    const t = c.trim();
    if (!t || t.includes(e.w) || out.includes(t)) continue;
    out.push(t);
  }
  return out.slice(0, CLUES_PER_TOPIC);
}

const usable = (e, fakes) => !!e && typeof e.w === 'string' && e.w.trim() !== '' && cluesOf(e).length >= fakes;

/** core/bag.js throws if the bank was never loaded; a round must survive that. */
function safeDraw(bag, predicate) {
  if (!bag) return null;
  try { return bag.draw('true-artist', predicate); } catch { return null; }
}

/** The round's topic: from the bank (enough clues for every fake), else an emergency card. */
function drawTopic(ctx, fakes) {
  let e = safeDraw(ctx.bag, (x) => usable(x, fakes));
  if (!usable(e, fakes)) e = FALLBACK_TOPICS[rint(ctx.rng, FALLBACK_TOPICS.length)];
  return {
    w: e.w.trim(),
    cat: typeof e.cat === 'string' ? e.cat : '',
    level: [1, 2, 3].includes(e.level) ? e.level : 1,
    clues: cluesOf(e),
  };
}

/** Deal the round: who is real, and a distinct random clue for every fake. */
function deal(s, ctx) {
  const r = s.round;
  r.painters = presentOf(s, after(s.order, r.guesser));          // a seat that is away gets no card
  r.real = r.painters[rint(ctx.rng, r.painters.length)];
  const fakes = r.painters.filter((p) => p !== r.real);
  r.topic = drawTopic(ctx, fakes.length);
  const dealt = sample(ctx.rng, r.topic.clues, fakes.length);     // never more fakes than clues (drawTopic)
  r.clues = Object.fromEntries(fakes.map((p, i) => [p, dealt[i]]));
  r.acks = [];
  r.done = [];
  s.dealNo = (s.dealNo ?? 0) + 1;
  if (s.cfg.drawMode === 'phone' && s.dealNo > 1) s.inkEpoch += 1;  // a fresh picture; the session clears the old ink
  s.phase = 'deal';
  clearTimer(s);
}

function startRound(s, ctx, redo = null) {
  s.roundNo += 1;
  const guesser = s.judges[s.roundNo - 1];
  const voids = (s.voids ?? []).length;
  s.round = {
    // `key` tells a redeal under the same round number apart (cue ids, the UI's per-round memory)
    n: s.roundNo, key: voids ? `${s.roundNo}v${voids}` : String(s.roundNo), guesser,
    painters: [], real: null, topic: null, clues: {}, acks: [], done: [],
    queue: [], spoken: [], speaker: null, turnNo: 0, pick: null, result: null,
    redo,   // public: what happened to the deal this one replaces (呢輪作廢 / 💤), or null
  };
  deal(s, ctx);
}

function nextRound(s, ctx, redo = null) {
  dropAwayTurns(s);
  if (s.roundNo >= s.judges.length) {
    s.phase = 'over';
    clearTimer(s);
    return;
  }
  startRound(s, ctx, redo);
}

/** Everybody in the round who still has to tap 睇好喇 (present seats only). */
const lookers = (s) => presentOf(s, [s.round.guesser, ...s.round.painters]);
const allLooked = (s) => lookers(s).every((p) => s.round.acks.includes(p));

function startDraw(s, ctx) {
  s.phase = 'draw';
  s.round.done = [];
  if (s.cfg.drawSecs > 0) {
    s.deadline = ctx.now + s.cfg.drawSecs * 1000;
    s.timerLabel = '畫畫時間';
  } else clearTimer(s);
}

const drawingNow = (s) => presentOf(s, s.round.painters).filter((p) => !s.round.done.includes(p));

function endDraw(s, ctx) {
  clearTimer(s);
  if (s.cfg.explain) startExplain(s, ctx);
  else startGuess(s);
}

/**
 * The speaking queue (every painter): system — a fully random order, drawn independently of the 真畫家, so the
 * position says nothing; judge / free — seat order (only the order of the list on screen).
 */
function startExplain(s, ctx) {
  const r = s.round;
  s.phase = 'explain';
  r.queue = s.cfg.speakOrder === 'system' ? shuffle(ctx.rng, r.painters) : r.painters.slice();
  r.spoken = r.painters.filter((p) => isAway(s, p));   // nobody waits for a seat that is away
  r.turnNo = 0;
  r.speaker = s.cfg.speakOrder === 'system' ? nextUp(s) : null;
  if (s.cfg.speakOrder === 'system' && !r.speaker) startGuess(s);
}

/** 系統派: the next one in the queue who has not spoken (never a seat that is away). */
function nextUp(s, except = null) {
  const r = s.round;
  return r.queue.find((p) => p !== except && !r.spoken.includes(p) && !isAway(s, p)) ?? null;
}

/** A turn is over (`who` spoke, or was skipped). Everybody has had theirs → the guess. */
function endTurn(s, who) {
  const r = s.round;
  r.turnNo += 1;
  if (who && !r.spoken.includes(who)) r.spoken.push(who);
  if (s.cfg.speakOrder === 'system') r.speaker = nextUp(s);
  else if (r.speaker === who) r.speaker = null;
  if (!r.painters.some((p) => !r.spoken.includes(p) && !isAway(s, p))) startGuess(s);
}

function startGuess(s) {
  s.phase = 'guess';
  s.round.speaker = null;
  clearTimer(s);
}

// ---------- 呢輪作廢 and 💤 唔喺度 (decision D4) ----------

function removeSlot(s, i) {
  s.judges.splice(i, 1);
  s.judgeLaps.splice(i, 1);
  s.totalRounds = s.judges.length;
}

/** A seat that is away when its turn as 估嘅人 comes up loses that turn (the results say so). */
function dropAwayTurns(s) {
  while (s.roundNo < s.judges.length && isAway(s, s.judges[s.roundNo])) {
    s.voids.push({ n: s.roundNo + 1, guesser: s.judges[s.roundNo], topic: null, how: 'skip' });
    removeSlot(s, s.roundNo);
  }
}

/** The stuck 估嘅人's turn moves to the end of this lap, once (as 9upper). Returns whether it was kept. */
function deferSlot(s, i) {
  const pid = s.judges[i];
  const lap = s.judgeLaps[i];
  let end = i;
  while (end + 1 < s.judges.length && s.judgeLaps[end + 1] === lap) end += 1;
  if (end === i || s.moved[pid] === lap) return false;
  s.judges.splice(i, 1);
  s.judgeLaps.splice(i, 1);
  s.judges.splice(end, 0, pid);
  s.judgeLaps.splice(end, 0, lap);
  s.moved[pid] = lap;
  return true;
}

/**
 * 呢輪作廢 (ACT.VOID_ROUND), and the 💤 cases that throw a round away. No score, no stats; the topic is not dealt
 * again (the bag already used it). `how`:
 *   'redeal' — same 估嘅人: a fresh topic, fresh roles and clues (a phone died, a mix-up)
 *   'stuck'  — the 估嘅人 is the stuck seat: the seat moves on, their turn goes to the end of this lap (once)
 *   'absent' — the 估嘅人 is away: the seat moves on and their turn is dropped
 *   'away'   — a painter marked 💤 while the cards were out (`pid`): same 估嘅人, dealt again without them —
 *              whoever they were, so it never tells the table whether they held the topic
 * A scored round (result) or a finished game is left alone.
 */
function voidRound(s, ctx, how, pid = null) {
  const r = s.round;
  if (!r || s.phase === 'result' || s.phase === 'over') return s;
  const entry = { n: r.n, guesser: r.guesser, topic: r.topic?.w ?? null, how };
  if (pid) entry.pid = pid;
  if (!REDEALS.includes(how)) {
    entry.kept = how === 'stuck' && deferSlot(s, s.roundNo - 1);
    if (!entry.kept) removeSlot(s, s.roundNo - 1);
  }
  s.voids.push(entry);
  s.roundNo -= 1;
  nextRound(s, ctx, { how, guesser: r.guesser, kept: !!entry.kept, ...(pid ? { pid } : {}) });
  return s;
}

/** Which kind of void? The host may name the stuck seat; otherwise the 估嘅人 is stuck only in the guess. */
function voidHow(s, a) {
  const stuck = typeof a.pid === 'string' && s.order.includes(a.pid) ? a.pid === s.round.guesser : s.phase === 'guess';
  return stuck ? 'stuck' : 'redeal';
}

/**
 * 💤 (@absent) and back (@present), host only, public. Refused (state unchanged) if fewer than MIN_PRESENT seats
 * would be left.   The 估嘅人 → the round is void and the seat moves on.   A painter: while the cards are out
 * (deal) the round is dealt again without them, whoever they were; drawing → nobody waits for their 畫好喇 (their
 * drawing stands); explaining → their turn is passed; guess / result → their card stands (they can still be picked).
 * From the next deal on: no card, no turn as 估嘅人.
 */
function setAway(s, ctx, pid, away) {
  if (typeof pid !== 'string' || !s.order.includes(pid) || away === isAway(s, pid) || s.phase === 'over') return s;
  s.absent ??= [];
  if (!away) { drop(s.absent, pid); return s; }
  if (s.order.length - s.absent.length - 1 < MIN_PRESENT) return s;
  s.absent.push(pid);
  const r = s.round;
  if (pid === r.guesser) {
    if (s.phase !== 'result') voidRound(s, ctx, 'absent');
    return s;
  }
  if (!r.painters.includes(pid)) return s;
  switch (s.phase) {
    case 'deal': voidRound(s, ctx, 'away', pid); break;
    case 'draw': if (!drawingNow(s).length) endDraw(s, ctx); break;
    case 'explain':
      // the speaker's turn ends; anybody else is just passed over (the turn number stays, so a 我講完 in flight counts)
      if (r.speaker === pid) endTurn(s, pid);
      else if (!r.spoken.includes(pid)) {
        r.spoken.push(pid);
        if (!r.painters.some((p) => !r.spoken.includes(p) && !isAway(s, p))) startGuess(s);
      }
      break;
    default: break;
  }
  return s;
}

// ---------- scoring ----------

/** Settle the round: D = the topic's stars. Hit → 估嘅人 +D and 真畫家 +D; miss → the picked 假畫家 +D. */
function resolve(s, target) {
  const r = s.round;
  const d = r.topic.level;
  const correct = target === r.real;
  const parts = correct
    ? [{ pid: r.guesser, why: 'guessHit', pts: d }, { pid: r.real, why: 'realHit', pts: d }]
    : [{ pid: target, why: 'fool', pts: d }];
  const changes = [];
  for (const p of parts) {
    s.scores[p.pid] += p.pts;
    changes.push({ pid: p.pid, delta: p.pts });
  }
  const st = s.stats;
  st[r.guesser].guessed += 1;
  st[r.real].real += 1;
  if (correct) { st[r.guesser].hit += 1; st[r.real].found += 1; } else st[target].fooled += 1;

  const rv = {
    guesser: r.guesser, real: r.real, pick: target, correct, d,
    topic: r.topic.w, cat: r.topic.cat, level: r.topic.level,
    // every fake's clue, in seat order (all cards face up)
    clues: r.painters.filter((p) => p !== r.real).map((pid) => ({ pid, clue: r.clues[pid] })),
    changes,
  };
  rv.lines = S.resultLines(rv, namer(s));
  r.pick = target;
  r.result = rv;
  s.history.push({
    n: r.n, guesser: r.guesser, real: r.real, pick: target, correct, d, topic: rv.topic, cat: rv.cat,
    clues: rv.clues.map((c) => ({ ...c })), changes: changes.map((c) => ({ ...c })), parts: parts.map((p) => ({ ...p })),
  });
  s.phase = 'result';
  clearTimer(s);
}

// ---------- cues ----------

function rawCue(s) {
  const r = s.round;
  if (!r) return null;
  const nm = namer(s);
  const k0 = r.key;
  const paper = s.cfg.drawMode === 'paper';
  const pass = !!s.cfg.passPhone;
  switch (s.phase) {
    case 'deal':
      return { id: `r${k0}:deal`, minMs: 3000,
        text: S.cueDeal({ n: r.n, guesser: nm(r.guesser), pass, category: s.cfg.showCategory ? r.topic.cat : '',
          redo: S.redoSpoken(r.redo, nm, r.guesser, plannedTotal(s)) }) };
    case 'draw':
      return { id: `r${k0}:draw`, minMs: 2000, text: S.cueDraw({ secs: s.cfg.drawSecs, paper }) };
    case 'explain': {
      if (s.cfg.speakOrder === 'system' && r.turnNo > 0 && r.speaker) {
        return { id: `r${k0}:explain:${r.turnNo}`, minMs: 1200, text: S.cueNextSpeaker({ name: nm(r.speaker), last: !nextUp(s, r.speaker) }) };
      }
      const first = s.cfg.speakOrder === 'system' ? r.queue.find((p) => !isAway(s, p)) ?? r.queue[0] : null;
      return { id: `r${k0}:explain`, minMs: 2500,
        text: S.cueExplain({ mode: s.cfg.speakOrder, first: first ? nm(first) : '', guesser: nm(r.guesser), paper }) };
    }
    case 'guess':
      return { id: `r${k0}:guess`, minMs: 2500, text: S.cueGuess({ guesser: nm(r.guesser), shown: !s.cfg.explain, paper }) };
    case 'result':
      return { id: `r${k0}:result`, minMs: 4000, text: S.cueResult(r.result, nm) };
    default:
      return null;
  }
}

// ---------- actions ----------

function skipStep(s, ctx) {
  const r = s.round;
  switch (s.phase) {
    case 'deal': startDraw(s, ctx); break;               // the host moved on: whoever has not looked has to now
    case 'draw': endDraw(s, ctx); break;
    case 'explain':
      if (s.cfg.speakOrder === 'system' && r.speaker) endTurn(s, r.speaker);
      else startGuess(s);
      break;
    case 'result': nextRound(s, ctx); break;
    default: break;   // `guess` needs a real decision; use autoAct for a stalled 估嘅人
  }
  return s;
}

function hostAct(s, a, ctx) {
  if (a.type === ACT.CUE_DONE) {
    const c = rawCue(s);
    if (c && a.id === c.id) s.cueAck = c.id;
    return s;
  }
  if (a.type === ACT.NEXT) {
    const c = rawCue(s);
    if (c && c.id !== s.cueAck) { s.cueAck = c.id; return s; }   // 下一步 first means "I read it out"
    return skipStep(s, ctx);
  }
  if (a.type === VOID) return voidRound(s, ctx, voidHow(s, a));
  if (a.type === ABSENT) return setAway(s, ctx, a.pid, true);
  if (a.type === PRESENT) return setAway(s, ctx, a.pid, false);
  if (a.type === MORE) {
    if (s.phase === 'draw' && s.deadline != null && s.deadline - ctx.now < MAX_LEFT_MS) s.deadline += MORE_MS;
    return s;
  }
  return s;   // ACT.AUTO is resolved by the session through autoAct()
}

/** A whole-table tap (`table: true`, §7.1) counts for every seat in `seats`; a seat's own tap only for itself. */
const tappers = (a, pid) => (a.table === true && Array.isArray(a.seats) ? a.seats.filter((p) => typeof p === 'string') : [pid]);

function act(state, msg, ctx) {
  const s = state;
  const pid = msg?.pid;
  const a = msg?.action;
  if (!a || typeof a !== 'object' || typeof a.type !== 'string' || s.phase === 'over') return s;
  if (pid === HOST) return hostAct(s, a, ctx);
  if (typeof pid !== 'string' || !s.order.includes(pid) || isAway(s, pid)) return s;   // 💤: the host brings them back

  const r = s.round;
  const by = tappers(a, pid);
  const isGuesser = by.includes(r.guesser);
  const isPainter = (t) => typeof t === 'string' && r.painters.includes(t);

  switch (a.type) {
    case 'ready': {
      // 睇好喇: this seat has read its card (a table tap never reads anybody's card)
      if (s.phase !== 'deal' || a.table === true || !lookers(s).includes(pid) || r.acks.includes(pid)) return s;
      r.acks.push(pid);
      if (allLooked(s)) startDraw(s, ctx);
      return s;
    }
    case 'done': {
      if (s.phase === 'draw') {
        // 畫好喇: a painter's own, or a table tap for every painter of that phone (paper on a shared phone)
        const who = by.filter((p) => isPainter(p) && !isAway(s, p) && !r.done.includes(p));
        if (!who.length) return s;
        r.done.push(...who);
        if (!drawingNow(s).length) endDraw(s, ctx);
        return s;
      }
      if (s.phase !== 'explain') return s;
      const mode = s.cfg.speakOrder;
      if (mode === 'free') {
        // nobody is up: a painter ticks themselves off; the 估嘅人 may tick anybody off
        const own = a.target === undefined || a.target === pid;
        const who = isGuesser && isPainter(a.target) ? a.target : isPainter(pid) && a.table !== true && own ? pid : null;
        if (who && !r.spoken.includes(who) && !isAway(s, who)) endTurn(s, who);
        return s;
      }
      if (!r.speaker) return s;
      if (!isGuesser && !by.includes(r.speaker)) return s;
      // the UI sends the turn it saw, so the speaker's 我講完 and the 估嘅人's 下一位 tapped together end ONE turn
      if (typeof a.turn === 'number' && a.turn !== r.turnNo) return s;
      endTurn(s, r.speaker);
      return s;
    }
    case 'call':
      // 估嘅人揀: the 估嘅人 calls the next speaker (anybody who has not spoken, never a seat that is away)
      if (s.phase === 'explain' && s.cfg.speakOrder === 'judge' && isGuesser && isPainter(a.target)
        && a.target !== r.speaker && !r.spoken.includes(a.target) && !isAway(s, a.target)) {
        r.speaker = a.target;
        r.turnNo += 1;
      }
      return s;
    case 'stop':
      // the 估嘅人 ends the drawing early (the UI asks twice)
      if (s.phase === 'draw' && isGuesser) endDraw(s, ctx);
      return s;
    case 'decide':
      // the 估嘅人 has heard enough: straight to the pick
      if (s.phase === 'explain' && isGuesser) startGuess(s);
      return s;
    case 'pick':
      if (s.phase === 'guess' && pid === r.guesser && a.table !== true && isPainter(a.target)) resolve(s, a.target);
      return s;
    case 'next':
      // the 估嘅人 (or the table phone, for them) moves on; a 估嘅人 marked 💤 cannot, so then anybody may
      if (s.phase === 'result' && (isGuesser || isAway(s, r.guesser))) nextRound(s, ctx);
      return s;
    default:
      return s;
  }
}

// ---------- engine ----------

function setup({ players, config: cfg, rng, now, bag }) {
  const c = norm(cfg);
  const order = seatOrder(players);
  const n = order.length;
  const start = rint(rng, n);   // round 1: the first 估嘅人 is random, then round the table
  const judges = Array.from({ length: n * c.laps }, (_, i) => order[(start + i) % n]);
  const s = {
    game: 'true-artist', cfg: c,
    players: players.map((p) => ({ id: p.id, name: p.name, seat: p.seat, color: p.color })),
    order, phase: 'deal', deadline: null, timerLabel: '',
    totalRounds: judges.length, roundNo: 0, judges,
    judgeLaps: judges.map((_, i) => Math.floor(i / n)),
    moved: {}, voids: [], absent: [],
    inkEpoch: 1, dealNo: 0,
    scores: Object.fromEntries(order.map((id) => [id, 0])),
    stats: Object.fromEntries(order.map((id) => [id, { guessed: 0, hit: 0, real: 0, found: 0, fooled: 0 }])),
    history: [], cueAck: '', round: null,
  };
  startRound(s, { rng, now, bag });
  return s;
}

function advance(state, ctx) {
  const s = state;
  if (s.deadline == null) return s;
  if (typeof ctx?.now === 'number' && ctx.now < s.deadline) return s;
  if (s.phase === 'draw') endDraw(s, ctx);
  else clearTimer(s);
  return s;
}

/** Phone mode: every painter still drawing may ink (each in their own cell of the picture, grid.js). */
function canInk(state, pid) {
  const s = state;
  return s.phase === 'draw' && s.cfg.drawMode === 'phone' && typeof pid === 'string'
    && s.round.painters.includes(pid) && !s.round.done.includes(pid) && !isAway(s, pid);
}

/** The seat's own card: the same shape for every role (role, one main line, the category). */
function cardOf(s, seat) {
  const r = s.round;
  const cat = s.cfg.showCategory ? r.topic.cat : null;
  if (seat === r.guesser) {
    return { role: 'guesser', topic: s.cfg.guesserSeesTopic ? r.topic.w : null, clue: null, cat };
  }
  if (seat === r.real) return { role: 'real', topic: r.topic.w, clue: null, cat };
  return { role: 'fake', topic: null, clue: r.clues[seat] ?? null, cat };
}

function view(state, pid) {
  const s = state;
  const r = s.round;
  const seat = typeof pid === 'string' && s.order.includes(pid) ? pid : null;
  const inRound = seat !== null && (seat === r.guesser || r.painters.includes(seat));
  const done = s.phase === 'result' || s.phase === 'over';
  const total = s.phase === 'over' ? s.totalRounds : plannedTotal(s);

  const v = {
    me: seat,
    phase: s.phase,
    title: `第 ${r.n}/${total} 輪`,
    subtitle: `${nameOf(s, r.guesser)} 做估嘅人`,
    round: { n: r.n, total, key: String(r.key) },
    absent: (s.absent ?? []).slice(),                            // 💤 唔喺度 (public)
    redo: r.redo && s.phase === 'deal' ? { ...r.redo } : null,   // why this is a fresh deal
    guesser: r.guesser,
    painters: r.painters.slice(),                                // seat order: also the cell order of the picture
    scores: { ...s.scores },
    category: s.cfg.showCategory || done ? r.topic.cat : null,
    level: r.topic.level,
    drawMode: s.cfg.drawMode,
    drawSecs: s.cfg.drawSecs,
    explainOn: !!s.cfg.explain,
    speakOrder: s.cfg.speakOrder,
    passPhone: !!s.cfg.passPhone,
    last: isLast(s),
    rolesInPlay: [{ id: 'guesser', count: 1 }, { id: 'real', count: 1 }, { id: 'fake', count: Math.max(0, r.painters.length - 1) }],
    mine: null,
    roleId: null,
    result: null,
  };
  if (s.deadline != null) { v.deadline = s.deadline; v.timerLabel = s.timerLabel; }
  if (inRound) {
    v.mine = cardOf(s, seat);
    v.roleId = v.mine.role;
  }

  if (s.phase === 'deal') {
    const who = lookers(s);
    v.deal = { done: who.filter((p) => r.acks.includes(p)).length, total: who.length, mine: seat !== null && r.acks.includes(seat) };
  }
  if (s.phase === 'draw') {
    const painting = presentOf(s, r.painters);
    v.draw = {
      done: r.done.slice(), total: painting.length,
      mineDone: seat !== null && r.done.includes(seat),
      canDraw: seat !== null && canInk(s, seat),
    };
  }
  if (s.phase === 'explain') {
    v.turn = {
      pid: r.speaker, spoken: r.spoken.slice(), no: r.turnNo,
      queue: r.queue.slice(),
      next: s.cfg.speakOrder === 'system' ? nextUp(s, r.speaker) : null,
    };
  }
  if (done && r.result) {
    const rv = r.result;
    v.result = {
      guesser: rv.guesser, real: rv.real, pick: rv.pick, correct: rv.correct, d: rv.d,
      topic: rv.topic, cat: rv.cat, level: rv.level,
      clues: rv.clues.map((c) => ({ pid: c.pid, clue: c.clue })),
      changes: rv.changes.map((c) => ({ pid: c.pid, delta: c.delta })),
      lines: rv.lines.slice(),
    };
  }

  v.hint = S.hintFor({
    phase: s.phase,
    role: seat === null || !inRound ? 'table' : seat === r.guesser ? 'guesser' : 'painter',
    myRole: v.roleId,
    pass: !!s.cfg.passPhone,
    paper: s.cfg.drawMode === 'paper',
    timed: s.cfg.drawSecs > 0,
    acked: seat !== null && r.acks.includes(seat),
    drawn: seat !== null && r.done.includes(seat),
    speakOrder: s.cfg.speakOrder,
    speakingNow: seat !== null && s.phase === 'explain' && r.speaker === seat,
    spokenMe: seat !== null && s.phase === 'explain' && r.spoken.includes(seat),
    guesserName: nameOf(s, r.guesser),
    last: isLast(s),
  });
  return v;
}

function cue(state) {
  const c = rawCue(state);
  return c && c.id !== state.cueAck ? c : null;
}

/**
 * Who must hold the phone now (DESIGN §7.1). The deal is private: every seat of the round that has not looked,
 * one at a time on a shared phone. Drawing on paper calls nobody (the phone lies in the middle with the clock);
 * drawing on phones calls every painter still drawing. The 估嘅人's steps are public (`open`): the explanations,
 * the pick. With one phone the result calls nobody: the phone goes to the middle and the table reads it together.
 */
function focus(state) {
  const s = state;
  const r = s.round;
  const pass = !!s.cfg.passPhone;
  const guesserStep = (label) => (isAway(s, r.guesser) ? null : { pids: [r.guesser], open: true, label });
  switch (s.phase) {
    case 'deal': return { pids: lookers(s).filter((p) => !r.acks.includes(p)), label: '睇卡' };
    case 'draw': return s.cfg.drawMode === 'phone' ? { pids: drawingNow(s), label: '畫畫' } : null;
    case 'explain':
      // the 估嘅人 only holds the phone and runs the order: the label names who is really speaking (gate + seat chip, §7.1)
      return guesserStep(r.speaker ? `${nameOf(s, r.speaker)} 講緊` : s.cfg.speakOrder === 'free' ? '大家自己講緊' : '叫緊人講');
    case 'guess': return guesserStep('揀真畫家');
    case 'result': return pass ? null : guesserStep('揭曉');
    default: return null;
  }
}

/**
 * Is the table really waiting on this seat? (The room's stall check: 代佢做 / 💤.) A seat that has not looked at its
 * card; a painter still drawing when there is no clock; the speaker on the floor (系統派, phones of their own); the
 * 估嘅人 in the steps only they can move on. Never a seat marked 💤.
 */
function blocking(state, pid) {
  const s = state;
  const r = s.round;
  if (!r || s.phase === 'over' || typeof pid !== 'string' || isAway(s, pid)) return false;
  switch (s.phase) {
    case 'deal': return lookers(s).includes(pid) && !r.acks.includes(pid);
    case 'draw': return s.deadline == null && drawingNow(s).includes(pid);
    case 'explain':
      if (pid === r.guesser) return s.cfg.speakOrder === 'judge' && !r.speaker;
      return !s.cfg.passPhone && s.cfg.speakOrder === 'system' && pid === r.speaker;
    case 'guess': case 'result': return pid === r.guesser;
    default: return false;
  }
}

function canVoid(state) {
  const s = state;
  if (s.phase === 'result') return { ok: false, message: `呢輪已經計咗分，㩒「${isLast(s) ? '睇總結' : '下一輪'}」就得` };
  if (s.phase === 'over' || !s.round) return { ok: false, message: '遊戲已經完咗' };
  return { ok: true };
}

/** 「＋30 秒」 while the drawing clock runs. */
function hostActions(state) {
  const s = state;
  if (s.phase !== 'draw' || s.deadline == null) return [];
  return [{ label: '＋30 秒畫畫時間', action: { type: MORE } }];
}

function legalActions(state, pid) {
  const s = state;
  if (s.phase === 'over' || typeof pid !== 'string' || !s.order.includes(pid) || isAway(s, pid)) return [];
  const r = s.round;
  const isGuesser = pid === r.guesser;
  const out = [];
  switch (s.phase) {
    case 'deal':
      if (lookers(s).includes(pid) && !r.acks.includes(pid)) out.push({ type: 'ready' });
      break;
    case 'draw':
      if (r.painters.includes(pid) && !r.done.includes(pid)) out.push({ type: 'done' });
      if (isGuesser) out.push({ type: 'stop' });
      break;
    case 'explain': {
      const mode = s.cfg.speakOrder;
      if (mode === 'free') {
        if (isGuesser) for (const t of r.painters) if (!r.spoken.includes(t) && !isAway(s, t)) out.push({ type: 'done', target: t });
        if (!isGuesser && r.painters.includes(pid) && !r.spoken.includes(pid)) out.push({ type: 'done' });
      } else if (r.speaker && (isGuesser || pid === r.speaker)) out.push({ type: 'done', turn: r.turnNo });
      if (isGuesser) {
        out.push({ type: 'decide' });
        if (mode === 'judge') {
          for (const t of r.painters) if (t !== r.speaker && !r.spoken.includes(t) && !isAway(s, t)) out.push({ type: 'call', target: t });
        }
      }
      break;
    }
    case 'guess':
      if (isGuesser) for (const t of r.painters) out.push({ type: 'pick', target: t });
      break;
    case 'result':
      if (isGuesser || isAway(s, r.guesser)) out.push({ type: 'next' });
      break;
    default: break;
  }
  return out;
}

function autoAct(state, pid, ctx) {
  const s = state;
  if (s.phase === 'over' || !s.order.includes(pid) || isAway(s, pid)) return null;
  const r = s.round;
  const isGuesser = pid === r.guesser;
  const rnd = (n) => (ctx && ctx.rng ? rint(ctx.rng, n) : 0);
  switch (s.phase) {
    case 'deal': return lookers(s).includes(pid) && !r.acks.includes(pid) ? { type: 'ready' } : null;
    case 'draw':
      if (r.painters.includes(pid) && !r.done.includes(pid)) return { type: 'done' };
      return isGuesser ? { type: 'stop' } : null;
    case 'explain':
      if (isGuesser) return { type: 'decide' };
      if (s.cfg.speakOrder === 'free') return r.spoken.includes(pid) ? null : { type: 'done' };
      return pid === r.speaker ? { type: 'done', turn: r.turnNo } : null;
    case 'guess': return isGuesser ? { type: 'pick', target: r.painters[rnd(r.painters.length)] } : null;
    case 'result': return isGuesser ? { type: 'next' } : null;
    default: return null;
  }
}

function result(state) {
  const s = state;
  if (s.phase !== 'over') return null;
  const nm = namer(s);
  const top = Math.max(...s.order.map((id) => s.scores[id]));
  const winners = s.order.filter((id) => s.scores[id] === top);
  const lines = [];
  const ranked = s.order.slice().sort((a, b) => s.scores[b] - s.scores[a] || s.order.indexOf(a) - s.order.indexOf(b));
  for (const id of ranked) lines.push(S.scoreBreakdown(id, s.scores[id], s.history, nm, winners.includes(id)));

  const best = (key) => {
    const max = Math.max(...s.order.map((id) => s.stats[id][key]));
    return max > 0 ? { max, ids: s.order.filter((id) => s.stats[id][key] === max) } : null;
  };
  const fooled = best('fooled');
  if (fooled) lines.push(`🎭 最勁假畫家：${fooled.ids.map(nm).join('、')}（呃過估嘅人 ${fooled.max} 次）`);
  const hit = best('hit');
  if (hit) lines.push(`🔍 最準估嘅人：${hit.ids.map((id) => `${nm(id)}（估中 ${s.stats[id].hit}/${s.stats[id].guessed}）`).join('、')}`);
  const found = best('found');
  if (found) lines.push(`🖼️ 最易認嘅真畫家：${found.ids.map(nm).join('、')}（俾人認出 ${found.max} 次）`);

  for (const h of s.history) lines.push(...S.roundBlock(h, nm, s.totalRounds));
  for (const x of s.voids ?? []) lines.push(S.voidLine(x, nm));

  return { winners, summary: S.summaryLine(winners, top, nm), lines, points: { ...s.scores }, linesTitle: '分數點嚟' };
}

export const engine = {
  setup, act, advance, view, cue, focus, blocking, autoAct, legalActions, result, canVoid, canInk, hostActions,
};
