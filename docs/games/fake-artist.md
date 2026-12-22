# 假畫家 (Fake Artist) — play-flow spec

> Rules source: `docs/research/fake-artist.md` (paraphrased from the Oink booklet and BGG; nothing copied). Its
> "## Verification" section (fact-check 2026-10-03 UTC) overrides the draft; this spec follows the verified text:
> the question master (QM) picks the theme and the title and knows the fake; clockwise, one stroke per turn, two laps;
> everybody but the QM votes at once; the fake is caught when it is among the most-pointed (current print) and then
> gets exactly one guess; points-v1 (fake + QM +2, or every real artist +1); first to 5 — or, like the current print,
> no points at all (`scoring: 'none'`: each round is just won by one side).
> Code: `js/games/fake-artist/{game,script,ui,index}.js` + `style.css`, tests: `tests/fake-artist.test.mjs`.
> Template: `docs/DESIGN.md` §15.9. All times UTC. All player-facing text is Hong Kong Cantonese.
>
> The game is listed under the generic name 假畫家 with our own word bank and art (research: the original publisher has
> asked a fan web app to stop; the name, logo and rulebook text carry the risk, the draw-and-vote mechanic does not).

## 0. Rules audit (QA 2026-10-03 UTC, against the verified research)

| # | verified rule | this spec | code | status |
|---|---|---|---|---|
| 1 | First QM: players pick (random/volunteer); next QM = the player to the left | §2 Dealing | `qmPtr` random, +1 each round; carried across games | OK (+ carry) |
| 2 | QM announces the theme to everybody, the fake included; picks a title; never draws, votes or guesses; knows the fake | §3.1–3.2 | `theme` public, `mine.fake` QM only, QM not in `artists` | OK |
| 3 | Deal: one X among the artists, random; the QM never gets it | §2 Dealing | `pickFakes` uniform over `artists` | OK |
| 4 | Each artist a distinct pen; a stroke's colour identifies its author | §3.4 Pens | was: deepened lobby colours (two yellows ΔE 3 apart) | **FIX** → 12 distinct `PENS`, `view.pens` |
| 5 | QM picks who draws first (official); then clockwise | §3.3 | `first: 'qm'` default; `auto`/`random` offered; app QM random | OK |
| 6 | One continuous stroke per turn, two laps, same order; pen up = turn over | §3.4 | `turnOrder` × `laps`; Canvas `oneStroke` + `minStrokeLen`; `stroke` sent after `onStrokeEnd` (§15.10) | OK |
| 7 | Vote at once, every artist incl. the fake, never self, QM out | §3.5 | `vote.voters = artists`, self refused | OK |
| 8 | Tie: current print `must-guess` (F among the most-pointed = caught); v1 `escape`; house `revote` | §3.5 | `resolveVote`, exhaustive oracle test | OK |
| 9 | Caught → exactly one guess, QM judges; not caught → no guess | §3.6 | `guess`/`judge`, one verdict | OK |
| 10 | points-v1: not caught or right guess → fake +2, QM +2; wrong guess → every real artist +1, fake/QM 0 | §5.6 | `finishRound` | OK |
| 11 | First to 5, checked after the round; overshoot legal; simultaneous crossing (unruled) → highest, co-winners | §3.8 | `ending`, `result()` | OK |
| 12 | Later prints have no points; the engine must expose the scoring mode | §2 `scoring` | was missing | **FIX** → `scoring: 'none'` |
| 13 | Void the round when the fake/an artist drops; a dropped QM is replaced by the next in order | §5.2 | was missing | **FIX** → `@void-round` |
| 14 | Human QM below 5 players: reject unless unofficial counts are allowed | §2 Validation | 4 players + QM allowed with a warning (explicit choice) | OK (documented) |
| 15 | Missing ballot → abstain, flagged; a stalled guess → wrong, host override | §5.2, §5.5 | `@next`/autoAct | OK |
| 16 | Title never reaches the fake / a shared screen / TTS before the guess is locked | §3.6 | judge-only `guess.word`; swap tests; UI fake-DOM test | OK |
| 17 | Validation wording vs the research (5 = official minimum; 9+ hard to catch) | §2 Validation | said QM + 4 artists was below the minimum; advised 1 lap at 9+ | **FIX** |
| 18 | Large groups (house rule): two fakes who do not know each other; exposed = among the two most voted, ties exposed; they guess at the same time; the sample scoring | §3.10 | `fakes` 1–3 (`maxFakes`), `cutVotes`, `finishRound` | NEW — one vote per artist, not two (open question) |

**Words (re-run N3):** 局 is a round, 圈 is a lap of strokes; 輪 appears only in 輪到 / 輪流.

## 1. At a glance

| | |
|---|---|
| Players | 3–10 (the research says 5–10 with a human QM; with the app as QM 3–4 players work and are the common travelling-group case, so the engine and `meta.players` say 3–10) |
| Length | 3–5 min per round, default first to 5 points ≈ 20 min |
| Narration | optional — short public cues only; never the word before the guess is locked |
| Single device | full — 📱 pass the phone clockwise, each player draws one stroke with a finger; 📝 paper works too (see §4) |
| Paper mode | yes (`meta.paperMode`), chosen at setup |
| Banks | `draw` (`{ w, alt, level, cat }`): the **category is the theme** shown to everybody, `w` the secret title, `alt` the aliases that count as a right typed guess |

**Two choices made at setup (user requirement):**

- **畫法 — 📱 手機畫板 / 📝 實體紙筆.** Phone: the shared Canvas, everybody watches the line appear live, one colour per seat.
  Paper: the app deals the theme and the word, names whose turn it is (name + colour) and how many laps remain, and the
  drawer taps 「畫完」 after drawing on the real sheet.
- **出題方式 — 手機出題 / 輪流有人出題.** App: a random word from the bank, nobody sits out, nobody knows who the fake is
  except the host process. Player: the QM (rotates one seat left each round) types a theme and a word (or rolls one with 🎲),
  does not draw or vote, knows who the fake is, rules on the fake's guess, and scores **with the fake** when the fake side wins.

**What the phones do.** Deal the word, hide the fake, enforce the turn order and laps (phone mode: one stroke per turn,
too-short strokes are discarded), run the simultaneous vote and the tie rule, run the fake's one guess, score points-v1,
rotate the QM, keep the scoreboard and decide when the game is over.

**What happens at the table.** The banter (no naming the title), the drawing itself in paper mode, and — in 開口講 mode — the
guess, spoken aloud.

## 2. Setup

### Config

| key | UI label | type | default | notes |
|---|---|---|---|---|
| `draw` | 畫法 | select `phone` / `paper` | `phone` | |
| `qm` | 出題方式 | select `app` / `player` | `app` | `player` only offered (and valid) from 4 players: 3 artists + the QM |
| `fakes` | 假畫家人數 | select 1–3 | 1 | the house rule for big groups (§3.10). Offered only up to `maxFakes(artists)` = `max(1, min(3, ⌊(artists − 2) / 2⌋))`, so the real artists stay at least fakes + 2: 2 fakes from 6 artists, 3 from 8 (with a human QM the QM does not count; with the app as QM every seat draws). One fake is always allowed. A value the table has outgrown stays listed as 「3 個（人數唔夠）」 and `validate` refuses it. The fakes do not know each other. Every preset sets 1. Shown in the summary only when it is not 1: 「2 個假畫家（佢哋唔知對方係邊個）」 |
| `laps` | 畫幾圈 | int 1–3 | 2 | official: 2 laps = 2 × artists strokes |
| `tieRule` | 平票點算 | select | `must-guess` | `must-guess` current official print (the fake in the top = caught, so it must guess); `escape` v1 booklet (any tie at the top = not caught); `revote` house rule (§3.5). The ONUW-style reveal-everybody rule gives the same outcome as `must-guess` and is not a separate option |
| `guess` | 估題目方式 | select `spoken` / `typed` | `spoken` | typing is opt-in (BACKLOG #22); spoken needs no typing at all |
| `scoring` | 計分 | select `points` / `none` | `points` | `points` = points-v1 of the v1 print (fake + QM +2 / every real artist +1, first to `target`). `none` = the later prints, which have no points: each round is won by the fake side or by the artists; the game is `rounds` long and whoever won the most rounds wins (**[DESIGN]**: the print has no game winner at all). `points` stays the default because it is the only mode with a goal for the evening; the current-print tie rule is the default either way |
| `endMode` | 結束方式 | select `target` / `rounds` | `target` | only with `points` (`none` is always `rounds`) |
| `target` | 目標分數 | int 1–15 | 5 | shown for `target`; first to reach it, checked after the round is scored |
| `rounds` | 打幾多局 | int 0–20 | 0 | shown for `rounds` and for `none`; 0 = one round per player (N rounds) |
| `first` | 邊個先畫 | select `qm` / `auto` / `random` | `qm` | shown only with a QM. `qm` = the QM taps who starts (**the official rule, the default**), `auto` = left of the QM (house rule: no tell), `random`. With the app as QM there is nobody to choose: the first drawer is random over all artists |
| `turnSecs` | 每筆限時（秒） | seconds 0–60 | 0 | 0 = no clock; a timed-out stroke is **given up** (the slot is used, no second chance) |
| `antiStreak` | 上一局嘅假畫家呢局唔做 | bool | false | BACKLOG #20; only while ≥ 3 other candidates remain. Also covers the first round of the next game (`carry.lastFake`; with several fakes `carry.lastFakes`, and all of them sit out while ≥ 2 × fakes + 1 candidates remain) |
| `topics` | 題目類別 | categories → `{ cats, levels }` | `{ cats: [], levels: [] }` | empty cats = every drawable category; empty levels = 簡單 + 中等 (level 3 is not drawable one stroke at a time). Only affects words the app picks (手機出題, and the QM's 🎲) |
| `vote` | 投票方式 | select `ballot` / `point` | `ballot`; `point` in a one-phone room | `ballot` = each artist picks on a phone in secret (one phone: in turn, behind hand-over cards). `point` = **一齊指** (U7, the research's physical 3-2-1 point): the table counts 「三、二、一，指！」, everybody points at once, one person enters who pointed at whom (§3.5) |
| `passPhone` | — (hidden) | bool | `false`; `true` in a one-phone room | set by `config.defaults` from `env.singleDevice` (DESIGN §7.1 #3): the phone goes round, so secret ballots start with a shared look at the picture and the cues say 「輪流投」 (§3.5) |

**Drawable categories.** The bank also holds charades-style categories (`成語`, `歇後語與俗語`, `抽象`, `電影與故事場面`, `動作`);
they are listed in `EXCLUDED_CATEGORIES` and never offered or drawn. A test fails if the bank gains or loses a category without
a decision. A word is skipped when the theme (= its category) would hand the answer to the fake: the category contains the word
or one of its aliases, or the word contains the category (e.g. `小鳥` under `雀鳥`, `太空人` under `太空`).

`config.defaults(n, prev, { singleDevice })` keeps every taste from the last game, re-checks the head-count (`qm: 'player'` falls back
to `app` below 4 players, `first: 'qm'` falls back to `auto` without a QM) and ignores junk. Old configs missing newer keys validate.
With `singleDevice` (one phone holds every seat) it picks pass-the-phone defaults: `qm: 'app'` (research: the shared phone cannot show a QM
the fake privately; the app asks), `turnSecs: 0` (handing the phone over would eat into a stroke clock), `vote: 'point'` (U7) and the hidden
`passPhone: true`; every other taste is kept. A later room with several phones (`singleDevice: false`) and `prev.passPhone` gets
`vote: 'ballot'` and `passPhone: false` back. `validate(cfg, n, env)` warns on one phone with secret ballots:
「一部手機建議揀「一齊指」：唔使逐個傳部機投票，亦冇人聽到前面點投」.

### Presets with a reason (BACKLOG #8)

`config.presets(n) → [{ id, label, reason, cfg }]`, `cfg` a patch over the current config; every preset passes `validate` and
plays through the fuzzer for every n.

| id | label | when | patch | reason |
|---|---|---|---|---|
| `standard` | 標準 | always | phone, app, 2 laps, points, first to 5 | 「6 人：人人都畫，先到 5 分 — 最啱玩嘅人數」 (the why follows the head-count: 易俾人睇穿 / 平票好常見 / 最啱玩 / 假畫家較難揪) |
| `paper` | 紙筆 | always | `draw: 'paper'` | 「有紙有筆：大家望住同一張紙，手機淨係派題同投票」 |
| `host` | 輪流出題 | n ≥ 5 | `qm: 'player'` | 「官方玩法：輪流做出題者，佢唔畫，但知邊個係假畫家」 (5 = QM + 4 artists, the official minimum; at 4 the form still offers it, with a warning) |
| `quick` | 快玩 | always | points, rounds, 3 | 「時間唔多：淨係玩 3 局，比總分」 |
| `noscore` | 唔計分 | always | `scoring: 'none'`, rounds 0 | 「新版盒玩法：每局淨係分勝負，每人一局」 |

Tested: every preset is valid for every n, plays to the end, and no two presets play the same (their summaries differ).
Every preset patch carries `fakes: 1`: a preset is a known-good set-up, and several fakes is an explicit choice in the form.

### Validation

Errors (block start): head-count outside 3–10; any key with an out-of-range value; `qm: 'player'` below 4 players; more fakes
than the artists hold (「6 個畫家最多 2 個假畫家：真畫家要比假畫家多最少 2 個。」). `config.defaults` clamps a remembered `fakes`
to the new head-count, so a smaller table never starts with a refused value.

Warnings (shown, do not block): ≤ 3 artists (「好易俾人睇穿」; with a QM: 「官方最少要 5 人」 — the research's "reject unless
allowUnofficialCounts": choosing 輪流出題 at 4 is that explicit opt-in); ≥ 9 artists (the fake is hard to catch); `escape` with ≤ 5 artists
(heavily favours the fake); more than 24 strokes; target > 8; a rounds game over 12 rounds; a stroke clock under 5 s; `antiStreak` with
3 artists. The default set-up for 5–8 players has no warning at all (tested). Removed in the 2026-10-03 QA: a warning that called QM + 4
artists "below the official minimum" (it *is* the minimum), the advice to draw 1 lap at 9+ (fewer strokes make the fake even harder to
catch), and a warning about `first: 'qm'` that fired on every default app-QM set-up.

### Dealing

1. Round 1 QM (player mode): where the last game of 假畫家 stopped (`carry.nextQm`, so the rotation runs on through the evening), else
   random over all seats; then one seat left each round (the research: next QM = next in seat order).
2. The word: app mode draws through the bag (`draw`, filtered by categories and levels, relaxing level → category → everything;
   an emergency list covers a bank that cannot be loaded). Player mode: typed (or rolled) at `qm-input`.
3. The fake is dealt **uniformly at random among the artists** (never chosen by the QM; the QM is never the fake). `antiStreak`
   keeps last round's fake out of the draw while enough candidates remain. With `fakes` > 1: `min(fakes, maxFakes(present artists))`
   distinct fakes, uniformly at random, kept in seat order (`round.nFakes` is the public count, fixed at the start of the round);
   `antiStreak` keeps all of last round's fakes out while at least 2 × fakes + 1 candidates remain (5 for two fakes, 7 for three; 3 with one fake, as before — a smaller pool would let a real artist work out most of the new fakes from the public ones). One fake
   makes exactly the same random draw as before the option existed.
4. First drawer: see `first` (official: the QM picks). With the app as QM it is random over all artists, independent of who the fake is (BACKLOG #20).
5. Drawing order is clockwise (seat order) from the first drawer, two laps, so nobody ever draws twice in a row.

## 3. Flow

Phases: `[qm-input]` → `deal` → `[first]` → `draw` → `vote` → `tally` → `[revote → tally]` → `[guess → [judge]]` → `result`
→ (`qm-input`/`deal` again | `over`). The shell shows `view.title` 「第 3/6 局」 and `view.subtitle` 「主題：動物」 (during
drawing 「主題：動物 · 第 2/2 圈」). A persistent theme card and a score strip (🧑‍🎨 marks the QM) sit above/below the body.

### 3.1 qm-input (player mode only)

| Screen | Shows |
|---|---|
| QM | 「你係出題者」, two fields 主題（公開）/ 題目（秘密）, 「🎲 由詞庫抽一個」 (fills both fields; roll again as often as you like; the draft is private to the QM), 「出題」 |
| Everyone else / table | 「等 阿明 出題…」 |

Validation (`checkEntry`, same function in UI and engine): both fields filled; theme ≤ 12 characters, word ≤ 16; the theme must not
equal or contain the word (it would give the answer away): 「主題唔可以包住題目，會洩露答案。」 Keeping the rolled word keeps its
bank aliases for typed guesses; a typed word has none.

**iOS IME.** The fields track `compositionstart` / `compositionend`. The 出題 button inspects the composition on `pointerdown`,
*before* the tap moves focus (which makes a browser commit half-typed pinyin as plain letters), and refuses the tap that interrupted
it with 「仲輸入緊，揀好字先再㩒」; the letters stay in the field to fix. A string that is still being composed is never submitted.
Tested in a real browser with `Input.imeSetComposition`.

**Narration (cue `r{n}:qm`):** 「第 N 局，阿B做出題者。阿B，請喺手機打一個主題同一個題目，打完㩒出題。」

### 3.2 deal — everybody looks at their card

| Screen | Shows |
|---|---|
| Every artist (fake or not — **identical layout**) | A hold-to-peek `Cover`, then four lines: role · 「主題：動物」 · the big word (the fake: ✕) · a one-line note; 「睇完喇」; 「已睇 3/6」 with one pip per seat (counts only, no names) |
| After tapping | 「✓ 睇完喇 · 等緊其他人」 (the card can still be peeked at any time, also during drawing and voting) |
| QM | the same shape: 「🧑‍🎨 你係出題者」, theme, word, 「假畫家：阿明」; no button |
| Table / spectator | 「大家睇緊自己張卡…」 + progress |

Drawing does not start until every artist at the table has tapped 睇完喇 (research: block start until all have acknowledged; an artist
the host marked absent is not waited on, §3.9). The fake's card
and a real artist's card have the same keys in the view, the same four lines, the same peek animation and sound.

**Narration (cue `r{n}:deal`):** 「第 N 局。阿B出題。主題係「動物」。有一個人係假畫家，佢唔知題目。每個人㩒住張卡睇自己嘅，睇完㩒睇完喇。」

### 3.3 first (player mode with `first: 'qm'`, the default)

QM: 「邊個先畫？」 with a PlayerPicker over the artists; the others wait. Cue: 「阿B，請揀邊個先畫，之後順時針輪流。」 This is the
official rule and the default. It leaks a little (the QM knows the fake and could start or end with them), which is why `auto` (left of the QM) is offered.

### 3.4 draw — one stroke per turn, two laps

Everyone sees: 「輪到 ● 阿明 畫」 (「輪到你畫！」 on the drawer's phone, with the shell's 輪到你 badge and chime), 「第 1/2 圈 · 第 3/10
筆」, the order as chips `1 ● 阿明 ●○` (number, colour dot **and name** — colour is never the only cue; the dots count strokes done
against laps), the optional stroke clock, and the player's own card (peek). The QM and spectators see the same screen without
a button.

**📱 phone.** The shared `Canvas` (square, `tools: 'none'`, `color` = the seat's pen, `colorOf(pid)`, `oneStroke`, `minStrokeLen: 20`,
`me`) — exactly DESIGN §15.10: the Canvas auto-undoes a stroke shorter than `minStrokeLen` and fires `onShort`; an accepted stroke fires
`onStrokeEnd({ strokeId, length })`, after its last ink batch (`end: true`) has gone out on the same ordered channel, and only then the UI sends
`{ type: 'stroke', length }`. The drawer draws one continuous stroke; a stroke shorter than 20 units (an accidental tap) is discarded by the Canvas and the
drawer may retry (`onShort` → a toast and a soft thud). An accepted stroke locks the Canvas (green frame, 「✓ 畫完喇，等緊…」), the UI
sends `{ type: 'stroke', length }`, the engine moves the turn, the next drawer's Canvas arms. Safety nets: if the Canvas ends a stroke but
its callback never reaches the UI, the UI sends the stroke from the ink after 0.9 s; if the host has not moved the turn after 3 s a
「冇反應？再送一次」 button resends. Everyone else's Canvas has no pointer handling and keeps scrolling.

**Pens.** A stroke's colour is how everybody knows who drew it (the research: one distinct colour per artist; two players never share one).
The lobby palette has near twins (two yellows ΔE 3 apart once deepened, two blues, pinks, greens) and pale colours that vanish on the cream
sheet, so the engine deals every seat one of 12 `PENS` at setup (`view.pens`): the closest (seat, pen) pairs by hue are matched first, so a
pen resembles its seat's lobby colour. Every pen is ≥ 3.5:1 against the paper and ≥ 24 ΔE from every other pen; every seat gets a different
pen for any lobby colours; the map is the same on every phone and does not change when the QM moves (all tested). Dots, chips, the score
strip and the strokes all use it.

**📝 paper.** No canvas. Big turn card (colour dot + name), the lap line, the order chips, 「喺紙上用自己嘅筆一筆過畫完（筆唔好離開紙），
畫完就㩒「畫完」。」 The drawer's phone has the 畫完 button; the human QM also gets 「阿明 畫完喇（幫佢㩒）」 so one person can keep the
table moving. A stalled drawer is moved on by the host (代佢做 = 畫完, since the drawing happened on the paper).

**Clock (`turnSecs`).** `deadline` = now + secs at every turn start. Expiry = the stroke is given up (`kind: 'forfeit'` in phone mode,
counted as done in paper mode); the next drawer gets a fresh clock. A timer that fires early is ignored.

**Narration.** Phone: at the start 「大家睇完卡。由阿明開始，順時針每人畫一筆，一共畫 2 圈。」 and at the start of lap 2 「第 2/2 圈，由阿明開始。」
Paper: also every turn, 「輪到阿B。」 (the phone is the referee while eyes are on the paper). Cues never block play.

### 3.5 vote → tally → [revote]

All artists (fake included) vote at once on their own phone: VotePanel with `secretChoice` (decision D6: pick, then 「確定投票」 — two taps on
purpose — and your own phone then says 「已投 ✓」, never whom), ballots **locked at submit** (no 改票), no self vote, no abstain button, QM not
a candidate and does not vote. During voting everyone sees only 「已投 3/6」.
The picture (phone mode) stays on screen above the ballot at **full size** (this is when the table matches small strokes to people; a
240 px picture was too small in the playtest), and the ballot is a dense two-column grid under it. Every dot in the ballot and in the
tally is the seat's **pen** colour (the colour of its strokes), not its lobby colour: the UI hands VotePanel players carrying `color: pen`
(plus `colorOf: pen`). In paper mode: 「望住張紙，諗吓邊個畫得唔似。」
When the last ballot is in → `tally`.

**tally** (lingers **7 s** — decision D12 — then moves on by itself, with a bar that empties over those 7 s; host 下一步 skips): the
simultaneous reveal — a bar per artist, who voted for whom — and a verdict:
`🎯 揪到假畫家：阿明！` (only when caught — otherwise the fake is **not** named yet), `😏 假畫家逃過一劫…`, `⚖️ 平票！冇被指嘅人再投一次`.
Notes under it: 「平票，但假畫家喺最高票入面，所以算揪到。」 / 「舊版規則：平票一律當冇揪到。」

**Deciding "caught" (F = the fake, top = the most-pointed):**

| situation | must-guess | escape | revote |
|---|---|---|---|
| nobody voted / top empty | free | free | free |
| top = {F} | caught | caught | caught |
| top ∌ F | free | free | free |
| F ∈ top, ≥ 2 tied | **caught** | **free** | second ballot (below); if nobody is outside the tie: caught |

With 4 artists the only vote shapes are 3-1, 2-2, 2-1-1, 1-1-1-1 (4-0 is impossible). Tested exhaustively (every possible ballot × every
fake position) against an independent oracle, then sampled with 5 and 6 artists.

**revote.** Only the artists **outside** the tie vote, only for the tied. A unique winner decides (the fake → caught; anybody else → free);
a second tie falls back to must-guess (the fake was in the first top) → caught. A new `r{n}:revote` cue: 「平票！冇被指嘅人再投一次，只可以喺平票嘅人入面揀。」
Then a second tally (「再投結果」).

**Narration (cue `r{n}:vote`):** 「畫完喇！睇清楚幅畫，揀你覺得邊個係假畫家。三、二、一，投！」 (one phone, secret ballots: the look first,
then 「輪流投票，投完交俾下一個。全部投完先好講。」 — below)
**Narration (cue `r{n}:tally:{1|2}`):** 「最高票係阿明、阿B。平票。假畫家逃過一劫。」 / 「…阿C係假畫家！」

**One phone, secret ballots (`vote: 'ballot'` with `passPhone`).** The vote opens with `vote.look: true`: no focus — the finished
picture lies in the middle (one-phone playtest #2, F2), the table screen reads 「部手機擺喺中間，大家睇清楚幅畫：可以傾，唔好講題目。傾完就開始投票
（輪流投，全部投完先好講）。」 and anybody's 「🗳️ 開始投票」 (`{type:'start-vote'}`, a whole-table tap from the phone in the middle) starts the walk.
Cue `r{n}:vote:look`: 「畫完喇！部手機擺喺中間，大家睇清楚幅畫，可以傾，但唔好講題目。傾完就開始投票。」 The host's ⏭ during the look starts the
walk (it never turns the ballots into abstentions). The ballots then go round behind private gates labelled 「投票 · 全部投完先好講」 (#30), the
ballot reads 「投票中 — 全部投完先好講」 and the cue 「輪流投票，投完交俾下一個。全部投完先好講。」 (revote: 「平票！冇被指嘅人輪流再投一次…」).

**一齊指 (`vote: 'point'`, U7).** Nobody is handed the phone one by one (`focus` is `null`, nobody is `blocking`): every phone (on one phone, the
table screen) shows the picture and 「畫完喇！一齊指」 — 「大家睇清楚幅畫，可以傾，唔好講題目。傾完就㩒，數到「指」大家同時指住你覺得係假畫家嘅人。」
1. 「▶ 3、2、1，一齊指！」 → `{type:'count'}` (any seat): `vote.countAt` = now; every phone counts **3 · 2 · 1** from the host clock
   (`COUNT_MS` 3 s) and then shows 「指！」; cue `r{n}:vote:go:{k}` 「三、二、一，指！指住唔好郁。」 (counting again re-says it).
2. 「指住唔好郁！」: one row per voter (「阿明 指 →」 + a chip per candidate other than themselves, and 「冇指」); 「✓ 確定（4/5）」 is enabled when
   every row is filled and takes **two taps** (「再㩒一次確定」). → `{type:'point', votes: { voter: target | null }}` — refused unless it is after
   the count and names every current voter once, each pointing at a candidate other than itself (or `null`). 「↺ 再數一次」 counts again.
3. The tally, the tie rule and the result run exactly as for ballots (who pointed at whom is kept, so 「邊個投邊個」 and 🔍 最醒目 still work).
   A revote under `tieRule: 'revote'` is pointing too: only the artists outside the tie, only at the tied (cue 「平票！冇被指嘅人再一齊指一次…」).
Individual `vote` actions are refused in this mode; `autoAct` returns nothing (it is the table's step); ⏭ abstains everybody as before.
Works on any number of phones (anybody enters it); the default only on one phone.

### 3.6 guess — the caught fake's one guess

Everyone sees 「🕶️ 阿明 係假畫家！有一次機會估題目」 (the identity is public now) and the full-size picture (for the fake to look at).

| Mode | Fake | Judge | Others |
|---|---|---|---|
| 開口講 | 「🎤 你被揪出喇。大聲講出你估嘅題目，等判斷嗰個人㩒啱或者錯。」 | the word large **behind a hold-to-peek cover** (「㩒住睇答案」, closes on release) + 「✅ 啱」「❌ 錯」 outside the cover, each needs a second tap (「確定「啱」？再㩒一下」) | 「阿明 大聲講緊佢估嘅題目，等 阿B 判斷…」 |
| 打字 | a field + 「就係呢個！」 + 「我唔知」; typing handled like the QM's (IME-safe) | waits; in `judge` the typed guess is locked, so the word shows uncovered | waits; the typed guess is public once sent |

**Why the cover (spoken):** the fake is still thinking while the judge waits, and in app-QM mode the judge is the host seat, whose phone often
lies in the middle of the table for narration. One glance at a 2.25 rem title would win the round, so the answer is covered like every other
secret in this game. The judge already knows the word (a real artist or the QM); the peek is only for checking synonyms.

**Who is the judge:** the QM in player mode; otherwise the host seat if it is a real artist, else the next artist after the fake in seat order
(`engine.setup` receives `hostPid` from the session). The judge is never the fake.

**Typed matching.** `normText` = NFKC, lower-case, spaces / punctuation / symbols removed. An exact match with the word or one of its
bank aliases (`alt`) is right on the spot (`by: 'match'`). Anything else goes to `judge` (phase `judge`): the judge sees the typed text
and the word and may overrule — synonyms, Cantonese vs Mandarin vs Japanese, specificity (「雪糕」 for 「冰淇淋」) stay a human decision.
An empty guess (「我唔知」 or a stalled fake) is wrong at once (`by: 'none'`). Exactly one guess: nothing is accepted after the verdict.

**The word never reaches the fake before the guess is locked:** the fake's view has `mine.word: null`; `guess.word` is only put in the
judge's view; the cue never says it; tests swap the word in the state and assert the fake's and the table's views and cues are unchanged.

**Narration (cue `r{n}:guess`):** 「阿明被揪出嚟喇！阿明有一次機會，大聲講出你估嘅題目。」 (one phone: 「…望住幅畫大聲講出你估嘅題目，講完交俾阿B判斷。」; 打字: 「…喺手機打出你估嘅題目。」) and, when the judge has to rule on a typed
guess (cue `r{n}:judge`): 「阿B，判斷吓佢估啱唔啱。」

### 3.7 result — the whole picture and why points moved

Shown to everyone, no secrets left:

- headline: `🕶️ 假畫家贏：冇人揪到佢` / `🕶️ 假畫家贏：被揪出，但估中咗題目` / `🎨 真畫家贏：假畫家估錯題目`
- big card 題目 「大象」, chips 假畫家 ● 阿明 and 出題者 ● 阿B
- 📱 **the picture with every stroke's owner:** legend chips (colour dot + name, 🕶️ on the fake); tapping a chip greys out everybody else's strokes;
  「▶ 重播」 redraws the strokes one by one in the order they were drawn
- 📝 the drawing order per lap (the paper itself is on the table), skipped strokes marked 「（放棄）」
- 「🗳️ 邊個投邊個」: who pointed at whom, one row per accused (● 阿明 🕶️ 2 票 ← ● 阿B、● 阿C), pen colours, abstentions listed; after a revote
  both ballots (「第一次投票」, 「再投」). The tally lingers 7 s (D12), and the accuse-and-defend talk needs it for longer, so the result keeps
  it (public: every ballot was revealed at the tally).
- the explanation lines (§5.6): the ballots, why the fake was or was not caught (including the tie rule), the guess and who ruled, the points
  (唔計分: who won the round)
- every artist's (and the QM's) +points and running total (唔計分: 「贏」 and rounds won, 「3 勝」)
- **睇完 (decision D3, 2026-10-04; playtest finding #5):** every artist and the QM at the table has 「睇完 ✓」, enabled 2.5 s after the
  screen appears so a stray tap cannot skip it; after the tap it reads 「✓ 睇完 · 等緊其他人」. Every phone shows the same 「睇完 3 / 5 · 等緊：
  阿明、小美 · 齊人就開下一局」 (「…齊人就睇總結」 when this round decided the game). The next round comes when **every present seat of the
  round** has tapped; the host's ⏭ forces it (the first press finishes the narration line). One eager friend no longer cuts everyone's
  reveal short.

**Narration (cue `r{n}:result`, 4 s):** 「假畫家被揪出，但估中題目，所以假畫家贏。題目係大象，假畫家係阿明。阿明，出題者阿B各得 2 分。」
With the app as question master there is one scorer, so no 各: 「…假畫家係阿明。阿明得 2 分。」 The scoring texts follow the QM mode too: the
quick rule reads 「假畫家贏 +2（有出題者，佢都 +2）；真畫家贏每人 +1。」 and the lobby's 計分 help names the 出題者 only in player-QM mode.

### 3.8 over

`engine.result()` becomes non-null; the shell shows the results screen. `result.lines` (BACKLOG #10), two lines per round: what was hidden
during play — 「第 2/5 局 「大象」（陸上動物）· 假畫家：阿明 · 出題：阿B — 估錯，真畫家贏 · 阿C +1、阿D +1、阿E +1」 — and why it ended so —
「　↳ 投票：阿明 3、阿C 1 → 揪到 → 開口估，錯」 (ties: 「平票都要估，算揪到」 / 「平票當冇揪到（舊版）」; revote: 「再投：…」; abstentions counted).
A voided round gets one line: 「第 3 局（作廢，唔計）「雪櫃」（電器與科技）· 假畫家：阿C」. Then 「🕶️ 最勁假畫家（做假畫家贏）」 and 「🔍 最醒目（一眼睇穿假畫家）」.
`result.points` = the game's totals (唔計分: `{}`, nothing reaches the evening scoreboard's points); winners = the highest total, equal totals share
(「阿明、阿B 同分奪冠，各 6 分」); 唔計分: the most rounds won (「阿明 贏得最多局（3 局）」).
`result.carry = { lastFake, nextQm }` (host only, never in a view) hands the QM rotation and the anti-streak to the next game of 假畫家.

### 3.9 Absent seats (D4, decision 2026-10-04)

The host can mark a seat absent (`@absent`; the shell offers it for a phone that stopped answering) and back (`@present`). Absent seats are
public (`view.absent`, 💤 on the order chips and the score strip) and are never waited on for the rest of the game:

- **deal**: the drawing starts once every artist at the table has looked.
- **draw**: an absent artist's turn is skipped — when its turn comes, or at once if it is drawing — and recorded as `kind: 'away'`
  (「（唔喺度）」 in the paper-mode drawing order); its laps count as used, so the round still has `artists × laps` slots.
- **vote / revote**: it does not vote (a ballot already cast stays) and it is no candidate — were it the fake, the round would have been voided.
  A voter that leaves while its ballot is missing closes the vote if everyone else is in.
- **the fake, before the round is decided** (anything up to the tally that names it, except a tally where it already escaped), or **the
  question master**: the round is voided exactly like 呢鋪唔計 (no points, recorded as 「（作廢，唔計）…（阿明 唔喺度）」), and a fresh
  round is dealt under the same number without the absent seat (a QM is replaced by the next present seat in order).
- **a caught fake** that leaves before its guess gives no answer: a wrong guess, 「阿明 唔喺度，冇估到，當估錯。」 (`guess.by: 'away'`). A judge
  who leaves is replaced (the next present artist after the fake).
- **result**: its 睇完 is not needed.
- **later rounds**: it sits out — not an artist, never the fake, never the QM — until it is marked back.
- Refused (state unchanged → the shell says this game cannot) when fewer than 3 artists (plus the QM in player mode) would be left.
- Unavoidable and by decision: when the round goes on after a seat is marked absent, the table learns that seat was not the fake.

### 3.10 Several fakes (`fakes` 2–3, house rule)

The research's large-group variant (`docs/research/fake-artist.md`, 「Two fake artists」, **[HOUSE]**), generalised to N = 2 or 3 fakes.
Everything not listed here works as with one fake; with `fakes: 1` nothing changes (same random draws, same texts, same views plus the
new public fields below).

**Deal.** N distinct fakes, uniformly at random among the present artists (§2 Dealing). Each fake's card is the ✕ alone (「呢局有 3 個假畫家，
你唔知其他係邊個。」): the fakes do not know each other (the research catalogue's design choice). How many fakes there are is public from the deal
(`view.fakeCount`, the deal cue 「有兩個人係假畫家，佢哋唔知題目，亦唔知另一個假畫家係邊個。」, the 💡 sheet). The QM's card lists them all.

**Vote.** Still one vote per artist (both vote modes; the screens are the same, the title says 「有 2 個假畫家：揀你最肯定嘅一個」).
**[DESIGN]** The BGG poster gives every artist two votes; one vote keeps 一齊指 to one finger and the secret ballot to one pick, and is
recorded as an open question. **Exposed** = among the N most-voted players (`cutVotes(counts, N, artists)`): players strictly above the
N-th highest count are `sure`, players on it are the `edge`; nobody without a vote is ever exposed. When `sure + edge` holds more than N
players (a tie on the cut, `cut.over`), the tie rule decides:

| situation | must-guess | escape | revote |
|---|---|---|---|
| nobody voted | nobody exposed | nobody | nobody |
| ≤ N voted for, or no tie on the cut | the N most voted (fewer if fewer got votes) | same | same |
| tie on the cut | `sure` + the whole `edge` (ties exposed) | `sure` only (the tied are let off) | if a fake is in the `edge` and somebody present stands outside it: those outside (the `sure` ones too) vote again among the `edge` for the `N − sure` places left; a second ballot that fills exactly those places decides, a second tie (or no ballots) exposes the whole `edge`. Otherwise as must-guess |

With N = 1 this is exactly the one-fake table of §3.5. `round.out` (everybody counted as exposed) and `round.exposed` (the fakes among them)
are public once the vote is settled; the tally names them (「🎯 揪到假畫家：阿明、阿B！」, 「票數最高嘅 2 個算被揪出：…」, 「仲有 1 個假畫家冇被揪出。」).
A fake nobody exposed stays hidden until the result.

**Guess.** Every exposed fake has exactly one guess, all at the same time:

- 開口講: they say their guesses together on a 3-2-1 (the cue: 「阿明、阿B被揪出嚟喇！每人有一次機會：數三、二、一，一齊大聲講出你估嘅題目。」).
  The judge's screen has one row per exposed fake, each with its own two-tap ✅ 啱 / ❌ 錯 (`{type:'verdict', correct, fake}`); a ruled row shows
  its verdict. The phase ends when every guess is ruled.
- 打字: each exposed fake types on its own phone. **Nothing is shown until the last exposed fake has sent** (the others see 「已交 ✓」 /
  「打緊…」; the sender sees its own text). Then guesses that match the bank are right by themselves; the rest go to the judge (`judge` phase),
  one row each.
- The judge: the human QM; else the host seat unless it is an EXPOSED fake; else the next present artist after the first exposed fake that is
  not exposed. Hidden fakes are deliberately not skipped (skipping one would name it); a hidden fake can therefore judge a teammate's guess (several fakes only; in points mode it may rule a wrong spoken guess correct). Known and accepted: avoiding it would name the fake.
- Host 下一步 / autoAct: an unsent typed guess counts as no answer (wrong); an unruled guess as wrong (`by: 'auto'`). Never a win for a fake.

**Score and win.** A fake **failed** when it was exposed and did not guess right; every other fake (hidden, or exposed and right) did **fine**.

| | points (`points`) | who wins the round (both modes) |
|---|---|---|
| each fine fake | +1 (one fake: +2) | |
| the QM | +1 per fine fake (one fake: +2) | |
| each real artist | +1 per failed fake (one fake: +1) | |
| the round | | the real artists only when **every** fake failed; otherwise the fakes and the QM, as one team |

The research's 2-fake sample, reproduced exactly (tested in both QM modes):

| exposed | guesses | real artists | fakes | QM | outcome |
|---|---|---|---|---|---|
| both | both wrong | +2 each | 0 | 0 | `guess-wrong` (artists win) |
| both | both right | 0 | +1 each | +2 | `guess-right` |
| both | one right | +1 each | the right one +1 | +1 | `split` |
| one | wrong | +1 each | the hidden one +1 | +1 | `split` |
| one | right | 0 | +1 each | +2 | `guess-right` (the poster's missing case, scored like nobody exposed) |
| none | — | 0 | +1 each | +2 | `escaped` |

Three fakes follow the same rule (e.g. two failed + one hidden → every real artist +2, the hidden fake +1, the QM +1). `split` is a new
outcome (some fakes failed, some did fine), headline 「🕶️ 假畫家贏：阿B 冇事」 plus 「真畫家要個個假畫家都被揪出兼估錯先贏。」.
唔計分: no points; the round's winners are as in the table. Stats: `fakeWins` counts every fine fake, `caught` every exposed fake, `spotted` a
vote for any fake.

**Absent (§3.9).** Any fake (or the QM) marked absent before the vote is settled voids the round; the voided recap lists every fake. After it:
an exposed fake with an open guess gives no answer (`by: 'away'`), a hidden fake changes nothing, a judge who leaves is re-picked. A table
that drops below the artists N fakes need deals fewer fakes from the next round on (`round.nFakes`), and the cue says how many.

**One phone.** 一齊指 stays the default (one finger each). The spoken guess's public card names the first present exposed fake and stays on it
while the judge rules row by row (no re-gating); the hand-over screen names them all: 「阿明、阿B 望住幅畫，數三、二、一，一齊大聲講出佢哋估嘅題目
（每人得一次機會）。講完就交俾 阿C 判斷。」. Typed guesses walk the phone to each exposed fake still typing (`focus.pids`).

**💡 and 📖.** The rules sheet gains 「幾個假畫家」. With N > 1 the 💡 sheet's own card is this table's rule (`view.hintRoleText`, e.g. the
fake: 「…呢局有兩個假畫家，你唔知其他係邊個…點贏：冇俾人揪出，或者被揪出但估中題目（每個冇事嘅假畫家 +1）。只要有一個假畫家冇事，假畫家（同出題者）就贏。」),
and `view.rolesInPlay` carries this table's cards under their own ids (`artist-many`, `fake-many`, `question-master-many`, with name, emoji, team,
text and count) so the one-fake rules text is not shown. Hints use the plural (「有兩個假畫家：揀一個你最肯定嘅；唔可以投自己。」,
「被揪出嘅假畫家每人估一次；真畫家要個個假畫家都揪出兼估錯先贏。」) and stay role-neutral: a hidden fake reads what the table reads.

**Old snapshots.** A host snapshot from before this option (`round.fake`, `round.guess`, `lastFake`) is read as one fake and brought to the
new shape (`upgrade`) by the first action after a restore.

## 4. Single-device play and paper mode

**One phone, 📱** — the shared-phone contract (DESIGN §7.1; one-phone playtest 2026-10-04: F1–F8, #2, #4, #5, #29, #30, U7). The app is the QM
(`config.defaults(n, prev, { singleDevice: true })` sets it, drops any stroke clock and picks 一齊指). The shell follows `focus`:
- **deal**: the private walk of the artists who have not looked (`label: '睇卡'`).
- **draw**: every stroke is a **public** step — `focus = { pids: [drawer], open: true, step: 'draw:{turn}', label: '畫第 N 筆' }` — so the shell
  hands over with the light public card 「輪到 阿B · 畫第 3 筆 · 大家一齊睇 · 阿B 㩒一下開始」, never 「其他人唔好望」, and the picture stays in
  view (#4, F1). The drawer's screen is everybody's: it names the drawer (no 「輪到你畫！」) and hides the 「㩒住睇返我張卡」 card. A drawer who
  forgot the title taps 「🔒 唔記得題目？」 → `api.handTo(me, { why: '睇返張卡' })` (the private card) → the card with the pen down →
  「✓ 記得喇 · 交返出嚟畫」 → `api.handTo(me, { open: true })` (the public card again) → draw. The request is taken once, by the
  screen built behind that private card: a drawer who puts the phone back with the shell's 📱 擺返中間 instead gets a plain stroke screen
  after the public card, never the card again.
- **vote**: 一齊指 on the table screen (§3.5); with secret ballots, the shared look first, then the walk with 「全部投完先好講」 (§3.5, #2, #30).
- **tally / result**: focus is `null`, so the phone goes to the middle behind the shell's public card. The result's
  「大家睇完 ✓（一下就得）」 is a whole-table tap (`{ type: 'next', seats, table: true }`, locked while the table card is up, U5) with no
  「等緊：…」 list (F7, #5).
- **spoken guess** (#29, F6; re-run N1): on a whole-table phone (`passPhone`) `focus = { pids: [fake], open: true, label: '開口估題目' }` —
  the public card names the **caught fake**, not the judge: 「輪到 阿明 · 開口估題目」. The fake's screen keeps the picture in view and
  reads 「阿明 望住幅畫，大聲講出佢估嘅題目（得一次機會）。講完就交俾 阿B 判斷。」 with **「講完 · 交俾 阿B 判斷」** →
  `api.handTo(judge, { why: '判斷估啱唔啱' })`: the private card 「交俾 阿B · 其他人唔好望 · 判斷估啱唔啱」, then the judge's screen
  (held by hand until the verdict): 「阿B：阿明 講咗佢估嘅題目。㩒住睇答案，再㩒啱或者錯。」, the covered answer, 啱 / 錯. `view.guess.handOver`
  says this path is on; `blocking` still names the judge (the verdict is what the game waits on); the cue names the judge
  (「…望住幅畫大聲講出你估嘅題目，講完交俾阿B判斷。」). A shared phone in a room of several phones keeps the old step:
  `focus = { pids: [judge], open: true }`, and the judge's screen puts the **picture first**, then the covered answer:
  「部手機擺喺中間俾 阿明 睇幅畫（答案冚住）；佢講完，判斷嗰個先㩒住睇答案，再㩒啱或者錯。」 Typing a guess stays private
  (`label: '打字估題目'`), and so does a typed guess's judge (`step: 'judge'`).
- A shared phone never says 「你」 to the table: no 「（你）」 on the points list, no is-me score chip (#20); VotePanel drops it too.
- **Engine convention for whole-table taps:** `next` with `table: true` counts every listed reader, whichever seat carried it.
- **Multi-phone play is unchanged** (`ballot`, no look; single-seat phones ignore `open` / `step` / `label`).

**One phone, 📝.** The same, but the phone is only passed for the private steps; during drawing the public card hands it to the drawer, who taps
畫完 after drawing on the paper (the QM may tap for them).

**Paper mode in general.** Needs a sheet and one pen per artist (colour = the seat colour; names and order numbers are shown too). The picture is not stored,
so the result shows the drawing order instead of a replay.

**睇完 on a shared phone.** The 「睇完」 tap sends `seats: [the other seats on this phone]`, so a phone that holds several seats reads the result
once for all of them (a phone holding the whole table moves on with one tap).

## 5. Engine

### 5.1 State (PRIVATE marked)

```
cfg                normalised config                    host         the host seat (from setup's hostPid) or null
players, order     seat order                           inkEpoch     bumped for every round started after the first
pens {pid:hex}     one distinct pen per seat (public)   cueAck       id of the last acknowledged narration line
phase, deadline, timerLabel                             qmPtr        index of the next QM (player mode)
roundNo, started, totalRounds (0 = open target game), ending          lastFakes[]  previous scored round's fakes (or carry.lastFakes / lastFake)
scores {pid:n}, wins {pid:n} (rounds won), stats {pid:{fake,fakeWins,caught,qm,spotted}}
history[]          finished rounds (public once finished): { n, qm, fake (the first), fakes[], exposed[], out[], tied[], word, theme,
                   outcome, fakeSide, caught, tieRule, judge, scoring, winners, round1, round2, guess (the first), guesses[], deltas }
                   — or a voided one { n, voided: true, qm, word, theme, fake, fakes[], phase,
                   why: 'host' | 'absent', absent: pid | null }
absent {pid:true}  PUBLIC: seats the host marked absent (D4)
round: {
  n, key, redo            n = the round number shown; key = rounds started (cue ids); redo = dealt again after 呢鋪唔計
  qm, artists[]           artists in seat order starting left of the QM (all seats without a QM)
  theme                   PUBLIC once dealt          word, alt[]   PRIVATE
  fakes[]                 PRIVATE (seat order) until exposed / the round is over; nFakes = how many (PUBLIC)
  draft {seq,theme,word,alt}   PRIVATE to the QM        acks {pid:true}
  turnOrder[], turn, strokes[{pid,lap,kind}]     kind: ink | paper | forfeit | away (an absent artist's skipped turn)
  vote {round, voters[], candidates[], votes{pid:target|null}}      votes PRIVATE until the tally
  tally1, tally2 {round, counts, top, votes, abstained}             public after the reveal
  cut {sure, edge, over}  the first ballot's cut (§3.10; one fake: edge = the tied top)
  caught (any fake exposed; null while a second ballot is pending), exposed[] (the exposed fakes), out[] (everybody counted
                          as exposed) — null until the vote is settled; revotePending, next ('revote' | 'guess' | 'score')
  judge, guesses [{pid, text, sent, correct, by}]   one per exposed fake; by: judge | match | none | auto | away (the fake left)
  rv                      the reveal object (public)
  seen {pid:true}         result: who has tapped 睇完 (public, D3)
}
```

The drawing (ink) never enters state (DESIGN §15.10); the session keeps it and clears it when `inkEpoch` changes.

### 5.2 Actions

All from a seat (`pid` must be one of the players); anything else is ignored and returns the state unchanged. Nothing throws on junk (tested).

| action | phase | validation | effect |
|---|---|---|---|
| `{type:'qm-random'}` | qm-input | sender is the QM | a private draft from the bank (`draftSeq++`) |
| `{type:'qm-set', theme, word}` | qm-input | QM; both strings; `checkEntry` | deal; keeps the draft's aliases if the word is unchanged |
| `{type:'qm-auto'}` | qm-input | QM | draw from the bank and deal (host 代佢做) |
| `{type:'ready'}` | deal | an artist who has not tapped | mark; all marked → `first` or `draw` |
| `{type:'first', target}` | first | QM; `target` an artist | start the drawing from `target` |
| `{type:'stroke', length}` | draw | **phone mode**, sender is the current drawer, `length` a finite number ≥ 10 | `turn++` (`kind: 'ink'`); the last stroke → `vote` |
| `{type:'done'}` | draw | **paper mode**, the current drawer or the QM | `turn++` (`kind: 'paper'`) |
| `{type:'skip'}` | draw | the current drawer | give the stroke up (`kind: 'forfeit'`) |
| `{type:'vote', target}` | vote / revote | sender is in `vote.voters`, has not voted, target ∈ candidates and ≠ self (or `null` = abstain, used by the host) | record; all voted → tally |
| `{type:'guess', text}` | guess (typed) | sender is an exposed fake that has not sent, text a string | match → right; empty → wrong; else waits for the judge. Once every exposed fake has sent: all ruled → result, else → judge |
| `{type:'verdict', correct, fake?}` | guess (spoken) / judge | sender is the judge, `correct` a boolean, `fake` (several fakes) an exposed fake whose guess is open; without it, the first open guess | that guess ruled; every guess ruled → result |
| `{type:'next', seats?, table?}` | result | an artist or the QM at the table who has not tapped yet (`table: true`: any present seat; the listed readers count) | 睇完: mark it (and `seats`, the other seats of a passed-round phone); every present artist + QM → next round, or `over` |
| `{type:'start-vote'}` | vote, `look` | any present seat | the shared look at the picture is over: the ballot walk starts |
| `{type:'count'}` | vote / revote, `point` | any present seat | 一齊指: `countAt` = now (again: a new count) |
| `{type:'point', votes}` | vote / revote, `point`, after a count | any present seat; every current voter once, each → a candidate ≠ itself or `null` | the ballot is that entry → tally |
| `@cue-done {id}` / `@next` (host) | any | id matches the current cue / — | `@next` first acknowledges the cue, then skips the step (below) |
| `@void-round` (host, 呢鋪唔計) | any before `result` | — | the round is thrown away (no points, wins or stats; its fake does not count for anti-streak), recorded as voided for the recap; a fresh round under the same number: new word, new fake, the next QM (research: a QM who drops is replaced by the next in order), a new picture, the redo cue 「上一鋪唔計，重新嚟過。」. In `result`/`over` nothing happens (the round is already scored); `engine.canVoid(state)` says so with a reason (§8.3) |

`@next` (host 下一步, second press) per phase: `qm-input` deal a bank word; `deal` everybody counts as having looked; `first` random first drawer; `draw`
give the stroke up (paper: counts as done); `vote`/`revote` missing ballots become abstentions (flagged in the reveal, never convict); `tally` move on;
`guess`/`judge` every open guess counts as wrong (typed: an unsent guess is no answer, a sent one still goes to the judge); `result` next round (whoever has not tapped 睇完 yet).

| host action | when | effect |
|---|---|---|
| `@absent {pid}` (D4) | any before `over`; refused (unchanged) when fewer than 3 artists (+ the QM in player mode) would be left | §3.9 |
| `@present {pid}` | the seat is absent | back: waited on again; in an open ballot it belongs to it votes again; from the next round it is dealt in again |

### 5.3 advance / deadline

- `draw` with `turnSecs`: the stroke is given up, the next drawer gets `now + turnSecs`.
- `tally`: 7 s (`TALLY_MS`, D12), then `revote` / `guess` / score.
- All other phases have no deadline. A timer that fires early is ignored.

### 5.4 view (whitelist), focus, canInk

- `view(state, pid)` builds a fresh object: `me, phase, title, subtitle, round {n, total, key, redo}, mode {…, scoring}, qm, artists, seats, pens, scores, wins, absent` (D4, 💤), `theme, fake` (null until caught / round over; several: the first public one), `fakes` (the public fakes: the exposed ones, all of them once the round is over), `fakeCount` (public from the deal),
  `myRole` (`artist` / `fake` / `question-master`, own role only), `mine` (the card: `{role, theme, word}` — `word: null` for the fake — and `fake` (+ `fakes` with several) only for the QM), `hintRoleText` (several fakes: this table's text for the own role),
  `draft` (QM), `ready`, `first`, `draw` (`current, lap, laps, total, turn, order, counts, canDraw, canDone, minLen`), `vote` (`candidates, voters, done, total, canVote, mode, look, countAt, counts, countMs`, and `myVote` only the viewer's own),
  `rolesInPlay` (`artist` × artists − 1, `fake` × 1, `question-master` × 1 with a human QM: counts only, re-run #5; several fakes: `artist-many` / `fake-many` / `question-master-many` with their own texts, §3.10),
  `tally` (after the reveal; several fakes also `fakes, out, tie, tied`), `guess` (`judge, stage, text, canGuess, canJudge, handOver, fakes` (who guesses), `list` [{pid, sent, text, correct, by}] — texts and verdicts only once every typed guess is in, your own text to you; `word` for the judge only), `reveal`, `seen` (result: `{ who, total }`, D3), `last`, `deadline`, `hint`.
- `focus`: `qm-input`/`first` → QM (`label` 出題 / 揀邊個先畫); `deal` → artists not yet looked (`label: '睇卡'`); `draw` → the drawer, `open: true`,
  `step: 'draw:{turn}'`, `label: '畫第 N 筆'`; `vote`/`revote` → voters not yet voted (`step: 'vote:{1|2}'`, `label` 「投票 · 全部投完先好講」 /
  「再投 · …」) — `null` during the shared look and in 一齊指; `guess` → the judge (spoken: `open: true`, `label: '開口估題目'`; on one phone the (first present) caught fake instead, re-run N1) or the exposed fakes still typing (typed:
  `label: '打字估題目'`); `judge` → the judge (`step: 'judge'`); otherwise `null`. `open` / `step` / `label` are one-phone hints (DESIGN §7.1).
- `blocking(state, pid)` (stall detection): the seats in `focus`, and on the result a present artist / QM that has not tapped 睇完 (so a dead
  phone there gets 代佢做 = 睇完); nobody during the tally linger; never an absent seat. Tested: whenever there is no deadline and no result,
  somebody is blocking, has a legal action, and 代佢做 moves the game — except the shared look and 一齊指, the table's own steps (nobody is
  waited on, like a discussion; anybody's tap or the host's ⏭ moves them).
- `canInk(state, pid)`: phase `draw`, phone mode, `pid` is the current drawer.

### 5.5 autoAct (a stalled seat)

`qm-input` → `qm-auto`; `deal` → `ready`; `first` → the first artist; `draw` → `skip` (phone) / `done` (paper); `vote`/`revote` → abstain; typed `guess` → an empty guess;
spoken guess and `judge` → 「錯」 for the first open guess (`fake` named when there are several); `result` → `next` (a seat that has not tapped 睇完). An automatic action never convicts and never hands the fake
a win. An absent seat gets nothing.

### 5.6 Results and explanation

| outcome | headline | points |
|---|---|---|
| `escaped` | 假畫家贏：冇人揪到佢 | fake +2, QM +2 (player mode) |
| `guess-right` | 假畫家贏：被揪出，但估中咗題目 | fake +2, QM +2 |
| `guess-wrong` | 真畫家贏：假畫家估錯題目 | every real artist +1 (however they voted); fake and QM 0 |
| `split` (several fakes only) | 假畫家贏：阿B 冇事 | each fine fake +1, the QM +1 per fine fake, every real artist +1 per failed fake (§3.10) |

唔計分 (`scoring: 'none'`): no deltas; the round's winners are the fake (+ the QM) or every real artist, counted in `wins`. Several fakes: the scoring
table of §3.10.

With the app as QM the QM share simply does not exist (research: single shared phone / app QM). No negative points, no other bonuses. Game end: the first to reach `target` (checked when
the round is scored; overshoot is legal) or after `rounds` rounds. Several players over the target in one round: highest total wins, equal totals share (documented in the rules text).

`rv.lines` (shown on the result screen, kept in `result.lines`) explain each point, for example:
「投票：阿明 2 票、阿B 2 票、阿C 1 票」 · 「平票（阿明、阿B），但假畫家喺最高票入面，所以都要估題目。」 · 「阿明 估「犀牛」，阿B 判：錯。」 ·
「每個真畫家 +1：阿C、阿D。假畫家同出題者冇分。」

### 5.7 Hints (BACKLOG U1)

`view.hint` — one line 「而家要做咩」, ≤ 40 characters (tested for every phase and seat, names included), shown only when the player taps 💡. **Role-neutral until the fake is named**: a test swaps the fake and asserts
every other seat's hint (and every public cue) is unchanged. Roles are explained in the 💡 sheet through `view.myRole` / `view.mine.role` and `rules.roles` (what you do + 點贏).
`rules.quick` is 6 short lines (≤ 40 characters).

| phase | hint (examples) |
|---|---|
| qm-input | QM 「你係出題者：打主題同題目（或㩒🎲），再㩒「出題」。」 / others 「等阿B出題。主題公開，題目淨係真畫家知。」 |
| deal | 「㩒住張卡睇題目（假畫家只見到 ✕），睇完㩒「睇完喇」。」 |
| draw | drawer (phone) 「輪到你：喺畫板一筆過畫完，放手就算一筆。」, (paper) 「…畫完再㩒「畫完」。」 / others 「睇住阿明畫；留意邊個畫得唔似。」 / QM 「你唔使畫，睇住大家畫；假畫家贏，你都贏。」 |
| vote | 「揀你覺得係假畫家嘅人再確定；唔可以投自己。」 (several: 「有兩個假畫家：揀一個你最肯定嘅；唔可以投自己。」) |
| guess | fake 「你被揪出：打出你估嘅題目，只有一次機會。」 / judge 「聽佢估咗乜，啱就㩒「啱」，唔啱㩒「錯」。」; several exposed: 「你被揪出：打出你估嘅題目，一次機會；全部人打完先公開。」, after sending 「打咗喇，等其他被揪出嘅假畫家打完。」, judge 「聽佢哋估咗乜，逐個判：…」, the table 「被揪出嘅假畫家每人估一次；真畫家要個個假畫家都揪出兼估錯先贏。」 |
| tally | 「睇吓邊個投邊個，幾秒後自動繼續。」 |
| result | 「睇吓題目、假畫家同邊個贏，睇完㩒「睇完」。」 / after the tap 「等其他人睇完，齊人就開下一局。」 (「…睇總結。」) |
| any (absent seat) | 「房主當咗你唔喺度；返咗嚟就叫房主加返你。」 |

## 6. Edge cases → tests (`tests/fake-artist.test.mjs`)

| case | test |
|---|---|
| module shape, `index.js` is the §15.1 module | `module shape`, `index.js is the §15.1 module…` |
| defaults valid for every head-count; fields/summary; tastes kept, junk ignored | `config defaults…`, `config.defaults keeps tastes…`, `config.validate rejects nonsense…` |
| presets with a reason, valid and playable (#8) | `#8 presets…` |
| `rules.quick` ≤ 6 lines, roles say what and how to win (U1) | `U1 — rules.quick…` |
| the bank: drawable + excluded categories partition it, no leaky theme/word, filters honoured, a missing bank never kills a round | `the shipped draw bank…`, `bank draws never hand the fake the answer…`, `a missing or empty bank…` |
| one fake, app / player QM, QM rotates left, first QM random, fake uniform, first drawer random (#20), anti-streak | `app QM…`, `player QM…`, `the fake is dealt uniformly…`, `option antiStreak…` |
| QM input validated; 🎲 draft private; aliases kept; wrong actors ignored | `the QM types…`, `QM entries are validated…`, `🎲 qm-random…`, `the QM knows the word…` |
| first drawer: auto / random / QM picks | `first drawer…` |
| the fake's card has the same shape as a real artist's | `the fake and the real artists get a card of exactly the same shape…` |
| drawing waits for everyone to look | `drawing waits until every artist has looked…` |
| clockwise, 2 laps, 2 × artists strokes, never twice in a row — both modes | `phone/paper — clockwise, 2 laps…`, `laps 1 and 3…` |
| only the drawer inks, a tap is not a stroke; paper `done` rules | `phone mode — only the current drawer…`, `paper mode — nobody inks…` |
| forfeit by skip / autoAct / host; stroke clock | `a stroke is given up…`, `option turnSecs…` |
| fresh picture each round; state never holds ink; the real Session | `the picture is a fresh epoch…`, `with the real Session…` |
| ballots: no self vote, QM out, locked, hidden until the last; abstentions | `ballots…`, `a stalled voter is abstained…` |
| every tie rule vs an oracle: all 4-artist ballots × fake position, sampled 5–6 | `tie rule must-guess/escape/revote — every possible ballot…`, `…also holds with 5 and 6 artists`, `the v1 booklet example…`, `must-guess — F in a tie…` |
| revote: who votes, who is a candidate, every second ballot; everyone tied | `revote — only the artists outside the tie…`, `revote when everybody is tied…`, `revote — the screens and cues…` |
| spoken / typed guess, matching, judge overrule, stalled guess, not caught = no guess | `spoken guess…`, `app QM — the judge is the host seat…`, `typed guess…`, `a stalled guess / judge…`, `not caught…` |
| exact points both QM modes; no double awards; target / overshoot / co-winners; rounds mode | `points-v1…`, `the fake and the QM are different players…`, `first to the target wins…`, `endMode rounds…` |
| results explain why (#10); the reveal object | `result lines explain every round…`, `the reveal object…` |
| privacy by swapping secrets (fake, word) across a whole random game; whitelisted views | `privacy — the fake, the word and the ballots do not leak…` (4 configs), `views are whitelisted…` |
| hints exist for every phase/seat, role-neutral (U1); cues unique, never the word | `U1 — every phase has a short hint…`, `narration cues…`, `host 下一步…` |
| focus, legalActions, junk input | `focus names…`, `legalActions offers exactly…`, `junk actions…` |
| fuzz: every head-count × draw mode × QM mode × tie rule × guess mode; the real bank | `fuzz — random legal play terminates…`, `fuzz on the real bank…` |
| pure helpers (pen colours on the cream sheet, stroke length, matching) | `penColor…`, `strokeLength / matchesWord / tidy helpers` |
| one-phone defaults (`singleDevice`); warnings that were wrong or noisy | `config.defaults with { singleDevice }…`, `config.validate rejects nonsense…` |
| host 呢鋪唔計 in every phase: nothing scored, same number, next QM, new picture, unique cue ids, recap; through the real Session | `host 呢鋪唔計 (@void-round)…`, `@void-round through the real Session…` |
| `blocking` = focus; never in tally/result; no silent deadlock; 代佢做 always moves the game | `blocking — the table waits exactly on…` |
| `carry`: QM rotation and anti-streak across games; junk ignored | `carry — the QM rotation and antiStreak run on…` |
| 唔計分 (none-v2): no points, round winners, most rounds wins, fields | `唔計分 (none-v2, the current print)…` |
| distinct pens for any lobby colours, contrast, same map everywhere | `pens — every seat gets its own pen…` |
| random voids × both scorings × every head-count | `fuzz with 唔計分 and the host voiding rounds at random…` |
| the UI (fake DOM): every phase × seat × 3 set-ups, no early word for the fake / table, no junk text; every control sends what the engine accepts (ready, stroke after `onStrokeEnd` only once per turn, nothing on `onShort`, vote, judge's two taps, typed guess, 畫完 / 幫佢㩒, QM entry refused when the theme names the word, 睇完 locked for a beat) | `UI (fake DOM) renders every phase…` |
| spoken guess: the judge's answer under hold-to-peek, 啱 / 錯 outside it; typed: visible (playtest #7) | `#7 spoken guess — the judge’s answer is behind hold-to-peek…` |
| full-size picture on vote and guess; pen colours in ballot and tally (playtest #27) | `#27 the vote and guess screens keep the full-size picture…` |
| who voted for whom on the result screen, both ballots after a revote | `the result screen keeps who voted for whom…` |
| scoring text and narration per QM mode, 「得 2 分」 for one scorer (playtest #28) | `#28 scoring text and narration fit the QM mode…` |
| `engine.canVoid` agrees with `@void-round` and gives the reason | `呢鋪唔計 explains itself…` |
| D12: the tally stays 7 s; the result keeps every ballot | `D12: who voted for whom stays 7 s…` |
| D3: 睇完 from every present seat of the round, one tap is not enough, `seats` for a shared phone, host forces | `D3: the result moves on once every seat…` |
| D4: absent artist not waited on, strokes skipped (also mid-turn), no vote / no candidate, ballot closes; absent fake / QM voids; caught fake gives no answer; an escaped fake keeps its win; judge replaced; refusals; fuzz | `D4: …` (6 tests) |
| UI: 睇完 n / m after the lock, `secretChoice`, 💤, `seats` from a shared phone, the absent phone's note | `fake-artist UI D3/D4/D6…` |
| one phone: strokes public (`open`), ballots / guesses named; the shared look before secret ballots (⏭ starts the walk); 一齊指 count → entry → tally, refused entries, revote by pointing; fuzz over one-phone configs; whole-table 睇完; rules / help wording; defaults and the warning | `fake-artist one phone: …` (7 tests), `config.defaults with { singleDevice }…` |
| one phone UI: the drawer's public screen without the re-peek card, 「唔記得題目？」 private hand-over and back; 一齊指 on the table screen; the look → 開始投票; 「全部投完先好講」; the judge's picture first; one-tap 大家睇完 | `fake-artist ui one phone: …` (3 tests) |
| one phone through the real play screen: deal walk, a public card for every stroke, 一齊指 in the middle, the public guess card, one-tap result, the next deal gated | `fake-artist, one phone through the real play screen …` |
| several fakes — config: default 1, presets 1, field 1..`maxFakes`, validate limit and junk, summary only when > 1, defaults clamp, help texts | `fakes: config — default 1 everywhere…` |
| several fakes — deal: distinct, seat order, uniform, each fake sees ✕ only, the QM sees all; deal cue; 💡 roles for this table | `fakes: 2 and 3 fakes are dealt…` |
| `cutVotes`: the N most voted, ties on the cut, nobody without a vote, one fake = the tied top | `fakes: cutVotes…` |
| exposure × tie rule (must-guess / escape / revote, a second tie, the sure place, no fake in the tie) and a random oracle for 2 and 3 fakes | `fakes: exposure by tie rule…`, `fakes: exposure oracle…` |
| the scoring table (research sample, both QM modes, 3 fakes), stats; 唔計分 winners | `fakes: the scoring table…`, `fakes: 唔計分…` |
| spoken and typed multi-guess: one verdict per fake (`fake`), hidden typed texts until all are in, matches, host 下一步, autoAct, the judge never an exposed fake | `fakes: spoken guess…`, `fakes: typed guess…` |
| absent with several fakes: void before settlement (recap lists all), hidden fake after, exposed fake away, judge replaced, fewer fakes for a smaller table | `fakes: absent…` |
| one phone with 3 fakes: 一齊指, the steady public guess card, plural hand-over hint | `fakes: one phone…` |
| fuzz in every mode with 2 / 3 fakes; privacy swap of a hidden fake; carry / antiStreak; an old snapshot plays on; plural cues, hints and recap; the UI (QM card, tally, judge rows, hidden typed guesses, result) | `fakes: fuzz…`, `fakes: privacy…`, `fakes: carry…`, `fakes: a host snapshot…`, `fakes: cues, hints…`, `fakes UI…` |

Browser checks done (own headless Chrome via CDP, iPhone-size viewport, the real app in local mode): deal with peek (fake vs artist), pass gates, ten strokes drawn on the
real Canvas with the mouse (an accidental tap on turn 3 was discarded and did not advance the turn), vote/tally/guess/result in both draw modes, the typed-guess and
QM-typing screens, IME composition (programmatic click and real press while composing both refused), highlight and replay in the result, and a UI fuzz that mounted
the UI for three seats through 14 complete games (3 741 renders: no exception, no "undefined"/"null"/"NaN" text).

## 7. 貼心 touches

- Colour is never the only cue: dot + name + order number everywhere; every seat has its own dark pen (no look-alike yellows).
- The card can be peeked again at any time during drawing and voting, so nobody has to remember the word.
- 「睇完喇」 shows a count, not names, so how long anybody takes tells nothing.
- Theme/word leak guard on both sources (bank categories vs words and aliases; the QM's typing).
- Tap-to-highlight and ▶ 重播 in the result turn the picture into the "why".
- Host 代佢做 never decides a vote and never gives the fake a win.
- Draw-start cue is short and non-blocking; paper mode announces every turn because eyes are on the sheet.
- All sound is shared SFX (`lock`, `deal`, `reveal`, `deny`); nothing differs between the fake and the others.
- Nobody's reveal is cut short: who voted for whom stays 7 s and stays on the result, which waits for everyone's 睇完.
- A friend who wanders off does not stall the picture: the host marks them 💤 and their strokes are skipped.

## 8. Framework requests

Already done by the framework and adopted here: the registry entry mirrors the game's meta (`players: [3, 10]`; the G16 test enforces it);
`Session` passes `hostPid` to `engine.setup` (BACKLOG G1), so in app-QM mode the host seat judges the fake's guess (a real artist, else the next artist
after the fake), and `Sim` passes `hostPid: 'p1'`; `carry` (rotation + anti-streak across games); `config.defaults(n, prev, { singleDevice })`;
`@void-round` (呢鋪唔計); `engine.blocking` for stall detection.

Still open:

1. **Result screen picture.** The Canvas ink survives until the next round's epoch, so the game's own result screen shows the full picture; the shell's *final*
   results screen (after `over`) cannot, because the session stops. If a keepsake picture is wanted there, the shell would need to keep `ink` and render a view-only Canvas.
2. **Narrator bar over the board.** On the host's phone the fixed NarratorBar can cover the lower part of the Canvas while a cue is unacknowledged (the page scrolls, but
   a drawer who is also the host loses the bottom of the sheet). A compact bar (or auto-collapse after the cue is spoken) while a Canvas can draw would help.
3. **呢輪作廢 on a scored round says 「呢個遊戲唔支援」.** The host ⋯ menu now has 🗑️ 呢輪作廢 (`js/ui/screens/play.js` `voidRound`), but when
   `app.hostCtl.voidRound()` returns false it always toasts 「呢個遊戲唔支援」, which is untrue here: on the result screen the round is already
   scored, so it is left alone on purpose. The engine now says so: `engine.canVoid(state)` → `{ ok: true }` | `{ ok: false, message }`
   (the shape of a refused lobby op), e.g. `{ ok: false, message: '呢輪已經計咗分，大家㩒「睇完」就得' }` on `result`. It agrees with `@void-round`
   in every phase (tested). The shell should ask it (through the room, host only) before confirming, and toast `message` instead of 「唔支援」.
   Until it does, the 📖 rules section 「有人部手機冇電」 says that a scored round cannot be voided and 「睇完」 is the way on.
5. **Absent seats (D4).** The engine takes `{ type: '@absent', pid }` / `{ type: '@present', pid }` as HOST (§3.9) and publishes
   `view.absent: [pid]` (the same in every view); `blocking`, `legalActions` and `autoAct` are empty for an absent seat.
4. **VotePanel `colorOf`.** Ballot and tally dots must be pen colours. The UI passes players with `color` overridden by the pen and also
   `colorOf: pen`, which VotePanel now reads (#15); either alone gives pen-coloured dots.
