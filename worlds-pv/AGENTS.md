# AGENTS.md — `worlds-pv/` S16 Broadcast Remotion Rules

Read `../broadcast-kit/README.md` and `../broadcast-kit/01_playbooks/05_REMOTION_MODULE_MAP.md`
before modifying or adding compositions in `worlds-pv/`.

1. **No Static Prototype Shortcuts**: Every broadcast page (lineup, pre-match scrim stats,
   key matchup, skill kits, post-game 5v5, MVP, endings) must be authored as native
   `1920x1080 @ 60fps` animated React/Remotion components — never embed static prototype PNGs.
2. **S16 Royal Cobalt Consistency & Clean Copy**: Reuse CSS tokens from `src/game2/*.css`
   (`#02040a`, `#1139ad`, `#4b6880`, CNL `#397eff/#78ceff`, AML `#d64f62/#ff949e`, Gold `#ffda80`).
   Avoid flashy fast-cuts and omit `S1/S2/S3` or `GAME XX` spoiler labels on audience-facing intro pages.
3. **Portrait Framing Hygiene**: For vertical half-body studio cards (`portraits/halfbody_*.png`),
   apply `object-position: center 8%` to keep headwear/crowns uncut, and scope portrait CSS
   classes separately from team crest `<img>` icons.
4. **Verified Numbers Only**: Pull all pre-match scrim team & lane matchup stats exclusively
   via `python3 ../broadcast-kit/03_scripts/extract_scrim_stats.py` (never raw map-side `winner`).
5. **Render & QA Gate**: Preserve existing untouched compositions (`WorldsGame5PV`, etc.).
   Render at `1920x1080`, constant `60/1 fps`, `CRF 14`, `48 kHz` stereo (`-16.0 ± 0.5 LUFS`,
   true peak `<= -2.0 dBTP`), verify final frame is pure `RGB(0, 0, 0)`, and extract decoded
   steady-state stills via `ffmpeg` for visual sign-off.
