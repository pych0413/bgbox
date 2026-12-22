// ============================================================
// 假畫家 — game UI.   mount(root, api) → { update(view, ctx), destroy() }
//
// Render-from-view: update() may be called with the same view any number of
// times. The theme card and the score strip are persistent (the shell's top
// bar already shows 「第 3 輪 · 主題：動物」 from view.title / view.subtitle); the
// body under them is rebuilt only when (phase, round, role, sub-state) changes,
// so a Cover the player is holding down — or a Canvas under a finger — is
// never torn out from beneath them. Phase hints (view.hint) are NOT shown
// here: the shell shows them only behind 💡.
//
// Two drawing modes (view.mode.draw):
//   📱 phone  — the shared Canvas (DESIGN §15.10): tools 'none', one colour per seat, oneStroke,
//               minStrokeLen. After onStrokeEnd the UI sends { type: 'stroke', length } so the
//               engine advances the turn. Everybody watches the line appear live.
//   📝 paper  — no canvas: the app names whose turn it is and the drawer taps 「畫完」.
//
// Typing happens in exactly two places (the question master's theme + word, and the caught
// fake's guess in 打字 mode). Both go through makeInput(): compositionstart/-end are tracked
// and a string that is still being composed is never submitted (iOS Chinese IME).
//
// Only api.components (Cover, PlayerPicker, Timer, VotePanel, Canvas) and plain DOM are used.
// Flow and wording: docs/games/fake-artist.md.
// ============================================================

import * as S from './script.js?v=20261222200537';
import { COUNT_MS, MIN_STROKE_LEN, TALLY_MS, checkEntry, penColor, strokeLength, textLen } from './game.js?v=20261222200537';

const AWAY = '💤 房主當咗你唔喺度。返咗嚟就叫房主加返你。';

/**
 * One phone (DESIGN §7.1): a drawer who wants to see their card again mid-stroke takes the phone behind a private
 * hand-over card (api.handTo) — the UI is mounted afresh for it, so the request is remembered here, outside the mount:
 * `{ seat, turn, key, at }` of the stroke it was asked for (a stale one — another turn, another round, or too old — never matches).
 */
let peekFor = null;
const PEEK_FRESH_MS = 120_000;     // a request older than this (a stroke skipped meanwhile, a later game) is stale

function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'style') n.style.cssText = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return n;
}

// ---------- colours ----------
//
// Every seat draws with its own pen from game.js PENS (view.pens: distinct, dark enough for the cream sheet).
// penColor (the old "deepen the lobby colour") is only the fallback for a view without pens.

export { penColor };

const DIM_STROKE = '#d9d4c4';      // the strokes of everybody else while one player is highlighted

export function mount(root, api) {
  const { Cover, PlayerPicker, Timer, VotePanel, Canvas } = api.components;
  const nameOf = (pid) => api.players.find((p) => p.id === pid)?.name ?? '?';
  const seatColor = (pid) => api.players.find((p) => p.id === pid)?.color ?? '#f5c518';
  const pen = (pid) => view?.pens?.[pid] ?? penColor(seatColor(pid));
  const noScore = (v) => v?.mode?.scoring === 'none';
  // ---- one phone (DESIGN §7.1) ----
  /** This phone holds 2+ playing seats: the whole table reads it, so it never says 「你」 to them (#20). */
  const shared = () => api.shared === true;
  /** …lying in the middle (no seat on screen): the public table screen. */
  const atTable = () => shared() && api.me == null;
  /** …holding every seated player: one tap there is the table's (U5). */
  const wholeTable = () => atTable() && api.wholeTable === true;
  /** A public one-person step on a shared phone (a stroke, the spoken guess, #4): the screen is everybody's. */
  const openStep = () => shared() && ctx.focus?.open === true;
  /** A table control: from the phone in the middle a whole-table tap (api.tableSend), else the seat's own send. */
  const sendT = (action) => (atTable() ? (ctx.tableLocked ? false : api.tableSend?.(action) ?? false) : api.send(action));
  const seatName = (pid, me) => nameOf(pid) + (pid === me && !shared() ? '（你）' : '');
  const dot = (pid, cls = '') => h('span', { class: `fk-dot ${cls}`.trim(), style: `--seat:${pen(pid)}` });
  // ---- several fakes (config `fakes`): how many is public from the deal; who, once exposed (or at the result) ----
  const namesOf = (list) => list.map(nameOf).join('、');
  const fakeN = (v) => v?.fakeCount ?? 1;
  /** The fakes this view names: the exposed ones during play, all of them on the result (one fake: [fake]). */
  const shownFakes = (v) => (Array.isArray(v?.fakes) && v.fakes.length ? v.fakes : v?.fake ? [v.fake] : []);
  const rvFakes = (rv) => (Array.isArray(rv?.fakes) && rv.fakes.length ? rv.fakes : rv?.fake ? [rv.fake] : []);
  /**
   * The players for a VotePanel, each carrying their PEN colour: a stroke's colour is how the table ties it to a
   * person, so the ballot and the tally must use the same colours as the picture (not the lobby colours).
   * `colorOf: pen` goes along too, for a VotePanel that reads it.
   */
  const penPlayers = () => api.players.map((p) => ({ ...p, color: pen(p.id) }));
  /** 💤 = the host marked the seat absent (public, D4): its turns are skipped and nobody waits on it. */
  const away = (pid) => !!view?.absent?.includes(pid);
  /** The other seats this same phone holds (a passed-round phone): one 睇完 counts for all of them. */
  const deviceMates = () => {
    const dev = api.players.find((p) => p.id === view?.me)?.deviceId;
    return dev ? api.players.filter((p) => p.deviceId === dev && p.id !== view.me).map((p) => p.id) : [];
  };

  let view = null;
  let ctx = {};
  let bodyKey = '';
  let body = null;
  const timers = new Set();    // setTimeout handles owned by the UI

  const later = (fn, ms) => {
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
    return t;
  };
  const cancel = (t) => { if (t != null) { clearTimeout(t); timers.delete(t); } };

  const rerender = () => { if (body && view) body.update(view, ctx); };

  /**
   * Debounce for buttons that send an action: blocks re-taps while the answer is in flight,
   * but lets go after 3.5 s so a dropped message can never lock a player out.
   */
  function sendGuard(onRelease) {
    let on = false;
    return {
      get busy() { return on; },
      fire(send) {
        if (on) return false;
        on = true;
        send();
        later(() => { on = false; onRelease(); }, 3500);
        return true;
      },
    };
  }

  // ---------- persistent chrome ----------

  const themeKicker = h('div', { class: 'fk-theme-kicker', text: '主題' });
  const themeText = h('div', { class: 'fk-theme-text' });
  const themeSub = h('div', { class: 'fk-theme-sub' });
  const themeCard = h('div', { class: 'fk-theme' }, themeKicker, themeText, themeSub);

  const bodyHost = h('div', { class: 'fk-body' });
  const scoreStrip = h('div', { class: 'fk-scores', role: 'list', 'aria-label': '分數' });
  const wrap = h('div', { class: 'fk' }, themeCard, bodyHost, scoreStrip);
  root.replaceChildren(wrap);

  function paintTheme(v) {
    const goal = (v.round.redo ? '重新派過 · ' : '')
      + (noScore(v) ? `共 ${v.round.total} 局 · 唔計分` : v.mode.endMode === 'target' ? `先到 ${v.mode.target} 分` : `共 ${v.round.total} 局`);
    if (v.theme == null) {
      themeText.textContent = '？？？';
      themeSub.textContent = `${v.me === v.qm ? '你出題中' : `等 ${nameOf(v.qm)} 出題`} · ${goal}`;
      themeCard.classList.add('empty');
      return;
    }
    themeCard.classList.remove('empty');
    themeText.textContent = v.theme;
    themeSub.textContent = `${v.qm ? `${nameOf(v.qm)} 出題 · ` : ''}${goal}`;
  }

  /** Points (計分) or rounds won (唔計分) per seat. */
  const totals = (v) => (noScore(v) ? (v.wins ?? {}) : v.scores);
  const totalText = (v, pid) => (noScore(v) ? `${totals(v)[pid] ?? 0} 勝` : `${v.scores[pid]} 分`);

  function paintScores(v) {
    const t = totals(v);
    const delta = noScore(v)
      ? new Map((v.reveal?.winners ?? []).map((pid) => [pid, '贏']))
      : new Map((v.reveal?.deltas ?? []).map((d) => [d.pid, S.sc(d.delta)]));
    const best = Math.max(...Object.values(t));
    const chips = api.players
      .filter((p) => p.id in v.scores)
      .map((p) => {
        const d = delta.get(p.id);
        return h('div', {
          class: 'fk-score' + (p.id === v.me && !shared() ? ' me' : '') + (p.id === v.qm ? ' qm' : '') + (v.phase === 'over' && t[p.id] === best ? ' lead' : ''),
          role: 'listitem', style: `--seat:${pen(p.id)}`,
        },
        h('span', { class: 'fk-score-dot' }),
        h('span', { class: 'fk-score-name', text: (p.id === v.qm ? '🧑‍🎨 ' : '') + p.name + (v.absent?.includes(p.id) ? ' 💤' : '') }),
        h('span', { class: 'fk-score-n', text: noScore(v) ? `${t[p.id] ?? 0}勝` : String(t[p.id]) }),
        d ? h('span', { class: 'fk-score-d up', text: d }) : null);
      });
    scoreStrip.replaceChildren(...chips);
  }

  // ---------- small shared builders ----------

  /** A hold-to-peek card. The same four lines for every role (anti-tell): role · theme · big word · note. */
  function makeCard(backLabel) {
    const roleEl = h('div', { class: 'fk-face-role' });
    const themeEl = h('div', { class: 'fk-face-theme' });
    const wordEl = h('div', { class: 'fk-face-word' });
    const noteEl = h('div', { class: 'fk-face-note' });
    const front = h('div', { class: 'fk-face' }, roleEl, themeEl, wordEl, noteEl);
    const props = { front, backArt: '🎴', backLabel, lockMode: 'none', locked: false };
    const cover = Cover(props);
    return {
      el: cover.el,
      set(face) {
        if (!face) return;
        roleEl.textContent = face.role;
        themeEl.textContent = `主題：${face.theme}`;
        wordEl.textContent = face.word;
        wordEl.classList.toggle('long', textLen(face.word) > 6);
        wordEl.classList.toggle('x', face.word === '✕');
        noteEl.textContent = face.note;
        cover.update(props);
      },
      close: () => cover.close(),
      destroy: () => cover.destroy(),
    };
  }

  function faceFor(v) {
    const m = v.mine;
    if (!m) return null;
    if (m.role === 'question-master') {
      return { role: '🧑‍🎨 你係出題者', theme: m.theme, word: m.word, note: `假畫家：${Array.isArray(m.fakes) ? namesOf(m.fakes) : nameOf(m.fake)}` };
    }
    // several fakes: a fake never learns who the others are; everybody knows how many there are
    const n = fakeN(v);
    if (m.role === 'fake') {
      return { role: '🕶️ 你係假畫家', theme: m.theme, word: '✕',
        note: n > 1 ? `呢局有 ${n} 個假畫家，你唔知其他係邊個。扮到似識就贏。` : '你唔知題目，扮到似識就贏。' };
    }
    return { role: '🎨 你係真畫家', theme: m.theme, word: m.word,
      note: n > 1 ? `呢局有 ${n} 個假畫家。畫到真畫家睇得明，但唔好太明顯。` : '畫到真畫家睇得明，但唔好太明顯。' };
  }

  function makeTimer() {
    let t = null;
    const host = h('div', { class: 'fk-timer' });
    return {
      el: host,
      update(v, c, warnAt) {
        if (v.deadline == null || v.phase === 'tally') {
          if (t) { t.destroy(); t = null; }
          host.hidden = true;
          return;
        }
        host.hidden = false;
        const props = { deadline: v.deadline, now: api.now, label: v.timerLabel ?? '', paused: !!c?.paused, warnAt };
        if (!t) { t = Timer(props); host.append(t.el); } else t.update(props);
      },
      destroy() { if (t) t.destroy(); host.remove(); },
    };
  }

  const waitBlock = (emoji, text) => {
    const t = h('p', { class: 'fk-wait-text', text });
    const e = h('div', { class: 'fk-wait' }, h('div', { class: 'fk-wait-emoji', text: emoji }), t);
    return { el: e, set(s) { t.textContent = s; } };
  };

  function waitingBody(textFn, emoji = '🤔') {
    const w = waitBlock(emoji, '');
    return { el: w.el, update(v) { w.set(textFn(v)); }, destroy() {} };
  }

  /** 「已睇 3/6」 with one pip per seat. */
  function progressBlock(label) {
    const text = h('span', { class: 'fk-progress-text' });
    const pips = h('span', { class: 'fk-progress-pips' });
    const el = h('div', { class: 'fk-progress' }, text, pips);
    let key = '';
    return {
      el,
      set(done, total) {
        const k = `${done}/${total}`;
        if (k === key) return;
        key = k;
        text.textContent = `${label} ${done}/${total}`;
        pips.replaceChildren(...Array.from({ length: total }, (_, i) => h('i', { class: i < done ? 'on' : '' })));
      },
    };
  }

  /** A text input that knows when an IME is mid-composition. `value()` is only trustworthy while `composing` is false. */
  function makeInput({ placeholder, label, onChange }) {
    let composing = false;
    const input = h('input', {
      class: 'fk-input', type: 'text', placeholder, 'aria-label': label,
      autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done',
    });
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => { composing = false; onChange?.(); });
    input.addEventListener('input', (e) => { if (e.isComposing) composing = true; onChange?.(); });
    return {
      el: input,
      get composing() { return composing; },
      value: () => input.value,
      set(text) { if (!composing) input.value = text; },
      focus: () => input.focus(),
      blur: () => input.blur(),
    };
  }

  /**
   * Wire a submit button so that a string still being composed is never sent. A tap on the button moves focus
   * away from the field, and a browser then COMMITS the half-typed pinyin as plain letters — so the button
   * looks at the composition on pointerdown, before that happens, and refuses the tap that interrupted it.
   * The (now committed) letters stay visible in the field for the player to fix, then tap again.
   */
  function submitWhenCommitted(btn, inputs, go) {
    let interrupted = false;
    btn.addEventListener('pointerdown', () => { interrupted = inputs.some((i) => i.composing); }, true);
    btn.addEventListener('click', () => {
      const was = interrupted || inputs.some((i) => i.composing);
      interrupted = false;
      if (was) { api.sfx('deny'); api.toast('仲輸入緊，揀好字先再㩒'); return; }
      go();
    });
  }

  // ---------- the picture ----------

  /**
   * The shared board. `interactive` = this seat may draw when view.draw.canDraw. Viewers get the same
   * Canvas with no pointer handling. The drawer's accepted stroke is turned into { type: 'stroke', length }.
   */
  function makeBoard({ interactive }) {
    const tag = h('div', { class: 'fk-board-tag' });
    const retry = h('button', { class: 'btn btn-ghost btn-sm fk-retry', type: 'button', hidden: true, text: '冇反應？再送一次' });
    const holder = h('div', { class: 'fk-board-holder' });
    const wrapEl = h('div', { class: 'fk-board' }, holder, tag, retry);
    let canvas = null;
    let sentTurn = -1;
    let lastLen = 0;
    let baseTurn = -1;
    let baseCount = 0;
    let fallbackAt = null;
    let retryAt = null;

    const mineEnded = (ink, me) => (ink?.strokes ?? []).filter((s) => s.pid === me && s.end).length;

    function sendStroke(length) {
      const v = view;
      if (!v?.draw?.canDraw) return;
      const t = v.draw.turn;
      if (sentTurn === t) return;
      sentTurn = t;
      lastLen = length;
      api.send({ type: 'stroke', length: Math.max(MIN_STROKE_LEN, Math.round(length)) });
      cancel(retryAt);
      retryAt = later(() => {
        retryAt = null;
        if (view?.phase === 'draw' && view.draw?.turn === t && view.draw.canDraw) { retry.hidden = false; }
      }, 3000);
      paintTag();
    }

    retry.addEventListener('click', () => {
      retry.hidden = true;
      sentTurn = -1;
      sendStroke(lastLen || MIN_STROKE_LEN);
    });

    const callbacks = {
      onInk: (payload) => api.ink(payload),
      onStrokeEnd: ({ length }) => { api.sfx('lock'); sendStroke(length); },
      onShort: () => { api.sfx('deny'); api.toast('一筆太短喇，再畫過'); },
    };

    let noDraw = false;
    function paintTag() {
      const v = view;
      const d = v?.draw;
      if (!interactive || !d || v.phase !== 'draw' || !d.canDraw || noDraw) { tag.hidden = true; return; }
      tag.hidden = false;
      if (sentTurn === d.turn) tag.replaceChildren('✓ 畫完喇，等緊…');
      else tag.replaceChildren(dot(v.me), ' 一筆過畫完，放手就算一筆');
    }

    function fallback(v, c) {
      const d = v.draw;
      if (!d?.canDraw) { baseTurn = -1; retry.hidden = true; return; }
      const count = mineEnded(c.ink, v.me);
      if (baseTurn !== d.turn) { baseTurn = d.turn; baseCount = count; retry.hidden = true; return; }
      if (sentTurn === d.turn || count <= baseCount || fallbackAt != null) return;
      // The Canvas finished a stroke but its callback never reached us: send it from the ink after a beat.
      const t = d.turn;
      fallbackAt = later(() => {
        fallbackAt = null;
        if (!view?.draw?.canDraw || view.draw.turn !== t || sentTurn === t) return;
        const mine = (ctx.ink?.strokes ?? []).filter((s) => s.pid === view.me && s.end);
        const len = strokeLength(mine[mine.length - 1]?.pts ?? []);
        if (len >= MIN_STROKE_LEN) sendStroke(len);
      }, 900);
    }

    return {
      el: wrapEl,
      /**
       * `over` = { ink, colorOf } to show something other than the live picture (result: replay, highlight);
       * `over.noDraw` keeps the pen down for now (a drawer re-reading their card on a shared phone).
       */
      update(v, c, over) {
        const d = v.draw;
        const props = {
          ink: over?.ink ?? c.ink ?? { epoch: 0, strokes: [] },
          canDraw: interactive && !!d?.canDraw && !over?.noDraw,
          tools: 'none',
          color: pen(v.me),
          me: v.me ?? undefined,
          oneStroke: true,
          minStrokeLen: d?.minLen ?? MIN_STROKE_LEN,
          colorOf: pen,
          ...callbacks,
        };
        noDraw = !!over?.noDraw;
        if (!canvas) { canvas = Canvas(props); holder.replaceChildren(canvas.el); } else canvas.update(props);
        paintTag();
        if (interactive && !noDraw) fallback(v, c);
      },
      destroy() {
        cancel(fallbackAt);
        cancel(retryAt);
        canvas?.destroy();
        wrapEl.remove();
      },
    };
  }

  // ---------- bodies ----------

  /** qm-input: the question master types a theme and a word (or rolls one from the bank). */
  function qmInputBody(role) {
    if (role !== 'qm') return waitingBody((x) => `等 ${nameOf(x.qm)} 出題…`, '🧑‍🎨');
    const guard = sendGuard(rerender);
    let lastSeq = 0;
    const err = h('p', { class: 'fk-err' });
    const refresh = () => { err.textContent = ''; goBtn.disabled = !(themeIn.value().trim() && wordIn.value().trim()) || guard.busy; };
    const themeIn = makeInput({ placeholder: '主題（例如：動物）', label: '主題', onChange: refresh });
    const wordIn = makeInput({ placeholder: '題目（例如：大象）', label: '題目', onChange: refresh });
    const diceBtn = h('button', { class: 'btn btn-ghost', type: 'button', text: '🎲 由詞庫抽一個' });
    const goBtn = h('button', { class: 'btn btn-primary btn-lg', type: 'button', text: '出題', disabled: true });
    diceBtn.addEventListener('click', () => { api.sfx('deal'); api.send({ type: 'qm-random' }); });
    submitWhenCommitted(goBtn, [themeIn, wordIn], () => {
      const c = checkEntry(themeIn.value(), wordIn.value());
      if (!c.ok) { err.textContent = c.message; api.sfx('deny'); return; }
      guard.fire(() => { goBtn.disabled = true; api.sfx('deal'); api.send({ type: 'qm-set', theme: c.theme, word: c.word }); });
    });
    const el = h('div', { class: 'fk-stack' },
      h('h2', { class: 'fk-h', text: '你係出題者' }),
      h('p', { class: 'fk-note', text: '主題大家都睇到；題目淨係真畫家知。主題唔可以包住題目。' }),
      h('label', { class: 'fk-field' }, h('span', { text: '主題（公開）' }), themeIn.el),
      h('label', { class: 'fk-field' }, h('span', { text: '題目（秘密）' }), wordIn.el),
      err, diceBtn, goBtn);
    return {
      el,
      update(v) {
        if (v.draft && v.draft.seq !== lastSeq) {
          lastSeq = v.draft.seq;
          themeIn.set(v.draft.theme);
          wordIn.set(v.draft.word);
        }
        refresh();
      },
      destroy() {},
    };
  }

  /** deal: everybody looks at their card (same shape for every role), then taps 睇完喇. */
  function dealBody(role) {
    const card = role !== 'table' ? makeCard('㩒住睇你嘅題目') : null;
    const prog = progressBlock('已睇');
    const guard = sendGuard(rerender);
    const btn = role === 'artist' ? h('button', { class: 'btn btn-primary btn-lg', type: 'button' }) : null;
    btn?.addEventListener('click', () => guard.fire(() => { btn.disabled = true; api.sfx('tap'); api.send({ type: 'ready' }); }));
    const note = h('p', { class: 'fk-note' });
    const el = h('div', { class: 'fk-stack' },
      h('h2', { class: 'fk-h', text: atTable() ? '逐個睇卡' : '睇你張卡' }),   // (the phone in the middle: no 「你」, #20)
      card?.el, btn, prog.el, note);
    return {
      el,
      update(v) {
        card?.set(faceFor(v));
        prog.set(v.ready.done, v.ready.total);
        if (btn) {
          btn.hidden = away(v.me);
          btn.textContent = v.ready.mine ? '✓ 睇完喇 · 等緊其他人' : '睇完喇';
          btn.disabled = v.ready.mine || guard.busy;
        }
        note.textContent = away(v.me) ? AWAY
          : role === 'qm' ? '你知題目同假畫家係邊個。等大家睇完卡，就開始畫。'
          : role === 'table' ? (atTable() ? '部手機逐個傳：輪到嘅人睇自己張卡。' : '大家睇緊自己張卡…')
            : v.ready.mine ? '之後都可以隨時㩒住張卡再睇。' : '㩒住張卡睇，放手就冚返。睇卡嗰陣唔好露出表情。';
      },
      destroy() { card?.destroy(); },
    };
  }

  /** first: the question master picks who draws first (clockwise from there). */
  function firstBody(role) {
    if (role !== 'qm') return waitingBody((x) => `等 ${nameOf(x.qm)} 揀邊個先畫…`, '👆');
    const guard = sendGuard(rerender);
    let sel = [];
    const picker = PlayerPicker({ players: [], me: null, count: 1, exclude: [], selected: [], disabled: false });
    const paint = (v) => picker.update({
      players: api.players.filter((p) => v.first.candidates.includes(p.id)),
      me: v.me, count: 1, exclude: [], selected: sel, disabled: guard.busy,
      onChange(s) { sel = s; },
      confirmLabel: '呢個先畫',
      onConfirm(s) {
        if (!s.length) return;
        guard.fire(() => api.send({ type: 'first', target: s[0] }));
        paint(v);
      },
    });
    const el = h('div', { class: 'fk-stack' },
      h('h2', { class: 'fk-h', text: '邊個先畫？' }),
      h('p', { class: 'fk-note', text: '之後順時針輪流。' }), picker.el);
    return { el, update(v) { paint(v); }, destroy() { picker.destroy(); } };
  }

  /** The row of artists in drawing order, with their stroke dots. */
  function orderChips() {
    const el = h('div', { class: 'fk-order', 'aria-label': '畫畫次序' });
    let key = '';
    return {
      el,
      update(v) {
        const d = v.draw;
        const k = JSON.stringify([d.order, d.current, d.counts, d.laps, v.me, v.absent]);
        if (k === key) return;
        key = k;
        el.replaceChildren(...d.order.map((pid, i) => {
          const done = d.counts[pid] ?? 0;
          return h('div', { class: 'fk-order-chip' + (pid === d.current ? ' now' : '') + (pid === v.me ? ' me' : ''), style: `--seat:${pen(pid)}` },
            h('span', { class: 'fk-order-n', text: String(i + 1) }),
            dot(pid),
            h('span', { class: 'fk-order-name', text: nameOf(pid) }),
            // an absent artist's turns are skipped (D4)
            h('span', { class: 'fk-order-strokes', text: away(pid) ? '💤' : '●'.repeat(done) + '○'.repeat(Math.max(0, d.laps - done)) }));
        }));
      },
    };
  }

  /** draw: whose turn, how many laps are left, the canvas (phone) or the 畫完 button (paper). */
  function drawBody(role) {
    const paper = view.mode.draw === 'paper';
    const head = h('div', { class: 'fk-turn' });
    const sub = h('div', { class: 'fk-turn-sub' });
    const board = paper ? null : makeBoard({ interactive: true });
    const order = orderChips();
    const timer = makeTimer();
    const guard = sendGuard(rerender);
    const doneBtn = paper ? h('button', { class: 'btn btn-primary btn-lg', type: 'button' }) : null;
    doneBtn?.addEventListener('click', () => {
      guard.fire(() => { doneBtn.disabled = true; api.sfx('lock'); api.send({ type: 'done' }); });
    });
    const note = h('p', { class: 'fk-note' });
    const card = role !== 'table' ? makeCard('㩒住睇返我張卡') : null;
    // One phone (#4): a stroke is a public step, so the re-peek card is not on the screen everybody watches. A drawer
    // who forgot the title asks for the phone privately (api.handTo → 「其他人唔好望」), reads it with the pen down, then
    // hands it back to the table with the public card.
    const peekAsk = h('button', { class: 'btn btn-ghost btn-sm fk-peekask', type: 'button', text: '🔒 唔記得題目？' });
    const peekDone = h('button', { class: 'btn btn-primary fk-peekdone', type: 'button', text: '✓ 記得喇 · 交返出嚟畫' });
    const el = h('div', { class: 'fk-stack' }, head, sub, timer.el, board?.el, doneBtn, note, order.el, card?.el, peekDone, peekAsk);
    // The request is taken by the FIRST screen built for that seat after the private hand-over (this mount), and only
    // once: if the drawer puts the phone back with the shell's 📱 擺返中間 instead of 「記得喇」, the public card that
    // follows opens a plain stroke screen, never the card again on a screen the table watches.
    let peekMine = null;             // { turn, key } of the look this mount was handed the phone for
    let peekChecked = false;
    peekAsk.addEventListener('click', () => {
      const v = view;
      if (!v?.me || v.phase !== 'draw') return;
      peekFor = { seat: v.me, turn: v.draw.turn, key: v.round.key, at: api.now() };
      api.sfx('tap');
      if (api.handTo?.(v.me, { why: '睇返張卡' }) !== true) peekFor = null;
    });
    peekDone.addEventListener('click', () => {
      const v = view;
      peekFor = null;
      peekMine = null;
      api.sfx('tap');
      card?.close();
      if (v?.me) api.handTo?.(v.me, { open: true });
      rerender();
    });
    return {
      el,
      update(v, c) {
        const d = v.draw;
        // on a shared phone the table watches this screen: names, never 「輪到你」 (#20)
        const mine = d.current === v.me && !shared();
        const pub = openStep() && role !== 'table';
        if (!peekChecked) {
          peekChecked = true;
          if (peekFor && peekFor.seat === v.me && peekFor.turn === d.turn && peekFor.key === v.round.key
            && api.now() - peekFor.at < PEEK_FRESH_MS) peekMine = { turn: d.turn, key: v.round.key };
          if (peekMine) peekFor = null;
        }
        const peeking = pub && !!peekMine && peekMine.turn === d.turn && peekMine.key === v.round.key;
        head.replaceChildren(mine
          ? h('span', {}, dot(d.current, 'lg'), ' 輪到你畫！')
          : h('span', {}, '輪到 ', dot(d.current, 'lg'), ` ${nameOf(d.current)} 畫`));
        head.classList.toggle('mine', mine);
        sub.textContent = `第 ${d.lap}/${d.laps} 圈 · 第 ${Math.min(d.turn + 1, d.total)}/${d.total} 筆`;
        board?.update(v, c, peeking ? { noDraw: true } : undefined);
        order.update(v);
        timer.update(v, c, [10]);
        if (doneBtn) {
          doneBtn.hidden = !d.canDone;
          doneBtn.textContent = d.current === v.me ? '畫完' : `${nameOf(d.current)} 畫完喇（幫佢㩒）`;
          doneBtn.disabled = guard.busy;
        }
        note.textContent = peeking ? '睇完張卡，㩒「記得喇」將部機交返出嚟，大家一齊睇住你畫。'
          : paper
            ? (d.current === v.me ? '喺紙上用自己嘅筆一筆過畫完（筆唔好離開紙），畫完就㩒「畫完」。' : `等 ${nameOf(d.current)} 喺紙上畫一筆。`)
            : (d.current === v.me ? '' : role === 'qm' ? '你唔使畫，睇住大家畫。' : '');
        note.hidden = !note.textContent;
        if (card) {
          card.el.hidden = pub && !peeking;
          if (card.el.hidden) card.close();
          card.set(faceFor(v));
        }
        peekAsk.hidden = !(pub && !peeking && d.current === v.me);
        peekDone.hidden = !peeking;
      },
      destroy() { board?.destroy(); timer.destroy(); card?.destroy(); },
    };
  }

  /**
   * vote / revote: look at the picture, pick the fake, lock it in. The picture stays full size (this is when the
   * table matches small strokes to people); the ballot is a dense two-column grid under it instead.
   */
  function voteBody(role, sub) {
    const phone = view.mode.draw === 'phone';
    const board = phone ? makeBoard({ interactive: false }) : null;
    const paperNote = !phone ? h('p', { class: 'fk-note', text: '望住張紙，諗吓邊個畫得唔似。' }) : null;
    const guard = sendGuard(rerender);
    const panel = sub === 'voter'
      ? VotePanel({ players: [], candidates: [], me: view.me, allowAbstain: false, allowChange: false, onVote() {} })
      : null;
    const wait = sub !== 'voter' ? waitBlock(role === 'qm' ? '🤫' : '🗳️', '') : null;
    const prog = progressBlock('已投');
    const card = role !== 'table' ? makeCard('㩒住睇返我張卡') : null;
    let panelKey = '';
    const el = h('div', { class: 'fk-stack' },
      h('h2', { class: 'fk-h' }), board?.el, paperNote, panel?.el, wait?.el, prog.el, card?.el);
    const heading = el.firstChild;
    return {
      el,
      update(v, c) {
        const vt = v.vote;
        const second = vt.round === 2;
        // #30: on one phone the ballots go round one by one — nobody says who they picked until the last one is in
        const n = fakeN(v);
        heading.textContent = shared()
          ? (second ? '平票！再投 — 全部投完先好講' : '投票中 — 全部投完先好講')
          : second ? '平票！再投一次' : n > 1 ? `邊個係假畫家？（有 ${n} 個）` : '邊個係假畫家？';
        board?.update(v, c);
        prog.set(vt.done, vt.total);
        if (panel) {
          const props = {
            players: penPlayers(), colorOf: pen, candidates: vt.candidates.filter((id) => id !== v.me), me: v.me,
            myVote: vt.myVote, allowAbstain: false, allowChange: false,
            secretChoice: true,                // D6: your phone says 已投 ✓, never whom — a glance learns nothing
            progress: { done: vt.done, total: vt.total },
            // several fakes: still one vote each — the N most voted are exposed
            title: second ? '只可以喺平票嘅人入面揀' : n > 1 ? `有 ${n} 個假畫家：揀你最肯定嘅一個` : '揀你覺得係假畫家嘅人',
            onVote(target) { guard.fire(() => api.send({ type: 'vote', target })); },
          };
          const k = JSON.stringify([props.candidates, props.myVote ?? '-', props.progress, props.title]);
          if (k !== panelKey) { panelKey = k; panel.update(props); }
          prog.el.hidden = true;
        }
        wait?.set(role === 'qm'
          ? '你知邊個係假畫家，靜靜哋等大家投票。'
          : away(v.me) ? AWAY
          : atTable() ? '部手機會逐個交俾要投嘅人 — 全部投完先好講。'
          : second && !vt.voters.length ? '等緊…'
            : second ? '平票嘅人唔使再投，等其他人揀。'
              : '大家揀緊邊個係假畫家…');
        card?.set(faceFor(v));
      },
      destroy() { board?.destroy(); panel?.destroy(); card?.destroy(); },
    };
  }

  /**
   * The table's vote screen, the same on every phone: the shared look at the finished picture (one phone, secret
   * ballots → 「🗳️ 開始投票」, #2), or 一齊指 (U7): 「▶ 3、2、1，一齊指！」 → the count on every phone at once →
   * 「指！」 → one person enters where every finger points, then confirms with a second tap. Anybody may tap; on the
   * phone in the middle those are whole-table taps (api.tableSend), locked while the 「擺返中間」 card is up (U5).
   */
  function tableVoteBody(role, sub) {
    const phone = view.mode.draw === 'phone';
    const board = phone ? makeBoard({ interactive: false }) : null;
    const paperNote = !phone ? h('p', { class: 'fk-note', text: '望住張紙，諗吓邊個畫得唔似。' }) : null;
    const heading = h('h2', { class: 'fk-h' });
    const note = h('p', { class: 'fk-note' });
    const big = h('div', { class: 'fk-count', 'aria-live': 'polite' });
    const goBtn = h('button', { class: 'btn btn-primary btn-lg fk-go', type: 'button' });
    const rows = h('div', { class: 'fk-point' });
    const okBtn = h('button', { class: 'btn btn-primary btn-lg fk-point-ok', type: 'button' });
    const again = h('button', { class: 'btn btn-ghost btn-sm fk-point-again', type: 'button', text: '↺ 再數一次' });
    const guard = sendGuard(rerender);          // 開始投票 · 3-2-1 · 再數一次
    const okGuard = sendGuard(rerender);        // the entry (its own guard: a count just sent must not lock it)
    let picks = {};                  // 一齊指 entry: voter → pid | null (冇指)
    let rowsKey = '';
    let ticking = null;
    let armed = null;                // the confirm takes two taps (the entry decides the round)
    let forRound = null;
    const el = h('div', { class: 'fk-stack fk-tablevote' }, heading, board?.el, paperNote, note, big, goBtn, rows, okBtn, again);

    const counting = (vt) => vt.countAt != null && api.now() < vt.countAt + (vt.countMs ?? COUNT_MS);
    const full = (vt) => vt.voters.every((p) => p in picks);

    goBtn.addEventListener('click', () => {
      const vt = view?.vote;
      if (!vt) return;
      guard.fire(() => { api.sfx(sub === 'look' ? 'tap' : 'deal'); sendT(sub === 'look' ? { type: 'start-vote' } : { type: 'count' }); });
      rerender();
    });
    again.addEventListener('click', () => {
      picks = {};
      rowsKey = '';
      guard.fire(() => { api.sfx('deal'); sendT({ type: 'count' }); });
      rerender();
    });
    okBtn.addEventListener('click', () => {
      const vt = view?.vote;
      if (!vt || !full(vt)) return;
      if (!armed) {
        armed = later(() => { armed = null; rerender(); }, 3000);
        api.sfx('tap');
        rerender();
        return;
      }
      cancel(armed);
      armed = null;
      const votes = Object.fromEntries(vt.voters.map((p) => [p, picks[p] ?? null]));
      okGuard.fire(() => { api.sfx('lock'); sendT({ type: 'point', votes }); });
      rerender();
    });

    /** One row per voter: who they point at (any candidate but themselves), or 冇指. */
    function paintRows(vt) {
      const k = JSON.stringify([vt.voters, vt.candidates, picks]);
      if (k === rowsKey) return;
      rowsKey = k;
      rows.replaceChildren(...vt.voters.map((voter) => {
        const chip = (target, label) => {
          const on = picks[voter] === target && voter in picks;
          const b = h('button', {
            class: 'fk-point-chip' + (on ? ' on' : ''), type: 'button', 'aria-pressed': on ? 'true' : 'false',
            style: target ? `--seat:${pen(target)}` : null,
          }, target ? dot(target) : null, label);
          b.addEventListener('click', () => { api.sfx('tap'); picks = { ...picks, [voter]: target }; disarm(); rerender(); });
          return b;
        };
        return h('div', { class: 'fk-point-row' },
          h('span', { class: 'fk-point-who' }, dot(voter), h('strong', { text: nameOf(voter) }), ' 指 →'),
          h('span', { class: 'fk-point-chips' },
            ...vt.candidates.filter((c) => c !== voter).map((c) => chip(c, ` ${nameOf(c)}`)),
            chip(null, '冇指')));
      }));
    }
    const disarm = () => { if (armed) { cancel(armed); armed = null; } };

    return {
      el,
      update(v, c) {
        const vt = v.vote;
        const second = vt.round === 2;
        const locked = atTable() && !!c.tableLocked;
        if (vt.round !== forRound) { forRound = vt.round; picks = {}; rowsKey = ''; disarm(); }   // a re-vote starts blank
        board?.update(v, c);
        // keep only picks that still fit this ballot (a seat may have left or come back)
        for (const p of Object.keys(picks)) {
          if (!vt.voters.includes(p) || (picks[p] !== null && !vt.candidates.includes(picks[p]))) { const { [p]: _, ...rest } = picks; picks = rest; }
        }
        const counted = vt.countAt != null && !counting(vt);
        if (sub === 'look') {
          heading.textContent = '畫完喇！';
          note.textContent = '部手機擺喺中間，大家睇清楚幅畫：可以傾，唔好講題目。傾完就開始投票（輪流投，全部投完先好講）。';
          goBtn.textContent = '🗳️ 開始投票';
        } else if (vt.countAt == null) {
          heading.textContent = second ? '平票！再一齊指' : '畫完喇！一齊指';
          note.textContent = second
            ? `${fakeN(v) > 1 ? '唔喺平票入面嘅人' : '只有冇被指嘅人'}指，只可以指 ${vt.candidates.map(nameOf).join('、')}。準備好就㩒，數到「指」大家同時指。`
            : '大家睇清楚幅畫，可以傾，唔好講題目。傾完就㩒，數到「指」大家同時指住你覺得係假畫家嘅人。'
              + (fakeN(v) > 1 ? `有 ${fakeN(v)} 個假畫家：每人指一個最肯定嘅，票數最高嘅 ${fakeN(v)} 個算被揪出。` : '');
          goBtn.textContent = '▶ 3、2、1，一齊指！';
        } else if (!counted) {
          heading.textContent = '準備…';
          note.textContent = '數到「指」，大家同時指住你覺得係假畫家嘅人。';
        } else {
          heading.textContent = '指住唔好郁！';
          note.textContent = `一個人幫大家㩒：每個人指緊邊個（填咗 ${vt.voters.filter((p) => p in picks).length}/${vt.voters.length}）。`;
        }
        // the count runs on every phone from the host's clock
        if (sub === 'point' && vt.countAt != null) {
          const left = vt.countAt + (vt.countMs ?? COUNT_MS) - api.now();
          big.textContent = left > 0 ? String(Math.min(3, Math.ceil(left / 1000))) : '指！';
          big.hidden = false;
          if (left > 0 && ticking == null) ticking = later(() => { ticking = null; rerender(); }, Math.min(250, left));
        } else big.hidden = true;
        goBtn.hidden = !(sub === 'look' || vt.countAt == null);
        goBtn.disabled = guard.busy || locked;
        const entering = sub === 'point' && counted;
        rows.hidden = !entering;
        okBtn.hidden = !entering;
        again.hidden = !entering;
        if (entering) {
          paintRows(vt);
          okBtn.textContent = armed ? '再㩒一次確定' : `✓ 確定（${vt.voters.filter((p) => p in picks).length}/${vt.voters.length}）`;
          okBtn.classList.toggle('armed', !!armed);
          okBtn.disabled = !full(vt) || okGuard.busy || locked;
          again.disabled = guard.busy || locked;
        }
      },
      destroy() { board?.destroy(); cancel(ticking); disarm(); },
    };
  }

  /** tally: the simultaneous reveal, then the verdict. Lingers a few seconds (the engine moves on by itself). */
  function tallyBody() {
    const verdict = h('div', { class: 'fk-verdict' });
    const bar = h('div', { class: 'fk-linger' }, h('i', { style: `animation-duration:${TALLY_MS / 1000}s` }));
    const panel = VotePanel({ players: [], candidates: [], me: null, onVote() {} });
    const note = h('p', { class: 'fk-note' });
    const el = h('div', { class: 'fk-stack fk-tally' }, h('h2', { class: 'fk-h' }), panel.el, verdict, note, bar);
    const heading = el.firstChild;
    let key = '';
    later(() => api.sfx('reveal'), 250);
    return {
      el,
      update(v) {
        const t = v.tally;
        const r = t.round2 ?? t.round1;
        const second = !!t.round2;
        heading.textContent = second ? '再投結果' : '投票結果';
        const k = JSON.stringify([r, second]);
        if (k !== key) {
          key = k;
          const ids = second ? (t.tied?.length ? t.tied : t.round1.top) : v.artists;
          panel.update({ players: penPlayers(), colorOf: pen, candidates: ids, me: v.me, reveal: { counts: r.counts, top: r.top, votes: r.votes } });
        }
        verdict.classList.toggle('caught', t.caught === true);
        verdict.classList.toggle('escaped', t.caught === false);
        verdict.classList.toggle('revote', t.revote === true);
        const n = fakeN(v);
        if (n > 1) {
          // several fakes: the N most voted are exposed (a tie on the cut by the tie rule); name the fakes among them
          const ex = shownFakes(v);
          if (t.revote) verdict.textContent = '⚖️ 平票！其他人喺平票嘅人入面再投一次';
          else if (ex.length) verdict.textContent = `🎯 揪到假畫家：${namesOf(ex)}！`;
          else verdict.textContent = r.top.length ? '😏 假畫家全部逃過一劫…' : '🤷 冇人投票，假畫家全部逃過一劫…';
          const bits = [];
          if (t.tie && t.tied?.length) {
            bits.push(t.revote ? `${namesOf(t.tied)} 平票。`
              : second ? `${namesOf(t.tied)} 平票，再投咗一次。`
                : t.tieRule === 'escape' ? `${namesOf(t.tied)} 平票：舊版規則當冇揪到。` : `${namesOf(t.tied)} 平票：都算被揪出。`);
          }
          if (!t.revote && t.out) bits.push(t.out.length ? `${t.out.length === n ? `票數最高嘅 ${n} 個` : ''}算被揪出：${namesOf(t.out)}。` : '冇人算被揪出。');
          if (!t.revote && ex.length && ex.length < n) bits.push(`仲有 ${n - ex.length} 個假畫家冇被揪出。`);
          note.textContent = bits.join('');
          note.hidden = !note.textContent;
          return;
        }
        if (t.revote) verdict.textContent = '⚖️ 平票！冇被指嘅人再投一次';
        else if (t.caught) verdict.textContent = `🎯 揪到假畫家：${nameOf(v.fake)}！`;
        else verdict.textContent = r.top.length ? '😏 假畫家逃過一劫…' : '🤷 冇人投票，假畫家逃過一劫…';
        const tied = r.top.length > 1;
        note.textContent = !tied ? ''
          : t.tieRule === 'must-guess' && t.caught ? '平票，但假畫家喺最高票入面，所以算揪到。'
            : t.tieRule === 'escape' ? '舊版規則：平票一律當冇揪到。' : '';
        note.hidden = !note.textContent;
      },
      destroy() { panel.destroy(); },
    };
  }

  /** guess / judge: the caught fake's one guess, and who rules on it. */
  function guessBody(role, sub) {
    const banner = h('div', { class: 'fk-verdict caught' });
    const board = view.mode.draw === 'phone' ? makeBoard({ interactive: false }) : null;   // full size: the fake reads it to guess
    const guard = sendGuard(rerender);
    const wrapEl = h('div', { class: 'fk-stack' }, h('h2', { class: 'fk-h', text: '估題目' }), banner);
    const parts = { destroy: [] };
    let boardPlaced = false;
    let paint = () => {};

    if (sub === 'guess') {                                   // I am the fake, typed mode
      const input = makeInput({ placeholder: '你估條題目係咩', label: '你估嘅題目', onChange: () => { sendBtn.disabled = guard.busy || !input.value().trim(); } });
      const sendBtn = h('button', { class: 'btn btn-primary btn-lg', type: 'button', text: '就係呢個！', disabled: true });
      const unsure = h('button', { class: 'btn btn-ghost', type: 'button', text: '我唔知' });
      const submit = (text) => guard.fire(() => { sendBtn.disabled = true; unsure.disabled = true; api.sfx('lock'); api.send({ type: 'guess', text }); });
      submitWhenCommitted(sendBtn, [input], () => {
        const text = input.value().trim();
        if (text) submit(text);
      });
      unsure.addEventListener('click', () => submit(''));
      const several = (view.guess?.fakes?.length ?? 0) > 1;
      wrapEl.append(h('p', { class: 'fk-note', text: several
        ? '你只有一次機會。被揪出嘅假畫家全部打完先會公開；同詞庫答案一樣就自動啱，唔一樣就由判斷嗰個人決定。'
        : '你只有一次機會。同詞庫答案一樣就自動啱；唔一樣就由判斷嗰個人決定。' }),
      h('label', { class: 'fk-field' }, h('span', { text: '你估嘅題目' }), input.el), sendBtn, unsure);
      paint = () => { unsure.disabled = guard.busy; };
    } else if (sub === 'judge' && (view.guess?.fakes?.length ?? 0) > 1) {
      // several exposed fakes: one row per guess, each with its own two-tap 啱 / 錯 (`fake` names whose guess)
      const wordEl = h('div', { class: 'fk-judge-word' });
      const face = h('div', { class: 'fk-judge' }, h('div', { class: 'fk-judge-label', text: '答案係' }), wordEl);
      const peek = view.mode.guess !== 'typed';
      const cover = peek ? Cover({ front: face, backArt: '🎴', backLabel: '㩒住睇答案', lockMode: 'none', locked: false }) : null;
      if (cover) parts.destroy.push(() => cover.destroy());
      const handed = peek && shared() && !!view.guess?.handOver;
      const middle = peek && shared() && !handed;
      const judgeNote = h('p', { class: 'fk-note' });
      let armed = null;                                      // `${pid}|${correct}`: the first tap of a two-tap verdict
      let handle = null;
      const rows = new Map();
      const tap = (pid, correct) => {
        const k = `${pid}|${correct}`;
        if (armed === k) {
          armed = null;
          cancel(handle);
          // each row has its own guard: ruling one guess never locks the next row
          rows.get(pid)?.guard.fire(() => { api.sfx('lock'); api.send({ type: 'verdict', correct, fake: pid }); });
          return;
        }
        armed = k;
        api.sfx('tap');
        rerender();
        cancel(handle);
        handle = later(() => { armed = null; rerender(); }, 3000);
      };
      const rowsEl = h('div', { class: 'fk-judge-rows' }, ...view.guess.fakes.map((pid) => {
        const said = h('span', { class: 'fk-judge-said' });
        const yes = h('button', { class: 'btn btn-primary', type: 'button' });
        const no = h('button', { class: 'btn btn-danger', type: 'button' });
        yes.addEventListener('click', () => tap(pid, true));
        no.addEventListener('click', () => tap(pid, false));
        const btns = h('div', { class: 'fk-judgebtns' }, yes, no);
        const done = h('span', { class: 'fk-judge-done' });
        const row = h('div', { class: 'fk-judge-row', style: `--seat:${pen(pid)}` },
          h('div', { class: 'fk-judge-who' }, dot(pid), h('strong', { text: nameOf(pid) }), said), btns, done);
        rows.set(pid, { said, yes, no, btns, done, guard: sendGuard(rerender) });
        return row;
      }));
      if (middle && board) { wrapEl.append(board.el); boardPlaced = true; }
      wrapEl.append(judgeNote, cover ? h('div', { class: 'fk-judge-peek' }, cover.el) : face, rowsEl);
      paint = (v) => {
        const who = namesOf(v.guess.fakes);
        judgeNote.textContent = handed
          ? `${nameOf(v.guess.judge)}：${who} 講咗佢哋估嘅題目。㩒住睇答案，再逐個㩒啱或者錯。`
          : middle
            ? `部手機擺喺中間俾 ${who} 睇幅畫（答案冚住）；佢哋講完，判斷嗰個先㩒住睇答案，再逐個㩒啱或者錯。`
            : peek ? '你係判斷嗰個人：㩒住張卡睇答案，唔好俾人望到；逐個判。' : '你係判斷嗰個人：只有你睇到答案；逐個判。';
        wordEl.textContent = v.guess?.word ?? '';
        for (const g of v.guess.list ?? []) {
          const row = rows.get(g.pid);
          if (!row) continue;
          const open = g.correct === null;
          row.said.textContent = g.text ? `估：「${g.text}」` : open && !peek ? '' : open ? '（聽佢講）' : '';
          row.btns.hidden = !open;
          row.done.hidden = open;
          row.done.textContent = g.by === 'away' ? '唔喺度，當估錯' : g.by === 'none' ? '冇答，當估錯'
            : g.by === 'match' ? '✅ 同答案一樣' : g.correct ? '✅ 啱' : '❌ 錯';
          row.yes.textContent = armed === `${g.pid}|true` ? '再㩒一下' : '✅ 啱';
          row.no.textContent = armed === `${g.pid}|false` ? '再㩒一下' : '❌ 錯';
          row.yes.classList.toggle('armed', armed === `${g.pid}|true`);
          row.no.classList.toggle('armed', armed === `${g.pid}|false`);
          row.yes.disabled = row.no.disabled = row.guard.busy;
        }
      };
      parts.destroy.push(() => cancel(handle));
    } else if (sub === 'judge') {                            // I rule on it
      const wordEl = h('div', { class: 'fk-judge-word' });
      const saidEl = h('p', { class: 'fk-note' });
      const face = h('div', { class: 'fk-judge' }, h('div', { class: 'fk-judge-label', text: '答案係' }), wordEl);
      // Spoken guess: the caught fake is still thinking, and this phone may lie in the middle of the table (in app-QM
      // mode it is the host's). So the answer hides behind the same hold-to-peek as every other secret, and 啱 / 錯
      // stay outside it. Typed guess: the guess is already locked, so the answer can simply be shown.
      const peek = view.mode.guess !== 'typed';
      const cover = peek ? Cover({ front: face, backArt: '🎴', backLabel: '㩒住睇答案', lockMode: 'none', locked: false }) : null;
      if (cover) parts.destroy.push(() => cover.destroy());
      let armed = null;
      let handle = null;
      const mk = (correct, label, cls) => {
        const b = h('button', { class: `btn btn-lg ${cls}`, type: 'button', text: label });
        b.addEventListener('click', () => {
          if (armed === correct) {
            armed = null;
            cancel(handle);
            guard.fire(() => { api.sfx('lock'); api.send({ type: 'verdict', correct }); });
            return;
          }
          armed = correct;
          api.sfx('tap');
          paintBtns();
          cancel(handle);
          handle = later(() => { armed = null; paintBtns(); }, 3000);
        });
        return b;
      };
      const yes = mk(true, '✅ 啱', 'btn-primary');
      const no = mk(false, '❌ 錯', 'btn-danger');
      const paintBtns = () => {
        yes.textContent = armed === true ? '確定「啱」？再㩒一下' : '✅ 啱';
        no.textContent = armed === false ? '確定「錯」？再㩒一下' : '❌ 錯';
        yes.disabled = no.disabled = guard.busy;
        yes.classList.toggle('armed', armed === true);
        no.classList.toggle('armed', armed === false);
      };
      // #29 one phone, spoken guess: the phone lies in the middle for the caught fake to study the picture (the step is
      // public), so the picture comes first and the answer stays covered until the fake has said the guess. A whole-table
      // phone (re-run N1): the fake spoke with the phone and handed it here behind a private card — the answer first
      const handed = peek && shared() && !!view.guess?.handOver;
      const middle = peek && shared() && !handed;
      const judgeNote = h('p', { class: 'fk-note' });
      if (middle && board) { wrapEl.append(board.el); boardPlaced = true; }
      wrapEl.append(judgeNote,
        cover ? h('div', { class: 'fk-judge-peek' }, cover.el) : face, saidEl,
        h('div', { class: 'fk-judgebtns' }, yes, no));
      paint = (v) => {
        judgeNote.textContent = handed
          ? `${nameOf(v.guess.judge)}：${nameOf(v.fake)} 講咗佢估嘅題目。㩒住睇答案，再㩒啱或者錯。`
          : middle
            ? `部手機擺喺中間俾 ${nameOf(v.fake)} 睇幅畫（答案冚住）；佢講完，判斷嗰個先㩒住睇答案，再㩒啱或者錯。`
            : peek ? '你係判斷嗰個人：㩒住張卡睇答案，唔好俾人望到。' : '你係判斷嗰個人：只有你睇到答案。';
        wordEl.textContent = v.guess?.word ?? '';
        saidEl.textContent = v.guess?.text ? `${nameOf(v.fake)} 估：「${v.guess.text}」（同答案唔完全一樣，你決定算唔算）`
          : handed ? '' : `等 ${nameOf(v.fake)} 大聲講出佢估嘅題目，再㩒啱或者錯。`;
        saidEl.hidden = !saidEl.textContent;
        paintBtns();
      };
      parts.destroy.push(() => cancel(handle));
    } else if (sub === 'fake' && shared() && view.guess?.handOver) {
      // re-run N1, one phone: the card named the caught fake, who studies the picture, says the guess out loud, then
      // hands the phone to the judge by name (a private card: the answer is on the judge's screen). The table reads
      // this screen — names, never 「你」
      const w = waitBlock('🎤', '');
      const handBtn = h('button', { class: 'btn btn-primary btn-lg fk-handjudge', type: 'button' });
      handBtn.addEventListener('click', () => {
        api.sfx('tap');
        if (api.handTo?.(view.guess.judge, { why: '判斷估啱唔啱' }) === false) api.toast?.('交唔到，㩒上面個名揀返判斷嗰個');
      });
      wrapEl.append(w.el, handBtn);
      paint = (v) => {
        const gs = v.guess.fakes ?? [];
        w.set(gs.length > 1
          ? `${namesOf(gs)} 望住幅畫，數三、二、一，一齊大聲講出佢哋估嘅題目（每人得一次機會）。講完就交俾 ${nameOf(v.guess.judge)} 判斷。`
          : `${nameOf(v.fake)} 望住幅畫，大聲講出佢估嘅題目（得一次機會）。講完就交俾 ${nameOf(v.guess.judge)} 判斷。`);
        handBtn.textContent = `講完 · 交俾 ${nameOf(v.guess.judge)} 判斷`;
      };
    } else if ((view.guess?.fakes?.length ?? 0) > 1) {
      // several exposed fakes: who has sent / what each said / how each was ruled (typed texts only once all are in)
      const w = waitBlock(sub === 'fake' ? '🎤' : '🤔', '');
      const listEl = h('div', { class: 'fk-guess-list' });
      wrapEl.append(w.el, listEl);
      paint = (v) => {
        const typed = v.guess?.mode === 'typed';
        const list = v.guess?.list ?? [];
        const mine = list.find((g) => g.pid === v.me);
        const judge = nameOf(v.guess.judge);
        if (sub === 'fake' && typed && v.guess.stage === 'fake') w.set(`你估咗「${mine?.text ?? ''}」。等其他被揪出嘅假畫家打完先公開…`);
        else if (sub === 'fake' && !typed) w.set(`你被揪出喇。同其他被揪出嘅假畫家數三、二、一，一齊大聲講出你估嘅題目，等 ${judge} 逐個判。`);
        else if (typed && v.guess.stage === 'fake') w.set(`${namesOf(v.guess.fakes)} 打緊佢哋估嘅題目，全部打完先公開…`);
        else w.set(typed ? `等 ${judge} 判斷佢哋估啱唔啱…` : `${namesOf(v.guess.fakes)} 一齊大聲講出佢哋估嘅題目，等 ${judge} 逐個判…`);
        listEl.replaceChildren(...list.map((g) => {
          const state = g.correct === true ? (g.by === 'match' ? '✅ 同答案一樣' : '✅ 啱')
            : g.correct === false ? (g.by === 'away' ? '唔喺度，當估錯' : g.by === 'none' ? '冇答，當估錯' : '❌ 錯')
              : g.text ? `估：「${g.text}」` : typed && v.guess.stage === 'fake' ? (g.sent ? '已交 ✓' : '打緊…') : '等判斷…';
          return h('div', { class: 'fk-guess-row', style: `--seat:${pen(g.pid)}` },
            dot(g.pid), h('strong', { text: nameOf(g.pid) }), h('span', { text: ` ${state}` }));
        }));
      };
    } else {
      const w = waitBlock(sub === 'fake' ? '🎤' : '🤔', '');
      wrapEl.append(w.el);
      paint = (v) => {
        const typed = v.guess?.mode === 'typed';
        if (sub === 'fake') w.set(`你被揪出喇。${typed ? '' : '大聲講出你估嘅題目，等判斷嗰個人㩒啱或者錯。'}`);
        else if (v.guess?.text) w.set(`${nameOf(v.fake)} 估：「${v.guess.text}」，等 ${nameOf(v.guess.judge)} 判斷…`);
        else w.set(typed ? `${nameOf(v.fake)} 打緊佢估嘅題目…` : `${nameOf(v.fake)} 大聲講緊佢估嘅題目，等 ${nameOf(v.guess.judge)} 判斷…`);
      };
    }

    if (board && !boardPlaced) wrapEl.append(board.el);     // the action comes first: the picture is for the fake to look at
    return {
      el: wrapEl,
      update(v, c) {
        const gs = v.guess?.fakes ?? [];
        banner.textContent = gs.length > 1
          ? `🕶️ ${namesOf(gs)} 係假畫家！每人有一次機會估題目`
          : `🕶️ ${nameOf(v.fake)} 係假畫家！有一次機會估題目`;
        board?.update(v, c);
        paint(v);
      },
      destroy() { board?.destroy(); for (const f of parts.destroy) f(); },
    };
  }

  /** result: the whole picture with every stroke's owner, the word, the fake, and why points moved. */
  function resultBody(role) {
    const phone = view.mode.draw === 'phone';
    const head = h('div', { class: 'fk-result-head' });
    const facts = h('div', { class: 'fk-facts' });
    const board = phone ? makeBoard({ interactive: false }) : null;
    const legend = h('div', { class: 'fk-legend' });
    const replayBtn = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: '▶ 重播' });
    const turnsEl = !phone ? h('div', { class: 'fk-turns' }) : null;
    const votesEl = h('div', { class: 'fk-votes' });
    let votesKey = '';
    const lines = h('div', { class: 'fk-reveal-lines' });
    const pts = h('div', { class: 'fk-deltas' });
    const guard = sendGuard(rerender);
    // D3: the table moves on once every present seat of the round has tapped 睇完 (the host's 下一步 can force it).
    // The shared phone in the middle taps once for every seat it holds (api.tableSend, §7.1; F7): on a one-phone
    // table 「大家睇完 ✓（一下就得）」, with no waiting list, locked while the 「擺返中間」 card is up (U5)
    const table = atTable();
    const nextBtn = role !== 'table' || table ? h('button', { class: 'btn btn-primary btn-lg', type: 'button', disabled: true }) : null;
    const waitTxt = role === 'table' && !table ? h('p', { class: 'fk-note', text: '睇緊結果…' }) : null;
    const seenTxt = h('p', { class: 'fk-note fk-seen' });

    let hl = null;                   // pid highlighted in the legend
    let replayK = null;              // null = the full picture, n = the first n strokes
    let replayTimer = null;
    let legendKey = '';
    let unlocked = false;

    later(() => api.sfx('reveal'), 600);
    later(() => { unlocked = true; rerender(); }, 2500);       // a stray tap from the previous screen must not skip the result

    const inkFor = (c, artists) => {
      const base = c.ink ?? { epoch: 0, strokes: [] };
      const all = base.strokes.filter((s) => !s.eraser);
      const shown = replayK == null ? all : all.slice(0, replayK);
      const hlIdx = hl ? artists.indexOf(hl) + 1 : 0;
      return {
        epoch: (base.epoch ?? 0) * 1000 + hlIdx,                 // a new epoch makes the Canvas repaint in the new colours
        strokes: shown.map((s) => (hl && s.pid !== hl ? { ...s, color: DIM_STROKE } : s)),
      };
    };

    function stepReplay(total) {
      if (replayK == null) return;
      replayK += 1;
      if (replayK > total) { replayK = null; replayTimer = null; replayBtn.textContent = '▶ 重播'; rerender(); return; }
      rerender();
      replayTimer = later(() => stepReplay(total), 480);
    }
    replayBtn.addEventListener('click', () => {
      cancel(replayTimer);
      replayTimer = null;
      if (replayK != null) { replayK = null; replayBtn.textContent = '▶ 重播'; rerender(); return; }
      const total = (ctx.ink?.strokes ?? []).filter((s) => !s.eraser).length;
      if (!total) return;
      replayK = 0;
      replayBtn.textContent = '⏹ 停';
      rerender();
      replayTimer = later(() => stepReplay(total), 350);
    });

    nextBtn?.addEventListener('click', () => {
      if (table) {
        if (ctx.tableLocked) return;
        guard.fire(() => { nextBtn.disabled = true; sendT({ type: 'next' }); });
        return;
      }
      guard.fire(() => {
        nextBtn.disabled = true;
        const mates = deviceMates();
        api.send(mates.length ? { type: 'next', seats: mates } : { type: 'next' });
      });
    });

    /**
     * Who pointed at whom stays on the result screen (the tally only lingers a few seconds), in pen colours, so the
     * table can still argue 「你點解投阿明？」 after it. Public: every ballot was revealed at the tally.
     */
    function paintVotes(rv, artists) {
      const fk = rvFakes(rv);                                   // every fake of the round (one fake: [fake])
      const k = JSON.stringify([rv.round1, rv.round2, fk]);
      if (k === votesKey) return;
      votesKey = k;
      const seatIdx = (pid) => { const i = artists.indexOf(pid); return i < 0 ? 99 : i; };
      const block = (t, title) => {
        if (!t) return null;
        const by = new Map();
        for (const [voter, target] of Object.entries(t.votes ?? {})) {
          if (target == null) continue;
          if (!by.has(target)) by.set(target, []);
          by.get(target).push(voter);
        }
        const rows = [...by.entries()].sort((a, b) => b[1].length - a[1].length || seatIdx(a[0]) - seatIdx(b[0]));
        return h('div', { class: 'fk-votes-round' },
          h('div', { class: 'fk-votes-title', text: title }),
          rows.length ? null : h('div', { class: 'fk-votes-row dim', text: '冇人投票' }),
          ...rows.map(([target, voters]) => h('div', { class: 'fk-votes-row' + ((t.top ?? []).includes(target) ? ' top' : '') },
            h('span', { class: 'fk-votes-who' }, dot(target), h('strong', { text: nameOf(target) + (fk.includes(target) ? ' 🕶️' : '') })),
            h('span', { class: 'fk-votes-n', text: `${voters.length} 票` }),
            h('span', { class: 'fk-votes-by' }, '← ', ...voters.flatMap((p, i) => [i ? '、' : null, dot(p), ` ${nameOf(p)}`])))),
          t.abstained?.length ? h('div', { class: 'fk-votes-row dim', text: `冇投：${t.abstained.map(nameOf).join('、')}` }) : null);
      };
      votesEl.replaceChildren(...[
        block(rv.round1, rv.round2 ? '🗳️ 第一次投票：邊個投邊個' : '🗳️ 邊個投邊個'),
        block(rv.round2, '🗳️ 再投：邊個投邊個'),
      ].filter(Boolean));
      votesEl.hidden = !rv.round1;
    }

    const el = h('div', { class: 'fk-stack fk-result' },
      head, facts, phone ? h('div', { class: 'fk-legend-row' }, legend, replayBtn) : null, board?.el,
      turnsEl, votesEl, lines, pts, nextBtn ?? waitTxt, seenTxt);

    return {
      el,
      update(v, c) {
        const rv = v.reveal;
        if (!rv) return;
        head.textContent = rv.lines[0];
        head.classList.toggle('fake', rv.fakeSide);
        facts.replaceChildren(...[
          h('div', { class: 'fk-fact big' }, h('span', { class: 'fk-fact-label', text: '題目' }), h('strong', { text: rv.word })),
          h('div', { class: 'fk-fact' }, h('span', { class: 'fk-fact-label', text: '假畫家' }),
            ...rvFakes(rv).flatMap((p, i) => [i ? h('span', { text: '、' }) : null, dot(p), h('strong', { text: nameOf(p) })]).filter(Boolean)),
          rv.qm ? h('div', { class: 'fk-fact' }, h('span', { class: 'fk-fact-label', text: '出題者' }), dot(rv.qm), h('strong', { text: nameOf(rv.qm) })) : null,
        ].filter(Boolean));

        const artists = v.artists;
        if (board) board.update(v, c, { ink: inkFor(c, artists) });
        const fk = rvFakes(rv);
        const lk = JSON.stringify([artists, hl, fk]);
        if (lk !== legendKey) {
          legendKey = lk;
          legend.replaceChildren(...artists.map((pid) => {
            const b = h('button', { class: 'fk-legend-chip' + (hl === pid ? ' on' : ''), type: 'button', style: `--seat:${pen(pid)}`, 'aria-pressed': hl === pid ? 'true' : 'false' },
              dot(pid), h('span', { text: nameOf(pid) + (fk.includes(pid) ? ' 🕶️' : '') }));
            b.addEventListener('click', () => { api.sfx('tap'); hl = hl === pid ? null : pid; rerender(); });
            return b;
          }));
        }
        if (turnsEl) {
          const laps = [];
          for (const t of rv.turns) (laps[t.lap - 1] ||= []).push(t);
          turnsEl.replaceChildren(h('div', { class: 'fk-turns-title', text: '畫畫次序' }),
            ...laps.map((list, i) => h('div', { class: 'fk-turns-lap' },
              h('span', { class: 'fk-turns-lapn', text: `第 ${i + 1} 圈` }),
              ...list.map((t) => h('span', { class: 'fk-turns-chip' + (t.kind === 'forfeit' || t.kind === 'away' ? ' skipped' : ''), style: `--seat:${pen(t.pid)}` },
                dot(t.pid), nameOf(t.pid) + (t.kind === 'forfeit' ? '（放棄）' : t.kind === 'away' ? '（唔喺度）' : ''))))));
        }
        paintVotes(rv, artists);
        lines.replaceChildren(...rv.lines.slice(2).map((l) => h('div', { class: 'fk-reveal-line', text: l })));
        pts.replaceChildren(...v.artists.concat(v.qm ? [v.qm] : []).map((pid) => {
          const pts1 = rv.deltas.find((x) => x.pid === pid)?.delta ?? 0;
          const d = noScore(v) ? ((rv.winners ?? []).includes(pid) ? '贏' : '') : (pts1 ? S.sc(pts1) : '');
          return h('div', { class: 'fk-delta' + (d ? ' up' : ''), style: `--seat:${pen(pid)}` },
            dot(pid), h('span', { class: 'fk-delta-name', text: seatName(pid, v.me) }),
            h('span', { class: 'fk-delta-d', text: d || '·' }),
            h('span', { class: 'fk-delta-t', text: totalText(v, pid) }));
        }));
        const seen = v.seen ?? { who: [], total: 0 };
        const readers = [...v.artists, ...(v.qm ? [v.qm] : [])];
        if (table && nextBtn) {
          const mates = (api.mySeats ?? []).filter((p) => readers.includes(p) && !away(p));
          const done = mates.length > 0 && mates.every((p) => seen.who.includes(p));
          nextBtn.hidden = !mates.length;
          nextBtn.textContent = done ? (wholeTable() ? '✓ 睇完' : '✓ 睇完 · 等緊其他人')
            : wholeTable() ? '大家睇完 ✓（一下就得）' : '睇完 ✓（呢部機嘅人）';
          nextBtn.disabled = !unlocked || guard.busy || done || !!c.tableLocked;
        } else if (nextBtn) {
          const mine = !!v.me && seen.who.includes(v.me);
          const out = away(v.me) || !(v.artists.includes(v.me) || v.me === v.qm);
          nextBtn.hidden = out;
          nextBtn.textContent = mine ? '✓ 睇完 · 等緊其他人' : '睇完 ✓';
          nextBtn.disabled = !unlocked || guard.busy || mine;
        }
        // the same on every phone: 「睇完 3 / 5 · 等緊：阿明、小美 · 齊人就開下一輪」 — not on the one phone of the
        // whole table, where one tap does it
        const left = readers.filter((p) => !seen.who.includes(p) && !away(p));
        seenTxt.hidden = wholeTable();
        seenTxt.textContent = `睇完 ${seen.who.length} / ${seen.total}${left.length ? ` · 等緊：${left.map(nameOf).join('、')}` : ''}`
          + ` · ${v.last ? '齊人就睇總結' : '齊人就開下一局'}`;
      },
      destroy() { cancel(replayTimer); board?.destroy(); },
    };
  }

  function overBody() {
    const list = h('div', { class: 'fk-final' });
    const el = h('div', { class: 'fk-stack' }, h('h2', { class: 'fk-h', text: '遊戲完' }), list);
    return {
      el,
      update(v) {
        const t = totals(v);
        const top = Math.max(...Object.values(t));
        const rows = api.players.filter((p) => p.id in v.scores).sort((a, b) => (t[b.id] ?? 0) - (t[a.id] ?? 0));
        list.replaceChildren(...rows.map((p) => h('div', { class: 'fk-final-row' + (t[p.id] === top ? ' lead' : '') },
          h('span', { text: (t[p.id] === top ? '🏆 ' : '') + p.name }),
          h('span', { class: 'fk-final-n', text: totalText(v, p.id) }))));
      },
      destroy() {},
    };
  }

  /** Which part of a phase this seat is in (the body is rebuilt when it changes). */
  function subOf(v, role) {
    if (v.phase === 'draw') return v.mode.draw;
    if (v.phase === 'vote' || v.phase === 'revote') {
      if (v.vote?.mode === 'point') return 'point';         // 一齊指: the table's screen on every phone
      if (v.vote?.look) return 'look';                      // one phone: the finished picture in the middle first
      return v.vote?.voters.includes(v.me) ? 'voter' : 'watch';
    }
    if (v.phase === 'guess' || v.phase === 'judge') {
      if (v.guess?.canGuess) return 'guess';
      if (v.guess?.canJudge) return 'judge';
      return v.me && shownFakes(v).includes(v.me) ? 'fake' : 'watch';      // an exposed fake (several: any of them)
    }
    return role;
  }

  function makeBody(v, role, sub) {
    switch (v.phase) {
      case 'qm-input': return qmInputBody(role);
      case 'deal': return dealBody(role);
      case 'first': return firstBody(role);
      case 'draw': return drawBody(role);
      case 'vote': case 'revote': return sub === 'point' || sub === 'look' ? tableVoteBody(role, sub) : voteBody(role, sub);
      case 'tally': return tallyBody();
      case 'guess': case 'judge': return guessBody(role, sub);
      case 'result': return resultBody(role);
      default: return overBody();
    }
  }

  // ---------- update / destroy ----------

  return {
    update(nextView, nextCtx) {
      view = nextView;
      ctx = nextCtx ?? {};
      if (!view) return;
      paintTheme(view);
      paintScores(view);

      const role = view.me === null ? 'table' : view.me === view.qm ? 'qm' : 'artist';
      const sub = subOf(view, role);
      const key = `${view.phase === 'revote' ? 'vote' : view.phase === 'judge' ? 'guess' : view.phase}|${view.round.key ?? view.round.n}|${role}|${sub}`;
      if (key !== bodyKey) {
        body?.destroy();
        body = makeBody(view, role, sub);
        bodyHost.replaceChildren(body.el);
        bodyKey = key;
      }
      body.update(view, ctx);
    },
    destroy() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      body?.destroy();
      body = null;
      root.replaceChildren();
    },
  };
}
