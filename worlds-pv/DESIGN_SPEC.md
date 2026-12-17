# WORLDS 2026 GAME 5 PV — PIXEL-EXACT REMOTION SPECIFICATION (STRICT CONTRACT)

**DO NOT IMPROVISE WEB CARDS, ROUNDED CORNERS, PILLS, OR SPLIT-SCREENS.**
Every visual screen in this `1920x1080 @ 60fps` Remotion project MUST replicate the exact Swiss-modernist Riot Games Worlds S15/S16 broadcast frames inspected on disk:

1. `/tmp/s16-ig-gen2.jpg` & `/tmp/s16-ig-gen0.jpg` — **S16 Post-Game Breakdown (1:1 Pixel Replica)**
2. `/tmp/s16-gen-lyon0.jpg` — **S16 Series / Knockout Bracket Screen (1:1 Pixel Replica)**
3. `/tmp/s16-ig-tes0.jpg` — **S16 Championship Stage Plinth Graphic (1:1 Pixel Replica)**
4. `../ai_moba/docs/prototypes/player-intro/references/player-data-03m10s.jpg` — **S15 `03:10` Player Data Card (1:1 Pixel Replica)**
5. `../ai_moba/docs/prototypes/player-intro/references/galgame-top5-05m47s.jpg` — **S15 `05:47` Analyst Desk Lower-Third TOP 5 (1:1 Pixel Replica)**

---

## 1. Non-Negotiable Visual Rules

1. **90° Sharp Corners Everywhere**: `borderRadius: 0` on ALL blocks, bars, icons, and banners. Never use `clip-path` sci-fi polygons or glassmorphism rounded cards.
2. **Strict Color Discipline**:
   - **S15 Light Screens (`Seq 03 TOP5` & `Seq 05 Player Data`)**:
     - Backdrop: `staticFile('art/white-folds.png')` (`#DCE0E7` brushed architectural light-crease folds).
     - ONLY 3 colors: `#001AFF` (Pure Electric Klein Blue), `#06080F` (Pitch Ink Black), `#FFFFFF` (Pure White).
   - **S16 Dark Screens (`Seq 02 Bracket`, `Seq 08 Post-Game`, `Bottom BP Bar`, `Quote Plinths`)**:
     - Backdrop: Deep royal cobalt (`#020824` to `#071D6E`) with sweeping 3D cobalt ribbon curves (`svg` radial/linear gradients + thin `#66E8FF` / `#FFD980` 1px optical highlight arcs, matching `/tmp/s16-ig-gen2.jpg`).
     - **Post-Game 2-Color Rule**: Winner (`AML`) uses **`#00E5FF`** (Pure Electric Cyan); Loser (`CNL`) uses **`#FFFFFF`** (Pure Crisp White). Never paint red vs blue rainbow bars on the S16 Post-Game screen!
     - **Row Dividers**: Crisp `1px solid rgba(255, 255, 255, 0.45)` horizontal lines ONLY—no boxes around individual stat rows!
     - **Team Crests**: Pure monochrome `#FFFFFF` clean geometric SVG vector marks (`AML`, `CNL`, `WORLDS 26`).
3. **Single-Shot Full-Bleed Camera Rule (`一个照一个照，严禁切半屏`)**:
   - Every live camera shot (`BroadcastShot.tsx`) fills the ENTIRE `1920x1080` canvas as ONE single camera shot (`Img` or `OffthreadVideo`), animated smoothly on every frame via `interpolate(frame, [0, duration], ...)` (`push-in`: `scale 1.01 -> 1.085`; `pull-out`: `scale 1.085 -> 1.01`; `tight-push`: `scale 1.03 -> 1.13` with subtle vertical drift).
   - **NEVER** divide the screen into left/right split camera boxes.
   - During the `15.0s` (`900 frames`) BP sequence (`Act III`), the upper camera cuts cleanly between 4 full-screen single shots (`bpCoachDario` `[0..225]` -> `bpCoachLiang` `[225..450]` -> `bpCnlIso` `[450..660]` -> `bpClaudeLock` `[660..900]`) with a crisp `6-frame` optical flash on each cut, while the **S16 Bottom-Docked BP Overlay (`y: 868..1080`, `height: 212px`)** stays continuously mounted at the bottom!

---

## 2. Exact Master Sequence Timeline (`3360 frames = 56.0s @ 60fps`)

Mount inside `src/WorldsPvComposition.tsx` using exact `<Sequence>` ranges + `<WorldsStinger atFrame={...} />` overlays + `<Audio src={staticFile('audio/worlds-g5-pv.wav')} />`:

1. **`[0 .. 210]` (`3.5s`) — `Seq01ColdOpen`**:
   - Full-bleed `SHOT_SLOTS.arenaWide` (`push-in`) + top micro-trim (`WORLDS 2026` / `OCTOBER — NOVEMBER`) + center 3D-extruded white `Anton` slam (`THIS IS OUR MOMENT` -> `GAME 5 // 2 : 2`) + bottom S16 cobalt bar.
2. **Stinger @ `202` (`16f`)** -> **`[210 .. 480]` (`4.5s`) — `Seq02SeriesBracket`** (`1:1` `/tmp/s16-gen-lyon0.jpg`):
   - Top `#0022FF` square (`136x112`) with white `WORLDS 26` vector mark + `#030A22` header bar (`KNOCKOUT // GAME 5 DECIDER`).
   - 4 completed game blocks (`G1..G4`, `#002BFF` top header strip, white winner row vs `#8A92A6` loser row, `Anton` scores) feeding via animated `2px` white bracket lines into the central `#002BFF` `GAME 5 · CHAMPION` block + bottom `FEARLESS DRAFT · 40 EXHAUSTED MODELS (G1–G4)` strip.
3. **Stinger @ `472` (`16f`)** -> **`[480 .. 750]` (`4.5s`) — `Seq03CasterTop5`** (`1:1` `galgame-top5-05m47s.jpg`):
   - Full-bleed `SHOT_SLOTS.casterDesk` (`push-in`).
   - Bottom `y: 816..1080` (`height: 264px`) slides up with `spring({ damping: 22, stiffness: 240 })`:
     - Left `390px` solid `#001AFF` block (`white crest + Anton 140px "G5"`).
     - Right `#F3F5F9` continuous strip: left title block (`46px` black `前四局分均伤害` + `#001AFF` `TOP5` box + `*数据截止至总决赛G4`), right 5 out-of-bounds player cutouts (`portraits/*.webp`, rising `54px` above top of white strip) with solid flat `#001AFF` silhouette filter `drop-shadow(-9px -4px 0 #001AFF)` (using `brightness(0)` clone or CSS drop-shadow), `90°` vertical `#001AFF` `Anton` IDs (`DEEPSEEK`, `GPT`, `CLAUDE`, `KIMI`, `GEMINI`), and bottom `[ 1 | 864 ]` pills!
4. **Hard Cut + 6f Flash @ `750`** -> **`[750 .. 960]` (`3.5s`) — `Seq04PromoDpsk`**:
   - Full-bleed `SHOT_SLOTS.promoDpsk` (`pull-out`) + sleek S16 lower-third quote bar (`CNL · MID · DEEPSEEK` | `“战歌响了正好。全局BP第五局，今天中路不是你死就是我亡。”`).
5. **Stinger @ `952` (`16f`)** -> **`[960 .. 1170]` (`3.5s`) — `Seq05PlayerData`** (`1:1` `player-data-03m10s.jpg`):
   - `white-folds.png` backdrop + 4-edge `13px` uppercase tracking trim.
   - Top center: `#001AFF` `235x108` solid block (white shield) + `102px` heavy black `选手数据`.
   - Left (`x: 98, y: 278, w: 456, h: 660`): `#F4F6FA` box with `2px solid #001AFF` border + bottom `112px` solid `#001AFF` pedestal; `dpsk.webp` waist-up cutout breaking out top/left with `-14px, -6px` `#001AFF` solid silhouette shadow.
   - Right (`x: 680`): `Damage per minute` (`20px` `#001AFF`) + `分均伤害：` (`52px` `#001AFF` heavy) beside solid `#001AFF` rectangle (`488x256`) containing `228px` `Anton` `#FFFFFF` rolling counter `864`! Below: `2px solid #06080F` black rule (`w: 1080`), inline `15分钟经济差：` (`38px` `#001AFF`) + `+640` (`112px` black `Anton`) and `正赛单杀数：` (`38px` `#001AFF`) + `9` (`112px` black `Anton`), and second `2px solid #06080F` black rule!
6. **Stinger @ `1162` (`16f`)** -> **`[1170 .. 1380]` (`3.5s`) — `Seq06PromoClaude`**:
   - Full-bleed `SHOT_SLOTS.promoClaude` (`push-in`) + S16 lower-third quote bar (`AML · MID · CLAUDE` | `“前四局让你秀够了。决胜局三十五分钟后，舞台只属于大核。”`).
7. **Stinger @ `1372` (`16f`)** -> **`[1380 .. 2280]` (`15.0s = 900f`) — `Seq07LiveBpMontage`**:
   - Background Single-Shot Cuts (`localFrame 0..900`):
     - `0..225`: `SHOT_SLOTS.bpCoachDario` (`push-in`, Coach Dario behind AML booth)
     - `225..450`: `SHOT_SLOTS.bpCoachLiang` (`pull-out`, Coach Liang Wenfeng behind CNL booth)
     - `450..660`: `SHOT_SLOTS.bpCnlIso` (`push-in`, CNL player headset close-up)
     - `660..900`: `SHOT_SLOTS.bpClaudeLock` (`tight-push`, Claude close-up; trigger bright cyan optical screen flash across frame `696..718` when `OPUS 5.5` locks in!)
   - Top Thin Fearless Strip (`y: 22, x: 48..1872, h: 36`): `WORLDS 26 · GAME 5 FEARLESS DRAFT` | `AML 2 - 2 CNL` | `G1–G4 GLOBAL EXHAUSTED POOL`.
   - Bottom Docked S16 Horizontal BP Bar (`x: 0, y: 868, w: 1920, h: 212`):
     - Top Ban & Timer Progress Lip (`h: 34`): Left 5 compact ban squares (`BP_BANS.blue`), Center shrinking burning progress bar + phase text, Right 5 compact ban squares (`BP_BANS.red`).
     - Main 10-Slot Bar (`h: 178`): `[AML 110px]` | `5 Blue Champion Slots` | `[Center Clock Core 168px]` | `5 Red Champion Slots` | `[110px CNL]`.
     - Inside each BP Slot: Picked Base-Model Emblem + bold `Anton` Champion Short Name (`OPUS 5.5`, `V4.1 FLASH`, `6.1 SOL`, `K3.1 PRO`...) in upper area, and Player ID (`CLAUDE`, `DEEPSEEK`...) at bottom strip!
     - On `localFrame 560..695`, slot `B3` shows rotating cyan/amber **Border Beam** + hover-tease `HAIKU 4.5 ?`; at `localFrame 696`, slams lock on **`OPUS 5.5`** with a `260px`-tall vertical `#00E5FF` light burst & diagonal sweep highlight!
8. **Stinger @ `2272` (`16f`)** -> **`[2280 .. 2670]` (`6.5s = 390f`) — `Seq08PostGameS16`** (`1:1` `/tmp/s16-ig-gen2.jpg`):
   - Exact layout, typography, `1px` white hairlines, `#00E5FF` (AML WIN) vs `#FFFFFF` (CNL LOSS) 2-color discipline, 5v5 horizontal damage bars, and animated white-below-zero / cyan-above-zero `GOLD DIFFERENCE OVER TIME` SVG area chart!
9. **Stinger @ `2662` (`16f`)** -> **`[2670 .. 3030]` (`6.0s = 360f`) — `Seq09ChampionshipStage`** (`1:1` `/tmp/s16-ig-tes0.jpg`):
   - Full-bleed `SHOT_SLOTS.victoryCup` (`push-in`) + falling golden foil particles + top-left white `全球总决赛 26` + bottom sculpted dark-cobalt V-plinth with glowing cyan-white center apex (`恭喜 AML 夺得全球总决赛冠军` + `GAME 5 FMVP · CLAUDE` + `[AML] 3 - 2 [CNL]`).
10. **Hard Cut @ `3030`** -> **`[3030 .. 3360]` (`5.5s = 330f`) — `Seq10PressOutro`**:
    - Full-bleed `SHOT_SLOTS.pressDefeat` (`push-in`) + S16 press room lower-third (`CNL · DEEPSEEK [SVP · 36.8K] & COACH LIANG` | `“35 分钟远古龙前抓死辅助后贪了，没及时喊回防门牙。记住今晚的不甘，明年讨回来。”`), smoothly fading to black over final `35` frames (`3325..3360`).
