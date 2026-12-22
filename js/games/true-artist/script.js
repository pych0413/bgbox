// ============================================================
// 真畫家 (true-artist) — every line the players read or hear: narration cues, 💡 hints, the round result and
// the end-of-game recap. HK colloquial Cantonese. PURE (no DOM). Nothing here may name the topic before the result.
// ============================================================

export const STARS = ['', '⭐', '⭐⭐', '⭐⭐⭐'];
export const stars = (level) => STARS[level] ?? '';
export const sc = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');

export const ROLE_NAME = { guesser: '估嘅人', real: '真畫家', fake: '假畫家' };
export const ROLE_EMOJI = { guesser: '🔍', real: '🖼️', fake: '🎭' };

/**
 * The three lines of a hold-to-peek card. Every role's card has the same shape (#16): a role line, one main
 * line, and the category — so the size of a card says nothing.
 */
export function cardFace(mine) {
  if (!mine) return { role: '你今輪唔使畫', main: '睇住大家畫', note: '' };
  const cat = mine.cat ? `類別：${mine.cat}` : '類別：秘密';
  if (mine.role === 'guesser') {
    return { role: '你係估嘅人 🔍', main: mine.topic ? `題目：${mine.topic}` : '你唔知題目', note: cat };
  }
  if (mine.role === 'real') return { role: '你係真畫家 🖼️', main: `題目：${mine.topic}`, note: cat };
  return { role: '你係假畫家 🎭', main: `線索：${mine.clue ?? '？'}`, note: cat };
}

/** What to do with the card, under it (one line, by role). */
export function cardTip(mine) {
  if (!mine) return '';
  if (mine.role === 'guesser') return mine.topic ? '你知道答案，搵邊個畫得最似。' : '等陣睇晒啲畫，揀邊個先係真畫家。';
  if (mine.role === 'real') return '照住題目畫，畫到估嘅人認得出你。';
  return '靠呢條線索估個題目，扮真畫家咁畫。';
}

// ---------- narration ----------

/** 呢輪作廢 / 💤: why the deal is a fresh one, read out (nobody reads the screen in 語音). '' when not a redo. */
export function redoSpoken(redo, nameOf, guesserNow, total) {
  if (!redo) return '';
  const tail = `而家一共 ${total} 輪。`;
  switch (redo.how) {
    case 'away': return `${nameOf(redo.pid)} 唔喺度，重新派過卡。${tail}`;
    case 'stuck': return `${nameOf(redo.guesser)} 嗰輪作廢，${redo.kept ? '佢遲啲先做，' : ''}${nameOf(guesserNow)} 先做估嘅人。${tail}`;
    case 'absent': return `${nameOf(redo.guesser)} 唔喺度，${nameOf(guesserNow)} 做估嘅人。${tail}`;
    default: return `上一手作廢，重新派過卡。${tail}`;
  }
}

/** The same, as a short line on screen over the fresh deal. */
export function redoLine(redo, nameOf, guesserNow) {
  if (!redo) return '';
  switch (redo.how) {
    case 'away': return `🔄 ${nameOf(redo.pid)} 唔喺度，重新派過卡（題目、身份都換晒）`;
    case 'stuck': return `🔄 上一手作廢：${nameOf(guesserNow)} 先做估嘅人${redo.kept ? `，${nameOf(redo.guesser)} 遲啲先做` : ''}`;
    case 'absent': return `🔄 ${nameOf(redo.guesser)} 唔喺度，換 ${nameOf(guesserNow)} 做估嘅人`;
    default: return '🔄 上一手作廢，重新派過卡（題目、身份都換晒）';
  }
}

export function cueDeal({ n, guesser, pass, category, redo = '' }) {
  const cat = category ? `今輪類別係「${category}」。` : '';
  const how = pass ? '部手機逐個傳，睇完㩒「睇好喇」交俾下一位。' : '大家睇自己張卡，睇完㩒「睇好喇」。';
  return `${redo}第 ${n} 輪，${guesser} 做估嘅人。${cat}真畫家知道題目，假畫家各有一條線索。${how}`;
}

export function cueDraw({ secs, paper }) {
  const what = paper ? '大家攞起紙筆，' : '';
  return secs ? `${what}全部畫家一齊畫！有 ${secs} 秒。` : `${what}全部畫家一齊畫！畫好就㩒「畫好喇」。`;
}

export function cueExplain({ mode, first, guesser, paper }) {
  const show = paper ? '夠鐘！大家亮出張紙。' : '夠鐘！大家睇吓啲畫。';
  switch (mode) {
    case 'judge': return `${show}${guesser} 叫人，逐個用一句講吓自己畫咗乜。`;
    case 'free': return `${show}大家自己傾邊個先，逐個用一句講吓自己畫咗乜。`;
    default: return `${show}逐個用一句講吓自己畫咗乜，${first} 先講。`;
  }
}

export function cueNextSpeaker({ name, last }) {
  return last ? `最後一位，${name}。` : `下一位，${name}。`;
}

export function cueGuess({ guesser, shown, paper }) {
  const show = shown ? (paper ? '夠鐘！大家亮出張紙。' : '夠鐘！大家睇吓啲畫。') : '';
  return `${show}${guesser}，邊個先係真畫家？`;
}

export function cueResult(rv, nameOf) {
  const head = `題目係：${rv.topic}！真畫家係 ${nameOf(rv.real)}。`;
  return rv.correct
    ? `${head}${nameOf(rv.guesser)} 估中！兩個人各加 ${rv.d} 分。`
    : `${head}${nameOf(rv.guesser)} 揀咗 ${nameOf(rv.pick)}，俾假畫家呃到，${nameOf(rv.pick)} 加 ${rv.d} 分。`;
}

// ---------- 💡 hints ----------

/** 「而家要做咩」 for every phase and seat. Never names the topic or a clue. */
export function hintFor(c) {
  const g = c.guesserName;
  switch (c.phase) {
    case 'deal':
      if (c.role === 'table') return c.pass ? '部手機逐個傳，每人睇自己張卡。' : '大家睇緊自己張卡。';
      if (c.acked) return '睇好喇，等其他人睇完就開始畫。';
      return c.role === 'guesser' ? '㩒住張卡睇：你係估嘅人，唔使畫。睇完㩒「睇好喇」。'
        : '㩒住張卡睇自己係真定假，記住題目或者線索，睇完㩒「睇好喇」。';
    case 'draw':
      if (c.role === 'guesser') return c.timed ? '大家畫緊，等夠鐘；唔想等可以㩒「夠鐘」。' : '大家畫緊，畫好就會亮畫。';
      if (c.role === 'table') return c.paper ? '大家用紙筆畫，畫完㩒「全部畫好」。' : '大家畫緊。';
      if (c.drawn) return '畫好喇，等其他人。';
      if (c.myRole === 'real') return c.paper ? '照住題目喺張紙度畫，畫好㩒「畫好喇」。' : '照住題目畫，畫好㩒「畫好喇」。';
      return c.paper ? '靠線索喺張紙度畫，扮真畫家，畫好㩒「畫好喇」。' : '靠線索畫，扮真畫家，畫好㩒「畫好喇」。';
    case 'explain':
      if (c.role === 'guesser') {
        if (c.speakOrder === 'judge') return '㩒名叫人講一句；聽夠就㩒「我要揀」。';
        if (c.speakOrder === 'free') return '大家自己傾次序；講完㩒佢個名。聽夠就㩒「我要揀」。';
        return '電話派人逐個講一句；聽夠就㩒「我要揀」。';
      }
      if (c.role === 'table') return '畫家逐個用一句講吓自己畫咗乜。';
      if (c.spokenMe) return '講完喇，等其他人講，之後估嘅人揀。';
      if (c.speakingNow) return '輪到你：用一句講吓你畫咗乜，講完㩒「我講完」。';
      if (c.speakOrder === 'free') return '自己搵機會講一句，講完㩒「我講完」。';
      return c.speakOrder === 'judge' ? `等 ${g} 叫你，再用一句講吓你畫咗乜。` : '等輪到你，用一句講吓你畫咗乜。';
    case 'guess':
      if (c.role === 'guesser') return '揀你覺得係真畫家嗰個，揀咗就改唔到。';
      if (c.role === 'table') return `等 ${g} 揀邊個係真畫家。`;
      return c.myRole === 'real' ? `等 ${g} 揀：揀中你，你同佢都有分。` : `等 ${g} 揀：揀中你就係呃到佢，淨係你有分！`;
    case 'result':
      if (c.role === 'guesser') return `睇吓答案同分數，㩒「${c.last ? '睇總結' : '下一輪'}」繼續。`;
      if (c.pass) return `大家睇完，任何一個㩒「${c.last ? '睇總結' : '下一輪'}」就得。`;
      return `睇吓題目、線索同分數，等 ${g} 繼續。`;
    default:
      return '玩完喇！最高分嘅贏，下面有每輪發生咩事。';
  }
}

// ---------- result lines ----------

export function changeLine(changes, nameOf) {
  if (!changes?.length) return '冇人有分';
  return changes.map((c) => `${nameOf(c.pid)} ${sc(c.delta)}`).join('、');
}

/** The round's result, first line = the verdict. */
export function resultLines(rv, nameOf) {
  const out = [];
  out.push(rv.correct
    ? `🎯 估中！${nameOf(rv.real)} 先係真畫家。`
    : `🎭 估錯！${nameOf(rv.pick)} 係假畫家，真畫家係 ${nameOf(rv.real)}。`);
  out.push(rv.correct
    ? `${nameOf(rv.guesser)} 同 ${nameOf(rv.real)} 各加 ${rv.d} 分。`
    : `${nameOf(rv.pick)} 呃到 ${nameOf(rv.guesser)}，加 ${rv.d} 分。`);
  return out;
}

const WHY = { guessHit: '估中真畫家', realHit: '做真畫家俾人認出', fool: '做假畫家呃到人' };

export function scoreBreakdown(pid, score, history, nameOf, isWinner) {
  const sum = {};
  for (const h of history) for (const p of h.parts ?? []) if (p.pid === pid) sum[p.why] = (sum[p.why] ?? 0) + p.pts;
  const bits = Object.keys(WHY).filter((k) => sum[k]).map((k) => `${WHY[k]} ${sc(sum[k])}`);
  const head = `${isWinner ? '🏆 ' : ''}${nameOf(pid)} ${score} 分`;
  return bits.length ? `${head}：${bits.join('、')}` : `${head}：今鋪冇分`;
}

/** One round in the recap: a heading, the verdict, the topic and every fake's clue. */
export function roundBlock(h, nameOf, total) {
  const lines = [{ h: `第 ${h.n}/${total} 輪 · ${nameOf(h.guesser)} 估` }];
  lines.push(`題目：${h.topic}${h.cat ? `（${h.cat}）` : ''} ${stars(h.d)}`);
  lines.push(h.correct
    ? `🎯 ${nameOf(h.guesser)} 揀中真畫家 ${nameOf(h.real)}`
    : `🎭 ${nameOf(h.guesser)} 揀咗 ${nameOf(h.pick)}；真畫家係 ${nameOf(h.real)}`);
  for (const c of h.clues ?? []) lines.push(`假畫家 ${nameOf(c.pid)}：「${c.clue}」`);
  lines.push(`分數：${changeLine(h.changes, nameOf)}`);
  return lines;
}

export function voidLine(x, nameOf) {
  const who = nameOf(x.guesser);
  switch (x.how) {
    case 'skip': return `💤 第 ${x.n} 輪：${who} 唔喺度，冇做估嘅人`;
    case 'absent': return `💤 第 ${x.n} 輪作廢：估嘅人 ${who} 唔喺度${x.topic ? `（題目：${x.topic}）` : ''}`;
    case 'away': return `💤 第 ${x.n} 輪重新派過：${nameOf(x.pid)} 唔喺度${x.topic ? `（題目：${x.topic}）` : ''}`;
    case 'stuck': return `🗑️ 第 ${x.n} 輪作廢：${who} ${x.kept ? '遲啲先做估嘅人' : '冇做到估嘅人'}${x.topic ? `（題目：${x.topic}）` : ''}`;
    default: return `🗑️ 第 ${x.n} 輪作廢，重新派過${x.topic ? `（題目：${x.topic}）` : ''}`;
  }
}

export function summaryLine(winners, top, nameOf) {
  if (!winners.length) return '冇人贏';
  const names = winners.map(nameOf).join('、');
  return winners.length > 1 ? `${names} 一齊贏 — 每人 ${top} 分` : `${names} 贏 — ${top} 分`;
}
