import { useId, useMemo } from 'react';
import { LANES, MAP_SIZE, pointInCircle, RIFT_MAP_SPEC as map, SEAT_IDS, sideOf } from '@arena/protocol';
import type { DragonElement, ReplayFrameState, SeatId, Vec2 } from '@arena/protocol';
import { objectiveSchedules, upper } from '../data/demo-replay.js';
import { summonerSpell } from '../stage/combatCues.js';
import { mini } from '../stage/island.js';
import {
  MONSTER_INITIAL_SPAWN_TICKS,
  MONSTER_RESPAWN_TICKS,
  type MonsterKind,
  type ReplayIndex,
} from '../services/replayIndex.js';

const unitsPerPoint = MAP_SIZE / 100;
const coords = (p: Vec2): [number, number] => [p.x / unitsPerPoint, 100 - p.y / unitsPerPoint];
const poly = (p: readonly Vec2[]) => p.map((point) => coords(point).join(',')).join(' ');
const walls = map.obstacles.map((o) => ({
  id: o.id,
  points: poly(o.polygon),
  pit: o.site === 'pit-back' || o.site === 'pit-rim',
}));
const wallLayer = (
  <g strokeLinejoin="round">
    <g transform="translate(.16 .28)" fill="#15212A" stroke="#15212A" strokeWidth=".36">
      {walls.map((wall) => <polygon key={wall.id} points={wall.points} />)}
    </g>
    {walls.map((wall) => (
      <polygon
        key={wall.id}
        points={wall.points}
        fill={wall.pit ? '#748592' : '#5D6E7C'}
        stroke={wall.pit ? '#A4AFB4' : '#8899A4'}
        strokeWidth={wall.pit ? 0.26 : 0.23}
      />
    ))}
  </g>
);
type Cast = ReplayIndex['casts']['B1'][number];
type States = readonly (ReplayFrameState | undefined)[];
const translate = (p: Vec2) => 'translate(' + coords(p).join(' ') + ')';

const MAJOR_TIMER_TICKS = 1200; // 60s grey hourglass (Buff / Scuttle / Epic)
const IMMINENT_TIMER_TICKS = 300; // 15s gold hourglass (Buff / Scuttle / Epic) & minor camp grey hourglass
const BARON_INITIAL_SPAWN = MONSTER_INITIAL_SPAWN_TICKS.baron;
const INHIBITOR_RING_RADIUS = 2.05;
const INHIBITOR_RING_CIRCUMFERENCE = 2 * Math.PI * INHIBITOR_RING_RADIUS;

const DRAGON_TINT: Readonly<Record<DragonElement, string>> = {
  infernal: '#FF7045',
  mountain: '#E0AA5B',
  ocean: '#3EE6CC',
  cloud: '#C4E7FF',
  hextech: '#52B7FF',
  chemtech: '#A6E84B',
};

export type MinimapMonsterStatus = 'alive' | 'imminent' | 'upcoming' | 'upcoming_minor';
export interface MinimapMonsterMarker {
  readonly id: string;
  readonly kind: MonsterKind;
  readonly status: MinimapMonsterStatus;
  readonly position: Vec2;
  readonly remainingTicks: number;
  readonly element?: DragonElement;
}

function isMinorCamp(kind: MonsterKind) {
  return kind === 'gromp' || kind === 'wolves' || kind === 'raptors' || kind === 'krugs';
}

function isEpicKind(kind: MonsterKind) {
  return kind === 'elemental_dragon' || kind === 'elder_dragon' || kind === 'herald' || kind === 'baron';
}

export function resolveMinimapMonsters(index: ReplayIndex, states: States, t: number): MinimapMonsterMarker[] {
  const tracks = index.monsterTracks;
  if (!tracks.length) return [];
  const claimed = index.objectives.filter((o) => o.tick <= t);
  const dragonKills = claimed.filter((o) => o.monster === 'elemental_dragon');
  const soulEvent =
    claimed.find((o) => o.soulElement) ??
    (() => {
      const counts = { blue: 0, red: 0 };
      for (const d of dragonKills) {
        counts[d.creditedSide]++;
        if (counts[d.creditedSide] === 4) return d;
      }
      return undefined;
    })();
  const soulTick = soulEvent?.tick;
  const schedule = objectiveSchedules.get(index.replay);
  const dragonElement = index.dragonElementAt(t) ?? 'infernal';

  const markers: MinimapMonsterMarker[] = [];
  for (const track of tracks) {
    const { entityIndex, id, monsterKind: kind, home, spawns, deaths } = track;
    const live = states[entityIndex];
    const alive = !!live && live.hp > 0 && live.pose !== 'dead';

    // Exclusive pit occupancy: baron replaces herald from baron's 60s countdown onward; elder replaces dragon after soul.
    if (kind === 'herald' && !alive && t >= BARON_INITIAL_SPAWN - MAJOR_TIMER_TICKS) continue;
    if (kind === 'baron' && !alive && t < BARON_INITIAL_SPAWN - MAJOR_TIMER_TICKS && !spawns.length) continue;
    if (kind === 'elemental_dragon' && !alive && soulTick !== undefined) continue;
    if (kind === 'elder_dragon' && !alive && soulTick === undefined && !spawns.length) continue;

    if (alive) {
      markers.push({
        id,
        kind,
        status: 'alive',
        position: { x: live.x, y: live.y },
        remainingTicks: 0,
        element: kind === 'elemental_dragon' ? dragonElement : undefined,
      });
      continue;
    }

    const nextIdx = upper(spawns, t, (n) => n);
    let nextSpawn = spawns[nextIdx];
    if (nextSpawn === undefined) {
      const deathIdx = upper(deaths, t, (n) => n) - 1;
      const lastDeath = deathIdx >= 0 ? deaths[deathIdx] : undefined;
      if (lastDeath !== undefined) {
        if (kind === 'herald' || (kind === 'elemental_dragon' && soulTick !== undefined)) {
          nextSpawn = Infinity;
        } else {
          nextSpawn = lastDeath + MONSTER_RESPAWN_TICKS[kind];
        }
      } else if (spawns.length === 0) {
        const scheduled = schedule?.find((o) => o.monster === kind && o.spawn > t);
        if (scheduled) {
          nextSpawn = scheduled.spawn;
        } else if (kind === 'elder_dragon') {
          nextSpawn = soulTick !== undefined ? soulTick + MONSTER_RESPAWN_TICKS.elder_dragon : Infinity;
        } else if (kind === 'herald' && t >= BARON_INITIAL_SPAWN) {
          nextSpawn = Infinity;
        } else {
          const init = MONSTER_INITIAL_SPAWN_TICKS[kind];
          nextSpawn = init > t ? init : Infinity;
        }
      } else {
        nextSpawn = Infinity;
      }
    }

    const remaining = nextSpawn - t;
    if (!Number.isFinite(remaining) || remaining <= 0) continue;

    if (isMinorCamp(kind)) {
      if (remaining <= IMMINENT_TIMER_TICKS) {
        markers.push({ id, kind, status: 'upcoming_minor', position: home, remainingTicks: remaining });
      }
    } else if (remaining <= IMMINENT_TIMER_TICKS) {
      markers.push({
        id,
        kind,
        status: 'imminent',
        position: home,
        remainingTicks: remaining,
        element: kind === 'elemental_dragon' ? dragonElement : undefined,
      });
    } else if (remaining <= MAJOR_TIMER_TICKS) {
      markers.push({
        id,
        kind,
        status: 'upcoming',
        position: home,
        remainingTicks: remaining,
        element: kind === 'elemental_dragon' ? dragonElement : undefined,
      });
    }
  }
  return markers;
}

interface HeroBadge {
  readonly id: SeatId;
  readonly x: number;
  readonly y: number;
  readonly ox: number;
  readonly oy: number;
  readonly recalling: boolean;
}

/** Gently separate overlapping minimap portraits without drifting off their lane or jungle quadrant. */
function layoutHeroBadges(raw: readonly HeroBadge[]): readonly HeroBadge[] {
  const items = raw.map((h) => ({ ...h }));
  const minDist = 7.4;
  const maxOffset = 2.5;
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]!,
          b = items[j]!;
        const dx = b.x - a.x,
          dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist >= minDist) continue;
        const push = (minDist - dist) * 0.5;
        const angle = (i * 1.9 + j * 2.7) % (Math.PI * 2);
        const nx = dist > 0.01 ? dx / dist : Math.cos(angle);
        const ny = dist > 0.01 ? dy / dist : Math.sin(angle);
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
        moved = true;
      }
    }
    for (const h of items) {
      const dx = h.x - h.ox,
        dy = h.y - h.oy;
      const off = Math.hypot(dx, dy);
      if (off > maxOffset) {
        h.x = h.ox + (dx / off) * maxOffset;
        h.y = h.oy + (dy / off) * maxOffset;
      }
      h.x = Math.min(95.5, Math.max(4.5, h.x));
      h.y = Math.min(95.5, Math.max(4.5, h.y));
    }
    if (!moved) break;
  }
  return items;
}

function Hourglass({
  status,
  epic,
  t,
}: {
  status: 'imminent' | 'upcoming' | 'upcoming_minor';
  epic: boolean;
  t: number;
}) {
  const imminent = status === 'imminent';
  const scale = epic ? 1.22 : status === 'upcoming_minor' ? 0.72 : 0.96;
  const fill = imminent ? '#FFD95E' : status === 'upcoming_minor' ? '#95A7B1' : '#AEBFC9';
  const pulse = imminent ? 0.55 + 0.45 * Math.sin((t * Math.PI) / 10) : 0;
  return (
    <g
      className={'map-hourglass ' + status}
      transform={'scale(' + scale + ')'}
      aria-label={imminent ? '野怪即将刷新' : '野怪刷新倒计时'}
    >
      {imminent && (
        <circle r={2.8 + pulse * 0.8} fill="none" stroke="#FFE17D" strokeWidth="0.45" opacity={0.35 + pulse * 0.45} />
      )}
      <circle r="2.35" fill="#0B131ACC" />
      <path d="M-1.35 -1.85 H1.35 L0.38 0 L1.35 1.85 H-1.35 L-0.38 0 Z" fill={fill} stroke="#0B131A" strokeWidth="0.38" />
      <path d="M-1.65 -1.85 H1.65 M-1.65 1.85 H1.65" stroke={fill} strokeWidth="0.46" strokeLinecap="round" />
    </g>
  );
}

function MonsterMarker({ marker, t }: { marker: MinimapMonsterMarker; t: number }) {
  const { kind, status, position, element } = marker;
  const epic = isEpicKind(kind);
  return (
    <g className={'map-monster ' + kind + ' ' + status} data-monster={marker.id} transform={translate(position)}>
      {status !== 'alive' ? (
        <Hourglass status={status} epic={epic} t={t} />
      ) : kind === 'blue_buff' ? (
        <g aria-label="蓝 Buff 存活">
          <circle r="2.35" fill="#0A141DD9" stroke="#2D7DA8" strokeWidth="0.4" />
          <path d="M0 -1.75 L1.55 0 L0 1.75 L-1.55 0 Z" fill="#46D6FF" stroke="#08131B" strokeWidth="0.32" />
          <circle r="0.62" fill="#E8FBFF" />
        </g>
      ) : kind === 'red_buff' ? (
        <g aria-label="红 Buff 存活">
          <circle r="2.35" fill="#180D0AD9" stroke="#A64A2E" strokeWidth="0.4" />
          <path d="M0 -1.75 L1.55 0 L0 1.75 L-1.55 0 Z" fill="#FF7347" stroke="#180B08" strokeWidth="0.32" />
          <circle r="0.62" fill="#FFE8B0" />
        </g>
      ) : kind === 'scuttle' ? (
        <g aria-label="河蟹存活">
          <circle r="1.95" fill="#0A1916D9" stroke="#2FA37E" strokeWidth="0.35" />
          <path d="M-1.15 0 L0 -1.05 L1.15 0 L0 1.05 Z" fill="#52F2B4" />
        </g>
      ) : kind === 'elemental_dragon' ? (
        <g aria-label="元素亚龙存活">
          <circle r="3.15" fill="#0B131CE6" stroke={DRAGON_TINT[element ?? 'infernal']} strokeWidth="0.55" />
          <path
            d="M0 -2.1 L0.85 -0.6 L2.25 -1.15 L1.45 0.55 L0 2.05 L-1.45 0.55 L-2.25 -1.15 L-0.85 -0.6 Z"
            fill={DRAGON_TINT[element ?? 'infernal']}
          />
        </g>
      ) : kind === 'elder_dragon' ? (
        <g aria-label="远古巨龙存活">
          <circle r="3.45" fill="#14130BE6" stroke="#FFE99E" strokeWidth="0.6" />
          <path
            d="M0 -2.35 L0.9 -0.65 L2.45 -1.2 L1.55 0.65 L0 2.25 L-1.55 0.65 L-2.45 -1.2 L-0.9 -0.65 Z"
            fill="#FFF3BD"
          />
        </g>
      ) : kind === 'herald' ? (
        <g aria-label="峡谷先锋存活">
          <circle r="3.1" fill="#130D1CE6" stroke="#C582FF" strokeWidth="0.55" />
          <path d="M-2.05 0 Q0 -1.75 2.05 0 Q0 1.75 -2.05 0 Z" fill="#C77DFF" />
          <circle r="0.72" fill="#FFF2FF" />
        </g>
      ) : kind === 'baron' ? (
        <g aria-label="纳什男爵存活">
          <circle r="3.4" fill="#150C1EE6" stroke="#DA8FFF" strokeWidth="0.6" />
          <path d="M-2.1 1.45 L-1.75 -1.25 L-0.65 -0.15 L0 -1.95 L0.65 -0.15 L1.75 -1.25 L2.1 1.45 Z" fill="#DA8FFF" />
          <circle cx="-0.7" cy="0.5" r="0.32" fill="#FFE88A" />
          <circle cx="0.7" cy="0.5" r="0.32" fill="#FFE88A" />
        </g>
      ) : (
        <circle r="1.42" fill="#F2CA5B" stroke="#10181D" strokeWidth="0.5" aria-label="野怪存活" />
      )}
    </g>
  );
}

function TeleportBeacon({ cast, index, states, t }: { cast: Cast; index: ReplayIndex; states: States; t: number }) {
  const caster = index.heroes[cast.seatId],
    target = cast.targetId ? index.ids.get(cast.targetId) : undefined;
  const destination = target === undefined ? cast.targetPos : states[target] ?? cast.targetPos;
  const channeled = useMemo(() => index.frame(cast.tick)[caster]?.pose === 'channel', [index, cast, caster]);
  const actor = states[caster];
  if (
    !destination ||
    actor?.pose === 'dead' ||
    actor?.pose === 'stunned' ||
    (channeled && actor?.pose !== 'channel') ||
    (target !== undefined && !states[target]?.hp)
  )
    return null;
  const phase = ((t - cast.tick) % 20) / 20;
  return (
    <g
      className="map-teleport"
      aria-label="传送信标"
      transform={translate(destination)}
      fill="none"
      stroke={sideOf(cast.seatId) === 'blue' ? '#6af4ff' : '#ff91c8'}
    >
      <circle r={3 + phase * 4.5} opacity={1 - phase * 0.7} strokeWidth="1.3" />
      <circle r={2 + phase * 1.5} strokeWidth=".85" />
      <path d="M0 -2.1 1.5 0 0 2.1 -1.5 0Z" fill="currentColor" stroke="none" />
    </g>
  );
}

export function Minimap({
  index,
  states,
  t,
  focus,
  frustum,
  selected,
}: {
  index: ReplayIndex;
  states: States;
  t: number;
  focus: (p: Vec2) => void;
  frustum: Vec2[];
  selected?: SeatId;
}) {
  const clip = useId();
  const casts = index.window(index.actions, t - 60, t).filter((e) => e.kind === 'cast');
  const kills = index.window(index.kills, t - 40, t).filter((e) => t - e.tick < 40);
  const teleports = casts.filter(
    (e) => t - e.tick < 60 && (e.targetPos || e.targetId) && summonerSpell(index, e) === 'teleport',
  );
  const monsters = resolveMinimapMonsters(index, states, t);
  const heroBadges = layoutHeroBadges(
    SEAT_IDS.flatMap((id) => {
      const s = states[index.heroes[id]];
      if (!s || s.hp <= 0 || s.pose === 'dead') return [];
      const p = mini(s);
      const x = p.x * 100,
        y = p.y * 100;
      return [{ id, x, y, ox: x, oy: y, recalling: s.pose === 'recall' }];
    }),
  );

  function contested(pit: (typeof map.pits)[keyof typeof map.pits]) {
    if (
      SEAT_IDS.some((id) => {
        const s = states[index.heroes[id]];
        return s && s.hp > 0 && (s.pose === 'attack' || s.pose === 'cast') && pointInCircle(s, pit);
      })
    )
      return true;
    // A ranged hero on the rim can hit a champion or the epic monster inside the pit.
    return casts.some((cast) => {
      if (t - cast.tick >= 16 || !cast.targetId || cast.slot === 'WARD') return false;
      const i = index.ids.get(cast.targetId),
        target = i === undefined ? undefined : index.replay.entities[i];
      const position = cast.targetPos ?? (i === undefined ? undefined : states[i]);
      return (
        ((target?.kind === 'hero' && sideOf(target.seatId) !== sideOf(cast.seatId)) || target?.kind === 'monster') &&
        position &&
        pointInCircle(position, pit)
      );
    });
  }

  function jump(el: SVGSVGElement, x: number, y: number) {
    const r = el.getBoundingClientRect();
    focus({
      x: Math.min(MAP_SIZE, Math.max(0, ((x - r.x) / r.width) * MAP_SIZE)),
      y: Math.min(MAP_SIZE, Math.max(0, (1 - (y - r.y) / r.height) * MAP_SIZE)),
    });
  }

  const roster = index.replay.header.roster;

  return (
    <div className="minimap metal">
      <div className="map-caption">
        <b>峡谷战术图</b>
        <span>TACTICAL MAP</span>
      </div>
      <div className="minimap-stage">
        <svg
          viewBox="0 0 100 100"
          role="button"
          tabIndex={0}
          aria-label="峡谷小地图移镜"
          onKeyDown={(e) => {
            if (e.key === 'Enter') focus(map.center);
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            jump(e.currentTarget, e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (e.buttons === 1) jump(e.currentTarget, e.clientX, e.clientY);
          }}
        >
          <defs>
            <clipPath id={clip}>
              <polygon points={poly(map.lowland.polygon)} />
            </clipPath>
          </defs>
          <polygon points={poly(map.lowland.polygon)} fill="#22362F" stroke="#7A8E6B" strokeWidth=".6" />
          <g clipPath={'url(#' + clip + ')'}>
            <polygon points={poly(map.river.polygon)} fill="#2E6576" />
            {wallLayer}
            {LANES.map((l) => (
              <polyline
                key={l}
                points={poly(map.lanes[l].waypoints)}
                fill="none"
                stroke="#8D856D"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
            {Object.values(map.pits).map((p) => (
              <g key={p.id} transform={translate(p.center)}>
                <circle
                  r={p.radius / unitsPerPoint}
                  fill="#0F202866"
                  stroke={p.id === 'baron-pit' ? '#A386DC' : '#5AC9C6'}
                  strokeWidth=".5"
                />
                {contested(p) && (
                  <circle
                    className="map-pit-contest"
                    data-pit={p.id}
                    aria-label="史诗龙坑交战"
                    r={p.radius / unitsPerPoint + 1.5 + (1 + Math.sin((t * Math.PI) / 12)) * 0.9}
                    fill="none"
                    stroke={p.id === 'baron-pit' ? '#dca3ff' : '#ffda72'}
                    strokeWidth="1.45"
                  />
                )}
              </g>
            ))}
            {map.structures.map((s) => {
              const info = index.structure(s.id, t);
              const sideColor = s.side === 'blue' ? '#56D3FF' : '#FF6783';
              const dimColor = s.side === 'blue' ? '#2B6985' : '#853244';
              if (s.kind === 'nexus') {
                return (
                  <g key={s.id} className="map-structure nexus" transform={translate(s.position)} opacity={info.destroyed ? 0.2 : 1}>
                    <path d="M0 -2.55 L2.55 0 L0 2.55 L-2.55 0 Z" fill={sideColor} stroke="#091219" strokeWidth="0.5" />
                    <circle r="0.95" fill="#F5FAFF" />
                  </g>
                );
              }
              if (s.kind === 'inhibitor') {
                if (info.destroyed && info.destroyedAt !== undefined && info.respawnAt !== undefined) {
                  const span = Math.max(1, info.respawnAt - info.destroyedAt);
                  const progress = Math.min(1, Math.max(0, (t - info.destroyedAt) / span));
                  const dashOffset = INHIBITOR_RING_CIRCUMFERENCE * (1 - progress);
                  const soon = info.respawnAt - t <= IMMINENT_TIMER_TICKS;
                  return (
                    <g
                      key={s.id}
                      className="map-structure inhibitor respawning"
                      data-structure={s.id}
                      aria-label="高地水晶复活倒计时"
                      transform={translate(s.position)}
                    >
                      <circle r={INHIBITOR_RING_RADIUS + 0.35} fill="#0A121AD9" stroke={dimColor} strokeWidth="0.4" />
                      <circle
                        r={INHIBITOR_RING_RADIUS}
                        fill="none"
                        stroke={soon ? '#FFE078' : sideColor}
                        strokeWidth="0.82"
                        strokeDasharray={INHIBITOR_RING_CIRCUMFERENCE}
                        strokeDashoffset={dashOffset}
                        transform="rotate(-90)"
                        strokeLinecap="round"
                      />
                    </g>
                  );
                }
                return (
                  <g key={s.id} className="map-structure inhibitor" data-structure={s.id} transform={translate(s.position)}>
                    <path
                      d="M0 -1.85 L1.6 -0.92 L1.6 0.92 L0 1.85 L-1.6 0.92 L-1.6 -0.92 Z"
                      fill={sideColor}
                      stroke="#091219"
                      strokeWidth="0.45"
                    />
                    <circle r="0.58" fill="#F5FAFF" />
                  </g>
                );
              }
              return (
                <g
                  key={s.id}
                  className="map-structure turret"
                  transform={translate(s.position)}
                  opacity={info.destroyed ? 0.16 : 1}
                >
                  <path
                    d="M-1.2 -1.35 H1.2 V0.25 L0 1.55 L-1.2 0.25 Z"
                    fill={sideColor}
                    stroke="#091219"
                    strokeWidth="0.42"
                  />
                </g>
              );
            })}
            {monsters.map((marker) => (
              <MonsterMarker key={marker.id} marker={marker} t={t} />
            ))}
            {index
              .window(index.tactics, t - 43, t)
              .filter((e) => e.kind === 'contract_locked')
              .map((e) => (
                <circle
                  key={e.contract.proposalId}
                  cx={e.position.x / unitsPerPoint}
                  cy={100 - e.position.y / unitsPerPoint}
                  r={3 + (t - e.tick) / 8}
                  fill="none"
                  stroke="#FED979"
                  strokeWidth="1"
                />
              ))}
            <polygon
              points={frustum.map((p) => p.x * 100 + ',' + p.y * 100).join(' ')}
              fill="rgba(255,255,255,.07)"
              stroke="rgba(255,255,255,.9)"
              strokeWidth=".85"
            />
            {teleports.map((e) => (
              <TeleportBeacon key={e.seatId + e.tick} cast={e} index={index} states={states} t={t} />
            ))}
            {kills.map((e) => {
              const age = (t - e.tick) / 40;
              return (
                <g
                  className="map-kill"
                  key={e.victim + e.tick}
                  aria-label="击杀位置"
                  transform={translate(e.position)}
                  stroke={sideOf(e.victim) === 'red' ? '#66e7ff' : '#ff627c'}
                  opacity={Math.min(1, (1 - age) * 3)}
                >
                  <circle r={2.5 + age * 6} fill="none" strokeWidth={1.5 - age * 0.7} />
                  <path d="M-1.8 -1.8 1.8 1.8 M1.8 -1.8 -1.8 1.8" strokeWidth="1.4" strokeLinecap="round" />
                </g>
              );
            })}
          </g>
        </svg>
        <div className="minimap-heroes" aria-hidden="true">
          {heroBadges.map((h) => {
            const side = sideOf(h.id);
            const jungler = h.id === 'B2' || h.id === 'R2';
            const active = selected === h.id;
            const family = roster[h.id].family;
            return (
              <span
                key={h.id}
                data-seat={h.id}
                className={
                  'minimap-hero ' +
                  side +
                  (jungler ? ' jungler' : '') +
                  (active ? ' selected' : '') +
                  (h.recalling ? ' recalling' : '')
                }
                style={{ left: h.x + '%', top: h.y + '%' }}
              >
                <img src={'/assets/portraits/' + family + '/normal.png'} alt="" draggable={false} />
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}
