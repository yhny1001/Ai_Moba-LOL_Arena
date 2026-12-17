#!/usr/bin/env python3
"""
v9 Strict Ground-Truth, Zero-Spoiler & Play-by-Play/Color-Caster Auditor.
Runs 10 hard machine-enforced gates on EVERY SINGLE LINE (not just hard anchors)
against `v9_causal_ledger.json`.
"""
import json
import os
import re
import sys
from pathlib import Path
from collections import Counter

ROOT_DIR = Path(__file__).resolve().parents[2]
V9_DIR = Path(os.environ.get("V9_WORK_DIR", str(ROOT_DIR / "tmp" / "v9")))
LEDGER = json.loads((V9_DIR / "v9_causal_ledger.json").read_text("utf-8"))
TIMELINE = LEDGER["timeline"]
BY_HALF = {round(r["sec"] * 2) / 2: r for r in TIMELINE}
EVENTS = LEDGER["events"]

CHAPTERS = {
    1: (0.0, 360.0),
    2: (360.0, 720.0),
    3: (720.0, 1080.0),
    4: (1080.0, 1440.0),
    5: (1440.0, 1800.0),
    6: (1800.0, 2160.0),
    7: (2160.0, 2520.0),
    8: (2520.0, 2884.25),
}

SEAT_KWS = {
    "B1": ("诺手", ["诺手", "德莱厄斯", "Gemini"]),
    "B2": ("酒桶", ["酒桶", "古拉加斯", "Grok"]),
    "B3": ("阿狸", ["阿狸", "狐狸", "Claude"]),
    "B4": ("霞",   ["霞", "G P T", "GPT"]),
    "B5": ("布隆", ["布隆", "Muse"]),
    "R1": ("石头人", ["石头人", "墨菲特", "G L M", "GLM"]),
    "R2": ("皇子", ["皇子", "嘉文", "千问"]),
    "R3": ("潘森", ["潘森", "DeepSeek"]),
    "R4": ("艾希", ["艾希", "寒冰", "Kimi"]),
    "R5": ("娜美", ["娜美", "Seed"]),
}

# Gate 1: Non-roster champion blacklist (zero tolerance!)
FORBIDDEN_CHAMPS = re.compile(
    r"泰坦|诺提勒斯|盲僧|李青|卡莎|机器人|布里茨|锤石|女警|凯特琳|安妮|发条|奥莉安娜|"
    r"青钢影|卡蜜尔|剑魔|亚托克斯|冰鸟|艾尼维亚|蜘蛛|伊莉丝|加里奥|卢锡安|泽丽|薇恩|"
    r"亚索|永恩|凯隐|杰斯|鳄鱼|纳尔|格温|猪妹|大树|男枪|豹女|沙皇|辛德拉|塞拉斯|"
    r"阿卡丽|维克托|岩雀|妖姬|小炮|金克丝|厄斐琉斯|伊泽瑞尔|轮子妈|露露|烈娜塔|蕾欧娜|"
    r"牛头|莫甘娜|卡尔玛|索拉卡|派克|维鲁斯|韦鲁斯|拉克丝|菲奥娜|剑姬|劫"
)

# Gate 2: Banned words / nonsense MOBA phrases / template cliches
BANNED_PHRASES = re.compile(
    r"Qwen|qwen|上河道|下河道|中河道|上半河道|下半河道|"
    r"镜头切到|镜头切回|镜头转到|镜头给到|画面切到|画面切回|切回中路|切回上路|切回下路|切到上路|切到下路|切到中路|导播切|"
    r"挡兵线|举盾挡兵|盾挡小兵|把兵线挡住|"
    r"按\s*T\s*P|交\s*T\s*P|按传送|交传送|没交点燃|没交惩戒|不交点燃|不交惩戒|"
    r"啪一下|轰隆一下|直接蒸发|毫无悬念|一锤定音|尘埃落定"
)

PLAYER_HERO_PAIRS = [
    ("Gemini", "诺手"), ("Gemini", "德莱厄斯"),
    ("Grok", "酒桶"), ("Grok", "古拉加斯"),
    ("Claude", "阿狸"), ("Claude", "狐狸"),
    ("G P T", "霞"), ("GPT", "霞"),
    ("Muse", "布隆"),
    ("G L M", "石头人"), ("GLM", "石头人"), ("G L M", "墨菲特"),
    ("千问", "皇子"), ("千问", "嘉文"),
    ("DeepSeek", "潘森"),
    ("Kimi", "艾希"), ("Kimi", "寒冰"),
    ("Seed", "娜美"),
]

# Allowed iconic climax windows for player+hero combo
ALLOWED_CLIMAX = [
    (2570.0, 2588.0, "千问", "皇子"),
    (2724.0, 2750.0, "Gemini", "诺手"),
    (2842.0, 2884.0, "Kimi", "艾希"),
    (2842.0, 2884.0, "Gemini", "诺手"),
]

# Item keyword -> valid itemId(s)
ITEM_CHECKS = [
    (r"三相之力|三相", ["trinity_force"]),
    (r"破败", ["ruined_blade"]),
    (r"卢登", ["luden_echo"]),
    (r"黑色切割者|黑切", ["black_cleaver"]),
    (r"挺进破坏者|挺进", ["stridebreaker"]),
    (r"血手|挑战护手", ["sterak_gage"]),
    (r"大帽|灭世者", ["deathcap"]),
    (r"日炎", ["sunfire_aegis"]),
    (r"反甲|荆棘之甲", ["thornmail"]),
    (r"兰顿", ["randuin_omen"]),
    (r"星蚀", ["eclipse"]),
    (r"焚天", ["sundered_sky"]),
    (r"复活甲|守护天使", ["guardian_angel"]),
    (r"飓风", ["runaan_hurricane"]),
    (r"无尽", ["infinity_edge"]),
    (r"凡性的提醒", ["mortal_reminder"]),
    (r"峡谷制造者", ["riftmaker"]),
    (r"巫妖", ["lich_bane"]),
    (r"虚空之杖|法穿棒", ["void_staff"]),
    (r"法穿鞋|法师之靴", ["sorcerer_shoes"]),
    (r"水银鞋|水银之靴", ["mercury_treads"]),
    (r"攻速鞋|狂战士胫甲", ["berserker_greaves"]),
    (r"铁板靴|布甲鞋", ["plated_steelcaps"]),
    (r"中娅|金身", ["zhonya_hourglass"]),
]

KILL_RESULT_RE = re.compile(r"单杀|击杀|收掉|劈死|带走|斩杀|双杀|三杀|大杀特杀|主宰比赛|终结|团灭|秒掉|阵亡|人头收下|被收")
SPOILER_PREDICT_RE = re.compile(r"跑不掉|回不去|死定了|必死无疑|逃不掉|要被单杀")
ULT_RE = re.compile(r"开大|大招|跳大|荒星陨|断头台|冰川裂隙|怒涛之啸|天崩地裂|漫天飞羽|灵魄突袭|势不可挡|魔法水晶箭")
RECAP_HINT_RE = re.compile(r"刚才|刚刚|上一波|读秒|复活|没活|泉水|倒下|小地图|经济|领先|落后|阵亡|换人|阵容|出装|装备栏|这把|整局|前期|中期|后期|小龙|大龙")
DEATH_MENTION_RE = re.compile(r"读秒|复活|没活|倒了|阵亡|刚倒|泉水|倒下|不在|少了|少一个|没回来|被秒|被杀|单杀|带走|收掉|劈死|切死|再斩|斩掉|击杀|送走|击毙|双杀|三杀|大杀特杀|主宰|终结|团灭")

def est_dur(text: str, spd: float) -> float:
    cn = sum(1 for c in text if "\u4e00" <= c <= "\u9fff")
    en = len(re.findall(r"[A-Za-z0-9]+", text))
    punc = len(re.findall(r"[，。！？、；：…]", text))
    # Empirical Fish Drama-3 rate: ~4.35 cn chars/sec at 1.0x
    raw = (cn + en * 1.45) / 4.35 + punc * 0.08 + 0.25
    return raw / max(0.95, spd)

def window_rows(s0: float, s1: float):
    res = []
    t0 = int(max(0.0, s0) * 2)
    t1 = int(min(2884.0, s1) * 2)
    for k in range(t0, t1 + 1):
        r = BY_HALF.get(k / 2.0)
        if r:
            res.append(r)
    return res

def mentioned_seats(text: str):
    found = []
    low = text.lower()
    for sid, (hero, kws) in SEAT_KWS.items():
        for kw in kws:
            if kw.lower() in low:
                found.append((sid, hero))
                break
    return found

def audit_chapter(ch_no: int, path: Path):
    rows = json.loads(path.read_text("utf-8"))
    t_lo, t_hi = CHAPTERS[ch_no]
    errors = []
    warnings = []

    if not rows:
        return [f"Ch{ch_no} is empty!"], [], {}

    # Sort check
    for i in range(len(rows) - 1):
        if float(rows[i]["startSec"]) >= float(rows[i + 1]["startSec"]):
            errors.append(f"#{i}->{i+1} NOT_STRICTLY_INCREASING ({rows[i]['startSec']} >= {rows[i+1]['startSec']})")

    recap_cnt = 0
    total_est = 0.0

    for i, r in enumerate(rows):
        s0 = float(r["startSec"])
        spk = r.get("speaker")
        role = r.get("role")
        spd = float(r.get("targetSpeed", 1.15))
        scope = r.get("scope", "screen")
        txt = str(r.get("text", "")).strip()
        d = est_dur(txt, spd)
        total_est += d

        if not (t_lo - 0.1 <= s0 <= t_hi + 0.1):
            errors.append(f"#{i}@{s0:.2f}s OUT_OF_CHAPTER [{t_lo}..{t_hi}]")
        if spk == "anon" and role != "pbp":
            errors.append(f"#{i}@{s0:.2f}s ROLE_MISMATCH anon must be role='pbp' (got {role})")
        if spk == "mambo" and role != "color":
            errors.append(f"#{i}@{s0:.2f}s ROLE_MISMATCH mambo must be role='color' (got {role})")
        if spk not in ("anon", "mambo"):
            errors.append(f"#{i}@{s0:.2f}s INVALID_SPEAKER {spk}")
        if not (0.98 <= spd <= 1.50):
            errors.append(f"#{i}@{s0:.2f}s SPEED_OUT_OF_RANGE {spd} (use 1.00..1.48)")
        if scope not in ("screen", "recap"):
            errors.append(f"#{i}@{s0:.2f}s INVALID_SCOPE {scope}")
        if scope == "recap":
            recap_cnt += 1

        cn_len = sum(1 for c in txt if "\u4e00" <= c <= "\u9fff")
        if cn_len < 4 or cn_len > 48:
            errors.append(f"#{i}@{s0:.2f}s LENGTH_BAD ({cn_len} cn chars; keep 5..46): {txt}")

        # Gate 1: Non-roster champion blacklist
        m_fc = FORBIDDEN_CHAMPS.search(txt)
        if m_fc:
            errors.append(f"#{i}@{s0:.2f}s NON_ROSTER_CHAMP '{m_fc.group(0)}': {txt}")

        # Gate 2: Banned phrases
        m_bp = BANNED_PHRASES.search(txt)
        if m_bp:
            errors.append(f"#{i}@{s0:.2f}s BANNED_PHRASE '{m_bp.group(0)}': {txt}")

        # No forced kill-score spam
        if re.search(r"[零一二三四五六七八九十百\d]+\s*[比杠]\s*[零一二三四五六七八九十百\d]+", txt):
            if not (2726.0 <= s0 <= 2742.0) and "小龙" not in txt and "龙数" not in txt and "龙" not in txt:
                errors.append(f"#{i}@{s0:.2f}s FORCED_SCORE_CALLOUT: {txt}")

        # No player+hero combo outside climax
        for pl, hr in PLAYER_HERO_PAIRS:
            if re.search(rf"{re.escape(pl)}\s*(?:的|这把|这手|这个)?\s*{re.escape(hr)}", txt, re.IGNORECASE):
                ok_c = any(lo <= s0 <= hi and p_a.lower() == pl.lower() and h_a == hr for lo, hi, p_a, h_a in ALLOWED_CLIMAX)
                if not ok_c:
                    errors.append(f"#{i}@{s0:.2f}s FORBIDDEN_PLAYER_HERO_COMBO '{pl}+{hr}': {txt}")

        # Snapshot windows around startSec
        w_entry = window_rows(s0 - 1.5, s0 + 0.35)
        w_dur = window_rows(s0 - 0.5, s0 + min(4.0, d))
        w_now = window_rows(s0 - 0.5, s0 + 0.5)
        vis_entry = set(s for rw in w_entry for s in rw["visibleSeats"])
        vis_dur = set(s for rw in w_dur for s in rw["visibleSeats"])
        dead_now = set(s for rw in w_now for s in rw["deadSeats"])
        cur_row = w_now[0] if w_now else TIMELINE[0]
        g_sec = cur_row["gameSec"]

        m_seats = mentioned_seats(txt)

        # Gate 3: Zero off-screen hallucination & zero premature camera cut & zero dead-as-alive!
        if scope == "screen":
            for sid, hero in m_seats:
                # If hero is dead right now and text doesn't mention death/respawn, FAIL!
                if sid in dead_now and not DEATH_MENTION_RE.search(txt):
                    errors.append(f"#{i}@{s0:.2f}s DEAD_HERO_AS_ALIVE {sid}:{hero} is DEAD/respawning at {s0:.1f}s! txt={txt}")
                elif sid not in vis_entry and not DEATH_MENTION_RE.search(txt):
                    # Check if hero appears LATER (premature camera cut!)
                    w_later = window_rows(s0 + 0.5, s0 + 7.0)
                    vis_later = set(s for rw in w_later for s in rw["visibleSeats"])
                    if sid in vis_later:
                        errors.append(f"#{i}@{s0:.2f}s PREMATURE_CAMERA_CUT {sid}:{hero} NOT on screen at {s0:.1f}s (appears later!) | txt={txt}")
                    else:
                        errors.append(f"#{i}@{s0:.2f}s OFF_SCREEN_HERO {sid}:{hero} NOT visible at {s0:.1f}s (vis={sorted(vis_entry)}) | txt={txt}")
        else:
            # recap scope: must still NOT speak about dead hero as alive unless death/recap word present
            if not RECAP_HINT_RE.search(txt):
                warnings.append(f"#{i}@{s0:.2f}s RECAP_WITHOUT_CONTEXT_CUE: {txt}")

        # Gate 4a: Zero spoiler / early kill call (checks ALL lines, not just anchor=hard!)
        if KILL_RESULT_RE.search(txt) and scope == "screen":
            recent_kills = [k for k in EVENTS["kills"] if s0 - 9.0 <= k["videoSec"] <= s0 - 0.15]
            upcoming_kills = [k for k in EVENTS["kills"] if s0 - 0.15 < k["videoSec"] <= s0 + 6.0]
            if upcoming_kills and not recent_kills:
                uk = upcoming_kills[0]
                errors.append(f"#{i}@{s0:.2f}s PREMATURE_KILL_SPOILER before #{uk['killNo']} {uk['killerCn']}->{uk['victimCn']}@{uk['videoSec']}s | txt={txt}")

        # Gate 4b: Prophet spoiler words before a kill
        m_sp = SPOILER_PREDICT_RE.search(txt)
        if m_sp:
            upcoming_kills = [k for k in EVENTS["kills"] if s0 < k["videoSec"] <= s0 + 10.0]
            if upcoming_kills:
                uk = upcoming_kills[0]
                errors.append(f"#{i}@{s0:.2f}s PROPHET_SPOILER '{m_sp.group(0)}' {uk['videoSec']-s0:.1f}s before kill@{uk['videoSec']}s | txt={txt}")

        # Gate 4c: Zero premature Ult call
        if ULT_RE.search(txt) and scope == "screen" and m_seats:
            seat_ids = {sid for sid, _ in m_seats}
            recent_r = [c for c in EVENTS["keyCasts"] if c["slot"] == "R" and c["seatId"] in seat_ids and s0 - 9.0 <= c["videoSec"] <= s0 + 0.10]
            upcoming_r = [c for c in EVENTS["keyCasts"] if c["slot"] == "R" and c["seatId"] in seat_ids and s0 + 0.10 < c["videoSec"] <= s0 + 6.0]
            if upcoming_r and not recent_r:
                ur = upcoming_r[0]
                errors.append(f"#{i}@{s0:.2f}s PREMATURE_ULT_SPOILER {ur['seatId']}:{ur['heroCn']} R happens at {ur['videoSec']}s (+{ur['videoSec']-s0:.1f}s later!) | txt={txt}")

        # Gate 4d: Zero fake turret plate call
        if re.search(r"塔皮|镀层", txt):
            near_plates = [p for p in EVENTS["turretPlates"] if s0 - 12.0 <= p["videoSec"] <= s0 - 0.15]
            if not near_plates:
                errors.append(f"#{i}@{s0:.2f}s FAKE_TURRET_PLATE no real turret_plate fell in [{s0-12:.1f}..{s0-0.15:.1f}s]! | txt={txt}")

        # Gate 4e: Zero premature / fake structure destroy
        if re.search(r"破塔|推掉|拔掉|拆掉.*塔|摧毁|告破|爆了|推平|拿下.*塔|点爆|拆了.*水晶|破了.*水晶", txt) and scope == "screen":
            near_st = [st for st in EVENTS["structures"] if s0 - 14.0 <= st["videoSec"] <= s0 - 0.10]
            up_st = [st for st in EVENTS["structures"] if s0 - 0.10 < st["videoSec"] <= s0 + 8.0]
            if up_st and not near_st:
                errors.append(f"#{i}@{s0:.2f}s PREMATURE_TOWER_DESTROY before {up_st[0]['structureCn']}@{up_st[0]['videoSec']}s | txt={txt}")

        # Gate 4f: Zero premature / fake epic objective claim
        if re.search(r"拿下.*龙|控下.*龙|惩下|抢下.*龙|龙魂到手|拿下.*先锋|控下.*先锋|拿了.*先锋", txt) and scope == "screen":
            near_ep = [o for o in EVENTS["epicObjectives"] if s0 - 14.0 <= o["videoSec"] <= s0 - 0.15]
            if not near_ep:
                errors.append(f"#{i}@{s0:.2f}s FAKE_OR_PREMATURE_EPIC no epic_objective taken in [{s0-14:.1f}..{s0-0.15:.1f}s] | txt={txt}")

        # Gate 5: Baron alive & Dragon score truth lock!
        if re.search(r"大龙|纳什男爵", txt):
            if g_sec < 1195.0 and re.search(r"打大龙|开大龙|动大龙|摸大龙|偷大龙|刷大龙|大龙已经", txt):
                errors.append(f"#{i}@{s0:.2f}s BARON_NOT_SPAWNED gameSec={g_sec:.1f}s (< 20:00)! | txt={txt}")
            if re.search(r"拿下大龙|打掉大龙|拿了大龙|大龙死|大龙没了|大龙刚刷|大龙重新刷", txt):
                errors.append(f"#{i}@{s0:.2f}s BARON_NEVER_DIED Baron stayed alive entire match after 20:00! | txt={txt}")

        # Gate 6: Exact headcount lock on screen!
        if scope == "screen":
            max_tot = max((rw["blueVisCount"] + rw["redVisCount"] for rw in w_dur), default=0)
            max_b = max((rw["blueVisCount"] for rw in w_dur), default=0)
            max_r = max((rw["redVisCount"] for rw in w_dur), default=0)
            if re.search(r"十个人|十人|全员十", txt) and max_tot < 8:
                errors.append(f"#{i}@{s0:.2f}s HEADCOUNT_FAKE claimed 10/all, actual max_tot={max_tot} (B={max_b},R={max_r}) | txt={txt}")
            if re.search(r"蓝方五人|蓝色方五人|蓝方全员|A M L 五人", txt) and max_b < 5:
                errors.append(f"#{i}@{s0:.2f}s HEADCOUNT_FAKE claimed Blue 5, actual max_b={max_b} | txt={txt}")
            if re.search(r"红方五人|红色方五人|红方全员|C N L 五人", txt) and max_r < 5:
                errors.append(f"#{i}@{s0:.2f}s HEADCOUNT_FAKE claimed Red 5, actual max_r={max_r} | txt={txt}")
            if re.search(r"红方四人|红色方四人|红方四个", txt) and max_r < 4:
                errors.append(f"#{i}@{s0:.2f}s HEADCOUNT_FAKE claimed Red 4, actual max_r={max_r} | txt={txt}")
            if re.search(r"蓝方四人|蓝色方四人|蓝方四个", txt) and max_b < 4:
                errors.append(f"#{i}@{s0:.2f}s HEADCOUNT_FAKE claimed Blue 4, actual max_b={max_b} | txt={txt}")
            if re.search(r"四个人|四人", txt) and not re.search(r"红方|蓝方|红色方|蓝色方", txt) and max_tot < 4:
                errors.append(f"#{i}@{s0:.2f}s HEADCOUNT_FAKE claimed 4 people, actual max_tot={max_tot} | txt={txt}")
            if re.search(r"单刷|一个人打|独自打|单打", txt):
                # Check if any monster in window actually has >1 attacker or >1 ally on screen near pit
                m_atks = set(a for rw in w_dur for m in rw["monstersActive"] if m["inView"] for a in m["attackers"])
                if len(m_atks) >= 2:
                    errors.append(f"#{i}@{s0:.2f}s FAKE_SOLO_MONSTER claimed solo, actual attackers={sorted(m_atks)} | txt={txt}")

        # Gate 7: Monster fight truth lock (no fake crab/baron/grubs touch!)
        if scope == "screen":
            for kw_pat, m_ids, label in [
                (r"打大龙|开大龙|摸大龙|偷大龙|动大龙", {"baron"}, "大龙"),
                (r"打先锋|开先锋|打峡谷先锋", {"herald"}, "峡谷先锋"),
                (r"打巢虫|开巢虫|刷巢虫|打虚空巢虫", {"voidgrubs"}, "虚空巢虫"),
                (r"打河蟹|收河蟹|收掉.*河蟹|打掉.*河蟹", {"upper-scuttle", "lower-scuttle"}, "河蟹"),
            ]:
                if re.search(kw_pat, txt):
                    w_m = window_rows(s0 - 6.0, s0 + 1.0)
                    hit = any(
                        m["id"] in m_ids and (m["hpDrop"] > 0 or len(m["attackers"]) > 0)
                        for rw in w_m for m in rw["monstersActive"]
                    )
                    died = any(
                        md["monsterId"] in m_ids and s0 - 7.0 <= md["videoSec"] <= s0 + 0.5
                        for md in EVENTS["monsterDeaths"]
                    )
                    if not hit and not died:
                        errors.append(f"#{i}@{s0:.2f}s FAKE_MONSTER_COMBAT claimed fighting {label}, zero damage/attackers in engine! | txt={txt}")

        # Gate 8: Inventory item truth lock!
        if not re.search(r"没出|不出|没做|不做|缺一件|没有出", txt):
            for pat_s, valid_ids in ITEM_CHECKS:
                if re.search(pat_s, txt):
                    # Check if ANY mentioned seat (or visible seat if none mentioned) owns it by s0+2s
                    check_sids = [sid for sid, _ in m_seats] if m_seats else list(cur_row["visibleSeats"])
                    if check_sids:
                        owned = any(
                            any(vid in cur_row["heroes"][sid]["items"] for vid in valid_ids)
                            for sid in check_sids
                        )
                        if not owned:
                            errors.append(f"#{i}@{s0:.2f}s FAKE_ITEM '{pat_s}' not in inventory of {check_sids} at {s0:.1f}s! | txt={txt}")

        # Gate 10: Overlap & dead-air check
        if i + 1 < len(rows):
            nxt_s = float(rows[i + 1]["startSec"])
            if s0 + d + 0.18 > nxt_s:
                errors.append(f"#{i}@{s0:.2f}s OVERLAP estEnd={s0+d:.2f}s + 0.18 > next={nxt_s:.2f}s | txt={txt}")
            gap = nxt_s - (s0 + d)
            if gap > 10.5:
                warnings.append(f"#{i}->{i+1} LONG_GAP {gap:.1f}s ({s0+d:.1f}s..{nxt_s:.1f}s)")

    # Gate 9: Play-by-Play (Anon) + Color Caster (Mambo) Structure Gate!
    spks = [r["speaker"] for r in rows]
    switches = sum(1 for a, b in zip(spks, spks[1:]) if a != b)
    alt_rate = switches / max(1, len(spks) - 1)
    anon_ratio = spks.count("anon") / len(spks)
    # Count Anon multi-sentence runs (length >= 2)
    anon_runs = []
    cur = 0
    for s in spks:
        if s == "anon":
            cur += 1
        else:
            if cur > 0:
                anon_runs.append(cur)
            cur = 0
    if cur > 0:
        anon_runs.append(cur)
    multi_runs = sum(1 for x in anon_runs if x >= 2)
    max_run = max(anon_runs) if anon_runs else 0

    if not (0.38 <= alt_rate <= 0.72):
        errors.append(f"CHAPTER_SPEAKER_ALT_BAD alt_rate={alt_rate:.1%} (must be 38%..72%; NO ping-pong!)")
    if not (0.55 <= anon_ratio <= 0.74):
        errors.append(f"CHAPTER_PBP_RATIO_BAD anon={anon_ratio:.1%} (main call Anon must be 55%..74%!)")
    if multi_runs < 4:
        errors.append(f"CHAPTER_TOO_FEW_PBP_CHAINS anon multi-line chains={multi_runs} (need >= 4 chains of 2..5 lines!)")
    if recap_cnt / len(rows) > 0.22:
        errors.append(f"CHAPTER_TOO_MANY_RECAPS {recap_cnt}/{len(rows)} ({recap_cnt/len(rows):.1%} > 22%)")

    span = t_hi - t_lo
    cov = total_est / span
    if not (0.45 <= cov <= 0.78):
        errors.append(f"CHAPTER_COVERAGE_BAD {cov:.1%} (keep natural 45%..78%)")

    if ch_no == 8:
        if not any(2879.80 <= float(r["startSec"]) <= 2880.40 for r in rows):
            errors.append("Ch8 MUST have the Nexus explosion victory call starting at 2879.90s..2880.35s!")

    stats = {
        "ch": ch_no,
        "cues": len(rows),
        "anon": spks.count("anon"),
        "mambo": spks.count("mambo"),
        "anonPct": round(anon_ratio * 100, 1),
        "altPct": round(alt_rate * 100, 1),
        "anonMultiChains": multi_runs,
        "maxAnonChain": max_run,
        "estCovPct": round(cov * 100, 1),
        "recaps": recap_cnt,
        "errors": len(errors),
        "warnings": len(warnings),
    }
    return errors, warnings, stats

def main():
    if len(sys.argv) < 2:
        print("Usage: audit_v9_strict.py <ch_no|all>")
        sys.exit(2)
    arg = sys.argv[1]
    chs = list(range(1, 9)) if arg == "all" else [int(arg)]
    total_err = 0
    for ch in chs:
        p = V9_DIR / f"v9_ch{ch}.json"
        if not p.exists():
            print(f"[SKIP] {p} not found")
            continue
        errs, warns, st = audit_chapter(ch, p)
        total_err += len(errs)
        print(f"=== Ch{ch} AUDIT: {json.dumps(st, ensure_ascii=False)} ===")
        for e in errs[:30]:
            print("  [ERR]", e)
        if len(errs) > 30:
            print(f"  ... and {len(errs)-30} more errors")
        for w in warns[:5]:
            print("  [WARN]", w)
    sys.exit(1 if total_err else 0)

if __name__ == "__main__":
    main()
