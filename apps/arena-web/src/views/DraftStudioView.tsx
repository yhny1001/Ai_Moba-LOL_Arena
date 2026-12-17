import type { ChampionProfile } from '../data/champion-profile.js';
import type { BatchScrimTelemetry } from '@arena/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChampionClassSchema,
  DRAFT_STEPS,
  FAMILIES,
  getFearlessLockedPool,
  roleOf,
  seatsForSide,
  SIDES,
  SKILL_SLOTS,
} from '@arena/protocol';
import type {
  ChampionClass,
  CoachPlaybook,
  DraftSelection,
  LockedDraft,
  SeatId,
  Side,
} from '@arena/protocol';
import { S16_CATALOG, resolveChampion, championLanes, lanesForChampion, type ChampionLane, laneNames, roleNames, seatFamily } from '../data/catalog.js';
import { isBo1Series, sidesForGameNumber, sidesForSeriesGame, teamsFor, teamsForMapSides } from '../data/teams.js';
import type { DraftArchive, DraftCursor } from '../data/draft.js';
import { available, fullDraft, historyFor, nextPick, playbooks } from '../data/draft.js';
import { batches } from '../data/scrim-campaign.js';
import type { Series } from '../services/arenaClient.js';
import { abilityArt, currentKeystone, Icon, KeystoneBadge, Portrait, spellNames, WeaponArt, WeaponCrest, weaponName } from '../hud/art.js';
import { GameWinnerTag, SeriesScore } from '../hud/SeriesResult.js';
const gameLabel = ['I', 'II', 'III', 'IV', 'V'];
const bookWords: Record<string, string> = {
  standard_guard: '五点防守',
  late_ward_river: '河道晚眼',
  invade_top_jungle: '入侵上野',
  invade_bot_jungle: '下野入侵',
  dragon_soul_first: '优先龙魂',
  herald_plates_first: '先锋镀层',
  scale_for_late: '拖入后期',
  dive_backline: '强切后排',
  front_to_back: '正面推进',
  poke_and_disengage: '消耗拉扯',
  split_1_3_1: '一三一分推',
};
function Coach({ side, team, book, done }: { side: Side; team: ReturnType<typeof teamsFor>[Side]; book: CoachPlaybook; done: boolean }) {
  const [open, set] = useState(false);
  useEffect(() => set(done), [done]);
  return (
    <button className={'coach ' + side + (open ? ' revealed' : '')} onClick={() => set(!open)} aria-expanded={open}>
      <Icon name={team.crest} size={38} />
      <span>
        <small>HEAD COACH / 战术手册</small>
        <b>
          {open
            ? laneNames[book.strongSide] + '强侧 · ' + laneNames[book.weakSide] + '弱侧'
            : team.name + '主教练'}
        </b>
        <em>
          {open
            ? [bookWords[book.level1Plan], bookWords[book.objectiveFocus], bookWords[book.teamfightStyle]].join(' / ')
            : '翻开赛前部署 ↗'}
        </em>
        {open && <em>集火 {book.priorityTargets.join(' → ')}</em>}
      </span>
    </button>
  );
}
export function DraftStudioView({
  catalog = S16_CATALOG,
  tournamentCatalog,
  launch,
  series,
  replayGame,
  live = false,
  cursor,
  archive,
  remember,
  generation = 12,
  telemetry,
  books = playbooks,
}: {
  catalog?: readonly ChampionProfile[];
  tournamentCatalog?: readonly ChampionProfile[];
  launch: (draft: LockedDraft, matchId?: string) => void;
  series?: Series;
  replayGame?: number;
  live?: boolean;
  cursor: DraftCursor;
  archive: DraftArchive;
  remember: (game: number, selections: readonly DraftSelection[]) => void;
  generation?: number;
  telemetry?: BatchScrimTelemetry | null;
  books?: Record<Side, CoachPlaybook>;
}) {
  const hotfixDialog = useRef<HTMLDialogElement>(null);
  const opening = series?.games.find(g => g.gameNumber === replayGame) ?? series?.games[0];
  const [game, setGame] = useState(opening?.gameNumber ?? cursor.game),
    [moves, setMoves] = useState<readonly DraftSelection[]>(() =>
      live ? (opening?.draft.selections ?? []) : cursor.selections,
    );
  const [auto, setAuto] = useState(false),
    [filter, setFilter] = useState<ChampionClass | 'all'>('all'),
    [lane,setLane]=useState<ChampionLane | ''>(''),
    [word, setWord] = useState(''),
    [focus, setFocus] = useState(catalog.find(h=>h.slug==='sonnet_weaver')?.slug ?? catalog[0]!.slug),
    [hover, setHover] = useState<string>();
  const recorded = series?.games.find((g) => g.gameNumber === game);
  const history = useMemo(
      () => recorded?.draft.history ?? (live ? [] : historyFor(game, archive, catalog)),
      [recorded, live, game, archive, catalog],
    ),
    locked = getFearlessLockedPool(history),
    step = DRAFT_STEPS[moves.length];
  useEffect(() => {
    if (!live) remember(game, moves);
  }, [remember, game, moves, live]);
  const chosen = catalog.find((h) => h.slug === (hover ?? focus)) ?? catalog[0]!;
  const byId = (slug: string) => resolveChampion(slug, tournamentCatalog ?? catalog);
  useEffect(() => {
    if (!auto || live || moves.length === 20) {
      if (moves.length === 20) setAuto(false);
      return;
    }
    const id = window.setTimeout(() => setMoves((prev) => [...prev, nextPick(game, prev, history, catalog)]), 680);
    return () => clearTimeout(id);
  }, [auto, moves, game, live, history, catalog]);
  function selectGame(n: number) {
    setGame(n);
    setAuto(false);
    setMoves(
      live ? (series?.games.find((g) => g.gameNumber === n)?.draft.selections ?? []) : (archive[n]?.selections ?? []),
    );
  }
  function commit() {
    if (!live && step && available(game, moves, focus, history)) setMoves([...moves, { ...step, championId: focus }]);
  }
  const filtered = catalog.filter(
    (c) =>
      (filter === 'all' || c.class === filter) && (!lane || lanesForChampion(c).includes(lane)) &&
      [c.name, c.title, c.slug, c.prototype?.modelId, weaponName(c.weaponId)]
        .join(' ')
        .toLowerCase()
        .includes(word.toLowerCase()),
  );
  const book = recorded?.playbooks ?? books;
  const sides = recorded ? sidesForSeriesGame(recorded) : sidesForGameNumber(game);
  const squads = teamsFor(series?.id), teams = teamsForMapSides(series?.id, sides);
  function card(id: SeatId, side: Side, i: number) {
    const homeSeat = seatsForSide(sides[side])[i]!,
      family = seatFamily[homeSeat],
      assignment = recorded?.draft.assignments[id],
      move = moves.filter((m) => m.side === side && m.action === 'pick')[i],
      h = byId(assignment?.championId ?? move?.championId ?? ''),
      stats = live ? telemetry?.seats[homeSeat] : batches[generation]!.seats[homeSeat];
    const keystone = currentKeystone(assignment?.keystone ?? book[side].seatDirectives[id]?.keystone);
    const secondaryTree = (assignment?.runes ?? book[side].seatDirectives[id]?.runes)?.secondaryTree;
    const prof = h ? stats?.heroProficiency.find((p) => p.championId === h.slug) : undefined;
    const spells =
      assignment?.summonerSpells ?? (['flash', ['teleport', 'smite', 'ignite', 'cleanse', 'ignite'][i]!] as const);
    return (
      <div key={id} className={'draft-seat ' + side + (!h ? ' waiting' : '')}>
        <div className="draft-portrait">
          <Portrait family={family} expression={h ? 'smug' : 'think'} />
          {h && <WeaponCrest id={h.weaponId}/>}
        </div>
        <div className="draft-seat-info">
          <small>
            {id} / {laneNames[roleOf(id)]} {h && keystone && <KeystoneBadge id={keystone} secondaryTree={secondaryTree}/>}
          </small>
          <strong>{FAMILIES[family].displayName}</strong>
          <b>{h ? h.name + ' · ' + h.title : '等待选定'}</b>
          <em>{h ? weaponName(h.weaponId) : 'PICK PENDING'}</em>
          <span>
            {spells.map((s) => (
              <span key={s} title={spellNames[s]}>
                <Icon name={'spell_' + s} size={18} />
              </span>
            ))}
            <small>
              {!stats
                ? '待采样'
                : prof
                  ? Math.round((prof.wins / prof.games) * 100) +
                    '% · CS ' +
                    (prof.csDiffAt10Total >= 0 ? '+' : '') +
                    Math.round(prof.csDiffAt10Total / prof.games)
                  : '席位 ' +
                    Math.round((stats.wins / (stats.wins + stats.losses || 1)) * 100) +
                    '% · CS ' +
                    Math.round(stats.csAt10Min.total / (stats.csAt10Min.samples || 1))}
            </small>
          </span>
        </div>
        {h && (
          <div className="draft-sigil">
            <WeaponArt id={h.weaponId} />
          </div>
        )}
      </div>
    );
  }
  const isBo1 = isBo1Series(series);
  const visibleGames = isBo1 ? gameLabel.slice(0, 1) : gameLabel;
  return (
    <main className="studio draft-work">
      <div className="studio-heading">
        <div>
          <span className="kicker">
            <i /> DRAFT STUDIO / {isBo1 ? 'BO1' : 'FEARLESS BO5'}
          </span>
          <h1>
            冠军征召<span>双轮选禁</span>
          </h1>
        </div>
        <div className="heading-actions">
          {!!series?.games.length && <SeriesScore games={series.games} squads={squads} isBo1={isBo1} />}
          <div className="seg games">
            {visibleGames.map((n, i) => {
              const gameNumber = i + 1;
              const saved = series?.games.find(g => g.gameNumber === gameNumber);
              const result = saved ?? (!live && gameNumber < game ? { gameNumber, winner: 'red' as const } : undefined);
              return <button
                key={n}
                disabled={live && !saved}
                className={game === gameNumber ? 'active' : ''}
                aria-pressed={game === gameNumber}
                onClick={() => selectGame(gameNumber)}
              >
                G{n} {result && <GameWinnerTag game={result} squads={squads} />}
              </button>;
            })}
          </div>
          {!live && (
            <>
              <button
                className="outline"
                onClick={() => {
                  setAuto(false);
                  setMoves([]);
                }}
              >
                重置
              </button>
              <button className="outline" disabled={!step} onClick={() => setAuto(!auto)}>
                {auto ? '暂停演示' : '自动演示'}
              </button>
            </>
          )}
          <button
            className="primary"
            disabled={live ? !recorded : moves.length !== 20}
            onClick={() => launch(recorded?.draft ?? fullDraft(game, moves, history, catalog), recorded?.matchId)}
          >
            锁定阵容进入正赛 ↗
          </button>
        </div>
      </div>
      <div className="draft-process">
        <div>
          <small>ROUND {step?.round ?? 2}</small>
          <b>
            {step
              ? (step.side === 'blue' ? '蓝方' : '红方') + ' · ' + teams[step.side].tag + (step.action === 'pick' ? ' 选择' : ' 禁用')
              : '阵容已锁定'}
          </b>
        </div>
        <div className="turns">
          {DRAFT_STEPS.map((s, i) => (
            <div
              key={s.step}
              className={s.side + (i === moves.length ? ' current' : '') + (i < moves.length ? ' done' : '')}
              title={moves[i] ? byId(moves[i]!.championId)?.name : s.action}
            >
              <small>{s.action.toUpperCase()}</small>
              <b>{String(s.step).padStart(2, '0')}</b>
            </div>
          ))}
        </div>
      </div>
      <div className="fearless">
        {recorded?.hotfixes && (
          <button className="hotfix-card" onClick={() => hotfixDialog.current?.showModal()}>
            {game >= 2 ? <>局间实时算法热修 <strong>G{game - 1} → G{game}</strong></> : <>赛前专项算法热修 <strong>G1</strong></>} · {Object.keys(recorded.hotfixes).length} 席 ·
            {Object.values(recorded.hotfixes).reduce((count, fix) => count + fix.changedFiles.length, 0)} 项文件变更
          </button>
        )}
        <b>
          FEARLESS <em>{String(locked.size).padStart(2, '0')}</em>
        </b>
        <div>
          {history.length ? (
            history.map((g) => (
              <details key={g.gameNumber}>
                <summary>
                  G{g.gameNumber} {byId(g.picks.blue[0])?.name} 等 10 位
                </summary>
                <span>{[...g.picks.blue, ...g.picks.red].map((id) => byId(id)?.name ?? id).join(' · ')}</span>
              </details>
            ))
          ) : (
            <small>首局开放全部英雄</small>
          )}
        </div>
      </div>
      {recorded?.hotfixes && (
        <dialog ref={hotfixDialog} className="hotfix-dialog" aria-labelledby="hotfix-title">
          <header>
            <h2 id="hotfix-title">{game >= 2 ? `局间实时算法热修 · G${game - 1} → G${game}` : '赛前专项算法热修 · G1'}</h2>
            <button className="outline" onClick={() => hotfixDialog.current?.close()}>关闭</button>
          </header>
          {Object.entries(recorded.hotfixes).map(([seat, fix]) => (
            <article key={seat}>
              <h3>{seat} · {FAMILIES[seatFamily[seat as SeatId]].displayName} <small>{fix.version}</small></h3>
              <p>{fix.summary}</p>
              {!fix.changedFiles.length && <small>沿用源文件</small>}
              {fix.changedFiles.map(file => (
                <details key={file.path}>
                  <summary>{{ add: '新增', modify: '修改', delete: '删除' }[file.kind]} · {file.path}</summary>
                  <pre>{file.unifiedDiff}</pre>
                </details>
              ))}
            </article>
          ))}
        </dialog>
      )}
      <div className="draft-stage">
        {SIDES.map((s) => (
          <section className={'draft-wing ' + s} key={s}>
            <header>
              <Icon name={teams[s].crest} size={31} />
              <b>{teams[s].name}</b>
              <small>{teams[s].tag}</small>
            </header>
            <div className="picks">{seatsForSide(s).map((id, i) => card(id, s, i))}</div>
            <Coach side={s} team={teams[s]} book={book[s]} done={moves.length === 20} />
          </section>
        ))}
        <section className="champion-pool">
          <header className="pool-head">
            <div>
              <span className="kicker">CHAMPION ARCHIVE</span>
              <h2>
                英雄图鉴 <small>{filtered.length} / {catalog.length}</small>
              </h2>
            </div>
            <input
              aria-label="检索英雄或原型"
              placeholder="检索英雄 / 原型"
              value={word}
              onChange={(e) => setWord(e.target.value)}
            />
          </header>
          <div className="filters">
            {catalog.some(h=>lanesForChampion(h).length>0) && <select aria-label="分路筛选" value={lane} onChange={e=>setLane(e.target.value as ChampionLane | '')}>
              <option value="">全分路</option>{championLanes.map(l=><option value={l} key={l}>{laneNames[l]}</option>)}
            </select>}
            <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
              全职业
            </button>
            {ChampionClassSchema.options.map((r) => (
              <button className={filter === r ? 'active' : ''} key={r} onClick={() => setFilter(r)}>
                <Icon name={'role_' + r.toLowerCase()} size={20} />
                {roleNames[r]}
              </button>
            ))}
          </div>
          <div className="hero-scroll">
            <div className="hero-grid">
              {filtered.map((h) => {
                const used = moves.find((m) => m.championId === h.slug);
                return (
                  <button
                    key={h.slug}
                    className={
                      'hero-tile ' +
                      h.class +
                      (focus === h.slug ? ' focused' : '') +
                      (used || locked.has(h.slug) ? ' used' : '')
                    }
                    onMouseEnter={() => setHover(h.slug)}
                    onMouseLeave={() => setHover(undefined)}
                    onFocus={() => setHover(h.slug)}
                    onClick={() => {
                      setFocus(h.slug);
                      setHover(undefined);
                    }}
                  >
                    <WeaponArt id={h.weaponId} />
                    <b>{h.name}</b>
                    <small>{used ? used.action.toUpperCase() : locked.has(h.slug) ? '锁定' : roleNames[h.class]}</small>
                  </button>
                );
              })}
            </div>
            {!filtered.length && <p className="empty">没有匹配的英雄</p>}
          </div>
          <div className="prototype">
            <div className="prototype-art">
              {chosen.weaponStance || chosen.lolChampionKey ? <>
                <Portrait family={seatFamily[seatsForSide(step?.side ?? 'blue')[0]]}/><WeaponCrest id={chosen.weaponId}/>
              </> : <WeaponArt id={chosen.weaponId} />}
            </div>
            <div>
              <small className="kicker">PROTOTYPE / {roleNames[chosen.class]}</small>
              <h3>
                {chosen.name} <em>{chosen.title}</em>
              </h3>
              <code>{chosen.prototype?.modelId ?? lanesForChampion(chosen).map(l=>laneNames[l]).join(' / ')}</code>
              <div className="op-tags">
                <span title={chosen.kit.passive.description}>{chosen.lolChampionKey && <Icon name={abilityArt(chosen.slug, 'P')} size={16} />}P {chosen.kit.passive.name}</span>
                {SKILL_SLOTS.map((s) => (
                  <span key={s} title={chosen.kit[s].name + ' · ' + chosen.kit[s].description + ' ' + chosen.kit[s].primitives.map(p => p.id).join('+')}>
                    {chosen.lolChampionKey && <Icon name={abilityArt(chosen.slug, s)} size={16} />}{s} {chosen.kit[s].name}
                  </span>
                ))}
              </div>
            </div>
            <div className="power-curve">
              <small>前 / 中 / 后期</small>
              <svg viewBox="0 0 90 32">
                <polyline
                  fill="none"
                  stroke="#E5B869"
                  strokeWidth="2.5"
                  points={
                    chosen.powerSpike === 'early'
                      ? '2,4 43,12 88,26'
                      : chosen.powerSpike === 'mid'
                        ? '2,25 43,4 88,16'
                        : '2,28 43,18 88,3'
                  }
                />
              </svg>
              {!live && (
                <button
                  className="outline"
                  disabled={!step || !available(game, moves, focus, history)}
                  onClick={commit}
                >
                  {step?.action === 'ban' ? '确认禁用' : '确认选人'}
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
