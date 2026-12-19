import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { LANES, SEAT_FUEL_STEPS, SEAT_IDS, sideOf, TICK_RATE_HZ } from '@arena/protocol';
import type { FamilyId, HighlightMarker, Lane, SeatId, Side } from '@arena/protocol';
import type { ChampionProfile } from '../data/champion-profile.js';
import type { ReplayIndex } from '../services/replayIndex.js';
import { latest, summonerSpell } from '../services/replayIndex.js';
import { blastAreas, hasControlPrimitive, missileBindings, skillSlot, stageOfCast, type Cast, type Lineup } from '../stage/skillPresentation.js';
import { bySeat, clamp, clock, familyName, laneNames } from '../data/catalog.js';
import { sidesForReplay, teamsForMapSides } from '../data/teams.js';
import { objectiveSchedules, upper } from '../data/demo-replay.js';
import type { Stats } from '../data/demo-replay.js';
import type { SeatSnapshot } from '../data/scrim-campaign.js';
import { CodeReader } from './CodeReader.js';
import { abilityArt, Icon, markGlyph, marks, Portrait, WeaponCrest } from './art.js';
import { COMBAT_NUMBER_SLOTS, objectiveNames, recentTradeCast, worldObjectiveKind, type SkillCastCallout, type StageFrame } from '../stage/stagePresentation.js';
import type { CameraMode } from '../stage/timeline.js';
import type { RenderQuality } from '../stage/battlefield.js';
import { ResourceStrip, type HudSeat } from './BottomScoreboard.js';
import { goldPlot, goldSeekTick, highlightDirectory, highlightFilters, tacticalStats, type HighlightFilter } from './tacticalStats.js';
import { ScreenLabelSolver, worldLabelAnchors } from '../stage/worldLabels.js';
export { ScreenLabelSolver } from '../stage/worldLabels.js';
import { elementNames } from './matchReport.js';
import { announcementsAt, BANNER_TICKS, factionName, type Announcement } from './announcer.js';

type Score = ReturnType<ReplayIndex['score']>;
const fmt = (v: number) => (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(v));
const proposalCalls = {
  GANK: '包夹线上对手', DIVE_TOWER: '协同越塔', CONTEST_DRAGON: '争夺小龙',
  START_BARON: '集火男爵', PUSH_TOWER: '一同推塔', INVADE_BUFF: '入侵野区',
  DISENGAGE: '全队撤退', DEFEND_STRUCTURE: '协防建筑', GROUP: '中路集结',
  SPLIT_PUSH: '边线分推', SETUP_VISION: '布控视野', CONTEST_GRUBS: '争夺巢虫',
  CONTEST_HERALD: '争夺先锋', COUNTER_GANK: '反蹲反打',
};
const pingLabels = {
  ENEMY_MISSING: '敌方消失', SUMMONER_DOWN: '召唤师技能冷却', DANGER: '危险警示',
  ON_MY_WAY: '正在前往', RETREAT: '撤退信号', VISION_HERE: '需要视野',
  PLAN: '战术计划', ASSIST_ME: '请求协助',
};
type RosterSeat = HudSeat & { streak: number; bounty: number };

export function buildStreakTrack(index: ReplayIndex) {
  const track = bySeat(() => [] as { tick: number; streak: number; bounty: number }[]);
  for (const kill of index.kills) {
    track[kill.victim].push({ tick: kill.tick, streak: 0, bounty: 0 });
    if (kill.killer) {
      const rows = track[kill.killer];
      rows.push({ tick: kill.tick, streak: (rows.at(-1)?.streak ?? 0) + 1, bounty: kill.bountyGold ?? 0 });
    }
  }
  return track;
}

const LABEL_TETHER_ENTER_OFFSET = 13;
const LABEL_TETHER_EXIT_OFFSET = 9.5;
const COMBAT_DENSE_ENTER_HEAT = 0.45;
const COMBAT_DENSE_EXIT_HEAT = 0.34;
const COMBAT_DENSE_ENTER_COMPACT = 4;
const COMBAT_DENSE_EXIT_COMPACT = 2;
const COMBAT_DENSE_HOLD_TICKS = 9;

const statusBadgeLabels = {
  ignite: '引燃', exhaust: '虚弱', ghost: '疾跑', grievous: '重伤', teleport: '传送',
} as const;

function paintCastPill(pill: HTMLElement, cast: SkillCastCallout | undefined) {
  const slot = cast?.slot ?? '';
  const label = !cast ? '' : slot === 'SUMMONER' || slot === 'ITEM' ? cast.skillName :
    `${slot} · ${cast.skillName}${cast.repeats ? ' ×' + cast.repeats : ''}`;
  if (pill.textContent !== label) pill.textContent = label;
  if (pill.dataset.slot !== slot) pill.dataset.slot = slot;
}

export interface WorldOverlayHandle { paint(frame: StageFrame, t: number, dt: number, strength: number): void; reset(): void }
export function WorldOverlay({ ref, index, seats, tick }: {
  ref: Ref<WorldOverlayHandle>; index: ReplayIndex; seats: Record<SeatId, RosterSeat>; tick: number;
}) {
  const panel = useRef<HTMLDivElement>(null), vignette = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLDivElement>()), visible = useRef(new Set<HTMLDivElement>());
  const tethers = useRef(new Map<SeatId, { group: SVGGElement; line: SVGLineElement; dot: SVGCircleElement }>());
  const visibleTethers = useRef(new Set<SVGGElement>());
  const activeTetherSeats = useRef(new Set<SeatId>());
  const combatDenseState = useRef({ active: false, holdUntilTick: -Infinity, lastTick: -Infinity });
  const paintedIndex = useRef<ReplayIndex | undefined>(undefined);
  const seatsRef = useRef(seats);
  seatsRef.current = seats;
  const solver = useMemo(() => new ScreenLabelSolver(), [index]);
  const objectives = useMemo(() => index.replay.entities.flatMap(e => {
    const kind = worldObjectiveKind(e); return kind ? [{ id: e.id, kind }] : [];
  }), [index]);
  const bind = (id: string) => (el: HTMLDivElement | null) => { if (el) nodes.current.set(id, el); else nodes.current.delete(id); };
  const bindTether = (id: SeatId) => (el: SVGGElement | null) => {
    if (el) {
      const line = el.querySelector('line'), dot = el.querySelector('circle');
      if (line && dot) tethers.current.set(id, { group: el, line, dot });
    } else tethers.current.delete(id);
  };
  useLayoutEffect(() => {
    if (paintedIndex.current === index) return;
    for (const id of SEAT_IDS) {
      const seat = seats[id];
      const pill = nodes.current.get(id)?.querySelector<HTMLElement>('.skill-cast-pill');
      const alive = seat.state?.pose !== 'dead' && (seat.state?.hp ?? 1) > 0;
      if (pill) paintCastPill(pill, alive ? recentTradeCast(index, id, seat.champ, tick) : undefined);
    }
  }, [index, seats, tick]);
  useImperativeHandle(ref, () => ({
    reset() {
      solver.reset();
      for (const g of visibleTethers.current) g.style.visibility = 'hidden';
      visibleTethers.current.clear();
      activeTetherSeats.current.clear();
      combatDenseState.current = { active: false, holdUntilTick: -Infinity, lastTick: -Infinity };
      if (panel.current) delete panel.current.dataset.combatDense;
    },
    paint(frame, t, dt, strength) {
      if (!panel.current) return;
      paintedIndex.current = index;
      if (vignette.current) vignette.current.style.opacity = String(Math.max(strength,(frame.vignette ?? 0)*.68));
      const elements = new Map<string, HTMLDivElement>();
      for (const id of SEAT_IDS) {
        const el = nodes.current.get(id), head = frame.heads[id], v = frame.vitals[id];
        if (!el || !head.visible) continue;
        elements.set(id, el);
        el.style.setProperty('--hp', v.hp * 100 + '%');
        el.style.setProperty('--lag', v.lag * 100 + '%');
        el.style.setProperty('--shield', v.shield * 100 + '%');
        el.style.setProperty('--tick', v.tickSpacing + '%');
        el.classList.toggle('stunned', v.stunned);
        const ccKind = v.cc?.kind ?? (v.stunned ? 'stunned' : '');
        const cc = el.querySelector<HTMLElement>('.cc-pill')!;
        const ccLabel = v.cc?.label ?? (v.stunned ? '晕眩' : '');
        el.classList.toggle('cc-active', !!ccKind);
        if (cc.dataset.cc !== ccKind) cc.dataset.cc = ccKind;
        if (cc.textContent !== ccLabel) cc.textContent = ccLabel;
        const badges = el.querySelector<HTMLElement>('.status-badges')!;
        const active = v.statusBadges?.join(' ') ?? '';
        if (badges.dataset.active !== active) {
          badges.dataset.active = active;
          for (const badge of badges.querySelectorAll<HTMLElement>('.status-badge')) {
            badge.hidden = !v.statusBadges?.some(kind => kind === badge.dataset.status);
          }
        }
        if (v.resource) {
          el.dataset.resource=v.resource.type;
          el.style.setProperty('--resource',v.resource.fraction*100+'%');
          el.style.setProperty('--resource-color',v.resource.color);
        }
        const m=v.marks;
        el.dataset.blood=String(m?.blood ?? 0);
        el.classList.toggle('execute',m?.execute!==undefined);
        if (m?.execute!==undefined) el.style.setProperty('--execute', m.execute*100+'%');
        const marks=el.querySelector<HTMLElement>('.head-marks');
        if (marks) {
          for (const [key,value] of [['.death-count',m?.deathSeconds ? String(m.deathSeconds)+'s' : ''],['.world-charges',m?.charges ?? '']] as const) {
            const badge=marks.querySelector(key)!;
            if (badge.textContent!==value) badge.textContent=value;
          }
        }
        const level = el.querySelector('.world-health b')!;
        if (level.textContent !== String(v.level)) level.textContent = String(v.level);
        const pill = el.querySelector<HTMLElement>('.skill-cast-pill');
        if (pill) {
          const trade = frame.skillCallouts ? frame.skillCallouts[id] : recentTradeCast(index, id, seatsRef.current[id].champ, t);
          paintCastPill(pill, trade);
        }
      }
      for (const bar of frame.worldBars) {
        const id = 'bar/' + bar.id, el = nodes.current.get(id);
        if (!el) continue;
        elements.set(id, el);
        el.style.setProperty('--hp', 100 * bar.hp / bar.maxHp + '%');
        el.style.setProperty('--plates', String(bar.plates ?? 0));
        el.classList.toggle('plated', !!bar.plates);
      }
      for (const [i, n] of frame.numbers.entries()) {
        const el = nodes.current.get('number/' + i);
        if (!el) continue;
        elements.set(n.id, el);
        el.dataset.kind = n.kind;
        el.dataset.proc = n.procTag ?? '';
        el.dataset.damageStyle = (n as { damageStyle?: string }).damageStyle ?? (n.major ? 'crit' : 'physical');
        el.classList.toggle('major', n.major);
        el.style.opacity = String(Math.min(1, (1 - n.progress) * 3.3));
        const value = (n.kind === 'gold' || n.kind === 'heal' ? '+' : '−') + n.amount + (n.kind === 'gold' ? 'g' : '');
        if (el.textContent !== value) el.textContent = value;
      }
      const next = new Set<HTMLDivElement>();
      const nextTethers = new Set<SVGGElement>();
      let compactCount = 0;
      const boxes = frame.labels ?? solver.layout(worldLabelAnchors(frame).filter(a => elements.has(a.id)),
        panel.current.clientWidth, panel.current.clientHeight, t, dt);
      for (const p of boxes) {
        const el = elements.get(p.id);
        if (!el) continue;
        next.add(el);
        el.classList.toggle('compact', p.compact);
        if (p.hero) {
          if (p.compact) compactCount++;
          el.style.width = p.width + 'px';
        }
        el.style.transform = 'translate3d(' + p.x.toFixed(2) + 'px,' + p.y.toFixed(2) + 'px,0) translate(-50%,-100%)';
        el.style.visibility = 'visible';
        if (p.hero) {
          const seatId = p.id as SeatId;
          const tether = tethers.current.get(seatId);
          const ax = p.anchorX ?? p.x, ay = p.anchorY ?? p.y;
          const offset = Math.hypot(p.x - ax, p.y - ay);
          const wasActive = activeTetherSeats.current.has(seatId);
          const showTether = wasActive ? offset >= LABEL_TETHER_EXIT_OFFSET : offset >= LABEL_TETHER_ENTER_OFFSET;
          if (tether && showTether) {
            activeTetherSeats.current.add(seatId);
            nextTethers.add(tether.group);
            tether.line.setAttribute('x1', ax.toFixed(2));
            tether.line.setAttribute('y1', ay.toFixed(2));
            tether.line.setAttribute('x2', p.x.toFixed(2));
            tether.line.setAttribute('y2', (p.y - 2).toFixed(2));
            tether.dot.setAttribute('cx', ax.toFixed(2));
            tether.dot.setAttribute('cy', ay.toFixed(2));
            tether.group.style.visibility = 'visible';
          } else {
            activeTetherSeats.current.delete(seatId);
          }
        }
      }
      for (const el of visible.current) if (!next.has(el)) el.style.visibility = 'hidden';
      visible.current = next;
      for (const g of visibleTethers.current) if (!nextTethers.has(g)) g.style.visibility = 'hidden';
      visibleTethers.current = nextTethers;
      for (const seatId of [...activeTetherSeats.current]) {
        const tether = tethers.current.get(seatId);
        if (!tether || !nextTethers.has(tether.group)) activeTetherSeats.current.delete(seatId);
      }
      const heat = frame.viewportCombatHeat ?? 0;
      const dense = combatDenseState.current;
      if (t < dense.lastTick || t - dense.lastTick > 16) {
        dense.active = false;
        dense.holdUntilTick = -Infinity;
      }
      dense.lastTick = t;
      if (heat >= COMBAT_DENSE_ENTER_HEAT || compactCount >= COMBAT_DENSE_ENTER_COMPACT) {
        dense.active = true;
        dense.holdUntilTick = t + COMBAT_DENSE_HOLD_TICKS;
      } else if (
        dense.active &&
        t >= dense.holdUntilTick &&
        heat <= COMBAT_DENSE_EXIT_HEAT &&
        compactCount <= COMBAT_DENSE_EXIT_COMPACT
      ) {
        dense.active = false;
      }
      if (dense.active) {
        panel.current.dataset.combatDense = 'true';
      } else {
        delete panel.current.dataset.combatDense;
      }
    },
  }), [solver]);
  return <div className="world-labels" ref={panel}>
    <div className="combat-vignette" ref={vignette}/>
    <svg className="world-label-tethers" aria-hidden="true">
      {SEAT_IDS.map(id => (
        <g key={id} className={'label-tether ' + sideOf(id)} data-tether-seat={id} ref={bindTether(id)} style={{ visibility: 'hidden' }}>
          <line/>
          <circle r="2.2"/>
        </g>
      ))}
    </svg>
    {SEAT_IDS.map(id => {
      const seat = seats[id], cast = seat.lastUltimate !== undefined && tick - seat.lastUltimate < 24;
      return <div className={'world-label ' + sideOf(id)} data-seat={id} data-ultimate={cast} key={id} ref={bind(id)}>
        <span className="skill-cast-pill"/>
        {cast && <em className="ultimate-callout">R · {seat.champ.kit.R.name}</em>}
        <div className="status-badges">
          {Object.entries(statusBadgeLabels).map(([kind, label]) =>
            <span className="status-badge" data-status={kind} key={kind} title={label} aria-label={label} hidden>{label}</span>)}
        </div>
        <div className="head-marks"><span className="bleed-drops" aria-label="出血">{[1,2,3,4,5].map(n=><i key={n}/>)}</span>
          <span className="blood-axe" title="五层血怒"><Icon name="item_axe" size={13}/></span>
          <span className="death-count" title="死亡印记"/><span className="world-charges" title="技能充能"/></div>
        <small>{seat.streak >= 3 && <i className="spree-flame" aria-label={seat.streak + ' 连杀'}/>}
          <WeaponCrest id={seat.champ.weaponId}/>
          <span className="world-name"><span className="world-family">{familyName(seat.family)}</span><i className="world-sep">{' · '}</i><span className="world-champ">{seat.champ.name}</span></span><span className="cc-pill"/></small>
        <div className="world-health"><b>1</b><i><span className="hp-lag"/><span className="hp-fill"/><span className="hp-shield"/><span className="execute-line"/></i></div>
        <div className="world-resource"><i/></div>
      </div>;
    })}
    {objectives.map(o => <div key={o.id} ref={bind('bar/' + o.id)}
      className={'world-objective ' + (o.kind === 'turret' ? (o.id.startsWith('blue-') ? 'blue' : 'red') : 'epic')}>
      <small>{objectiveNames[o.kind]}</small><i className="objective-life"/><span className="plate-pips"/>
    </div>)}
    {Array.from({ length: COMBAT_NUMBER_SLOTS }, (_, i) => <div key={i} className="combat-number" ref={bind('number/' + i)}/>)}
  </div>;
}

const ELEMENTAL_DRAGON_INTERVAL = 5 * 60 * TICK_RATE_HZ;

export function Scoreboard({
  index,
  t,
  score,
  past,
  sides = sidesForReplay(index.replay),
}: {
  index: ReplayIndex;
  t: number;
  score: Score;
  past?: Record<Side, number>;
  sides?: Record<Side, Side>;
}) {
  const lead = score.gold.blue - score.gold.red,
    claimed = index.objectives.filter((o) => o.tick <= t);
  const teams = teamsForMapSides(index.replay.header.seriesId, sides);
  function team(side: Side) {
    return (
      <div className={'score-team ' + side}>
        <Icon name={teams[side].crest} size={42} />
        <div>
          <strong>{teams[side].name}</strong>
          <small>
            {teams[side].tag}{' '}
            {past && <i>
              {'◆'.repeat(past[side])}
              {'◇'.repeat(Math.max(0, 3 - past[side]))}
            </i>}
          </small>
        </div>
        <div className="team-money">
          <b title="队伍总经济">{fmt(score.gold[side])}</b>
          <small>推塔 {score.towers[side]}{index.singleGrubs && ' · 巢虫 ' + claimed.filter(o => o.monster === 'voidgrubs' && o.creditedSide === side).length}</small>
        </div>
      </div>
    );
  }
  const claimedDragons = claimed.filter(o => o.monster === 'elemental_dragon');
  function dragonTrack(side: Side) {
    const dragons = claimedDragons.filter(o => o.creditedSide === side && o.element).slice(0, 4);
    const soul = claimed.find(o => o.creditedSide === side && o.soulElement) ?? dragons[3];
    return { dragons, soul };
  }
  const tracks = { blue: dragonTrack('blue'), red: dragonTrack('red') };
  const soul = tracks.blue.soul ?? tracks.red.soul;
  const schedule = objectiveSchedules.get(index.replay);
  const scheduledDragon = schedule?.find(o => o.claim > t && o.monster === 'elemental_dragon');
  const dragonElement = soul?.soulElement ?? soul?.element ?? index.dragonElementAt(t) ?? 'infernal';
  const untilSpawn = (spawn: number) => spawn > t ? clock(spawn - t) : '存活';
  const dragonSpawn = schedule ? scheduledDragon?.spawn : (claimedDragons.at(-1)?.tick ?? 0) + ELEMENTAL_DRAGON_INTERVAL;
  const dragonStatus = soul ? '龙魂' : dragonSpawn === undefined ? '已结算' : untilSpawn(dragonSpawn);

  const scheduledEpic = schedule?.find(o => o.claim > t && o.monster !== 'elemental_dragon');
  const nextEpic = index.objectives.find(o => o.tick > t && o.monster !== 'elemental_dragon');
  const pit = index.baronPit(t);
  const kind = pit?.kind ?? scheduledEpic?.monster ?? nextEpic?.monster;
  const epicStatus = pit ? untilSpawn(pit.spawn) : scheduledEpic ? untilSpawn(scheduledEpic.spawn) : nextEpic ? clock(nextEpic.tick - t) : '已结算';

  function souls(side: Side) {
    const track = tracks[side];
    return <div className={'souls ' + side + (track.soul ? ' soul-complete' : '')}>
      {[0, 1, 2, 3].map(i => {
        const d = track.dragons[i];
        return d?.element
          ? <span key={i} className="soul-slot earned" title={teams[side].name + ' · ' + elementNames[d.element] + '亚龙'}>
              <Icon name={'dragon_' + d.element} size={14} />
            </span>
          : <span key={i} className="soul-slot empty" aria-hidden="true" />;
      })}
    </div>;
  }
  return (
    <div className="score-wrap">
      <div className="scoreboard metal">
        <img
          className="score-crest"
          src="/assets/ui/scoreboard_crest.png"
          alt=""
          aria-hidden="true"
          draggable={false}
        />
        {team('blue')}
        <div className="score-core">
          <div>
            <b>{score.kills.blue}</b>
            <em>VS</em>
            <b>{score.kills.red}</b>
          </div>
          <time>{clock(t)}</time>
        </div>
        {team('red')}
      </div>
      <div className="score-tail">
        <div className="score-tail-side">
          <span className={'objective dragon-timer' + (soul ? ' ' + soul.creditedSide : '')}
            title={elementNames[dragonElement] + (soul ? '龙魂 · ' + teams[soul.creditedSide].name : '亚龙')}>
            <Icon name={'dragon_' + dragonElement} size={18} />
            {dragonStatus}
          </span>
          {souls('blue')}
        </div>
        <b className={'score-lead ' + (lead > 0 ? 'blue' : lead < 0 ? 'red' : 'even')}>
          {lead > 0 && <i className="lead-dir" aria-hidden="true">◀</i>}
          {`${lead >= 0 ? teams.blue.tag : teams.red.tag} +${fmt(Math.abs(lead))}`}
          {lead < 0 && <i className="lead-dir" aria-hidden="true">▶</i>}
        </b>
        <div className="score-tail-side">
          {souls('red')}
          <span className="objective epic-timer" title={pit ? objectiveNames[pit.kind] : scheduledEpic ? '史诗野怪刷新倒计时' : '下一次史诗争夺'}>
            <Icon name={'obj_' + (kind === 'voidgrubs' ? 'voidgrubs' : kind === 'herald' ? 'herald' : kind === 'elder_dragon' ? 'elder' : 'baron')} size={18} />
            {epicStatus}
          </span>
        </div>
      </div>
    </div>
  );
}
export function SeatCard({ seat, t, chosen, choose }: {
  seat: RosterSeat; t: number; chosen: boolean; choose: () => void;
}) {
  const { id, champ, family, state, stats, face, kda, streak, bounty } = seat;
  const max = stats?.maxHp ?? champ.baseStats.health, hp = clamp(((state?.hp ?? max) / max) * 100, 0, 100);
  const down = state?.pose === 'dead';
  const burstAge = t - (seat.lastUltimate ?? -Infinity);
  return (
    <button
      className={'seat-card ' + sideOf(id) + (chosen ? ' chosen' : '') + (down ? ' dead' : '') + (burstAge < 24 ? ' r-burst' : '')}
      data-seat={id}
      onClick={choose}
      aria-pressed={chosen}
      title={'聚焦 ' + familyName(family) + ' · ' + champ.name}
    >
      <span className="seat-portrait">
        <Portrait family={family} expression={face} />
        <small className="seat-id">{id}</small>
        <i className={seat.ultimateReady ? 'r-ready' : 'r-off'}>◆</i>
        <WeaponCrest id={champ.weaponId}/>
        {burstAge < 24 && <span className="cast-flash" style={{ animationDelay: -burstAge / TICK_RATE_HZ + 's' }}/>}
        {down && (
          <b>{Math.max(1, Math.ceil(((stats?.respawnTicksRemaining ?? 20) - (t - (stats?.tick ?? t))) / 20))}</b>
        )}
      </span>
      <span className="seat-info">
        <strong className="seat-dual-name">
          <span>{familyName(family)}</span>{' '}<span className="seat-champion">· {champ.name}</span>
        </strong>
        <span className="vitals">
          <i className="lag" style={{ width: hp + '%' }} />
          <i style={{ width: hp + '%' }} />
          {!!state?.shield && (
            <em style={{ left: hp + '%', width: Math.min(100 - hp, (state.shield / max) * 100) + '%' }} />
          )}
        </span>
        <ResourceStrip value={seat.resource}/>
        <small>
          Lv{stats?.level ?? 1} · {stats?.cs ?? 0} CS · {kda.join('/')}
        </small>
      </span>
      {(streak >= 3 || bounty > 0) && <span className="seat-spree" title={[
        streak >= 3 && streak + ' 连杀', bounty > 0 && '终结赏金 +' + bounty + ' G',
      ].filter(Boolean).join(' · ')}>
        {streak >= 3 && <><i className="spree-flame"/>{streak >= 8 ? '超神' : streak}</>}
        {bounty > 0 && <><Icon name="badge_bounty" size={11}/>+{bounty}</>}
      </span>}
    </button>
  );
}
const priority: Record<HighlightMarker['kind'], number> = {
  ace: 4, first_blood: 4, steal: 4, baron: 3, multi_kill: 3,
  dragon: 2, solo_kill: 2, teamfight: 1, contract: 1, tower: 0,
};
export function selectTimelineAnchors(highlights: readonly HighlightMarker[], durationTicks: number): HighlightMarker[] {
  const minGapTicks = Math.max(65, Math.ceil(durationTicks * 0.022));
  const anchors: HighlightMarker[] = [];
  for (const marker of highlights) {
    if (marker.kind === 'tower') continue;
    const last = anchors.at(-1);
    if (!last || marker.tick - last.tick >= minGapTicks) anchors.push(marker);
    else if (priority[marker.kind] > priority[last.kind]) anchors[anchors.length - 1] = marker;
  }
  return anchors;
}
const highlightLeadIn = (marker: HighlightMarker) => Math.max(0, marker.tick - 45);
export function highlightTitle(marker: HighlightMarker, index?: ReplayIndex) {
  if ((marker.kind === 'dragon' || marker.kind === 'baron') && index) {
    const obj = index.objectives.find((o) => o.tick === marker.tick);
    if (obj) {
      if (obj.monster === 'voidgrubs') return '虚空巢虫';
      if (obj.monster === 'herald') return '峡谷先锋';
      if (obj.monster === 'elder_dragon') return '远古巨龙';
    }
  }
  return marks[marker.kind];
}
export function highlightLabel(marker: HighlightMarker, index?: ReplayIndex) {
  return [clock(marker.tick), highlightTitle(marker, index), marker.focusSeats.join(' / ')].filter(Boolean).join(' · ');
}

export type BroadcastPanel = 'code' | 'analysis' | 'directory' | 'guide';
const guideSections = [
  { title: '回放控制', rows: [
    ['播放 / 暂停', ['Space']], ['后退 / 前进 10 秒', ['←', '→']], ['上一条 / 下一条精选', ['[', ']']],
    ['高光目录', ['H']], ['切换静音', ['M']],
  ] },
  { title: '观赛控制', rows: [
    ['装备面板', ['Tab', 'O']], ['纯净观赛', ['U']], ['全屏观看', ['F']],
    ['演进代码', ['C']], ['战术分析', ['T']], ['恢复镜头缩放', ['双击战场']],
  ] },
] as const;

function ShortcutGuide({ close }: { close: () => void }) {
  return <aside className="shortcut-guide" id="shortcut-guide" aria-labelledby="shortcut-title">
    <header><h3 id="shortcut-title">快捷键指南</h3><button onClick={close} aria-label="关闭快捷键指南">×</button></header>
    <div className="shortcut-columns">
      {guideSections.map(section => <section key={section.title}>
        <h4>{section.title}</h4>
        <dl>{section.rows.map(([label, keys]) => <div key={label}>
          <dt>{label}</dt><dd>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dd>
        </div>)}</dl>
      </section>)}
    </div>
    <div className="shortcut-speeds"><h4>播放倍速</h4>
      {[0.5, 1, 2, 4].map((v, i) => <span key={v}><kbd>{i + 1}</kbd>{v}×</span>)}
    </div>
    <footer><span><kbd>?</kbd> 开合指南</span><span><kbd>Esc</kbd> 关闭面板</span></footer>
  </aside>;
}

export function Timeline({
  index,
  t,
  seek,
  groups,
  panel,
  togglePanel,
  closePanel,
  toggleHud,
  openExport,
  isFullscreen,
  toggleFullscreen,
  playing,
  setScrubbing,
  toggle,
  speed,
  setSpeed,
  mode,
  setMode,
  focusLane,
  quality,
  setQuality,
}: {
  index: ReplayIndex;
  t: number;
  seek: (n: number) => void;
  groups: ReturnType<typeof highlightDirectory>;
  panel: BroadcastPanel | null;
  togglePanel: (panel: BroadcastPanel) => void;
  closePanel: () => void;
  toggleHud: () => void;
  openExport?: () => void;
  isFullscreen: boolean;
  toggleFullscreen: () => void;
  playing: boolean;
  setScrubbing: (active: boolean) => void;
  toggle: () => void;
  speed: number;
  setSpeed: (v: number) => void;
  mode: CameraMode;
  setMode: (m: CameraMode) => void;
  focusLane: (lane: Lane) => void;
  quality?: RenderQuality;
  setQuality?: (quality: RenderQuality) => void;
}) {
  const end = index.replay.header.durationTicks,
    [over, setOver] = useState<number>(), directoryOpen = panel === 'directory';
  const [filter, setFilter] = useState<HighlightFilter>('精选');
  const list = groups[filter];
  const directoryRows = useMemo(() => directoryOpen && list.map((marker, i) => (
    <button key={i} aria-label={highlightLabel(marker, index)} onClick={() => { seek(highlightLeadIn(marker)); closePanel(); }}>
      <time>{clock(marker.tick)}</time><b>{highlightTitle(marker, index)}</b><small>{marker.focusSeats.join(' / ')}</small>
    </button>
  )), [directoryOpen, list, index, seek, closePanel]);
  const anchors = useMemo(() => selectTimelineAnchors(index.replay.highlights, end), [index, end]);
  const x = (el: HTMLElement, client: number) => {
    const bounds = el.getBoundingClientRect();
    return clamp((client - bounds.left) / bounds.width, 0, 1) * end;
  };
  return (
    <section className="transport">
      {panel === 'guide' && <ShortcutGuide close={closePanel} />}
      {directoryOpen && <aside className="highlight-directory metal" aria-label="高光目录">
        <header><h3>高光目录</h3><span>{list.length} 个时刻</span><button aria-label="关闭高光目录" onClick={closePanel}>×</button></header>
        <nav className="highlight-filters" aria-label="高光分类">
          {highlightFilters.map(f => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f}<small>{groups[f].length}</small>
          </button>)}
        </nav>
        <div key={filter}>{list.length ? directoryRows : <p>本局没有这类高光</p>}</div>
      </aside>}
      <div className="transport-main">
        <button aria-label={playing ? '暂停回放' : '播放回放'} onClick={toggle} className="play">
          {playing ? 'Ⅱ' : '▶'}
        </button>
        <div className="ruler-row">
          <time>{clock(t)}</time>
          <div
            className="ruler"
            role="slider"
            tabIndex={0}
            aria-label="回放时间轴"
            aria-valuemin={0}
            aria-valuemax={end}
            aria-valuenow={Math.floor(t)}
            onPointerDown={(e) => {
              setScrubbing(true);
              e.currentTarget.setPointerCapture(e.pointerId);
              seek(x(e.currentTarget, e.clientX));
            }}
            onLostPointerCapture={() => setScrubbing(false)}
            onPointerMove={(e) => {
              const v = x(e.currentTarget, e.clientX);
              setOver(v);
              if (e.buttons === 1) seek(v);
            }}
            onPointerLeave={() => setOver(undefined)}
            onKeyDown={(e) => {
              if (e.key === 'Home' || e.key === 'End') {
                e.preventDefault();
                seek(e.key === 'Home' ? 0 : end);
              }
            }}
          >
            <i style={{ width: (t / (end || 1)) * 100 + '%' }} />
            {anchors.map((m) => (
              <button
                key={m.kind + m.tick}
                aria-label={highlightLabel(m, index)}
                title={highlightLabel(m, index)}
                style={{ left: (m.tick / (end || 1)) * 100 + '%' }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => seek(highlightLeadIn(m))}
              >
                {markGlyph[m.kind]}
              </button>
            ))}
            <b className="playhead" style={{ left: (t / (end || 1)) * 100 + '%' }} />
            {over !== undefined && (
              <small style={{ left: clamp((over / (end || 1)) * 100, 6, 94) + '%' }}>{clock(over)}</small>
            )}
          </div>
          <time>{clock(end)}</time>
        </div>
        <div className="play-controls">
          <select aria-label="播放倍速" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
            {[0.5, 1, 2, 4, 8].map(v => <option key={v} value={v}>{v}×</option>)}
          </select>
          <select aria-label="镜头模式" value={mode} onChange={e => setMode(e.target.value as CameraMode)}>
            <option value="auto">智能 OB</option><option value="follow">近景</option><option value="aerial">鸟瞰</option>
            {mode === 'free' && <option value="free">自由镜头</option>}
          </select>
          {setQuality && <select aria-label="画质" title="实时画质 · 视频导出独立采样" defaultValue={quality}
            onChange={e => setQuality(e.target.value as RenderQuality)}>
            <option value="auto">自动画质</option>
            <option value="smooth">流畅</option>
            <option value="high">高清</option>
            <option value="ultra">极致</option>
          </select>}
          <div className="lane-cameras" role="group" aria-label="分路镜头">
            {LANES.map(lane => <button key={lane} type="button" aria-label={'切到' + laneNames[lane]}
              title={'切到' + laneNames[lane]} onClick={() => focusLane(lane)}>{laneNames[lane].charAt(0)}</button>)}
          </div>
          <button className="highlight-toggle" aria-label="高光目录" aria-expanded={directoryOpen}
            onClick={() => togglePanel('directory')}>高光<span className="transport-label-tail">目录</span></button>
          {openExport && <button className="export-toggle" aria-label="导出视频" aria-haspopup="dialog"
            onClick={openExport}>导出<span className="transport-label-tail">视频</span></button>}
          <button className="cinema-toggle" aria-label="纯净观赛" aria-keyshortcuts="U"
            title="纯净观赛 · 隐藏全部界面 (U)" onClick={toggleHud}>纯净</button>
          <button className="fullscreen-toggle" aria-label={isFullscreen ? '退出全屏' : '全屏观看'} aria-keyshortcuts="F"
            title={isFullscreen ? '退出全屏 (F)' : '全屏观看 (F)'} onClick={toggleFullscreen}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d={isFullscreen
              ? 'M2 5h3V2m6 0v3h3m0 6h-3v3m-6 0v-3H2'
              : 'M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4'}/></svg>
          </button>
          <button className="shortcut-toggle" aria-label="快捷键指南" aria-expanded={panel === 'guide'}
            aria-controls={panel === 'guide' ? 'shortcut-guide' : undefined} onClick={() => togglePanel('guide')}>?</button>
        </div>
      </div>
    </section>
  );
}
function AnnouncementContent({ row, index, crest, compact }: { row: Announcement; index: ReplayIndex; crest: string; compact?: boolean }) {
  const { roster } = index.replay.header;
  const name = (seat: SeatId) => familyName(roster[seat].family);
  const participants = row.victim
    ? [row.actor && name(row.actor), name(row.victim)].filter(Boolean).join(' › ')
    : row.detail;
  const badge = row.icon === 'turret' || row.icon === 'inhibitor' ? row.icon : row.icon ? 'objective' : 'kill';
  return <>
    <span className="ann-actor">{row.actor
      ? <Portrait family={roster[row.actor].family} expression="smug"/>
      : <Icon name={crest}/>}</span>
    <div className="ann-copy">
      <div className="ann-tag"><i aria-hidden="true" className={'ann-mark ' + badge}/>{row.tag}</div>
      <div className="ann-title">
        {row.title}
        {!!row.bounty && (
          <strong className="ann-gold">
            <Icon name="badge_bounty" size={compact ? 12 : 16} />+{row.bounty} G
          </strong>
        )}
      </div>
      {!compact && <div className="ann-detail">{participants}{row.victim && row.detail && ' · ' + row.detail}</div>}
    </div>
    {row.assists.length > 0 && <div className="ann-assists" aria-label={'助攻 ' + row.assists.map(name).join('、')}>
      {!compact && <small>助攻</small>}
      <div>{row.assists.map(id => <Portrait key={id} family={roster[id].family}/>)}</div>
    </div>}
    <span className="ann-target">{row.victim ? <Portrait family={roster[row.victim].family} expression="shock"/>
      : badge === 'turret' || badge === 'inhibitor'
        ? <Icon name={badge === 'inhibitor' ? 'obj_inhibitor' : 'obj_turret'} size={compact ? 24 : 34}/>
      : <Icon name={row.icon!} size={compact ? 24 : 34}/>}</span>
  </>;
}

export function GlobalAnnouncements({ track, index, t, teams }: {
  track: readonly Announcement[]; index: ReplayIndex; t: number; teams: ReturnType<typeof teamsForMapSides>;
}) {
  const { banner, feed } = announcementsAt(track, t);
  const theme = (row: Announcement) => row.side + (row.tag === 'OBJECTIVE STOLEN' ? ' stolen' : '') +
    (row.tag === 'FIRST TOWER' || row.tag === 'FIRST BLOOD' || row.tag === 'DRAGON SOUL' || row.tag === 'ACE' || row.tag === 'PENTA KILL' ? ' major' : '');
  const bannerTheme = banner ? theme(banner) : '';
  return <div className="announcements">
    {banner && <div className={'ann-banner ' + bannerTheme} data-tag={banner.tag} role="status"
      style={{ opacity: Math.min(1, (banner.tick + BANNER_TICKS - t) / 10) }}>
      {(bannerTheme.includes('major') || bannerTheme.includes('stolen')) && (
        <img className="ann-wings" src="/assets/ui/announcer_wings.png" alt="" aria-hidden="true" draggable={false} />
      )}
      <AnnouncementContent index={index} row={banner} crest={teams[banner.side].crest}/>
    </div>}
    {feed.length > 0 && <ol className="ann-feed" aria-label="连续全图通告">
      {feed.map(row => <li key={row.id} className={theme(row)} aria-label={factionName(row.side) + ' · ' + row.title} data-tag={row.tag}>
        <AnnouncementContent index={index} row={row} crest={teams[row.side].crest} compact/>
      </li>)}
    </ol>}
  </div>;
}

export const LIVE_COMBAT_FEED_TICKS = 130;
export const LIVE_COMBAT_BURST_TICKS = 24;
const LIVE_COMBAT_MAX_ITEMS = 4;

export type LiveCombatFeedEntry =
  | {
      id: string;
      kind: 'kill';
      tick: number;
      age: number;
      fresh: boolean;
      side: Side;
      killer: SeatId;
      killerFamily: FamilyId;
      killerName: string;
      killerChampion: string;
      victim: SeatId;
      victimFamily: FamilyId;
      victimName: string;
      victimChampion: string;
      assists: readonly SeatId[];
      assistCount: number;
    }
  | {
      id: string;
      kind: 'ult' | 'skill';
      tick: number;
      age: number;
      fresh: boolean;
      side: Side;
      caster: SeatId;
      casterFamily: FamilyId;
      casterName: string;
      casterChampion: string;
      slot: string;
      skillName: string;
      result?: string;
    };

// A target in a cast event is only an aim point. Wait for recorded contacts.
function skillReport(index: ReplayIndex, champions: Lineup, cast: Cast, t: number) {
  const slot = skillSlot(cast.slot), hero = champions[cast.seatId];
  if (!slot) {
    const spell = summonerSpell(index, cast);
    if (spell === 'flash' || spell === 'cleanse')
      return { slot: cast.slot === 'SUMMONER_1' ? 'D' : 'F', skillName: spell === 'flash' ? '闪现' : '净化' };
    if (cast.itemId === 'zhonya_hourglass') return { slot: '◆', skillName: '金身' };
    return;
  }
  const skill = hero.kit[slot];
  if (slot !== 'R' && !hasControlPrimitive(skill, stageOfCast(index, cast, skill))) return;
  const targets = new Set<SeatId>();
  for (const hit of missileBindings(index, champions).casts.get(cast) ?? []) {
    if (hit.tick > t || hit.kind !== 'missile_hit') continue;
    const entity = index.replay.entities[index.ids.get(hit.targetId) ?? -1];
    if (entity?.kind === 'hero' && sideOf(entity.seatId) !== sideOf(cast.seatId)) targets.add(entity.seatId);
  }
  const airborne = new Set<SeatId>();
  for (const { position: center, tick, radius, knockup } of blastAreas(index, cast, skill)) {
    if (!knockup || tick > t) continue;
    for (const seat of SEAT_IDS) {
      if (sideOf(seat) === sideOf(cast.seatId)) continue;
      const entity = index.replay.entities[index.heroes[seat]];
      const lift = entity && latest(index.airborne.get(entity.id) ?? [], tick);
      if (lift?.tick !== tick || lift.durationTicks !== knockup ||
          Math.hypot(lift.position.x - center.x, lift.position.y - center.y) > radius) continue;
      const status = latest(index.statuses[seat], tick);
      if (status?.tick === tick && status.sourceSeat && status.sourceSeat !== cast.seatId) continue;
      airborne.add(seat);
    }
  }
  const affected = [...(airborne.size ? airborne : targets)];
  const result = affected.length ? (airborne.size ? '击飞 ' : '命中 ') +
    (affected.length === 1 ? champions[affected[0]!].name : affected.length + ' 人') : undefined;
  if (slot !== 'R' && !result) return;
  return { slot, skillName: skill.name, result };
}

export function computeLiveCombatFeed(
  index: ReplayIndex,
  champions: Record<SeatId, ChampionProfile>,
  t: number,
): LiveCombatFeedEntry[] {
  const from = Math.max(0, t - LIVE_COMBAT_FEED_TICKS);
  const { roster } = index.replay.header;
  const entries: LiveCombatFeedEntry[] = [];
  for (const e of index.window(index.actions, from, t)) {
    if (e.tick < from || e.tick > t) continue;
    const age = t - e.tick;
    if (e.kind === 'cast' && e.slot !== 'AA') {
      const report = skillReport(index, champions, e, t);
      if (!report) continue;
      const casterFamily = roster[e.seatId].family;
      entries.push({
        id: `${e.slot}/${e.tick}/${e.seatId}`,
        kind: e.slot === 'R' ? 'ult' : 'skill',
        tick: e.tick,
        age,
        fresh: age < LIVE_COMBAT_BURST_TICKS,
        side: sideOf(e.seatId),
        caster: e.seatId,
        casterFamily,
        casterName: familyName(casterFamily),
        casterChampion: champions[e.seatId].name,
        ...report,
      });
    } else if (e.kind === 'kill' && e.killer) {
      const killerFamily = roster[e.killer].family;
      const victimFamily = roster[e.victim].family;
      entries.push({
        id: `kill/${e.tick}/${e.killer}/${e.victim}`,
        kind: 'kill',
        tick: e.tick,
        age,
        fresh: age < LIVE_COMBAT_BURST_TICKS,
        side: sideOf(e.killer),
        killer: e.killer,
        killerFamily,
        killerName: familyName(killerFamily),
        killerChampion: champions[e.killer].name,
        victim: e.victim,
        victimFamily,
        victimName: familyName(victimFamily),
        victimChampion: champions[e.victim].name,
        assists: e.assists,
        assistCount: e.assists.length,
      });
    }
  }
  entries.sort((a, b) => a.tick - b.tick || Number(a.kind === 'kill') - Number(b.kind === 'kill'));
  return entries.slice(-LIVE_COMBAT_MAX_ITEMS);
}

export function LiveCombatFeed({
  index,
  champions,
  t,
}: {
  index: ReplayIndex;
  champions: Record<SeatId, ChampionProfile>;
  t: number;
}) {
  const entries = useMemo(() => computeLiveCombatFeed(index, champions, t), [index, champions, t]);
  if (!entries.length) return null;
  return (
    <div className="live-combat-feed" aria-label="实时团战战况流">
      {entries.map((entry) => {
        const fade = entry.age > LIVE_COMBAT_FEED_TICKS - 18
          ? clamp((LIVE_COMBAT_FEED_TICKS + 1 - entry.age) / 19, 0.12, 1)
          : 1;
        if (entry.kind !== 'kill') {
          const champ = champions[entry.caster];
          const slot = skillSlot(entry.slot as Cast['slot']);
          return (
            <div
              key={entry.id}
              className={'live-feed-item ' + entry.kind + ' ' + entry.side + (entry.fresh ? ' is-fresh' : '')}
              data-feed-kind={entry.kind}
              data-caster={entry.caster}
              style={{ opacity: fade }}
            >
              <span className={'feed-avatar ' + entry.side}>
                {slot && champ.lolChampionKey ? <Icon name={abilityArt(champ.slug, slot)} size={15}/> :
                  <Portrait family={entry.casterFamily} expression="angry" />}
              </span>
              <span className="feed-name" title={`${entry.casterName} · ${entry.casterChampion}`}>
                {entry.casterChampion}
              </span>
              <b className="feed-ult-badge">{entry.slot}</b>
              <strong className="feed-ult-skill">{entry.skillName}</strong>
              {entry.result && <span className="feed-result">{entry.result}</span>}
            </div>
          );
        }
        return (
          <div
            key={entry.id}
            className={'live-feed-item kill ' + entry.side + (entry.fresh ? ' is-fresh' : '')}
            data-feed-kind="kill"
            data-killer={entry.killer}
            data-victim={entry.victim}
            style={{ opacity: fade }}
          >
            <span className={'feed-avatar ' + entry.side}>
              <Portrait family={entry.killerFamily} expression="smug" />
            </span>
            <span className="feed-name" title={`${entry.killerName} · ${entry.killerChampion}`}>
              {entry.killerChampion}
            </span>
            <svg className="feed-kill-sword" viewBox="0 0 14 14" aria-label="击杀">
              <path d="M11.8 2.2 6.1 7.9 4.5 6.3 3.4 7.4l1.9 1.9-2.8 2.8 1.1 1.1 2.8-2.8 1.9 1.9 1.1-1.1-1.6-1.6 5.7-5.7V2.2h-1.7Z" />
            </svg>
            <span className={'feed-avatar victim ' + sideOf(entry.victim)}>
              <Portrait family={entry.victimFamily} expression="shock" />
            </span>
            <span className="feed-name victim" title={`${entry.victimName} · ${entry.victimChampion}`}>
              {entry.victimChampion}
            </span>
            {entry.assistCount > 0 && (
              <small className="feed-assists">+{entry.assistCount}</small>
            )}
          </div>
        );
      })}
    </div>
  );
}
export function chartTimeTicks(spanTicks: number): number[] {
  const minute = 60 * TICK_RATE_HZ;
  const minimumMinutes = Math.max(1, Math.ceil(spanTicks / (6 * minute)));
  const minutes = [1, 3, 5, 10, 15].find(n => n >= minimumMinutes) ?? 15 * Math.ceil(minimumMinutes / 15);
  const step = minutes * minute;
  return Array.from({ length: Math.floor(Math.max(0, spanTicks) / step) + 1 }, (_, i) => i * step);
}
function GoldTimeline({ index, t, seek }: { index: ReplayIndex; t: number; seek: (tick: number) => void }) {
  const end = index.replay.header.durationTicks, samples = index.replay.economySamples;
  const [hover, setHover] = useState<number>();
  const x = (tick: number) => goldPlot.left + tick / (end || 1) * (goldPlot.right - goldPlot.left);
  const peak = useMemo(() => samples.reduce((n, s) => Math.max(n, Math.abs(s.goldDiff), Math.abs(s.experienceDiff)), 200), [samples]);
  const lines = useMemo(() => {
    const points = (key: 'goldDiff' | 'experienceDiff') => samples.map(s =>
      (goldPlot.left + s.tick / (end || 1) * (goldPlot.right - goldPlot.left)) + ',' + (53 - s[key] / peak * 43)).join(' ');
    return { gold: points('goldDiff'), xp: points('experienceDiff') };
  }, [samples, peak, end]);
  const diff = latest(samples, hover ?? t)?.goldDiff ?? 0;
  const tickAt = (e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return goldSeekTick((e.clientX - rect.left) / rect.width, end);
  };
  return <div className="gold-timeline">
    <div className="chart-readout"><time>{clock(hover ?? t)}</time><b className={diff < 0 ? 'red' : 'blue'}>
      {diff === 0 ? '经济持平' : (diff > 0 ? '蓝方' : '红方') + ' +' + Math.abs(diff).toLocaleString()}
    </b><small>虚线 经验差 · 点击定位</small></div>
    <svg className="econ-chart" viewBox="0 0 320 118" preserveAspectRatio="none" tabIndex={0} role="slider"
      aria-label="经济差曲线，点击定位回放" aria-valuemin={0} aria-valuemax={end} aria-valuenow={Math.floor(t)}
      aria-valuetext={clock(t)} onPointerMove={e => setHover(tickAt(e))} onPointerLeave={() => setHover(undefined)}
      onClick={e => seek(tickAt(e))} onKeyDown={e => {
        if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
        e.preventDefault();
        seek(e.key === 'Home' ? 0 : e.key === 'End' ? end : clamp(t + (e.key === 'ArrowLeft' ? -200 : 200), 0, end));
      }}>
      <defs><linearGradient id="gold-lead" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="10" y2="96">
        <stop offset="50%" stopColor="#58c9ff"/><stop offset="50%" stopColor="#ff808e"/>
      </linearGradient></defs>
      {[peak, 0, -peak].map((v,i) => <g key={i}>
        <line x1="40" x2="300" y1={10+i*43} y2={10+i*43} stroke={i === 1 ? '#82909b' : '#33404d'}/>
        <text x="35" y={13+i*43} textAnchor="end">{v > 0 ? '+' : v < 0 ? '−' : ''}{fmt(Math.abs(v))}</text>
      </g>)}
      {chartTimeTicks(end).map(tick => <g className="time-grid" key={tick}>
        <line x1={x(tick)} x2={x(tick)} y1="10" y2="96" stroke="#35434e" strokeDasharray="2 3"/>
        <text x={x(tick)} y="112" textAnchor="middle">{clock(tick)}</text>
      </g>)}
      {!!samples.length && <polygon fill="url(#gold-lead)" opacity=".35"
        points={x(samples[0]!.tick) + ',53 ' + lines.gold + ' ' + x(samples.at(-1)!.tick) + ',53'}/>}
      <polyline fill="none" stroke="#d9c5a1" strokeWidth="1" strokeDasharray="2 3" points={lines.xp}/>
      <polyline fill="none" stroke="url(#gold-lead)" strokeWidth="2" points={lines.gold}/>
      <line x1={x(t)} x2={x(t)} y1="7" y2="97" stroke="#fff0bd" strokeWidth="1.4"/>
      {hover !== undefined && <line x1={x(hover)} x2={x(hover)} y1="7" y2="97" stroke="#d1dbe2" strokeDasharray="2 2"/>}
    </svg>
  </div>;
}

function TacticalComms({ index, selected, t }: { index: ReplayIndex; selected: SeatId; t: number }) {
  const intent = latest(index.intents[selected], t);
  const messages = useMemo(() => index.tactics.filter(e => e.kind === 'comms'), [index]);
  const end = upper(messages, t, e => e.tick);
  return <section className="tactical-comms" aria-label="席位意图与近期战术通信">
    <div><b>席位意图</b><small>{selected} · {familyName(index.replay.header.roster[selected].family)}</small></div>
    <p>{intent?.intentTag || '暂无席位意图'}</p>
    <div><b>近期战术通信</b></div>
    {end ? <ol>{messages.slice(Math.max(0, end - 5), end).reverse().map(({ message, tick }, i) => {
      const op = message.operation;
      return <li key={tick + '/' + i}><time>{clock(tick)}</time><strong className={sideOf(message.from)}>{message.from}</strong>
        <span>{op.kind === 'PROPOSE' ? proposalCalls[op.intent] : op.kind === 'ACK' ? 'ACK · 确认配合' :
          op.kind === 'REJECT' ? 'REJECT · 拒绝提议' : op.kind === 'COUNTER' ? 'COUNTER · ' + proposalCalls[op.intent] :
          op.kind === 'PING' ? 'PING · ' + pingLabels[op.pingKind] : 'SOS · 请求支援'}</span></li>;
    })}</ol> : <p>暂无通信记录</p>}
  </section>;
}

export function AnalyticsDrawer({
  index,
  t,
  selected,
  sides = sidesForReplay(index.replay),
  seek,
  snap,
  close,
}: {
  index: ReplayIndex;
  t: number;
  selected: SeatId;
  sides?: Record<Side, Side>;
  seek: (tick: number) => void;
  snap?: SeatSnapshot;
  close: () => void;
}) {
  const [tab, setTab] = useState(0);
  const teams = teamsForMapSides(index.replay.header.seriesId, sides);
  const stats = useMemo(() => tab === 0 ? tacticalStats(index, t) : undefined, [tab, index, t]);
  const selectedStats = latest(index.stats[selected], t);
  const legacyCpu = selectedStats?.cpuMs !== undefined, limit = legacyCpu ? 8 : SEAT_FUEL_STEPS;
  const usage = (s?: Stats) => legacyCpu ? s?.cpuMs?.toFixed(2) : s?.fuelUsed?.toLocaleString('zh-CN');

  return (
    <aside className="drawer tactical-drawer metal" aria-label="战术分析">
      <header>
        <h2>战术分析</h2>
        <button onClick={close} aria-label="关闭侧栏">
          ×
        </button>
      </header>
      <div className="seg">
        <button onClick={() => setTab(0)} className={!tab ? 'active' : ''}>
          经济与伤害
        </button>
        <button onClick={() => setTab(1)} className={tab ? 'active' : ''}>
          选手工作区
        </button>
      </div>
      <TacticalComms index={index} selected={selected} t={t}/>
      {stats ? (
        <>
          <div className="panel-title"><span>经济差走势</span><small>{teams.blue.tag} − {teams.red.tag}</small></div>
          <GoldTimeline index={index} t={t} seek={seek}/>
          <section className="rift-strip" aria-label="峡谷与史诗增益">
            <div className="rift-heading"><b>{stats.terrain ? elementNames[stats.terrain] : '基础'}峡谷</b>
              {stats.teams.map(({side}) => <span className={side} key={side}>{side === 'blue' ? '蓝' : '红'}方 {stats.dragons[side]} 龙 · {stats.soul[side] ? elementNames[stats.soul[side]!] + '龙魂' : '无魂'}</span>)}
            </div>
            <div className="buff-timers">{(['baron','elder_dragon'] as const).map(kind => {
              const buff = stats.buffs[kind];
              return <div key={kind}><Icon name={kind === 'baron' ? 'obj_baron' : 'obj_elder'} size={20}/>
                <span>{kind === 'baron' ? '男爵' : '远古龙'}增益</span>
                <b className={buff?.side}>{buff ? (buff.side === 'blue' ? '蓝 ' : '红 ') + clock(Math.ceil(buff.ticks / 20) * 20) : '未激活'}</b>
              </div>;
            })}</div>
          </section>
          <div className="panel-title"><span>队内英雄伤害占比</span><small>{stats.estimated ? '观测估算' : '实时统计'}</small></div>
          <div className="damage-table">{stats.teams.map(({side,rows}) => <section key={side} className={side}>
            <header><b>{teams[side].tag} · {side === 'blue' ? '蓝方' : '红方'}</b><span>队内占比</span><span title="当前未花费余金">余金</span><span>CS</span></header>
            {rows.map(row => <div key={row.id} className="damage-row">
              <strong><small>{row.id}</small> {familyName(index.replay.header.roster[row.id].family)}</strong>
              <div className="damage-share"><i><i style={{width: row.share + '%'}}/></i><b>{row.share.toFixed(1)}%</b></div>
              <span>{row.gold?.toLocaleString() ?? '—'}</span><span>{row.cs ?? '—'}</span>
            </div>)}
          </section>)}</div>
        </>
      ) : (
        <>
          <div className="cpu-live">
            <b>{selected} · {familyName(index.replay.header.roster[selected].family)} {legacyCpu ? '单步 CPU' : '单步指令预算'}</b>
            <strong>{usage(selectedStats) ?? '—'} {legacyCpu ? 'ms' : '步'}</strong>
            <span>/ {legacyCpu ? '8.00 ms' : '32,768 步'}</span>
          </div>
          <div className="cpu-table" aria-label={legacyCpu ? '十席实时 CPU 耗时' : '十席确定性步数'}>
            {SEAT_IDS.map((id) => {
              const stats = latest(index.stats[id],t), cur = (legacyCpu ? stats?.cpuMs : stats?.fuelUsed) ?? 0;
              return (
                <div key={id} className={id === selected ? 'selected' : ''}>
                  <b>{id}</b>
                  <i>
                    <em
                      style={{
                        width: Math.min(100, (cur / limit) * 100) + '%',
                        background: cur > limit ? 'var(--red)' : 'var(--mint)',
                      }}
                    />
                  </i>
                  <span>{usage(stats) ?? '—'}</span>
                </div>
              );
            })}
          </div>
          {snap ? <CodeReader snapshot={snap} /> : <p>等待本场对应版本的席位快照</p>}
        </>
      )}
    </aside>
  );
}
