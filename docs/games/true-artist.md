# 真畫家 (true-artist) — play-flow spec

> A new game, played like 瞎掰王 9upper (`docs/games/9upper.md`): one 估嘅人 per round; among the others ONE 真畫家
> knows the topic, every 假畫家 holds a DIFFERENT clue of it; everybody draws at the same time; the 估嘅人, who sees
> only the category, picks who the real painter is. Scoring mirrors 9upper (§5 *Scoring*).
> Code: `js/games/true-artist/{game,grid,script,ui,index}.js` + `style.css`; bank `js/data/true-artist-topics.js`
> (bag id `true-artist`); tests: `tests/true-artist.test.mjs`. Template: `docs/DESIGN.md` §15.9. All times UTC.
> All player-facing text is Hong Kong Cantonese.

## 1. At a glance

| | |
|---|---|
| Players | 4–10 (a 估嘅人 + 3–9 painters: one 真畫家, 2–8 假畫家; the bank has 8 clues per topic, so 8 fakes at most) |
| Length | about 2–3 min per round; default every seat guesses once → 15–30 min |
| Narration | optional — public cues only; the topic is never said before the result |
| Single device | full — 📝 paper only: the cards go round behind private gates, the phone lies in the middle with the clock |
| Paper mode | yes (`meta.paperMode`): 畫法 📱 手機畫板 / 📝 實體紙筆 |
| Bank | `true-artist`: `export const TOPICS = [{ w, cat, level, clues: [8 strings] }]`, key `w`; no repeats across rounds and games (`core/bag.js`) |

**What the phones do.** Rotate the 估嘅人, pick the 真畫家 at random, deal a distinct clue to every 假畫家, keep every card
private, time the drawing, (phone mode) carry every drawing to every phone, run the one-line explanations, take the pick,
score, keep the scoreboard and the recap.

**What happens at the table.** The drawing (on paper in paper mode), the one-line explanations, the banter.

## 2. Setup

### Config

| key | UI label | type | default | notes |
|---|---|---|---|---|
| `laps` | 每人做幾次估嘅人 | int 1–3 | 1 | total rounds = players × laps (like 9upper's 快玩) |
| `drawMode` | 畫法 | select `phone` / `paper` | `phone`; `paper` on one phone | no field on one phone (paper is forced) |
| `drawSecs` | 畫畫時間 | select 0 / 30 / 45 / 60 / 90 / 120 | 60 | 0 = 唔限時 (every painter taps 畫好喇); any whole number 0 or 30–120 validates |
| `explain` | 亮畫之後每人講一句 | bool | true | off → straight from the drawings to the pick |
| `speakOrder` | 講嘢次序 | select `system` / `judge` / `free` | `system` | shown only with `explain`. 系統派 (random every round, drawn independently of the real painter) · 估嘅人揀 (the 估嘅人 calls names) · 自己決定 (the table sorts it out; ticks only) |
| `showCategory` | 大家都見到類別 | bool | true | the 估嘅人 too |
| `guesserSeesTopic` | 估嘅人都知道題目 | bool | false | 易玩版; off = the intended, harder game |
| `passPhone` | — (hidden) | bool | `true` in a one-phone room | set by `config.defaults` from `env.singleDevice` (DESIGN §7.1 #3); forces paper |

`config.defaults(n, prev, env)` keeps the last tastes and ignores junk; `env.singleDevice` → `passPhone: true`, `drawMode: 'paper'`;
a later room with phones of their own (`singleDevice: false`) after a forced paper gets `drawMode: 'phone'` back.

### Validation

Errors: head-count outside 4–10; any out-of-range value (「「畫畫時間」設定唔啱。」); one phone + `drawMode: 'phone'`
(「一部手機玩要用紙筆畫：大家一齊畫，部手機淨係計時。」).
Warnings: `guesserSeesTopic` (易玩好多); no category (假畫家會好難扮); phone mode at 9+ players (每人嘅畫會細啲；畫板會滿);
more than 20 rounds.

Summary lines: 「6 人：1 估嘅人 + 1 真畫家 + 4 個假畫家 — 最啱玩嘅人數」, 「共 6 輪（每人做 1 次估嘅人）」, 📱 手機畫板 /
📝 實體紙筆 / 一部手機：用紙筆畫, 畫畫時間, the explain order, and the two switches when off-default.

## 3. Flow

Per round: `deal → draw → explain (optional) → guess → result`, then the next round or `over`.

### 3.1 `deal` — everybody reads their card

The 估嘅人 is public and rotates one seat to the left each round (round 1: random). The painters are every other seat
present at the deal, in seat order from the 估嘅人's left (`painters`, public — also the cell order of the picture).
`real` is uniform over the painters; the fakes get `sample(topic.clues, fakes)` — distinct, random, never more fakes
than clues (a topic with fewer usable clues is never drawn; a clue that contains the topic or repeats is never dealt).

Every card has the same three lines (hold-to-peek `Cover`, the same shape for every role):

| role | line 1 | line 2 | line 3 |
|---|---|---|---|
| 估嘅人 | 你係估嘅人 🔍 | 你唔知題目 (or 題目：X with 估嘅人都知道題目) | 類別：Y / 類別：秘密 |
| 真畫家 | 你係真畫家 🖼️ | 題目：X | 類別：Y / 類別：秘密 |
| 假畫家 | 你係假畫家 🎭 | 線索：Z | 類別：Y / 類別：秘密 |

Each seat of the round taps 「睇好喇 ✓」 (`ready`); when every present seat has, the drawing starts. The public card on top
reads 「類別 · ⭐ 1 分」 / the category (「？？？」 when hidden) / 「題目淨係真畫家知道」.
Cue: 「第 1 輪，阿明 做估嘅人。今輪類別係「動物」。真畫家知道題目，假畫家各有一條線索。大家睇自己張卡，睇完㩒「睇好喇」。」
(one phone: 「部手機逐個傳，睇完㩒「睇好喇」交俾下一位。」; a fresh deal says why first, 3.6).

### 3.2 `draw` — everybody at once

The clock (`drawSecs`, label 畫畫時間) runs; the host's ⋯ has 「🎛️ ＋30 秒畫畫時間」 (`@more-time`, until 5 minutes are left).
- **Phone:** each painter draws on their own phone (Canvas, tools `full`: 8 colours, 3 widths, eraser, ↩, 🗑️). The strokes go
  into the painter's own cell of the round's one picture (§5 *Ink*); others' drawings are not shown until the drawing ends.
  「畫好喇 ✓」 asks twice (「確定畫好？再㩒一下」) and puts the pen down for good. A gentle meter appears at 75 % of the
  painter's fair share of the picture (「🖍️ 畫板用咗 80%」).
- **Paper:** 「喺你張紙度畫，唔好俾人睇到。」 and the same 畫好喇.
- The 估嘅人 waits (「大家畫緊，你唔好望佢哋畫！」) and may end it early: 「⏹ 夠鐘，唔使等」 (asks twice).
- Ends: the clock, every present painter's 畫好喇, the 估嘅人's stop, or the host's ⏭.
Cue: 「全部畫家一齊畫！有 60 秒。」 (paper: 「大家攞起紙筆，…」).

### 3.3 `explain` — one line each (optional)

Phone mode: every phone shows the drawings side by side (one tile per painter, labelled by name, tap a tile to see it big,
「✕ 細返」). Paper: 「🖼️ 大家亮出張紙！」. Then each painter says one line about their drawing:
- 系統派: 「🎤 輪到 阿B」 / 「下一位：阿C」; the speaker's 「我講完」 or the 估嘅人's 「下一位」 ends a turn (both carry the turn
  number, so two taps end one turn). A cue per turn: 「下一位，阿C。」 / 「最後一位，阿D。」
- 估嘅人揀: rows read 「👉 叫佢講」 for the 估嘅人; 「✅ 佢講完」 ends the turn.
- 自己決定: nobody is up; a painter taps 「我講完」, the 估嘅人 taps a row (「👆 講完喇」).
The 估嘅人 may go to the pick at any time: 「我要揀 🔍」 (asks twice: 「唔使再聽？再㩒一下」). When every present painter has
spoken, the pick starts by itself. Cue: 「夠鐘！大家睇吓啲畫。逐個用一句講吓自己畫咗乜，阿B 先講。」

### 3.4 `guess`

The 估嘅人 picks one painter (`PlayerPicker`, 「就係佢！」 — the picker's own confirm); the drawings stay on screen. Everybody
else: 「阿明 諗緊邊個係真畫家…」 and their card under a hold cover. Cue: 「阿明，邊個先係真畫家？」 (with 「夠鐘！…」 in front
when there was no explain step).

### 3.5 `result`

Every phone: the verdict (「🎯 估中！阿美 先係真畫家。」 / 「🎭 估錯！阿B 係假畫家，真畫家係 阿美。」), the points line, the topic
big with its category and stars, 「🖼️ 真畫家：阿美」, 「🎭 假畫家嘅線索」 (every fake and the clue they drew from, the picked one
highlighted), 「分數變動：…」, and in phone mode the drawings again, each tile labelled 「· 🖼️ 真」 / 「· 🎭 假」.
The 估嘅人 taps 「下一輪」 / 「睇總結」; a 💤 估嘅人 lets anybody. Cue: 「題目係：長頸鹿！真畫家係 阿美。阿明 估中！兩個人各加 1 分。」

### 3.6 呢輪作廢 and 💤 唔喺度 (decision D4)

- **🗑️ 呢輪作廢** (`@void-round`): no score; the topic is not dealt again. During `guess` (or when the host names the 估嘅人)
  the 估嘅人 is the stuck seat: the next seat guesses now and the stuck one's turn moves to the end of this lap, once
  (as 9upper's `deferSlot`). Otherwise the same 估嘅人 gets a fresh deal. `canVoid` refuses a scored round
  (「呢輪已經計咗分，㩒「下一輪」就得」).
- **💤** (`@absent` / `@present`, public): the 估嘅人 → the round is void and the seat moves on (their turns are dropped). A
  painter while the cards are out (`deal`) → the round is dealt again without them **whoever they were**, so it never tells
  the table whether they held the topic. Drawing → nobody waits for their 畫好喇 (their drawing stands). Explaining → their
  turn is passed. Guess / result → their card stands (they can still be picked). From the next deal on: no card, no turn as
  估嘅人. Refused when fewer than 3 seats would be left (a 估嘅人 + two painters).
- A fresh deal says why, on screen (「🔄 阿B 唔喺度，重新派過卡（題目、身份都換晒）」) and in the cue.

### 3.7 `over`

`result()`: winners = top score (ties share); `linesTitle` 「分數點嚟」; lines: one breakdown per player
(「🏆 阿美 4 分：估中真畫家 +2、做真畫家俾人認出 +2」), 🎭 最勁假畫家, 🔍 最準估嘅人, 🖼️ 最易認嘅真畫家, then one section per
round (topic, category, stars, who was real, who was picked, every fake's clue, the score line), then the voided rounds.
Phone mode leaves a keepsake: one picture per round — the grid of everybody's drawing (results screen, 💾 儲存圖片).

## 4. Single-device play (DESIGN §7.1)

- `passPhone` is set from `env.singleDevice`; the drawing is always on paper (validate refuses the phone board).
- **deal:** a named, private focus on every seat of the round that has not looked — the phone goes round behind
  「交俾 X · 其他人唔好望 · 睇卡」 gates (clockwise from the holder); each seat holds its card and taps 睇好喇.
- **draw:** no focus — the phone lies in the middle with the clock; anybody taps 「全部畫好 ✓」 (a table tap,
  `api.tableSend({ type: 'done' }, { confirm: '全部畫好？' })`: it ends the drawing, so it takes a second tap). A painter who
  forgot their clue picks their own name (#9) and peeks behind the private gate.
- **explain / guess:** an `open` focus on the 估嘅人 (「阿明 揸機 · 小美 講緊」 / 「揀真畫家」): the 估嘅人 holds the phone face up and
  runs the turns (「✅ 講完 · 下一位」, name rows) and picks on it. The 估嘅人's own card is not drawn on this public screen.
- **result:** no focus — the phone goes to the middle; 「大家睇完 ✓ · 下一輪（一下就得）」 is one table tap (`seats` includes the
  估嘅人, so it counts for them).
- No 「你」 on the table screens (names only).

Phone mode on a phone that holds two or more seats (a friend without a phone): the seats are called one after the other and share
the one clock, so the second painter may get little of it; the draw screen says so on that phone (paper is fairer).

## 5. Engine

### State (plain JSON)

`cfg`, `players`, `order`, `phase`, `deadline`, `timerLabel`, `totalRounds`, `roundNo`, `judges` (the planned 估嘅人 per round),
`judgeLaps`, `moved`, `voids`, `absent` (public), `inkEpoch`, `dealNo`, `scores`, `stats`, `history`, `cueAck`, `round`:
`{ n, key, guesser, painters, real (PRIVATE), topic { w (PRIVATE), cat, level, clues (PRIVATE) }, clues { pid: clue } (PRIVATE),
acks, done, queue, spoken, speaker, turnNo, pick, result, redo }`.

### Actions (all validated; bad input returns the state unchanged, never throws)

| action | who | when |
|---|---|---|
| `ready` | a seat of the round, own tap only | `deal` |
| `done` | a painter (own), or a table tap (`table: true, seats`) for every painter of that phone | `draw` |
| `done { turn }` | the speaker or the 估嘅人 (table taps count for the seats they carry) | `explain`, 系統派 / 估嘅人揀 |
| `done` / `done { target }` | a painter for themselves / the 估嘅人 for anybody | `explain`, 自己決定 |
| `call { target }` | the 估嘅人 | `explain`, 估嘅人揀; a painter who has not spoken, not 💤 |
| `stop` | the 估嘅人 | `draw` |
| `decide` | the 估嘅人 | `explain` |
| `pick { target }` | the 估嘅人, own tap only | `guess`; any painter of the round (💤 included) |
| `next` | the 估嘅人 (or a table tap carrying them); anybody when the 估嘅人 is 💤 | `result` |
| `@cue-done`, `@next`, `@void-round`, `@absent`, `@present`, `@more-time` | host | §3.6; `@next` skips every step but `guess` |

### Timers

Only `draw` (when `drawSecs > 0`): `advance` at the deadline ends the drawing. `@more-time` adds 30 s.

### Views (whitelist)

Public: `title` (第 n/total 輪), `subtitle` (X 做估嘅人), `round`, `absent`, `redo` (deal only), `guesser`, `painters`, `scores`,
`category` (null when hidden), `level`, `drawMode`, `drawSecs`, `explainOn`, `speakOrder`, `passPhone`, `last`, `rolesInPlay`,
`deal { done, total, mine }`, `draw { done, total, mineDone, canDraw }`, `turn { pid, spoken, no, queue, next }`, `hint`,
and from the result on `result { guesser, real, pick, correct, d, topic, cat, level, clues: [{ pid, clue }], changes, lines }`.
Own only: `mine { role, topic, clue, cat }` and `roleId` — the topic only for the 真畫家 (and the 估嘅人 with
`guesserSeesTopic`), a clue only for its own 假畫家. The table view (`pid = null`) has neither.

### Ink (phone mode, `grid.js`)

The session keeps one drawing per round (DESIGN §15.10), so the painters share it by cells: the picture is a 2 × 2 (≤ 4
painters) or 3 × 3 grid; painter `i` of `painters` owns cell `i`. The painter's Canvas works on a full square; the UI's
`createCellEncoder(cellBox(i, count))` maps every point into the cell, drops points closer than 2–3 cell units to the last one
sent (the last point of a stroke always goes) and scales the width; tiles map a cell back with `painterInk`. 🗑️ 清除 would wipe
every cell (`op: 'clear'`), so the UI sends one `undo` per stroke of the painter instead. The encoder also takes a per-painter `limit()` (my `inkShare` minus the points I already have in the picture): past it the stroke is
closed for everyone, the board stops taking new strokes and toasts 「你嘅畫板滿喇」, so the sum can never pass the session's
12,000-point picture (tested with a fast finger, 16+ units a frame). `canInk` = phone mode, `draw`, a painter who has not tapped 畫好喇.
`inkEpoch` moves on with every deal (redeals included) in phone mode.

### `focus`

`deal`: `{ pids: [present seats of the round that have not looked], label: '睇卡' }` · `draw`: phone `{ pids: [painters still
drawing], label: '畫畫' }`, paper `null` · `explain` / `guess`: `{ pids: [估嘅人], open: true, label: '「{講嘅人} 講緊」 | 「大家自己講緊」 | 「叫緊人講」' | '揀真畫家' }` ·
`result`: one phone `null`, else `{ pids: [估嘅人], open: true, label: '揭曉' }` · a 💤 估嘅人 is never called.

### `blocking(state, pid)`

`deal`: every seat that has not looked · `draw`: a painter still drawing, only when there is no clock · `explain`: the speaker
in 系統派 (phones of their own), the 估嘅人 in 估嘅人揀 while nobody is up · `guess` / `result`: the 估嘅人. Never a 💤 seat.

### `autoAct`

`ready` · `done` (a painter) / `stop` (the 估嘅人) · `decide` (the 估嘅人) or the speaker's `done` · a random `pick` · `next`.

### Scoring (D = `topic.level`, 1–3 stars, shown to everybody)

Everybody starts on 0 (9upper's 3-point start only pays for its 收皮啦 penalty, which this game does not have).

| the 估嘅人 picks | 估嘅人 | 真畫家 | the picked 假畫家 | other 假畫家 |
|---|---|---|---|---|
| the 真畫家 | +D | +D | — | 0 |
| a 假畫家 | 0 | 0 | +D | 0 |

Highest total wins; ties share the win. Stats for the awards: `guessed`, `hit`, `real`, `found`, `fooled`.

## 6. Edge cases → test list (`tests/true-artist.test.mjs`)

Meta / rules / bank shape (8 distinct clues, none containing the topic); the real `core/bag.js` (named `TOPICS` export, no
repeats, persisted keys); config defaults / one phone / validation / fields / summary; rotation (every seat `laps` times, to the
left, random start); one real painter, distinct clues of the topic, never more fakes than clues, dirty clues skipped, empty or
throwing bank → emergency cards; no repeated topic in a game; full games for 4 and 8 players; the scoring table for D = 1, 2, 3;
the recap adds up; draw clock / 畫好喇 / stop / ＋30 秒 / paper; `inkEpoch`; the three explain orders; the pick and 下一輪
rights; secrecy at every step (views, cues, hints) in four configs; fresh views, plain JSON, determinism; one phone (focus,
table taps, a full game); 💤 the 估嘅人, a painter mid-deal (redeal whoever), mid-draw / mid-explain, the 3-seat floor,
@present; 呢輪作廢 (redeal, stuck in the guess, named seat, scored round); blocking + autoAct unstick everything; @next and cues;
fuzzers (every head-count × mode; random voids / absences); every legal action changes the state; garbage never does; grid
maths, the encoder, the 12,000-point budget; a fake-DOM UI test (no wrong topic / clue on any screen) and the UI wiring.

## 7. 貼心 touches

- Every card has the same three-line shape; the category is on top of every screen; a re-peek card under every later step.
- 畫好喇, 夠鐘 and 我要揀 ask twice — a stray tap never ends a drawing or the explanations.
- Tap any drawing to see it big; after the result each tile says 真 / 假.
- The result lists every fake's clue, so the table can laugh at how each one got there.
- 💡 says what to do now for every role and phase (never the topic); 📖 has the full rules, scoring and the one-phone way.

## 8. Framework requests

None. (A per-painter ink channel would let painters draw on full-resolution canvases; the cell grid fits the existing single
`session.drawing` and makes the keepsake a tidy grid.)
