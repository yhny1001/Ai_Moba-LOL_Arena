import { statAtLevel, type ChampionProfile } from '../data/champion-profile.js';
import { memo, useId, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  INVENTORY_SLOTS, ITEM_CATALOG, seatsForSide, sideOf, SIDES, SKILL_SLOTS, TICK_RATE_HZ, type ItemStats, type ReplayFrameState, type SeatId, type Side, type SummonerSpell,
} from '@arena/protocol';
import { championKey, clamp, familyName } from '../data/catalog.js';
import type { Stats } from '../data/demo-replay.js';
import { latest, type ReplayIndex } from '../services/replayIndex.js';
import { abilityArt, currentKeystone, Icon, itemArt, KeystoneBadge, keystoneSpec, Portrait, WeaponCrest, spellNames, WeaponArt, weaponName } from './art.js';
import type { BoardMode, BoardSelection } from './autoBoard.js';

import { kledMount, resourceBar } from '../stage/worldLabels.js';

export { resolveAutoBoard, type BoardMode } from './autoBoard.js';
const spellCooldown: Record<SummonerSpell, number> = {
  flash: 6000, smite: 900, teleport: 6000, ignite: 3600, exhaust: 3600, cleanse: 4200, heal: 4800, barrier: 3600, ghost: 4200,
};

const combatLabels = { attackDamage: 'AD', abilityPower: 'AP', armor: '护甲', magicResist: '魔抗' } as const;
export function loadoutStat(champ: ChampionProfile, stats: Stats | undefined, key: keyof typeof combatLabels, index?: ReplayIndex) {
  const bonus = stats?.inventory.reduce((sum, slot) => sum + (slot ? (index?.item(slot.itemId) ?? ITEM_CATALOG[slot.itemId]).stats[key] ?? 0 : 0), 0) ?? 0;
  return statAtLevel(champ, key, stats?.level ?? 1) + bonus;
}

export function readHudSeat(index: ReplayIndex, id: SeatId, champ: ChampionProfile, state: ReplayFrameState | undefined,
  kda: readonly number[], t: number) {
  const stats = latest(index.stats[id], t), sampleTick = stats?.tick ?? -1;
  const recent = index.window(index.casts[id], Math.min(sampleTick, t - 36), t);
  const castTicks = new Map(recent.filter(cast => cast.tick > sampleTick).map(cast => [cast.slot, cast.tick]));
  const level = stats?.level ?? 1;
  const haste = stats?.inventory.reduce((sum, slot) => sum + (slot ? index.item(slot.itemId).stats.abilityHaste ?? 0 : 0), 0) ?? 0;
  const abilities = SKILL_SLOTS.map(slot => {
    const castTick = castTicks.get(slot);
    const rank = Math.max(stats?.skills[slot].rank ?? 0, castTick !== undefined ? 1 : 0);
    const base = champ.kit[slot].cooldownTicksByRank[Math.max(0, rank - 1)] ?? 0;
    const duration = Math.max(1, Math.round(base * 100 / (100 + haste)));
    const readyAt = castTick !== undefined ? castTick + duration : sampleTick + (stats?.skills[slot].cooldownTicks ?? 0);
    return { slot, rank, duration, charges: rank > 0 ? stats?.skills[slot].charges : undefined, remaining: Math.max(0, readyAt - t) };
  });
  const { draft, playbooks } = index.replay.header;
  const { summonerSpells, keystone: draftedKeystone, runes } = draft.assignments[id];
  const directive = playbooks[sideOf(id)].seatDirectives[id];
  const keystone = currentKeystone(draftedKeystone ?? directive?.keystone);
  const secondaryTree = (runes ?? directive?.runes)?.secondaryTree;
  const spells = summonerSpells.map((spell, i) => {
    const castTick = castTicks.get(i === 0 ? 'SUMMONER_1' : 'SUMMONER_2');
    const readyAt = castTick !== undefined ? castTick + spellCooldown[spell] : sampleTick + (stats?.summonerCooldownTicks[i] ?? 0);
    return { spell, remaining: Math.max(0, readyAt - t) };
  });
  const ultimate = abilities.find(skill => skill.slot === 'R')!;
  const maxHp = stats?.maxHp ?? champ.baseStats.health;
  const combat = (['attackDamage', 'abilityPower', 'armor', 'magicResist'] as const).map(key => ({
    label: combatLabels[key], value: loadoutStat(champ, stats, key, index),
  }));
  return {
    mount: championKey(champ) === 'kled' && state?.hp ? kledMount(index, id, t, state) : undefined,
    resource:resourceBar(champ,state,stats,latest(index.statuses[id], t)?.markStacks?.grit_percent),
    id, champ, index, t, keystone, secondaryTree, family: index.replay.header.roster[id].family, state, stats, level, kda, spells, abilities, combat,
    face: index.face(id, t, state?.hp ?? maxHp, maxHp),
    ultimateReady: ultimate.rank > 0 && !ultimate.remaining && state?.pose !== 'dead',
    lastUltimate: recent.filter(cast => cast.slot === 'R').at(-1)?.tick,
  };
}
export type HudSeat = ReturnType<typeof readHudSeat>;

const statNames: Record<keyof ItemStats, string> = {
  health: '生命', mana: '法力', attackDamage: '攻击', abilityPower: '法强', armor: '护甲', magicResist: '魔抗',
  abilityHaste: '技能急速', moveSpeed: '移速', moveSpeedBps: '移速', critChanceBps: '暴击率', attackSpeedBps: '攻速',
  lifeStealBps: '生命偷取', armorPen: '护甲穿透', magicPen: '法术穿透', armorPenBps: '护甲穿透', magicPenBps: '法术穿透',
  healShieldPowerBps: '治疗与护盾', healthRegen: '生命回复', healthRegenBps: '基础生命回复', manaRegen: '法力回复',
};
const EquipmentSlots = memo(function EquipmentSlots({ inventory, index, large = false }: { index: ReplayIndex; inventory?: Stats['inventory']; large?: boolean }) {
  const [hover, setHover] = useState<{ slot: number; x: number; y: number }>();
  const tipId = useId();
  const show = (el: HTMLElement, slot: number) => {
    const rect = el.getBoundingClientRect();
    setHover({ slot, x: rect.left + rect.width / 2, y: rect.top - 5 });
  };
  const active = hover && inventory?.[hover.slot];
  const item = active && index.item(active.itemId);
  return <span className="equipment-slots" aria-label="装备栏">
    {Array.from({ length: INVENTORY_SLOTS }, (_, i) => {
      const slot = inventory?.[i];
      return <span key={i} className={'equipment-slot' + (slot ? ' filled' : '')} role="img"
        aria-label={slot ? index.item(slot.itemId).name : '空装备槽 ' + (i + 1)}
        aria-describedby={item && hover?.slot === i ? tipId : undefined} tabIndex={large && slot ? 0 : undefined}
        onMouseEnter={slot ? e => show(e.currentTarget, i) : undefined} onMouseLeave={() => setHover(undefined)}
        onFocus={e => show(e.currentTarget, i)} onBlur={() => setHover(undefined)}>
        {slot && <Icon name={itemArt(slot.itemId)} size={large ? 36 : 22}/>}
      </span>;
    })}
    {hover && item && createPortal(<span id={tipId} role="tooltip" className="equipment-tooltip"
      style={{ left: clamp(hover.x, 100, Math.max(100, window.innerWidth - 100)), top: hover.y }}>
      <strong>{item.name}<b>{item.gold.toLocaleString('en-US')} G</b></strong>
      {Object.entries(item.stats).map(([key, value]) =>
        statNames[key as keyof ItemStats] + ' +' + (key.endsWith('Bps') ? value / 100 + '%' : value)).join(' · ')}
    </span>, document.body)}
  </span>;
});

function Summoners({ seat, large = false }: { seat: HudSeat; large?: boolean }) {
  return <span className="summoners">{seat.spells.map(({ spell, remaining }) => {
    const seconds = Math.ceil(remaining / TICK_RATE_HZ);
    return <span className={'summoner' + (remaining ? ' cooling' : '')} key={spell}
      title={spellNames[spell] + (remaining ? ' · ' + seconds + ' 秒' : ' · 就绪')}>
      <Icon name={'spell_' + spell} size={large ? 30 : 16}/>
      {large && remaining > 0 && <i>{seconds}</i>}
    </span>;
  })}</span>;
}

export const skillArt = {
  P01: 'item_bow', P02: 'item_staff', P03: 'item_dagger', P04: 'spell_smite', P05: 'item_axe',
  P06: 'spell_exhaust', P07: 'spell_flash', P08: 'item_boots', P09: 'spell_barrier', P10: 'obj_turret',
  P11: 'item_bow', P12: 'spell_exhaust', P13: 'dragon_mountain', P14: 'item_dagger', P15: 'item_crit_blade',
  P16: 'spell_teleport', P17: 'spell_heal', P18: 'spell_ignite', P19: 'spell_cleanse', P20:'spell_smite', P21:'item_staff', P22:'item_dagger', P23:'spell_flash', P24:'item_axe',
  P25:'spell_exhaust',P26:'spell_flash',P27:'obj_turret',P28:'spell_ignite',P29:'item_crit_blade',P30:'item_dagger',
};

function CooldownSweep({ remaining, duration }: { remaining: number; duration: number }) {
  if (remaining <= 0) return null;
  return <><em style={{ background: 'conic-gradient(#050d19bd ' + Math.min(360, 360 * remaining / duration) + 'deg, transparent 0)' }}/>
    <i>{Math.ceil(remaining / TICK_RATE_HZ)}</i></>;
}

function PassiveAbility({ seat }: { seat: HudSeat }) {
  const { index, id, champ, t } = seat, passive = champ.kit.passive;
  const activations = useMemo(() => {
    const rows: { tick: number }[] = [];
    if (!passive.cooldownTicks) return rows;
    // Replays carry casts and takedowns. A hit-triggered passive has no equivalent activation event.
    const candidates = passive.trigger === 'on_takedown' ? index.kills.filter(k => k.killer === id || k.assists.includes(id)) :
      passive.trigger === 'on_cast' ? index.casts[id].filter(c => c.slot !== 'AA') :
      passive.trigger === 'on_attack' ? index.casts[id].filter(c => c.slot === 'AA') : [];
    let readyAt = 0;
    for (const event of candidates) {
      if (event.tick < readyAt) continue;
      rows.push(event);
      readyAt = event.tick + passive.cooldownTicks;
    }
    return rows;
  }, [index, id, passive]);
  const activation = latest(activations, t);
  const remaining = activation ? activation.tick + (passive.cooldownTicks ?? 0) - t : 0;
  return <span className="ability passive" title={'P · ' + passive.name + ' · ' + passive.description +
    (passive.cooldownTicks ? ' · 内置冷却 ' + passive.cooldownTicks / TICK_RATE_HZ + ' 秒' : '') +
    (remaining > 0 ? '（按触发记录估算）' : '')}>
    {champ.lolChampionKey ? <Icon name={abilityArt(champ.slug, 'P')} size={36}/> : <WeaponArt id={champ.weaponId}/>}
    <CooldownSweep remaining={remaining} duration={passive.cooldownTicks ?? 0}/><b>P</b>
  </span>;
}

export function ResourceStrip({ value }: { value: ReturnType<typeof resourceBar> }) {
  if (value.type==='none') return null;
  return <span className="resource-strip" data-resource={value.type} aria-label={{mana:'法力',energy:'能量',fury:'怒气',ammo:'弹夹',courage:'勇气',ferocity:'残暴',crimson_rush:'猩红冲刺'}[value.type]}>
    <i style={{width:value.fraction*100+'%',backgroundColor:value.color}}/>
  </span>;
}

function HeroDetail({ seat }: { seat: HudSeat }) {
  const { champ } = seat;
  return <article className={'hero-detail ' + sideOf(seat.id)} aria-label="英雄详情" data-seat={seat.id}>
    <div className="featured-face" title={weaponName(champ.weaponId) + ' · ' + seat.index.replay.header.roster[seat.id].modelId}><Portrait family={seat.family} expression={seat.face}/><WeaponCrest id={champ.weaponId}/><b>{seat.id} · LV {seat.level}</b></div>
    <div className="hero-loadout">
      <div className="hero-identity"><strong>{familyName(seat.family)} · {champ.name}</strong><span>{seat.mount?.label ?? champ.title}</span>
        {seat.keystone && <KeystoneBadge id={seat.keystone} secondaryTree={seat.secondaryTree}/>}</div>
      <ResourceStrip value={seat.resource}/>
      <div className="hero-scoreline">
        <span>{seat.kda.join('/')} KDA</span><span>{seat.stats?.cs ?? '—'} CS</span>
        {seat.stats?.jungleCs !== undefined && <span>野怪 {seat.stats.jungleCs}</span>}
        {seat.stats?.visionScore !== undefined && <span>视野 {seat.stats.visionScore}</span>}
      </div>
      <div className="hero-skills">
        <PassiveAbility seat={seat}/>
        {seat.abilities.map(({ slot, rank, remaining, duration, charges }) => {
          const skill = champ.kit[slot];
          return <span key={slot} className={'ability' + (rank ? '' : ' unlearned')} title={slot + ' · ' + skill.name + ' · ' + skill.description}>
            <Icon name={champ.lolChampionKey ? abilityArt(champ.slug, slot) : skillArt[skill.primitives[0]!.id]} size={36}/>
            <CooldownSweep remaining={remaining} duration={duration}/><b>{slot}</b>{charges!==undefined && <i className="charge-badge">{charges}</i>}
          </span>;
        })}
        <Summoners seat={seat} large/>
      </div>
    </div>
    <div className="hero-inventory">
      <EquipmentSlots index={seat.index} inventory={seat.stats?.inventory} large/>
      <dl className="combat-stats" title="属性按基础、等级成长与装备加成计算">
        {seat.combat.map(stat => <div key={stat.label}><dt>{stat.label}</dt><dd>{stat.value}</dd></div>)}
        <div><dt>持金</dt><dd>{seat.stats?.gold.toLocaleString('en-US') ?? '—'}</dd></div>
      </dl>
    </div>
  </article>;
}

export function BottomScoreboard({ seats, tags, selection, choose, mode, setMode, collapsed, toggleCollapse, children }: {
  seats: Record<SeatId, HudSeat>; tags: Record<Side, string>; selection: BoardSelection; choose: (seat: SeatId) => void;
  mode: BoardMode; setMode: (mode: BoardMode) => void; collapsed: boolean; toggleCollapse: () => void; children: ReactNode;
}) {
  const contentId = useId();
  return <section className={'broadcast-dock metal' + (collapsed ? ' collapsed' : '')} aria-label="装备与回放">
    <header className="dock-head">
      {!collapsed && <div className="dock-modes" role="group" aria-label="装备面板视图">
        <button aria-pressed={mode === 'auto'} onClick={() => setMode('auto')}>自动</button>
        <button aria-pressed={mode === 'equipment'} onClick={() => setMode('equipment')}>十人装备</button>
        <button aria-pressed={mode === 'detail'} onClick={() => setMode('detail')}>英雄详情</button>
      </div>}
      {!collapsed && mode === 'auto' && <span className="dock-auto-tag">自动 · {
        selection.reason ? { epic: '关键回顾', spike: '焦点出装' }[selection.reason] : '十人装备'
      }</span>}
      <button className="dock-collapse" aria-expanded={!collapsed} aria-controls={contentId}
        title={collapsed ? '展开装备面板 (Tab / O)' : '收起装备面板 (Tab / O)'} aria-keyshortcuts="Tab O"
        onClick={toggleCollapse}>{collapsed ? '展开' : '收起'}<i aria-hidden="true"/></button>
    </header>
    <div className="dock-content" id={contentId} hidden={collapsed}>
      {!collapsed && (selection.view === 'detail' ? <HeroDetail key={selection.seat} seat={seats[selection.seat]}/> :
        <div className="equipment-board" aria-label="十人装备">{SIDES.map(side =>
          <section key={side} className={'board-team ' + side} aria-label={(side === 'blue' ? '蓝' : '红') + '方装备'}>
            <header className="board-columns">
              <strong>{side === 'blue' ? '蓝方' : '红方'} <b>{tags[side]}</b></strong><span>KDA</span><span>CS</span><span>装备</span><span>技能</span>
            </header>
            {seatsForSide(side).map(id => {
              const seat = seats[id];
              return <button className="board-seat" key={id} data-seat={id} aria-label={'查看 ' + familyName(seat.family) + ' 的英雄详情'}
                onClick={() => choose(id)}>
                <span className="board-face"><Portrait family={seat.family} expression={seat.face}/><WeaponCrest id={seat.champ.weaponId}/><b>{seat.level}</b></span>
                <span className="board-identity" title={[familyName(seat.family), seat.champ.name, seat.keystone && keystoneSpec(seat.keystone)?.nameZh].filter(Boolean).join(' · ')}>
                  <strong className="board-name">{familyName(seat.family)} · <span>{seat.champ.name}</span></strong>
                  <ResourceStrip value={seat.resource}/>
                </span>
                <span className="board-kda">{seat.kda.join('/')}</span><span className="board-cs">{seat.stats?.cs ?? '—'}</span>
                <span className="board-gear"><EquipmentSlots index={seat.index} inventory={seat.stats?.inventory}/><Summoners seat={seat}/>
                  <i className={'ult-diamond ' + (seat.ultimateReady ? 'r-ready' : 'r-off')} title={'R · ' + (seat.ultimateReady ? '就绪' : '未就绪')}>◆</i>
                </span>
              </button>;
            })}
          </section>)}</div>)}
    </div>
    {children}
  </section>;
}
