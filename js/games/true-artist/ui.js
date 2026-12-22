// ============================================================
// 真畫家 (true-artist) — game UI.   mount(root, api) → { update(view, ctx), destroy() }
//
// Render-from-view: update() may be called with the same view any number of times. The category card and the
// score strip are persistent; the body under them is rebuilt only when (phase, round, role) changes, so a Cover
// under a finger or a Canvas mid-stroke is never torn out. Phase hints (view.hint) live behind 💡 only.
//
// Drawing (phone mode, DESIGN §15.10): every painter draws on a full-size Canvas; grid.js maps the strokes into
// the painter's own cell of the round's one picture before api.ink sends them, and maps each cell back to a full
// square to show it — so drawings never enter state, and the keepsake is a tidy grid. 清除 would wipe every
// painter's cell, so it is sent as one undo per stroke of mine.
//
// Only api.components (Cover, PlayerPicker, Timer, Canvas) and plain DOM are used. Wording: docs/games/true-artist.md.
// ============================================================

import * as S from './script.js?v=20261222200537';
import { cellBox, createCellEncoder, minStep, painterInk, pointsOf, strokesOf, inkShare } from './grid.js?v=20261222200537';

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

const EMPTY_INK = { epoch: 0, strokes: [] };

export function mount(root, api) {
  const { Cover, PlayerPicker, Timer, Canvas } = api.components;
  const nameOf = (pid) => api.players.find((p) => p.id === pid)?.name ?? '?';
  const colorOf = (pid) => api.players.find((p) => p.id === pid)?.color ?? 'var(--accent)';
  /** §7.1 #20: a shared phone is read by the whole table, so it never says 「你」 to whoever touched it last. */
  const shared = () => api.shared === true;
  const isMe = (pid, me) => pid != null && pid === me && !shared();
  const seatName = (pid, me) => nameOf(pid) + (isMe(pid, me) ? '（你）' : '');
  const away = (v, pid) => (v.absent ?? []).includes(pid);
  const roundKey = (v) => String(v.round?.key ?? v.round?.n ?? '');

  let view = null;
  let ctx = {};
  let bodyKey = '';
  let body = null;
  const timers = new Set();
  const later = (fn, ms) => {
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
    return t;
  };
  const rerender = () => { if (body && view) body.update(view, ctx); };

  /** Blocks re-taps while an answer is in flight, but lets go after 3.5 s so a dropped message never locks anybody out. */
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

  const catKicker = h('div', { class: 'ta-cat-kicker' });
  const catText = h('div', { class: 'ta-cat-text' });
  const catNote = h('div', { class: 'ta-cat-note' });
  const catCard = h('div', { class: 'ta-cat' }, catKicker, catText, catNote);
  const bodyHost = h('div', { class: 'ta-body' });
  const scoreStrip = h('div', { class: 'ta-scores', role: 'list', 'aria-label': '分數' });
  root.replaceChildren(h('div', { class: 'ta' }, catCard, bodyHost, scoreStrip));

  function paintCategory(v) {
    const done = v.phase === 'result' || v.phase === 'over';
    catKicker.textContent = `類別 · ${S.stars(v.level)} ${v.level} 分`;
    catText.textContent = v.category ?? '？？？';
    catCard.classList.toggle('hidden-cat', !v.category);
    catNote.textContent = done && v.result ? `題目：${v.result.topic}` : '題目淨係真畫家知道';
    catCard.classList.toggle('solved', done && !!v.result);
  }

  function paintScores(v) {
    const delta = new Map((v.result?.changes ?? []).map((c) => [c.pid, c.delta]));
    const best = Math.max(...Object.values(v.scores));
    scoreStrip.replaceChildren(...api.players.filter((p) => p.id in v.scores).map((p) => {
      const d = delta.get(p.id);
      return h('div', {
        class: 'ta-score' + (isMe(p.id, v.me) ? ' me' : '') + (p.id === v.guesser ? ' guesser' : '')
          + (v.phase === 'over' && v.scores[p.id] === best ? ' lead' : ''),
        role: 'listitem', style: `--seat:${p.color ?? '#38bdf8'}`,
      },
      h('span', { class: 'ta-score-dot' }),
      h('span', { class: 'ta-score-name', text: (p.id === v.guesser ? '🔍 ' : '') + p.name + (away(v, p.id) ? ' 💤' : '') }),
      h('span', { class: 'ta-score-n', text: String(v.scores[p.id]) }),
      d ? h('span', { class: 'ta-score-d up', text: S.sc(d) }) : null);
    }));
  }

  // ---------- small builders ----------

  /** A hold-to-peek card: role · topic / clue / 「你唔知題目」 · category. Same three lines for every role. */
  function makeCard(backLabel) {
    const roleEl = h('div', { class: 'ta-face-role' });
    const mainEl = h('div', { class: 'ta-face-main' });
    const noteEl = h('div', { class: 'ta-face-note' });
    const tipEl = h('div', { class: 'ta-face-tip' });   // what to do, by role: only ever inside the revealed card
    const front = h('div', { class: 'ta-face' }, roleEl, mainEl, noteEl, tipEl);
    const props = { front, backArt: '🃏', backLabel, lockMode: 'none', locked: false };
    const cover = Cover(props);
    return {
      el: cover.el,
      set(mine) {
        const f = S.cardFace(mine);
        roleEl.textContent = f.role;
        mainEl.textContent = f.main;
        noteEl.textContent = f.note;
        tipEl.textContent = S.cardTip(mine);
        cover.update(props);
      },
      destroy: () => cover.destroy(),
    };
  }

  /**
   * The re-peek card in the 估嘅人's public steps (explain, guess). A painter is on screen behind a private gate (own
   * phone, or a shared phone's hand-picked seat), so it keeps its card. The 估嘅人's screen on a shared phone lies face
   * up for the table (focus.open, §7.1 #4): no card there — with 估嘅人都知道題目 it would show the topic to everybody.
   */
  const ownCard = (role) => (role === 'painter' || (role === 'guesser' && !shared()) ? makeCard('㩒住睇返張卡') : null);

  function makeTimer() {
    let t = null;
    const host = h('div', { class: 'ta-timer' });
    return {
      el: host,
      update(v, c, warnAt) {
        if (v.deadline == null) {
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

  /** A button that needs a second tap within 3 s. */
  function confirmButton({ cls, label, armedLabel, onConfirm }) {
    let armed = false;
    let handle = null;
    const btn = h('button', { class: cls, type: 'button' });
    const paint = () => { btn.textContent = armed ? armedLabel : label(); btn.classList.toggle('armed', armed); };
    btn.addEventListener('click', () => {
      if (armed) { armed = false; clearTimeout(handle); paint(); onConfirm(); return; }
      armed = true;
      paint();
      handle = later(() => { armed = false; paint(); }, 3000);
    });
    paint();
    return { el: btn, paint, destroy() { clearTimeout(handle); btn.remove(); } };
  }

  const waitBlock = (emoji) => {
    const t = h('p', { class: 'ta-wait-text' });
    const el = h('div', { class: 'ta-wait' }, h('div', { class: 'ta-wait-emoji', text: emoji }), t);
    return { el, set(s) { t.textContent = s; } };
  };

  function redoNote() {
    const el = h('p', { class: 'ta-redo', role: 'status' });
    return { el, update(v) { const t = S.redoLine(v.redo, nameOf, v.guesser); el.textContent = t; el.hidden = !t; } };
  }

  /**
   * Every painter's drawing (phone mode), labelled by name; tap a tile to see it big. Paper mode: one line telling
   * everybody to show their paper. `labelOf(pid, v)` → extra text under the name (the role, after the result).
   */
  function makeGallery(labelOf = () => '') {
    const zoomHost = h('div', { class: 'ta-zoom' });
    const grid = h('div', { class: 'ta-grid' });
    const paperNote = h('div', { class: 'ta-paper', text: '🖼️ 大家亮出張紙！' });
    const el = h('div', { class: 'ta-gallery' }, paperNote, zoomHost, grid);
    zoomHost.hidden = true;
    let tiles = new Map();      // pid → { el, cv, label }
    let tileSig = '';
    let zoomed = null;
    let zoomCv = null;
    let last = null;

    function inkFor(v, c, pid) {
      const i = v.painters.indexOf(pid);
      return i < 0 ? EMPTY_INK : painterInk(c?.ink ?? EMPTY_INK, pid, cellBox(i, v.painters.length));
    }
    const viewProps = (ink) => ({ ink, canDraw: false, tools: 'none', colorOf });

    function paintZoom(v, c) {
      if (!zoomed || !v.painters.includes(zoomed)) {
        zoomHost.hidden = true;
        zoomCv?.destroy();
        zoomCv = null;
        zoomHost.replaceChildren();
        zoomed = null;
        return;
      }
      zoomHost.hidden = false;
      if (!zoomCv) {
        zoomCv = Canvas(viewProps(inkFor(v, c, zoomed)));
        const close = h('button', { class: 'btn btn-ghost btn-sm ta-zoom-close', type: 'button', text: '✕ 細返' });
        close.addEventListener('click', () => { zoomed = null; if (last) paintZoom(last.v, last.c); });
        zoomHost.replaceChildren(
          h('div', { class: 'ta-zoom-head' },
            h('span', { class: 'ta-zoom-name', style: `--seat:${colorOf(zoomed)}`, text: seatName(zoomed, v.me) + labelOf(zoomed, v) }),
            close),
          zoomCv.el);
      } else zoomCv.update(viewProps(inkFor(v, c, zoomed)));
    }

    return {
      el,
      update(v, c) {
        last = { v, c };
        const paper = v.drawMode !== 'phone';
        paperNote.hidden = !paper;
        grid.hidden = paper;
        if (paper) { zoomHost.hidden = true; return; }
        const sig = JSON.stringify([v.painters, v.me, v.result ? v.result.real : null]);
        if (sig !== tileSig) {
          tileSig = sig;
          for (const t of tiles.values()) t.cv.destroy();
          tiles = new Map();
          grid.replaceChildren(...v.painters.map((pid) => {
            const cv = Canvas(viewProps(inkFor(v, c, pid)));
            const label = h('div', { class: 'ta-tile-name', style: `--seat:${colorOf(pid)}` });
            const tile = h('button', { class: 'ta-tile', type: 'button', 'aria-label': `睇大 ${nameOf(pid)} 幅畫` }, cv.el, label);
            tile.addEventListener('click', () => {
              zoomCv?.destroy();
              zoomCv = null;
              zoomed = zoomed === pid ? null : pid;
              api.sfx('tap');
              if (last) paintZoom(last.v, last.c);
            });
            tiles.set(pid, { el: tile, cv, label });
            return tile;
          }));
        }
        for (const [pid, t] of tiles) {
          t.cv.update(viewProps(inkFor(v, c, pid)));
          t.label.textContent = seatName(pid, v.me) + labelOf(pid, v) + (away(v, pid) ? ' 💤' : '');
          t.el.classList.toggle('real', !!v.result && v.result.real === pid);
          t.el.classList.toggle('picked', !!v.result && v.result.pick === pid);
        }
        paintZoom(v, c);
      },
      destroy() { for (const t of tiles.values()) t.cv.destroy(); zoomCv?.destroy(); el.remove(); },
    };
  }

  // ---------- bodies ----------

  /** `deal`: every seat of the round holds its card and taps 睇好喇; the table phone waits. */
  function dealBody(role) {
    const redo = redoNote();
    const card = role !== 'table' ? makeCard('㩒住睇卡') : null;
    const tip = h('p', { class: 'ta-note' });
    const guard = sendGuard(rerender);
    const readyBtn = role !== 'table' ? h('button', { class: 'btn btn-primary btn-lg', type: 'button' }) : null;
    readyBtn?.addEventListener('click', () => {
      guard.fire(() => { readyBtn.disabled = true; api.sfx('tap'); api.send({ type: 'ready' }); });
    });
    const wait = waitBlock(role === 'table' ? '📱' : '🃏');
    const el = h('div', { class: 'ta-stack' }, redo.el, h('h2', { class: 'ta-h', text: '睇卡' }), card?.el, tip, readyBtn, wait.el);
    api.sfx('deal');
    return {
      el,
      update(v) {
        redo.update(v);
        const d = v.deal ?? { done: 0, total: 0, mine: false };
        if (card) {
          card.set(v.mine);
          tip.textContent = '㩒住上面張卡睇你嘅身份，睇完㩒「睇好喇」。';   // the same for every seat: role advice is inside the card
        } else tip.textContent = v.passPhone ? '部手機逐個傳：㩒住張卡睇，睇完㩒「睇好喇」交俾下一位。' : '大家睇緊自己張卡。';
        if (readyBtn) {
          readyBtn.hidden = d.mine;
          readyBtn.textContent = '睇好喇 ✓';
          readyBtn.disabled = guard.busy;
        }
        wait.el.hidden = role !== 'table' && !d.mine;
        wait.set(d.mine ? `睇好喇，等其他人（${d.done}/${d.total}）` : `睇緊卡…（${d.done}/${d.total}）`);
      },
      destroy() { card?.destroy(); },
    };
  }

  /** The painter's own drawing board (phone mode): full tools, strokes go into my cell of the picture. */
  function makeBoard() {
    const host = h('div', { class: 'ta-board' });
    const meter = h('p', { class: 'ta-meter', role: 'status' });
    meter.hidden = true;
    const el = h('div', { class: 'ta-board-wrap' }, host, meter);
    let cv = null;
    let encSig = '';
    let encode = null;
    let wasFull = false;
    return {
      el,
      update(v, c) {
        const i = v.painters.indexOf(v.me);
        if (i < 0) return;
        const box = cellBox(i, v.painters.length);
        const sig = `${roundKey(v)}|${i}|${v.painters.length}`;
        if (sig !== encSig) { encSig = sig; encode = createCellEncoder(box, { step: minStep(v.painters.length), limit: () => inkShare(view?.painters?.length ?? 1) - pointsOf(ctx?.ink ?? EMPTY_INK, view?.me) }); }
        const ink = c?.ink ?? EMPTY_INK;
        const full = pointsOf(ink, v.me) >= inkShare(v.painters.length);
        if (full && !wasFull) toast('🖍️ 你嘅畫板滿喇，㩒 ↩ 擦走啲先再畫');
        wasFull = full;
        const props = {
          me: v.me ?? undefined,
          ink: painterInk(ink, v.me, box),
          canDraw: !!v.draw?.canDraw && !c?.paused && !full,
          tools: 'full', oneStroke: false, minStrokeLen: 0,
          onInk: (p) => {
            if (p?.op === 'clear') {
              // 清除 would wipe every painter's cell: take back my own strokes, one undo each
              const k = strokesOf(ctx?.ink ?? EMPTY_INK, view?.me) + 1;
              for (let j = 0; j < k; j++) api.ink?.({ op: 'undo' });
              return;
            }
            const w = encode?.(p);
            if (w) api.ink?.(w);
          },
        };
        if (!cv) { cv = Canvas(props); host.append(cv.el); } else cv.update(props);
        const used = pointsOf(ink, v.me) / inkShare(v.painters.length);
        meter.hidden = used < 0.75;
        meter.textContent = used >= 1 ? '🖍️ 畫得好仔細！畫板就快滿，可以 ↩ 擦返啲' : `🖍️ 畫板用咗 ${Math.round(used * 100)}%`;
      },
      destroy() { cv?.destroy(); el.remove(); },
    };
  }

  /**
   * `draw`. painter: phone — the board + 畫好喇; paper — draw on paper, 畫好喇. 估嘅人: waits (may end it early).
   * table (a shared phone in the middle): the clock and one 「全部畫好」 tap for the table.
   */
  function drawBody(role, paper) {
    const timer = makeTimer();
    const board = role === 'painter' && !paper ? makeBoard() : null;
    // on a shared phone a seat is on screen here only behind a private gate (the phone-mode walk, or a seat that picked its name)
    const card = role !== 'table' ? makeCard('㩒住睇返張卡') : null;
    const note = h('p', { class: 'ta-note' });
    const progress = h('p', { class: 'ta-progress' });
    const guard = sendGuard(rerender);
    const doneBtn = role === 'painter' ? confirmButton({
      cls: 'btn btn-primary btn-lg ta-done', label: () => '畫好喇 ✓', armedLabel: '確定畫好？再㩒一下',
      onConfirm: () => guard.fire(() => { api.sfx('tap'); api.send({ type: 'done' }); }),
    }) : null;
    const stopBtn = role === 'guesser' ? confirmButton({
      cls: 'btn btn-ghost ta-stop', label: () => '⏹ 夠鐘，唔使等', armedLabel: '確定停？再㩒一下',
      onConfirm: () => guard.fire(() => api.send({ type: 'stop' })),
    }) : null;
    const atTable = role === 'table' && api.atTable === true && shared();
    const tableBtn = atTable ? h('button', { class: 'btn btn-primary btn-lg ta-tablebtn', type: 'button', text: '全部畫好 ✓' }) : null;
    tableBtn?.addEventListener('click', () => {
      if (ctx?.tableLocked) return;
      api.tableSend?.({ type: 'done' }, { confirm: '全部畫好？' });
    });
    const wait = role !== 'painter' ? waitBlock(paper ? '✍️' : '🎨') : null;
    const el = h('div', { class: 'ta-stack' },
      h('h2', { class: 'ta-h', text: '畫畫時間' }),
      timer.el, board?.el, wait?.el, progress, note, doneBtn?.el, stopBtn?.el, tableBtn, card?.el);
    api.sfx('start');
    return {
      el,
      update(v, c) {
        const d = v.draw ?? { done: [], total: 0, mineDone: false, canDraw: false };
        timer.update(v, c, [10]);
        board?.update(v, c);
        card?.set(v.mine);
        progress.textContent = `畫好 ${d.done.length}/${d.total}`;
        if (doneBtn) {
          doneBtn.el.hidden = d.mineDone;
          doneBtn.el.disabled = guard.busy;
        }
        if (stopBtn) stopBtn.el.disabled = guard.busy;
        if (tableBtn) tableBtn.disabled = !!c?.tableLocked;
        wait?.set(role === 'guesser' ? '大家畫緊，你唔好望佢哋畫！' : paper ? '大家用紙筆畫緊…' : '畫家喺自己部電話畫緊…');
        note.textContent = role === 'painter'
          ? (d.mineDone ? '畫好喇，等其他人。' : paper ? '喺你張紙度畫，唔好俾人睇到。' : shared() ? '喺上面畫，㩒 ↩ 可以擦返最後一筆。部手機有幾位畫家要輪住畫，同一個鐘，用紙筆會公平啲。' : '喺上面畫，㩒 ↩ 可以擦返最後一筆。')
          : role === 'guesser' ? (v.deadline != null ? '夠鐘就會亮畫。' : '全部畫家㩒「畫好喇」就會亮畫。')
            : (v.passPhone || atTable ? '畫完任何一個人㩒「全部畫好」。' : '');
        note.hidden = !note.textContent;
      },
      destroy() { timer.destroy(); board?.destroy(); card?.destroy(); doneBtn?.destroy(); stopBtn?.destroy(); },
    };
  }

  /**
   * `explain`. Three ways to order it (view.speakOrder):
   *  system  系統派 — the phone announces who speaks next; the speaker or the 估嘅人 ends a turn
   *  judge   估嘅人揀 — rows are 「叫佢講」 buttons for the 估嘅人
   *  free    自己決定 — nobody is "up": a painter ticks themselves off, the 估嘅人 taps a name to tick it off
   * One phone (passPhone): the 估嘅人 holds it (a public step), so the speaker's own 我講完 is the 估嘅人's button.
   */
  function explainBody(role, mode) {
    const free = mode === 'free';
    const system = mode === 'system';
    const pass = !!view?.passPhone;
    const gallery = makeGallery();
    const announce = system ? h('div', { class: 'ta-announce' }) : null;
    const list = h('div', { class: 'ta-speakers' });
    const card = ownCard(role);
    const guard = sendGuard(rerender);
    let sentTurn = -1;
    const sendDone = () => {
      const v = view;
      if (!v?.turn) return;
      if (free) { guard.fire(() => api.send({ type: 'done' })); return; }
      if (sentTurn === v.turn.no) return;
      guard.fire(() => { sentTurn = v.turn.no; api.send({ type: 'done', turn: v.turn.no }); });
    };
    const doneBtn = role === 'painter' ? h('button', { class: 'btn btn-primary btn-lg', type: 'button', text: '我講完' }) : null;
    doneBtn?.addEventListener('click', () => sendDone());
    const nextText = mode === 'judge' ? '✅ 佢講完' : pass ? '✅ 講完 · 下一位' : '下一位';
    const nextBtn = role === 'guesser' && !free
      ? h('button', { class: pass || mode === 'judge' ? 'btn btn-primary' : 'btn btn-ghost', type: 'button', text: nextText })
      : null;
    nextBtn?.addEventListener('click', () => sendDone());
    const decide = role === 'guesser' ? confirmButton({
      cls: 'btn btn-primary ta-decide', label: () => '我要揀 🔍', armedLabel: '唔使再聽？再㩒一下',
      onConfirm: () => api.send({ type: 'decide' }),
    }) : null;
    const noteEl = h('p', { class: 'ta-note' });
    let listSig = '';
    let announceKey = '';

    const el = h('div', { class: 'ta-stack' },
      h('h2', { class: 'ta-h', text: '每人講一句' }),
      gallery.el, announce, list, noteEl, doneBtn,
      role === 'guesser' ? h('div', { class: 'ta-guesserbtns' + (free ? ' solo' : '') }, nextBtn, decide.el) : null,
      card?.el);
    later(() => api.sfx('reveal'), 300);

    function paintAnnounce(v) {
      const now = v.turn?.pid ?? null;
      const next = v.turn?.next ?? null;
      const key = `${now}|${next}|${v.me}`;
      if (key === announceKey) return;
      announceKey = key;
      const mine = isMe(now, v.me);
      announce.classList.toggle('me', mine);
      announce.replaceChildren(
        h('div', { class: 'ta-announce-main', text: now ? (mine ? '🎤 輪到你講！' : `🎤 輪到 ${nameOf(now)}`) : '' }),
        h('div', { class: 'ta-announce-next', text: next ? `下一位：${nameOf(next)}` : `之後就到 ${nameOf(v.guesser)} 揀` }));
      if (mine) api.sfx('turn');
    }

    return {
      el,
      update(v, c) {
        gallery.update(v, c);
        const spoken = v.turn?.spoken ?? [];
        const now = v.turn?.pid ?? null;
        if (announce) paintAnnounce(v);
        const order = system ? (v.turn?.queue ?? v.painters) : v.painters;
        const sig = JSON.stringify([order, spoken, now, v.me, v.absent ?? []]);
        if (sig !== listSig) {
          listSig = sig;
          list.replaceChildren(...order.map((pid, i) => {
            const state = away(v, pid) ? 'away' : pid === now ? 'now' : spoken.includes(pid) ? 'done' : 'todo';
            const act = role !== 'guesser' || state !== 'todo' ? null : free ? 'done' : mode === 'judge' ? 'call' : null;
            const row = h(act ? 'button' : 'div', {
              class: `ta-speaker ${state}${act ? ' callable' : ''}`, style: `--seat:${colorOf(pid)}`, type: act ? 'button' : null,
            },
            h('span', { class: 'ta-speaker-dot' }),
            h('span', { class: 'ta-speaker-name', text: (system ? `${i + 1}. ` : '') + seatName(pid, v.me) }),
            h('span', { class: 'ta-speaker-state',
              text: state === 'away' ? '💤 唔喺度' : state === 'done' ? '✅ 講咗' : state === 'now' ? '🎤 講緊'
                : act === 'call' ? '👉 叫佢講' : act === 'done' ? '👆 講完喇' : '⏳ 等緊' }));
            if (act) {
              row.addEventListener('click', () => {
                api.sfx('tap');
                api.send(act === 'call' ? { type: 'call', target: pid } : { type: 'done', target: pid });
              });
            }
            return row;
          }));
        }
        const mine = role === 'painter' && !pass && (free ? !spoken.includes(v.me) : now === v.me);
        if (doneBtn) {
          doneBtn.hidden = !mine;
          doneBtn.disabled = guard.busy && (free || sentTurn === v.turn?.no);
        }
        if (sentTurn !== v.turn?.no) sentTurn = -1;
        if (nextBtn) {
          nextBtn.hidden = !now;
          nextBtn.disabled = guard.busy && sentTurn === v.turn?.no;
        }
        noteEl.textContent = role === 'guesser'
          ? { system: '系統隨機排次序，同邊個係真畫家冇關。聽夠就可以揀。', judge: '㩒名叫人講，次序由你話事。聽夠就可以揀。',
            free: '大家自己傾邊個先講，講完㩒佢個名。' }[mode]
          : '用一句講吓自己畫咗乜（唔好直接講題目！）。';
        card?.set(v.mine);
      },
      destroy() { gallery.destroy(); decide?.destroy(); card?.destroy(); },
    };
  }

  /** `guess`: the 估嘅人 picks one painter (with a confirm); everybody else waits. */
  function guessBody(role) {
    let sel = [];
    const guard = sendGuard(rerender);
    const gallery = makeGallery();
    const card = ownCard(role);
    const wait = role !== 'guesser' ? waitBlock('🔍') : null;
    const picker = role === 'guesser' ? PlayerPicker({ players: [], me: null, count: 1, exclude: [], selected: [], disabled: false }) : null;
    const paintPicker = (v) => picker.update({
      players: api.players.filter((p) => v.painters.includes(p.id)),
      me: v.me, count: 1, exclude: [], selected: sel, disabled: guard.busy,
      onChange(s) { sel = s; },
      confirmLabel: '就係佢！',
      onConfirm(s) {
        if (!s.length) return;
        guard.fire(() => { api.sfx('vote'); api.send({ type: 'pick', target: s[0] }); });
        paintPicker(v);
      },
    });
    const el = h('div', { class: 'ta-stack' },
      h('h2', { class: 'ta-h', text: role === 'guesser' ? '邊個係真畫家？' : '等緊揀人' }),
      gallery.el, picker?.el, wait?.el,
      h('p', { class: 'ta-note', text: role === 'guesser' ? '揀之前仲可以問多句。揀咗就改唔到。' : '大家仲可以幫手質疑，但唔好講自己係咩！' }),
      card?.el);
    if (!view?.explainOn) later(() => api.sfx('reveal'), 300);
    return {
      el,
      update(v, c) {
        gallery.update(v, c);
        if (picker) paintPicker(v);
        wait?.set(`${nameOf(v.guesser)} 諗緊邊個係真畫家…`);
        card?.set(v.mine);
      },
      destroy() { gallery.destroy(); picker?.destroy(); card?.destroy(); },
    };
  }

  function resultBody(role) {
    const verdict = h('div', { class: 'ta-verdict' });
    const truth = h('div', { class: 'ta-truth' });
    const clues = h('div', { class: 'ta-clues' });
    const changes = h('div', { class: 'ta-changes' });
    const gallery = makeGallery((pid, v) => {
      if (!v.result) return '';
      return pid === v.result.real ? ' · 🖼️ 真' : ' · 🎭 假';
    });
    const waitTxt = h('p', { class: 'ta-note' });
    const guard = sendGuard(rerender);
    const nextBtn = h('button', { class: 'btn btn-primary btn-lg', type: 'button' });
    nextBtn.addEventListener('click', () => {
      guard.fire(() => { nextBtn.disabled = true; api.send({ type: 'next' }); });
    });
    // §7.1 #1/#5: one phone lies in the middle for the result — anybody taps once for the whole table
    const atTable = role === 'table' && api.atTable === true && shared();
    const tableBtn = atTable ? h('button', { class: 'btn btn-primary btn-lg ta-tablebtn', type: 'button' }) : null;
    tableBtn?.addEventListener('click', () => {
      if (ctx?.tableLocked) return;
      guard.fire(() => { tableBtn.disabled = true; api.tableSend?.({ type: 'next' }); });
    });
    later(() => api.sfx('reveal'), 600);
    const el = h('div', { class: 'ta-stack ta-result' }, verdict, truth, clues, changes, gallery.el, nextBtn, tableBtn, waitTxt);
    return {
      el,
      update(v, c) {
        const rv = v.result;
        if (!rv) return;
        verdict.classList.toggle('hit', rv.correct);
        verdict.replaceChildren(...rv.lines.map((l, i) => h('div', { class: 'ta-verdict-line' + (i === 0 ? ' first' : ''), text: l })));
        truth.replaceChildren(
          h('div', { class: 'ta-truth-label', text: `題目 · ${rv.cat} · ${S.stars(rv.level)}` }),
          h('div', { class: 'ta-truth-topic', text: rv.topic }),
          h('div', { class: 'ta-truth-real', text: `🖼️ 真畫家：${seatName(rv.real, v.me)}` }));
        clues.replaceChildren(
          h('div', { class: 'ta-clues-head', text: '🎭 假畫家嘅線索' }),
          ...rv.clues.map((x) => h('div', { class: 'ta-clue' + (x.pid === rv.pick ? ' picked' : ''), style: `--seat:${colorOf(x.pid)}` },
            h('span', { class: 'ta-clue-name', text: seatName(x.pid, v.me) }),
            h('span', { class: 'ta-clue-text', text: `「${x.clue}」` }))));
        changes.textContent = `分數變動：${S.changeLine(rv.changes, nameOf)}`;
        gallery.update(v, c);
        const anyone = away(v, v.guesser) && !!v.me && !away(v, v.me);
        nextBtn.hidden = !(role === 'guesser' || anyone);
        nextBtn.textContent = v.last ? '睇總結' : '下一輪';
        nextBtn.disabled = guard.busy;
        if (tableBtn) {
          const mine = Array.isArray(api.mySeats) ? api.mySeats : [];
          tableBtn.hidden = !(mine.includes(v.guesser) || (away(v, v.guesser) && mine.some((p) => !away(v, p))));
          tableBtn.textContent = `大家睇完 ✓ · ${v.last ? '睇總結' : '下一輪'}（一下就得）`;
          tableBtn.disabled = guard.busy || !!c?.tableLocked;
        }
        waitTxt.hidden = !nextBtn.hidden || (!!tableBtn && !tableBtn.hidden);
        waitTxt.textContent = `等 ${nameOf(v.guesser)} ${v.last ? '睇總結' : '開下一輪'}…`;
      },
      destroy() { gallery.destroy(); },
    };
  }

  function overBody() {
    const list = h('div', { class: 'ta-final' });
    const el = h('div', { class: 'ta-stack' }, h('h2', { class: 'ta-h', text: '遊戲完' }), list);
    return {
      el,
      update(v) {
        const top = Math.max(...Object.values(v.scores));
        const rows = api.players.filter((p) => p.id in v.scores).sort((a, b) => v.scores[b.id] - v.scores[a.id]);
        list.replaceChildren(...rows.map((p) => h('div', { class: 'ta-final-row' + (v.scores[p.id] === top ? ' lead' : '') },
          h('span', { text: (v.scores[p.id] === top ? '🏆 ' : '') + p.name }),
          h('span', { class: 'ta-final-n', text: `${v.scores[p.id]} 分` }))));
      },
      destroy() {},
    };
  }

  function makeBody(v, role) {
    switch (v.phase) {
      case 'deal': return dealBody(role);
      case 'draw': return drawBody(role, v.drawMode !== 'phone');
      case 'explain': return explainBody(role, v.speakOrder ?? 'system');
      case 'guess': return guessBody(role);
      case 'result': return resultBody(role);
      default: return overBody();
    }
  }

  return {
    update(nextView, nextCtx) {
      view = nextView;
      ctx = nextCtx ?? {};
      if (!view) return;
      paintCategory(view);
      paintScores(view);
      // a seat that was away at the deal holds no card this round: it sees what the table sees
      const role = view.me && view.me === view.guesser ? 'guesser' : view.me && view.painters.includes(view.me) ? 'painter' : 'table';
      const key = `${view.phase}|${roundKey(view)}|${role}|${view.speakOrder}|${view.drawMode}`;
      if (key !== bodyKey) {
        body?.destroy();
        body = makeBody(view, role);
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
