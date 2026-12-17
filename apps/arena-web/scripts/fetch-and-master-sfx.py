#!/usr/bin/env python3
"""Master all 101 arena combat & skill SFX MP3s from authentic League of Legends audio.

Sources come exclusively from official League of Legends client audio:
  - 124 isolated `.ogg` SFX files from Riot's official League of Legends Wiki
    (`wiki.leagueoflegends.com`: Summoner Spells, Pings, Killstreak, Items,
    Runes, and Champion Original SFX).
  - 10 clean, verified client SFX clips fetched via `yt-dlp` (Minion Last-Hit
    Gold Coin, Turret Lock Warning, Turret Collapse, Nexus Shatter, Thresh Q,
    Blitzcrank Q, Jinx R, Ezreal R, Pyke R, Zed Death Mark Pop).

All 101 cues in `public/assets/audio/sfx/*.mp3` are mastered with a 4-tier EBU
R128 loudness hierarchy so frequent laning cues (last-hit gold coin, basic
attacks, pings, spell casts) stay crisp and restrained (-20.5 to -18.0 LUFS),
standard hits & summoners sit cleanly in the mid-plane (-16.5 to -15.0 LUFS),
and ultimates / turret collapse / nexus shatter retain epic weight (-14.8 to
-12.5 LUFS) without ever sounding thunderous or fatiguing.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import urllib.parse

import numpy as np

SR = 44100
DEFAULT_CACHE = Path('/tmp/lol-official-sfx-cache')
AUDIO_ROOT = Path(__file__).resolve().parents[1] / 'public/assets/audio'
SFX_DIR = AUDIO_ROOT / 'sfx'
WIKI_API = 'https://wiki.leagueoflegends.com/en-us/api.php'

# Clean, real-ear verified official League of Legends client SFX clips.
YT_SOURCES: dict[str, str] = {
    'yt_minion_gold': 'R3HCzWXDpk0',     # Iconic minion last-hit gold coin clink
    'yt_turret_lock': 'GW_vBBMCxVU',     # Iconic turret aggro warning beep
    'yt_turret_death': 'm9Te35ZkY4w',    # Authentic turret crumble & collapse
    'yt_nexus_explode': 'OoNroHD8HIo',   # Authentic Nexus crystal shatter & boom
    'yt_thresh_q': 'ePm-ihr_8CM',        # Thresh Death Sentence chain hook
    'yt_blitz_q': '7veHmbzDeJE',         # Blitzcrank Rocket Grab
    'yt_jinx_r': 'lmoBOYl5pEk',          # Jinx Super Mega Death Rocket
    'yt_ezreal_r': '1Rx5GHhA1DU',        # Ezreal Trueshot Barrage
    'yt_pyke_r': 'iSW0Xw2UOnY',          # Pyke Death From Below execute
    'yt_zed_clean': 'XogZrDO8Mas',       # Zed Death Mark pop (sliced past laugh)
}


@dataclass(frozen=True)
class Layer:
    src: str                   # "wiki:<Filename.ogg>" or "yt:<key>"
    gain: float = 1.0
    rate: float = 1.0
    delay_ms: float = 0.0
    crop_start_ms: float = 0.0
    crop_dur_ms: float | None = None
    trim_onset: bool = True


@dataclass(frozen=True)
class CueRecipe:
    duration_s: float
    target_lufs: float
    layers: tuple[Layer, ...]
    hp_hz: int = 60
    lp_hz: int = 11500
    fade_in_ms: float = 4.0
    fade_out_ms: float = 65.0


def W(filename: str, **kw: object) -> Layer:
    return Layer(f'wiki:{filename}', **kw)  # type: ignore[arg-type]


def Y(key: str, **kw: object) -> Layer:
    return Layer(f'yt:{key}', **kw)  # type: ignore[arg-type]


# Complete 101-cue Official League of Legends mastering table with 4-tier LUFS hierarchy:
#   Tier 1 (-20.5 to -18.0 LUFS): Micro / frequent cues (gold_coin, aa_*, cast_*, ping, turret_lock)
#   Tier 2 (-16.5 to -15.0 LUFS): Standard combat hits, status procs, summoners, turret_shot
#   Tier 3 (-15.0 to -13.8 LUFS): Champion signature abilities/ults (sig_*), ult_cast/impact, kill_drop
#   Tier 4 (-13.2 to -12.5 LUFS): Major structure destruction (turret_fall, nexus_explode)
RECIPES: dict[str, CueRecipe] = {
    # =========================================================================
    # 24 Core Combat, Economy, Structure & Summoner Cues
    # =========================================================================
    'gold_coin': CueRecipe(
        0.52, -19.0,
        (Y('yt_minion_gold', gain=1.0, crop_start_ms=520, crop_dur_ms=520, trim_onset=True),),
        hp_hz=320, lp_hz=14000, fade_in_ms=2.0, fade_out_ms=70.0,
    ),
    'aa_melee': CueRecipe(
        0.42, -20.0,
        (W('Kled Original SFX BasicAttack OnHit Flesh 0.ogg', gain=1.0, rate=1.06, crop_dur_ms=260),),
        hp_hz=95, lp_hz=9500, fade_in_ms=2.0, fade_out_ms=45.0,
    ),
    'aa_ranged': CueRecipe(
        0.42, -20.5,
        (W("Runaan's Hurricane bolt fired SFX.ogg", gain=1.0, rate=1.04, crop_dur_ms=260),),
        hp_hz=140, lp_hz=10500, fade_in_ms=2.0, fade_out_ms=45.0,
    ),
    'skill_cast': CueRecipe(
        0.44, -18.5,
        (W("Luden's Tempest passive SFX.ogg", gain=1.0, crop_dur_ms=430),),
        hp_hz=90, lp_hz=10500, fade_in_ms=4.0, fade_out_ms=65.0,
    ),
    'skill_hit': CueRecipe(
        0.44, -16.5,
        (W('Trinity Force passive SFX.ogg', gain=1.0, crop_dur_ms=430),),
        hp_hz=75, lp_hz=10000, fade_in_ms=3.0, fade_out_ms=60.0,
    ),
    'crit_impact': CueRecipe(
        0.48, -15.5,
        (W('Kled Original SFX CritAttack OnHit Flesh 0.ogg', gain=1.0),),
        hp_hz=65, lp_hz=10500, fade_in_ms=2.0, fade_out_ms=60.0,
    ),
    'ult_cast': CueRecipe(
        1.15, -14.5,
        (W('Experimental Hexplate passive triggered SFX.ogg', gain=1.0, crop_dur_ms=1140),),
        hp_hz=50, lp_hz=11000, fade_in_ms=8.0, fade_out_ms=95.0,
    ),
    'ult_impact': CueRecipe(
        1.20, -13.8,
        (W('Elder Dragon execute SFX.ogg', gain=1.0, crop_dur_ms=1190),),
        hp_hz=45, lp_hz=10500, fade_in_ms=4.0, fade_out_ms=100.0,
    ),
    'stun_proc': CueRecipe(
        0.56, -16.0,
        (W('Anivia Original SFX Q hit stun.ogg', gain=1.0, crop_dur_ms=550),),
        hp_hz=90, lp_hz=11000, fade_in_ms=3.0, fade_out_ms=70.0,
    ),
    'shield_proc': CueRecipe(
        0.76, -16.5,
        (W('Locket of the Iron Solari active SFX.ogg', gain=1.0, crop_dur_ms=750),),
        hp_hz=80, lp_hz=11500, fade_in_ms=5.0, fade_out_ms=85.0,
    ),
    'heal_proc': CueRecipe(
        0.86, -16.5,
        (W('Heal SFX.ogg', gain=1.0, crop_dur_ms=850),),
        hp_hz=95, lp_hz=12000, fade_in_ms=5.0, fade_out_ms=90.0,
    ),
    'summoner_flash': CueRecipe(
        0.46, -15.5,
        (W('Flash SFX.ogg', gain=1.0, crop_dur_ms=455),),
        hp_hz=90, lp_hz=12000, fade_in_ms=2.0, fade_out_ms=55.0,
    ),
    'summoner_smite': CueRecipe(
        0.72, -14.8,
        (W('Smite active SFX.ogg', gain=1.0, crop_dur_ms=710),),
        hp_hz=55, lp_hz=10000, fade_in_ms=2.0, fade_out_ms=75.0,
    ),
    'summoner_ignite': CueRecipe(
        0.88, -16.0,
        (W('Ignite SFX.ogg', gain=1.0, crop_dur_ms=870),),
        hp_hz=70, lp_hz=10500, fade_in_ms=4.0, fade_out_ms=85.0,
    ),
    'summoner_teleport': CueRecipe(
        1.28, -16.0,
        (W('Teleport SFX.ogg', gain=1.0, crop_dur_ms=1270),),
        hp_hz=60, lp_hz=11500, fade_in_ms=12.0, fade_out_ms=105.0,
    ),
    'summoner_barrier': CueRecipe(
        0.86, -16.0,
        (W('Barrier SFX.ogg', gain=1.0, crop_dur_ms=850),),
        hp_hz=70, lp_hz=11500, fade_in_ms=5.0, fade_out_ms=85.0,
    ),
    'summoner_cleanse': CueRecipe(
        0.82, -16.0,
        (W('Cleanse SFX.ogg', gain=1.0, crop_dur_ms=810),),
        hp_hz=90, lp_hz=12500, fade_in_ms=4.0, fade_out_ms=85.0,
    ),
    'summoner_exhaust': CueRecipe(
        0.92, -16.0,
        (W('Exhaust SFX.ogg', gain=1.0, crop_dur_ms=910),),
        hp_hz=55, lp_hz=9500, fade_in_ms=5.0, fade_out_ms=90.0,
    ),
    'turret_lock': CueRecipe(
        0.52, -18.5,
        (Y('yt_turret_lock', gain=1.0, crop_start_ms=0, crop_dur_ms=520, trim_onset=True),),
        hp_hz=180, lp_hz=9500, fade_in_ms=3.0, fade_out_ms=55.0,
    ),
    'turret_shot': CueRecipe(
        0.52, -16.2,
        (W('Hextech Alternator trigger SFX.ogg', gain=1.0, rate=0.92, crop_dur_ms=510),),
        hp_hz=75, lp_hz=9500, fade_in_ms=2.0, fade_out_ms=65.0,
    ),
    'turret_fall': CueRecipe(
        1.58, -13.2,
        (Y('yt_turret_death', gain=1.0, crop_start_ms=350, crop_dur_ms=1580, trim_onset=True),),
        hp_hz=42, lp_hz=10500, fade_in_ms=4.0, fade_out_ms=120.0,
    ),
    'kill_drop': CueRecipe(
        0.96, -14.2,
        (W('Killstreak SFX Multikill Point First.ogg', gain=1.0, crop_dur_ms=950),),
        hp_hz=55, lp_hz=11500, fade_in_ms=3.0, fade_out_ms=90.0,
    ),
    'contract_ping': CueRecipe(
        0.50, -18.5,
        (W('Generic ping SFX.ogg', gain=1.0, crop_dur_ms=495),),
        hp_hz=200, lp_hz=12000, fade_in_ms=2.0, fade_out_ms=55.0,
    ),
    'nexus_explode': CueRecipe(
        1.72, -12.5,
        (Y('yt_nexus_explode', gain=1.0, crop_start_ms=4880, crop_dur_ms=1720, trim_onset=False),),
        hp_hz=38, lp_hz=11000, fade_in_ms=8.0, fade_out_ms=140.0,
    ),

    # =========================================================================
    # 2 Shared Combat Mechanics (missile_parry, mark_impact)
    # =========================================================================
    'missile_parry': CueRecipe(
        0.44, -16.0,
        (W("Banshee's Veil passive SFX.ogg", gain=1.0, crop_dur_ms=435),),
        hp_hz=110, lp_hz=11500, fade_in_ms=2.0, fade_out_ms=55.0,
    ),
    'mark_impact': CueRecipe(
        0.50, -15.8,
        (W('Imperial Mandate passive SFX.ogg', gain=1.0, crop_dur_ms=495),),
        hp_hz=85, lp_hz=11500, fade_in_ms=2.0, fade_out_ms=65.0,
    ),

    # =========================================================================
    # 15 Element Themes: cast_<theme> (-18.5 LUFS) & hit_<theme> (-16.2 LUFS)
    # =========================================================================
    'cast_wind_steel': CueRecipe(
        0.48, -18.5,
        (W('Galeforce active SFX.ogg', gain=1.0, crop_dur_ms=475),),
        hp_hz=110, lp_hz=11000, fade_out_ms=65.0,
    ),
    'hit_wind_steel': CueRecipe(
        0.44, -16.2,
        (W('Yasuo Original SFX Q hit 0.ogg', gain=1.0, crop_dur_ms=435),),
        hp_hz=90, lp_hz=11000, fade_out_ms=55.0,
    ),
    'cast_flame_burst': CueRecipe(
        0.46, -18.5,
        (W('Smolder Original SFX Q OnCast 0.ogg', gain=1.0, crop_dur_ms=455),),
        hp_hz=80, lp_hz=10500, fade_out_ms=60.0,
    ),
    'hit_flame_burst': CueRecipe(
        0.54, -16.2,
        (W('Infernal Soul trigger SFX.ogg', gain=1.0, crop_dur_ms=535),),
        hp_hz=60, lp_hz=10000, fade_out_ms=70.0,
    ),
    'cast_frost_shard': CueRecipe(
        0.52, -18.5,
        (W('Everfrost active SFX.ogg', gain=1.0, crop_dur_ms=515),),
        hp_hz=110, lp_hz=12000, fade_out_ms=65.0,
    ),
    'hit_frost_shard': CueRecipe(
        0.54, -16.2,
        (W('Glacial Augment SFX.ogg', gain=1.0, crop_dur_ms=535),),
        hp_hz=100, lp_hz=12000, fade_out_ms=70.0,
    ),
    'cast_arcane_beam': CueRecipe(
        0.48, -18.5,
        (W('Lux Original SFX Q OnCast 1.ogg', gain=1.0, crop_dur_ms=475),),
        hp_hz=110, lp_hz=11500, fade_out_ms=65.0,
    ),
    'hit_arcane_beam': CueRecipe(
        0.56, -16.2,
        (W('Arcane Comet SFX.ogg', gain=1.0, crop_dur_ms=555),),
        hp_hz=75, lp_hz=11000, fade_out_ms=70.0,
    ),
    'cast_shadow_blade': CueRecipe(
        0.48, -18.5,
        (W('Duskblade of Draktharr passive SFX.ogg', gain=1.0, crop_dur_ms=475),),
        hp_hz=85, lp_hz=10500, fade_out_ms=65.0,
    ),
    'hit_shadow_blade': CueRecipe(
        0.50, -16.2,
        (W('Eclipse passive SFX.ogg', gain=1.0, crop_dur_ms=495),),
        hp_hz=70, lp_hz=10500, fade_out_ms=65.0,
    ),
    'cast_lightning_arc': CueRecipe(
        0.46, -18.5,
        (W('Statikk Shiv lightning SFX 0.ogg', gain=1.0, crop_dur_ms=455),),
        hp_hz=120, lp_hz=9200, fade_out_ms=60.0,
    ),
    'hit_lightning_arc': CueRecipe(
        0.52, -16.2,
        (W('Electrocute SFX.ogg', gain=1.0, crop_dur_ms=515),),
        hp_hz=90, lp_hz=9200, fade_out_ms=65.0,
    ),
    'cast_void_venom': CueRecipe(
        0.56, -18.5,
        (W('Malignance zone effect SFX.ogg', gain=1.0, crop_dur_ms=555),),
        hp_hz=75, lp_hz=10500, fade_out_ms=70.0,
    ),
    'hit_void_venom': CueRecipe(
        0.54, -16.2,
        (W('Riftmaker passive SFX.ogg', gain=1.0, crop_dur_ms=535),),
        hp_hz=70, lp_hz=10500, fade_out_ms=70.0,
    ),
    'cast_holy_bloom': CueRecipe(
        0.54, -18.5,
        (W('Summon Aery SFX.ogg', gain=1.0, crop_dur_ms=535),),
        hp_hz=120, lp_hz=12500, fade_out_ms=70.0,
    ),
    'hit_holy_bloom': CueRecipe(
        0.56, -16.2,
        (W('Moonstone Renewer passive heal SFX 0.ogg', gain=1.0, crop_dur_ms=555),),
        hp_hz=110, lp_hz=12500, fade_out_ms=75.0,
    ),
    'cast_stone_quake': CueRecipe(
        0.52, -18.5,
        (W('Malphite Original SFX Q OnCast.ogg', gain=1.0, crop_dur_ms=515),),
        hp_hz=55, lp_hz=9500, fade_out_ms=70.0,
    ),
    'hit_stone_quake': CueRecipe(
        0.62, -16.2,
        (W('Aftershock SFX.ogg', gain=1.0, crop_dur_ms=615),),
        hp_hz=50, lp_hz=9500, fade_out_ms=75.0,
    ),
    'cast_heavy_blood': CueRecipe(
        0.52, -18.5,
        (W('Goredrinker active SFX.ogg', gain=1.0, crop_dur_ms=515),),
        hp_hz=65, lp_hz=10000, fade_out_ms=65.0,
    ),
    'hit_heavy_blood': CueRecipe(
        0.54, -16.2,
        (W('Sundered Sky passive triggered SFX.ogg', gain=1.0, crop_dur_ms=535),),
        hp_hz=60, lp_hz=10000, fade_out_ms=70.0,
    ),
    'cast_gunpowder_shot': CueRecipe(
        0.44, -18.5,
        (W('Rapidfire Cannon passive SFX.ogg', gain=1.0, crop_dur_ms=435),),
        hp_hz=95, lp_hz=10500, fade_out_ms=55.0,
    ),
    'hit_gunpowder_shot': CueRecipe(
        0.50, -16.2,
        (W('Collector passive SFX.ogg', gain=1.0, crop_dur_ms=495),),
        hp_hz=75, lp_hz=10500, fade_out_ms=65.0,
    ),
    'cast_clockwork_tech': CueRecipe(
        0.50, -18.5,
        (W('Hextech Rocketbelt active SFX.ogg', gain=1.0, crop_dur_ms=495),),
        hp_hz=85, lp_hz=11000, fade_out_ms=65.0,
    ),
    'hit_clockwork_tech': CueRecipe(
        0.54, -16.2,
        (W('Hextech Soul trigger SFX.ogg', gain=1.0, crop_dur_ms=535),),
        hp_hz=80, lp_hz=10500, fade_out_ms=70.0,
    ),
    'cast_deep_hook': CueRecipe(
        0.54, -18.5,
        (W("Anathema's Chains active SFX.ogg", gain=1.0, crop_dur_ms=535),),
        hp_hz=75, lp_hz=10500, fade_out_ms=70.0,
    ),
    'hit_deep_hook': CueRecipe(
        0.60, -16.2,
        (W('Heartsteel trigger SFX.ogg', gain=1.0, crop_dur_ms=595),),
        hp_hz=65, lp_hz=11000, fade_out_ms=75.0,
    ),
    'cast_martial_ki': CueRecipe(
        0.46, -18.5,
        (W('Stridebreaker active SFX.ogg', gain=1.0, crop_dur_ms=455),),
        hp_hz=85, lp_hz=10500, fade_out_ms=60.0,
    ),
    'hit_martial_ki': CueRecipe(
        0.50, -16.2,
        (W('Conqueror SFX.ogg', gain=1.0, crop_dur_ms=495),),
        hp_hz=75, lp_hz=10500, fade_out_ms=65.0,
    ),
    'cast_spirit_flame': CueRecipe(
        0.52, -18.5,
        (W('Spectral Cutlass active SFX.ogg', gain=1.0, crop_dur_ms=515),),
        hp_hz=95, lp_hz=11500, fade_out_ms=65.0,
    ),
    'hit_spirit_flame': CueRecipe(
        0.56, -16.2,
        (W('Night Harvester passive SFX.ogg', gain=1.0, crop_dur_ms=555),),
        hp_hz=75, lp_hz=11000, fade_out_ms=70.0,
    ),

    # =========================================================================
    # 45 Champion Signature Cues (-15.0 to -14.0 LUFS)
    # =========================================================================
    'sig_aatrox_sweetspot': CueRecipe(
        0.72, -14.6,
        (W('Aatrox Original SFX Q3 OnHit sweetspot all 1.ogg', gain=1.0, crop_dur_ms=710),),
        hp_hz=50, lp_hz=10500, fade_out_ms=75.0,
    ),
    'sig_aatrox_worldender': CueRecipe(
        1.42, -14.0,
        (W('Aatrox Original SFX R OnBuffActivate all 0.ogg', gain=1.0, crop_dur_ms=1410),),
        hp_hz=45, lp_hz=10500, fade_out_ms=110.0,
    ),
    'sig_ahri_spirit': CueRecipe(
        0.86, -15.0,
        (
            W('Phantom Dancer passive SFX.ogg', gain=0.95, crop_dur_ms=560),
            W('Phase Rush SFX.ogg', gain=0.72, delay_ms=140, crop_dur_ms=680),
        ),
        hp_hz=95, lp_hz=12000, fade_out_ms=85.0,
    ),
    'sig_amumu_curse': CueRecipe(
        1.12, -14.2,
        (
            W('Amumu Original SFX R OnCast.ogg', gain=0.95, crop_dur_ms=980),
            W('Amumu Original SFX R hitlocation.ogg', gain=0.80, delay_ms=120, crop_dur_ms=960),
        ),
        hp_hz=50, lp_hz=10500, fade_out_ms=95.0,
    ),
    'sig_annie_tibbers': CueRecipe(
        1.14, -14.2,
        (
            W('Hollow Radiance passive triggered SFX.ogg', gain=0.95, crop_dur_ms=880),
            W('Smolder Original SFX Q3Burn execute.ogg', gain=0.78, delay_ms=110, crop_dur_ms=980),
        ),
        hp_hz=50, lp_hz=10500, fade_out_ms=95.0,
    ),
    'sig_ashe_arrow': CueRecipe(
        1.18, -14.4,
        (
            W('Fimbulwinter passive SFX.ogg', gain=0.92, crop_dur_ms=760),
            W('Frostfire Gauntlet passive SFX.ogg', gain=0.85, delay_ms=260, crop_dur_ms=880),
        ),
        hp_hz=75, lp_hz=12000, fade_out_ms=95.0,
    ),
    'sig_blitz_grab': CueRecipe(
        0.92, -14.8,
        (Y('yt_blitz_q', gain=1.0, crop_start_ms=1880, crop_dur_ms=920, trim_onset=True),),
        hp_hz=75, lp_hz=11000, fade_out_ms=80.0,
    ),
    'sig_blitz_static_field': CueRecipe(
        0.96, -14.4,
        (
            W('Stormsurge passive triggered SFX.ogg', gain=0.95, crop_dur_ms=920),
            W('Statikk Shiv lightning SFX 2.ogg', gain=0.65, delay_ms=70, crop_dur_ms=680),
        ),
        hp_hz=65, lp_hz=9000, fade_out_ms=85.0,
    ),
    'sig_braum_fissure': CueRecipe(
        1.18, -14.2,
        (
            W('Mountain Soul trigger SFX.ogg', gain=0.95, crop_dur_ms=980),
            W('Glacial Augment SFX 2.ogg', gain=0.80, delay_ms=180, crop_dur_ms=940),
        ),
        hp_hz=45, lp_hz=11000, fade_out_ms=95.0,
    ),
    'sig_caitlyn_sight': CueRecipe(
        0.84, -14.8,
        (
            W('Horizon Focus passive SFX.ogg', gain=0.95, crop_dur_ms=480),
            W('Stormrazor passive SFX.ogg', gain=0.88, delay_ms=280, crop_dur_ms=540),
        ),
        hp_hz=85, lp_hz=11500, fade_out_ms=75.0,
    ),
    'sig_darius_guillotine': CueRecipe(
        1.10, -14.0,
        (
            W('Darius Original SFX R OnCast 0.ogg', gain=0.90, crop_dur_ms=620),
            W('Darius Original SFX R OnHit 0.ogg', gain=1.00, delay_ms=220, crop_dur_ms=840),
        ),
        hp_hz=45, lp_hz=10500, fade_out_ms=95.0,
    ),
    'sig_darius_sweep': CueRecipe(
        0.64, -15.0,
        (W('Darius Original SFX Q Cleave hit outer 0.ogg', gain=1.0, crop_dur_ms=630),),
        hp_hz=65, lp_hz=10500, fade_out_ms=70.0,
    ),
    'sig_ezreal_barrage': CueRecipe(
        1.38, -14.2,
        (Y('yt_ezreal_r', gain=1.0, crop_start_ms=560, crop_dur_ms=1380, trim_onset=True),),
        hp_hz=65, lp_hz=11500, fade_out_ms=105.0,
    ),
    'sig_galio_arrival': CueRecipe(
        1.36, -14.0,
        (
            W('Galio Original SFX R OnCast.ogg', gain=0.88, crop_dur_ms=780),
            W('Galio Original SFX R land.ogg', gain=1.00, delay_ms=420, crop_dur_ms=920),
        ),
        hp_hz=45, lp_hz=11000, fade_out_ms=105.0,
    ),
    'sig_garen_justice': CueRecipe(
        1.18, -14.0,
        (
            W('Garen Original SFX R OnCast 0.ogg', gain=0.90, crop_dur_ms=620),
            W('Garen Original SFX R OnHit 0.ogg', gain=1.00, delay_ms=220, crop_dur_ms=920),
        ),
        hp_hz=45, lp_hz=11000, fade_out_ms=100.0,
    ),
    'sig_jarvan_cataclysm': CueRecipe(
        1.16, -14.2,
        (
            W('Pantheon Original SFX R OnCast.ogg', gain=0.85, crop_dur_ms=740),
            W('Demolish SFX.ogg', gain=1.00, delay_ms=260, crop_dur_ms=860),
        ),
        hp_hz=45, lp_hz=10000, fade_out_ms=95.0,
    ),
    'sig_jhin_curtain': CueRecipe(
        1.26, -14.2,
        (
            W('Jhin Original SFX R Cast 0.ogg', gain=0.90, crop_dur_ms=620),
            W('Jhin Original SFX R 0.ogg', gain=1.00, delay_ms=340, crop_dur_ms=880),
        ),
        hp_hz=55, lp_hz=11500, fade_out_ms=100.0,
    ),
    'sig_jinx_rocket': CueRecipe(
        1.42, -14.0,
        (
            Y('yt_jinx_r', gain=0.85, crop_start_ms=2560, crop_dur_ms=760, trim_onset=True),
            Y('yt_jinx_r', gain=1.00, crop_start_ms=7150, crop_dur_ms=920, delay_ms=480, trim_onset=True),
        ),
        hp_hz=45, lp_hz=10500, fade_out_ms=110.0,
    ),
    'sig_katarina_lotus': CueRecipe(
        1.12, -14.6,
        (
            W('Profane Hydra active SFX.ogg', gain=0.92, rate=1.08, crop_dur_ms=460),
            W('Tiamat active SFX.ogg', gain=0.86, rate=1.15, delay_ms=210, crop_dur_ms=440),
            W('Profane Hydra active SFX.ogg', gain=0.88, rate=1.22, delay_ms=440, crop_dur_ms=460),
            W('Tiamat active SFX.ogg', gain=0.82, rate=1.28, delay_ms=670, crop_dur_ms=420),
        ),
        hp_hz=90, lp_hz=11500, fade_out_ms=90.0,
    ),
    'sig_lee_kick': CueRecipe(
        0.78, -14.4,
        (
            W('Heartsteel 3rd stack SFX.ogg', gain=1.00, crop_dur_ms=680),
            W("Dead Man's Plate passive SFX.ogg", gain=0.72, delay_ms=40, crop_dur_ms=640),
        ),
        hp_hz=50, lp_hz=10500, fade_out_ms=80.0,
    ),
    'sig_leona_solar': CueRecipe(
        1.22, -14.2,
        (
            W('Redemption active incoming SFX.ogg', gain=0.85, crop_dur_ms=540),
            W('Redemption active SFX.ogg', gain=1.00, delay_ms=360, crop_dur_ms=840),
        ),
        hp_hz=60, lp_hz=12000, fade_out_ms=100.0,
    ),
    'sig_lucian_culling': CueRecipe(
        1.14, -14.8,
        (
            W('Kraken Slayer passive SFX.ogg', gain=0.90, rate=1.06, crop_dur_ms=340),
            W('Kraken Slayer passive SFX 2.ogg', gain=0.86, rate=1.10, delay_ms=180, crop_dur_ms=340),
            W('Kraken Slayer passive SFX 3.ogg', gain=0.92, rate=1.14, delay_ms=360, crop_dur_ms=340),
            W('Kraken Slayer passive SFX.ogg', gain=0.86, rate=1.08, delay_ms=540, crop_dur_ms=340),
            W('Kraken Slayer passive SFX 2.ogg', gain=0.92, rate=1.16, delay_ms=720, crop_dur_ms=380),
        ),
        hp_hz=90, lp_hz=11500, fade_out_ms=90.0,
    ),
    'sig_lux_laser': CueRecipe(
        1.32, -14.0,
        (
            W('Lux Original SFX R OnCast 0.ogg', gain=0.92, crop_dur_ms=760),
            W('Lux Original SFX R Beam beamend 0 0.ogg', gain=1.00, delay_ms=380, crop_dur_ms=920),
        ),
        hp_hz=65, lp_hz=12000, fade_out_ms=105.0,
    ),
    'sig_malphite_meteor': CueRecipe(
        1.24, -14.0,
        (
            W('Malphite Original SFX R OnCast.ogg', gain=0.92, crop_dur_ms=720),
            W('Malphite Original SFX R land.ogg', gain=1.00, delay_ms=260, crop_dur_ms=950),
        ),
        hp_hz=42, lp_hz=10000, fade_out_ms=105.0,
    ),
    'sig_mf_bullet_time': CueRecipe(
        1.22, -14.6,
        (
            W('Rapidfire Cannon passive SFX 2.ogg', gain=0.88, rate=1.08, crop_dur_ms=320),
            W('Rapidfire Cannon passive SFX 3.ogg', gain=0.84, rate=1.14, delay_ms=170, crop_dur_ms=320),
            W('Collector passive SFX 2.ogg', gain=0.90, rate=1.04, delay_ms=340, crop_dur_ms=360),
            W('Rapidfire Cannon passive SFX 2.ogg', gain=0.86, rate=1.16, delay_ms=520, crop_dur_ms=320),
            W('Rapidfire Cannon passive SFX 3.ogg', gain=0.88, rate=1.10, delay_ms=700, crop_dur_ms=420),
        ),
        hp_hz=85, lp_hz=11000, fade_out_ms=95.0,
    ),
    'sig_nasus_fury': CueRecipe(
        1.18, -14.2,
        (
            W('Nasus Original SFX R OnCast.ogg', gain=0.95, crop_dur_ms=960),
            W('Nasus Original SFX R OnBuffActivate.ogg', gain=0.82, delay_ms=140, crop_dur_ms=1000),
        ),
        hp_hz=45, lp_hz=10000, fade_out_ms=100.0,
    ),
    'sig_orianna_vortex': CueRecipe(
        1.08, -14.4,
        (
            W('Hwei Original SFX EE OnCast 0.ogg', gain=0.92, crop_dur_ms=780),
            W('Crown of the Shattered Queen passive SFX.ogg', gain=0.85, delay_ms=180, crop_dur_ms=860),
        ),
        hp_hz=65, lp_hz=11500, fade_out_ms=90.0,
    ),
    'sig_ornn_ram': CueRecipe(
        1.48, -14.0,
        (W('Ornn Original SFX R.ogg', gain=1.0, crop_dur_ms=1470),),
        hp_hz=45, lp_hz=10500, fade_out_ms=115.0,
    ),
    'sig_pyke_cross': CueRecipe(
        1.32, -14.0,
        (Y('yt_pyke_r', gain=1.0, crop_start_ms=0, crop_dur_ms=1320, trim_onset=True),),
        hp_hz=45, lp_hz=11500, fade_out_ms=105.0,
    ),
    'sig_renekton_dominus': CueRecipe(
        1.16, -14.2,
        (
            W('Renekton Original SFX R OnCast.ogg', gain=0.95, crop_dur_ms=960),
            W('Renekton Original SFX R OnBuffActivate.ogg', gain=0.80, delay_ms=140, crop_dur_ms=980),
        ),
        hp_hz=48, lp_hz=10500, fade_out_ms=95.0,
    ),
    'sig_riven_windslash': CueRecipe(
        0.86, -14.6,
        (
            W('Ironspike Whip active SFX.ogg', gain=0.95, crop_dur_ms=540),
            W('Galeforce active SFX 2.ogg', gain=0.85, delay_ms=140, crop_dur_ms=680),
        ),
        hp_hz=80, lp_hz=11500, fade_out_ms=80.0,
    ),
    'sig_thresh_hook': CueRecipe(
        0.96, -14.6,
        (Y('yt_thresh_q', gain=1.0, crop_start_ms=3050, crop_dur_ms=960, trim_onset=True),),
        hp_hz=75, lp_hz=11500, fade_out_ms=80.0,
    ),
    'sig_thresh_lantern': CueRecipe(
        0.82, -15.0,
        (
            W("Shurelya's Battlesong active SFX.ogg", gain=0.85, crop_dur_ms=680),
            W("Anathema's Chains passive SFX.ogg", gain=0.82, delay_ms=100, crop_dur_ms=680),
        ),
        hp_hz=90, lp_hz=12000, fade_out_ms=80.0,
    ),
    'sig_thresh_prison': CueRecipe(
        1.06, -14.4,
        (
            W('Mordekaiser Original SFX E Missile OnHit 0.ogg', gain=0.92, crop_dur_ms=820),
            W('Evenshroud passive SFX.ogg', gain=0.84, delay_ms=140, crop_dur_ms=880),
        ),
        hp_hz=55, lp_hz=10500, fade_out_ms=90.0,
    ),
    'sig_vayne_condemn': CueRecipe(
        0.64, -15.0,
        (
            W("Runaan's Hurricane passive SFX.ogg", gain=0.95, crop_dur_ms=420),
            W('Press the Attack SFX.ogg', gain=0.82, delay_ms=90, crop_dur_ms=520),
        ),
        hp_hz=95, lp_hz=11500, fade_out_ms=70.0,
    ),
    'sig_vayne_final_hour': CueRecipe(
        1.02, -14.6,
        (
            W("Youmuu's Ghostblade active SFX.ogg", gain=0.92, crop_dur_ms=820),
            W('Dark Harvest SFX.ogg', gain=0.78, delay_ms=140, crop_dur_ms=840),
        ),
        hp_hz=70, lp_hz=11000, fade_out_ms=90.0,
    ),
    'sig_vayne_silver': CueRecipe(
        0.48, -15.2,
        (W('Press the Attack SFX 2.ogg', gain=1.0, crop_dur_ms=475),),
        hp_hz=120, lp_hz=12000, fade_out_ms=60.0,
    ),
    'sig_vayne_wall': CueRecipe(
        0.68, -14.6,
        (
            W('Shield Bash SFX.ogg', gain=0.95, crop_dur_ms=520),
            W('Alistar Original SFX E stun buffactivate.ogg', gain=0.82, delay_ms=60, crop_dur_ms=580),
        ),
        hp_hz=60, lp_hz=10500, fade_out_ms=75.0,
    ),
    'sig_xerath_barrage': CueRecipe(
        1.16, -14.4,
        (
            W('Arcane Comet SFX 2.ogg', gain=0.95, crop_dur_ms=620),
            W("Luden's Tempest passive SFX 2.ogg", gain=0.88, delay_ms=340, crop_dur_ms=680),
        ),
        hp_hz=65, lp_hz=11500, fade_out_ms=95.0,
    ),
    'sig_yasuo_last_breath': CueRecipe(
        1.24, -14.0,
        (W('Yasuo Original SFX R KnockUpCombo hit land 0.ogg', gain=1.0, crop_dur_ms=1230),),
        hp_hz=55, lp_hz=11500, fade_out_ms=100.0,
    ),
    'sig_yasuo_tornado': CueRecipe(
        0.84, -14.8,
        (W('Yasuo Original SFX Q3 W missilelaunch 0.ogg', gain=1.0, crop_dur_ms=830),),
        hp_hz=80, lp_hz=11500, fade_out_ms=80.0,
    ),
    'sig_yasuo_wall': CueRecipe(
        0.78, -15.0,
        (W('Yasuo Original SFX W WindWallBuff missilecast 0 0.ogg', gain=1.0, crop_dur_ms=770),),
        hp_hz=80, lp_hz=11500, fade_out_ms=75.0,
    ),
    'sig_yone_fate': CueRecipe(
        1.26, -14.0,
        (
            W('Yone Original SFX R OnCast 0.ogg', gain=0.90, crop_dur_ms=760),
            W('Yone Original SFX R hit initial.ogg', gain=1.00, delay_ms=280, crop_dur_ms=940),
        ),
        hp_hz=55, lp_hz=11500, fade_out_ms=100.0,
    ),
    'sig_zed_cross': CueRecipe(
        0.78, -14.8,
        (
            W("Prowler's Claw active SFX.ogg", gain=0.95, crop_dur_ms=540),
            W('Duskblade of Draktharr passive SFX 2.ogg', gain=0.85, delay_ms=140, crop_dur_ms=620),
        ),
        hp_hz=80, lp_hz=11000, fade_out_ms=75.0,
    ),
    'sig_zed_detonate': CueRecipe(
        0.74, -14.2,
        (Y('yt_zed_clean', gain=1.0, crop_start_ms=5260, crop_dur_ms=740, trim_onset=True),),
        hp_hz=60, lp_hz=11500, fade_out_ms=75.0,
    ),
}


def ff(args: list[str], data: bytes | None = None, log: str = 'error') -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', log, '-y', *args],
        input=data,
        capture_output=True,
        check=True,
    )


def measure_loudness(inputs: list[str], data: bytes | None = None) -> dict[str, str]:
    stderr = ff([*inputs, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], data, 'info').stderr.decode()
    return json.loads(stderr[stderr.rindex('{'):stderr.rindex('}') + 1])


def safe_name(filename: str) -> str:
    return re.sub(r'[^A-Za-z0-9._-]+', '_', filename)


def needed_sources(cues: list[str]) -> tuple[list[str], list[str]]:
    wiki_files: set[str] = set()
    yt_keys: set[str] = set()
    for cue in cues:
        for layer in RECIPES[cue].layers:
            if layer.src.startswith('wiki:'):
                wiki_files.add(layer.src[5:])
            elif layer.src.startswith('yt:'):
                yt_keys.add(layer.src[3:])
            else:
                raise ValueError(f'Unknown layer source prefix: {layer.src}')
    return sorted(wiki_files), sorted(yt_keys)


def ensure_cache(cache_dir: Path, cues: list[str], workers: int) -> dict[str, Path]:
    wiki_dir = cache_dir / 'wiki'
    yt_dir = cache_dir / 'yt'
    wiki_dir.mkdir(parents=True, exist_ok=True)
    yt_dir.mkdir(parents=True, exist_ok=True)

    wiki_files, yt_keys = needed_sources(cues)
    resolved: dict[str, Path] = {}

    # 1. Resolve & download missing Wiki .ogg files in batches via MediaWiki imageinfo API
    missing_wiki: list[str] = []
    for fname in wiki_files:
        dst = wiki_dir / safe_name(fname)
        if dst.is_file() and dst.stat().st_size > 1000:
            resolved[f'wiki:{fname}'] = dst
        else:
            missing_wiki.append(fname)

    if missing_wiki:
        url_map: dict[str, str] = {}
        for i in range(0, len(missing_wiki), 40):
            batch = missing_wiki[i:i + 40]
            qs = urllib.parse.urlencode({
                'action': 'query',
                'titles': '|'.join(f'File:{f}' for f in batch),
                'prop': 'imageinfo',
                'iiprop': 'url',
                'format': 'json',
            })
            raw = subprocess.check_output(
                ['curl', '-sL', '--max-time', '25', '-A', 'Mozilla/5.0', f'{WIKI_API}?{qs}']
            )
            payload = json.loads(raw.decode())
            norm = {n['to']: n['from'] for n in payload.get('query', {}).get('normalized', [])}
            for page in payload['query']['pages'].values():
                title = page['title']
                orig = norm.get(title, title).removeprefix('File:')
                info = page.get('imageinfo', [{}])[0]
                if info.get('url'):
                    url_map[orig] = info['url']
        still_missing = [f for f in missing_wiki if f not in url_map]
        if still_missing:
            raise RuntimeError(f'Wiki audio files not found: {still_missing}')

        def dl_wiki(fname: str) -> tuple[str, Path]:
            dst = wiki_dir / safe_name(fname)
            tmp = dst.with_suffix(dst.suffix + '.tmp')
            subprocess.check_call(
                ['curl', '-sL', '--max-time', '25', '-A', 'Mozilla/5.0', '-o', str(tmp), url_map[fname]]
            )
            if tmp.stat().st_size < 1000:
                raise RuntimeError(f'Downloaded Wiki file too small: {fname}')
            shutil.move(tmp, dst)
            return fname, dst

        with ThreadPoolExecutor(max_workers=workers) as pool:
            for fname, dst in pool.map(dl_wiki, missing_wiki):
                resolved[f'wiki:{fname}'] = dst

    # 2. Download missing verified YouTube client clips via yt-dlp
    for key in yt_keys:
        dst = yt_dir / f'{key}.mp3'
        if not (dst.is_file() and dst.stat().st_size > 2000):
            vid = YT_SOURCES[key]
            subprocess.run(
                [
                    'yt-dlp', '--ignore-config', '--no-playlist',
                    '-x', '--audio-format', 'mp3',
                    '-o', str(yt_dir / f'{key}.%(ext)s'),
                    f'https://www.youtube.com/watch?v={vid}',
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        resolved[f'yt:{key}'] = dst

    return resolved


def decode_mono(path: Path) -> np.ndarray:
    raw = ff(['-i', str(path), '-ar', str(SR), '-ac', '1', '-f', 'f32le', '-']).stdout
    return np.frombuffer(raw, dtype='<f4').copy()


def resample_linear(samples: np.ndarray, rate: float) -> np.ndarray:
    if abs(rate - 1.0) < 1e-4 or len(samples) < 4:
        return samples
    out_len = max(16, int(round(len(samples) / rate)))
    x = np.linspace(0.0, len(samples) - 1, out_len, dtype=np.float64)
    return np.interp(x, np.arange(len(samples), dtype=np.float64), samples).astype(np.float32)


def trim_leading_silence(samples: np.ndarray, threshold_ratio: float = 0.06, preroll_ms: float = 6.0) -> np.ndarray:
    peak = float(np.max(np.abs(samples))) if len(samples) else 0.0
    if peak < 1e-6:
        return samples
    hits = np.flatnonzero(np.abs(samples) >= peak * threshold_ratio)
    if len(hits) == 0:
        return samples
    start = max(0, int(hits[0]) - int(round(preroll_ms * SR / 1000.0)))
    return samples[start:]


def render_layer(layer: Layer, path: Path) -> np.ndarray:
    pcm = decode_mono(path)
    if layer.crop_start_ms > 0.0:
        s0 = min(len(pcm), int(round(layer.crop_start_ms * SR / 1000.0)))
        pcm = pcm[s0:]
    if layer.trim_onset:
        pcm = trim_leading_silence(pcm)
    if layer.crop_dur_ms is not None:
        max_len = int(round(layer.crop_dur_ms * SR / 1000.0))
        pcm = pcm[:max_len]
    pcm = resample_linear(pcm, layer.rate)
    peak = float(np.max(np.abs(pcm))) if len(pcm) else 0.0
    if peak > 1e-6:
        pcm = pcm / peak
    # Smooth end edge of individual layer before mixing
    tail = min(len(pcm) // 4, int(round(0.020 * SR)))
    if tail > 4:
        pcm = pcm.copy()
        pcm[-tail:] *= np.linspace(1.0, 0.0, tail, dtype=np.float32)
    return pcm * np.float32(layer.gain)


def master_cue(name: str, recipe: CueRecipe, bank: dict[str, Path]) -> tuple[str, float, float]:
    total = int(round(recipe.duration_s * SR))
    mix = np.zeros(total, dtype=np.float32)

    for layer in recipe.layers:
        seg = render_layer(layer, bank[layer.src])
        offset = int(round(layer.delay_ms * SR / 1000.0))
        if offset >= total or len(seg) == 0:
            continue
        end = min(total, offset + len(seg))
        mix[offset:end] += seg[:end - offset]

    # Gentle cosine fade-in & fade-out
    fi = min(total // 6, int(round(recipe.fade_in_ms * SR / 1000.0)))
    if fi > 2:
        mix[:fi] *= (0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, fi, dtype=np.float32)))
    fo = min(total // 2, int(round(recipe.fade_out_ms * SR / 1000.0)))
    if fo > 4:
        mix[-fo:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, fo, dtype=np.float32)))

    # Clean studio EQ: highpass removes sub mud, gentle lowpass avoids harsh hiss
    eq_chain = f'highpass=f={recipe.hp_hz},lowpass=f={recipe.lp_hz}'
    raw = ff(
        ['-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-af', eq_chain, '-f', 'f32le', '-'],
        mix.astype('<f4').tobytes(),
    ).stdout
    filtered = np.frombuffer(raw, dtype='<f4').copy()
    peak = float(np.max(np.abs(filtered))) if len(filtered) else 0.0
    if peak < 1e-6:
        raise ValueError(f'{name}: silent rendered mix')
    filtered /= peak
    raw_norm = filtered.astype('<f4').tobytes()

    inputs = ['-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-']
    initial_lufs = float(measure_loudness(inputs, raw_norm)['input_i'])
    gain = recipe.target_lufs - initial_lufs + 0.35

    out_path = SFX_DIR / f'{name}.mp3'
    out_path.parent.mkdir(parents=True, exist_ok=True)

    encoded_lufs = initial_lufs
    for _ in range(12):
        chain = f'volume={gain:.3f}dB,alimiter=limit=0.89:level=0:attack=2:release=45:latency=1'
        ff(
            [
                *inputs, '-af', chain, '-map_metadata', '-1',
                '-metadata', 'artist=Riot Games (League of Legends SFX)',
                '-metadata', f'title={name}',
                '-ar', str(SR), '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k', str(out_path),
            ],
            raw_norm,
        )
        encoded_lufs = float(measure_loudness(['-i', str(out_path)])['input_i'])
        err = recipe.target_lufs - encoded_lufs
        if abs(err) <= 0.25:
            return name, recipe.duration_s, encoded_lufs
        gain += 1.25 * err
    raise ValueError(f'{name}: loudness {encoded_lufs:.2f} LUFS did not converge to {recipe.target_lufs:.2f} LUFS')


def inspect_mp3(path: Path) -> dict[str, float | int | str]:
    stream = json.loads(
        subprocess.check_output(
            ['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_streams', '-of', 'json', str(path)]
        )
    )['streams'][0]
    duration = float(stream['duration'])
    rms_log = ff(['-i', str(path), '-af', 'astats=metadata=0:reset=0', '-f', 'null', '-'], log='info').stderr.decode()
    rms = float(re.findall(r'RMS level dB: (\S+)', rms_log)[-1])
    lufs = float(measure_loudness(['-i', str(path)])['input_i'])
    pcm_raw = ff(['-i', str(path), '-ar', str(SR), '-ac', '1', '-f', 'f32le', '-']).stdout
    pcm = np.frombuffer(pcm_raw, dtype='<f4')
    peak = float(np.max(np.abs(pcm))) if len(pcm) else 0.0
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    return {
        'name': path.stem,
        'codec': stream['codec_name'],
        'sr': int(stream['sample_rate']),
        'ch': int(stream['channels']),
        'br': int(stream['bit_rate']),
        'dur': duration,
        'rms': rms,
        'lufs': lufs,
        'peak': peak,
        'bytes': path.stat().st_size,
        'sha256': digest,
    }


def verify_all(workers: int = 8) -> None:
    expected = {SFX_DIR / f'{name}.mp3' for name in RECIPES}
    actual = set(SFX_DIR.glob('*.mp3'))
    if actual != expected:
        raise ValueError(
            f'SFX inventory mismatch: missing={sorted(expected - actual)}, unexpected={sorted(actual - expected)}'
        )

    digests: set[str] = set()
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(inspect_mp3, p): p for p in sorted(expected)}
        results = [fut.result() for fut in as_completed(futures)]

    for item in sorted(results, key=lambda r: str(r['name'])):
        name = str(item['name'])
        dur = float(item['dur'])
        lufs = float(item['lufs'])
        peak = float(item['peak'])
        target = RECIPES[name].target_lufs
        if (
            item['codec'] != 'mp3'
            or item['sr'] != SR
            or item['ch'] != 1
            or item['br'] != 128000
            or not (0.24 <= dur <= 1.79)
            or not math.isfinite(float(item['rms']))
            or float(item['rms']) < -55.0
            or not math.isfinite(lufs)
            or abs(lufs - target) > 0.65
            or peak >= 0.995
            or int(item['bytes']) <= 2000
        ):
            raise ValueError(f'Failed QA gate for {name} (target {target} LUFS): {item}')
        digests.add(str(item['sha256']))

    if len(digests) != len(RECIPES):
        raise ValueError(f'Duplicate MP3 hashes detected: {len(digests)} unique out of {len(RECIPES)}')
    print(f'Verified {len(RECIPES)} official League of Legends SFX MP3s (44.1 kHz mono 128 kbps, 0 clipping, 100% unique).')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache-dir', type=Path, default=DEFAULT_CACHE)
    parser.add_argument('--verify', action='store_true', help='Verify shipped SFX MP3s without rebuilding')
    parser.add_argument('--workers', type=int, default=8)
    parser.add_argument('cues', nargs='*', help='Optional subset of cue names to rebuild')
    args = parser.parse_args()

    if not args.verify:
        selected = args.cues or list(RECIPES.keys())
        unknown = [c for c in selected if c not in RECIPES]
        if unknown:
            parser.error(f'Unknown SFX cues: {unknown}')
        bank = ensure_cache(args.cache_dir, selected, args.workers)
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = {pool.submit(master_cue, name, RECIPES[name], bank): name for name in selected}
            for fut in as_completed(futs):
                cue_name, dur, lufs = fut.result()
                print(f'Mastered sfx/{cue_name}.mp3 ({dur:.2f}s, {lufs:.2f} LUFS)')

    if not args.cues:
        verify_all(args.workers)


if __name__ == '__main__':
    main()
