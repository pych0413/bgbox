// ============================================================
// 假畫家 (A Fake Artist Goes to New York) — PURE module: meta, rules, config, engine.
// No DOM, no Math.random, no Date. Flow and wording: docs/games/fake-artist.md.
// Rules source: docs/research/fake-artist.md ("## Verification" overrides the draft):
//   question master picks the theme (public) and the title (secret), the fake gets an X;
//   clockwise, one stroke per turn, two laps; everyone but the QM votes at once;
//   a caught fake gets exactly one guess; points-v1 (fake + QM +2, or every real artist +1),
//   first to 5 — or, like the current print, no points at all (each round is just won or lost).
//
// Per round:  [qm-input] → deal → [first] → draw → vote → tally → [revote → tally] →
//             [guess → [judge]] → result      (then the next round, or `over`)
// Host 「呢鋪唔計」 (@void-round, a phone died) discards the round in play and deals a fresh one.
// The tally (who voted for whom) stays 7 s (D12) and the result keeps it. The result moves on when every present
// seat of the round has tapped 睇完 (D3, 「睇完 3 / 5」), or on the host's 下一步.
// Absent seats (D4, host `{ type: '@absent', pid }`, back with '@present'): public (💤), never waited on — no
// 睇完喇, their drawing turns are skipped, they do not vote and cannot be voted for (they are not the fake), no
// 睇完. An absent FAKE (before it is caught) or question master voids the round, like 呢鋪唔計; a fake that leaves
// after being caught simply gives no answer (a wrong guess). Later rounds deal around them (never fake, never QM).
//
// Several fakes (`fakes` 1–3, the research's [HOUSE] two-fake variant, generalised): the real artists stay at least
// fakes + 2. Each fake only sees the ✕ (nobody learns who the other fakes are). Everyone still casts ONE vote; the
// `fakes` most-voted players are "exposed" (ties on the cut decided by `tieRule`), every exposed fake gets one
// guess (all at once), and a fake that is hidden or guessed right scores 1 (the QM 1 per such fake) while each fake
// that is exposed and wrong gives every real artist 1. The artists win the round only if every fake is exposed and
// every guess is wrong. One fake plays exactly as before (2 points, the same texts). docs/games/fake-artist.md §3.10.
//
// The shared drawing never enters state (DESIGN §15.10). In 📱 phone mode the UI sends
// { type: 'stroke', length } after its Canvas finished a stroke; in 📝 paper mode the
// drawer sends { type: 'done' } after drawing on the real paper.
// ============================================================

import { HOST, ACT, rint, seatOrder, tally, nextSeat } from '../../core/engine-kit.js?v=20261222200537';
import * as S from './script.js?v=20261222200537';

// D4 host actions (the literals, so this engine does not depend on engine-kit having them)
const ABSENT = ACT.ABSENT ?? '@absent';
const PRESENT = ACT.PRESENT ?? '@present';

// ---------- constants ----------

export const MIN_STROKE_LEN = 20;     // 0–1000 canvas units: a shorter stroke is an accidental tap (Canvas undoes it)
const STROKE_SLACK = 10;              // the engine only refuses a stroke shorter than this (the Canvas is the real gate)
export const TALLY_MS = 7000;         // who voted for whom stays this long before the next step (D12; the result keeps it)
const FAKE_PTS = 2;                   // fake artist and question master when the fake side wins (one fake)
const FAKE_PTS_MANY = 1;              // several fakes: each hidden / right fake, and the QM once per such fake
const ARTIST_PTS = 1;                 // every real artist when the artists win (several fakes: per fake that failed)
const THEME_MAX = 12;
const WORD_MAX = 16;
const MIN_ARTISTS = 3;
export const MAX_FAKES = 3;
const RANGES = { laps: [1, 3], target: [1, 15], rounds: [0, 20], turnSecs: [0, 60], fakes: [1, MAX_FAKES] };

/**
 * The most fakes `a` artists can hold: the real artists stay at least fakes + 2 (2 fakes from 6 artists, 3 from 8).
 * One fake is always allowed (3–5 artists play the one-fake game as they always did).
 */
export function maxFakes(a) {
  return Math.max(1, Math.min(MAX_FAKES, Math.floor((Number(a) - 2) / 2) || 0));
}
const fakePts = (n) => (n > 1 ? FAKE_PTS_MANY : FAKE_PTS);
const SCORING_MODES = ['points', 'none'];   // points-v1 (v1 print, first to target) · none-v2 (later prints: no points)
const DRAW_MODES = ['phone', 'paper'];
const QM_MODES = ['app', 'player'];
const TIE_RULES = ['must-guess', 'escape', 'revote'];
const GUESS_MODES = ['spoken', 'typed'];
const END_MODES = ['target', 'rounds'];
const FIRST_MODES = ['auto', 'random', 'qm'];
// U7 (one-phone playtest): 'ballot' = everyone picks on a phone, in secret (one phone: in turn, each behind a hand-over
// card); 'point' = 一齊指 — a 3-2-1 count, everybody points at once, one person enters who pointed at whom
const VOTE_MODES = ['ballot', 'point'];
export const COUNT_MS = 3000;         // 一齊指: 「三、二、一」 runs this long after the tap, then 「指！」
const LEVEL_IDS = [1, 2, 3];

// The categories of js/data/draw-words.js that make a drawable, concrete title. The bank also has charades-style
// categories (成語, 歇後語, 抽象, 電影場面, 動作) that nobody can draw one stroke at a time; they are left out.
// tests/fake-artist.test.mjs fails if the bank loses one of these or grows a category missing from both lists.
export const CATEGORIES = ['陸上動物', '海洋生物', '雀鳥', '昆蟲與細小生物', '恐龍與遠古生物', '寵物', '中式食物', '西式食物',
  '日本食物', '港式小食', '甜品', '水果', '蔬菜', '飲品', '屋企用品', '廚房用具', '浴室用品', '文具', '電器與科技', '玩具',
  '交通工具', '建築與地方', '世界地標', '太空', '天氣與大自然', '植物與花', '衣服與飾物', '身體與表情', '職業', '運動',
  '運動用品', '樂器', '香港地道', '日本', '新年', '中秋與端午', '聖誕節', '萬聖節', '童話與神話', '卡通與遊戲角色',
  '魔法與奇幻', '海灘與露營'];
export const EXCLUDED_CATEGORIES = ['動作', '成語', '歇後語與俗語', '抽象', '電影與故事場面'];

// Only used when the bank cannot be loaded at all (offline first run, empty bank), so a round never dies.
const FALLBACK_WORDS = [
  { w: '貓', alt: ['貓咪', '貓仔'], level: 1, cat: '寵物' }, { w: '狗', alt: ['狗仔', '小狗'], level: 1, cat: '寵物' },
  { w: '蘋果', alt: [], level: 1, cat: '水果' }, { w: '香蕉', alt: [], level: 1, cat: '水果' },
  { w: '雨傘', alt: ['遮'], level: 1, cat: '屋企用品' }, { w: '雪櫃', alt: ['冰箱'], level: 1, cat: '電器與科技' },
  { w: '巴士', alt: ['公共汽車', '大巴'], level: 1, cat: '交通工具' }, { w: '單車', alt: ['腳踏車', '自行車'], level: 1, cat: '交通工具' },
  { w: '大象', alt: ['象'], level: 1, cat: '陸上動物' }, { w: '長頸鹿', alt: [], level: 1, cat: '陸上動物' },
  { w: '吉他', alt: ['結他'], level: 1, cat: '樂器' }, { w: '太陽', alt: ['日頭'], level: 1, cat: '天氣與大自然' },
];

// ---------- pens: one distinct colour per seat on the cream sheet ----------
//
// A stroke's colour is how everybody knows who drew it, so two seats must never get look-alike pens.
// The lobby palette has near twins (two yellows, two blues, pinks, greens) and pale colours that vanish
// on the paper, so each seat gets one of these 12 pens instead — the free one closest to its lobby
// colour, in seat order. Every pen is ≥ 3.5:1 against the paper and ≥ 24 ΔE from every other pen
// (tests/fake-artist.test.mjs). 12 pens ≥ meta.players[1], so nobody ever shares one.

export const PENS = Object.freeze(['#d62828', '#e8590c', '#b07d00', '#5c940d', '#2b8a3e', '#0c8599',
  '#1c7ed6', '#3b3bc4', '#9c36b5', '#d6336c', '#8b4513', '#343a40']);

const HEX6 = /^#([0-9a-f]{6})$/i;

/** Same hue, deepened (lightness ≤ 0.42, saturation ≥ 0.65): what a pale lobby colour looks like as ink. */
export function penColor(hex) {
  const m = HEX6.exec(String(hex ?? '').trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let l = (max + min) / 2;
  let s = 0;
  let hue = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) hue = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue /= 6;
  }
  l = Math.min(l, 0.42);
  s = Math.max(s, 0.65);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t0) => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const to = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(hue + 1 / 3))}${to(f(hue))}${to(f(hue - 1 / 3))}`;
}

/** CIE L*a*b* of a #rrggbb colour (D65), or null. */
export function labOf(hex) {
  const m = HEX6.exec(String(hex ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047);
  const fy = f(r * 0.2126 + g * 0.7152 + b * 0.0722);
  const fz = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** ΔE76 between two #rrggbb colours (Infinity if either is not one). */
export function colorDistance(a, b) {
  const x = labOf(a);
  const y = labOf(b);
  return x && y ? Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) : Infinity;
}

/** Distance in the a*b* (hue + chroma) plane only: a pale lobby colour and a dark pen of the same hue are close. */
function hueDistance(a, b) {
  const x = labOf(a);
  const y = labOf(b);
  return x && y ? Math.hypot(x[1] - y[1], x[2] - y[2]) : Infinity;
}

/**
 * { pid: pen } for players in seat order. The closest (seat, pen) pair is matched first, then the next closest
 * among what is left, so a pen goes to the seat whose lobby colour it resembles most. Ties: seat order, then pen
 * order — every phone computes the same map.
 */
export function assignPens(players) {
  const seats = players.filter((p) => p && typeof p.id === 'string');
  const pairs = [];
  seats.forEach((p, i) => {
    PENS.forEach((pen, j) => pairs.push({ i, j, d: hueDistance(p.color, pen) }));
  });
  pairs.sort((a, b) => a.d - b.d || a.i - b.i || a.j - b.j);
  const out = {};
  const usedSeat = new Set();
  const usedPen = new Set();
  for (const { i, j } of pairs) {
    if (usedSeat.has(i) || usedPen.has(j)) continue;
    usedSeat.add(i);
    usedPen.add(j);
    out[seats[i].id] = PENS[j];
  }
  for (const p of seats) out[p.id] ??= penColor(p.color) ?? PENS[0];   // never: 12 pens ≥ meta.players[1]
  return out;
}

// ---------- meta ----------

export const meta = {
  id: 'fake-artist',
  name: '假畫家',
  emoji: '🎨',
  accent: '#f472b6',
  players: [3, 10],
  minutes: [15, 25],
  narration: 'optional',
  paperMode: true,
  singleDevice: 'full',
  banks: ['draw'],
  css: true,
  blurb: '大家輪流落一筆畫同一幅畫，但有個人唔知畫乜。',
};

// ---------- rules text ----------

export const rules = {
  quick: [
    '每局一個題目：真畫家知，假畫家淨係知主題。',
    '順時針輪流，每人畫一筆，一共畫兩圈。',
    '畫到令真畫家睇得明，但唔好太明顯。',
    '畫完一齊投票（或者一齊指），揪出邊個係假畫家。',
    '揪到假畫家，佢仲有一次機會估題目。',
    '假畫家贏 +2（有出題者，佢都 +2）；真畫家贏每人 +1。',
  ],
  roles: [
    { id: 'artist', name: '真畫家', emoji: '🎨', team: 'good', teamLabel: '真畫家',
      text: '知道主題同題目。輪到你就一筆過畫一筆，畫到其他真畫家知你識，但唔好明顯到假畫家估到。畫完一齊投票揪假畫家。'
        + '點贏：揪出假畫家，而佢估錯題目（每個真畫家 +1）。' },
    { id: 'fake', name: '假畫家', emoji: '🕶️', team: 'bad', teamLabel: '假畫家',
      text: '只知主題，唔知題目（你張卡係 ✕）。照樣畫一筆，扮識畫，跟住人哋啲線落筆；唔好畫得太離譜。'
        + '點贏：冇俾人揪出；或者被揪出但估中題目（+2）。' },
    { id: 'question-master', name: '出題者', emoji: '🧑‍🎨', team: 'bad', teamLabel: '出題者（輪流做）',
      text: '唔畫、唔投票。打主題（公開）同題目（秘密），知道邊個係假畫家，要扮冇嘢。假畫家被揪出估題目，由你判啱定錯。'
        + '點贏：假畫家贏，你同佢一齊贏（各 +2）。' },
  ],
  sections: [
    { title: '玩法流程', body:
      '1. 每局有一個主題（大家都知）同一個題目（真畫家先知）。有人出題就由佢打；冇人出題就由手機抽。\n'
      + '2. 每個畫家㩒住張卡睇：真畫家見到題目，假畫家見到 ✕。睇完㩒「睇完喇」，齊人先開始畫。\n'
      + '3. 順時針輪流，每人一筆（一筆過，筆離開就算完），畫兩圈。用自己嘅顏色，所以邊筆係邊個畫一睇就知。\n'
      + '4. 畫完一齊投票，揀你覺得係假畫家嘅人（唔可以投自己，出題者唔投）：各自喺手機秘密投，或者「一齊指」— 數三、二、一，大家同時指，一個人㩒結果。\n'
      + '5. 揭曉票數（邊個投邊個會留喺結果度）；假畫家被揪出就有一次機會估題目。\n'
      + '6. 揭曉題目、假畫家同分數；全部人㩒「睇完」就開下一局。' },
    { title: '兩種畫法', body:
      '📱 手機畫板：畫喺手機上，大家一齊睇住（一部手機就擺喺中間輪流畫）；一筆太短（碰一碰）唔算，可以再畫。\n'
      + '📝 實體紙筆：用真紙真筆畫，手機只負責派題、報「輪到邊個（邊個顏色）」同第幾圈，畫完嗰個㩒「畫完」。' },
    { title: '出題者', body:
      '「手機出題」：手機由詞庫抽一個題目，主題係詞庫嘅類別，人人都畫、人人都投票。\n'
      + '「輪流有人出題」：出題者打主題同題目（可以㩒 🎲 由詞庫抽一個再改），佢唔畫、唔投票，但知道假畫家係邊個。每局向左傳。\n'
      + '主題唔可以包住題目（例如主題「獅子」題目「獅子」）。' },
    { title: '投票同平票', body:
      '票數最高嘅人就係被揪出嘅人。平票點算由設定決定：\n'
      + '・現行規則（預設）：假畫家喺最高票入面（包括平票）就要估題目；最高票唔包括佢，佢就贏。\n'
      + '・舊版規則：平票一律當冇揪到。\n'
      + '・民間玩法：平票再投一次，只有冇被指嘅人投，只可以揀平票嘅人；再平就照現行規則。' },
    { title: '估題目', body:
      '假畫家被揪出，有且只有一次機會估題目。估中，假畫家贏；估錯，真畫家贏。\n'
      + '「開口講」：佢大聲講，出題者（冇出題者就由手機指定一個人，通常係房主）㩒啱／錯。\n'
      + '「打字」：佢喺手機打，同詞庫答案（包括近義寫法）一樣就自動啱；唔一樣就由出題者／房主決定算唔算。' },
    { title: '計分同贏', body:
      '・假畫家冇被揪出，或者被揪出但估中：假畫家 +2，出題者（如果有）+2。\n'
      + '・假畫家被揪出而且估錯：每個真畫家 +1，假畫家同出題者 0。\n'
      + '・先到目標分數（預設 5 分）贏；同一局有幾個人超過，最高分贏，同分就一齊贏。\n'
      + '・亦可以改做打固定局數，玩完比總分。\n'
      + '・「唔計分」（新版盒嘅玩法）：每局淨係分邊隊贏；打完指定局數，贏得最多局嘅人贏。' },
    { title: '幾個假畫家', body:
      '人多可以揀多過一個假畫家（設定「假畫家人數」）：6 個畫家或以上可以有 2 個，8 個或以上可以有 3 個；真畫家永遠比假畫家多最少 2 個。\n'
      + '・每個假畫家都只係見到 ✕，唔知其他假畫家係邊個。\n'
      + '・投票照舊每人一票。票數最多嗰幾個人（有幾多個假畫家就幾多個）算被揪出；喺界線上平票就睇「平票點算」：現行規則平票嘅都算被揪出；舊版規則平票嗰幾個唔算；民間玩法唔喺平票嗰幾個入面嘅人（包括最高票嗰啲）喺平票嗰幾個入面再投一次。\n'
      + '・每個被揪出嘅假畫家都有一次機會估題目，大家一齊估：開口講就數三、二、一一齊講，判斷嗰個人逐個㩒啱或者錯；打字就各自喺手機打，全部打完先公開。\n'
      + '・計分：冇被揪出或者估中嘅假畫家每個 +1，出題者（如果有）每個咁嘅假畫家 +1；每個被揪出又估錯嘅假畫家，每個真畫家 +1。\n'
      + '・邊隊贏：要揪晒所有假畫家，而且佢哋個個都估錯，真畫家先贏；否則假畫家一隊（連出題者）贏。「唔計分」就淨係睇呢個。' },
    { title: '有人部手機冇電', body:
      '房主可以㩒「呢鋪唔計」：呢局作廢、冇人得分，換下一個出題者重新派過題目。局數照計返。\n'
      + '睇緊結果嗰陣，呢局已經計咗分，唔可以作廢；大家㩒「睇完」就得。\n'
      + '有人走開咗：房主可以將佢設做「唔喺度」（💤）。輪到佢畫就跳過，佢唔使投票，亦唔會再做假畫家或者出題者；'
      + '如果佢係今局嘅假畫家（未被揪出）或者出題者，呢局就唔計，重新嚟過。' },
    { title: '一部手機玩', body:
      '派卡逐個傳部機睇，每次都有交接卡。\n'
      + '輪到邊個畫，部機擺喺枱中間，佢㩒一下就畫，大家一齊睇住；交接卡唔會冚住幅畫。\n'
      + '畫完部機擺喺中間，大家睇清楚幅畫先投票。預設「一齊指」：㩒「3、2、1」，數到「指」大家同時指，一個人㩒邊個指邊個。'
      + '揀咗各自投就輪流投，全部投完先好講。\n'
      + '開口估嗰陣部機擺喺中間俾假畫家睇幅畫，答案冚住；佢講完，判斷嗰個人先㩒住睇答案。' },
    { title: '小貼士', body:
      '・真畫家：第一筆唔好太明顯，細節留返後面；睇吓邊個畫得似是而非。\n'
      + '・假畫家：先睇人哋畫乜，筆劃盡量延伸前面嘅線，唔好第一個落筆太具體。\n'
      + '・投票之前可以講嘢，但唔可以直接講出題目。' },
  ],
};

// ---------- config ----------

const DEFAULTS = Object.freeze({
  draw: 'phone', qm: 'app', fakes: 1, laps: 2, tieRule: 'must-guess', guess: 'spoken', scoring: 'points',
  endMode: 'target', target: 5, rounds: 0, first: 'qm', turnSecs: 0, antiStreak: false,
  topics: Object.freeze({ cats: Object.freeze([]), levels: Object.freeze([]) }),
  vote: 'ballot',
  // hidden (no form field): set by config.defaults from env.singleDevice — one phone passed round the table (#3)
  passPhone: false,
});

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const allStrings = (a) => Array.isArray(a) && a.every((c) => typeof c === 'string');

function asInt(v) {
  const x = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof x === 'number' && Number.isInteger(x) ? x : NaN;
}

const levelsOf = (list) => (Array.isArray(list) ? list.map(asInt).filter((x) => LEVEL_IDS.includes(x)) : []);

/** The chosen categories / levels, from the ConfigForm shape { cats, levels } (a bare array = categories). */
function topicsOf(v) {
  if (Array.isArray(v)) return { cats: allStrings(v) ? v.slice() : [], levels: [] };
  if (!isObj(v)) return { cats: [], levels: [] };
  const cats = Array.isArray(v.cats) ? v.cats : v.categories;
  const lv = v.levels ?? v.level;
  return { cats: allStrings(cats) ? cats.slice() : [], levels: [...new Set(levelsOf(lv))].sort() };
}

function keyOk(key, v) {
  if (key in RANGES) {
    const x = asInt(v);
    return x >= RANGES[key][0] && x <= RANGES[key][1];
  }
  switch (key) {
    case 'draw': return DRAW_MODES.includes(v);
    case 'qm': return QM_MODES.includes(v);
    case 'tieRule': return TIE_RULES.includes(v);
    case 'guess': return GUESS_MODES.includes(v);
    case 'scoring': return SCORING_MODES.includes(v);
    case 'endMode': return END_MODES.includes(v);
    case 'first': return FIRST_MODES.includes(v);
    case 'vote': return VOTE_MODES.includes(v);
    case 'antiStreak': case 'passPhone': return typeof v === 'boolean';
    case 'topics':
      if (Array.isArray(v)) return allStrings(v);
      return isObj(v) && ['cats', 'categories'].every((k) => v[k] === undefined || allStrings(v[k]))
        && ['levels', 'level'].every((k) => v[k] === undefined || (Array.isArray(v[k]) && v[k].every((x) => LEVEL_IDS.includes(asInt(x)))));
    default: return false;
  }
}

/** Fill gaps and coerce (the shell's <select> hands back strings). Never throws. */
function clean(cfg) {
  const c = isObj(cfg) ? cfg : {};
  const out = { ...DEFAULTS, topics: { cats: [], levels: [] } };
  for (const key of Object.keys(DEFAULTS)) {
    if (!(key in c) || !keyOk(key, c[key])) continue;
    if (key in RANGES) out[key] = asInt(c[key]);
    else if (key === 'topics') out.topics = topicsOf(c.topics);
    else out[key] = c[key];
  }
  return out;
}

/** The settings the game actually uses for n players (a human QM needs 3 artists, 「出題者揀」 needs a QM). */
function norm(cfg, n) {
  const out = clean(cfg);
  if (out.qm === 'player' && n < MIN_ARTISTS + 1) out.qm = 'app';
  if (out.first === 'qm' && out.qm !== 'player') out.first = 'auto';
  if (out.scoring === 'none') out.endMode = 'rounds';     // no points, no target: a fixed number of rounds
  return out;
}

const artistsFor = (cfg, n) => (cfg.qm === 'player' ? n - 1 : n);
const totalRoundsFor = (cfg, n) => (cfg.endMode === 'rounds' || cfg.scoring === 'none' ? (cfg.rounds || n) : 0);

/** 「6 人：手機出題，6 個畫家 — 最啱玩嘅人數」 */
function headcountLine(cfg, n) {
  const a = artistsFor(cfg, n);
  const who = cfg.qm === 'player' ? `1 個出題者 + ${a} 個畫家` : `手機出題，${a} 個畫家`;
  return `${n} 人：${who} — ${headcountWhy(a)}`;
}

/**
 * 假畫家人數: 1–3, but only as many as keep the real artists at fakes + 2 or more (a value the table has outgrown
 * stays listed, marked, so the form never shows something else than what validate() refuses).
 */
function fakesField(m, a) {
  const max = maxFakes(a);
  const top = Math.max(max, m.fakes);
  const options = Array.from({ length: top }, (_, i) => i + 1).map((k) => ({
    value: k, label: k === 1 ? '1 個（標準）' : k > max ? `${k} 個（人數唔夠）` : `${k} 個`,
  }));
  const help = m.fakes > 1
    ? `${m.fakes} 個假畫家，佢哋唔知對方係邊個。每人照投一票，票數最多嘅 ${m.fakes} 個算被揪出，每個被揪出嘅假畫家估一次題目；要揪晒、個個估錯，真畫家先贏。`
    : max > 1 ? `人多可以加假畫家：${a} 個畫家最多 ${max} 個。真畫家永遠比假畫家多最少 2 個。`
      : '6 個畫家或以上先可以有多過一個假畫家（真畫家要比假畫家多最少 2 個）。';
  return { key: 'fakes', label: '假畫家人數', type: 'select', help, options };
}

/** Why this head-count plays the way it does (research: best 6–7, ties common with 4 voters, hard to catch from 9). */
function headcountWhy(a) {
  return a <= 3 ? '人少，假畫家好易俾人睇穿'
    : a === 4 ? '人少，平票好常見'
      : a <= 8 ? '最啱玩嘅人數'
        : '人多，假畫家較難揪';
}

export const config = {
  /**
   * Recommended setup for n players. Keeps every taste from `prev` (the last game) that still fits the head-count.
   * `env.singleDevice` (one phone holds every seat): the app is the question master (a QM on a passed-round phone
   * has nobody to hide the fake from), there is no stroke clock (handing the phone over eats into it), the vote is
   * 一齊指 (U7: no hand-over per ballot, nobody hears early voters), and the hidden `passPhone` tells the engine and
   * its cues that the phone goes round (a shared look at the picture before secret ballots). A later room with
   * several phones gets the multi-phone defaults back.
   */
  defaults(n, prev, env) {
    // `first` stays as asked even without a QM: the official 「出題者揀」 is what you get when you switch to a QM game
    // (the engine's norm() treats it as `auto` while there is no QM)
    const c = clean(prev);
    if (c.qm === 'player' && n < MIN_ARTISTS + 1) c.qm = 'app';
    if (env && env.singleDevice) { c.qm = 'app'; c.turnSecs = 0; c.vote = 'point'; c.passPhone = true; }
    else if (env && c.passPhone) { c.vote = 'ballot'; c.passPhone = false; }
    c.fakes = Math.min(c.fakes, maxFakes(artistsFor(c, n)));   // a smaller table: as many fakes as still fit
    return c;
  },

  /** Head-count presets with a reason (BACKLOG #8); each cfg is a patch over the current config. Every preset is a one-fake game. */
  presets(n) {
    const a = n;                                        // with the app as QM every seat draws
    const out = [
      { id: 'standard', label: '標準', reason: `${n} 人：人人都畫，先到 5 分 — ${headcountWhy(a)}`,
        cfg: { draw: 'phone', qm: 'app', fakes: 1, laps: 2, scoring: 'points', endMode: 'target', target: 5 } },
      { id: 'paper', label: '紙筆', reason: '有紙有筆：大家望住同一張紙，手機淨係派題同投票', cfg: { draw: 'paper', fakes: 1 } },
    ];
    if (n >= 5) {                                       // the official minimum with a question master is 5
      out.push({ id: 'host', label: '輪流出題', reason: '官方玩法：輪流做出題者，佢唔畫，但知邊個係假畫家', cfg: { qm: 'player', fakes: 1 } });
    }
    out.push(
      { id: 'quick', label: '快玩', reason: '時間唔多：淨係玩 3 局，比總分', cfg: { scoring: 'points', endMode: 'rounds', rounds: 3, fakes: 1 } },
      { id: 'noscore', label: '唔計分', reason: '新版盒玩法：每局淨係分勝負，每人一局', cfg: { scoring: 'none', rounds: 0, fakes: 1 } },
    );
    return out;
  },

  validate(cfg, n, env) {
    const warnings = [];
    if (!Number.isInteger(n) || n < meta.players[0] || n > meta.players[1]) {
      return { ok: false, message: `假畫家要 ${meta.players[0]}–${meta.players[1]} 個人玩。`, warnings };
    }
    const c = isObj(cfg) ? cfg : {};
    const label = {
      draw: '畫法', qm: '出題方式', fakes: '假畫家人數', laps: '畫幾圈', tieRule: '平票點算', guess: '估題目方式', scoring: '計分', endMode: '結束方式',
      target: '目標分數', rounds: '局數', first: '邊個先畫', turnSecs: '每筆限時', antiStreak: '假畫家唔連續做', topics: '題目類別',
      vote: '投票方式', passPhone: '一部手機',
    };
    if (env && env.singleDevice && c.vote !== 'point') warnings.push('一部手機建議揀「一齊指」：唔使逐個傳部機投票，亦冇人聽到前面點投');
    for (const key of Object.keys(DEFAULTS)) {
      if (key in c && !keyOk(key, c[key])) return { ok: false, message: `「${label[key]}」設定唔啱。`, warnings };
    }
    if (c.qm === 'player' && n < MIN_ARTISTS + 1) {
      return { ok: false, message: `輪流出題最少要 ${MIN_ARTISTS + 1} 個人（${MIN_ARTISTS} 個畫家 + 出題者）。`, warnings };
    }
    const m = norm(c, n);
    const a = artistsFor(m, n);
    if (m.fakes > maxFakes(a)) {
      return { ok: false, message: `${a} 個畫家最多 ${maxFakes(a)} 個假畫家：真畫家要比假畫家多最少 2 個。`, warnings };
    }
    if (a <= 3) {
      warnings.push(m.qm === 'player'
        ? `出題者 + ${a} 個畫家：官方最少要 5 人，假畫家好易俾人睇穿`
        : `${a} 個畫家玩，假畫家好易俾人睇穿；5 人或以上更好玩`);
    }
    if (a >= 9) warnings.push(`${a} 個畫家，假畫家好難揪出`);
    if (m.tieRule === 'escape' && a <= 5) warnings.push('舊版規則（平票當冇揪到）人少嗰陣好偏幫假畫家');
    if (a * m.laps > 24) warnings.push(`一共 ${a * m.laps} 筆，會畫好耐`);
    if (m.endMode === 'target' && m.target > 8) warnings.push('目標分數高，會玩好耐');
    if (m.endMode === 'rounds' && totalRoundsFor(m, n) > 12) warnings.push(`一共 ${totalRoundsFor(m, n)} 局，會玩好耐`);
    if (m.turnSecs > 0 && m.turnSecs < 5) warnings.push('每筆限時太短，未必畫得切');
    if (m.antiStreak && a <= 3) warnings.push('3 個畫家嘅時候，「唔連續做」唔會生效');
    return { ok: true, message: '', warnings };
  },

  fields(cfg, n) {
    const m = norm(cfg, n);
    const a = artistsFor(m, n);
    const out = [
      { key: 'draw', label: '畫法', type: 'select',
        help: m.draw === 'paper' ? '手機淨係派題、報輪到邊個、投票；畫喺真紙上，畫完㩒「畫完」。' : '畫喺手機上，大家一齊睇住（一部手機就擺喺中間輪流畫）；一筆太短唔算，可以再畫。',
        options: [{ value: 'phone', label: '📱 手機畫板' }, { value: 'paper', label: '📝 實體紙筆' }] },
      { key: 'qm', label: '出題方式', type: 'select',
        help: m.qm === 'player'
          ? '出題者打主題同題目，唔畫、唔投票，知道假畫家係邊個，假畫家贏佢都有分。'
          : '手機由詞庫抽題目，主題係詞庫類別；人人都畫、人人都投票。',
        options: [{ value: 'app', label: '手機出題（人人都畫）' },
          ...(n >= MIN_ARTISTS + 1 ? [{ value: 'player', label: '輪流有人出題（出題者唔畫）' }] : [])] },
      fakesField(m, a),
      { key: 'laps', label: '畫幾圈', type: 'int', min: 1, max: 3,
        help: `官方畫 2 圈。${a} 個畫家共 ${a * m.laps} 筆。` },
      { key: 'vote', label: '投票方式', type: 'select',
        help: m.vote === 'point'
          ? '數三、二、一，大家同時指住你覺得係假畫家嘅人，一個人喺手機㩒邊個指邊個。一部手機玩揀呢個。'
          : '每人喺手機秘密投（一部手機就輪流投，全部投完先好講）。',
        options: [{ value: 'ballot', label: '各自喺手機投（秘密）' }, { value: 'point', label: '一齊指（3、2、1）' }] },
      { key: 'tieRule', label: '平票點算', type: 'select',
        help: m.fakes > 1 ? `票數最高嘅 ${m.fakes} 個入面有平票（多過 ${m.fakes} 個人平手）嗰陣點算。` : '最高票平手嗰陣，假畫家算唔算被揪出。',
        options: [{ value: 'must-guess', label: '現行官方：假畫家喺最高票入面就要估' },
          { value: 'escape', label: '舊版：平票當冇揪到' },
          { value: 'revote', label: '民間：平票再投一次' }] },
      { key: 'guess', label: '估題目方式', type: 'select',
        help: m.guess === 'typed' ? '假畫家打字；同詞庫答案一樣就自動啱，否則由出題者／房主判。' : '假畫家開口講，出題者（冇就由手機指定一個人，通常係房主）㩒啱或者錯。',
        options: [{ value: 'spoken', label: '開口講（唔使打字）' }, { value: 'typed', label: '打字（自動對詞庫）' }] },
      { key: 'scoring', label: '計分', type: 'select',
        help: m.scoring === 'none'
          ? '新版盒冇分數：每局淨係分邊隊贏。打完指定局數，贏得最多局嘅人贏。'
          : m.fakes > 1
            ? `舊版盒有分（${m.fakes} 個假畫家）：每個冇事嘅假畫家 +1${m.qm === 'player' ? '，出題者跟住每個 +1' : ''}；每個估錯嘅假畫家，每個真畫家 +1。`
            : m.qm === 'player'
              ? '舊版盒有分：假畫家同出題者贏各 +2，真畫家贏每人 +1。'
              : '舊版盒有分：假畫家贏 +2，真畫家贏每人 +1。',
        options: [{ value: 'points', label: '計分（舊版）' }, { value: 'none', label: '唔計分（新版：每局分勝負）' }] },
    ];
    if (m.scoring === 'points') {
      out.push({ key: 'endMode', label: '結束方式', type: 'select',
        options: [{ value: 'target', label: '先到目標分數' }, { value: 'rounds', label: '打固定局數' }] });
    }
    if (m.endMode === 'target') {
      out.push({ key: 'target', label: '目標分數', type: 'int', min: 1, max: 15, help: m.fakes > 1 ? '官方係 5 分。幾個假畫家：每個冇事嘅假畫家 +1，每個估錯嘅假畫家令每個真畫家 +1。' : '官方係 5 分。假畫家贏 +2，真畫家贏每人 +1。' });
    } else {
      out.push({ key: 'rounds', label: '打幾多局', type: 'int', min: 0, max: 20,
        help: `0＝每人一局（而家 ${n} 局）。玩完${m.scoring === 'none' ? '贏得最多局' : '最高分'}嘅人贏。` });
    }
    if (m.qm === 'player') {
      out.push({ key: 'first', label: '邊個先畫', type: 'select',
        options: [{ value: 'qm', label: '出題者揀（官方）' }, { value: 'auto', label: '自動（出題者左手邊）' }, { value: 'random', label: '隨機' }] });
    }
    out.push(
      { key: 'turnSecs', label: '每筆限時（秒）', type: 'seconds', min: 0, max: 60, step: 5,
        help: '0＝唔限時。超時就當放棄呢一筆，輪到下一個。' },
      { key: 'antiStreak', label: '上一局嘅假畫家呢局唔做', type: 'bool', help: '4 個畫家或以上先生效。' },
      { key: 'topics', label: '題目類別', type: 'categories',
        help: '唔揀類別＝全部；唔揀難度＝簡單同中等。只影響手機抽嘅題目。',
        options: CATEGORIES.map((c) => ({ value: c, label: c })),
        levels: [{ value: 1, label: '簡單' }, { value: 2, label: '中等' }, { value: 3, label: '困難' }] },
    );
    return out;
  },

  summary(cfg, n) {
    const m = norm(cfg, n);
    const lines = [headcountLine(m, n)];
    if (m.fakes > 1) lines.push(`${m.fakes} 個假畫家（佢哋唔知對方係邊個）`);
    lines.push(m.draw === 'paper' ? '實體紙筆（手機報輪到邊個）' : '手機畫板');
    lines.push(`每人畫 ${m.laps} 圈`);
    if (m.vote === 'point') lines.push('一齊指（3、2、1）投票');
    lines.push({ 'must-guess': '平票：假畫家喺最高票入面就要估', escape: '平票當冇揪到（舊版）', revote: '平票再投一次' }[m.tieRule]);
    lines.push(m.guess === 'typed' ? '打字估題目' : '開口估題目');
    if (m.scoring === 'none') lines.push(`唔計分：打 ${totalRoundsFor(m, n)} 局，每局分勝負`);
    else lines.push(m.endMode === 'target' ? `先到 ${m.target} 分` : `打 ${totalRoundsFor(m, n)} 局，比總分`);
    if (m.turnSecs > 0) lines.push(`每筆限時 ${m.turnSecs} 秒`);
    if (m.topics.cats.length) lines.push(`類別：${m.topics.cats.join('、')}`);
    if (m.topics.levels.length) lines.push(`難度：${m.topics.levels.map((l) => ['', '簡單', '中等', '困難'][l]).join('、')}`);
    if (m.first !== 'auto') lines.push(m.first === 'qm' ? '出題者揀邊個先畫' : '隨機邊個先畫');
    if (m.antiStreak) lines.push('假畫家唔連續做');
    return lines;
  },
};

// ---------- text helpers (shared with the UI) ----------

/** Trim, collapse inner whitespace, drop control characters. */
export function tidy(x) {
  return String(x ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}
export const textLen = (s) => Array.from(String(s ?? '')).length;

/** For comparing a guess / a theme with a word: width-folded, lower-cased, punctuation and spaces removed. */
export function normText(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

/** Validate what the question master typed. Never throws. → { ok, message, theme, word } */
export function checkEntry(themeRaw, wordRaw) {
  const theme = tidy(themeRaw);
  const word = tidy(wordRaw);
  const bad = (message) => ({ ok: false, message, theme, word });
  if (!theme || !word) return bad('主題同題目都要填。');
  if (textLen(theme) > THEME_MAX) return bad(`主題最多 ${THEME_MAX} 個字。`);
  if (textLen(word) > WORD_MAX) return bad(`題目最多 ${WORD_MAX} 個字。`);
  const t = normText(theme);
  const w = normText(word);
  if (!t || !w) return bad('主題同題目都要有字。');
  if (t === w || t.includes(w)) return bad('主題唔可以包住題目，會洩露答案。');
  return { ok: true, message: '', theme, word };
}

/** Does the typed guess equal the title or one of its aliases? */
export function matchesWord(guess, word, alt = []) {
  const g = normText(guess);
  if (!g) return false;
  return [word, ...alt].some((x) => normText(x) === g);
}

/** Length of a polyline of [x, y] points, in canvas units (what a Canvas reports as a stroke's length). */
export function strokeLength(pts) {
  let len = 0;
  for (let i = 1; i < (pts?.length ?? 0); i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return len;
}

// ---------- engine helpers ----------

const nameOf = (s, pid) => s.players.find((p) => p.id === pid)?.name ?? '?';
const namer = (s) => (pid) => nameOf(s, pid);
const isAbsent = (s, pid) => !!s.absent?.[pid];
const here = (s, list) => list.filter((p) => !isAbsent(s, p));
/** The fewest present seats a round still works with: 3 artists, plus the question master when there is one. */
const minPresent = (s) => MIN_ARTISTS + (s.cfg.qm === 'player' ? 1 : 0);
/** Who reads the result and taps 睇完: the round's artists and its question master, if they are at the table. */
const readers = (s) => here(s, [...s.round.artists, ...(s.round.qm ? [s.round.qm] : [])]);
/** The round's fakes in seat order (PRIVATE). A state from before several fakes had `fake` alone. */
const fakesOf = (r) => (Array.isArray(r?.fakes) ? r.fakes : r?.fake ? [r.fake] : []);
/** How many fakes this round has (public): dealt, or — before the deal — what the deal will give. */
const fakeCount = (r) => fakesOf(r).length || r?.nFakes || 1;
/** The exposed fakes (public once the vote is settled; [] before that). */
const exposedOf = (r) => (Array.isArray(r?.exposed) ? r.exposed : r?.caught === true ? fakesOf(r) : []);
/** Is the vote settled (who is exposed is known, no second ballot pending)? */
const settled = (r) => Array.isArray(r?.exposed) || r?.caught === true || (r?.caught === false && !r?.revotePending);
/** The guesses of the exposed fakes: [{ pid, text, sent, correct, by }] (a state from before had one `guess`). */
function guessesOf(r) {
  if (Array.isArray(r?.guesses)) return r.guesses;
  if (r?.guess && fakesOf(r)[0]) {
    const g = r.guess;
    return [{ pid: fakesOf(r)[0], text: g.text ?? '', sent: g.correct != null || !!g.text, correct: g.correct ?? null, by: g.by ?? null }];
  }
  return [];
}
/** The first guess still waiting for a verdict (or null). */
const pendingGuess = (r) => guessesOf(r).find((g) => g.correct === null) ?? null;

/**
 * A host snapshot saved before several fakes existed (restored after an update): bring it to today's shape once,
 * before an action changes it. Reading functions (view, cue, focus…) cope with either shape on their own.
 */
function upgrade(s) {
  if (!Array.isArray(s.lastFakes)) { s.lastFakes = typeof s.lastFake === 'string' ? [s.lastFake] : []; delete s.lastFake; }
  const r = s.round;
  if (!r) return s;
  if (!Array.isArray(r.fakes)) { r.fakes = fakesOf(r).slice(); delete r.fake; }
  if (r.exposed === undefined) r.exposed = settled(r) ? exposedOf(r).slice() : null;
  if (!('guesses' in r)) { r.guesses = r.guess ? guessesOf(r) : null; delete r.guess; }
  return s;
}

/** Seats after `pid`, going round the table, excluding `pid`. */
function after(order, pid) {
  const i = order.indexOf(pid);
  return [...order.slice(i + 1), ...order.slice(0, i)];
}

function rotateTo(list, first) {
  const i = list.indexOf(first);
  return i <= 0 ? list.slice() : [...list.slice(i), ...list.slice(0, i)];
}

function clearTimer(s) {
  s.deadline = null;
  s.timerLabel = '';
}

// (a state restored from before pens / round wins existed still renders)
const pensOf = (s) => s.pens ?? assignPens(s.order.map((id) => s.players.find((p) => p.id === id)));
const winsOf = (s) => s.wins ?? Object.fromEntries(s.order.map((id) => [id, 0]));

const drawerOf = (r) => (r.turnOrder.length ? r.turnOrder[r.turn % r.turnOrder.length] : null);
const lapOf = (r) => (r.turnOrder.length ? Math.floor(r.turn / r.turnOrder.length) + 1 : 0);
const strokesTotal = (s) => s.round.turnOrder.length * s.cfg.laps;
const lastTally = (r) => r.tally2 ?? r.tally1;

/** A leaky entry would hand the fake the answer: the theme (= category) naming the word or one of its aliases. */
function leaks(e) {
  const cat = normText(e.cat);
  const w = normText(e.w);
  if (!cat || !w) return true;
  if (cat.includes(w) || w.includes(cat)) return true;
  return (e.alt ?? []).some((a) => { const x = normText(a); return x && cat.includes(x); });
}

function usable(e) {
  return !!e && typeof e.w === 'string' && e.w !== '' && typeof e.cat === 'string' && e.cat !== '' && !leaks(e);
}

/** core/bag.js throws if the bank was never loaded; a round must survive that. */
function safeDraw(bag, predicate) {
  if (!bag) return null;
  try { return bag.draw('draw', predicate); } catch { return null; }
}

/** One { theme, word, alt, cat, level } from the draw bank: relaxes level, then category, then everything. */
function drawEntry(s, ctx) {
  const cats = s.cfg.topics.cats;
  const levels = s.cfg.topics.levels.length ? s.cfg.topics.levels : [1, 2];
  const okCat = (e) => (cats.length ? cats.includes(e.cat) : CATEGORIES.includes(e.cat));
  const okLevel = (e) => levels.includes(e.level);
  const tries = [(e) => okCat(e) && okLevel(e), okCat, (e) => CATEGORIES.includes(e.cat) && okLevel(e), (e) => CATEGORIES.includes(e.cat), () => true];
  let e = null;
  for (const f of tries) {
    e = safeDraw(ctx.bag, (x) => usable(x) && f(x));
    if (usable(e)) break;
    e = null;
  }
  if (!e) e = FALLBACK_WORDS[rint(ctx.rng, FALLBACK_WORDS.length)];
  return { theme: e.cat, word: e.w, alt: Array.isArray(e.alt) ? e.alt.filter((a) => typeof a === 'string') : [], cat: e.cat, level: e.level };
}

/** How many fakes a deal over these present artists gets: the setting, as far as the table still fits it. */
const fakesFor = (s, present) => Math.min(s.cfg.fakes ?? 1, maxFakes(present.length));

/** The round's fakes, uniformly at random among the present artists, in seat order. */
function pickFakes(s, ctx) {
  const r = s.round;
  let pool = here(s, r.artists);
  const k = fakesFor(s, pool);
  r.nFakes = k;
  // optional anti-streak: last round's fakes sit out only while enough candidates remain: 3 with one fake, and
  // 2k + 1 with several (5 for two, 7 for three), so a real artist still cannot pin the new fakes down
  const last = s.lastFakes ?? [];
  const keep = pool.filter((p) => !last.includes(p));
  if (s.cfg.antiStreak && keep.length < pool.length && keep.length >= (k === 1 ? 3 : 2 * k + 1)) pool = keep;
  if (k === 1) return [pool[rint(ctx.rng, pool.length)]];
  const left = pool.slice();
  const out = [];
  for (let i = 0; i < k; i++) out.push(left.splice(rint(ctx.rng, left.length), 1)[0]);
  return r.artists.filter((p) => out.includes(p));
}

// ---------- round flow ----------

/**
 * A new round. `redo` = the host voided the last one (a phone died): same round number again, a fresh word, a
 * fresh fake and — in QM mode — the next question master (research: a QM whose phone is gone is replaced by the
 * next in order and the round restarts). `key` counts every round started, so cue ids never repeat.
 */
function startRound(s, ctx, redo = false) {
  if (!redo) s.roundNo += 1;
  s.started = (s.started ?? s.roundNo - 1) + 1;
  if (s.started > 1) s.inkEpoch += 1;                      // a fresh picture; the session clears the old ink
  // the question master rotates left, passing over absent seats; absent seats sit the round out (D4)
  if (s.cfg.qm === 'player') {
    for (let k = 0; k < s.order.length && isAbsent(s, s.order[s.qmPtr]); k++) s.qmPtr = (s.qmPtr + 1) % s.order.length;
  }
  const qm = s.cfg.qm === 'player' ? s.order[s.qmPtr] : null;
  if (qm) s.qmPtr = (s.qmPtr + 1) % s.order.length;
  const artists = here(s, qm ? after(s.order, qm) : s.order.slice());
  s.round = {
    n: s.roundNo, key: s.started, redo, qm, artists,
    seen: {},                // result: pid → true, tapped 睇完 (public)
    theme: '', word: '', alt: [],
    fakes: [], nFakes: fakesFor(s, artists),   // fakes PRIVATE (seat order); how many of them is public
    draft: null, draftSeq: 0, acks: {},
    turnOrder: [], turn: 0, strokes: [],
    vote: null, tally1: null, tally2: null, cut: null, revotePending: false, next: null,
    caught: null, exposed: null, out: null,    // once the vote is settled: any fake exposed, which fakes, everyone counted as exposed
    judge: null, guesses: null, rv: null,
  };
  clearTimer(s);
  s.ending = false;
  if (qm) { s.phase = 'qm-input'; return; }
  dealWord(s, ctx, drawEntry(s, ctx));
}

function dealWord(s, ctx, e) {
  const r = s.round;
  r.theme = e.theme;
  r.word = e.word;
  r.alt = e.alt;
  r.draft = null;
  r.fakes = pickFakes(s, ctx);
  r.acks = {};
  s.phase = 'deal';
  clearTimer(s);
}

function startDraw(s, ctx) {
  const r = s.round;
  const mode = s.cfg.first;
  if (mode === 'qm' && r.qm) { s.phase = 'first'; clearTimer(s); return; }
  const first = mode === 'auto' && r.qm ? r.artists[0] : r.artists[rint(ctx.rng, r.artists.length)];
  beginDraw(s, ctx, first);
}

function beginDraw(s, ctx, first) {
  const r = s.round;
  r.turnOrder = rotateTo(r.artists, first);
  r.turn = 0;
  r.strokes = [];
  s.phase = 'draw';
  nextDrawer(s, ctx);
}

/** The turn lands on the next drawer who is at the table (an absent artist's strokes are skipped, D4). */
function nextDrawer(s, ctx) {
  const r = s.round;
  while (r.turn < strokesTotal(s) && isAbsent(s, drawerOf(r))) {
    r.strokes.push({ pid: drawerOf(r), lap: lapOf(r), kind: 'away' });
    r.turn += 1;
  }
  if (r.turn >= strokesTotal(s)) startVote(s, ctx);
  else setTurnTimer(s, ctx);
}

function setTurnTimer(s, ctx) {
  if (s.cfg.turnSecs > 0 && s.phase === 'draw') {
    s.deadline = ctx.now + s.cfg.turnSecs * 1000;
    s.timerLabel = `${nameOf(s, drawerOf(s.round))} 畫緊`;
  } else clearTimer(s);
}

/** One stroke slot is used up: drawn ('ink' / 'paper') or given up ('forfeit'). */
function advanceTurn(s, ctx, kind) {
  const r = s.round;
  r.strokes.push({ pid: drawerOf(r), lap: lapOf(r), kind });
  r.turn += 1;
  nextDrawer(s, ctx);
}

/** Everyone at the table votes; an absent artist is no candidate either (were it the fake, the round was voided). */
/**
 * A ballot. `mode` 'ballot' (each voter on a phone) or 'point' (一齊指: nobody is called one by one; after the
 * table's 3-2-1 `count`, one person enters who pointed at whom as `point`). `look` (secret ballots on one phone that is
 * passed round, #2): the finished picture lies in the middle first, and anybody's 「開始投票」 starts the ballot walk.
 */
function newVote(s, round, voters, candidates) {
  const mode = s.cfg.vote === 'point' ? 'point' : 'ballot';
  return { round, voters, candidates, votes: {}, mode, look: mode === 'ballot' && round === 1 && !!s.cfg.passPhone, countAt: null, counts: 0 };
}

function startVote(s, ctx) {
  const r = s.round;
  const present = here(s, r.artists);
  r.vote = newVote(s, 1, present, present.slice());
  s.phase = 'vote';
  clearTimer(s);
  if (allVoted(r.vote)) resolveVote(s, ctx);
}

function startRevote(s, ctx) {
  const r = s.round;
  const top = cutOf(r).edge;                               // the tied on the cut (one fake: the tied top)
  r.vote = newVote(s, 2, here(s, r.artists).filter((a) => !top.includes(a)), top.slice());
  s.phase = 'revote';
  clearTimer(s);
  if (allVoted(r.vote)) resolveVote(s, ctx);             // nobody left to re-vote: the second-tie rule decides
}

/** 一齊指: is `votes` a full entry for this ballot — every voter once, each a candidate other than itself (or null)? */
function pointEntry(v, votes) {
  if (!isObj(votes)) return null;
  const out = {};
  for (const voter of v.voters) {
    if (!(voter in votes)) return null;
    const t = votes[voter];
    if (t !== null && !(typeof t === 'string' && v.candidates.includes(t) && t !== voter)) return null;
    out[voter] = t;
  }
  return out;
}

const allVoted = (v) => v.voters.every((p) => p in v.votes);

/**
 * The `k` most-voted of `pool` (seat order), ties on the cut all counted: `sure` are strictly above the cut, `edge`
 * sit on it; `over` = the tie on the cut holds more players than there are places. Nobody without a vote is ever in.
 * One fake (k = 1): `edge` is the tied top, `over` a tie at the top.
 */
export function cutVotes(counts, k, pool) {
  const voted = pool.filter((p) => (counts[p] ?? 0) > 0).sort((a, b) => counts[b] - counts[a]);   // stable: seat order
  if (voted.length <= k) return { sure: voted, edge: [], over: false };
  const line = counts[voted[k - 1]];
  const sure = voted.filter((p) => counts[p] > line);
  const edge = voted.filter((p) => counts[p] === line);
  return { sure, edge, over: sure.length + edge.length > k };
}

/** The first ballot's cut, kept for a second ballot (a state from before kept only the tied top). */
const cutOf = (r) => r.cut ?? { sure: [], edge: r.tally1?.top?.slice() ?? [], over: (r.tally1?.top?.length ?? 0) > 1 };

/** The vote is settled: `out` (everybody counted as exposed) decides which fakes are exposed. */
function settleVote(r, out) {
  const fakes = fakesOf(r);
  r.out = r.artists.filter((p) => out.includes(p));
  r.exposed = fakes.filter((f) => out.includes(f));
  r.caught = r.exposed.length > 0;
  r.revotePending = false;
  r.next = r.exposed.length ? 'guess' : 'score';
}

/**
 * Close the ballot: tally, decide who is exposed (tie rule), show the result for a few seconds.
 * With N fakes the N most-voted are exposed. A tie on the cut that holds more players than there are places:
 * must-guess — all of them are exposed (one fake: in the tied top = caught); escape — none of them (one fake: any tie
 * at the top frees it); revote — if a fake is among them and somebody stands outside the tie, those outside vote
 * again among the tied for the places left. A second ballot that does not fill exactly those places (a second tie,
 * or no ballots) falls back to must-guess: every one of the tied is exposed.
 */
function resolveVote(s, ctx) {
  const r = s.round;
  const v = r.vote;
  const fakes = fakesOf(r);
  const votes = {};
  for (const pid of v.voters) votes[pid] = pid in v.votes ? v.votes[pid] : null;
  const t = tally(votes);
  const rec = { round: v.round, counts: t.counts, top: t.top, votes, abstained: v.voters.filter((p) => votes[p] === null) };

  if (v.round === 1) {
    r.tally1 = rec;
    const c = cutVotes(t.counts, fakes.length, r.artists);
    r.cut = c;
    const all = [...c.sure, ...c.edge];
    if (!c.over) settleVote(r, all);                              // no tie on the cut (or nobody voted at all)
    else if (s.cfg.tieRule === 'escape') settleVote(r, c.sure);   // v1 booklet: a tie at the cut = not caught
    else if (s.cfg.tieRule === 'revote' && c.edge.some((p) => fakes.includes(p))
      && here(s, r.artists).some((a) => !c.edge.includes(a))) {
      r.caught = null;                                        // undecided until the second ballot
      r.exposed = null;
      r.out = null;
      r.revotePending = true;
      r.next = 'revote';
    } else settleVote(r, all);                                    // must-guess (current print), or nobody left to re-vote
  } else {
    r.tally2 = rec;
    const c = cutOf(r);
    const places = Math.max(1, fakes.length - c.sure.length);
    const c2 = cutVotes(t.counts, places, v.candidates);
    const won = c2.sure.length + c2.edge.length === places ? [...c2.sure, ...c2.edge] : v.candidates;
    settleVote(r, [...c.sure, ...won]);
  }
  s.phase = 'tally';
  s.deadline = ctx.now + TALLY_MS;
  s.timerLabel = '';
}

function afterTally(s, ctx) {
  const r = s.round;
  clearTimer(s);
  if (r.next === 'revote') startRevote(s, ctx);
  else if (r.next === 'guess') startGuess(s, ctx);
  else finishRound(s, ctx);
}

/**
 * Who rules on the guesses: the human QM; otherwise the host seat (if it is not an exposed fake), else the next
 * artist after the (first) exposed fake. Only EXPOSED fakes are passed over: skipping a hidden one would name it
 * (「點解唔係房主判？」). A hidden fake can therefore end up judging a teammate's guess (several fakes only):
 * a known, accepted bias, because avoiding it would name the fake.
 */
function pickJudge(s) {
  const r = s.round;
  const ex = exposedOf(r);
  if (r.qm && !isAbsent(s, r.qm)) return r.qm;
  if (s.host && r.artists.includes(s.host) && !ex.includes(s.host) && !isAbsent(s, s.host)) return s.host;
  return nextSeat(r.artists, ex[0] ?? r.artists[0], (p) => !ex.includes(p) && !isAbsent(s, p));
}

/** Every exposed fake guesses once, all at the same time (spoken: on a 3-2-1; typed: each on a phone). */
function startGuess(s, ctx) {
  const r = s.round;
  r.judge = pickJudge(s);
  r.guesses = exposedOf(r).map((pid) => ({ pid, text: '', sent: false, correct: null, by: null }));
  s.phase = 'guess';
  clearTimer(s);
  for (const g of r.guesses) if (isAbsent(s, g.pid)) noAnswer(g);   // exposed, then left: no answer (D4)
  checkGuesses(s, ctx);
}

/** An exposed fake that is not at the table to answer: a wrong guess, said as such. */
function noAnswer(g) {
  g.text = '';
  g.sent = true;
  g.correct = false;
  g.by = 'away';
}

/**
 * Typed: nothing is shown while somebody is still typing; once every guess is in, the ones that did not match the
 * word go to the judge (`judge`). Spoken: the judge rules each one in `guess`. Every guess settled → the result.
 */
function checkGuesses(s, ctx) {
  const r = s.round;
  const gs = guessesOf(r);
  if (s.cfg.guess === 'typed' && gs.some((g) => !g.sent)) return;
  if (gs.some((g) => g.correct === null)) {
    if (s.cfg.guess === 'typed') s.phase = 'judge';        // not the same words: the judge decides (synonyms, dialect)
    return;
  }
  finishRound(s, ctx);
}

/** An exposed fake typed (or skipped) its one guess. */
function submitGuess(s, ctx, g, textRaw) {
  const r = s.round;
  const text = tidy(textRaw).slice(0, 40);
  g.text = text;
  g.sent = true;
  if (!text) { g.correct = false; g.by = 'none'; } else if (matchesWord(text, r.word, r.alt)) { g.correct = true; g.by = 'match'; }
  checkGuesses(s, ctx);
}

function giveVerdict(s, ctx, g, correct, by) {
  g.correct = !!correct;
  g.by = by;
  g.sent = true;
  checkGuesses(s, ctx);
}

/** The judge's verdict action for the first guess still open (`fake` named only when several fakes guess). */
function verdictFor(r, correct) {
  const g = pendingGuess(r);
  if (!g) return null;
  return guessesOf(r).length > 1 ? { type: 'verdict', correct, fake: g.pid } : { type: 'verdict', correct };
}

/** Every verdict the judge can give now (one fake: right / wrong; several: right / wrong for each open guess). */
function verdicts(r) {
  const gs = guessesOf(r);
  if (gs.length <= 1) return [{ type: 'verdict', correct: true }, { type: 'verdict', correct: false }];
  return gs.filter((g) => g.correct === null).flatMap((g) => [true, false].map((correct) => ({ type: 'verdict', correct, fake: g.pid })));
}

/**
 * Settle the round: points (points-v1) or just who won (none-v2), stats, the reveal object, game-end check.
 * A fake FAILED when it was exposed and did not guess right; every other fake (hidden, or right) did fine.
 * One fake: fine → fake +2 (+ QM +2); failed → every real artist +1. Several: each fine fake +1 and the QM +1 for
 * it; each failed fake gives every real artist +1. The artists win the round only if every fake failed.
 */
function finishRound(s, ctx) {
  const r = s.round;
  const fakes = fakesOf(r);
  const exposed = exposedOf(r);
  const gs = guessesOf(r);
  const right = (f) => gs.some((g) => g.pid === f && g.correct === true);
  const failed = fakes.filter((f) => exposed.includes(f) && !right(f));
  const fine = fakes.filter((f) => !failed.includes(f));
  const caught = exposed.length > 0;
  const outcome = !caught ? 'escaped' : !failed.length ? 'guess-right' : !fine.length ? 'guess-wrong' : 'split';
  const fakeSide = fine.length > 0;
  const scoring = s.cfg.scoring === 'none' ? 'none' : 'points';
  const real = r.artists.filter((a) => !fakes.includes(a));

  // who won this round: the fakes (+ the human QM) as a team, or every real artist — whatever they voted
  const winners = fakeSide ? [...fakes, ...(r.qm ? [r.qm] : [])] : real;
  s.wins ??= Object.fromEntries(s.order.map((id) => [id, 0]));
  for (const w of winners) s.wins[w] += 1;

  const deltas = [];
  if (scoring === 'points') {
    const pts = fakePts(fakes.length);
    for (const f of fine) deltas.push({ pid: f, delta: pts, role: 'fake' });
    if (r.qm && fine.length) deltas.push({ pid: r.qm, delta: pts * fine.length, role: 'qm' });
    if (failed.length) for (const a of real) deltas.push({ pid: a, delta: ARTIST_PTS * failed.length, role: 'artist' });
  }
  for (const d of deltas) s.scores[d.pid] += d.delta;

  const st = s.stats;
  for (const f of fakes) {
    st[f].fake += 1;
    if (fine.includes(f)) st[f].fakeWins += 1;
    if (exposed.includes(f)) st[f].caught += 1;
  }
  if (r.qm) st[r.qm].qm += 1;
  for (const [voter, target] of Object.entries(r.tally1.votes)) if (fakes.includes(target)) st[voter].spotted += 1;

  const pubTally = (t) => (t ? { counts: { ...t.counts }, top: t.top.slice(), votes: { ...t.votes }, abstained: t.abstained.slice() } : null);
  const guessOut = (g) => ({ text: g.text, mode: s.cfg.guess, correct: g.correct === true, by: g.by });
  const rv = {
    n: r.n, qm: r.qm, fake: fakes[0] ?? null, fakes: fakes.slice(), exposed: exposed.slice(), out: (r.out ?? []).slice(),
    // the tie on the first ballot's cut, if there was one (escape: these were let off; revote: they were voted on again)
    tied: r.cut?.over ? r.cut.edge.slice() : [],
    word: r.word, theme: r.theme, outcome, fakeSide, caught,
    tieRule: s.cfg.tieRule, judge: r.judge, scoring, winners: winners.slice(),
    round1: pubTally(r.tally1),
    round2: pubTally(r.tally2),
    guess: caught && gs.length ? guessOut(gs[0]) : null,                 // the (first) guess, as one fake always had it
    guesses: caught ? gs.map((g) => ({ pid: g.pid, ...guessOut(g) })) : [],
    deltas: deltas.map((d) => ({ ...d })),
    turns: r.strokes.map((x) => ({ pid: x.pid, lap: x.lap, kind: x.kind })),
    lines: [],
  };
  rv.lines = S.revealLines(rv, namer(s));
  r.rv = rv;
  s.lastFakes = fakes.slice();
  const { lines, turns, ...compact } = rv;
  s.history.push(compact);

  const top = Math.max(...s.order.map((id) => s.scores[id]));
  s.ending = scoring === 'points' && s.cfg.endMode === 'target' ? top >= s.cfg.target : s.roundNo >= s.totalRounds;
  s.phase = 'result';
  r.seen = {};
  clearTimer(s);
}

/** 睇完 on the result (D3): once every present seat of the round has tapped, the next round (or the end). */
function markSeen(s, ctx, pids) {
  const r = s.round;
  r.seen ??= {};
  const who = readers(s);
  let any = false;
  for (const p of pids) {
    if (!who.includes(p) || r.seen[p]) continue;
    r.seen[p] = true;
    any = true;
  }
  if (any && who.every((p) => r.seen[p])) nextRound(s, ctx);
  return s;
}

function nextRound(s, ctx) {
  if (s.ending) { s.phase = 'over'; clearTimer(s); return; }
  startRound(s, ctx);
}

/**
 * Host 「呢鋪唔計」 (ACT.VOID_ROUND): a phone died mid-round. The round in play is thrown away — no points, no
 * stats, no streak — and a fresh one is dealt under the same number (research: void the round when the fake or an
 * artist drops; a QM who drops is replaced by the next in order). What was secret goes into the final recap.
 * A round that is already scored (result) or a finished game is left alone.
 */
function voidRound(s, ctx, why = 'host', who = null) {
  const r = s.round;
  if (!r || s.phase === 'result' || s.phase === 'over') return s;
  const dealt = !!r.word;
  const fakes = dealt ? fakesOf(r).slice() : [];
  s.history.push({
    n: r.n, voided: true, qm: r.qm, word: dealt ? r.word : null, theme: dealt ? r.theme : null, fake: fakes[0] ?? null, fakes,
    phase: s.phase, why, absent: who,
  });
  startRound(s, ctx, true);
  return s;
}

const LIVE = new Set(['qm-input', 'deal', 'first', 'draw', 'vote', 'revote', 'tally', 'guess', 'judge']);

/**
 * Host `@absent` (D4): stop waiting on the seat for the rest of the game. Refused (unchanged state) when too few
 * would be left to draw, or once the game is over.
 */
function markAbsent(s, pid, ctx) {
  if (!s.order.includes(pid) || isAbsent(s, pid) || s.phase === 'over') return s;
  if (here(s, s.order).length - 1 < minPresent(s)) return s;
  s.absent = { ...(s.absent ?? {}), [pid]: true };
  const r = s.round;
  const live = LIVE.has(s.phase);
  // Decided already: the vote is settled — an exposed fake only owes its guess, a hidden one has escaped (one fake:
  // it was caught, or it escaped and the tally is on screen).
  const decided = settled(r);
  // the question master, or a fake, before the round is decided: the round cannot go on — deal it again
  if (live && !decided && (pid === r.qm || fakesOf(r).includes(pid))) return voidRound(s, ctx, 'absent', pid);
  switch (s.phase) {
    case 'deal':
      if (here(s, r.artists).every((p) => r.acks[p])) startDraw(s, ctx);
      break;
    case 'draw':
      if (drawerOf(r) === pid) advanceTurn(s, ctx, 'away');
      break;
    case 'vote': case 'revote': {
      const v = r.vote;
      if (!(pid in v.votes)) v.voters = v.voters.filter((p) => p !== pid);    // a ballot already cast stays
      if (allVoted(v)) resolveVote(s, ctx);
      break;
    }
    case 'guess': case 'judge': {
      // an exposed fake whose guess is still open gives no answer; a judge who leaves is replaced
      const g = guessesOf(r).find((x) => x.pid === pid && x.correct === null);
      if (g) noAnswer(g);
      if (pid === r.judge) r.judge = pickJudge(s);
      if (g) checkGuesses(s, ctx);
      break;
    }
    case 'result': {
      const who = readers(s);
      if (who.every((p) => r.seen?.[p])) nextRound(s, ctx);
      break;
    }
    default:
  }
  return s;
}

/** Host `@present`: back at the table — from the next round, or for what is still open in this one. */
function markPresent(s, pid) {
  if (!s.order.includes(pid) || !isAbsent(s, pid) || s.phase === 'over') return s;
  const next = { ...s.absent };
  delete next[pid];
  s.absent = next;
  const r = s.round;
  // back in time for an open ballot it belongs to
  if ((s.phase === 'vote' || s.phase === 'revote') && r.artists.includes(pid) && !r.vote.voters.includes(pid)
    && (r.vote.round === 1 || !r.vote.candidates.includes(pid))) {
    r.vote.voters = r.artists.filter((p) => r.vote.voters.includes(p) || p === pid);
  }
  return s;
}

// ---------- cues ----------

function rawCue(s) {
  const r = s.round;
  if (!r) return null;
  const nm = namer(s);
  switch (s.phase) {
    case 'qm-input':
      return { id: `r${r.key ?? r.n}:qm`, text: S.cueQm(r.n, nm(r.qm), !!r.redo), minMs: 2500 };
    case 'deal':
      return { id: `r${r.key ?? r.n}:deal`, minMs: 4000,
        text: S.cueDeal({ n: r.n, theme: r.theme, qm: r.qm ? nm(r.qm) : '', redo: !!r.redo && !r.qm, fakes: fakeCount(r) }) };
    case 'first':
      return { id: `r${r.key ?? r.n}:first`, text: S.cueFirst(nm(r.qm)), minMs: 2000 };
    case 'draw': {
      const len = r.turnOrder.length;
      const lap = lapOf(r);
      if (r.turn === 0) {
        return { id: `r${r.key ?? r.n}:draw`, minMs: 3000, text: S.cueDrawStart({ mode: s.cfg.draw, first: nm(r.turnOrder[0]), laps: s.cfg.laps }) };
      }
      const lapStart = r.turn % len === 0;
      if (s.cfg.draw === 'paper') {
        return { id: `r${r.key ?? r.n}:turn:${r.turn}`, minMs: 1200, text: S.cueTurn({ name: nm(drawerOf(r)), lap, laps: s.cfg.laps, lapStart }) };
      }
      if (lapStart) return { id: `r${r.key ?? r.n}:lap:${lap}`, minMs: 1500, text: S.cueLap({ lap, laps: s.cfg.laps, first: nm(drawerOf(r)) }) };
      return null;
    }
    case 'vote': case 'revote': {
      // (ids carry the sub-step: the shared look, the ballot walk, and every 3-2-1 count are each said once)
      const v = r.vote;
      const id = `r${r.key ?? r.n}:${s.phase}`;
      const second = s.phase === 'revote';
      if (v?.mode === 'point') {
        return v.countAt == null
          ? { id: `${id}:point`, text: S.cuePoint({ second, fakes: r.nFakes ?? 1 }), minMs: 2500 }
          : { id: `${id}:go:${v.counts ?? 1}`, text: S.cuePointGo(), minMs: 2500 };
      }
      if (v?.look) return { id: `${id}:look`, text: S.cueLook(), minMs: 3000 };
      if (s.cfg.passPhone) return { id, text: second ? S.cueRevote({ pass: true, fakes: r.nFakes ?? 1 }) : S.cueVote({ pass: true }), minMs: 2500 };
      return second ? { id, text: S.cueRevote({ fakes: r.nFakes ?? 1 }), minMs: 2500 } : { id, text: S.cueVote(), minMs: 3000 };
    }
    case 'tally': {
      const t = lastTally(r);
      const ex = exposedOf(r);
      return { id: `r${r.key ?? r.n}:tally:${t.round}`, minMs: 2500,
        text: S.cueTally({ top: t.top, caught: r.caught === true, fake: ex[0] ?? null, revote: r.revotePending,
          fakes: fakeCount(r), exposed: ex, out: r.out ?? [], tied: cutOf(r).over ? cutOf(r).edge : [] }, nm) };
    }
    case 'guess': {
      const ex = guessesOf(r).map((g) => g.pid);
      return { id: `r${r.key ?? r.n}:guess`, minMs: 3000,
        text: S.cueGuess({ fake: ex[0], fakes: ex, mode: s.cfg.guess, judge: s.cfg.passPhone ? r.judge : null }, nm) };
    }
    case 'judge':
      return { id: `r${r.key ?? r.n}:judge`, text: S.cueJudge(nm(r.judge), guessesOf(r).filter((g) => g.correct === null).length > 1), minMs: 2000 };
    case 'result':
      return { id: `r${r.key ?? r.n}:result`, text: S.cueResult(r.rv, nm), minMs: 4000 };
    default:
      return null;
  }
}

// ---------- actions ----------

/** The host (or the table) moves a step along without waiting for the seat. Never decides a vote for anyone. */
function skipStep(s, ctx) {
  const r = s.round;
  switch (s.phase) {
    case 'qm-input': dealWord(s, ctx, drawEntry(s, ctx)); break;
    case 'deal':
      for (const a of r.artists) r.acks[a] = true;
      startDraw(s, ctx);
      break;
    case 'first': beginDraw(s, ctx, r.artists[rint(ctx.rng, r.artists.length)]); break;
    case 'draw': advanceTurn(s, ctx, s.cfg.draw === 'paper' ? 'paper' : 'forfeit'); break;
    case 'vote': case 'revote':
      if (r.vote.look) { r.vote.look = false; break; }    // the shared look at the picture is over: the ballots start
      for (const p of r.vote.voters) if (!(p in r.vote.votes)) r.vote.votes[p] = null;   // an abstention, flagged in the reveal
      resolveVote(s, ctx);
      break;
    case 'tally': afterTally(s, ctx); break;
    case 'guess':
      // typed: whoever has not answered gives no answer (wrong), then any typed guess that did not match is judged;
      // spoken: every guess not ruled on counts as wrong
      if (s.cfg.guess === 'typed') {
        for (const g of guessesOf(r)) if (!g.sent) { g.text = ''; g.sent = true; g.correct = false; g.by = 'none'; }
        checkGuesses(s, ctx);
      } else {
        for (const g of guessesOf(r)) if (g.correct === null) { g.correct = false; g.by = 'auto'; g.sent = true; }
        checkGuesses(s, ctx);
      }
      break;
    case 'judge':
      for (const g of guessesOf(r)) if (g.correct === null) { g.correct = false; g.by = 'auto'; }
      checkGuesses(s, ctx);
      break;
    case 'result': nextRound(s, ctx); break;          // the host forces it while somebody is still reading (D3)
    default: break;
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
  if (a.type === ACT.VOID_ROUND) return voidRound(s, ctx);
  if (a.type === ABSENT) return markAbsent(s, a.pid, ctx);
  if (a.type === PRESENT) return markPresent(s, a.pid);
  return s;   // ACT.AUTO is resolved by the session through autoAct()
}

function act(state, msg, ctx) {
  const s = state;
  const pid = msg?.pid;
  const a = msg?.action;
  if (!a || typeof a !== 'object' || typeof a.type !== 'string' || s.phase === 'over') return s;
  upgrade(s);
  if (pid === HOST) return hostAct(s, a, ctx);
  if (typeof pid !== 'string' || !s.order.includes(pid) || isAbsent(s, pid)) return s;   // absent: until marked back

  const r = s.round;
  const isQm = pid === r.qm;
  const isArtist = r.artists.includes(pid);

  switch (a.type) {
    case 'qm-random':
      if (s.phase === 'qm-input' && isQm) {
        const e = drawEntry(s, ctx);
        r.draftSeq += 1;
        r.draft = { seq: r.draftSeq, theme: e.theme, word: e.word, alt: e.alt };
      }
      return s;
    case 'qm-auto':
      if (s.phase === 'qm-input' && isQm) dealWord(s, ctx, drawEntry(s, ctx));
      return s;
    case 'qm-set':
      if (s.phase === 'qm-input' && isQm && typeof a.theme === 'string' && typeof a.word === 'string') {
        const c = checkEntry(a.theme, a.word);
        if (!c.ok) return s;
        // keep the bank's aliases when the QM kept the 🎲 word as it was
        const alt = r.draft && normText(r.draft.word) === normText(c.word) ? r.draft.alt : [];
        dealWord(s, ctx, { theme: c.theme, word: c.word, alt });
      }
      return s;
    case 'ready':
      if (s.phase === 'deal' && isArtist && !r.acks[pid]) {
        r.acks[pid] = true;
        if (here(s, r.artists).every((p) => r.acks[p])) startDraw(s, ctx);
      }
      return s;
    case 'first':
      if (s.phase === 'first' && isQm && typeof a.target === 'string' && r.artists.includes(a.target) && !isAbsent(s, a.target)) beginDraw(s, ctx, a.target);
      return s;
    case 'stroke': {
      // 📱 phone mode: the Canvas finished one accepted stroke for the current drawer
      const len = typeof a.length === 'number' ? a.length : Number.NaN;
      if (s.phase === 'draw' && s.cfg.draw === 'phone' && pid === drawerOf(r) && Number.isFinite(len) && len >= STROKE_SLACK) {
        advanceTurn(s, ctx, 'ink');
      }
      return s;
    }
    case 'done':
      // 📝 paper mode: the drawer (or the human QM keeping the table moving) says the stroke on the real paper is done
      if (s.phase === 'draw' && s.cfg.draw === 'paper' && (pid === drawerOf(r) || isQm)) advanceTurn(s, ctx, 'paper');
      return s;
    case 'skip':
      // the drawer gives this stroke up (their slot is used; no second chance)
      if (s.phase === 'draw' && pid === drawerOf(r)) advanceTurn(s, ctx, 'forfeit');
      return s;
    case 'vote': {
      if ((s.phase === 'vote' || s.phase === 'revote') && r.vote.mode !== 'point' && !r.vote.look
        && r.vote.voters.includes(pid) && !(pid in r.vote.votes)) {
        const t = a.target;
        if (t === null || (typeof t === 'string' && r.vote.candidates.includes(t) && t !== pid)) {
          r.vote.votes[pid] = t;
          if (allVoted(r.vote)) resolveVote(s, ctx);
        }
      }
      return s;
    }
    case 'start-vote':
      // the shared look at the finished picture (one phone, secret ballots): anybody's tap starts the ballot walk
      if ((s.phase === 'vote' || s.phase === 'revote') && r.vote.look) r.vote.look = false;
      return s;
    case 'count':
      // 一齊指: 「三、二、一，指！」 on every phone at once (again = count again, before anything is entered)
      if ((s.phase === 'vote' || s.phase === 'revote') && r.vote.mode === 'point') {
        r.vote.countAt = ctx.now;
        r.vote.counts = (r.vote.counts ?? 0) + 1;
      }
      return s;
    case 'point': {
      // 一齊指: one person enters where every finger pointed, after the count; the tally and the tie rule run as usual
      if ((s.phase !== 'vote' && s.phase !== 'revote') || r.vote.mode !== 'point' || r.vote.countAt == null) return s;
      const votes = pointEntry(r.vote, a.votes);
      if (!votes) return s;
      r.vote.votes = votes;
      resolveVote(s, ctx);
      return s;
    }
    case 'guess': {
      // an exposed fake types its one guess (several fakes: each on its own phone, at the same time)
      const g = s.phase === 'guess' && s.cfg.guess === 'typed' && typeof a.text === 'string'
        ? guessesOf(r).find((x) => x.pid === pid && !x.sent) : null;
      if (g) submitGuess(s, ctx, g, a.text);
      return s;
    }
    case 'verdict': {
      // the judge rules on one guess: `fake` names whose (several fakes); without it, the first one still open
      if (typeof a.correct !== 'boolean' || pid !== r.judge
        || !((s.phase === 'guess' && s.cfg.guess === 'spoken') || s.phase === 'judge')) return s;
      const g = typeof a.fake === 'string'
        ? guessesOf(r).find((x) => x.pid === a.fake && x.correct === null)
        : pendingGuess(r);
      if (g) giveVerdict(s, ctx, g, a.correct, 'judge');
      return s;
    }
    case 'next': {
      // 睇完 (D3). `seats`: the other seats of a passed-round phone, which reads the result once for all of them. A
      // whole-table tap (`table: true`, DESIGN §7.1) counts every listed reader, whichever seat carried it
      if (s.phase !== 'result') return s;
      const also = Array.isArray(a.seats) ? a.seats.filter((x) => typeof x === 'string') : [];
      if (a.table === true) return markSeen(s, ctx, [pid, ...also]);
      if (!(isArtist || isQm) || r.seen?.[pid]) return s;
      return markSeen(s, ctx, [pid, ...also]);
    }
    default:
      return s;
  }
}

// ---------- engine ----------

/**
 * `hostPid` = the seat on the host phone (it judges the fake's guess when the app is the question master).
 * `carry`   = the last game's result().carry: { lastFake, lastFakes?, nextQm } — the QM rotation carries on where
 *             the last game of 假畫家 stopped, and antiStreak also covers the first round. Junk is ignored.
 */
function setup({ players, config: cfg, rng, now, bag, hostPid, carry }) {
  const order = seatOrder(players);
  const n = order.length;
  const c = norm(cfg, n);
  const seatIn = (x) => (typeof x === 'string' && order.includes(x) ? x : null);
  const nextQm = isObj(carry) ? seatIn(carry.nextQm) : null;
  const lastFakes = !isObj(carry) ? []
    : Array.isArray(carry.lastFakes) && carry.lastFakes.some(seatIn) ? [...new Set(carry.lastFakes.filter(seatIn))]
      : seatIn(carry.lastFake) ? [carry.lastFake] : [];
  const s = {
    game: 'fake-artist', cfg: c,
    players: players.map((p) => ({ id: p.id, name: p.name, seat: p.seat, color: p.color })),
    order, host: seatIn(hostPid),
    pens: assignPens(order.map((id) => players.find((p) => p.id === id))),
    phase: 'deal', deadline: null, timerLabel: '',
    roundNo: 0, started: 0, totalRounds: totalRoundsFor(c, n), ending: false,
    // the first QM: where the last game's rotation stopped, else random; then it goes left
    qmPtr: c.qm === 'player' ? (nextQm ? order.indexOf(nextQm) : rint(rng, n)) : -1,
    inkEpoch: 1,
    scores: Object.fromEntries(order.map((id) => [id, 0])),
    wins: Object.fromEntries(order.map((id) => [id, 0])),
    stats: Object.fromEntries(order.map((id) => [id, { fake: 0, fakeWins: 0, caught: 0, qm: 0, spotted: 0 }])),
    lastFakes, history: [], cueAck: '', round: null,   // lastFakes: the last scored round's fakes (antiStreak)
    absent: {},              // pid → true: the host marked the seat absent (public, D4)
  };
  startRound(s, { rng, now, bag });
  return s;
}

function advance(state, ctx) {
  const s = state;
  if (s.deadline == null) return s;
  if (typeof ctx?.now === 'number' && ctx.now < s.deadline) return s;
  upgrade(s);
  if (s.phase === 'draw') advanceTurn(s, ctx, s.cfg.draw === 'paper' ? 'paper' : 'forfeit');   // a timed-out stroke is given up
  else if (s.phase === 'tally') afterTally(s, ctx);
  return s;
}

function canInk(state, pid) {
  const s = state;
  return s.phase === 'draw' && s.cfg.draw === 'phone' && typeof pid === 'string' && pid === drawerOf(s.round);
}

function view(state, pid) {
  const s = state;
  const r = s.round;
  const cfg = s.cfg;
  const seat = typeof pid === 'string' && s.order.includes(pid) ? pid : null;
  const isQm = seat !== null && seat === r.qm;
  const isArtist = seat !== null && r.artists.includes(seat);
  const fakes = fakesOf(r);
  const nFakes = fakeCount(r);
  const isFake = isArtist && fakes.includes(seat);
  const themeKnown = s.phase !== 'qm-input';
  const done = s.phase === 'result' || s.phase === 'over';
  // public once exposed (or once the round is over); a fake nobody exposed stays hidden until the result
  const shown = done ? fakes : exposedOf(r);
  const fakeShown = isFake && shown.includes(seat);
  const drawer = s.phase === 'draw' ? drawerOf(r) : null;

  const v = {
    me: seat,
    phase: s.phase,
    title: `第 ${r.n}${s.totalRounds ? `/${s.totalRounds}` : ''} 局`,
    subtitle: themeKnown ? `主題：${r.theme}${s.phase === 'draw' ? ` · 第 ${lapOf(r)}/${cfg.laps} 圈` : ''}` : `${nameOf(s, r.qm)} 出題`,
    round: { n: r.n, total: s.totalRounds, key: r.key ?? r.n, redo: !!r.redo },
    mode: { draw: cfg.draw, qm: cfg.qm, laps: cfg.laps, tieRule: cfg.tieRule, guess: cfg.guess, scoring: cfg.scoring, endMode: cfg.endMode, target: cfg.target, first: cfg.first },
    qm: r.qm,
    artists: r.artists.slice(),
    // the 💡 sheet's 「呢局有咩角色」 (DESIGN §7.1 re-run #5): how many of each is public, who is not
    // (several fakes: this table's rules for each card, S.rolesFor — the rules sheet's own texts are the one-fake game)
    rolesInPlay: nFakes > 1 ? S.rolesFor(nFakes, { qm: !!r.qm, scoring: cfg.scoring, artists: r.artists.length }) : [
      { id: 'artist', count: Math.max(0, r.artists.length - 1) },
      { id: 'fake', count: 1 },
      ...(r.qm ? [{ id: 'question-master', count: 1 }] : []),
    ],
    seats: s.order.slice(),
    pens: { ...pensOf(s) },
    scores: { ...s.scores },
    wins: { ...winsOf(s) },
    absent: s.order.filter((p) => isAbsent(s, p)),     // public (D4): shown as 💤, never waited on
    theme: themeKnown ? r.theme : null,
    fake: shown[0] ?? null,                            // one fake: the fake once caught; several: the first one public
    fakes: shown.slice(),                              // every fake that is public right now (seat order)
    fakeCount: nFakes,                                 // how many fakes this round has (public from the deal)
    myRole: isQm ? 'question-master' : isArtist && themeKnown ? (isFake ? 'fake' : 'artist') : null,
    mine: null,
    draft: null,
    last: !!s.ending,
  };
  if (s.deadline != null) { v.deadline = s.deadline; v.timerLabel = s.timerLabel; }

  // the card: the same shape for the fake and the real artists (the fake's word is null)
  // (a fake never learns who the other fakes are: its card is the ✕, like with one fake)
  if (themeKnown && isQm) {
    v.mine = { role: 'question-master', theme: r.theme, word: r.word, fake: fakes[0] ?? null, ...(fakes.length > 1 ? { fakes: fakes.slice() } : {}) };
  } else if (themeKnown && isArtist) v.mine = { role: isFake ? 'fake' : 'artist', theme: r.theme, word: isFake ? null : r.word };
  // several fakes: the 💡 sheet's own card says this table's rule (how many fakes, how points move)
  if (nFakes > 1 && v.myRole) v.hintRoleText = S.roleText(v.myRole, nFakes, { scoring: cfg.scoring });
  if (s.phase === 'qm-input' && isQm && r.draft) v.draft = { seq: r.draft.seq, theme: r.draft.theme, word: r.draft.word };

  if (s.phase === 'deal') {
    const looking = here(s, r.artists);
    v.ready = { done: looking.filter((p) => r.acks[p]).length, total: looking.length, mine: seat !== null && !!r.acks[seat] };
  }
  if (s.phase === 'first') v.first = { candidates: here(s, r.artists) };
  // the result: who has tapped 睇完, of the round's seats at the table (D3)
  if (s.phase === 'result') v.seen = { who: readers(s).filter((p) => r.seen?.[p]), total: readers(s).length };

  if (r.turnOrder.length) {
    const counts = {};
    for (const p of r.turnOrder) counts[p] = r.strokes.filter((x) => x.pid === p && x.kind !== 'away').length;
    v.draw = {
      mode: cfg.draw, laps: cfg.laps, total: strokesTotal(s), turn: r.turn, order: r.turnOrder.slice(),
      current: drawer, lap: drawer ? lapOf(r) : cfg.laps, counts, minLen: MIN_STROKE_LEN,
      canDraw: seat !== null && drawer === seat && cfg.draw === 'phone',
      canDone: cfg.draw === 'paper' && seat !== null && (drawer === seat || isQm) && s.phase === 'draw',
    };
  }

  if ((s.phase === 'vote' || s.phase === 'revote') && r.vote) {
    const vt = r.vote;
    const voted = seat !== null && seat in vt.votes;
    const own = vt.mode !== 'point' && !vt.look;          // a ballot of one's own (not 一齊指, not the shared look)
    v.vote = {
      round: vt.round, candidates: vt.candidates.slice(), voters: vt.voters.slice(),
      done: vt.voters.filter((p) => p in vt.votes).length, total: vt.voters.length,
      canVote: own && seat !== null && vt.voters.includes(seat) && !voted,
      mode: vt.mode ?? 'ballot',
      look: !!vt.look,
      countAt: vt.countAt ?? null,
      counts: vt.counts ?? 0,
      countMs: COUNT_MS,
    };
    if (voted) v.vote.myVote = vt.votes[seat];           // null = abstained (autoAct); a pid otherwise
  }

  if (r.tally1 && ['tally', 'guess', 'judge', 'result', 'over'].includes(s.phase)) {
    const pub = (t) => (t ? { counts: { ...t.counts }, top: t.top.slice(), votes: { ...t.votes }, abstained: t.abstained.slice() } : null);
    v.tally = { round1: pub(r.tally1), round2: pub(r.tally2), caught: r.caught, revote: r.revotePending, tieRule: cfg.tieRule };
    // several fakes: who counted as exposed (the N most voted, ties included) and whether the cut was tied
    // (`tied`: the tie on the cut — the second ballot's candidates when there is one)
    if (nFakes > 1) {
      Object.assign(v.tally, { fakes: nFakes, out: r.out ? r.out.slice() : null, tie: !!r.cut?.over, tied: r.cut?.over ? r.cut.edge.slice() : [] });
    }
  }

  let canGuess = false;
  let canJudge = false;
  let sentGuess = false;
  const gs = guessesOf(r);
  if ((s.phase === 'guess' || s.phase === 'judge') && gs.length) {
    const typed = cfg.guess === 'typed';
    // typed: every guess stays hidden until the last exposed fake has sent theirs (nobody copies anybody)
    const open = !(typed && s.phase === 'guess');
    const mineG = gs.find((g) => g.pid === seat);
    canGuess = s.phase === 'guess' && typed && !!mineG && !mineG.sent;
    sentGuess = s.phase === 'guess' && typed && !!mineG?.sent;
    canJudge = seat === r.judge && (s.phase === 'judge' || !typed) && gs.some((g) => g.correct === null);
    v.guess = {
      mode: cfg.guess, judge: r.judge, stage: s.phase === 'guess' && typed ? 'fake' : 'judge',
      text: open ? gs[0].text || null : null, canGuess, canJudge,
      // one phone, spoken (re-run N1): the fake speaks with the phone, then hands it to the judge
      handOver: !typed && !!cfg.passPhone,
      fakes: gs.map((g) => g.pid),                       // who guesses (the exposed fakes: public)
      // one entry per exposed fake: sent or not is public; what it says (and the verdict) once open
      list: gs.map((g) => ({
        pid: g.pid, sent: !!g.sent,
        text: open || g.pid === seat ? g.text || null : null,
        correct: open ? g.correct : null,
        by: open ? g.by : null,
      })),
    };
    // the judge is never an exposed fake; a hidden fake who judges has escaped already and learns the word with the table
    if (seat === r.judge) v.guess.word = r.word;
  }

  if (done && r.rv) v.reveal = JSON.parse(JSON.stringify(r.rv));

  v.hint = S.hintFor({
    phase: s.phase,
    // a seat that sits this round out (it was away when it was dealt) watches like the table
    role: seat === null ? 'table' : isQm ? 'qm' : isArtist ? 'artist' : 'table',
    away: seat !== null && isAbsent(s, seat),
    seen: seat !== null && !!r.seen?.[seat],
    qmName: r.qm ? nameOf(s, r.qm) : '',
    drawMode: cfg.draw,
    drawerIsMe: seat !== null && seat === drawer,
    drawerName: drawer ? nameOf(s, drawer) : '',
    acked: seat !== null && !!r.acks[seat],
    voted: !!v.vote && seat !== null && !v.vote.canVote && v.vote.voters.includes(seat) && v.vote.mode !== 'point' && !v.vote.look,
    canVote: !!v.vote?.canVote,
    point: v.vote?.mode === 'point',
    look: !!v.vote?.look,
    canGuess, canJudge, sentGuess,
    isFake: fakeShown,
    handOver: !!v.guess?.handOver,
    fakeName: v.guess ? v.guess.fakes.map((p) => nameOf(s, p)).join('、') : '',
    judgeName: v.guess ? nameOf(s, r.judge) : '',
    fakes: nFakes,                                       // how many fakes the round has (public)
    many: (v.guess?.fakes.length ?? 0) > 1,              // more than one exposed fake guesses
    last: !!s.ending,
  });
  return v;
}

function cue(state) {
  const c = rawCue(state);
  return c && c.id !== state.cueAck ? c : null;
}

/**
 * Who must look at or touch their phone. The one-phone hints (DESIGN §7.1, read only by a shared phone):
 * `open` = a public one-person step — a stroke (#4: the drawing is the game, everybody watches it) and the spoken
 * guess (#29: the phone lies in the middle so the caught fake can study the picture; the answer stays under the
 * judge's hold-to-peek) — handed over with the public card instead of 「其他人唔好望」; `step` re-gates the same seat
 * for a new turn; `label` names the step on the gate (#30: 「全部投完先好講」 on the ballot walk). 一齊指 and the shared
 * look at the picture call nobody: the phone lies in the middle for the whole table.
 */
function focus(state) {
  const s = state;
  const r = s.round;
  switch (s.phase) {
    case 'qm-input': return { pids: [r.qm], label: '出題' };
    case 'first': return { pids: [r.qm], label: '揀邊個先畫' };
    case 'deal': return { pids: here(s, r.artists).filter((p) => !r.acks[p]), label: '睇卡' };
    case 'draw': return { pids: [drawerOf(r)], open: true, step: `draw:${r.turn}`, label: `畫第 ${r.turn + 1} 筆` };
    case 'vote': case 'revote': {
      const v = r.vote;
      if (v.mode === 'point' || v.look) return null;
      return { pids: v.voters.filter((p) => !(p in v.votes)), step: `vote:${v.round}`, label: v.round === 2 ? '再投 · 全部投完先好講' : '投票 · 全部投完先好講' };
    }
    // spoken guess: on one phone (re-run N1) the card names the caught fake, who speaks with the picture in front of
    // them and then hands the phone to the judge by name (the UI's 「講完 · 交俾 X 判斷」); with phones of their own
    // the judge's phone is the one that matters
    // several exposed fakes: typed — each one still typing, in seat order; spoken — they all speak at once, so the
    // card stays on the first of them (a stable pid list: the phone is not re-gated after each verdict)
    case 'guess': {
      const gs = guessesOf(r);
      if (s.cfg.guess === 'typed') return { pids: gs.filter((g) => !g.sent).map((g) => g.pid), label: '打字估題目' };
      const speaker = gs.find((g) => !isAbsent(s, g.pid))?.pid ?? gs[0]?.pid ?? r.judge;
      return { pids: [s.cfg.passPhone ? speaker : r.judge], open: true, label: '開口估題目' };
    }
    case 'judge': return { pids: [r.judge], step: 'judge', label: '判斷估啱唔啱' };
    default: return null;
  }
}

function legalActions(state, pid) {
  const s = state;
  if (s.phase === 'over' || typeof pid !== 'string' || !s.order.includes(pid) || isAbsent(s, pid)) return [];
  const r = s.round;
  const isQm = pid === r.qm;
  const isArtist = r.artists.includes(pid);
  const out = [];
  switch (s.phase) {
    case 'qm-input':
      if (isQm) out.push({ type: 'qm-random' }, { type: 'qm-set', theme: '動物', word: '貓' }, { type: 'qm-auto' });
      break;
    case 'deal':
      if (isArtist && !r.acks[pid]) out.push({ type: 'ready' });
      break;
    case 'first':
      if (isQm) for (const a of here(s, r.artists)) out.push({ type: 'first', target: a });
      break;
    case 'draw':
      if (pid === drawerOf(r) && s.cfg.draw === 'phone') out.push({ type: 'stroke', length: 120 });
      if (s.cfg.draw === 'paper' && (pid === drawerOf(r) || isQm)) out.push({ type: 'done' });
      break;
    case 'vote': case 'revote': {
      const v = r.vote;
      if (v.look) out.push({ type: 'start-vote' });
      else if (v.mode === 'point') {
        // anybody at the table counts, then enters the pointing (examples: everybody on the first other candidate, or nobody)
        if (v.countAt == null) out.push({ type: 'count' });
        else {
          const at = (voter) => v.candidates.find((c) => c !== voter) ?? null;
          out.push({ type: 'point', votes: Object.fromEntries(v.voters.map((p) => [p, at(p)])) },
            { type: 'point', votes: Object.fromEntries(v.voters.map((p) => [p, null])) });
        }
      } else if (v.voters.includes(pid) && !(pid in v.votes)) for (const t of v.candidates) if (t !== pid) out.push({ type: 'vote', target: t });
      break;
    }
    case 'guess':
      if (s.cfg.guess === 'typed') {
        if (guessesOf(r).some((g) => g.pid === pid && !g.sent)) out.push({ type: 'guess', text: r.word }, { type: 'guess', text: '（亂估）' });
      } else if (pid === r.judge) out.push(...verdicts(r));
      break;
    case 'judge':
      if (pid === r.judge) out.push(...verdicts(r));
      break;
    case 'result':
      if ((isArtist || isQm) && !r.seen?.[pid]) out.push({ type: 'next' });
      break;
    default: break;
  }
  return out;
}

/** What the host does for a stalled seat. Never decides a vote and never hands the fake a win by itself. */
function autoAct(state, pid) {
  const s = state;
  if (s.phase === 'over' || !s.order.includes(pid) || isAbsent(s, pid)) return null;
  const r = s.round;
  switch (s.phase) {
    case 'qm-input': return pid === r.qm ? { type: 'qm-auto' } : null;
    case 'deal': return r.artists.includes(pid) && !r.acks[pid] ? { type: 'ready' } : null;
    case 'first': return pid === r.qm ? { type: 'first', target: here(s, r.artists)[0] } : null;
    case 'draw':
      if (pid !== drawerOf(r)) return null;
      return s.cfg.draw === 'paper' ? { type: 'done' } : { type: 'skip' };
    case 'vote': case 'revote':
      if (r.vote.mode === 'point' || r.vote.look) return null;      // the table's own step: nobody to stand in for
      return r.vote.voters.includes(pid) && !(pid in r.vote.votes) ? { type: 'vote', target: null } : null;
    case 'guess':
      if (s.cfg.guess === 'typed') return guessesOf(r).some((g) => g.pid === pid && !g.sent) ? { type: 'guess', text: '' } : null;
      return pid === r.judge ? verdictFor(r, false) : null;
    case 'judge': return pid === r.judge ? verdictFor(r, false) : null;
    case 'result': return (r.artists.includes(pid) || pid === r.qm) && !r.seen?.[pid] ? { type: 'next' } : null;
    default: return null;
  }
}

/**
 * Is the table really waiting on this seat? (Stall detection: 「阿明斷咗線 — 代佢做／再等」.) The seats in focus: the
 * QM while typing / picking, artists who have not looked, the drawer, voters still to vote, the guesser or the
 * judge — and, on the result, a present seat that has not tapped 睇完 yet (D3). Never during the tally linger.
 */
function blocking(state, pid) {
  const s = state;
  if (typeof pid !== 'string' || isAbsent(s, pid)) return false;
  if (s.phase === 'result') return readers(s).includes(pid) && !s.round.seen?.[pid];
  // a spoken guess waits on the judge's verdict, also while the caught fake holds the one phone (re-run N1)
  if (s.phase === 'guess' && s.cfg.guess !== 'typed') return pid === s.round.judge;
  const f = focus(s);
  return !!f && f.pids.includes(pid);
}

/**
 * Would 呢鋪唔計 (@void-round) do anything right now? A scored round (result) or a finished game is left alone, and
 * the host should hear why instead of 「呢個遊戲唔支援」. Optional hook for the shell:
 * `engine.canVoid?.(state)` → { ok: true } | { ok: false, message } (the shape of a refused lobby op).
 */
function canVoid(state) {
  const s = state;
  // the result screen's button reads 睇總結 when this round decided the game (view.last)
  if (s.phase === 'result') return { ok: false, message: '呢局已經計咗分，大家㩒「睇完」就得' };
  if (s.phase === 'over' || !s.round) return { ok: false, message: '遊戲已經完咗' };
  return { ok: true };
}

function result(state) {
  const s = state;
  if (s.phase !== 'over') return null;
  const nm = namer(s);
  const scoring = s.cfg.scoring === 'none' ? 'none' : 'points';
  const tally = scoring === 'none' ? winsOf(s) : s.scores;   // no points: the most rounds won takes the evening
  const top = Math.max(...s.order.map((id) => tally[id]));
  const winners = s.order.filter((id) => tally[id] === top);
  const lines = [];
  const lastFakes = Array.isArray(s.lastFakes) ? s.lastFakes : typeof s.lastFake === 'string' ? [s.lastFake] : [];

  for (const h of s.history) lines.push(...S.roundBlock(h, nm, s.totalRounds));

  const best = (key, label) => {
    const max = Math.max(...s.order.map((id) => s.stats[id][key]));
    if (max <= 0) return;
    const ids = s.order.filter((id) => s.stats[id][key] === max);
    lines.push(`${label}：${ids.map(nm).join('、')}（${max} 次）`);
  };
  best('fakeWins', '🕶️ 最勁假畫家（做假畫家贏）');
  best('spotted', '🔍 最醒目（一眼睇穿假畫家）');

  return {
    winners,
    summary: S.summaryLine(winners, top, nm, scoring),
    lines,
    points: scoring === 'none' ? {} : { ...s.scores },
    // for the next game of 假畫家 (the room hands it to setup; host only, never shown): rotation + anti-streak
    // (several fakes: all of last round's fakes in `lastFakes`; `lastFake` keeps the first, as it always had one)
    carry: {
      lastFake: lastFakes[0] ?? null,
      nextQm: s.cfg.qm === 'player' && s.qmPtr >= 0 ? s.order[s.qmPtr] : null,
      ...(lastFakes.length > 1 ? { lastFakes: lastFakes.slice() } : {}),
    },
  };
}

export const engine = { setup, act, advance, view, cue, focus, blocking, autoAct, legalActions, result, canInk, canVoid };
