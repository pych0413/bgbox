// ============================================================
// screens/join.js — enter a room code on a keypad made of dice (v1 design:
// neon frame around the display, the next empty slot pulses, a tapped die
// drops in), then your name.
//
// Joining is resilient on its own (Dec 2026, 「有時要開幾次條 link」): the core makes a few quiet tries
// (net.js ClientNet.connect, client.js join) and this screen only shows what it is doing — 連緊房主… /
// 連唔到，再試緊（2/3）… / 揾唔到房主 — 叫房主開返個畫面… — with 取消 beside it. When it does fail, the
// same button becomes 「🔄 再試」 (code and name stay), so nobody has to reopen the link. While this screen
// holds a full code the address bar keeps ?r=<code>, so a refresh comes straight back here; it is dropped
// when the screen goes (joined, or back home).
// ============================================================

import { el, dieFace, addPips, toast } from '../dom.js?v=20261222200537';
import { sfx } from '../../core/sfx.js?v=20261222200537';
import { isRoomCode, CODE_LEN } from '../../core/util.js?v=20261222200537';
import { friendlyError } from './home.js?v=20261222200537';
import { inAppNotice, peerLooksDown } from '../status.js?v=20261222200537';

const NAME_MAX = 12;

/**
 * PeerJS for this tap: the script the page loaded, or — when that one failed (a blip on a cold first visit) — one
 * more load of the same file, so 「再試」 can work without reopening the link.
 */
async function peerFor(sh) {
  if (await sh.whenPeer()) return true;
  const old = document.getElementById('peerjs');
  if (window.Peer || !old?.src || old.dataset.s !== 'fail') return !!window.Peer;   // still loading: whenPeer said all there is
  const tag = document.createElement('script');
  tag.id = 'peerjs';
  tag.async = true;
  tag.addEventListener('load', () => { tag.dataset.s = 'ok'; });
  tag.addEventListener('error', () => { tag.dataset.s = 'fail'; });
  tag.src = old.src;
  old.replaceWith(tag);
  return sh.whenPeer();
}

export function mountJoin(sh) {
  const { app, drafts } = sh;
  let busy = false;
  let inflight = false;   // app.join() / app.claimSeat() has not settled yet: its own catch reports a failure
  let failed = false;     // the last try failed in a way 再試 can fix: the join button says so
  let retryClaim = null;  // …and that try was asking for a seat back (#6): 再試 asks again
  let seq = 0;            // the tap in flight; one that was cancelled must not paint its late result

  const slots = el('div', { class: 'code-slots', 'aria-label': '已輸入嘅房間號碼' });
  const frame = el('div', { class: 'code-frame' }, slots);
  const hint = el('div', { class: 'pad-hint' });
  const pad = el('div', { class: 'dice-pad' });
  const backBtn = el('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, '⌫ 刪一粒');
  const clearBtn = el('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, '✕ 清空');
  const name = el('input', {
    type: 'text', maxlength: String(NAME_MAX), placeholder: '例如：阿聰', autocomplete: 'nickname',
    enterkeyhint: 'go', value: drafts.name ?? '', 'aria-label': '你個名',
  });
  const joinBtn = el('button', { class: 'btn btn-primary btn-lg', type: 'button' }, '加入');
  const status = el('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  // #6: the name belongs to a seat that dropped off — offer to take it back (the host approves)
  const claimBox = el('div');
  const cancelBtn = el('button', { class: 'btn btn-ghost btn-sm', type: 'button', style: { margin: '.5rem auto 0' } }, '取消');
  cancelBtn.hidden = true;
  let claiming = false;
  // G18: multi-phone play needs the internet (PeerJS)
  const netNote = el('p', { class: 'warn', text: '📡 多部手機玩要上網。冇網絡可以返去揀「一部手機玩」。' });
  const paintNet = () => { netNote.hidden = !peerLooksDown(); };

  const codeString = () => drafts.joinCode.join('');

  /** ?r=<code> in the address bar while the code is complete (a refresh lands back here); none otherwise. */
  function syncLink(keep = true) {
    try {
      const q = new URLSearchParams(location.search);
      const code = codeString();
      if (keep && isRoomCode(code)) q.set('r', code); else q.delete('r');
      const s = q.toString();
      const url = location.pathname + (s ? `?${s}` : '') + location.hash;
      if (url !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', url);
    } catch { /* a sandboxed frame: the link is a nicety */ }
  }

  function paintSlots() {
    const code = drafts.joinCode;
    const full = code.length === CODE_LEN;
    slots.replaceChildren(...Array.from({ length: CODE_LEN }, (_, i) => {
      const v = code[i];
      // exactly one slot is "next" — it pulses so the thumb knows where it lands
      const cls = v ? ' filled' : (i === code.length ? ' next' : '');
      return el('div', { class: 'code-slot' + cls }, v ? dieFace(v) : null);
    }));
    frame.classList.toggle('ready', full);
    hint.textContent = full ? (failed ? '號碼冇變，㩒「再試」就得 ✓' : '夠數喇，㩒「加入」✓') : '㩒下面啲骰仔 ↓';
    hint.classList.toggle('done', full);
    joinBtn.textContent = failed ? '🔄 再試' : '加入';
    joinBtn.disabled = !full || busy;
    backBtn.disabled = code.length === 0 || busy;
    clearBtn.disabled = code.length === 0 || busy;
    syncLink();
  }

  for (let v = 1; v <= 6; v++) {
    const b = el('button', { class: 'pad-die', type: 'button', 'aria-label': `輸入 ${v}` });
    addPips(b, v);
    b.addEventListener('click', () => {
      if (busy || drafts.joinCode.length >= CODE_LEN) return;
      drafts.joinCode.push(v);
      failed = false;
      retryClaim = null;
      sfx('tap');
      paintSlots();
      if (drafts.joinCode.length === CODE_LEN) name.focus({ preventScroll: true });
    });
    pad.append(b);
  }
  backBtn.addEventListener('click', () => { drafts.joinCode.pop(); failed = false; retryClaim = null; paintSlots(); });
  clearBtn.addEventListener('click', () => { drafts.joinCode = []; failed = false; retryClaim = null; paintSlots(); });

  function setStatus(text, kind = '') {
    status.textContent = text;
    status.className = 'status' + (kind ? ` ${kind}` : '');
  }

  /** Lock the form for a tap that is now talking to the host; 取消 stays available. */
  function lock() {
    busy = true;
    inflight = true;
    cancelBtn.hidden = false;
    paintSlots();
    name.disabled = true;
    return ++seq;
  }

  async function doJoin() {
    if (busy) return;
    claimBox.replaceChildren();
    sh.narrator.prime();   // iOS gesture rule: before the first await of this tap
    const code = codeString();
    const n = name.value.trim().slice(0, NAME_MAX);
    if (!isRoomCode(code)) return setStatus('❌ 房間號碼係 4 粒骰（1-6）', 'err');
    if (!n) { setStatus('❌ 填返個名先', 'err'); name.focus(); return; }
    sh.saveName(n);

    claiming = false;
    retryClaim = null;
    const again = failed;
    const my = lock();
    setStatus(again ? '再試緊…' : `連緊 ${code.split('').join('-')} …`);
    try {
      if (!(await peerFor(sh))) throw new Error(sh.peerMissing);
      if (my !== seq) return;                    // cancelled while PeerJS was loading
      await app.join(code, { names: [n] });
      // join() resolves only once the host has welcomed us (after its own quiet retries), and by then the shell
      // has already swapped this screen for the lobby and called destroy(). Nothing is left to wait for here — a
      // timer started here once outlived the screen and called app.leave() (the lobby drop of 2026-10-03).
      if (my === seq) { busy = false; inflight = false; failed = false; }
    } catch (err) {
      if (my !== seq) return;                    // cancelled (取消) or superseded: not this tap's to report
      console.error(err);
      failJoin(friendlyError(err, '入唔到房 — 睇下啲骰啱唔啱，房主係咪仲開緊個頁面。'), { retry: !err?.refused && !err?.fatal });
    }
  }

  /** A failed dial must not leave the app half-joined, or the router would wait for a welcome forever. */
  function failJoin(message, { retry = false, claim = null } = {}) {
    seq++;
    // join() tears itself down on failure; leave() is only needed if it is still half-joined
    try { if (app.state.mode) app.leave(); } catch { /* already clean */ }
    busy = false;
    inflight = false;
    failed = retry;
    retryClaim = retry ? claim : null;
    claiming = false;
    cancelBtn.hidden = true;
    name.disabled = false;
    paintSlots();
    setStatus('❌ ' + message, 'err');
    paintNet();                                  // PeerJS may have been loaded afresh (peerFor) or failed again
    paintClaim();
    // the offer card explains it better than 「已經有人叫…」
    if (claimBox.childElementCount) setStatus('');
  }

  /** After a refused join: if the host says the name is an offline seat of this room, offer to reclaim it. */
  function paintClaim() {
    const c = app.state.claimable;
    const ok = !busy && c && typeof c.pid === 'string' && c.code === codeString() && typeof app.claimSeat === 'function';
    if (!ok) { claimBox.replaceChildren(); return; }
    const who = c.name || name.value.trim() || '我';
    claimBox.replaceChildren(el('div', { class: 'card claim-offer' },
      el('p', { text: `「${who}」個位而家斷咗線。係你嘅話，可以攞返個位 — 房主㩒「批准」就得。` }),
      el('button', { class: 'btn btn-primary', type: 'button', onclick: () => doClaim(c) }, `🙋 我係 ${who}，之前斷咗線`)));
  }

  async function doClaim(c) {
    if (busy) return;
    sh.narrator.prime();
    claimBox.replaceChildren();
    claiming = true;
    failed = false;
    const my = lock();
    setStatus('問緊房主…');
    try {
      if (!(await peerFor(sh))) throw new Error(sh.peerMissing);
      if (my !== seq) return;
      const res = await app.claimSeat(c.code, c.pid);
      if (my !== seq) return;                    // cancelled meanwhile
      inflight = false;                          // from here a refusal reaches update() as conn 'error'
      if (res?.status !== 'approved') setStatus('⏳ 等緊房主批准… 叫房主㩒「批准」');
    } catch (err) {
      if (my !== seq) return;
      console.error(err);
      failJoin(friendlyError(err, '問唔到房主。'), { retry: !err?.refused && !err?.fatal, claim: c });
    }
  }

  cancelBtn.addEventListener('click', () => {
    seq++;
    try { if (app.state.mode) app.leave(); } catch { /* already clean */ }
    busy = false;
    inflight = false;
    failed = false;
    retryClaim = null;
    claiming = false;
    cancelBtn.hidden = true;
    name.disabled = false;
    paintSlots();
    setStatus('已經取消');
  });

  /** 加入 — or, after a failure 再試 can fix, the same thing again (a join, or asking for the seat back). */
  const go = () => (failed && retryClaim ? doClaim(retryClaim) : doJoin());
  joinBtn.addEventListener('click', go);
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  name.addEventListener('input', () => { drafts.name = name.value; });

  const inApp = inAppNotice(drafts.joinCode.length === CODE_LEN ? sh.roomLink(codeString()) : location.href);
  const root = el('section', { class: 'screen', 'data-screen': 'join' },
    el('header', { class: 'topbar' },
      el('button', {
        class: 'icon-btn', type: 'button', 'aria-label': '返回',
        onclick: () => { if (!busy) sh.go('home'); else toast('連緊線 — 唔想等就㩒「取消」'); },
      }, '‹'),
      el('h2', { text: '入房' }),
      el('span', { class: 'spacer' })),
    inApp,
    netNote,
    el('div', { class: 'card' },
      el('span', { class: 'field-label', text: '房間號碼 — 照住房主部機㩒' }),
      frame, hint, pad,
      el('div', { class: 'pad-actions' }, backBtn, clearBtn)),
    el('div', { class: 'card' },
      el('label', { class: 'field' }, el('span', { class: 'field-label', text: '你個名' }), name)),
    joinBtn, status, claimBox, cancelBtn);

  paintSlots();
  paintNet();
  window.addEventListener('online', paintNet);
  window.addEventListener('offline', paintNet);
  const peerTag = document.getElementById('peerjs');
  peerTag?.addEventListener('error', paintNet);
  peerTag?.addEventListener('load', paintNet);
  if (drafts.joinError) { setStatus('❌ ' + drafts.joinError, 'err'); drafts.joinError = ''; }

  return {
    el: root,
    update(st) {
      if (!busy) return;
      if (st.conn === 'error') {
        // the host can refuse after the dial succeeded (a claim refused while waiting…); while join() / claimSeat()
        // is still running, its own catch reports the failure (and knows whether 再試 can help)
        if (!inflight) failJoin(st.connMessage || (claiming ? '房主唔批准。' : '入唔到房，房主拒絕咗。'));
        return;
      }
      // otherwise show what the core says it is doing (連緊房主… / 再試緊（2/3）… / 揾唔到房主… / 「等緊房主批准…」)
      if (st.connMessage) setStatus(claiming && st.claim?.status === 'waiting' ? `⏳ ${st.connMessage}` : st.connMessage);
    },
    destroy() {
      seq++;
      syncLink(false);
      window.removeEventListener('online', paintNet);
      window.removeEventListener('offline', paintNet);
      peerTag?.removeEventListener('error', paintNet);
      peerTag?.removeEventListener('load', paintNet);
    },
  };
}
