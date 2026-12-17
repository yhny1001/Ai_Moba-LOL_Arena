import { RIFT_MAP_SPEC, seatsForSide, sideOf } from '@arena/protocol';
import type { MatchReplayPackage, ReplayEvent, SeatId, Side } from '@arena/protocol';
import { bySeat } from '../data/catalog.js';
import { upper } from '../data/demo-replay.js';
import { elementNames, monsterNames } from './matchReport.js';

export const BANNER_TICKS = 60;
const FEED_TICKS = 95;
export const announcementRanks = {
  'OBJECTIVE STOLEN': 100, ACE: 99, 'PENTA KILL': 98, 'DRAGON SOUL': 95, 'ELDER SLAIN': 94,
  'BARON SLAIN': 93, 'FIRST BLOOD': 92, 'FIRST TOWER': 91, 'QUADRA KILL': 80, 'TRIPLE KILL': 79,
  SHUTDOWN: 78, 'RIFT TRANSFORM': 77, 'INHIBITOR DOWN': 76, 'DRAGON SLAIN': 75, 'HERALD SLAIN': 74, 'VOIDGRUBS SLAIN': 73,
  'DOUBLE KILL': 60, LEGENDARY: 58, GODLIKE: 57, DOMINATING: 56, UNSTOPPABLE: 55, RAMPAGE: 54,
  'KILLING SPREE': 53, 'SOLO KILL': 42, TAKEDOWN: 41, EXECUTED: 40, 'TURRET DOWN': 39,
} as const;
type Tag = keyof typeof announcementRanks;
type EventOf<K> = Extract<ReplayEvent, { kind: K }>;
type Title = readonly [Tag, string];
const combos: readonly Title[] = [
  ['DOUBLE KILL', '双杀'], ['TRIPLE KILL', '三杀'], ['QUADRA KILL', '四杀'], ['PENTA KILL', '五杀'],
];
const sprees: readonly Title[] = [
  ['KILLING SPREE', '大杀特杀'], ['RAMPAGE', '主宰比赛'], ['UNSTOPPABLE', '无人能挡'],
  ['DOMINATING', '横扫千军'], ['GODLIKE', '接近神了'], ['LEGENDARY', '超神'],
];
const sites = new Map(RIFT_MAP_SPEC.structures.map(site => [site.id, site]));
const lanes = { top: '上路', mid: '中路', bot: '下路' };
const tiers = { outer: '外塔', inner: '二塔', inhibitor: '高地塔', nexus: '门牙塔' };
export const factionName = (side: Side) => side === 'blue' ? '蓝方' : '红方';

export interface Announcement {
  id: number;
  tick: number;
  side: Side;
  tag: Tag;
  secondaryTags?: readonly Tag[];
  title: string;
  detail: string;
  actor?: SeatId;
  victim?: SeatId;
  icon?: string;
  assists: readonly SeatId[];
  bounty?: number;
}

function objective(e: EventOf<'epic_objective'>, dragons: Record<Side, number>) {
  const monster = e.element ? elementNames[e.element] + '亚龙' : monsterNames[e.monster];
  const soul = e.monster === 'elemental_dragon' && ++dragons[e.creditedSide] === 4;
  const soulElement = e.soulElement ?? (soul ? e.element : undefined);
  const changes = [e.riftElement && elementNames[e.riftElement] + '峡谷变身', soulElement && elementNames[soulElement] + '龙魂成型'].filter(Boolean);
  const names = { voidgrubs: '抢虚空巢虫', herald: '抢先锋', baron: '抢大龙', elder_dragon: '抢远古龙', elemental_dragon: '抢龙' };
  const normal = { voidgrubs: 'VOIDGRUBS SLAIN', herald: 'HERALD SLAIN', baron: 'BARON SLAIN', elder_dragon: 'ELDER SLAIN', elemental_dragon: 'DRAGON SLAIN' } as const;
  const [tag, title]: Title = e.stolen ? ['OBJECTIVE STOLEN', names[e.monster]]
    : soulElement ? ['DRAGON SOUL', elementNames[soulElement] + '龙魂']
    : e.riftElement ? ['RIFT TRANSFORM', '元素峡谷变身']
    : [normal[e.monster], monster];
  const tags: Tag[] = [normal[e.monster]];
  if (soulElement) tags.push('DRAGON SOUL');
  if (e.riftElement) tags.push('RIFT TRANSFORM');
  const iconElement = tag === 'DRAGON SOUL' ? soulElement : e.element;
  return { tag, title, secondaryTags: tags.filter(t => t !== tag), actor: e.slayer, side: e.creditedSide,
    detail: [factionName(e.creditedSide) + (e.stolen ? '抢下' : '击杀') + (e.monster === 'voidgrubs' && e.monsterId ? '一只' : '') + monster, ...changes].join(' · '),
    icon: iconElement ? 'dragon_' + iconElement : e.monster === 'elder_dragon' ? 'obj_elder' : e.monster === 'voidgrubs' && !e.monsterId ? 'obj_herald' : 'obj_' + e.monster };
}

export function structureAnnouncement(e: EventOf<'structure_destroyed'>, first: boolean) {
  const site = sites.get(e.structureId);
  if (!site || site.kind === 'nexus') return;
  const inhibitor = site.kind === 'inhibitor';
  const target = (site.lane ? lanes[site.lane] : '') + (inhibitor ? '高地水晶' : tiers[site.tier]);
  const [tag, title]: Title = inhibitor ? ['INHIBITOR DOWN', target] : first ? ['FIRST TOWER', '一血塔'] : ['TURRET DOWN', target];
  return { tag, title, side: e.creditedSide, icon: inhibitor ? 'inhibitor' : 'turret',
    detail: factionName(e.creditedSide) + (inhibitor ? '攻破' : '摧毁') + target };
}

/** Source order also breaks ties between simultaneous replay events. */
export function announcementTrack(replay: Pick<MatchReplayPackage, 'events' | 'header'>): Announcement[] {
  const rows: Announcement[] = [];
  const chains = new Map<SeatId, { tick: number; count: number }>();
  const deadUntil = bySeat(() => 0);
  const streaks = bySeat(() => 0);
  const dragons = { blue: 0, red: 0 };
  let firstBlood = true, firstTower = true;
  for (const e of replay.events) {
    const base = { tick: e.tick, id: rows.length, assists: [] };
    if (e.kind === 'hero_stats') {
      deadUntil[e.seatId] = e.tick + e.respawnTicksRemaining;
    } else if (e.kind === 'kill') {
      // Death lasts at least ten seconds; the next 10s stats sample supplies the exact respawn.
      deadUntil[e.victim] = e.tick + 10 * replay.header.tickRateHz;
      chains.delete(e.victim);
      const victimSide = sideOf(e.victim);
      const victimStreak = streaks[e.victim];
      streaks[e.victim] = 0;
      const ace = seatsForSide(victimSide).every(id => deadUntil[id] > e.tick);
      const side = e.killer ? sideOf(e.killer) : ace ? (victimSide === 'red' ? 'blue' : 'red') : victimSide;
      const titles: Title[] = [];
      if (ace) titles.push(['ACE', '团灭']);
      if (e.killer) {
        if (firstBlood) titles.push(['FIRST BLOOD', '第一滴血']);
        firstBlood = false;
        const previous = chains.get(e.killer);
        const count = previous && e.tick - previous.tick <= 200 ? previous.count + 1 : 1;
        chains.set(e.killer, { tick: e.tick, count });
        if (count >= 2) titles.push(combos[Math.min(count, 5) - 2]!);
        streaks[e.killer] = e.streak;
        // S1 predates bounty amounts. A recorded killing spree can still be ended.
        if (e.bountyGold || (e.bountyGold === undefined && victimStreak >= 3))
          titles.push(['SHUTDOWN', e.bountyGold ? '赏金终结' : '连杀终结']);
        if (e.streak >= 3 && count < 2) titles.push(sprees[Math.min(e.streak, 8) - 3]!);
        if (!titles.length) titles.push(e.assists.length ? ['TAKEDOWN', '击杀'] : ['SOLO KILL', '单点击杀']);
      } else titles.push(['EXECUTED', '阵亡']);
      titles.sort(([a], [b]) => announcementRanks[b] - announcementRanks[a]);
      const [tag, title] = titles[0]!;
      const secondary = titles.slice(1);
      rows.push({ ...base, tag, title, side, secondaryTags: secondary.map(([t]) => t), detail: secondary.map(([, label]) => label).join(' · '),
        actor: e.killer ?? undefined, victim: e.victim, assists: e.assists, bounty: e.bountyGold });
    } else if (e.kind === 'epic_objective') {
      rows.push({ ...base, ...objective(e, dragons) });
    } else if (e.kind === 'structure_destroyed') {
      const row = structureAnnouncement(e, firstTower);
      if (row) rows.push({ ...base, ...row });
      if (row?.tag === 'FIRST TOWER') firstTower = false;
    }
  }
  return rows;
}

export function announcementsAt(rows: readonly Announcement[], tick: number) {
  let banner: Announcement | undefined;
  const feed: Announcement[] = [];
  for (let i = upper(rows, tick, row => row.tick) - 1; i >= 0; i--) {
    const row = rows[i]!, age = tick - row.tick;
    if (age >= FEED_TICKS) break;
    if (feed.length < 5) feed.push(row);
    if (age < BANNER_TICKS && (!banner || announcementRanks[row.tag] > announcementRanks[banner.tag])) banner = row;
  }
  return { banner, feed };
}
