#!/usr/bin/env python3
"""
Extract 100% verified 10-model CNL vs AML scrim statistics.
- Automatically excludes v0-vs-v0 baseline games.
- Properly de-swaps even-numbered map-side swaps via each seat's `trainingSeat`
  (B1-B5 = AML, R1-R5 = CNL) and attributes kills through the per-match map->trainingSeat table.

Usage:
  python3 extract_scrim_stats.py
  python3 extract_scrim_stats.py --lane JUG --json
  python3 extract_scrim_stats.py --lane MID
"""

from __future__ import annotations

import argparse
from collections import defaultdict
import glob
import json
import os
from pathlib import Path

DEFAULT_CAMPAIGN = str(
    Path(__file__).resolve().parents[2] / "data" / "showcase" / "campaigns" / "worlds-s16-v2-2bo5"
)

SEAT_INFO = {
    "B1": ("AML", "TOP", "Gemini"),
    "B2": ("AML", "JUG", "Grok"),
    "B3": ("AML", "MID", "Claude"),
    "B4": ("AML", "ADC", "GPT"),
    "B5": ("AML", "SUP", "Muse"),
    "R1": ("CNL", "TOP", "GLM"),
    "R2": ("CNL", "JUG", "Qwen"),
    "R3": ("CNL", "MID", "DeepSeek"),
    "R4": ("CNL", "ADC", "Kimi"),
    "R5": ("CNL", "SUP", "Seed"),
}

LANE_SEATS = {
    "TOP": ("R1", "B1"),
    "JUG": ("R2", "B2"),
    "MID": ("R3", "B3"),
    "ADC": ("R4", "B4"),
    "SUP": ("R5", "B5"),
}


def aggregate(campaign_dir: str) -> dict:
    base = Path(campaign_dir)
    if not base.exists():
        raise FileNotFoundError(f"Campaign dir not found: {base}")

    gen_dirs = sorted(
        [int(os.path.basename(p)) for p in glob.glob(str(base / "generations" / "*")) if os.path.basename(p).isdigit()]
    )

    n_matches = 0
    v0_skipped = 0
    wins = {"CNL": 0, "AML": 0}
    durs_sec: list[float] = []

    team_k = {"CNL": 0, "AML": 0}
    team_d = {"CNL": 0, "AML": 0}
    team_dmg = {"CNL": 0.0, "AML": 0.0}
    team_gold = {"CNL": 0.0, "AML": 0.0}
    team_vis = {"CNL": 0.0, "AML": 0.0}
    team_ack = {"CNL": [0, 0], "AML": [0, 0]}
    team_dur_m = {"CNL": 0.0, "AML": 0.0}

    seat_st: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    seat_kills: dict[str, int] = defaultdict(int)
    seat_deaths: dict[str, int] = defaultdict(int)
    seat_r_hit: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    seat_n: dict[str, int] = defaultdict(int)

    for g in gen_dirs:
        mp = base / "generations" / str(g) / "matches.json"
        if not mp.exists():
            continue
        for m in json.loads(mp.read_text(encoding="utf-8")):
            b1_v = m["seats"]["B1"].get("version", "")
            r1_v = m["seats"]["R1"].get("version", "")
            if b1_v.startswith("v0-") and r1_v.startswith("v0-"):
                v0_skipped += 1
                continue

            n_matches += 1
            b1_ts = m["seats"]["B1"].get("trainingSeat", "B1")
            r1_ts = m["seats"]["R1"].get("trainingSeat", "R1")
            win_ts = b1_ts if m.get("winner") == "blue" else r1_ts
            wins["AML" if win_ts.startswith("B") else "CNL"] += 1

            dur_s = m.get("durationTicks", 0) / 20.0
            dur_m = dur_s / 60.0
            durs_sec.append(dur_s)
            team_dur_m["CNL"] += dur_m
            team_dur_m["AML"] += dur_m

            map_to_ts = {mk: mv.get("trainingSeat", mk) for mk, mv in m["seats"].items()}
            for mk, sv in m["seats"].items():
                ts = sv.get("trainingSeat", mk)
                sq = "AML" if ts.startswith("B") else "CNL"
                seat_n[ts] += 1
                seat_st[ts]["dur"] += dur_m
                seat_st[ts]["earned"] += sv.get("earned", 0)
                seat_st[ts]["dmg"] += sv.get("damageDealt", 0)
                seat_st[ts]["jcs"] += sv.get("jungleCs", 0)
                seat_st[ts]["cs10"] += sv.get("csAt10Min", 0)
                seat_st[ts]["vis"] += sv.get("visionScore", 0)

                team_gold[sq] += sv.get("earned", 0)
                team_dmg[sq] += sv.get("damageDealt", 0)
                team_vis[sq] += sv.get("visionScore", 0)

                shr = sv.get("skillHitRateBySlot", {})
                for sl in ("Q", "W", "E", "R"):
                    seat_st[ts]["hits"] += shr.get(sl, {}).get("hits", 0)
                    seat_st[ts]["att"] += shr.get(sl, {}).get("attempts", 0)
                seat_r_hit[ts][0] += shr.get("R", {}).get("hits", 0)
                seat_r_hit[ts][1] += shr.get("R", {}).get("attempts", 0)

                cm = sv.get("comms", {})
                acks = cm.get("acksSent", 0)
                invs = cm.get("invitationsReceived", 0)
                seat_st[ts]["acks"] += acks
                seat_st[ts]["invs"] += invs
                team_ack[sq][0] += acks
                team_ack[sq][1] += invs

                for dt in sv.get("deathTraces", []):
                    seat_deaths[ts] += 1
                    team_d[sq] += 1
                    kl_map = dt.get("killer")
                    if kl_map in map_to_ts:
                        kl_ts = map_to_ts[kl_map]
                        seat_kills[kl_ts] += 1
                        team_k["AML" if kl_ts.startswith("B") else "CNL"] += 1

    avg_s = sum(durs_sec) / max(1, len(durs_sec))
    teams_out = {}
    for sq in ("CNL", "AML"):
        teams_out[sq] = {
            "wins": wins[sq],
            "losses": n_matches - wins[sq],
            "winRatePct": round(wins[sq] / max(1, n_matches) * 100.0, 1),
            "avgKills": round(team_k[sq] / max(1, n_matches), 1),
            "avgDeaths": round(team_d[sq] / max(1, n_matches), 1),
            "teamGpm": round(team_gold[sq] / max(0.1, team_dur_m[sq])),
            "teamDpm": round(team_dmg[sq] / max(0.1, team_dur_m[sq])),
            "teamVision": round(team_vis[sq] / max(1, n_matches), 1),
            "commsAckPct": round(team_ack[sq][0] / max(1, team_ack[sq][1]) * 100.0, 1),
        }

    players_out = {}
    for ts in ["R1", "R2", "R3", "R4", "R5", "B1", "B2", "B3", "B4", "B5"]:
        sq, role, name = SEAT_INFO[ts]
        n = max(1, seat_n[ts])
        s = seat_st[ts]
        players_out[ts] = {
            "team": sq,
            "role": role,
            "name": name,
            "avgKills": round(seat_kills[ts] / n, 1),
            "avgDeaths": round(seat_deaths[ts] / n, 1),
            "kdRatio": round(seat_kills[ts] / max(1, seat_deaths[ts]), 2),
            "gpm": round(s["earned"] / max(0.1, s["dur"])),
            "dpm": round(s["dmg"] / max(0.1, s["dur"])),
            "csAt10": round(s["cs10"] / n, 1),
            "jungleCs": round(s["jcs"] / n, 1),
            "vision": round(s["vis"] / n, 1),
            "rHitPct": round(seat_r_hit[ts][0] / max(1, seat_r_hit[ts][1]) * 100.0, 1),
            "skillHitPct": round(s["hits"] / max(1, s["att"]) * 100.0, 1),
            "commsAckPct": round(s["acks"] / max(1, s["invs"]) * 100.0, 1),
        }

    return {
        "campaign": str(base),
        "realMatches": n_matches,
        "v0BaselineSkipped": v0_skipped,
        "avgDuration": f"{int(avg_s // 60)}:{int(avg_s % 60):02d}",
        "teams": teams_out,
        "players": players_out,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Extract verified 10-model de-swapped scrim stats.")
    ap.add_argument("--campaign", default=DEFAULT_CAMPAIGN)
    ap.add_argument("--lane", choices=["TOP", "JUG", "MID", "ADC", "SUP"], help="Print focused head-to-head matchup")
    ap.add_argument("--json", action="store_true", help="Emit raw JSON")
    args = ap.parse_args()

    res = aggregate(args.campaign)
    if args.json:
        if args.lane:
            cnl_s, aml_s = LANE_SEATS[args.lane]
            print(json.dumps({
                "realMatches": res["realMatches"],
                "avgDuration": res["avgDuration"],
                "teams": res["teams"],
                "lane": args.lane,
                "cnl": res["players"][cnl_s],
                "aml": res["players"][aml_s],
            }, ensure_ascii=False, indent=2))
        else:
            print(json.dumps(res, ensure_ascii=False, indent=2))
        return

    print(f"=== 10-Model Real Scrims: {res['realMatches']} matches (skipped {res['v0BaselineSkipped']} v0 baseline) | Avg {res['avgDuration']} ===")
    for sq in ("CNL", "AML"):
        t = res["teams"][sq]
        print(f"  {sq}: {t['winRatePct']:5.1f}% ({t['wins']}W-{t['losses']}L) | Kills={t['avgKills']} GPM={t['teamGpm']} DPM={t['teamDpm']} Vis={t['teamVision']} CommsAck={t['commsAckPct']}%")

    if args.lane:
        cnl_s, aml_s = LANE_SEATS[args.lane]
        c, a = res["players"][cnl_s], res["players"][aml_s]
        print(f"\n=== KEY MATCHUP ({args.lane}): CNL {c['name']} vs AML {a['name']} ===")
        for key in ("avgKills", "avgDeaths", "kdRatio", "gpm", "dpm", "csAt10", "jungleCs", "vision", "rHitPct", "commsAckPct"):
            print(f"  {key:12s}: {str(c[key]):>8s}  vs  {str(a[key]):<8s}")
    else:
        print("\n=== ALL 10 PLAYERS ===")
        for ts, p in res["players"].items():
            print(f"  {p['team']} {p['role']} {p['name']:8s} | K/D={p['avgKills']:4.1f}/{p['avgDeaths']:4.1f} ({p['kdRatio']:.2f}) | GPM={p['gpm']:3d} DPM={p['dpm']:3d} JCS={p['jungleCs']:4.1f} Vis={p['vision']:4.1f} R={p['rHitPct']:4.1f}% Ack={p['commsAckPct']:4.1f}%")


if __name__ == "__main__":
    main()
