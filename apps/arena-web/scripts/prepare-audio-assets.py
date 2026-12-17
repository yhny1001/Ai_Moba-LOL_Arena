#!/usr/bin/env python3
"""Rebuild the pack with Python 3, NumPy, ONNX Runtime (CPU) and FFmpeg/ffprobe.

--voices-only rebuilds the announcer bank, or checks just that bank with --verify.
--music-only rebuilds the four Summoner's Rift map loops. A cold music cache needs
current yt-dlp with its EJS component and Node. --source-cache keeps the source
recordings outside the repository for subsequent offline builds. The classic
takes come from Riot's English VOBank. Five custom lines use the Piper Lessac voice.
--verify measures the shipped MP3s without ONNX Runtime or network access.
"""
import argparse
import hashlib
import json
import math
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.request import Request, urlopen

import numpy as np

ROOT = Path(__file__).resolve().parents[1] / 'public/assets/audio'
RIFT_SCORE_ID = 'iy6YDd5iHB4'  # Updated Summoner's Rift - Complete Soundtrack, League Of Music
# Source pre-roll (s), sixteen four-beat bars (s), two-beat overlap (s), target LUFS, source movement.
# The score changes from the 64 BPM opening to the 68 BPM mid-game ostinato at 6:57.
# The 71 BPM late movement starts at 12:21. Its opening brass and later battle climax use separate phrases.
RIFT_LOOPS = {
    'bgm_calm': (39.375, 60, 1.875, -18.5, 'Early Game'),
    'bgm_mid': (427.04, 64 * 60 / 68, 2 * 60 / 68, -17.8, 'Mid Game'),
    'bgm_late': (770.805, 64 * 60 / 71, 2 * 60 / 71, -17.2, 'Late Game'),
    'bgm_fight': (961.80, 64 * 60 / 71, 2 * 60 / 71, -16.0, 'Late Game'),
}
CLASSIC = 'https://files.spectralcoding.com/files/misc/lolwavs/VOBank_en_US/'
PIPER = ('https://huggingface.co/rhasspy/piper-voices/resolve/'
         '7d1912925c997866f80a3948d2122926c87a6058/en/en_US/lessac/high/')
SR = 44100
TAU = 2 * math.pi
CLASSIC_SOURCES = {
    'welcome': ('0135_female1_OnWelcomeSummonersRif.wav', 'd7ce15b94e9b8aba4309d32e24096da4f5c1965133642631f024dc3bca0b035d'),
    'champion_slain': ('0034_female1_OnChampionKillHeroHer.wav', '27a3a0ca096db593a0425fa22892a02592924de3b763922df97b771da32a85be'),
    'killing_spree': ('0079_female1_OnKillingSpreeSet1You.wav', '52d0adf505a8e96b0513735c30731c1b52cb4a2f97789aa3b97a924a52830a56'),
    'rampage': ('0084_female1_OnKillingSpreeSet2You.wav', '4f9fa7354a9da69477dff881283376abb2e93976cbc44f3fb334087f8f98a5ab'),
    'unstoppable': ('0090_female1_OnKillingSpreeSet3You.wav', '28a3336ccaf58edfafdb6f656e25b4eccf375bac707f5e565afe5096d4baad02'),
    'dominating': ('0093_female1_OnKillingSpreeSet4You.wav', 'bf4314b53784ec000b83b042f582983e6b24cfeee2b1d9cc5a407ad9e944a207'),
    'godlike': ('0098_female1_OnKillingSpreeSet5You.wav', 'f3c2c6b64223c5c0d5e60c398079785391e72d3d6843ab41551d8507eed0a1b6'),
    'legendary': ('0104_female1_OnKillingSpreeSet6You.wav', 'a4442dd9d3fddd2a15d09d996cbf271740c8d8618d9fdf551c5effc1b37711d0'),
    'first_blood': ('0072_female1_OnFirstBlood_1.wav', '756a8c7acb35f50a6a1931b1921c781ef49ad2ca5399756b1894129513ff5f01'),
    'double_kill': ('0026_female1_OnChampionDoubleKillY.wav', '9c59cf2004323050d220ae828053f30d7bb74c0f87afec52801b881c8376b7e9'),
    'triple_kill': ('0056_female1_OnChampionTripleKillY.wav', 'b57458b63f31369d9f77ab349d22a46c63f7bfdd951d91fb658b6f3232ceef4a'),
    'quadra_kill': ('0052_female1_OnChampionQuadraKillY.wav', '3bd5dee54bf3650228ce9717e30e36b45ac5c4cbf50f51e44fe0ef15fa8c8e36'),
    'penta_kill': ('0049_female1_OnChampionPentaKillYo.wav', '9f180c1b29aae9c80fa0d89800e5d9232ce490000115da8180a49a602cedc243'),
    'shutdown': ('0074_female1_OnKilledUnitOnKilling.wav', '07e666db62b307b73b3e8a1fd699cc7d7887fccf552d361c807f19a358b503e2'),
    'ace': ('0022_female1_OnAce_1.wav', 'd6b6e60937c8c33485bd599c9db7cbed29c7c6b8a51a2b38d25d4d8d689be865'),
    'victory': ('0134_female1_OnVictory_1.wav', 'f3c618be6ff5691d0273d10d05f5007243382679ee97de5ee822767246ee2acd'),
    'a_turret': ('0131_female1_OnTurretDieEnemyTeam_.wav', '1ee088fc7a98a99c082914d658842b25520c6656bd38d3d2b898843533b49ab8'),
    'an_ally': ('0029_female1_OnChampionKillHeroHer.wav', '341a122a2dfc95005e4d95ea5a3f177450b8c0ccedf5065eb323ccc4622b36de'),
    'blue_turret': ('0265_OnTurretDieblue.female1_spect.wav', '80da8c74daf9d53aacd4971e5db382f6b9a42ccd662afc0d6e68b5dae23ed9b4'),
    'your_inhibitor': ('0063_female1_OnDampenerDieYourTeam.wav', '8b8befe396b8e8d8a648c460e7ca22f8f50028fcbe27926d4bede67f072dc4db'),
    'blue_dragon': ('0253_OnKillDragonblue.female1_spec.wav', 'd97f247a61c00e0cffef8326d313e19b993d025220e4af1832813d90df1e1e9a'),
    'red_baron': ('0258_OnKillWormred.female1_spectat.wav', 'd4bfa5768ea57762e4c965b356248720671fa1576c361c566416e14eaace17c5'),
}
REFERENCE_TAKES = ('first_blood', 'double_kill', 'triple_kill', 'quadra_kill', 'penta_kill', 'shutdown', 'ace', 'victory')
FULL_TAKES = (*REFERENCE_TAKES, 'welcome', 'champion_slain', 'killing_spree', 'rampage',
              'unstoppable', 'dominating', 'godlike', 'legendary')
# Word boundaries in the pinned WAVs (seconds). Both sides hear the same neutral call.
CLASSIC_EDITS = {
    'first_tower': (('first_blood', 0, .824), ('blue_turret', .578, None)),
    'tower': (('a_turret', 1.590, 1.687), ('blue_turret', .578, None)),
    'inhibitor': (('an_ally', 0, .212), ('your_inhibitor', .369, None)),
    'dragon': (('blue_dragon', 1.172, 1.98), ('an_ally', .853, None)),
    'baron': (('red_baron', 1.147, 2.10), ('an_ally', .853, None)),
}
# Fixed English-US phonemes and duration scales keep objective names and stress reproducible.
STUDIO_LINES = {
    'herald': ('ðə ɹˈɪft hˈɛɹəld hæz bɪn slˈeɪn!', 1.04),  # The Rift Herald has been slain!
    'elder': ('ði ˈɛldɚ dɹˈæɡən hæz bɪn slˈeɪn!', 1.04),  # The Elder Dragon has been slain!
    'steal': ('əbdʒˈɛktɪv stˈoʊlən!', 1.05),  # Objective stolen!
    'soul': ('ðə dɹˈæɡən sˈoʊl hæz bɪn klˈeɪmd!', 1.04),  # The dragon soul has been claimed!
    'rift_shift': ('ðə ɹˈɪft tɹænsfˈɔːɹmz!', 1.08),  # The Rift transforms!
}
# Time, pitched body (start/end Hz), noisy attack band, and the ringing partials.
FOLEY = {
    'aa_melee': (.45, 230, 82, 2400, (760, 1187)), 'aa_ranged': (.43, 790, 205, 4200, (1420,)),
    'skill_cast': (.58, 285, 890, 1820, (740, 1110)), 'skill_hit': (.52, 310, 87, 3000, (539, 878)),
    'crit_impact': (.71, 245, 56, 3750, (867, 1311, 1927)),
    'ult_cast': (1.45, 59, 345, 1250, (147, 221, 441)), 'ult_impact': (1.58, 172, 38, 1900, (124, 201)),
    'stun_proc': (.74, 405, 205, 2800, (990, 1410)), 'shield_proc': (.94, 210, 342, 1270, (527, 806, 1184)),
    'heal_proc': (1.06, 295, 551, 2150, (659, 831, 988)),
    'summoner_flash': (.47, 2490, 314, 5400, (1260, 2100)), 'summoner_smite': (.83, 478, 55, 2650, (195, 344)),
    'summoner_ignite': (.98, 125, 272, 2100, (456, 703)), 'summoner_teleport': (1.42, 190, 870, 2800, (332, 497, 747)),
    'summoner_barrier': (1.02, 169, 286, 960, (351, 558, 829)), 'summoner_cleanse': (.99, 830, 1410, 4600, (1319, 1661, 1976)),
    'summoner_exhaust': (1.08, 480, 65, 1150, (249, 306)), 'turret_lock': (.54, 683, 686, 1830, (1025,)),
    'turret_shot': (.83, 312, 63, 2220, (203, 398)), 'turret_fall': (1.64, 110, 38, 1450, (163, 254, 428)),
    'kill_drop': (1.25, 135, 39, 1530, (108, 164)), 'gold_coin': (.65, 1560, 1360, 4900, (1841, 2633, 3260)),
    'contract_ping': (.72, 710, 720, 2700, (1070, 1430)), 'nexus_explode': (1.77, 186, 35, 2560, (184, 309, 582)),
}


def ff(args, data=None, log='error'):
    return subprocess.run(['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', log, '-y', *args],
                          input=data, capture_output=True, check=True)


def fetch(folder, base, name, digest=None):
    path = folder / name
    if not path.exists():
        with urlopen(Request(base + name, headers={'User-Agent': 'Mozilla/5.0'}), timeout=60) as response:
            path.write_bytes(response.read())
    if digest and hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f'SHA-256 mismatch for {name}')
    return path


def pcm(path, channels, filters='anull', *, start=None, duration=None):
    seek = [] if start is None else ['-ss', str(start)]
    limit = [] if duration is None else ['-t', str(duration)]
    raw = ff([*seek, '-i', str(path), *limit, '-af', filters, '-ar', str(SR),
              '-ac', str(channels), '-f', 'f32le', '-']).stdout
    return np.frombuffer(raw, dtype='<f4').reshape(-1, channels)


def loudness(inputs, data=None):
    log = ff([*inputs, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], data, 'info').stderr.decode()
    return json.loads(log[log.rindex('{'):log.rindex('}') + 1])


def master(name, samples, target, artist, title=None):
    samples = samples.reshape(len(samples), -1)
    channels = samples.shape[1]
    raw = samples.astype('<f4').tobytes()
    inputs = ['-f', 'f32le', '-ar', str(SR), '-ac', str(channels), '-i', '-']
    measured = loudness(inputs, raw)
    # A fixed gain preserves the loop boundary and the original musical dynamics.
    # Limit only peaks that would exceed the MP3 headroom at the requested LUFS.
    gain = target - float(measured['input_i']) + .42  # compensate the CBR encoder's output scaling
    path = ROOT / (name + '.mp3')
    path.parent.mkdir(parents=True, exist_ok=True)
    # Measure the decoded result. A sharp transient can hold the limiter through much
    # of the 400 ms loudness block, so a single gain correction can undershoot.
    for _ in range(8):
        chain = f'volume={gain:.3f}dB,alimiter=limit=0.89:level=0:attack=2:release=45:latency=1'
        ff([*inputs, '-af', chain, '-map_metadata', '-1', '-metadata', 'artist=' + artist,
            '-metadata', 'title=' + (title or path.stem), '-ar', str(SR), '-c:a', 'libmp3lame', '-b:a', '128k', str(path)], raw)
        error = target - float(loudness(['-i', str(path)])['input_i'])
        if abs(error) <= .30:
            return
        gain += 1.3*error
    raise ValueError(f'{name}: encoded loudness remains {target-error:.2f} LUFS (target {target})')


def loop(samples, length, overlap):
    """FFmpeg crossfades the tail into the material immediately preceding frame zero."""
    body = samples[:length + overlap].astype('<f4')
    channels = body.shape[1]
    graph = (f'[0:a]asplit[a][b];[a]atrim=start_sample={overlap}:end_sample={length + overlap},asetpts=PTS-STARTPTS[x];'
             f'[b]atrim=end_sample={overlap},asetpts=PTS-STARTPTS[y];[x][y]acrossfade=ns={overlap}:c1=qsin:c2=qsin')
    result = ff(['-f', 'f32le', '-ar', str(SR), '-ac', str(channels), '-i', '-', '-filter_complex', graph,
                 '-f', 'f32le', '-'], body.tobytes()).stdout
    return np.frombuffer(result, dtype='<f4').reshape(-1, channels)


def music(folder):
    source = folder / (RIFT_SCORE_ID + '.webm')
    if not source.is_file():
        subprocess.run(['yt-dlp', '--ignore-config', '--no-playlist', '--js-runtimes', 'node',
                        '--cache-dir', str(folder / 'yt-cache'), '-f', '251', '-o', str(source),
                        'https://www.youtube.com/watch?v=' + RIFT_SCORE_ID], check=True)
    for name, (start, seconds, fade, target, movement) in RIFT_LOOPS.items():
        length, overlap = round(seconds * SR), round(fade * SR)
        phrase = pcm(source, 2, start=start, duration=(length + overlap) / SR)
        if len(phrase) != length + overlap:
            raise ValueError(f'Incomplete soundtrack phrase at {start}s: {source}')
        title = "Summoner's Rift - " + movement
        master('bgm/' + name, loop(phrase, length, overlap), target, 'Riot Games', title)


def noise(rng, length, center, width):
    # A band-limited noise source with a log-frequency Gaussian envelope.
    bins = np.maximum(1, np.fft.rfftfreq(length, 1 / SR))
    shape = np.exp(-.5 * (np.log(bins / center) / width) ** 2)
    signal = np.fft.irfft(np.fft.rfft(rng.standard_normal(length)) * shape, n=length)
    return signal / max(.001, signal.std())


def cue_rng(name):
    seed = int.from_bytes(hashlib.sha256(name.encode()).digest()[:4], 'big')
    return np.random.default_rng(seed)


def scatter(track, rng, count, window, band, decay, level):
    """Scatter short band-limited impacts with independent color, weight and decay."""
    for onset in rng.uniform(*window, count):
        tau = rng.uniform(*decay)
        start = round(onset * SR)
        size = min(len(track) - start, round(6 * tau * SR))
        t = np.arange(size) / SR
        grain = noise(rng, size, rng.uniform(*band), .55)
        envelope = np.minimum(1, t / .0015) * np.exp(-t / tau)
        track[start:start + size] += level * rng.uniform(.35, 1) * grain * envelope


ELEMENT_SECONDS = {'rift_infernal': 26, 'rift_ocean': 27, 'rift_mountain': 28, 'rift_cloud': 24, 'rift_hextech': 24, 'rift_chemtech': 26}


def elemental_ambience(name, seconds):
    rng = cue_rng(name)
    length, overlap = seconds * SR, 2 * SR
    t = np.arange(length + overlap) / SR
    # Low frequencies sit in the middle. The weather and reflections move across that bed.
    rumble_hz = {'rift_infernal': 77, 'rift_ocean': 325, 'rift_mountain': 112, 'rift_cloud': 860, 'rift_hextech': 190, 'rift_chemtech': 92}[name]
    shared = noise(rng, len(t), rumble_hz, .59)
    channels = []
    for side in range(2):
        gust = .64 + .21*np.sin(.55*t + .32*side) + .14*np.sin(1.04*t + 1.3 + .44*side)
        if name == 'rift_infernal':
            bed = (.67 + .19*gust)*shared + .29*gust*noise(rng, len(t), 320, .86)
            bed += .27*np.sin(TAU*47*t + .55*np.sin(.75*t))
            scatter(bed, rng, 126, (0, t[-1]), (1700, 5100), (.003, .023), .72)
        elif name == 'rift_ocean':
            bed = .5*gust*shared + (.51 + .24*gust)*noise(rng, len(t), 2420, .83)
            stream = np.sin(TAU*580*t + 2.2*np.sin(TAU*58*t) + 8*np.sin(3*t + side))
            bed += .13*gust*stream
            scatter(bed, rng, 268, (0, t[-1]), (1100, 6500), (.006, .027), .67)
        elif name == 'rift_hextech':
            pulse = (.5 + .5*np.cos(TAU*t/3 + .2*side))**3
            bed = .32*shared + (.13 + .21*pulse)*np.sin(TAU*147*t + .6*np.sin(TAU*294*t))
            bed += .12*pulse*np.sin(TAU*735*t + .3*side)
            scatter(bed, rng, 75, (0, t[-1]), (2200, 5000), (.003, .014), .36)
        elif name == 'rift_chemtech':
            bed = .56*shared + .38*gust*noise(rng, len(t), 1400, .54)
            bubbles = (.5 + .5*np.sin(TAU*1.8*t + 2*np.sin(TAU*.3*t + side)))**8
            bed += .32*bubbles*np.sin(TAU*83*t + 4*np.sin(TAU*6*t))
        elif name == 'rift_mountain':
            bed = .53*shared + gust*noise(rng, len(t), 445, .54)
            bed += (.26 + .13*gust)*np.sin(TAU*73*t) + .17*gust*np.sin(TAU*109.5*t + .23*side)
            bed += .18*gust**2*noise(rng, len(t), 1040, .28)
        else:
            bed = gust*(.59*shared + .59*noise(rng, len(t), 2090, .66))
            for onset in (2.1, 8.7, 15.3, 20.8):
                age = np.maximum(0, t - onset - .12*side)
                hz = rng.choice((1046.5, 1318.5, 1568.0))
                ring = np.sin(TAU*hz*age) + .35*np.sin(TAU*2.71*hz*age)
                bed += .19*ring*np.minimum(1, age/.08)*np.exp(-1.65*age)
        channels.append(bed)
    master('ambience/' + name, loop(np.column_stack(channels), length, overlap), -24, 'AI MOBA Arena')


def ambience():
    rng = np.random.default_rng(1453)
    length, overlap = 29 * SR, 2 * SR
    t = np.arange(length + overlap) / SR
    for river in (False, True):
        channels = []
        shared = noise(rng, len(t), 1050 if river else 300, .8)
        for side in range(2):
            gust = .64 + .13 * np.sin(.61 * t + side * .3) + .11 * np.sin(.93 * t + 1) + .09 * np.sin(1.49 * t)
            bed = gust * (.53 * shared + .47 * noise(rng, len(t), 1710 if river else 640, .78))
            if river:
                for start in rng.uniform(0, t[-1] - .16, 145):
                    b = np.arange(round(.16 * SR)) / SR
                    f = rng.uniform(840, 1960)
                    idx = round(start * SR)
                    bed[idx:idx + len(b)] += .45 * np.sin(TAU * f * (b + 1.9 * b*b)) * np.exp(-39*b) * np.minimum(1,b/.009)
            channels.append(bed)
        name = 'rift_river' if river else 'rift_wind'
        master('ambience/' + name, loop(np.stack(channels, axis=1), length, overlap), -24, 'AI MOBA Arena')
    for name, seconds in ELEMENT_SECONDS.items():
        elemental_ambience(name, seconds)


def contact_layers(name, rng, t, band, partials):
    """Dry, close-miked layers; mono keeps the runtime viewport panner authoritative."""
    def transient(onset, decay, attack=.001):
        age = np.maximum(0, t - onset)
        return np.minimum(1, age/attack) * np.exp(-age/decay)

    charge = name in ('skill_cast', 'ult_cast', 'summoner_teleport')
    contact = noise(rng, len(t), band*1.5, .44) * transient(.11 if charge else .006, .018)
    if name == 'aa_melee':
        contact += 1.1*noise(rng, len(t), 2950, .42)*transient(0, .036, .008)
        contact += 1.6*noise(rng, len(t), 4100, .65)*transient(.054, .007)
        for hz in (1480, 2311, 3870):
            contact += .36*np.sin(TAU*hz*(t-.054))*transient(.054, .059)
    elif name == 'aa_ranged':
        phase = TAU*(412*t + 1.4*(1-np.exp(-80*t)))
        for harmonic in (1, 3, 5, 7):
            contact += 1.2*np.sin(harmonic*phase)*transient(.011, .12/harmonic)/harmonic
        contact += 1.3*noise(rng, len(t), 5400, .53)*transient(.031, .018)
    elif name in ('summoner_smite', 'ult_impact'):
        heavy = name == 'ult_impact'
        age = np.maximum(0, t-.045)
        phase = TAU*((36 if heavy else 49)*age + 5.8*(1-np.exp(-19*age)))
        contact += 1.6*np.sin(phase)*transient(.045, .47 if heavy else .22)
        scatter(contact, rng, 23 if heavy else 13, (.008, .35), (2100, 6900), (.002, .018), 1.45)
    elif name == 'summoner_ignite':
        roar = noise(rng, len(t), 410, .97)
        contact += 1.35*roar*transient(.012, .48, .07)*(.68 + .32*np.sin(TAU*(9*t+4*t*t)))
        scatter(contact, rng, 38, (.015, .91), (1400, 6200), (.003, .023), 1.35)
    elif name in ('heal_proc', 'summoner_cleanse', 'summoner_barrier'):
        for i, hz in enumerate(partials):
            onset = .021 + i*.061
            phase = TAU*hz*(t-onset)
            ring = np.sin(phase) + .32*np.sin(2.006*phase) + .22*np.sin(2.76*phase)
            contact += .92*ring*transient(onset, .27 + .04*i, .007)
    elif name in ('turret_fall', 'nexus_explode'):
        for i, onset in enumerate((.04, .17, .39, .64, .93)):
            age = np.maximum(0, t-onset)
            thud = np.sin(TAU*((87-9*i)*age + 1.4*(1-np.exp(-34*age))))
            contact += (1.35-.17*i)*thud*transient(onset, .14)
        scatter(contact, rng, 42, (.06, t[-1]-.07), (420, 3600), (.009, .054), 1.3)
    else:
        # Secondary contacts give even small UI, spell and projectile hits a distinct release.
        onset = rng.uniform(.045, .105) if not charge else t[-1]*.58
        contact += .59*noise(rng, len(t), band*.71, .54)*transient(onset, .054, .006)
    return contact


def foley():
    for name, (duration, lo, hi, band, partials) in FOLEY.items():
        rng = cue_rng(name)
        t = np.arange(round(duration * SR)) / SR
        charge = name in ('ult_cast', 'summoner_teleport', 'skill_cast')
        shatter = name in ('nexus_explode', 'turret_fall', 'crit_impact')
        bright = name in ('heal_proc', 'summoner_cleanse', 'gold_coin', 'contract_ping', 'turret_lock')
        progress = t / duration
        env = np.minimum(1, t / (.16 if charge else .005)) * (1 - progress) ** (1.0 if charge else 1.65)
        freq = lo * (hi / lo) ** (progress if charge else (1 - np.exp(-5 * progress)))
        phase = TAU * np.cumsum(freq) / SR
        body = (.38 if bright else .7) * np.sin(phase + .5 * np.sin(2.01 * phase))
        body += .25 * np.sin(2 * phase) + .15 * np.sin(3.03 * phase)
        air = noise(rng, len(t), band, .64) * (.30 if charge else .60 * np.exp(-5.8 * progress))
        if name in ('summoner_ignite', 'stun_proc', 'summoner_exhaust'):
            air *= .3 + 1.5 * np.sin(TAU * (11*t + 4*t*t)) ** 4
        if shatter:
            for onset in (.034, .077, .17, .29):
                air += .45 * noise(rng, len(t), band * .65, .77) * np.exp(-np.maximum(t-onset, 0)*22) * (t >= onset)
        if name == 'turret_lock':
            env *= .14 + .86 * (np.cos(TAU * 5.8 * t) > -.27)
        for i, hz in enumerate(partials):
            age = np.maximum(0, t - (.047 if bright else .019) * i)
            body += (.56 if bright else .23) * np.sin(TAU * hz * age) * np.exp(-age * (4 + i) / duration)
        layers = contact_layers(name, rng, t, band, partials)
        signal = np.tanh(.85*(air + body))*env + .72*np.tanh(layers)
        signal *= np.minimum(1, (duration-t)/.023)
        master('sfx/' + name, signal, -12, 'AI MOBA Arena')


def hall(dry, wet):
    rng = np.random.default_rng(873)
    tail = round(1.25 * SR)
    age = np.arange(tail) / SR
    stereo = []
    for side in range(2):
        # Stone reflections arrive early. The diffuse treble dies before the low vault resonance.
        ir = noise(rng, tail, 730, .75)*np.exp(-age*5.8) + .63*noise(rng, tail, 2950, .62)*np.exp(-age*9.6)
        ir *= np.clip((age-.029)/.055, 0, 1)
        ir *= wet / np.sqrt(np.sum(ir * ir))
        for delay, amplitude in ((.031, .52), (.053, .42), (.081, .27), (.113, .17)):
            ir[round((delay + .007*side)*SR)] += wet*amplitude
        ir[0] = 1
        size = 1 << (len(dry) + tail - 1).bit_length()
        stereo.append(np.fft.irfft(np.fft.rfft(dry,size) * np.fft.rfft(ir,size), size)[:len(dry)+tail-1])
    return np.stack(stereo, axis=1)


def filter_mono(samples, filters, rate=SR):
    raw = ff(['-f', 'f32le', '-ar', str(rate), '-ac', '1', '-i', '-', '-af', filters,
              '-ar', str(SR), '-f', 'f32le', '-'], samples.astype('<f4').tobytes()).stdout
    return np.frombuffer(raw, dtype='<f4')


def studio_voices(folder):
    import onnxruntime as ort

    model = 'en_US-lessac-high.onnx'
    path = fetch(folder, PIPER, model, '4cabf7c3a638017137f34a1516522032d4fe3f38228a843cc9b764ddcbcd9e09')
    config = json.loads(fetch(folder, PIPER, model+'.json', 'db42b97d9859f257bc1561b8ed980e7fb2398402050a74ddd6cbec931a92412f').read_text())
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    ort.set_seed(1453)
    session = ort.InferenceSession(str(path), options, providers=['CPUExecutionProvider'])
    ids = config['phoneme_id_map']
    rate = config['audio']['sample_rate']
    pitch = 2**(-1.5/12)
    for cue, (phonemes, pace) in STUDIO_LINES.items():
        sequence = ids['^'].copy()
        for phoneme in phonemes:
            sequence.extend(ids[phoneme] + ids['_'])
        sequence.extend(ids['$'])
        audio = session.run(None, {'input': np.array([sequence], dtype=np.int64),
                                   'input_lengths': np.array([len(sequence)], dtype=np.int64),
                                   'scales': np.array([.59, pace, .68], dtype=np.float32)})[0].ravel()
        # Lower both pitch and formants, then restore the authored speech cadence.
        yield cue, filter_mono(audio, f'asetrate={round(rate*pitch)},aresample={SR},atempo={1/pitch:.6f}', rate)


VOICE_BANDS = (225, 560, 1400, 2800, 6000)


def voice_profile(samples):
    frames = np.lib.stride_tricks.sliding_window_view(samples, 2048)[::512]
    power = np.mean(frames**2, axis=1)
    voiced = frames[power > power.max()*.08]
    spectrum = np.mean(np.abs(np.fft.rfft(voiced*np.hanning(2048)))**2, axis=0)
    hz = np.fft.rfftfreq(2048, 1/SR)
    bands = np.array([10*np.log10(spectrum[(hz > f/1.414) & (hz < f*1.414)].mean() + 1e-9) for f in VOICE_BANDS])
    return bands - bands.mean()


def voice(folder):
    # The right channel of this bank includes an ~12 ms widening delay; summing it comb-filters the voice.
    takes = {key: pcm(fetch(folder, CLASSIC, file, digest), 1, 'pan=mono|c0=c0')[:, 0]
             for key, (file, digest) in CLASSIC_SOURCES.items()}
    originals = {key: takes[key] for key in FULL_TAKES}
    def cut(part):
        key, start, end = part
        return takes[key][round(start*SR):None if end is None else round(end*SR)]
    for cue, (lead, ending) in CLASSIC_EDITS.items():
        first, second = cut(lead), cut(ending)
        overlap = round(.014*SR)
        fade = np.linspace(0, 1, overlap)
        originals[cue] = np.concatenate((first[:-overlap], first[-overlap:]*(1-fade) + second[:overlap]*fade, second[overlap:]))

    def finish(cue, samples, wet, artist):
        chain = ('highpass=f=80,acompressor=threshold=0.22:ratio=1.8:attack=10:release=95,'
                 'equalizer=f=2800:t=q:w=0.95:g=2.1,deesser=i=0.28:m=0.40:f=0.57')
        dry = filter_mono(samples, chain)
        audible = np.flatnonzero(np.abs(dry) > max(.0008, np.max(np.abs(dry))*.005))
        dry = dry[max(0, audible[0]-round(.018*SR)):audible[-1]+round(.055*SR)].copy()
        fade = round(.008*SR)
        dry[:fade] *= np.linspace(0, 1, fade)
        dry[-fade:] *= np.linspace(1, 0, fade)
        stereo = hall(dry, wet)
        # Keep the audible reverb, then release the announcer queue and its ducking envelope.
        block = round(.02*SR)
        envelope = np.mean(stereo[:len(stereo)//block*block].reshape(-1, block, 2)**2, axis=(1, 2))
        last = (np.flatnonzero(envelope > envelope.max()*10**(-42/10))[-1]+1)*block
        stereo = stereo[:last+round(.08*SR)]
        fade = round(.055*SR)
        stereo[-fade:] *= np.linspace(1, 0, fade)[:, None]
        master('voice/'+cue, stereo, -16, artist)

    for cue, take in originals.items():
        finish(cue, take, .10, 'Riot Games')
    reference = np.median([voice_profile(originals[key]) for key in (*REFERENCE_TAKES, *CLASSIC_EDITS)], axis=0)
    for cue, samples in studio_voices(folder):
        correction = np.clip(.7*(reference - voice_profile(samples)), -4, 4)
        eq = ','.join(f'equalizer=f={f}:t=o:w=1:g={db:.2f}' for f, db in zip(VOICE_BANDS, correction))
        # The archived takes already contain room sound. Feed more of the dry studio mic into the same IR.
        finish(cue, filter_mono(samples, eq), .27, 'AI MOBA Arena / Piper Lessac')


def verify(voices_only=False, elements=None):
    groups = {'bgm': RIFT_LOOPS, 'ambience': ('rift_wind', 'rift_river', *ELEMENT_SECONDS),
              'voice': (*FULL_TAKES, *CLASSIC_EDITS, *STUDIO_LINES), 'sfx': FOLEY}
    if elements:
        groups = {'ambience': elements}
    elif voices_only:
        groups = {'voice': groups['voice']}
    expected = {ROOT/group/(name+'.mp3') for group, names in groups.items() for name in names}
    entries = {ROOT/'voice', *(ROOT/'voice').rglob('*')} if voices_only else set(ROOT.rglob('*'))
    allowed = expected | {ROOT/group for group in groups}
    if elements:
        entries = {p for p in allowed if p.exists()}
    if entries != allowed:
        raise ValueError(f'Asset inventory mismatch: missing {sorted(allowed-entries)}, unexpected {sorted(entries-allowed)}')
    print('file,codec,sample_rate_hz,channels,kbps,seconds,rms_dbfs,integrated_lufs,bytes')
    for path in sorted(expected):
        stream = json.loads(subprocess.check_output(['ffprobe','-v','error','-select_streams','a:0','-show_streams','-of','json',str(path)]))['streams'][0]
        duration = float(stream['duration'])
        rms_log = ff(['-i',str(path),'-af','astats=metadata=0:reset=0','-f','null','-'], log='info').stderr.decode()
        rms = float(re.findall(r'RMS level dB: (\S+)', rms_log)[-1])
        integrated = float(loudness(['-i',str(path)])['input_i'])
        group = path.parent.name
        target = RIFT_LOOPS[path.stem][3] if group == 'bgm' else {'voice': -16, 'ambience': -24, 'sfx': -12}[group]
        bounds = {'bgm': (50,65), 'voice': (.2,10), 'ambience': (20,29 if path.stem in ELEMENT_SECONDS else 30),
                  'sfx': (.2,1.8)}[group]
        if (stream['codec_name'] != 'mp3' or int(stream['sample_rate']) != SR or int(stream['bit_rate']) != 128000 or
                stream['channels'] != (1 if group == 'sfx' else 2) or not bounds[0] <= duration <= bounds[1] or
                not math.isfinite(rms) or rms < -60 or not math.isfinite(integrated) or
                abs(integrated - target) > (.4 if group == 'bgm' else 1)):
            raise ValueError(f'Invalid audio: {path}, {stream["codec_name"]}, {duration:.3f}s, RMS {rms:.2f}, LUFS {integrated:.2f}')
        if group == 'bgm' or path.stem in ELEMENT_SECONDS:
            samples = pcm(path, 2)
            # Check the gapless decode and compare the wrap step with nearby natural waveform steps.
            edges = np.concatenate((np.diff(samples[:SR//20], axis=0), np.diff(samples[-SR//20:], axis=0)))
            max_step = np.max(np.abs(edges), axis=0)
            if group == 'bgm':
                seconds = RIFT_LOOPS[path.stem][1]
                block = SR // 10
                power = np.mean(samples[:len(samples)//block*block].reshape(-1, block, 2)**2, axis=(1, 2))
                if np.min(power) < 10**(-48/10):
                    raise ValueError(f'Silent passage in music loop: {path}')
                max_step = np.quantile(np.abs(edges), .99, axis=0)
            else:
                seconds = ELEMENT_SECONDS[path.stem]
            if (len(samples) != round(seconds*SR) or np.array_equal(samples[:, 0], samples[:, 1]) or
                    np.any(np.abs(samples[0]-samples[-1]) > max_step)):
                raise ValueError(f'Invalid stereo loop or discontinuity at wrap: {path}')
        print(f'{path.relative_to(ROOT)},mp3,{stream["sample_rate"]},{stream["channels"]},{int(stream["bit_rate"])//1000},'
              f'{duration:.2f},{rms:.1f},{integrated:.1f},{path.stat().st_size}')
    print(f'Verified {len(expected)} MP3 files (non_mp3=0).')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    parser.add_argument('--verify', action='store_true')
    mode.add_argument('--voices-only', action='store_true', help='Build or verify only the announcer MP3s')
    mode.add_argument('--music-only', action='store_true', help='Rebuild only the four map music loops')
    mode.add_argument('--elements', nargs='+', choices=ELEMENT_SECONDS, help='Build only the named elemental ambience loops')
    parser.add_argument('--source-cache', type=Path, help='Keep downloaded source recordings for repeat renders')
    args = parser.parse_args()
    if args.elements and not args.verify:
        for name in dict.fromkeys(args.elements):
            elemental_ambience(name, ELEMENT_SECONDS[name])
    elif not args.verify:
        ROOT.mkdir(parents=True, exist_ok=True)
        temp_root = '/private/tmp' if Path('/private/tmp').is_dir() else None
        with tempfile.TemporaryDirectory(prefix='arena-audio-', dir=temp_root) as temporary:
            cache = (args.source_cache or Path(temporary)).resolve()
            if cache.is_relative_to(Path(__file__).resolve().parents[3]):
                parser.error('--source-cache must be outside the repository')
            cache.mkdir(parents=True, exist_ok=True)
            if not args.voices_only:
                music(cache)
                if not args.music_only:
                    ambience()
                    foley()
            if not args.music_only:
                voice(cache)
    verify(args.voices_only, args.elements)
