import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  catalog,
  lanes,
  laneLabels,
  opposite,
  searchHeroes,
  sides,
  square,
  type Lane,
  type Side,
} from '../core/catalog';
import { teamBook, type Session } from '../core/session';
import { currentTime, frameAt, isUnavailable, scriptCount, type Frame } from '../core/timeline';
import type { Action } from '../core/actions';
import type { Envelope } from '../../server/store';
import { api, Logo, RoleIcon, useFeed, useWallTime } from './shared';
import { RosterNames } from './RosterNames';
import './director.css';

type Cmd = (a: Action) => Promise<boolean>;
type Patch = (p: unknown) => Promise<boolean>;
type Task = <T>(fn: () => Promise<T>) => Promise<T | undefined>;
const labels: Record<Frame['phase'], string> = {
  setup: '开局设置',
  draft: '禁选进行中',
  showcase: '锁定展示',
  swap: '交换英雄',
  final: '阵容已揭晓',
};
const iconPaths: Record<string, string> = {
  external: 'M6 18 18 6 M8 6h10v10',
  back: 'm14 6-6 6 6 6',
  next: 'm9 6 6 6-6 6',
  undo: 'M8 5 3 10l5 5 M3 10h10a6 6 0 0 1 0 12',
  redo: 'm16 5 5 5-5 5 M21 10h-10a6 6 0 0 0 0 12',
  sound: 'M3 10h4l5-5v14l-5-5H3z M15 8q6 4 0 8',
  search: 'M16 16l5 5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  download: 'M12 3v12m-5-5 5 5 5-5 M4 17v4h16v-4',
  play: 'm7 4 13 8-13 8z',
  pause: 'M8 4v16 M16 4v16',
  reset: 'M4 9a8 8 0 1 1-1 6 M4 3v6h6',
  check: 'm4 12 5 5L20 6',
  swap: 'M2 8h17l-4-4 M22 16H5l4 4',
  ban: 'M6 6l12 12 M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
};
function Icon({ n, size = 16 }: { n: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="square"
      aria-hidden="true"
    >
      <path d={iconPaths[n]} />
    </svg>
  );
}
function Toggle({
  children,
  value,
  onChange,
}: {
  children: ReactNode;
  value: boolean;
  onChange: () => void;
}) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={value} onChange={onChange} />
      <span>{children}</span>
    </label>
  );
}
function Stepper({
  label,
  value,
  min = 0,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max: number;
  onChange: (n: number) => void;
}) {
  return (
    <div className="stepper">
      <button aria-label={label + '减一'} disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <b>{value}</b>
      <button aria-label={label + '加一'} disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}
function Range({
  label,
  unit,
  value,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  unit: string;
  value: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="range">
      {label}
      <input
        type="range"
        min="0"
        {...{ max, step, value }}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <b>
        {Number(value.toFixed(2))}
        {unit}
      </b>
    </label>
  );
}
function PicturePanel({ s, patch, task }: { s: Session; patch: Patch; task: Task }) {
  const b = s.stageBackdrop,
    stageB = '/assets/s16_blue_silk_roster_stage.png',
    stageA = '/assets/s16_blue_silk_crest_stage.png',
    stage = '/assets/indigo_velvet_stage.png';
  const builtinMap: Record<string, string> = { 'stage-b': stageB, 'stage-a': stageA, stage };
  const builtinKey = b.mode === 'image' ? Object.entries(builtinMap).find(([, u]) => u === b.src)?.[0] : undefined;
  const initial = builtinKey ?? b.mode;
  const [choice, setChoice] = useState<string>(initial),
    [src, setSrc] = useState(b.src),
    [shots, setShots] = useState(JSON.stringify(b.shots));
  useEffect(() => {
    setChoice(initial);
    setSrc(b.src);
    setShots(JSON.stringify(b.shots));
  }, [initial, b.src, JSON.stringify(b.shots)]);
  const back = (p: unknown) => patch({ stageBackdrop: p });
  function select(v: string) {
    setChoice(v);
    if (builtinMap[v]) void back({ mode: 'image', src: builtinMap[v] });
    else if (v === 'transparent' || v === 'chroma') void back({ mode: v });
    else if (v === 'shots') {
      const list = b.shots.length
        ? b.shots
        : [
            { atMs: 0, kind: 'image', src: '/assets/shot_01_arena.webp' },
            { atMs: 8000, kind: 'image', src: '/assets/shot_06_coach_liang.webp' },
            { atMs: 20000, kind: 'image', src: '/assets/shot_08_bp_claude_lock.webp' },
          ];
      void back({ mode: v, shots: list });
    } else setSrc(Object.values(builtinMap).includes(b.src) ? '' : b.src);
  }
  async function upload(file: File) {
    await task(async () => {
      const res = await fetch('/api/media', {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file,
      });
      const v = await res.json();
      if (!res.ok) throw Error(v.error);
      const kind = file.type.startsWith('video') ? 'video' : 'image';
      await back({ mode: kind, src: v.src });
    });
  }
  return (
    <div className="settings-body">
      <div className="setting-row">
        <b>播出场景</b>
        <div className="segments">
          <button className={s.scene === 'bp' ? 'selected' : ''} onClick={() => patch({ scene: 'bp' })}>
            BP 主画面
          </button>
          <button className={s.scene === 'recap' ? 'selected' : ''} onClick={() => patch({ scene: 'recap' })}>
            BP 回顾条
          </button>
        </div>
      </div>
      <div className="setting-row">
        <label htmlFor="backdrop">主画面背景</label>
        <select id="backdrop" value={choice} onChange={(e) => select(e.target.value)}>
          {Object.entries({
            transparent: '纯透明 Alpha',
            'stage-b': '冰川蓝十人战旗 (样式 B)',
            'stage-a': '冰川蓝双徽战旗 (样式 A)',
            stage: '内置暗场舞台',
            image: '自定义图片',
            video: '自定义视频',
            shots: '多镜头时间轴',
            chroma: '纯色抠像',
          }).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
        {choice === 'chroma' && (
          <select aria-label="抠像底色" value={b.chroma} onChange={(e) => back({ chroma: e.target.value })}>
            <option value="#00FF00">绿幕</option>
            <option value="#0000FF">蓝幕</option>
          </select>
        )}
      </div>
      {(choice === 'image' || choice === 'video') && (
        <div className="input-row">
          <input
            aria-label="素材地址"
            value={src}
            onChange={(e) => setSrc(e.target.value)}
            placeholder="/media/… 或 https://…"
          />
          <button onClick={() => back({ mode: choice, src })}>应用</button>
          <label className="file-button">
            本地文件
            <input
              type="file"
              accept={choice === 'image' ? 'image/*' : 'video/*'}
              onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
            />
          </label>
        </div>
      )}
      {choice === 'shots' && (
        <div className="input-row">
          <textarea aria-label="镜头时间轴 JSON" value={shots} onChange={(e) => setShots(e.target.value)} />
          <button onClick={() => task(async () => back({ shots: JSON.parse(shots) }))}>应用镜头</button>
        </div>
      )}
      <div className="range-pair">
        <Range label="背景模糊" value={b.blurPx} max={40} unit="px" onChange={(v) => back({ blurPx: v })} />
        <Range
          label="主画面暗化"
          value={Math.round(b.dimOpacity * 100)}
          max={100}
          unit="%"
          onChange={(v) => back({ dimOpacity: v / 100 })}
        />
      </div>
      <div className="toggles">
        <Toggle value={b.showTopHeader} onChange={() => back({ showTopHeader: !b.showTopHeader })}>
          顶部赛事标题
        </Toggle>
        <Toggle
          value={s.showChampionStats}
          onChange={() => patch({ showChampionStats: !s.showChampionStats })}
        >
          英雄赛事数据
        </Toggle>
        <Toggle
          value={s.showSummonerSpells}
          onChange={() => patch({ showSummonerSpells: !s.showSummonerSpells })}
        >
          召唤师技能
        </Toggle>
        <Toggle value={b.kenBurns} onChange={() => back({ kenBurns: !b.kenBurns })}>
          缓慢推镜
        </Toggle>
        <Toggle value={s.sound} onChange={() => patch({ sound: !s.sound })}>
          导播音效
        </Toggle>
        <Toggle value={s.voice} onChange={() => patch({ voice: !s.voice })}>
          中文选人语音
        </Toggle>
      </div>
    </div>
  );
}
type Job = { id: string; status: string; frames: number; totalFrames: number; error?: string };
function ExportPanel({ task }: { task: Task }) {
  const [format, setFormat] = useState('prores4444'),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [job, setJob] = useState<Job | null>(null);
  const busy = job?.status === 'rendering';
  useEffect(() => {
    if (!busy || !job) return;
    let alive = true;
    const timer = setInterval(() => {
      void api<Job>('/api/render/' + job.id)
        .then((v) => {
          if (alive) setJob(v);
        })
        .catch((e) => {
          if (alive) setJob({ ...job, status: 'failed', error: e.message });
        });
    }, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [busy, job?.id]);
  return (
    <div className="settings-body">
      <div className="setting-row">
        <b>视频格式</b>
        <select aria-label="视频格式" value={format} onChange={(e) => setFormat(e.target.value)}>
          <option value="prores4444">ProRes 4444 · MOV / Alpha</option>
          <option value="webm-alpha">VP9 · WebM / Alpha</option>
          <option value="mp4">H.264 · MP4</option>
        </select>
      </div>
      <div className="setting-row">
        <b>导出范围</b>
        <input
          aria-label="起始秒"
          type="number"
          min="0"
          placeholder="从 0 秒"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <span>至</span>
        <input
          aria-label="结束秒"
          type="number"
          min="0"
          placeholder="剧本结束"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
      </div>
      <div className="setting-row">
        <button
          className="primary"
          disabled={busy}
          onClick={() =>
            task(async () =>
              setJob(
                await api<Job>('/api/render', 'POST', {
                  format,
                  fps: 60,
                  ...(from ? { from: Number(from) } : {}),
                  ...(to ? { to: Number(to) } : {}),
                }),
              ),
            )
          }
        >
          <Icon n="download" />
          导出 60 fps 视频
        </button>
        <span className="muted">1920 × 1080</span>
      </div>
      {job && (
        <div role="status">
          {busy ? (
            '正在渲染 ' + job.frames + ' / ' + (job.totalFrames || '…') + ' 帧'
          ) : job.status === 'done' ? (
            <a href={'/api/render/' + job.id + '/file'}>下载成片</a>
          ) : (
            job.error
          )}
        </div>
      )}
    </div>
  );
}
function Transport({ s, f, act, patch }: { s: Session; f: Frame; act: Cmd; patch: Patch }) {
  const count = scriptCount(s),
    running = s.transport.mode === 'script' && s.transport.running && f.t < f.durationMs;
  const position = f.phase === 'final' ? 22 : f.phase === 'swap' ? 21 : f.cursor;
  return (
    <div className="transport">
      <button
        title="上一步"
        aria-label="上一步"
        disabled={!position}
        onClick={() => act({ type: 'seek-step', step: position - 1 })}
      >
        <Icon n="back" />
      </button>
      <button className="play" disabled={!count} onClick={() => act({ type: 'autoplay', playing: !running })}>
        <Icon n={running ? 'pause' : 'play'} />
        {running ? '暂停' : '播放'}
      </button>
      <button
        title="下一步"
        aria-label="下一步"
        disabled={position >= (count === 20 ? 22 : count)}
        onClick={() => act({ type: 'seek-step', step: position + 1 })}
      >
        <Icon n="next" />
      </button>
      <input
        aria-label="剧本步数"
        type="range"
        min="0"
        max={count === 20 ? 22 : count || 1}
        value={position}
        disabled={!count}
        onChange={(e) => act({ type: 'seek-step', step: Number(e.target.value) })}
      />
      <span className="mono">{String(f.cursor).padStart(2, '0')} / 20</span>
      <select
        aria-label="播放速度"
        value={s.speed}
        onChange={(e) => patch({ speed: Number(e.target.value) })}
      >
        {[
          0.25,
          0.5,
          1,
          1.5,
          2,
          4,
          8,
          16,
          ...(![0.25, 0.5, 1, 1.5, 2, 4, 8, 16].includes(s.speed) ? [s.speed] : []),
        ].map((v) => (
          <option key={v} value={v}>
            {v}×
          </option>
        ))}
      </select>
    </div>
  );
}
function Roster({ s, f, act, swap }: { s: Session; f: Frame; act: Cmd; swap: boolean }) {
  const [chosen, setChosen] = useState<{ side: Side; i: number } | null>(null);
  const order = s.order && [...s.order.blue, ...s.order.red].join(',');
  useEffect(() => setChosen(null), [swap, s.source?.id, s.gameNumber, order]);
  function click(side: Side, i: number) {
    if (!swap) return;
    if (chosen?.side === side && chosen.i !== i) {
      void act({ type: 'swap', side, from: chosen.i, to: i });
      setChosen(null);
    } else setChosen({ side, i });
  }
  return (
    <div className="roster roster-columns">
      {sides.map((side) => (
        <section key={side}>
          {lanes.map((l, i) => {
            const c = (swap ? f.arranged : f.picks)[side][i]!,
              h = c.champion ? catalog.get(c.champion) : null;
            return (
              <button
                key={l}
                disabled={!swap}
                className={
                  'seat ' +
                  side +
                  (chosen?.side === side && chosen.i === i ? ' chosen' : '') +
                  (c.active ? ' active' : '')
                }
                onClick={() => click(side, i)}
              >
                {h ? (
                  <img src={square(h.slug)} alt="" />
                ) : (
                  <div className="seat-icon">
                    <RoleIcon lane={l} size={19} />
                  </div>
                )}
                <span>
                  <b>{s.teams[side].players[i]}</b>
                  <small>{h?.name ?? laneLabels[l]}</small>
                </span>
                <em>{l}</em>
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
}
function Setup({ s, act, patch }: { s: Session; act: Cmd; patch: Patch }) {
  return (
    <div className="setup">
      <div className="setup-fields">
        {sides.map((side) => (
          <label key={side}>
            {side === 'blue' ? '蓝方战队' : '红方战队'}
            <select
              value={s.teams[side].name}
              onChange={(e) => {
                const key = e.target.value as keyof typeof teamBook;
                void patch({
                  teams: { [side]: teamBook[key], [opposite(side)]: teamBook[key === 'CNL' ? 'AML' : 'CNL'] },
                });
              }}
            >
              {[...new Set(['CNL', 'AML', s.teams[side].name])].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        ))}
        <label>
          先选方
          <select value={s.firstPick} onChange={(e) => patch({ firstPick: e.target.value })}>
            <option value="blue">蓝方先选</option>
            <option value="red">红方先选</option>
          </select>
        </label>
        <label>
          赛制
          <select aria-label="赛制" value={s.bestOf} onChange={(e) => patch({ bestOf: Number(e.target.value) })}>
            <option value={1}>BO1 单场</option>
            <option value={3}>BO3 三局</option>
            <option value={5}>BO5 五局</option>
          </select>
        </label>
      </div>
      <RosterNames
        key={s.teams.blue.logo + '|' + s.teams.red.logo}
        teams={s.teams}
        patch={patch}
        onStart={() => act({ type: 'start' })}
      />
    </div>
  );
}
function DraftControl({
  s,
  f,
  act,
  patch,
  env,
}: {
  s: Session;
  f: Frame;
  act: Cmd;
  patch: Patch;
  env: Envelope;
}) {
  const [query, setQuery] = useState(''),
    [lane, setLane] = useState<Lane | 'ALL'>('ALL'),
    [index, setIndex] = useState(0),
    [confirmReset, setConfirmReset] = useState(false);
  const search = useRef<HTMLInputElement>(null),
    locking = useRef(false);
  const pending = useRef<{ slug: string; turn: string; ready: Promise<boolean> } | null>(null);
  const sequence = useRef<Promise<boolean>>(Promise.resolve(true));
  const [armed, setArmed] = useState<string | null>(null);
  const heroes = searchHeroes(query, lane),
    available = heroes.filter((h) => !isUnavailable(s, h.slug, f.cursor));
  const candidate = available[Math.min(index, available.length - 1)]?.slug;
  const swap = f.phase === 'swap',
    draft = f.phase === 'draft';
  useEffect(() => {
    pending.current = null;
    setArmed(null);
    setQuery('');
    setIndex(0);
  }, [f.cursor, s.gameNumber, s.source?.id]);
  useEffect(() => {
    if (draft && !document.activeElement?.closest('.roster-names'))
      search.current?.focus({ preventScroll: true });
  }, [draft]);
  async function select(slug: string) {
    if (locking.current || !draft) return;
    const turn = [s.gameNumber, s.source?.id, f.cursor].join('/');
    const previous = pending.current;
    if (previous?.slug === slug && previous.turn === turn) {
      locking.current = true;
      try {
        if ((await previous.ready) && (await act({ type: 'lock', champion: slug }))) {
          pending.current = null;
          setArmed(null);
          setQuery('');
          setIndex(0);
        }
      } finally {
        locking.current = false;
        search.current?.focus({ preventScroll: true });
      }
      return;
    }
    const ready = sequence.current.then(() => act({ type: 'hover', champion: slug }));
    sequence.current = ready;
    const next = { slug, turn, ready };
    pending.current = next;
    if ((await ready) && pending.current === next) setArmed(slug);
    search.current?.focus({ preventScroll: true });
  }
  const turn = f.next?.side ?? 'blue';
  return (
    <>
      <div className="operator-body">
        {f.phase === 'setup' ? (
          <Setup {...{ s, act, patch }} />
        ) : (
          <div className={'turn-status ' + (draft ? turn : 'neutral')}>
            <div>
              {draft ? (
                <>
                  <span className="turn-team">{s.teams[turn].name}</span>
                  <strong>{f.next?.action === 'ban' ? '禁用英雄' : '选择英雄'}</strong>
                  <small>第 {String(f.cursor + 1).padStart(2, '0')} / 20 步</small>
                </>
              ) : (
                <strong>{labels[f.phase]}</strong>
              )}
              {draft && (
                <b className="seconds">
                  {Math.ceil(f.remaining / 1000)}
                  <small>s</small>
                </b>
              )}
            </div>
            <i style={{ width: (draft ? f.progress * 100 : 100) + '%' }} />
          </div>
        )}
        {swap && (
          <div className="swap-tools">
            <span>点选同队两个位置互换</span>
            <button onClick={() => act({ type: 'auto-settle' })}>
              <Icon n="swap" />
              自动归位
            </button>
            <button className="primary" onClick={() => act({ type: 'complete-swap' })}>
              <Icon n="check" />
              完成交换
            </button>
          </div>
        )}
        {f.phase !== 'setup' && (
          <RosterNames key={s.source?.id + '/' + s.gameNumber} teams={s.teams} patch={patch} />
        )}
        <Roster {...{ s, f, act, swap }} />
        {(draft || f.phase === 'setup') && (
          <>
            <div className="pool-label">
              <h3>英雄选择</h3>
              <span>{armed ? '已预选 ' + catalog.get(armed)?.name : 'Enter 预选 · 再按 Enter 锁定'}</span>
              <button
                disabled={!draft || f.next?.action !== 'ban'}
                onClick={() => act({ type: 'empty-ban' })}
              >
                <Icon n="ban" size={13} />空 Ban
              </button>
            </div>
            <div className="search-box">
              <Icon n="search" />
              <input
                ref={search}
                aria-label="搜索英雄"
                placeholder="搜索英雄名称、称号或拼音"
                value={query}
                onChange={(e) => {
                  pending.current = null;
                  setQuery(e.target.value);
                  setIndex(0);
                  setArmed(null);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter' && candidate) {
                    e.preventDefault();
                    void select(candidate);
                  }
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    setIndex((i) =>
                      Math.min(
                        Math.max(0, available.length - 1),
                        Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)),
                      ),
                    );
                    setArmed(null);
                  }
                }}
              />
              {query && (
                <button
                  aria-label="清除搜索"
                  onClick={() => {
                    setQuery('');
                    setIndex(0);
                    setArmed(null);
                    search.current?.focus();
                  }}
                >
                  ×
                </button>
              )}
            </div>
            <div className="lanes">
              {(['ALL', ...lanes] as const).map((l) => (
                <button
                  className={lane === l ? 'on' : ''}
                  key={l}
                  onClick={() => {
                    setLane(l);
                    setIndex(0);
                    setArmed(null);
                    search.current?.focus();
                  }}
                >
                  {l === 'ALL' ? (
                    '全部'
                  ) : (
                    <>
                      <RoleIcon lane={l} size={15} />
                      {laneLabels[l]}
                    </>
                  )}
                </button>
              ))}
            </div>
            <div className="hero-grid">
              {heroes.map((h) => {
                const locked = isUnavailable(s, h.slug, f.cursor);
                return (
                  <button
                    key={h.slug}
                    disabled={!draft || locked}
                    className={
                      (locked ? 'locked ' : '') +
                      (candidate === h.slug ? 'candidate ' : '') +
                      (armed === h.slug ? 'armed' : '')
                    }
                    title={h.name + ' · ' + h.title + (locked ? ' · 已禁选' : '')}
                    onClick={() => select(h.slug)}
                  >
                    <img loading="lazy" src={square(h.slug)} alt="" />
                    <span>{h.name}</span>
                  </button>
                );
              })}
              {heroes.length === 0 && <p>没有匹配的英雄</p>}
            </div>
          </>
        )}
      </div>
      <div className="action-footer">
        <button disabled={!env.canUndo} onClick={() => act({ type: 'undo' })}>
          <Icon n="undo" />
          撤回
        </button>
        <button disabled={!env.canRedo} onClick={() => act({ type: 'redo' })}>
          <Icon n="redo" />
          重做
        </button>
        {draft && (
          <button disabled={f.next?.action !== 'pick'} onClick={() => act({ type: 'skip-pick' })}>
            跳过选人
          </button>
        )}
        <button className="danger" onClick={() => setConfirmReset(!confirmReset)}>
          <Icon n="reset" />
          重置本局
        </button>
        {confirmReset && (
          <button
            className="danger confirm"
            onClick={() => {
              setConfirmReset(false);
              void act({ type: 'reset' });
            }}
          >
            确认重置
          </button>
        )}
      </div>
    </>
  );
}
type PresetItem = { id: string; seriesId: string; label: string; bestOf: 1 | 3 | 5; games: number[] };
const fallbackPresets: PresetItem[] = [
  { id: 'bo1-r1', seriesId: 'worlds-s16-v5-coach-10bo5-gen9-showcase-bo1-r1', label: 'Worlds S16 · Gen9 BO1 R1', bestOf: 1, games: [1] },
  { id: 'bo1-r2', seriesId: 'worlds-s16-v5-coach-10bo5-gen9-showcase-bo1-r2', label: 'Worlds S16 · Gen9 BO1 R2', bestOf: 1, games: [1] },
  { id: 'bo1-r3', seriesId: 'worlds-s16-v5-coach-10bo5-gen9-showcase-bo1-r3', label: 'Worlds S16 · Gen9 BO1 R3', bestOf: 1, games: [1] },
  { id: 'bo5-01', seriesId: 'worlds-s16-v3-2bo5-bo5-01', label: 'Worlds S16 · BO5 01', bestOf: 5, games: [1, 2, 3, 4, 5] },
  { id: 'bo5-02', seriesId: 'worlds-s16-v3-2bo5-bo5-02', label: 'Worlds S16 · BO5 02', bestOf: 5, games: [1, 2, 3, 4, 5] },
];
function ScriptPanel({
  s,
  f,
  act,
  patch,
  task,
}: {
  s: Session;
  f: Frame;
  act: Cmd;
  patch: Patch;
  task: Task;
}) {
  const [presets, setPresets] = useState<PresetItem[]>(fallbackPresets);
  const matchedPreset = s.source
    ? presets.find((p) => p.seriesId === s.source?.id || p.id === s.source?.id)?.id
    : undefined;
  const [source, setSource] = useState(matchedPreset ?? 'bo5-01');
  const [series, setSeries] = useState<File | null>(null),
    [history, setHistory] = useState<File | null>(null);
  const [step, setStep] = useState(String(s.stepSeconds)),
    [hold, setHold] = useState(String(s.lockShowcaseSeconds));
  useEffect(() => {
    void api<{ items: PresetItem[] }>('/api/series-list')
      .then((r) => {
        if (r.items?.length) setPresets(r.items);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (matchedPreset) setSource(matchedPreset);
  }, [matchedPreset]);
  async function load(gameNumber: number, target = source) {
    await task(async () => {
      if (target === 'upload' && !series) throw Error('请选择 series.json');
      const args =
        target === 'upload'
          ? {
              series: JSON.parse(await series!.text()),
              ...(history ? { history: JSON.parse(await history.text()) } : {}),
            }
          : { seriesPath: target };
      await api('/api/import-series', 'POST', { ...args, gameNumber });
    });
  }
  const activePreset = presets.find((p) => p.id === source);
  const bo1List = presets.filter((p) => p.bestOf === 1);
  const seriesList = presets.filter((p) => p.bestOf !== 1);
  const gameList = source === 'upload' ? [1, 2, 3, 4, 5] : (activePreset?.games ?? [1, 2, 3, 4, 5]);
  const isSingleBo1 = source !== 'upload' && activePreset?.bestOf === 1;
  return (
    <div className="side-content">
      <h2>正赛导入</h2>
      <label className="block-label">
        系列赛 / 单场正赛
        <select
          value={source}
          onChange={(e) => {
            const val = e.target.value;
            setSource(val);
            const nextPreset = presets.find((p) => p.id === val);
            if (nextPreset?.bestOf === 1) void load(1, val);
          }}
        >
          {bo1List.length > 0 && (
            <optgroup label="BO1 单场正赛">
              {bo1List.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          )}
          {seriesList.length > 0 && (
            <optgroup label="BO5 / BO3 系列正赛">
              {seriesList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          )}
          <option value="upload">上传正赛文件</option>
        </select>
      </label>
      {source === 'upload' && (
        <>
          <label className="block-label">
            series.json
            <input type="file" accept=".json" onChange={(e) => setSeries(e.target.files?.[0] ?? null)} />
          </label>
          <label className="block-label">
            bo5-history.json（可选）
            <input type="file" accept=".json" onChange={(e) => setHistory(e.target.files?.[0] ?? null)} />
          </label>
        </>
      )}
      <div className="game-buttons">
        {isSingleBo1 ? (
          <button
            className={s.source && s.source.id === activePreset?.seriesId ? 'selected' : ''}
            onClick={() => load(1)}
          >
            加载本场 BO1
          </button>
        ) : (
          gameList.map((n) => (
            <button
              key={n}
              className={s.source && s.source.id === activePreset?.seriesId && s.gameNumber === n ? 'selected' : ''}
              onClick={() => load(n)}
            >
              GAME {n}
            </button>
          ))
        )}
      </div>
      <h3>剧本播放器</h3>
      <Transport {...{ s, f, act, patch }} />
      <div className="setting-row">
        <label>
          每步时长（秒）
          <input
            type="number"
            min=".15"
            max="180"
            step=".1"
            value={step}
            onChange={(e) => setStep(e.target.value)}
          />
        </label>
        <label>
          锁定停留（秒）
          <input
            type="number"
            min=".1"
            max="30"
            step=".1"
            value={hold}
            onChange={(e) => setHold(e.target.value)}
          />
        </label>
        <button onClick={() => patch({ stepSeconds: Number(step), lockShowcaseSeconds: Number(hold) })}>
          应用时长
        </button>
      </div>
      {s.source && (
        <div className="script-list">
          {s.steps.map((v, i) => (
            <button
              key={i}
              disabled={i >= scriptCount(s)}
              onClick={() => act({ type: 'seek-step', step: i + 1 })}
            >
              <small>{String(i + 1).padStart(2, '0')}</small>
              <b className={v.side}>{s.teams[v.side].name}</b>
              <span>{v.action === 'ban' ? '禁用' : '选用'}</span>
              {v.champion && <img src={square(v.champion)} alt="" />}
              <strong>{v.champion ? catalog.get(v.champion)?.name : '跳过'}</strong>
              <time>{((i + 1) * s.stepSeconds).toFixed(1)} s</time>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
function AiPanel({ task }: { task: Task }) {
  const [instruction, setInstruction] = useState(''),
    [key, setKey] = useState(''),
    [url, setUrl] = useState(''),
    [model, setModel] = useState(''),
    [busy, setBusy] = useState(false),
    [summary, setSummary] = useState('');
  async function send() {
    setBusy(true);
    setSummary('');
    await task(async () => {
      const v = await api<{ summary: string }>('/api/ai/edit', 'POST', {
        instruction,
        ...(key ? { apiKey: key } : {}),
        ...(url ? { baseUrl: url } : {}),
        ...(model ? { model } : {}),
      });
      setSummary(v.summary);
    });
    setKey('');
    setBusy(false);
  }
  return (
    <div className="side-content">
      <h2>AI 导播指令</h2>
      <label className="block-label">
        修改要求
        <textarea
          rows={5}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder="将背景换成内置舞台图，打开顶部赛事标题。"
        />
      </label>
      <details>
        <summary>本次请求的模型设置</summary>
        <label className="block-label">
          Base URL
          <input value={url} placeholder="使用环境配置" onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label className="block-label">
          Model
          <input value={model} onChange={(e) => setModel(e.target.value)} />
        </label>
        <label className="block-label">
          API Key
          <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
      </details>
      <button className="primary" disabled={!instruction.trim() || busy} onClick={send}>
        {busy ? '正在编译指令…' : '应用指令'}
      </button>
      {summary && <p role="status">{summary}</p>}
    </div>
  );
}
export function Director() {
  const { env, connected, offset } = useFeed(),
    s = env?.session;
  const now = useWallTime(!!s?.transport.running, 100);
  const f = s ? frameAt(s, currentTime(s, s.transport.running ? now + offset : s.transport.anchorMs)) : null;
  const [tab, setTab] = useState('draft'),
    [settings, setSettings] = useState('picture'),
    [preview, setPreview] = useState('stage'),
    [err, setErr] = useState('');
  const iframe = useRef<HTMLIFrameElement>(null);
  async function task<T>(fn: () => Promise<T>): Promise<T | undefined> {
    try {
      const v = await fn();
      setErr('');
      return v;
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }
  const patch: Patch = async (p) => !!(await task(() => api('/api/session', 'PATCH', p)));
  const act: Cmd = async (a) => !!(await task(() => api('/api/action', 'POST', a)));
  if (!s || !env || !f)
    return (
      <main className="desk">
        <div className="connecting">正在连接本地 BP Studio…</div>
      </main>
    );
  const enable = () => iframe.current?.contentWindow?.__BP_ENABLE_AUDIO__?.();
  return (
    <main className="desk" onPointerDown={enable} onKeyDown={enable}>
      <header className="mast">
        <div className="brand-mark" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <b className="wordmark">BP STUDIO</b>
        <span className="mast-divider" />
        <h1>赛事导播台</h1>
        <div className="mast-right">
          <span className="sync">
            <i className={connected ? 'ok' : ''} />
            {connected ? '实时同步' : '正在重连'}
          </span>
          <a href="/overlay?fit=1" target="_blank" rel="noreferrer">
            打开播出窗口
            <Icon n="external" size={14} />
          </a>
        </div>
      </header>
      <div className="desk-columns">
        <section className="left-column">
          <div className="desk-panel monitor">
            <div className="panel-header">
              <div className="title-pair">
                <span className="tally" />
                <h2>播出预览</h2>
              </div>
              <div className="preview-switch">
                <button className={preview === 'stage' ? 'on' : ''} onClick={() => setPreview('stage')}>
                  舞台底
                </button>
                <button className={preview === 'grid' ? 'on' : ''} onClick={() => setPreview('grid')}>
                  棋盘格
                </button>
              </div>
            </div>
            <div className={'monitor-screen ' + preview + (s.teams.blue.name === 'AML' ? ' aml-blue' : '')}>
              <iframe ref={iframe} title="播出预览" src="/overlay?fit=1" allow="autoplay" />
            </div>
            <div className="signal-line">
              <b>PROGRAM</b>
              <span>{s.scene === 'bp' ? 'BP 主画面' : 'BP 回顾条'}</span>
              <em>
                1920 × 1080 <i /> 60 FPS
              </em>
            </div>
            <div className="scoreboard">
              <div className="score-team">
                <Logo team={{ ...s.teams.blue, whiteLogo: false }} />
                <b>{s.teams.blue.name}</b>
                {s.bestOf !== 1 && (
                  <Stepper
                    label="蓝方比分"
                    value={s.teams.blue.score}
                    max={Math.ceil(s.bestOf / 2)}
                    onChange={(score) => patch({ teams: { blue: { score } } })}
                  />
                )}
              </div>
              <div className="score-game">
                {s.bestOf === 1 ? (
                  <label className="bo1-badge">BO1 · 单场决胜</label>
                ) : (
                  <>
                    <label>GAME</label>
                    <Stepper
                      label="局数"
                      value={s.gameNumber}
                      min={1}
                      max={s.source ? Math.max(...s.source.games) : s.bestOf}
                      onChange={(gameNumber) =>
                        s.source
                          ? task(() => api('/api/import-series', 'POST', { gameNumber }))
                          : patch({ gameNumber })
                      }
                    />
                  </>
                )}
              </div>
              <div className="score-team">
                {s.bestOf !== 1 && (
                  <Stepper
                    label="红方比分"
                    value={s.teams.red.score}
                    max={Math.ceil(s.bestOf / 2)}
                    onChange={(score) => patch({ teams: { red: { score } } })}
                  />
                )}
                <b>{s.teams.red.name}</b>
                <Logo team={{ ...s.teams.red, whiteLogo: false }} />
              </div>
            </div>
          </div>
          <div className="desk-panel">
            <div className="tabbar">
              <button className={settings === 'picture' ? 'on' : ''} onClick={() => setSettings('picture')}>
                画面设置
              </button>
              <button className={settings === 'export' ? 'on' : ''} onClick={() => setSettings('export')}>
                <Icon n="download" />
                视频导出
              </button>
            </div>
            <div hidden={settings !== 'picture'}>
              <PicturePanel {...{ s, patch, task }} />
            </div>
            <div hidden={settings !== 'export'}>
              <ExportPanel task={task} />
            </div>
          </div>
          <div className="desk-panel transport-panel">
            <div className="panel-header">
              <h3>剧本播放</h3>
              <span className="source-label">
                {s.source
                  ? s.source.id
                      .replace(/^worlds-s16-v\d+-[^ -]+-/, '')
                      .toUpperCase() + (s.bestOf === 1 ? '' : ' · GAME ' + s.gameNumber)
                  : '手动导播'}
              </span>
            </div>
            <Transport {...{ s, f, act, patch }} />
          </div>
        </section>
        <section className="desk-panel control">
          <div className="tabbar">
            <button className={tab === 'draft' ? 'on' : ''} onClick={() => setTab('draft')}>
              禁选控制
            </button>
            <button className={tab === 'script' ? 'on' : ''} onClick={() => setTab('script')}>
              正赛剧本
            </button>
            <button className={tab === 'ai' ? 'on' : ''} onClick={() => setTab('ai')}>
              AI 指令
            </button>
            <div className="bo-switch" role="group" aria-label="赛制切换">
              {([1, 3, 5] as const).map((bo) => (
                <button
                  key={bo}
                  className={s.bestOf === bo ? 'selected' : ''}
                  onClick={() => patch({ bestOf: bo })}
                >
                  BO{bo}
                </button>
              ))}
            </div>
          </div>
          {tab === 'draft' && <DraftControl {...{ s, f, act, patch, env }} />}
          {tab !== 'draft' && (
            <div className="tab-roster">
              <RosterNames key={s.source?.id + '/' + s.gameNumber} teams={s.teams} patch={patch} />
            </div>
          )}
          <div className="control-scroll" hidden={tab !== 'script'}>
            <ScriptPanel {...{ s, f, act, patch, task }} />
          </div>
          {tab === 'ai' && <AiPanel task={task} />}
        </section>
      </div>
      {err && (
        <div className="desk-error" role="alert">
          {err}
          <button onClick={() => setErr('')} aria-label="关闭错误">
            ×
          </button>
        </div>
      )}
    </main>
  );
}
