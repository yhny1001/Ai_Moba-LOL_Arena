import { announcementTrack, type Announcement } from '../hud/announcer.js';
import type { ReplayIndex } from '../services/replayIndex.js';
import { upper } from '../data/demo-replay.js';
import { isCombatCue, voicePriority, type CombatCue, type CombatSpatial, type GlobalCue } from './audioContracts.js';
import { Soundscape } from './soundscape.js';

export type { MatchPhase } from './audioContracts.js';
export type BroadcastCue = 'welcome' | 'kill' | 'multi_kill' | 'ace' | 'tower' | 'dragon' | 'baron' | 'rift_shift' | 'contract' | 'victory' | 'first_tower' | 'soul' | 'shutdown' | 'herald' | 'steal';
type RecordedLine = Exclude<GlobalCue, 'multi_kill'>;
type ReplayCue = RecordedLine | 'kill';
const announcementCues: Partial<Record<Announcement['tag'], ReplayCue>> = {
  'FIRST BLOOD': 'first_blood', 'DOUBLE KILL': 'double_kill', 'TRIPLE KILL': 'triple_kill', 'QUADRA KILL': 'quadra_kill', 'PENTA KILL': 'penta_kill',
  'FIRST TOWER': 'first_tower', 'TURRET DOWN': 'tower', 'INHIBITOR DOWN': 'inhibitor', 'HERALD SLAIN': 'herald', 'VOIDGRUBS SLAIN': 'herald', 'BARON SLAIN': 'baron',
  'ELDER SLAIN': 'elder', 'DRAGON SLAIN': 'dragon', 'OBJECTIVE STOLEN': 'steal', 'DRAGON SOUL': 'soul', 'RIFT TRANSFORM': 'rift_shift',
  ACE: 'ace', SHUTDOWN: 'shutdown', 'SOLO KILL': 'champion_slain', TAKEDOWN: 'champion_slain',
  'KILLING SPREE': 'killing_spree', RAMPAGE: 'rampage', UNSTOPPABLE: 'unstoppable',
  DOMINATING: 'dominating', GODLIKE: 'godlike', LEGENDARY: 'legendary',
};
const priority: Record<BroadcastCue, number> = {
  welcome: 1, contract: 0, kill: 1, tower: 2, dragon: 3, herald: 3, rift_shift: 4, shutdown: 5, multi_kill: 6,
  first_tower: 7, baron: 7, soul: 8, ace: 9, steal: 10, victory: 11,
};
const killCalls = new Set<ReplayCue>(['first_blood', 'double_kill', 'triple_kill', 'quadra_kill', 'penta_kill',
  'shutdown', 'ace', 'killing_spree', 'rampage', 'unstoppable', 'dominating', 'godlike', 'legendary']);
function nearCall(ticks: readonly number[], tick: number) {
  return (ticks[upper(ticks, tick - 21, t => t)] ?? Infinity) <= tick + 20;
}
function legacyCue(cue: ReplayCue): BroadcastCue {
  switch (cue) {
    case 'contract_ping': return 'contract';
    case 'first_blood': case 'champion_slain': case 'killing_spree': case 'rampage': case 'unstoppable':
    case 'dominating': case 'godlike': case 'legendary': return 'kill';
    case 'inhibitor': return 'tower';
    case 'elder': return 'baron';
    case 'double_kill': case 'triple_kill': case 'quadra_kill': case 'penta_kill': return 'multi_kill';
    default: return cue;
  }
}

export class BroadcastAudioTrack {
  private readonly events: { tick: number; cue: ReplayCue; secondary?: RecordedLine[]; silent?: boolean }[] = [];
  private quietUntil = 0;
  private lastPriority = -1;

  constructor(index: ReplayIndex, announcements: readonly Announcement[] = announcementTrack(index.replay)) {
    const ordered = [...announcements].sort((a, b) => a.tick - b.tick);
    const major = ordered.filter(row => [row.tag, ...row.secondaryTags ?? []]
      .some(tag => killCalls.has(announcementCues[tag] ?? 'kill'))).map(row => row.tick);
    let plain = -Infinity;
    if (index.replay.header.durationTicks >= 200) this.events.push({ tick: 15, cue: 'welcome' });
    for (const row of ordered) {
      let cue = announcementCues[row.tag] ?? (row.bounty ? 'shutdown' : 'kill');
      if (cue === 'champion_slain') {
        if (nearCall(major, row.tick) || row.tick - plain < 60) cue = 'kill';
        else plain = row.tick;
      }
      const secondary = row.secondaryTags?.flatMap(tag => {
        const line = announcementCues[tag];
        return line && line !== 'kill' && line !== 'champion_slain' ? [line] : [];
      });
      this.events.push({ tick: row.tick, cue, secondary });
    }
    const speech = this.events.filter(e => e.cue !== 'kill').map(e => e.tick).sort((a, b) => a - b);
    speech.push(index.replay.header.durationTicks);
    let lastPing = -Infinity;
    for (const e of index.tactics) {
      if (e.kind !== 'contract_locked' || e.tick - lastPing < 480) continue;
      this.events.push({ tick: e.tick, cue: 'contract_ping', silent: nearCall(speech, e.tick) });
      lastPing = e.tick;
    }
    this.events.push({ tick: index.replay.header.durationTicks, cue: 'victory' });
    this.events.sort((a, b) => a.tick - b.tick);
  }

  seek(now: number) {
    this.quietUntil = now + 220;
    this.lastPriority = Infinity;
  }

  private between(from: number, to: number) {
    return this.events.slice(upper(this.events, from, e => e.tick), upper(this.events, to, e => e.tick));
  }

  forEachLine(from: number, to: number, announce: (cue: RecordedLine, tick: number) => void) {
    for (const event of this.between(from, to)) {
      if (!event.silent && event.cue !== 'kill') announce(event.cue, event.tick);
      for (const line of event.secondary ?? []) announce(line, event.tick);
    }
  }

  private crossing(from: number, to: number, speed: number, now: number, detailed: boolean, announce?: (cue: GlobalCue) => void) {
    if (!Number.isFinite(speed) || speed <= 0 || speed >= 8 || to <= from || to - from > 12) return;
    let winner: ReplayCue | undefined;
    let best = -1;
    if (announce) this.forEachLine(from, to, announce);
    for (const event of this.between(from, to)) {
      const rank = detailed && event.cue !== 'kill' && event.cue !== 'contract_ping'
        ? voicePriority[event.cue] : priority[legacyCue(event.cue)];
      if (rank > best) { winner = event.cue; best = rank; }
    }
    if (!winner || (now < this.quietUntil && best <= this.lastPriority)) return;
    this.lastPriority = best;
    this.quietUntil = now + (winner === 'contract_ping' ? 1150 : 650);
    return winner;
  }

  /** Dispatch every crossed line in replay order, including a penta on the same tick as an ace.
   * The scalar result retains the priority and debounce of the single-cue API. */
  advanceDetailed(from: number, to: number, speed: number, now: number, announce?: (cue: GlobalCue) => void): ReplayCue | undefined {
    return this.crossing(from, to, speed, now, true, announce);
  }

  advance(from: number, to: number, speed: number, now: number): BroadcastCue | undefined {
    const cue = this.crossing(from, to, speed, now, false);
    return cue && legacyCue(cue);
  }
}

export class ArenaAudio extends Soundscape {
  sound(cue: BroadcastCue | GlobalCue): void;
  sound(cue: CombatCue | 'kill', view: CombatSpatial): void;
  sound(cue: BroadcastCue | GlobalCue | CombatCue, view?: CombatSpatial) {
    if (cue === 'kill' || isCombatCue(cue)) {
      if (view) this.playCombat(cue === 'kill' ? 'kill_drop' : cue, view);
      return;
    }
    this.playGlobal(cue === 'contract' ? 'contract_ping' : cue);
  }
}
