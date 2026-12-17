import { sideOf } from '@arena/protocol';
import type { SeatId } from '@arena/protocol';
import { familyName } from '../data/catalog.js';
import type { ReplayIndex } from '../services/replayIndex.js';
import { elementNames, monsterNames } from './matchReport.js';

import { structureAnnouncement } from './announcer.js';

const plans = {
  GANK: '包夹',
  DIVE_TOWER: '越塔',
  CONTEST_DRAGON: '争龙',
  START_BARON: '打男爵',
  PUSH_TOWER: '推塔',
  INVADE_BUFF: '入侵野区',
  DISENGAGE: '拉扯撤退',
  DEFEND_STRUCTURE: '协防建筑',
  GROUP: '集结',
  SPLIT_PUSH: '分推',
  SETUP_VISION: '布控视野',
  CONTEST_GRUBS: '争巢虫',
  CONTEST_HERALD: '争先锋',
  COUNTER_GANK: '反蹲',
};
const combos = ['', '', '双杀', '三杀', '四杀', '五杀'];
export function shutdownBadge(gold = 0) {
  return gold > 0 ? '赏金 +' + gold + 'g' : undefined;
}
export function commentaryTrack(index: ReplayIndex) {
  const name = (id: SeatId) => familyName(index.replay.header.roster[id].family);
  const calls: { tick: number; priority: number; label: string; line: string }[] = [];
  const chains = new Map<SeatId, { tick: number; count: number }>();
  const streaks = new Map<SeatId, number>();
  let blood = false, firstTower = true;
  for (const e of index.replay.events) {
    if (e.kind === 'kill') {
      const victimStreak = streaks.get(e.victim) ?? 0;
      streaks.delete(e.victim);
      chains.delete(e.victim);
      if (!e.killer) {
        calls.push({
          tick: e.tick,
          priority: 2,
          label: '阵亡',
          line: name(e.victim) + ' 倒下，这次击杀没有记在对手名下。',
        });
        continue;
      }
      streaks.set(e.killer, e.streak);
      const previous = chains.get(e.killer),
        count = previous && e.tick - previous.tick <= 200 ? previous.count + 1 : 1;
      chains.set(e.killer, { tick: e.tick, count });
      const bounty = e.bountyGold ?? 0;
      const label = !blood
        ? '第一滴血'
        : count >= 2
          ? combos[Math.min(5, count)]!
          : bounty > 0
            ? '赏金终结'
            : '击杀';
      blood = true;
      const ally = e.assists[0],
        verb = ally ? ' 接上 ' + name(ally) + ' 的支援，击倒 ' : ' 击倒 ';
      const shutdown = victimStreak >= 2 ? '，终结对手的 ' + victimStreak + ' 连杀！' : '，赏金终结！';
      const end = bounty > 0 ? shutdown + bounty + ' 金赏金到手！' : count >= 2 ? '，拿到' + label + '！' : '！';
      calls.push({
        tick: e.tick,
        priority: bounty > 0 ? 7 : label === '击杀' ? 3 : 6,
        label,
        line: name(e.killer) + verb + name(e.victim) + end,
      });
    } else if (e.kind === 'epic_objective') {
      const monster = e.element ? elementNames[e.element] + '亚龙' : monsterNames[e.monster];
      const change = e.riftElement ? '，峡谷化为' + elementNames[e.riftElement] + '地形' : '';
      const soul = e.soulElement ? '，取得' + elementNames[e.soulElement] + '龙魂' : '';
      calls.push({
        tick: e.tick,
        priority: e.stolen || e.riftElement || e.soulElement ? 8 : 5,
        label: e.stolen ? '抢夺成功' : e.riftElement ? '峡谷变身' : '史诗目标',
        line: name(e.slayer) + (e.stolen ? ' 从对手手中抢下' : ' 为队伍拿下') + monster + change + soul + '！',
      });
    } else if (e.kind === 'structure_destroyed') {
      const row = structureAnnouncement(e, firstTower);
      if (!row) continue;
      const first = row.tag === 'FIRST TOWER', inhibitor = row.tag === 'INHIBITOR DOWN';
      if (first) firstTower = false;
      const attacker = index
        .window(index.actions, e.tick - 100, e.tick)
        .filter((c) => c.kind === 'cast' && c.targetId === e.structureId && sideOf(c.seatId) === e.creditedSide)
        .at(-1);
      const push = attacker?.kind === 'cast' ? name(attacker.seatId) + ' 参与推进，' : '';
      calls.push({
        tick: e.tick,
        priority: first ? 7 : 5,
        label: first ? '一血塔' : inhibitor ? '高地告破' : '防御塔告破',
        line: push + row.detail + (first ? '，拿下一血塔！' : inhibitor ? '，超级兵将从这条线进场！' : '！'),
      });
    } else if (e.kind === 'contract_locked') {
      const ally = e.contract.responses.find((r) => r.kind === 'ACK')!.seatId;
      calls.push({
        tick: e.tick,
        priority: 1,
        label: '合击锁定',
        line:
          name(ally) +
          ' 确认跟进，' +
          name(e.contract.initiator) +
          ' 的' +
          (e.contract.request.kind === 'SOS' ? '救援' : plans[e.contract.request.intent]) +
          '约定已锁定。',
      });
    }
  }
  return calls;
}
