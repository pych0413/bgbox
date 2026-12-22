// ============================================================
// script.js — every Cantonese line of 假畫家 that the engine or the UI shares:
// narration cues, phase hints, the reveal explanation and the result blocks.
//
// Pure strings in, strings out. Nothing here may reveal a secret:
//  - cues are spoken from the host phone, so they use public facts only and
//    NEVER the word before the fake's guess is locked (cueResult runs after it);
//  - a phase hint only describes what the viewer does next and is identical for
//    the fake and the real artists (the 💡 sheet is where roles are explained).
// ============================================================

export const sc = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');

const names = (list, nm) => list.map(nm).join('、');

/** Spoken counts (several fakes: 兩個 / 三個). */
const NUM = ['零', '一', '兩', '三', '四', '五'];
export const num = (n) => NUM[n] ?? String(n);

/** The fakes of a reveal object (a round from before several fakes had `fake` alone). */
const fakesIn = (rv) => (Array.isArray(rv?.fakes) && rv.fakes.length ? rv.fakes : rv?.fake ? [rv.fake] : []);
const many = (rv) => fakesIn(rv).length > 1;

/**
 * Several fakes: who failed (exposed and not right) and who did fine (hidden, or right). The artists win only when
 * every fake failed.
 */
export function fates(rv) {
  const fakes = fakesIn(rv);
  const exposed = Array.isArray(rv?.exposed) ? rv.exposed : rv?.caught ? fakes : [];
  const gs = Array.isArray(rv?.guesses) ? rv.guesses : [];
  const right = (f) => gs.some((g) => g.pid === f && g.correct) || (!gs.length && fakes.length === 1 && !!rv?.guess?.correct);
  const failed = fakes.filter((f) => exposed.includes(f) && !right(f));
  return { fakes, exposed, failed, fine: fakes.filter((f) => !failed.includes(f)), hidden: fakes.filter((f) => !exposed.includes(f)) };
}

// ---------- narration cues (spoken: no emoji, no symbols) ----------

const REDO = '上一鋪唔計，重新嚟過。';

export function cueQm(n, qm, redo = false) {
  return `${redo ? REDO : ''}第 ${n} 局，${qm}做出題者。${qm}，請喺手機打一個主題同一個題目，打完㩒出題。`;
}

/** `fakes`: how many fakes (several: they do not know each other either). */
export function cueDeal({ n, theme, qm, redo = false, fakes = 1 }) {
  const who = fakes > 1
    ? `有${num(fakes)}個人係假畫家，佢哋唔知題目，亦唔知${fakes === 2 ? '另一個' : '其他'}假畫家係邊個。`
    : '有一個人係假畫家，佢唔知題目。';
  return `${redo ? REDO : ''}第 ${n} 局。${qm ? `${qm}出題。` : ''}主題係「${theme}」。${who}`
    + '每個人㩒住張卡睇自己嘅，睇完㩒睇完喇。';
}

export function cueFirst(qm) {
  return `${qm}，請揀邊個先畫，之後順時針輪流。`;
}

export function cueDrawStart({ mode, first, laps }) {
  return mode === 'paper'
    ? `大家睇完卡。由${first}開始，順時針每人喺紙上畫一筆，一共畫 ${laps} 圈。畫完就㩒畫完。`
    : `大家睇完卡。由${first}開始，順時針每人畫一筆，一共畫 ${laps} 圈。`;
}

export function cueTurn({ name, lap, laps, lapStart }) {
  return lapStart ? `第 ${lap}/${laps} 圈，輪到${name}。` : `輪到${name}。`;
}

export function cueLap({ lap, laps, first }) {
  return `第 ${lap}/${laps} 圈，由${first}開始。`;
}

/** `pass`: one phone goes round (secret ballots one by one), so no 「三、二、一」 — and nobody talks until the last ballot. */
export function cueVote({ pass = false } = {}) {
  return pass
    ? '輪流投票，投完交俾下一個。全部投完先好講。'
    : '畫完喇！睇清楚幅畫，揀你覺得邊個係假畫家。三、二、一，投！';
}

export function cueRevote({ pass = false, fakes = 1 } = {}) {
  const who = fakes > 1 ? '唔喺平票入面嘅人' : '冇被指嘅人';
  return pass
    ? `平票！${who}輪流再投一次，只可以喺平票嘅人入面揀，全部投完先好講。`
    : `平票！${who}再投一次，只可以喺平票嘅人入面揀。`;
}

/** One phone, secret ballots: the finished picture lies in the middle first. */
export function cueLook() {
  return '畫完喇！部手機擺喺中間，大家睇清楚幅畫，可以傾，但唔好講題目。傾完就開始投票。';
}

/** 一齊指 (U7): look, talk, then the 3-2-1. */
export function cuePoint({ second = false, fakes = 1 } = {}) {
  return second
    ? `平票！${fakes > 1 ? '唔喺平票入面嘅人' : '冇被指嘅人'}再一齊指一次，只可以指平票嘅人。準備好就數三、二、一。`
    : '畫完喇！大家睇清楚幅畫，可以傾，但唔好講題目。傾完就數三、二、一，一齊指住你覺得係假畫家嘅人。';
}

export function cuePointGo() {
  return '三、二、一，指！指住唔好郁。';
}

/**
 * The tally, spoken. Several fakes (`fakes` > 1): `out` = everybody counted as exposed (the N most voted, ties
 * included), `exposed` = the fakes among them, `tied` = the tie on the cut (when it held more than N).
 */
export function cueTally({ top, caught, fake, revote, fakes = 1, exposed = [], out = [], tied = [] }, nm) {
  if (fakes > 1) {
    if (!top.length) return '冇人投票，假畫家全部逃過一劫。';
    if (revote) return `平票：${names(tied, nm)}。其他人要喺佢哋入面再投一次。`;
    const parts = [];
    if (tied.length) parts.push(`${names(tied, nm)}平票。`);
    parts.push(out.length ? `揪出咗${names(out, nm)}。` : '冇人被揪出。');
    if (!exposed.length) parts.push('假畫家全部逃過一劫。');
    else {
      parts.push(`${names(exposed, nm)}係假畫家！`);
      if (exposed.length < fakes) parts.push(`仲有${num(fakes - exposed.length)}個假畫家冇被揪出。`);
    }
    return parts.join('');
  }
  if (!top.length) return '冇人投票，假畫家逃過一劫。';
  const parts = [`最高票係${names(top, nm)}。`];
  if (top.length > 1) parts.push('平票。');
  if (revote) parts.push('冇被指嘅人要再投一次。');
  else if (caught) parts.push(`${nm(fake)}係假畫家！`);
  else parts.push('假畫家逃過一劫。');
  return parts.join('');
}

/**
 * `judge` (one phone, re-run N1): who rules on a spoken guess is named, so the table knows who gets the phone next.
 * `fakes` (several exposed fakes): they all guess at the same time — spoken on a 3-2-1, typed each on a phone.
 */
export function cueGuess({ fake, fakes = null, mode, judge = null }, nm) {
  const list = Array.isArray(fakes) && fakes.length ? fakes : [fake];
  if (list.length > 1) {
    const who = names(list, nm);
    if (mode === 'typed') return `${who}被揪出嚟喇！每人有一次機會，各自喺手機打出你估嘅題目，全部人打完先會公開。`;
    return judge
      ? `${who}被揪出嚟喇！每人有一次機會：望住幅畫，數三、二、一，一齊大聲講出你估嘅題目，講完交俾${nm(judge)}判斷。`
      : `${who}被揪出嚟喇！每人有一次機會：數三、二、一，一齊大聲講出你估嘅題目。`;
  }
  const one = list[0];
  if (mode === 'typed') return `${nm(one)}被揪出嚟喇！${nm(one)}有一次機會，喺手機打出你估嘅題目。`;
  return judge
    ? `${nm(one)}被揪出嚟喇！${nm(one)}有一次機會，望住幅畫大聲講出你估嘅題目，講完交俾${nm(judge)}判斷。`
    : `${nm(one)}被揪出嚟喇！${nm(one)}有一次機會，大聲講出你估嘅題目。`;
}

/** `several`: more than one guess is still waiting for the judge. */
export function cueJudge(judge, several = false) {
  return several ? `${judge}，判斷吓佢哋估啱唔啱。` : `${judge}，判斷吓佢估啱唔啱。`;
}

/** Spoken after the guess is locked: only now may the word be said aloud. */
export function cueResult(rv, nm) {
  if (many(rv)) {
    const f = fates(rv);
    const head = rv.outcome === 'escaped' ? '假畫家贏，冇人揪到佢哋'
      : rv.outcome === 'guess-right' ? '假畫家贏，被揪出嘅都估中題目'
        : rv.outcome === 'split' ? `假畫家贏，因為${names(f.fine, nm)}冇事`
          : '真畫家贏，假畫家全部被揪出，又全部估錯';
    return `${head}。題目係${rv.word}，假畫家係${names(f.fakes, nm)}。${pointsSpoken(rv, nm)}`;
  }
  const head = rv.outcome === 'escaped' ? '假畫家贏，冇人揪到佢'
    : rv.outcome === 'guess-right' ? '假畫家被揪出，但估中題目，所以假畫家贏'
      : '真畫家贏，假畫家估錯題目';
  return `${head}。題目係${rv.word}，假畫家係${nm(rv.fake)}。${pointsSpoken(rv, nm)}`;
}

/** Several fakes: who gets what, in groups (the same points share one sentence). */
function pointsSpokenMany(rv, nm) {
  const out = [];
  const fk = rv.deltas.filter((d) => d.role === 'fake');
  const byPts = new Map();
  for (const d of fk) byPts.set(d.delta, [...(byPts.get(d.delta) ?? []), d.pid]);
  for (const [pts, pids] of byPts) out.push(`${names(pids, nm)}${pids.length > 1 ? '各' : ''}得 ${pts} 分。`);
  const q = rv.deltas.find((d) => d.role === 'qm');
  if (q) out.push(`出題者${nm(q.pid)}得 ${q.delta} 分。`);
  const a = rv.deltas.find((d) => d.role === 'artist');
  if (a) out.push(`每個真畫家得 ${a.delta} 分。`);
  return out.join('');
}

function pointsSpoken(rv, nm) {
  if (rv.scoring === 'none') return '';
  if (many(rv)) return pointsSpokenMany(rv, nm);
  const get = (role) => rv.deltas.filter((d) => d.role === role).map((d) => nm(d.pid));
  if (rv.fakeSide) {
    // 各 only when there are two of them (with a question master); one fake alone 「得 2 分」
    return rv.qm ? `${nm(rv.fake)}，出題者${nm(rv.qm)}各得 2 分。` : `${nm(rv.fake)}得 2 分。`;
  }
  const a = get('artist');
  return a.length ? `每個真畫家得 1 分。` : '';
}

// ---------- phase hints (shown only when a player taps 💡; role-neutral on purpose) ----------

/**
 * One line for a first-timer. `role` is the seat's public place: 'qm' | 'artist' | 'table'.
 * Before the fake is revealed these lines must not depend on who the fake is.
 */
export function hintFor(c) {
  const qm = c.qmName;
  const several = (c.fakes ?? 1) > 1;              // the round has several fakes (public)
  if (c.away && c.phase !== 'over') return '房主當咗你唔喺度；返咗嚟就叫房主加返你。';
  switch (c.phase) {
    case 'qm-input':
      if (c.role === 'qm') return '你係出題者：打主題同題目（或㩒🎲），再㩒「出題」。';
      return `等${qm}出題。主題公開，題目淨係真畫家知。`;
    case 'deal':
      if (c.role === 'qm') return several ? '你知題目同邊幾個係假畫家；等大家睇完卡就開始畫。' : '你知題目同假畫家係邊個；等大家睇完卡就開始畫。';
      if (c.role === 'table') return '大家睇緊自己張卡，齊人就開始畫。';
      return c.acked ? '睇完喇，等其他人睇完卡。' : '㩒住張卡睇題目（假畫家只見到 ✕），睇完㩒「睇完喇」。';
    case 'first':
      return c.role === 'qm' ? '揀邊個先畫，之後順時針輪流。' : `等${qm}揀邊個先畫。`;
    case 'draw':
      if (c.drawerIsMe) {
        return c.drawMode === 'paper'
          ? '輪到你：喺紙上一筆過畫完，再㩒「畫完」。'
          : '輪到你：喺畫板一筆過畫完，放手就算一筆。';
      }
      if (c.role === 'qm') return '你唔使畫，睇住大家畫；假畫家贏，你都贏。';
      return `睇住${c.drawerName}畫；留意邊個畫得唔似。`;
    case 'vote':
      if (c.look) return '大家睇清楚幅畫，可以傾，唔好講題目；傾完㩒「開始投票」，輪流投。';
      if (c.point) return c.role === 'qm' ? '你唔使指，等大家一齊指。' : '傾完就數三、二、一，一齊指住你覺得係假畫家嘅人；一個人㩒邊個指邊個。';
      if (c.role === 'qm') return '你唔使投票，等大家投完。';
      if (c.role === 'table') return '大家揀緊邊個係假畫家。';
      if (c.voted) return '投咗喇，等其他人投完。';
      return several ? `有${num(c.fakes)}個假畫家：揀一個你最肯定嘅；唔可以投自己。` : '揀你覺得係假畫家嘅人再確定；唔可以投自己。';
    case 'revote':
      if (c.point) return `平票：${several ? '唔喺平票入面嘅人' : '冇被指嘅人'}再一齊指一次，只可以指平票嘅人。`;
      return c.canVote ? '平票：喺平票嘅人入面再揀一個。' : `平票：等${several ? '唔喺平票入面嘅人' : '冇被指嘅人'}再投一次。`;
    case 'tally':
      return '睇吓邊個投邊個，幾秒後自動繼續。';
    case 'guess':
    case 'judge':
      // `many`: more than one exposed fake guesses (all at once; typed ones stay hidden until the last is sent)
      if (c.canGuess) return c.many ? '你被揪出：打出你估嘅題目，一次機會；全部人打完先公開。' : '你被揪出：打出你估嘅題目，只有一次機會。';
      if (c.sentGuess) return '打咗喇，等其他被揪出嘅假畫家打完。';
      if (c.canJudge) return c.many ? '聽佢哋估咗乜，逐個判：啱㩒「啱」，唔啱㩒「錯」。' : '聽佢估咗乜，啱就㩒「啱」，唔啱㩒「錯」。';
      // one phone (re-run N1): the fake's screen lies face up in the middle — names, never 「你」
      if (c.isFake && c.handOver) {
        return c.many ? `${c.fakeName}：數三、二、一一齊講出估嘅題目，講完交俾${c.judgeName}判斷。`
          : `${c.fakeName}：望住幅畫大聲講出估嘅題目（得一次機會），講完交俾${c.judgeName}判斷。`;
      }
      if (c.isFake) return c.many ? '你被揪出：同其他被揪出嘅一齊大聲講出你估嘅題目，得一次。' : '你被揪出：大聲講出你估嘅題目，只有一次機會。';
      if (several) return '被揪出嘅假畫家每人估一次；真畫家要個個假畫家都揪出兼估錯先贏。';
      return '假畫家有一次機會估題目：估中佢贏，估錯真畫家贏。';
    case 'result':
      if (c.seen) return c.last ? '等其他人睇完，齊人就睇總結。' : '等其他人睇完，齊人就開下一局。';
      return '睇吓題目、假畫家同邊個贏，睇完㩒「睇完」。';
    default:
      return '玩完喇！睇吓邊個贏同每局發生咩事。';
  }
}

// ---------- the 💡 sheet's role cards, several fakes (this table's rule; the rules sheet describes one fake) ----------

/**
 * One role's text for a round with `n` fakes, written 「做乜：… 點贏：…」 like rules.roles (view.hintRoleText).
 * `scoring` 'none': who wins the round only, no points.
 */
export function roleText(role, n, { scoring = 'points' } = {}) {
  const pts = scoring !== 'none';
  const N = num(n);
  if (role === 'fake') {
    return `做乜：只知主題，唔知題目（你張卡係 ✕）。呢局有${N}個假畫家，你唔知其他係邊個。照樣畫一筆，扮識畫。`
      + `點贏：冇俾人揪出，或者被揪出但估中題目${pts ? '（每個冇事嘅假畫家 +1）' : ''}。只要有一個假畫家冇事，假畫家（同出題者）就贏。`;
  }
  if (role === 'question-master') {
    return `做乜：唔畫、唔投票。打主題同題目，知道${N}個假畫家係邊個，要扮冇嘢。被揪出嘅假畫家估題目，由你判啱定錯。`
      + `點贏：只要有一個假畫家冇事，你就同假畫家一齊贏${pts ? '（每個冇事嘅假畫家，你 +1）' : ''}。`;
  }
  return `做乜：知道主題同題目。呢局有${N}個假畫家。輪到你就一筆過畫一筆，畫到其他真畫家知你識。畫完每人投一票，票數最高嘅 ${n} 個算被揪出。`
    + `點贏：${N}個假畫家都要被揪出兼估錯，真畫家先贏${pts ? '（每個估錯嘅假畫家，每個真畫家 +1）' : ''}。`;
}

/** The 💡 sheet's 「呢局有咩角色」 with `n` fakes: this table's cards (own ids, so the one-fake rules text is not used). */
export function rolesFor(n, { qm = false, scoring = 'points', artists = 0 } = {}) {
  return [
    { id: 'artist-many', name: '真畫家', emoji: '🎨', team: 'good', count: Math.max(0, artists - n), text: roleText('artist', n, { scoring }) },
    { id: 'fake-many', name: '假畫家', emoji: '🕶️', team: 'bad', count: n, text: roleText('fake', n, { scoring }) },
    ...(qm ? [{ id: 'question-master-many', name: '出題者', emoji: '🧑‍🎨', team: 'bad', count: 1, text: roleText('question-master', n, { scoring }) }] : []),
  ];
}

// ---------- reveal explanation (UI + log) ----------

function voteLine(t, nm) {
  const entries = Object.entries(t.counts).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return '冇人投票';
  return entries.map(([pid, n]) => `${nm(pid)} ${n} 票`).join('、');
}

/** One guess, in a line: what was said and how it was ruled. */
function guessLine(g, who, judge, nm) {
  if (g.by === 'away') return `${nm(who)} 唔喺度，冇估到，當估錯。`;
  const said = g.text ? `估「${g.text}」` : '口頭估咗';
  const by = g.by === 'match' ? '，同詞庫答案一樣' : g.by === 'auto' ? '（冇人判，當估錯）' : g.by === 'none' ? '（冇答）' : `，${nm(judge)} 判：${g.correct ? '啱' : '錯'}`;
  return `${nm(who)} ${said}${by}。`;
}

/** Several fakes: the "why" of one finished round (the N most voted are exposed; the artists need every fake to fail). */
function revealLinesMany(rv, nm) {
  const out = [];
  const f = fates(rv);
  const N = f.fakes.length;
  out.push({
    escaped: '🕶️ 假畫家贏：冇人揪到佢哋',
    'guess-right': '🕶️ 假畫家贏：被揪出嘅都估中咗題目',
    split: `🕶️ 假畫家贏：${names(f.fine, nm)} 冇事`,
    'guess-wrong': '🎨 真畫家贏：假畫家全部被揪出，又全部估錯',
  }[rv.outcome]);
  out.push(`題目「${rv.word}」· 主題「${rv.theme}」· 假畫家：${names(f.fakes, nm)}${rv.qm ? ` · 出題者：${nm(rv.qm)}` : ''}`);

  const r1 = rv.round1;
  out.push(`投票：${voteLine(r1, nm)}${r1.abstained.length ? `（${names(r1.abstained, nm)} 冇投）` : ''}`);
  const tied = Array.isArray(rv.tied) ? rv.tied : [];
  if (!r1.top.length) out.push('冇人投票，所以冇人被揪出。');
  else {
    if (tied.length) {
      if (rv.round2) out.push(`平票（${names(tied, nm)}），其他人喺佢哋入面再投一次：${voteLine(rv.round2, nm)}。`);
      else if (rv.tieRule === 'escape') out.push(`平票（${names(tied, nm)}），舊版規則：平票嘅人當冇揪到。`);
      else out.push(`平票（${names(tied, nm)}），平票嘅人都算被揪出。`);
    }
    const outList = Array.isArray(rv.out) ? rv.out : [];
    out.push(outList.length ? `${outList.length === N ? `票數最高嘅 ${N} 個` : ''}算被揪出：${names(outList, nm)}。` : '冇人算被揪出。');
    if (f.exposed.length) out.push(`${names(f.exposed, nm)} 係假畫家，被揪出咗。`);
    if (f.hidden.length) out.push(`${names(f.hidden, nm)} 冇被揪出，逃脫咗。`);
  }

  for (const g of rv.guesses ?? []) out.push(guessLine(g, g.pid, rv.judge, nm));
  if (rv.outcome === 'split') out.push('真畫家要個個假畫家都被揪出兼估錯先贏。');

  if (rv.scoring === 'none') {
    out.push(rv.fakeSide
      ? `唔計分：呢局 ${names(rv.winners, nm)} 贏。`
      : `唔計分：呢局真畫家贏（${names(rv.winners, nm)}）。`);
    return out;
  }
  const parts = [];
  const fk = rv.deltas.filter((d) => d.role === 'fake');
  if (fk.length) parts.push(`假畫家 ${names(fk.map((d) => d.pid), nm)} ${fk.length > 1 ? '各 ' : ''}${sc(fk[0].delta)}`);
  const q = rv.deltas.find((d) => d.role === 'qm');
  if (q) parts.push(`出題者 ${nm(q.pid)} ${sc(q.delta)}`);
  const a = rv.deltas.filter((d) => d.role === 'artist');
  if (a.length) parts.push(`每個真畫家 ${sc(a[0].delta)}（每個估錯嘅假畫家 +1）：${names(a.map((d) => d.pid), nm)}`);
  out.push(parts.length ? `${parts.join('；')}。` : '冇人得分。');
  return out;
}

/** The "why" of one finished round. `rv` is the reveal object built by the engine. */
export function revealLines(rv, nm) {
  if (many(rv)) return revealLinesMany(rv, nm);
  const out = [];
  const head = {
    escaped: '🕶️ 假畫家贏：冇人揪到佢',
    'guess-right': '🕶️ 假畫家贏：被揪出，但估中咗題目',
    'guess-wrong': '🎨 真畫家贏：假畫家估錯題目',
  }[rv.outcome];
  out.push(head);
  out.push(`題目「${rv.word}」· 主題「${rv.theme}」· 假畫家：${nm(rv.fake)}${rv.qm ? ` · 出題者：${nm(rv.qm)}` : ''}`);

  const r1 = rv.round1;
  out.push(`投票：${voteLine(r1, nm)}${r1.abstained.length ? `（${names(r1.abstained, nm)} 冇投）` : ''}`);
  const tied = r1.top.length > 1;
  const fakeIn = r1.top.includes(rv.fake);
  if (!r1.top.length) out.push('冇人投票，所以冇人被揪出。');
  else if (!tied && fakeIn) out.push('假畫家得最多票，被揪出咗。');
  else if (!fakeIn) out.push(`最高票係 ${names(r1.top, nm)}，但${r1.top.length > 1 ? '佢哋都' : '佢'}唔係假畫家，所以假畫家逃脫。`);
  else if (rv.tieRule === 'escape') out.push(`平票（${names(r1.top, nm)}），舊版規則當冇揪到假畫家。`);
  else if (rv.tieRule === 'revote') {
    if (!rv.round2) out.push(`平票（${names(r1.top, nm)}），冇人可以再投，所以照現行規則：假畫家要估題目。`);
    else {
      out.push(`平票（${names(r1.top, nm)}），冇被指嘅人再投一次：${voteLine(rv.round2, nm)}。`);
      const t2 = rv.round2.top;
      if (t2.length === 1) out.push(t2[0] === rv.fake ? '再投之後假畫家得最多票，被揪出。' : `再投之後 ${nm(t2[0])} 得最多票，唔係假畫家，假畫家逃脫。`);
      else out.push('再投仍然平票，照現行規則：假畫家要估題目。');
    }
  } else out.push(`平票（${names(r1.top, nm)}），但假畫家喺最高票入面，所以都要估題目。`);

  if (rv.guess) out.push(guessLine(rv.guess, rv.fake, rv.judge, nm));

  if (rv.scoring === 'none') {
    out.push(rv.fakeSide
      ? `唔計分：呢局 ${names(rv.winners, nm)} 贏。`
      : `唔計分：呢局真畫家贏（${names(rv.winners, nm)}）。`);
  } else if (rv.fakeSide) {
    out.push(rv.qm
      ? `假畫家 ${nm(rv.fake)} 同出題者 ${nm(rv.qm)} 各 +2。`
      : `假畫家 ${nm(rv.fake)} +2。`);
  } else {
    out.push(`每個真畫家 +1：${names(rv.deltas.filter((d) => d.role === 'artist').map((d) => d.pid), nm)}。假畫家${rv.qm ? '同出題者' : ''}冇分。`);
  }
  return out;
}

// ---------- result blocks ----------

const OUTCOME_SHORT = { escaped: '假畫家逃脫', 'guess-right': '被揪出但估中', 'guess-wrong': '估錯，真畫家贏', split: '有假畫家冇事，假畫家贏' };
// several fakes: the same outcomes, said for all of them
const OUTCOME_SHORT_MANY = { escaped: '假畫家全部逃脫', 'guess-right': '被揪出嘅都估中', 'guess-wrong': '全部揪出兼估錯，真畫家贏', split: OUTCOME_SHORT.split };

/** Votes in one short run: 「阿明 3、阿B 1」 (+ how many did not vote). */
function votesShort(t, nm) {
  if (!t) return '';
  const e = Object.entries(t.counts).sort((a, b) => b[1] - a[1]);
  const s = e.length ? e.map(([pid, n]) => `${nm(pid)} ${n}`).join('、') : '冇人投';
  return t.abstained?.length ? `${s}（${t.abstained.length} 人冇投）` : s;
}

/** Several fakes: why, in one line (votes → who was exposed → each guess). */
function whyShortMany(h, nm) {
  const r1 = h.round1;
  const f = fates(h);
  const parts = [`投票：${votesShort(r1, nm)}`];
  if (h.round2) parts.push(`再投：${votesShort(h.round2, nm)}`);
  if (!r1.top.length) parts.push('冇人投票，冇揪到');
  else if (!f.exposed.length) {
    parts.push(h.tied?.length && h.tieRule === 'escape' && !h.round2 ? '平票當冇揪到（舊版）' : h.round2 ? '再投都揪唔到' : '最多票嘅都唔係假畫家');
  } else {
    parts.push(`揪到 ${names(f.exposed, nm)}${f.hidden.length ? `（${names(f.hidden, nm)} 冇被揪出）` : ''}`);
    for (const g of h.guesses ?? []) {
      parts.push(`${nm(g.pid)} ${g.by === 'none' ? '冇估' : g.by === 'away' ? '唔喺度，冇估' : `${g.text ? `估「${g.text}」` : '開口估'}${g.correct ? '，啱' : '，錯'}`}`);
    }
  }
  return `　↳ ${parts.join(' → ')}`;
}

/** Why the round went the way it did, in one line (votes → caught or not → the guess). */
function whyShort(h, nm) {
  if (many(h)) return whyShortMany(h, nm);
  const r1 = h.round1;
  const parts = [`投票：${votesShort(r1, nm)}`];
  if (h.round2) parts.push(`再投：${votesShort(h.round2, nm)}`);
  const tied = r1.top.length > 1 && r1.top.includes(h.fake);
  if (!h.caught) {
    parts.push(!r1.top.length ? '冇人投票，冇揪到'
      : !r1.top.includes(h.fake) ? '最高票唔係假畫家'
        : h.round2 ? '再投都揪唔到' : '平票當冇揪到（舊版）');
  } else {
    parts.push(h.round2 && h.round2.top.length !== 1 ? '再投都平票，都要估'
      : tied && !h.round2 ? '平票都要估，算揪到' : '揪到');
    const g = h.guess;
    if (g) parts.push(g.by === 'none' ? '冇估' : g.by === 'away' ? '唔喺度，冇估' : `${g.text ? `估「${g.text}」` : '開口估'}${g.correct ? '，啱' : '，錯'}`);
  }
  return `　↳ ${parts.join(' → ')}`;
}

/** Two lines per finished round for result.lines (what was hidden during play, and why it ended so). */
export function roundBlock(h, nm, total) {
  const n = `第 ${h.n}${total ? `/${total}` : ''} 局`;
  const fakes = names(fakesIn(h), nm);           // every fake of the round (one fake: just it)
  if (h.voided) {
    const what = h.word ? `「${h.word}」（${h.theme}）· 假畫家：${fakes}` : '未出題';
    const why = h.why === 'absent' && h.absent ? `（${nm(h.absent)} 唔喺度）` : '';
    return [`${n}（作廢，唔計）${what}${h.qm ? ` · 出題：${nm(h.qm)}` : ''}${why}`];
  }
  const gains = h.scoring === 'none'
    ? `${names(h.winners ?? [], nm)} 贏`
    : h.deltas.filter((d) => d.delta !== 0).map((d) => `${nm(d.pid)} ${sc(d.delta)}`).join('、') || '冇人得分';
  const short = (many(h) ? OUTCOME_SHORT_MANY : OUTCOME_SHORT)[h.outcome];
  return [
    `${n} 「${h.word}」（${h.theme}）· 假畫家：${fakes}${h.qm ? ` · 出題：${nm(h.qm)}` : ''} — ${short} · ${gains}`,
    whyShort(h, nm),
  ];
}

export function summaryLine(winners, top, nm, scoring = 'points') {
  if (!winners.length) return '冇人贏';
  if (scoring === 'none') {
    return winners.length === 1 ? `${nm(winners[0])} 贏得最多局（${top} 局）` : `${names(winners, nm)} 一樣咁多，各贏 ${top} 局`;
  }
  if (winners.length === 1) return `${nm(winners[0])} 贏咗，共 ${top} 分`;
  return `${names(winners, nm)} 同分奪冠，各 ${top} 分`;
}

export function overHint() {
  return '玩完喇！睇吓邊個贏同每局發生咩事。';
}
