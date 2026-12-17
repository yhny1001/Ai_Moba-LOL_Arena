import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  curateExportSegments,
  exportDuration,
  exportSegmentTiming,
  ITEM_CATALOG,
  SEAT_IDS,
  unpackMatchReplay,
  type SeatId,
} from "../../packages/protocol/src/index.ts";
import { ReplayIndex, latest } from "../../apps/arena-web/src/services/replayIndex.ts";
import { replayCinematics } from "../../apps/arena-web/src/stage/timeline.ts";
import { bySeat, resolveChampion, S16_CATALOG } from "../../apps/arena-web/src/data/catalog.ts";
import { resolveBoard } from "../../apps/arena-web/src/hud/autoBoard.ts";
import { CombatCues } from "../../apps/arena-web/src/stage/combatCues.ts";
import { BroadcastFraming } from "../../apps/arena-web/src/stage/broadcastFraming.ts";

const ROOT_DIR = fileURLToPath(new URL("../../", import.meta.url));
const BASE_DIR = process.env.V9_SERIES_DIR ?? join(ROOT_DIR, "data/showcase/series/worlds-s16-v5-coach-10bo5-gen9-showcase-bo1-r4");
const REPLAY_DIR = `${BASE_DIR}/replays/worlds-s16-v5-coach-10bo5-gen9-showcase-bo1-r4-game-1`;
const OUT_DIR = process.env.V9_OUT_DIR ?? join(ROOT_DIR, "tmp/v9");
mkdirSync(OUT_DIR, { recursive: true });

const manifest = JSON.parse(readFileSync(`${REPLAY_DIR}/manifest.json`, "utf8"));
const framesBuf = readFileSync(`${REPLAY_DIR}/frames.bin`);
const replay = unpackMatchReplay(manifest, new Uint8Array(framesBuf.buffer, framesBuf.byteOffset, framesBuf.byteLength));
const index = new ReplayIndex(replay);
const champs = bySeat((id) => resolveChampion(manifest.header.roster[id].championId, S16_CATALOG)!);

const hs1 = replayCinematics(index, undefined, champs).marks.map((m: any) => m.tick);
const segs = curateExportSegments(manifest.header, manifest.highlights ?? [], { mode: "full", speed: 1 }, hs1);
const seg = segs[0]!;
const timing = exportSegmentTiming(seg);
const dur = exportDuration(segs);
const fps = 60;
const endFrame = Math.ceil(dur * fps - 1e-9);

// Build exact monotonic tick -> videoSec lookup
const tickToVideoSecMap: Array<{ tick: number; sec: number }> = [];
for (let f = 0; f <= endFrame; f++) {
  const sec = f === endFrame ? dur : f / fps;
  const { tick } = timing.sample(sec);
  if (tickToVideoSecMap.length === 0 || tick > tickToVideoSecMap[tickToVideoSecMap.length - 1]!.tick) {
    tickToVideoSecMap.push({ tick, sec });
  }
}

function tickToVideoSec(targetTick: number): number {
  let lo = 0;
  let hi = tickToVideoSecMap.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tickToVideoSecMap[mid]!.tick < targetTick) lo = mid + 1;
    else hi = mid;
  }
  return +(tickToVideoSecMap[lo]?.sec ?? dur).toFixed(2);
}

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

const SEAT_CN: Record<SeatId, { player: string; hero: string; side: "blue" | "red"; role: string }> = {
  B1: { player: "Gemini", hero: "诺手", side: "blue", role: "上单" },
  B2: { player: "Grok", hero: "酒桶", side: "blue", role: "打野" },
  B3: { player: "Claude", hero: "阿狸", side: "blue", role: "中单" },
  B4: { player: "GPT", hero: "霞", side: "blue", role: "下路" },
  B5: { player: "Muse", hero: "布隆", side: "blue", role: "辅助" },
  R1: { player: "GLM", hero: "石头人", side: "red", role: "上单" },
  R2: { player: "千问", hero: "皇子", side: "red", role: "打野" },
  R3: { player: "DeepSeek", hero: "潘森", side: "red", role: "中单" },
  R4: { player: "Kimi", hero: "艾希", side: "red", role: "下路" },
  R5: { player: "Seed", hero: "娜美", side: "red", role: "辅助" },
};

const SPELL_CN: Record<string, string> = {
  flash: "闪现",
  ghost: "疾跑",
  ignite: "点燃",
  cleanse: "净化",
  smite: "惩戒",
  exhaust: "虚弱",
  heal: "治疗",
  barrier: "屏障",
  teleport: "TP",
};

const MONSTER_CN: Record<string, string> = {
  "blue-blue_buff": "蓝方蓝Buff",
  "blue-red_buff": "蓝方红Buff",
  "blue-gromp": "蓝方魔沼蛙",
  "blue-wolves": "蓝方三狼",
  "blue-raptors": "蓝方锋喙鸟",
  "blue-krugs": "蓝方石甲虫",
  "red-blue_buff": "红方蓝Buff",
  "red-red_buff": "红方红Buff",
  "red-gromp": "红方魔沼蛙",
  "red-wolves": "红方三狼",
  "red-raptors": "红方锋喙鸟",
  "red-krugs": "红方石甲虫",
  "upper-scuttle": "上半河蟹",
  "lower-scuttle": "下半河蟹",
  "elemental-dragon": "元素亚龙",
  voidgrubs: "虚空巢虫",
  herald: "峡谷先锋",
  baron: "纳什男爵",
};

const STRUCT_CN: Record<string, string> = {
  "blue-nexus": "蓝方主堡",
  "blue-gate-1": "蓝方门牙塔",
  "blue-gate-2": "蓝方门牙塔",
  "blue-top-outer": "蓝方上路一塔",
  "blue-top-inner": "蓝方上路二塔",
  "blue-top-inhibitor": "蓝方上路高地塔",
  "blue-top-crystal": "蓝方上路水晶",
  "blue-mid-outer": "蓝方中路一塔",
  "blue-mid-inner": "蓝方中路二塔",
  "blue-mid-inhibitor": "蓝方中路高地塔",
  "blue-mid-crystal": "蓝方中路水晶",
  "blue-bot-outer": "蓝方下路一塔",
  "blue-bot-inner": "蓝方下路二塔",
  "blue-bot-inhibitor": "蓝方下路高地塔",
  "blue-bot-crystal": "蓝方下路水晶",
  "red-nexus": "红方主堡",
  "red-gate-1": "红方门牙塔",
  "red-gate-2": "红方门牙塔",
  "red-top-outer": "红方上路一塔",
  "red-top-inner": "红方上路二塔",
  "red-top-inhibitor": "红方上路高地塔",
  "red-top-crystal": "红方上路水晶",
  "red-mid-outer": "红方中路一塔",
  "red-mid-inner": "红方中路二塔",
  "red-mid-inhibitor": "红方中路高地塔",
  "red-mid-crystal": "红方中路水晶",
  "red-bot-outer": "红方下路一塔",
  "red-bot-inner": "红方下路二塔",
  "red-bot-inhibitor": "红方下路高地塔",
  "red-bot-crystal": "红方下路水晶",
};

const ITEM_CN_MAP: Record<string, string> = {
  black_cleaver: "黑切",
  stridebreaker: "挺进破坏者",
  sterak_gage: "血手",
  plated_steelcaps: "铁板靴",
  mercury_treads: "水银鞋",
  sorcerer_shoes: "法穿鞋",
  berserker_greaves: "攻速鞋",
  ionian_boots: "明朗鞋",
  void_staff: "法穿棒",
  riftmaker: "峡谷制造者",
  lich_bane: "巫妖之祸",
  luden_echo: "卢登",
  deathcap: "大帽",
  ruined_blade: "破败",
  mortal_reminder: "凡性的提醒",
  infinity_edge: "无尽",
  runaan_hurricane: "飓风",
  sunfire_aegis: "日炎",
  thornmail: "反甲",
  randuin_omen: "兰顿",
  force_of_nature: "自然之力",
  locket: "鸟盾",
  redemption: "救赎",
  bounty_of_worlds: "云游图鉴",
  eclipse: "星蚀",
  sundered_sky: "焚天",
  guardian_angel: "复活甲",
  spear_of_shojin: "青龙刀",
  hubris: "傲慢",
  serylda_grudge: "赛瑞尔达",
  imperial_mandate: "帝国指令",
  ardent_censer: "香炉",
  staff_of_flowing_water: "流水法杖",
  youmuu_ghostblade: "幽梦",
  kraken_slayer: "海妖",
  lord_dominik: "多米尼克领主",
  phantom_dancer: "绿叉",
  trinity_force: "三相之力",
  zhonya_hourglass: "中娅沙漏",
  bf_sword: "暴风大剑",
  chain_vest: "锁子甲",
  needlessly_large_rod: "无用大棒",
  vampiric_scepter: "吸血鬼节杖",
  serrated_dirk: "锯齿短匕",
  phage: "净蚀",
  sheen: "耀光",
  last_whisper: "轻语",
  executioner_calling: "死刑宣告",
  bramble_vest: "小反甲",
  bami_cinder: "班比熔渣",
  lost_chapter: "遗失章节",
  hextech_alternator: "发电机",
  pickaxe: "十字镐",
  long_sword: "长剑",
  doran_blade: "多兰剑",
  doran_ring: "多兰戒",
  doran_shield: "多兰盾",
};

const FINISHED_TIERS = new Set(["finished", "boots"]);
const itemTierById = new Map<string, string>();
const itemNameById = new Map<string, string>();
for (const it of Object.values(ITEM_CATALOG as Record<string, any>)) {
  itemTierById.set(it.id, it.tier);
  itemNameById.set(it.id, ITEM_CN_MAP[it.id] ?? it.name ?? it.id);
}
function itemCn(id: string): string {
  return itemNameById.get(id) ?? ITEM_CN_MAP[id] ?? id;
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

function classifyMapZone(x: number, y: number, gameSec: number): string {
  if (dist(x, y, 1620, 1620) < 2800) return "蓝方高地基地";
  if (dist(x, y, 14380, 14380) < 2800) return "红方高地基地";
  if (dist(x, y, 4122, 12350) < 1750) {
    if (gameSec < 480) return "虚空巢虫坑口";
    if (gameSec < 1200) return "峡谷先锋坑口";
    return "大龙坑口";
  }
  if (dist(x, y, 11900, 3800) < 1850) return "小龙坑口";
  if (y > 13000 && x < 11500) {
    if (x < 3300) return "上路河道转角";
    if (x < 6800) return "红方上路一塔附近";
    return "红方上路二塔附近";
  }
  if (x < 3000 && y > 4500) {
    if (y > 9200) return "蓝方上路一塔附近";
    return "蓝方上路二塔附近";
  }
  if (x > 13000 && y < 11500) {
    if (y < 3300) return "下路河道转角";
    if (y < 6800) return "红方下路一塔附近";
    return "红方下路二塔附近";
  }
  if (y < 3000 && x > 4500) {
    if (x > 9200) return "蓝方下路一塔附近";
    return "蓝方下路二塔附近";
  }
  if (Math.abs(x - y) < 1850) {
    if (x < 5700) return "蓝方中路二塔附近";
    if (x < 7200) return "蓝方中路一塔附近";
    if (x <= 8800) return "中路河道交汇处";
    if (x < 10300) return "红方中路一塔附近";
    return "红方中路二塔附近";
  }
  if (Math.abs(x + y - 16000) < 1850) {
    return x < 8000 ? "巢虫/大龙侧河道" : "小龙侧河道";
  }
  if (x + y < 16000) return y > x ? "蓝方上半野区" : "蓝方下半野区";
  return y > x ? "红方上半野区" : "红方下半野区";
}

// 1. Pre-index authoritative events
const kills: any[] = [];
let bKills = 0;
let rKills = 0;
const epicObjectives: any[] = [];
const structures: any[] = [];
const turretPlates: any[] = [];
const keyCasts: any[] = [];
const recalls: any[] = [];
const allCasts: Array<{ tick: number; sec: number; seatId: SeatId; slot: string; targetId?: string }> = [];

for (const ev of manifest.events as any[]) {
  const vSec = tickToVideoSec(ev.tick);
  const gSec = +(ev.tick / 20).toFixed(1);
  if (ev.kind === "kill") {
    if (SEAT_CN[ev.killer as SeatId]?.side === "blue") bKills++;
    else rKills++;
    kills.push({
      killNo: kills.length + 1,
      tick: ev.tick,
      gameSec: gSec,
      gameClock: fmtClock(gSec),
      videoSec: vSec,
      killer: ev.killer,
      killerCn: `${SEAT_CN[ev.killer as SeatId].player}(${SEAT_CN[ev.killer as SeatId].hero})`,
      victim: ev.victim,
      victimCn: `${SEAT_CN[ev.victim as SeatId].player}(${SEAT_CN[ev.victim as SeatId].hero})`,
      assists: ev.assists ?? [],
      zone: classifyMapZone(ev.position.x, ev.position.y, gSec),
      scoreAfter: `${bKills}:${rKills}`,
      streak: ev.streak ?? 1,
      bountyGold: ev.bountyGold ?? 0,
    });
  } else if (ev.kind === "epic_objective") {
    epicObjectives.push({
      objNo: epicObjectives.length + 1,
      tick: ev.tick,
      gameSec: gSec,
      gameClock: fmtClock(gSec),
      videoSec: vSec,
      monster: ev.monster,
      element: ev.element ?? null,
      soulElement: ev.soulElement ?? null,
      slayer: ev.slayer,
      slayerCn: `${SEAT_CN[ev.slayer as SeatId].player}(${SEAT_CN[ev.slayer as SeatId].hero})`,
      side: ev.creditedSide,
      stolen: !!ev.stolen,
    });
  } else if (ev.kind === "structure_destroyed") {
    structures.push({
      tick: ev.tick,
      gameSec: gSec,
      gameClock: fmtClock(gSec),
      videoSec: vSec,
      structureId: ev.structureId,
      structureCn: STRUCT_CN[ev.structureId] ?? ev.structureId,
      creditedSide: ev.creditedSide,
    });
  } else if (ev.kind === "turret_plate") {
    turretPlates.push({
      tick: ev.tick,
      gameSec: gSec,
      gameClock: fmtClock(gSec),
      videoSec: vSec,
      structureId: ev.structureId,
      structureCn: STRUCT_CN[ev.structureId] ?? ev.structureId,
      platesRemaining: ev.platesRemaining,
      creditedSide: ev.creditedSide,
    });
  } else if (ev.kind === "cast") {
    allCasts.push({
      tick: ev.tick,
      sec: vSec,
      seatId: ev.seatId,
      slot: ev.slot,
      targetId: ev.targetId,
    });
    if (ev.slot === "R" || ev.slot === "SUMMONER_1" || ev.slot === "SUMMONER_2") {
      let spellName = ev.slot;
      if (ev.slot === "R") {
        spellName = "R大招";
      } else {
        const sp = manifest.header.draft.assignments[ev.seatId].summonerSpells[ev.slot === "SUMMONER_1" ? 0 : 1];
        spellName = SPELL_CN[sp] ?? sp;
      }
      keyCasts.push({
        tick: ev.tick,
        gameSec: gSec,
        videoSec: vSec,
        seatId: ev.seatId,
        heroCn: SEAT_CN[ev.seatId as SeatId].hero,
        slot: ev.slot,
        spellName,
        targetId: ev.targetId ?? null,
      });
    }
  } else if (ev.kind === "emote" && ev.emote === "recall") {
    recalls.push({
      tick: ev.tick,
      gameSec: gSec,
      videoSec: vSec,
      seatId: ev.seatId,
      heroCn: SEAT_CN[ev.seatId as SeatId].hero,
      zone: classifyMapZone(ev.position.x, ev.position.y, gSec),
    });
  }
}

// Track finished/boot/key item acquisitions
const itemAcquisitions: any[] = [];
const prevItemsBySeat: Record<string, Set<string>> = {};
for (const sid of SEAT_IDS) prevItemsBySeat[sid] = new Set();
for (const ev of manifest.events as any[]) {
  if (ev.kind !== "hero_stats") continue;
  const sid = ev.seatId as SeatId;
  const curIds = new Set<string>(
    (ev.inventory ?? []).filter((x: any) => x && x.itemId).map((x: any) => String(x.itemId))
  );
  for (const id of curIds) {
    if (!prevItemsBySeat[sid]!.has(id)) {
      const tier = itemTierById.get(id) ?? "basic";
      if (FINISHED_TIERS.has(tier) || ["bf_sword", "needlessly_large_rod", "serrated_dirk", "lost_chapter", "last_whisper", "bramble_vest", "bami_cinder"].includes(id)) {
        itemAcquisitions.push({
          tick: ev.tick,
          gameSec: +(ev.tick / 20).toFixed(1),
          gameClock: fmtClock(ev.tick / 20),
          videoSec: tickToVideoSec(ev.tick),
          seatId: sid,
          playerCn: SEAT_CN[sid].player,
          heroCn: SEAT_CN[sid].hero,
          itemId: id,
          itemCn: itemCn(id),
          tier,
        });
      }
    }
  }
  prevItemsBySeat[sid] = curIds;
}

const monsterEntities = (index.replay.entities as any[])
  .map((e, idx) => ({ e, idx }))
  .filter(({ e }) => e.kind === "monster");
const structEntities = (index.replay.entities as any[])
  .map((e, idx) => ({ e, idx }))
  .filter(({ e }) => e.kind === "structure");
const minionEntities = (index.replay.entities as any[])
  .map((e, idx) => ({ e, idx }))
  .filter(({ e }) => e.kind === "minion");

const econSamples: Array<{ tick: number; goldDiff: number }> = manifest.economySamples ?? [];
function getGoldDiff(tick: number): number {
  let lo = 0;
  let hi = econSamples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (econSamples[mid]!.tick <= tick) lo = mid;
    else hi = mid - 1;
  }
  return econSamples[lo]?.goldDiff ?? 0;
}

function getDragonScore(sec: number): { blue: number; red: number } {
  let blue = 0;
  let red = 0;
  for (const o of epicObjectives) {
    if (o.videoSec <= sec && o.monster === "elemental_dragon") {
      if (o.side === "blue") blue++;
      else red++;
    }
  }
  return { blue, red };
}

function getBaronState(gameSec: number): string {
  if (gameSec < 1200) return `未刷新(20:00刷新)`;
  return "存活(全剧从未阵亡)";
}

function laneProgress(lane: "top" | "mid" | "bot", x: number, y: number): number {
  if (lane === "mid") return Math.max(0, Math.min(1, ((x + y) / 2 - 2000) / 12000));
  if (lane === "top") {
    const d = Math.max(0, y - 1620) + Math.max(0, x - 1620);
    return Math.max(0, Math.min(1, d / 25520));
  }
  const d = Math.max(0, x - 1620) + Math.max(0, y - 1620);
  return Math.max(0, Math.min(1, d / 25520));
}

function describeClashFront(blueProgs: number[], redProgs: number[]): string {
  if (!blueProgs.length && !redProgs.length) return "无兵线";
  const bFront = blueProgs.length ? Math.max(...blueProgs) : 0.5;
  const rFront = redProgs.length ? Math.min(...redProgs) : 0.5;
  const clash = blueProgs.length && redProgs.length ? (bFront + rFront) / 2 : blueProgs.length ? bFront : rFront;
  if (clash >= 0.72) return "压到红方高地/二塔前";
  if (clash >= 0.58) return "蓝推至红方一塔前";
  if (clash <= 0.28) return "压到蓝方高地/二塔前";
  if (clash <= 0.42) return "红推至蓝方一塔前";
  return "中线河道口僵持";
}

const baseHp = bySeat((id) => champs[id].baseStats.health);
const combat = new CombatCues(index, baseHp, champs);
const framing = new BroadcastFraming(index, combat, champs);
framing.camera.aspect = 16 / 9;
framing.camera.updateProjectionMatrix();

const timeline: any[] = [];
const monsterDeaths: any[] = [];
const prevMonsterAlive = new Map<string, boolean>();
const prevMonsterHp = new Map<string, number>();
const prevStructHp = new Map<string, number>();

let prevSec = 0;
let castCursor = 0;
let lastCamPos: [number, number] = [1620, 1620];
let pendingJump = false;

for (let frame = 0; frame <= endFrame; frame++) {
  const sec = frame === endFrame ? dur : frame / fps;
  const { tick, cinematicStrength, finaleSeconds } = timing.sample(sec);
  const seat = resolveBoard("auto", index, tick, "B3").seat;
  const states = index.frame(tick);
  const view = framing.sample(tick, frame === 0 ? 0 : sec - prevSec, "auto", seat, states, {
    cinematic: true,
    cinematicStrength,
    finaleSeconds,
  });
  prevSec = sec;
  if (view.jumped) pendingJump = true;

  if (frame % 30 !== 0) continue; // 0.5s sample
  const gameSec = +(tick / 20).toFixed(1);

  const visibleSeats: SeatId[] = [];
  const centerSeats: SeatId[] = [];
  const deadSeats: SeatId[] = [];
  const heroes: Record<string, any> = {};

  for (const id of SEAT_IDS) {
    const hs = states[index.heroes[id]];
    const st = latest(index.stats[id], tick);
    const alive = !!(hs && hs.hp > 0 && hs.pose !== "dead");
    if (!alive) deadSeats.push(id);
    let inView = false;
    let inCenter = false;
    if (alive && hs) {
      const pv = view.projectViewport(hs, 0.4);
      inView = pv.inView;
      inCenter = pv.inView && Math.abs(pv.ndcX) <= 0.65 && Math.abs(pv.ndcY) <= 0.68;
      if (inView) visibleSeats.push(id);
      if (inCenter) centerSeats.push(id);
    }
    const maxHp = st?.maxHp ?? baseHp[id];
    const invIds = ((st as any)?.inventory ?? []).filter((x: any) => x && x.itemId).map((x: any) => String(x.itemId));
    heroes[id] = {
      alive,
      inView,
      inCenter,
      hpPct: alive && hs ? Math.round((hs.hp / Math.max(1, maxHp)) * 100) : 0,
      level: st?.level ?? 1,
      cs: st?.cs ?? 0,
      x: hs ? Math.round(hs.x) : 0,
      y: hs ? Math.round(hs.y) : 0,
      zone: hs && alive ? classifyMapZone(hs.x, hs.y, gameSec) : "泉水读秒",
      pose: hs?.pose ?? "dead",
      items: invIds,
    };
  }

  // Exact engine-space camera focus: framing.desired (native Vec2) or average of centerSeats
  let cx = lastCamPos[0];
  let cy = lastCamPos[1];
  if (framing.desired && Number.isFinite(framing.desired.x)) {
    cx = Math.round(framing.desired.x);
    cy = Math.round(framing.desired.y);
  } else if (centerSeats.length > 0) {
    cx = Math.round(centerSeats.reduce((s, id) => s + heroes[id].x, 0) / centerSeats.length);
    cy = Math.round(centerSeats.reduce((s, id) => s + heroes[id].y, 0) / centerSeats.length);
  } else if (visibleSeats.length > 0) {
    cx = Math.round(visibleSeats.reduce((s, id) => s + heroes[id].x, 0) / visibleSeats.length);
    cy = Math.round(visibleSeats.reduce((s, id) => s + heroes[id].y, 0) / visibleSeats.length);
  }
  const camMoved = dist(cx, cy, lastCamPos[0], lastCamPos[1]);
  lastCamPos = [cx, cy];
  const camZone = classifyMapZone(cx, cy, gameSec);

  // Recent casts in [tick - 60, tick]
  while (castCursor < allCasts.length && allCasts[castCursor]!.tick < tick - 60) {
    castCursor++;
  }
  const monsterAttackers = new Map<string, Set<SeatId>>();
  const structAttackers = new Map<string, Set<SeatId>>();
  const heroPvpCasts = new Map<string, Set<string>>();
  for (let k = castCursor; k < allCasts.length; k++) {
    const c = allCasts[k]!;
    if (c.tick > tick) break;
    if (c.targetId) {
      if (MONSTER_CN[c.targetId]) {
        if (!monsterAttackers.has(c.targetId)) monsterAttackers.set(c.targetId, new Set());
        monsterAttackers.get(c.targetId)!.add(c.seatId);
      } else if (STRUCT_CN[c.targetId]) {
        if (!structAttackers.has(c.targetId)) structAttackers.set(c.targetId, new Set());
        structAttackers.get(c.targetId)!.add(c.seatId);
      } else if ((SEAT_IDS as readonly string[]).includes(c.targetId) && c.slot !== "AA" && visibleSeats.includes(c.seatId)) {
        const key = `${c.seatId}->${c.targetId}`;
        if (!heroPvpCasts.has(key)) heroPvpCasts.set(key, new Set());
        heroPvpCasts.get(key)!.add(c.slot);
      }
    }
  }

  const monstersActive: any[] = [];
  for (const { e, idx } of monsterEntities) {
    const ms = states[idx];
    const alive = !!(ms && ms.hp > 0 && ms.pose !== "dead");
    const wasAlive = prevMonsterAlive.get(e.id) ?? false;
    const prevHp = prevMonsterHp.get(e.id) ?? (ms?.hp ?? 0);
    const hp = alive ? Math.round(ms.hp) : 0;
    const atk = [...(monsterAttackers.get(e.id) ?? [])];
    if (wasAlive && !alive) {
      monsterDeaths.push({
        tick: +tick.toFixed(1),
        gameSec,
        gameClock: fmtClock(gameSec),
        videoSec: +sec.toFixed(2),
        monsterId: e.id,
        monsterCn: MONSTER_CN[e.id] ?? e.id,
        attackers: atk,
      });
    }
    prevMonsterAlive.set(e.id, alive);
    prevMonsterHp.set(e.id, hp);
    if (alive && ms) {
      const pv = view.projectViewport(ms, 0.9);
      const hpDrop = Math.max(0, prevHp - hp);
      if ((pv.inView && (hpDrop > 0 || atk.length > 0)) || (pv.inView && ["elemental_dragon", "voidgrubs", "herald", "baron"].includes(e.monsterKind))) {
        monstersActive.push({ id: e.id, cn: MONSTER_CN[e.id] ?? e.id, inView: pv.inView, hp, hpDrop, attackers: atk });
      }
    }
  }

  const structsDamaged: any[] = [];
  for (const { e, idx } of structEntities) {
    const ss = states[idx];
    const hp = ss && ss.hp > 0 ? Math.round(ss.hp) : 0;
    const prevHp = prevStructHp.get(e.id) ?? hp;
    const drop = Math.max(0, prevHp - hp);
    prevStructHp.set(e.id, hp);
    const atk = [...(structAttackers.get(e.id) ?? [])];
    if (ss && ss.hp > 0) {
      const pv = view.projectViewport(ss, 0.9);
      if (drop > 0 || atk.length > 0) {
        structsDamaged.push({ id: e.id, cn: STRUCT_CN[e.id] ?? e.id, inView: pv.inView, hp, hpDrop: drop, attackers: atk });
      }
    }
  }

  let lanes: Record<string, string> | undefined;
  if (frame % 60 === 0) {
    const bP: Record<"top" | "mid" | "bot", number[]> = { top: [], mid: [], bot: [] };
    const rP: Record<"top" | "mid" | "bot", number[]> = { top: [], mid: [], bot: [] };
    for (const { e, idx } of minionEntities) {
      const ms = states[idx];
      if (!ms || ms.hp <= 0 || ms.pose === "dead") continue;
      const ln = e.lane as "top" | "mid" | "bot";
      if (!ln) continue;
      const p = laneProgress(ln, ms.x, ms.y);
      if (e.side === "blue") bP[ln].push(p);
      else rP[ln].push(p);
    }
    lanes = {
      top: describeClashFront(bP.top, rP.top),
      mid: describeClashFront(bP.mid, rP.mid),
      bot: describeClashFront(bP.bot, rP.bot),
    };
  }

  timeline.push({
    sec: +sec.toFixed(2),
    gameSec,
    gameClock: fmtClock(gameSec),
    tick: +tick.toFixed(1),
    camCenter: [cx, cy],
    camZone,
    camJumped: pendingJump || camMoved > 2200,
    visibleSeats,
    centerSeats,
    deadSeats,
    blueVisCount: visibleSeats.filter((s) => s.startsWith("B")).length,
    redVisCount: visibleSeats.filter((s) => s.startsWith("R")).length,
    boardSeat: seat,
    combatHeat: +view.viewportCombatHeat.toFixed(2),
    goldDiff: getGoldDiff(tick),
    dragons: getDragonScore(sec),
    baronState: getBaronState(gameSec),
    heroes,
    pvpCasts: [...heroPvpCasts.entries()].map(([k, v]) => `${k}(${[...v].join(",")})`),
    monstersActive,
    structsDamaged,
    lanes,
  });
  pendingJump = false;
}

// Segment into REAL OB Camera Shots!
const shots: any[] = [];
let curShot: any = null;
for (const row of timeline) {
  const shouldSplit =
    !curShot ||
    (row.camJumped && row.sec - curShot.startSec >= 1.5) ||
    row.sec - curShot.startSec >= 16.0 ||
    (row.camZone !== curShot.zone && row.sec - curShot.startSec >= 3.0 && dist(row.camCenter[0], row.camCenter[1], curShot.startCam[0], curShot.startCam[1]) > 1700);

  if (shouldSplit) {
    if (curShot) {
      curShot.endSec = row.sec;
      curShot.durSec = +(curShot.endSec - curShot.startSec).toFixed(2);
      shots.push(curShot);
    }
    curShot = {
      shotId: shots.length + 1,
      startSec: row.sec,
      endSec: row.sec,
      durSec: 0,
      zone: row.camZone,
      startCam: row.camCenter,
      maxHeat: row.combatHeat,
      visCounts: {} as Record<string, number>,
      centerCounts: {} as Record<string, number>,
      samples: [row],
    };
  } else {
    curShot.maxHeat = Math.max(curShot.maxHeat, row.combatHeat);
    curShot.samples.push(row);
  }
  for (const s of row.visibleSeats) curShot.visCounts[s] = (curShot.visCounts[s] ?? 0) + 1;
  for (const s of row.centerSeats) curShot.centerCounts[s] = (curShot.centerCounts[s] ?? 0) + 1;
}
if (curShot) {
  curShot.endSec = dur;
  curShot.durSec = +(curShot.endSec - curShot.startSec).toFixed(2);
  shots.push(curShot);
}

// Build compact shots with rich ground truth
const compactShots = shots.map((sh) => {
  const first = sh.samples[0];
  const last = sh.samples[sh.samples.length - 1];
  const mid = sh.samples[Math.floor(sh.samples.length / 2)];
  const visibleSeats = Object.keys(sh.visCounts).sort();
  // Peak simultaneous visible counts
  const maxBlue = Math.max(...sh.samples.map((r: any) => r.blueVisCount));
  const maxRed = Math.max(...sh.samples.map((r: any) => r.redVisCount));
  const deadUnion = [...new Set(sh.samples.flatMap((r: any) => r.deadSeats))].sort();

  const heroSummaries: Record<string, string> = {};
  for (const sid of visibleSeats) {
    const hRows = sh.samples.map((r: any) => r.heroes[sid]).filter((h: any) => h.inView);
    if (!hRows.length) continue;
    const hps = hRows.map((h: any) => h.hpPct);
    const finItems = (hRows[hRows.length - 1].items as string[])
      .filter((id) => FINISHED_TIERS.has(itemTierById.get(id) ?? ""))
      .map((id) => itemCn(id));
    const itemTag = finItems.length ? ` 装[${finItems.join("+")}]` : "";
    heroSummaries[sid] = `Lv${hRows[hRows.length - 1].level} ${hps[0]}%->${hps[hps.length - 1]}%(min${Math.min(...hps)}%)@${hRows[0].zone}${itemTag}`;
  }

  const monsterFights = new Map<string, { cn: string; attackers: Set<string>; minHp: number; maxHp: number; dropped: number }>();
  for (const r of sh.samples) {
    for (const m of r.monstersActive) {
      if (m.inView && (m.hpDrop > 0 || m.attackers.length > 0)) {
        if (!monsterFights.has(m.id)) monsterFights.set(m.id, { cn: m.cn, attackers: new Set(), minHp: m.hp, maxHp: m.hp, dropped: 0 });
        const mf = monsterFights.get(m.id)!;
        for (const a of m.attackers) mf.attackers.add(a);
        mf.minHp = Math.min(mf.minHp, m.hp);
        mf.maxHp = Math.max(mf.maxHp, m.hp);
        mf.dropped += m.hpDrop;
      }
    }
  }

  const structFights = new Map<string, { cn: string; attackers: Set<string>; startHp: number; endHp: number; dropped: number }>();
  for (const r of sh.samples) {
    for (const st of r.structsDamaged) {
      if (st.inView && (st.hpDrop > 0 || st.attackers.length > 0)) {
        if (!structFights.has(st.id)) structFights.set(st.id, { cn: st.cn, attackers: new Set(), startHp: st.hp, endHp: st.hp, dropped: 0 });
        const sf = structFights.get(st.id)!;
        for (const a of st.attackers) sf.attackers.add(a);
        sf.endHp = st.hp;
        sf.dropped += st.hpDrop;
      }
    }
  }

  const pvpSet = new Set<string>();
  for (const r of sh.samples) {
    for (const pc of r.pvpCasts) pvpSet.add(pc);
  }

  const shotKills = kills.filter((k) => k.videoSec >= sh.startSec && k.videoSec <= sh.endSec);
  const shotEpics = epicObjectives.filter((o) => o.videoSec >= sh.startSec && o.videoSec <= sh.endSec);
  const shotStructs = structures.filter((s) => s.videoSec >= sh.startSec && s.videoSec <= sh.endSec);
  const shotPlates = turretPlates.filter((p) => p.videoSec >= sh.startSec && p.videoSec <= sh.endSec);
  const shotCasts = keyCasts.filter((c) => c.videoSec >= sh.startSec && c.videoSec <= sh.endSec && visibleSeats.includes(c.seatId));
  const shotRecalls = recalls.filter((rc) => rc.videoSec >= sh.startSec && rc.videoSec <= sh.endSec && visibleSeats.includes(rc.seatId));
  const shotItems = itemAcquisitions.filter((it) => it.videoSec >= sh.startSec && it.videoSec <= sh.endSec);
  const shotMDeaths = monsterDeaths.filter((md) => md.videoSec >= sh.startSec && md.videoSec <= sh.endSec);

  const laneSnap = sh.samples.find((r: any) => r.lanes)?.lanes ?? null;

  return {
    shotId: sh.shotId,
    startSec: sh.startSec,
    endSec: sh.endSec,
    durSec: sh.durSec,
    gameClock: `${first.gameClock}..${last.gameClock}`,
    zone: mid.camZone,
    maxHeat: sh.maxHeat,
    goldDiff: last.goldDiff,
    dragons: last.dragons,
    baronState: last.baronState,
    maxBlueVis: maxBlue,
    maxRedVis: maxRed,
    visibleSeats,
    centerSeats: Object.keys(sh.centerCounts).sort(),
    deadSeats: deadUnion,
    heroSummaries,
    pvpCasts: [...pvpSet].slice(0, 10),
    lanes: laneSnap,
    monsterFights: [...monsterFights.entries()].map(([id, v]) => ({
      id,
      cn: v.cn,
      attackers: [...v.attackers],
      hpRange: `${v.maxHp}->${v.minHp}`,
      dropped: v.dropped,
    })),
    structFights: [...structFights.entries()].map(([id, v]) => ({
      id,
      cn: v.cn,
      attackers: [...v.attackers],
      hpRange: `${v.startHp}->${v.endHp}`,
      dropped: v.dropped,
    })),
    kills: shotKills,
    epics: shotEpics,
    structures: shotStructs,
    plates: shotPlates,
    keyCasts: shotCasts,
    recalls: shotRecalls,
    items: shotItems,
    monsterDeaths: shotMDeaths,
  };
});

const ledger = {
  matchId: manifest.header.matchId ?? "worlds-s16-v5-coach-10bo5-gen9-showcase-bo1-r4-game-1",
  durationSec: +dur.toFixed(3),
  seatInfo: SEAT_CN,
  events: { kills, epicObjectives, structures, turretPlates, keyCasts, recalls, itemAcquisitions, monsterDeaths },
  shots: compactShots,
  timeline,
};
writeFileSync(`${OUT_DIR}/v9_causal_ledger.json`, JSON.stringify(ledger));

// Export 8 chapter shot sheets
const CHAPTERS = [
  [1, 0.0, 360.0],
  [2, 360.0, 720.0],
  [3, 720.0, 1080.0],
  [4, 1080.0, 1440.0],
  [5, 1440.0, 1800.0],
  [6, 1800.0, 2160.0],
  [7, 2160.0, 2520.0],
  [8, 2520.0, 2884.25],
] as const;

const ROSTER_BANNER = `=== 本局10人唯一阵容真值白名单（严禁出现任何第11个英雄如泰坦等！）===
- 蓝方 A M L（左下基地）：
  - B1 上单：诺手 / 德莱厄斯 = Gemini（闪现+疾跑）
  - B2 打野：酒桶 / 古拉加斯 = Grok（闪现+惩戒，法强路线）
  - B3 中单：阿狸 / 狐狸 = Claude（闪现+点燃，纯法强无金身）
  - B4 下路：霞 = G P T（闪现+净化）
  - B5 辅助：布隆 = Muse
- 红方 C N L（右上基地）：
  - R1 上单：石头人 / 墨菲特 = G L M（纯护甲前排）
  - R2 打野：皇子 / 嘉文四世 = 千问（中文稿一律写「千问」，严禁出现英文 Qwen！）
  - R3 中单：潘森 = DeepSeek（闪现+点燃）
  - R4 下路：艾希 / 寒冰 = Kimi
  - R5 辅助：娜美 = Seed
`;

for (const [ch, tLo, tHi] of CHAPTERS) {
  const chShots = compactShots.filter((s) => s.endSec > tLo && s.startSec < tHi);
  const out: string[] = [
    `=== 第 ${ch} 章 权威逐镜头真值分镜账本 [${tLo.toFixed(1)}s .. ${tHi.toFixed(2)}s] (${fmtClock(tLo)} .. ${fmtClock(tHi)}) ===`,
    ROSTER_BANNER.trim(),
    "【铁律】严格只讲当前镜头已经发生且写在账本里的事实！",
    "1) 画面外的人严禁当当前画面实时解说；读秒阵亡的人严禁当活人上场解说！",
    "2) 屏幕人数严格核对「蓝X人+红Y人」，绝不准把3人说成4人、2人说成1人、或虚构5人/10人集结！",
    "3) 所有切镜出场、大招、闪现、击杀、拿龙、破塔、掉塔皮、野怪死亡，台词 startSec 必须晚于真实发生时间 >= +0.30s！",
    "4) 大龙 20:00 才刷新且本局从未阵亡！塔皮全场仅有 6 次真事件！装备严格以账本标注为准！",
    "",
  ];
  for (const sh of chShots) {
    const visStr = sh.visibleSeats
      .map((s: SeatId) => `${s}:${SEAT_CN[s].hero}(${SEAT_CN[s].player})[${sh.heroSummaries[s] ?? ""}]`)
      .join(" | ");
    const gd = sh.goldDiff >= 0 ? `蓝+${(sh.goldDiff / 1000).toFixed(1)}k` : `红+${(-sh.goldDiff / 1000).toFixed(1)}k`;
    const deadStr = sh.deadSeats.length ? ` | 读秒阵亡:${sh.deadSeats.map((s: SeatId) => `${s}:${SEAT_CN[s].hero}`).join(",")}` : "";
    out.push(
      `--- Shot #${sh.shotId} | V=${sh.startSec.toFixed(1)}s..${sh.endSec.toFixed(1)}s (${sh.durSec.toFixed(1)}s) | 局内 ${sh.gameClock} | 镜头区:${sh.zone} | 蓝${sh.maxBlueVis}人+红${sh.maxRedVis}人 | 热度=${sh.maxHeat} | 经济=${gd} | 小龙 蓝${sh.dragons.blue}:红${sh.dragons.red} | 大龙:${sh.baronState}${deadStr} ---`
    );
    out.push(`  屏幕可见: ${visStr || "(空镜/兵线)"}`);
    if (sh.lanes) out.push(`  三路兵线前线: 上=${sh.lanes.top} | 中=${sh.lanes.mid} | 下=${sh.lanes.bot}`);
    if (sh.pvpCasts.length) out.push(`  英雄交火方向: ${sh.pvpCasts.join(", ")}`);
    if (sh.monsterFights.length) {
      const mStr = sh.monsterFights
        .map((m: any) => `${m.cn}(HP ${m.hpRange}, 真实攻击者=${m.attackers.map((a: SeatId) => `${a}:${SEAT_CN[a].hero}`).join("+") || "无"})`)
        .join("; ");
      out.push(`  野怪交战真值: ${mStr}`);
    }
    if (sh.structFights.length) {
      const sStr = sh.structFights
        .map((st: any) => `${st.cn}(HP ${st.hpRange}, 掉血=${st.dropped}, 拆塔者=${st.attackers.map((a: SeatId) => `${a}:${SEAT_CN[a].hero}`).join("+") || "小兵"})`)
        .join("; ");
      out.push(`  防御塔掉血真值: ${sStr}`);
    }
    for (const c of sh.keyCasts) {
      out.push(`  [技能 V=${c.videoSec.toFixed(2)}s] ${c.seatId}:${c.heroCn} 施放 ${c.spellName}${c.targetId ? ` -> ${c.targetId}` : ""}`);
    }
    for (const rc of sh.recalls) {
      out.push(`  [回城 V=${rc.videoSec.toFixed(2)}s] ${rc.seatId}:${rc.heroCn} 在${rc.zone}按回城`);
    }
    for (const p of sh.plates) {
      out.push(`  [★真实塔皮 V=${p.videoSec.toFixed(2)}s] ${p.creditedSide === "blue" ? "蓝方" : "红方"}拆掉 ${p.structureCn} 一层镀层(余${p.platesRemaining}层)`);
    }
    for (const md of sh.monsterDeaths) {
      out.push(`  [野怪死亡 V=${md.videoSec.toFixed(2)}s] ${md.monsterCn} 阵亡 (攻击者=${md.attackers.map((a: SeatId) => `${a}:${SEAT_CN[a].hero}`).join("+") || "未知"})`);
    }
    for (const o of sh.epics) {
      out.push(`  [★★史诗野怪 V=${o.videoSec.toFixed(2)}s] ${o.side === "blue" ? "蓝方" : "红方"} ${o.slayerCn} 拿下 ${o.monster}${o.element ? `(${o.element})` : ""}${o.soulElement ? `【${o.soulElement}龙魂】` : ""}`);
    }
    for (const st of sh.structures) {
      out.push(`  [★★破塔 V=${st.videoSec.toFixed(2)}s] ${st.creditedSide === "blue" ? "蓝方" : "红方"}摧毁 ${st.structureCn}`);
    }
    for (const k of sh.kills) {
      out.push(`  [★★★击杀 #${k.killNo} V=${k.videoSec.toFixed(2)}s] ${k.killerCn} 击杀 ${k.victimCn} @${k.zone} (比分 ${k.scoreAfter}, 连杀=${k.streak})`);
    }
    for (const it of sh.items) {
      out.push(`  [新装备 V=${it.videoSec.toFixed(2)}s] ${it.seatId}:${it.heroCn}(${it.playerCn}) 购入 ${it.itemCn}`);
    }
  }
  writeFileSync(`${OUT_DIR}/shot_sheet_ch${ch}.txt`, out.join("\n") + "\n", "utf8");
}

console.log(`SUCCESS v9.2! shots=${compactShots.length}, timeline=${timeline.length}, kills=${kills.length}, epics=${epicObjectives.length}, structs=${structures.length}, plates=${turretPlates.length}`);
