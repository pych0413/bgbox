// ============================================================
// tests/net.test.mjs — js/core/net.js liveness and recovery (the iOS lobby drops):
// HostNet / ClientNet against a fake PeerJS and fake timers.
//
//   node tests/run.mjs net
// ============================================================

import { test, assert } from './lib.mjs';
import {
  HostNet, ClientNet, HOST_SILENT_MS, HOST_SWEEP_MS, CONNECT_MS, CONNECT_TRIES, DIAL_TIMEOUT_MS, PEER_OPEN_MS,
  ICE, peerIdFor, shortId,
} from '../js/core/net.js?v=1';
import { createApp } from '../js/core/client.js?v=1';

/** Deterministic timers + clock (same shape as core.test.mjs). */
class FakeClock {
  constructor(start = 1_700_000_000_000) { this.t = start; this.q = []; this.seq = 0; }
  now = () => this.t;
  setTimeout = (fn, ms = 0) => { const id = ++this.seq; this.q.push({ id, at: this.t + Math.max(0, ms), fn }); return id; };
  clearTimeout = (id) => { this.q = this.q.filter((x) => x.id !== id); };
  setInterval = (fn, ms) => { const id = ++this.seq; this.q.push({ id, at: this.t + ms, fn, every: ms }); return id; };
  clearInterval = (id) => this.clearTimeout(id);
  advance(ms) {
    const end = this.t + ms;
    for (;;) {
      let next = null;
      for (const x of this.q) if (x.at <= end && (!next || x.at < next.at || (x.at === next.at && x.id < next.id))) next = x;
      if (!next) break;
      this.t = Math.max(this.t, next.at);
      if (next.every) next.at += next.every; else this.q = this.q.filter((x) => x !== next);
      next.fn();
    }
    this.t = end;
  }
}

const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
/** Advance in small steps, letting promise chains run in between (dials await peers, retries await dials). */
async function run(clock, ms, step = 100) {
  for (let left = ms; left > 0; left -= step) { clock.advance(Math.min(step, left)); await settle(); }
  await settle();
}

class Em {
  h = new Map();
  on(ev, fn) { (this.h.get(ev) ?? this.h.set(ev, []).get(ev)).push(fn); return this; }
  off(ev, fn) { this.h.set(ev, (this.h.get(ev) ?? []).filter((f) => f !== fn)); return this; }
  emit(ev, ...a) { for (const fn of [...(this.h.get(ev) ?? [])]) fn(...a); }
}

function fakeConn(peer) {
  const c = new Em();
  Object.assign(c, { peer, open: false, sent: [], closed: false });
  c.send = (m) => { c.sent.push(m); };
  c.close = () => { if (c.closed) return; c.closed = true; const was = c.open; c.open = false; if (was) c.emit('close'); };
  c.accept = () => { c.open = true; c.emit('open'); };          // the far side answered
  return c;
}

/**
 * A fake PeerJS world. `world.taken` = ids the server refuses (unavailable-id) for the next N claims;
 * `world.openPlan` = how the next new Peers get onto the signalling server, one entry each: 'hang' (never),
 * an error object (emitted instead of 'open'), or nothing (open at once).
 */
function fakeWorld() {
  const world = { peers: [], taken: new Map(), seq: 0, openPlan: [] };
  world.makePeer = (id) => {
    const p = new Em();
    Object.assign(p, {
      id: id ?? `c${++world.seq}aaaaaaaa`, destroyed: false, disconnected: false, open: false, reconnects: 0, dials: [],
      destroy() { p.destroyed = true; p.open = false; },
      disconnect() { p.disconnected = true; p.open = false; p.emit('disconnected'); },
      reconnect() {
        if (p.destroyed) throw new Error('This peer cannot reconnect: it has been destroyed');
        p.disconnected = false;
        p.reconnects++;
        queueMicrotask(() => { if (!p.destroyed) { p.open = true; p.emit('open', p.id); } });
      },
      connect(to) {
        if (p.disconnected) { p.emit('error', { type: 'disconnected' }); return undefined; }
        const c = fakeConn(to);
        p.dials.push(c);
        return c;
      },
    });
    world.peers.push(p);
    const plan = world.openPlan.shift();
    queueMicrotask(() => {
      if (plan === 'hang') return;
      if (plan) { p.emit('error', plan); return; }
      const left = world.taken.get(p.id) ?? 0;
      if (left > 0) { world.taken.set(p.id, left - 1); p.emit('error', { type: 'unavailable-id' }); return; }
      p.open = true;
      p.emit('open', p.id);
    });
    return p;
  };
  return world;
}

// ============================================================
// HOST
// ============================================================

async function openHost({ hidden = () => false } = {}) {
  const clock = new FakeClock();
  const world = fakeWorld();
  const logs = [];
  const net = new HostNet({ timers: clock, now: clock.now, makePeer: world.makePeer, isHidden: hidden, log: (t) => logs.push(t) });
  const events = [];
  net.on('peer-open', (id) => events.push(`open:${id}`));
  net.on('peer-close', (id) => events.push(`close:${id}`));
  net.on('status', (k) => events.push(`status:${k}`));
  const code = await net.open('1352');
  const peer = world.peers.at(-1);
  /** A phone dials in; returns its conn (already open). */
  const phone = (id) => { const c = fakeConn(id); peer.emit('connection', c); c.accept(); return c; };
  return { clock, world, net, events, logs, code, peer, phone };
}

test('HostNet: a heartbeat phone silent 15 s is closed like a real close; pings keep it; an older build (no hb) is never timed out', async () => {
  const h = await openHost();
  const a = h.phone('phoneA');
  const old = h.phone('phoneOld');
  a.emit('data', { t: 'ping', c: 1, hb: 1 });
  old.emit('data', { t: 'ping', c: 1 });                       // a phone on the previous build: 15 s pings, no hb
  for (let i = 0; i < 10; i++) { h.clock.advance(4000); a.emit('data', { t: 'ping', c: i, hb: 1 }); }
  assert.deepEqual(h.events.filter((e) => e.startsWith('close')), [], '40 s of pings every 4 s: still here');

  h.clock.advance(HOST_SILENT_MS);                             // the phone locked: its channel is dead but never said so
  assert.equal(h.events.includes('close:phoneA'), false, 'not yet: silent for exactly the limit');
  h.clock.advance(HOST_SWEEP_MS);
  assert.ok(h.events.includes('close:phoneA'), 'silent past 15 s → peer-close, the same path as a real close');
  assert.equal(a.closed, true, 'and the channel is closed for real');
  assert.equal(h.net.sendTo('phoneA', { t: 'x' }), false);
  assert.ok(h.logs.some((l) => /phone phoneA silent for 1[5-8](\.\d)? s → closed/.test(l)), h.logs.join('\n'));
  a.emit('close');                                             // its late close event changes nothing
  assert.equal(h.events.filter((e) => e === 'close:phoneA').length, 1);

  h.clock.advance(5 * 60_000);
  assert.equal(h.events.includes('close:phoneOld'), false, 'no hb → never timed out (it pings every 15 s)');
  h.net.close();
});

test('HostNet: a hidden host judges nobody, and coming back gives every phone a fresh 15 s (resume, or a frozen watchdog tick)', async () => {
  let hidden = false;
  const h = await openHost({ hidden: () => hidden });
  const a = h.phone('phoneA');
  a.emit('data', { t: 'ping', c: 1, hb: 1 });
  hidden = true;                                               // the host phone locks for two minutes
  h.clock.advance(120_000);
  assert.deepEqual(h.events.filter((e) => e.startsWith('close')), [], 'nothing is judged while hidden');
  hidden = false;
  h.net.resume('visible');
  h.clock.advance(HOST_SILENT_MS - 1000);
  assert.deepEqual(h.events.filter((e) => e.startsWith('close')), [], 'a fresh window after coming back, not a mass drop');
  a.emit('data', { t: 'ping', c: 2, hb: 1 });                  // the phone answers: it was fine all along
  h.clock.advance(HOST_SILENT_MS);
  assert.deepEqual(h.events.filter((e) => e.startsWith('close')), []);
  h.clock.advance(HOST_SWEEP_MS * 2);
  assert.ok(h.events.includes('close:phoneA'), 'really silent after the fresh window → closed');

  // frozen timers without a visibility event (the interval just fires late): a fresh window too
  const b = h.phone('phoneB');
  b.emit('data', { t: 'ping', c: 1, hb: 1 });
  const due = h.net._watch;
  h.clock.clearInterval(due);                                  // freeze the watchdog…
  h.clock.advance(60_000);
  h.net.tick();                                                // …and let it run once, a minute late
  assert.equal(h.events.includes('close:phoneB'), false, 'a late tick freshens instead of judging');
  for (let i = 0; i < 4; i++) { h.clock.advance(HOST_SWEEP_MS); h.net.tick(); }
  assert.equal(h.events.includes('close:phoneB'), false, '12 s of on-time ticks after it');
  for (let i = 0; i < 2; i++) { h.clock.advance(HOST_SWEEP_MS); h.net.tick(); }
  assert.ok(h.events.includes('close:phoneB'), 'then judged as usual');
  h.net.close();
});

test('HostNet.resume: a disconnected Peer reconnects at once; a destroyed one re-claims the SAME code so phones can re-dial it', async () => {
  const h = await openHost();
  h.peer.disconnect();                                         // the signalling socket died while the phone slept
  assert.ok(h.events.includes('status:reconnecting'));
  const before = h.peer.reconnects;
  h.peer.disconnected = true;                                  // (the immediate reconnect failed again)
  h.net.resume('visible');
  assert.equal(h.peer.reconnects, before + 1, 'reconnect() at once, not on the next watchdog tick');
  await settle();
  assert.equal(h.events.at(-1), 'status:online');

  h.peer.destroy();                                            // gone for good
  h.world.taken.set(peerIdFor('1352'), 1);                     // the server still holds the id for a moment
  h.net.resume('pageshow');
  await settle();
  assert.equal(h.world.peers.length, 2, 'a new Peer under the same id');
  assert.equal(h.world.peers[1].id, peerIdFor('1352'));
  await run(h.clock, 1300);                                    // waits out unavailable-id, then claims it
  assert.equal(h.world.peers.length, 3);
  assert.equal(h.net.peer, h.world.peers[2]);
  assert.equal(h.net.code, '1352', 'the code never changes');
  assert.equal(h.events.at(-1), 'status:online');
  assert.ok(h.logs.some((l) => /re-claimed/.test(l)));
  const c = fakeConn('phoneA');                                // a phone re-dials the same four dice
  h.net.peer.emit('connection', c); c.accept();
  assert.ok(h.events.includes('open:phoneA'));
  h.net.close();
});

test('HostNet: a transient PeerJS error is not "error" (the watchdog recovers); a hopeless one is', async () => {
  const h = await openHost();
  h.peer.emit('error', { type: 'network' });
  h.peer.emit('error', { type: 'server-error' });
  h.peer.emit('error', { type: 'peer-unavailable' });
  assert.equal(h.events.includes('status:error'), false);
  h.peer.disconnected = true;
  h.clock.advance(HOST_SWEEP_MS);
  assert.ok(h.peer.reconnects >= 1, 'the watchdog reconnects');
  h.peer.emit('error', { type: 'browser-incompatible' });
  assert.equal(h.events.at(-1), 'status:error');
  h.net.close();
  h.clock.advance(60_000);
  assert.equal(h.net.peer, null, 'closed: no watchdog left running');
});

// ============================================================
// CLIENT
// ============================================================

function makeClient() {
  const clock = new FakeClock();
  const world = fakeWorld();
  const logs = [];
  const statuses = [];
  const net = new ClientNet({ timers: clock, now: clock.now, makePeer: world.makePeer, log: (t) => logs.push(t) });
  net.on('status', (k) => statuses.push(k));
  let opens = 0;
  net.on('open', () => { opens++; });
  /** The newest dial of the newest Peer. */
  const lastDial = () => world.peers.at(-1)?.dials.at(-1);
  return { clock, world, net, logs, statuses, lastDial, opens: () => opens };
}

async function connected() {
  const c = makeClient();
  const p = c.net.connect('1352');
  await settle();
  assert.equal(c.lastDial().peer, peerIdFor('1352'));
  c.lastDial().accept();
  await p;
  return c;
}

test('ClientNet: a transient PeerJS error never ends in "error" — it keeps re-dialling until close()', async () => {
  const c = await connected();
  const peer = c.world.peers[0];
  peer.emit('error', { type: 'network' });                     // "Lost connection to server." — the phone locked
  peer.disconnect();
  assert.equal(c.statuses.includes('error'), false, 'the channel is still fine: no error, no reconnecting');
  assert.deepEqual(c.statuses, ['online']);

  c.lastDial().close();                                        // later the channel goes too
  assert.deepEqual(c.statuses.slice(-2), ['offline', 'reconnecting']);
  await run(c.clock, 1000);
  assert.equal(peer.reconnects, 1, 'the re-dial first gets the signalling socket back');
  const d2 = c.lastDial();
  assert.ok(d2 && !d2.open, 'then dials the room again');
  peer.emit('error', { type: 'server-error' });                // weather during the retry
  d2.emit('error', new Error('negotiation failed'));
  await run(c.clock, 6000);
  assert.ok(c.lastDial() !== d2, 'still trying');
  c.lastDial().accept();
  assert.equal(c.statuses.at(-1), 'online');
  assert.equal(c.statuses.includes('error'), false);
  assert.equal(c.opens(), 2, 'open fires on every reconnect (the app says hello again)');

  c.net.close();
  const dials = peer.dials.length;
  await run(c.clock, 30_000, 1000);
  assert.equal(peer.dials.length, dials, 'closed: nothing dials any more');
});

test('ClientNet.reset: drops a silent (still "open") channel and dials again at once; a destroyed Peer is replaced', async () => {
  const c = await connected();
  const d1 = c.lastDial();
  c.world.peers[0].destroy();
  assert.equal(c.net.reset('no pong'), true);
  assert.equal(d1.closed, true, 'the dead channel is closed');
  assert.equal(c.statuses.includes('offline'), false, 'its own close is a stale channel\'s');
  await run(c.clock, 100);
  assert.equal(c.world.peers.length, 2, 'a destroyed Peer is replaced by a new one');
  const d2 = c.lastDial();
  assert.equal(d2.peer, peerIdFor('1352'));
  d2.accept();
  assert.equal(c.statuses.at(-1), 'online');
  assert.ok(c.logs.some((l) => /reset channel \(no pong\)/.test(l)));
  assert.ok(c.logs.some((l) => /peer destroyed → new peer/.test(l)));
  c.net.close();
  assert.equal(c.net.reset('late'), false, 'closed: reset does nothing');
});

test('ClientNet.nudge: no channel -> dial now, not after the backoff; a lost signalling socket is rejoined at once', async () => {
  const c = await connected();
  const peer = c.world.peers[0];
  c.lastDial().close();                                        // channel lost: first re-dial in 1 s
  await run(c.clock, 1000);
  assert.equal(peer.dials.length, 2);
  c.lastDial().emit('error', new Error('negotiation failed')); // that one failed: the next is 2 s away
  await settle();
  assert.equal(c.net.nudge('visible'), true);
  await run(c.clock, 100);
  assert.equal(peer.dials.length, 3, 'dialled at once');
  c.lastDial().accept();
  await settle();
  peer.disconnect();                                           // signalling lost while the channel is fine
  assert.equal(c.net.nudge('online'), false, 'a channel is open: no dial');
  assert.equal(peer.reconnects, 1, 'but the signalling socket is rejoined now, ready for the next re-dial');
  c.net.close();
});

test('ClientNet.connect: keeps trying a room whose host is not there yet (peer-unavailable fails a dial fast), then gives up', async () => {
  const c = makeClient();
  const p = c.net.connect('1352');
  await settle();
  const peer = c.world.peers[0];
  peer.emit('error', { type: 'peer-unavailable' });            // the host is still re-claiming its code
  await settle();
  assert.equal(c.statuses.at(-1), 'host-gone');
  await run(c.clock, 1000);
  assert.equal(peer.dials.length, 2, 'tried again a second later');
  c.lastDial().accept();
  await p;
  assert.equal(c.statuses.at(-1), 'online');
  c.net.close();

  const g = makeClient();
  let err = null;
  const q = g.net.connect('6666').catch((e) => { err = e; });
  for (let t = 0; t < CONNECT_MS + 5000 && !err; t += 250) {
    await settle();
    const d = g.lastDial();
    if (d && !d.closed && !d.failed) { d.failed = true; g.world.peers[0].emit('error', { type: 'peer-unavailable' }); }
    await run(g.clock, 250, 250);
  }
  await q;
  assert.ok(err, 'gives up');
  assert.equal(err.type, 'peer-unavailable');
  assert.ok(g.world.peers[0].dials.length >= 4, 'after several tries');
  g.net.close();
});

test('net: log ids are short and never a token', () => {
  assert.equal(shortId(peerIdFor('1352')), '1352');
  assert.equal(shortId('3f2a9c71-aaaa-bbbb'), '3f2a9c');
  assert.equal(shortId(undefined), '');
});

// ============================================================
// JOINING (Dec 2026: 「啱啱入去有啲難 link，可能要開幾次」) — the first connect() retries quietly
// ============================================================

/** connect() with its 'progress' recorded as '2/3' / '1/3 gone'. */
function joining(code = '1352') {
  const c = makeClient();
  c.progress = [];
  c.net.on('progress', (p) => c.progress.push(`${p.attempt}/${p.of}${p.hostGone ? ' gone' : ''}`));
  c.result = null;
  c.done = c.net.connect(code).then(() => { c.result = 'ok'; }, (err) => { c.result = err; });
  return c;
}

test('ClientNet.connect: a dial that hangs no longer ends the join — the next try, on a FRESH Peer, gets in', async () => {
  const c = joining();
  await settle();
  const first = c.world.peers[0];
  assert.equal(first.dials.length, 1);
  await run(c.clock, DIAL_TIMEOUT_MS);                         // nobody ever answers that offer (it may have gone into a dead socket)
  assert.equal(c.result, null, 'not given up after one hung dial (the old 15 s budget died right here)');
  await run(c.clock, 1000);                                    // a short pause, then try 2
  assert.equal(first.destroyed, true, 'the Peer whose dial hung is not trusted again');
  assert.equal(c.world.peers.length, 2);
  assert.equal(c.lastDial().peer, peerIdFor('1352'));
  c.lastDial().accept();
  await c.done;
  assert.equal(c.result, 'ok');
  assert.deepEqual(c.progress, [`1/${CONNECT_TRIES}`, `2/${CONNECT_TRIES}`], 'the join screen can say 再試緊（2/3）');
  assert.equal(c.statuses.at(-1), 'online');
  assert.ok(c.logs.some((l) => /new peer \(dial: timeout\)/.test(l)), c.logs.join('\n'));
  c.net.close();
});

test('ClientNet.connect: a Peer that never gets onto the signalling server (no answer, socket error) is replaced, never waited on twice', async () => {
  const c = makeClient();
  c.world.openPlan.push('hang', { type: 'socket-error' });
  const done = c.net.connect('1352');
  await run(c.clock, PEER_OPEN_MS);                            // Peer 1: the server never says open
  await run(c.clock, 1000);
  assert.equal(c.world.peers[0].destroyed, true);
  assert.equal(c.world.peers[0].dials.length, 0, 'nothing was dialled on a Peer that was not open');
  await run(c.clock, 2100);                                    // Peer 2: socket error at once; pause 2 s; Peer 3 opens
  assert.equal(c.world.peers.length, 3);
  assert.equal(c.world.peers[1].destroyed, true);
  c.lastDial().accept();
  await done;
  assert.ok(c.logs.some((l) => /new peer \(signalling: timeout\)/.test(l)), c.logs.join('\n'));
  assert.ok(c.logs.some((l) => /new peer \(signalling: socket-error\)/.test(l)));
  c.net.close();
});

test('ClientNet.connect: a Peer that lost the server before it ever opened is replaced, not reconnect()ed', async () => {
  const c = makeClient();
  c.world.openPlan.push('hang');
  const done = c.net.connect('1352');
  await settle();
  c.world.peers[0].disconnect();                               // its socket closed before OPEN (PeerJS: 'disconnected')
  await run(c.clock, PEER_OPEN_MS + 1000);
  assert.equal(c.world.peers[0].reconnects, 0);
  assert.equal(c.world.peers.length, 2);
  c.lastDial().accept();
  await done;
  c.net.close();
});

test('ClientNet.connect: losing the signalling socket mid-dial fails that dial at once; the next try is on a new Peer', async () => {
  const c = joining();
  await settle();
  const first = c.world.peers[0];
  first.emit('error', { type: 'network' });                    // "Lost connection to server." while the offer is out
  first.disconnect();
  await settle();
  assert.equal(first.dials[0].closed, true, 'failed now, not after DIAL_TIMEOUT_MS');
  await run(c.clock, 1000);
  assert.equal(c.world.peers.length, 2);
  assert.equal(first.destroyed, true);
  assert.equal(first.reconnects, 0);
  c.lastDial().accept();
  await c.done;
  assert.equal(c.result, 'ok');
  c.net.close();
});

test('ClientNet.connect: gives up after CONNECT_TRIES failed tries, with the last error and the stage it failed at', async () => {
  const c = joining();
  await run(c.clock, CONNECT_TRIES * DIAL_TIMEOUT_MS + 5000, 250);
  await c.done;
  assert.ok(c.result instanceof Error, 'gave up');
  assert.equal(c.result.type, 'timeout');
  assert.equal(c.result.stage, 'dial');
  assert.equal(c.world.peers.length, CONNECT_TRIES, 'one Peer per try');
  assert.deepEqual(c.world.peers.map((p) => p.dials.length), Array(CONNECT_TRIES).fill(1));
  assert.deepEqual(c.progress, Array.from({ length: CONNECT_TRIES }, (_, i) => `${i + 1}/${CONNECT_TRIES}`));
  c.net.close();
  assert.ok(c.world.peers.every((p) => p.destroyed), 'nothing left on the signalling server');
  const dials = c.world.peers.reduce((n, p) => n + p.dials.length, 0);
  await run(c.clock, 30_000, 1000);
  assert.equal(c.world.peers.reduce((n, p) => n + p.dials.length, 0), dials, 'and nothing dials in the background');
});

test('ClientNet.connect: a host that is not on the server (phone locked, refreshing) is waited for without using up tries — 30 s later it still gets in', async () => {
  const c = joining();
  const peer = () => c.world.peers[0];
  let hostBack = false;
  const expired = new Set();
  for (let t = 0; t < 30_000; t += 250) {
    await settle();
    const d = c.lastDial();
    if (d && !expired.has(d)) {                                // the server's EXPIRE for an offer to nobody, ~5 s later
      expired.add(d);
      c.clock.setTimeout(() => { if (!hostBack) peer().emit('error', { type: 'peer-unavailable' }); }, 5000);
    }
    await run(c.clock, 250, 250);
  }
  assert.equal(c.result, null, 'still waiting for the host after 30 s (the old budget gave up at 15 s)');
  assert.equal(c.world.peers.length, 1, 'the signalling socket is fine: the same Peer all along');
  assert.ok(peer().dials.length >= 4);
  assert.ok(c.statuses.includes('host-gone'));
  assert.ok(c.progress.slice(1).every((p) => p === `1/${CONNECT_TRIES} gone`), c.progress.join(', '));
  hostBack = true;                                             // the host picks up its phone
  for (let i = 0; i < 40 && !(c.lastDial() && !c.lastDial().closed); i++) await run(c.clock, 250, 250);
  c.lastDial().accept();
  await c.done;
  assert.equal(c.result, 'ok');
  c.net.close();
});

test('ClientNet: nudge() during a join ends the pause between tries (the page came back); close() stops it at once, even mid-wait', async () => {
  const c = joining();
  await settle();
  c.world.peers[0].emit('error', { type: 'peer-unavailable' });
  await settle();
  assert.equal(c.world.peers[0].dials.length, 1, 'pausing before the next try');
  assert.equal(c.net.nudge('visible'), true);
  await settle();
  assert.equal(c.world.peers[0].dials.length, 2, 'tried again without waiting out the pause');
  assert.equal(c.net.nudge('visible'), false, 'a try in flight is left alone');
  c.net.close();
  await c.done;
  assert.ok(c.result instanceof Error, 'closed mid-dial: rejected');

  const s = makeClient();
  s.world.openPlan.push('hang');                               // waiting for a signalling server that never answers
  let err = null;
  const p = s.net.connect('1352').catch((e) => { err = e; });
  await settle();
  s.net.close();
  await p;
  assert.ok(err, 'rejected now, not after PEER_OPEN_MS');
  assert.equal(s.clock.now() - 1_700_000_000_000, 0);
});

test('net: ICE has no dead TURN relay (openrelay.metered.ca resolves to 192.0.2.1 / 100::1 since 2026)', () => {
  const urls = ICE.iceServers.flatMap((s) => [].concat(s.urls));
  assert.ok(urls.length >= 2);
  assert.equal(urls.some((u) => /openrelay/.test(u)), false);
  for (const s of ICE.iceServers) {
    for (const u of [].concat(s.urls)) if (/^turns?:/.test(u)) assert.ok(s.username && s.credential, `${u} needs credentials`);
  }
});

// ============================================================
// JOINING end to end: createApp → ClientNet ⇄ fake PeerJS cloud ⇄ HostNet → Room
// ============================================================

/**
 * A fake PeerJS cloud that links a dial to the Peer registered under that id; channels carry clones one microtask
 * late. Knobs: `deaf` — the next N channels lose everything the HOST sends (its welcome never arrives);
 * `silent` — closing a channel does not tell the far side (iOS: the host never hears 'close').
 */
function switchboard(clock) {
  const world = { all: [], ids: new Map(), seq: 0, deaf: 0, silent: false, channels: [] };
  const later = (fn) => queueMicrotask(fn);
  const pipe = (a, b) => {
    a.send = (m) => { if (!a.open || a.deaf) return; const x = structuredClone(m); later(() => { if (b.open) b.emit('data', x); }); };
  };
  const shut = (me, other) => () => {
    if (me.closed) return;
    me.closed = true;
    const was = me.open;
    me.open = false;
    if (was) me.emit('close');
    if (world.silent || other.closed) return;
    other.closed = true;
    const w2 = other.open;
    other.open = false;
    if (w2) later(() => other.emit('close'));
  };
  world.makePeer = (id) => {
    const p = new Em();
    Object.assign(p, {
      id: id ?? `c${++world.seq}xxxxxxxx`, destroyed: false, disconnected: false, open: false, dials: [],
      destroy() { p.destroyed = true; p.open = false; if (world.ids.get(p.id) === p) world.ids.delete(p.id); },
      disconnect() { p.disconnected = true; p.open = false; p.emit('disconnected'); },
      reconnect() { p.disconnected = false; later(() => { p.open = true; p.emit('open', p.id); }); },
      connect(to) {
        const c = fakeConn(to);                                // the phone's end (.peer = the room)
        const h = fakeConn(p.id);                              // the host's end (.peer = the phone)
        pipe(c, h); pipe(h, c);
        c.close = shut(c, h); h.close = shut(h, c);
        if (world.deaf > 0) { world.deaf--; h.deaf = true; }
        world.channels.push({ c, h });
        p.dials.push(c);
        const host = world.ids.get(to);
        if (!host) clock.setTimeout(() => p.emit('error', { type: 'peer-unavailable' }), 5000);
        else later(() => { host.emit('connection', h); later(() => { c.open = h.open = true; h.emit('open'); c.emit('open'); }); });
        return c;
      },
    });
    world.all.push(p);
    later(() => {
      if (world.ids.has(p.id)) { p.emit('error', { type: 'unavailable-id' }); return; }
      world.ids.set(p.id, p);
      p.open = true;
      p.emit('open', p.id);
    });
    return p;
  };
  return world;
}

async function joinTable() {
  const clock = new FakeClock();
  const world = switchboard(clock);
  const netOpts = { timers: clock, now: clock.now, makePeer: world.makePeer };
  const opts = (storage) => ({
    timers: clock, now: clock.now, storage,
    makeHostNet: () => new HostNet({ ...netOpts, isHidden: () => false }),
    makeClientNet: () => new ClientNet(netOpts),
  });
  const host = createApp(opts(new Map()));
  const code = await host.host({ names: ['阿明'] });
  await settle();
  const phoneStore = new Map();
  const phone = createApp(opts(phoneStore));
  const names = () => host.state.room.players.map((p) => `${p.name}${p.connected ? '' : '(offline)'}`);
  return { clock, world, host, code, phone, phoneStore, names };
}

/** Start a join and let the clocks run until it settles (or `ms` pass). */
async function joinRun(t, names, ms = 60_000) {
  const out = { result: null };
  const quiet = console.error;
  console.error = () => {};                                    // join() logs the failures it also throws
  try {
    const p = t.phone.join(t.code, { names }).then(() => { out.result = 'ok'; }, (err) => { out.result = err; });
    for (let left = ms; left > 0 && out.result === null; left -= 250) await run(t.clock, 250, 250);
    await p;
  } finally { console.error = quiet; }
  return out.result;
}

for (const silent of [false, true]) {
  test(`join e2e: the welcome is lost after the hello got through → one quiet re-dial lands in the SAME seat (no 「已經有人叫」, no ghost)${silent ? ' — the host never hears the old channel close' : ''}`, async () => {
    const t = await joinTable();
    t.world.deaf = 1;                                          // channel 1: the hello arrives, nothing comes back
    t.world.silent = silent;
    const statuses = [];
    t.phone.on('change', (st) => { if (st.connMessage && statuses.at(-1) !== st.connMessage) statuses.push(st.connMessage); });
    const r = await joinRun(t, ['阿花']);
    assert.equal(r, 'ok', String(r?.message ?? r));
    assert.deepEqual(t.phone.state.mySeats, ['p2'], 'the seat the first hello made');
    assert.equal(t.phone.state.conn, 'online');
    await run(t.clock, 1000);
    assert.deepEqual(t.names(), ['阿明', '阿花'], 'one seat, online — no duplicate, no ghost');
    assert.equal(t.world.channels.length, 2, 'exactly one re-dial');
    assert.ok(statuses.includes('房主未有回應，再試緊…'), statuses.join(' | '));
    assert.ok(t.phone.connLog().some((l) => /no welcome in 12 s → re-dial/.test(l)));
    t.phone.leave(); t.host.leave();
  });
}

test('join e2e: a join that failed after its hello got through → 再試 (even with the name corrected) gets that same seat back, renamed in the lobby', async () => {
  const t = await joinTable();
  t.world.deaf = 2;                                            // the host's answers are lost on both channels of this join
  const r = await joinRun(t, ['阿花']);
  assert.ok(r instanceof Error, 'the join failed');
  assert.match(r.message, /再㩒「再試」/, 'worded for the 再試 button');
  assert.equal(r.refused, undefined, 'not a refusal: 再試 can help');
  assert.equal(t.phone.state.mode, null);
  assert.deepEqual(t.names(), ['阿明', '阿花(offline)'], 'its hello made a seat (one, however many times it said hello)');
  const pending = JSON.parse(t.phoneStore.get('bgb:seats:' + t.code));
  assert.equal(pending.length, 1);
  assert.equal(typeof pending[0].token, 'string', 'the token it brought is still on the phone');

  const r2 = await joinRun(t, ['花花']);                       // 再試, the name corrected meanwhile
  assert.equal(r2, 'ok', String(r2?.message ?? r2));
  assert.deepEqual(t.phone.state.mySeats, ['p2']);
  await run(t.clock, 1000);
  assert.deepEqual(t.names(), ['阿明', '花花'], 'the same seat, renamed — the old name is not left behind as a ghost');
  const saved = JSON.parse(t.phoneStore.get('bgb:seats:' + t.code));
  assert.deepEqual(saved.map((s) => [s.id, s.name]), [['p2', '花花']]);
  assert.equal(saved[0].token, pending[0].token, 'the host adopted the token the phone brought');
  t.phone.leave(); t.host.leave();
});

test('join e2e: the host only adopts a well-formed token nobody holds; a welcomed seat is never renamed by a new name', async () => {
  const t = await joinTable();
  const room = t.host._room;
  const tok = 't_' + 'ab'.repeat(9);
  room.receive('peerY', { t: 'hello', v: 2, deviceId: 'dev_y', seats: [{ name: '阿Y', token: tok }] });
  room.receive('peerZ', { t: 'hello', v: 2, deviceId: 'dev_z', seats: [{ name: '阿Z', token: 'bad token!' }] });
  room.receive('peerW', { t: 'hello', v: 2, deviceId: 'dev_w', seats: [{ name: '阿W', token: 'short' }] });
  const by = (n) => room.players.find((p) => p.name === n);
  assert.equal(by('阿Y').token, tok);
  assert.notEqual(by('阿Z').token, 'bad token!');
  assert.notEqual(by('阿W').token, 'short');

  const r = await joinRun(t, ['阿花']);
  assert.equal(r, 'ok');
  t.phone.leave();                                             // left on purpose: its tokens are forgotten
  await run(t.clock, 1000);
  const phone2 = createApp({ timers: t.clock, now: t.clock.now, storage: t.phoneStore,
    makeHostNet: () => null, makeClientNet: () => new ClientNet({ timers: t.clock, now: t.clock.now, makePeer: t.world.makePeer }) });
  t.phoneStore.set('bgb:seats:' + t.code, JSON.stringify([{ id: 'p2', name: '阿花', token: by('阿Y').token }]));
  const p = phone2.join(t.code, { names: ['阿C'] }).catch((e) => e);
  for (let i = 0; i < 40; i++) await run(t.clock, 250, 250);
  assert.equal(await p, undefined);
  assert.equal(by('阿Y').name, '阿Y', 'a seat that was welcomed (it has an id on the phone) keeps its name');
  assert.ok(room.players.some((x) => x.name === '阿C'), 'the new name is a new seat, as before');
  phone2.leave(); t.host.leave();
});

test('ClientNet.connect: after "no host", a dial that just times out (the server sent no EXPIRE this time) is still "host away", not a used-up try', async () => {
  const c = joining();
  await settle();
  c.world.peers[0].emit('error', { type: 'peer-unavailable' });   // try 1: EXPIRE at once
  await settle();
  await run(c.clock, 1000);
  assert.equal(c.world.peers[0].dials.length, 2);
  await run(c.clock, DIAL_TIMEOUT_MS);                         // try 2: silence, then our own timeout (seen live on the cloud server)
  await run(c.clock, 3000);
  assert.equal(c.result, null);
  assert.deepEqual(c.progress, [`1/${CONNECT_TRIES}`, `1/${CONNECT_TRIES} gone`, `1/${CONNECT_TRIES} gone`], 'no try used up, still 揾唔到房主');
  assert.equal(c.world.peers.length, 2, 'a fresh Peer after the hung dial all the same');
  c.lastDial().accept();
  await c.done;
  assert.equal(c.result, 'ok');
  c.net.close();
});

test('ClientNet.connect: a peer-unavailable followed by silent dials until CONNECT_MS still ends as "host gone" (a mistyped code asks to check the dice)', async () => {
  const c = joining('6666');
  await settle();
  c.world.peers[0].emit('error', { type: 'peer-unavailable' });
  for (let t = 0; t < CONNECT_MS + 2 * DIAL_TIMEOUT_MS && c.result === null; t += 500) await run(c.clock, 500, 500);
  assert.ok(c.result instanceof Error, 'gave up');
  assert.equal(c.result.hostGone, true);
  c.net.close();
});

test('join e2e: a browser without WebRTC (browser-incompatible) is told so and offered no 再試', async () => {
  const t = await joinTable();
  const make = t.world.makePeer;
  const clock = t.clock;
  const phone = createApp({
    timers: clock, now: clock.now, storage: new Map(),
    makeClientNet: () => new ClientNet({ timers: clock, now: clock.now, makePeer: (...a) => { const p = make(...a); clock.setTimeout(() => p.emit('error', { type: 'browser-incompatible' }), 10); return p; } }),
  });
  const quiet = console.error; console.error = () => {};
  let err = null;
  try {
    const p = phone.join(t.code, { names: ['阿花'] }).catch((e) => { err = e; });
    for (let i = 0; i < 40 && !err; i++) { await run(clock, 250, 250); }
    await p;
  } finally { console.error = quiet; }
  assert.ok(err, 'failed');
  assert.equal(err.fatal, true);
  assert.match(err.message, /Safari/);
  assert.doesNotMatch(err.message, /再試/);
  t.host.leave();
});

test('join e2e: a mistyped code (no host, silent dials) ends with the check-the-dice wording', async () => {
  const t = await joinTable();
  const wrong = t.code === '1111' ? '2222' : '1111';
  const quiet = console.error; console.error = () => {};
  let err = null;
  try {
    const p = t.phone.join(wrong, { names: ['阿花'] }).catch((e) => { err = e; });
    for (let i = 0; i < 400 && !err; i++) await run(t.clock, 500, 500);
    await p;
  } finally { console.error = quiet; }
  assert.ok(err, 'failed');
  assert.match(err.message, /骰/);
  assert.match(err.message, /再試/);
  t.host.leave();
});
