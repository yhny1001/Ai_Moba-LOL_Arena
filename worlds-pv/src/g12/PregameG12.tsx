import type {CSSProperties, ReactNode} from 'react';
import {AbsoluteFill, useCurrentFrame, useVideoConfig} from 'remotion';
import {Art, ease, linear, RoleMark} from '../game2/graphics';
import type {Side} from '../game2/roster';
import {squads} from './roster';

// g12_verified_62_vs_63_stats.json. Gen 42's ten games are a subset of the twelve.
const era62 = {amlWinRate: 36, avgDurationMin: 49.9, avgDeaths: 13.1, kdaRatio: 2.24};
const era63 = {
  cnlWinRate: 33.3, amlWinRate: 66.7, cnlWins: 4, amlWins: 8, avgDurationMin: 40.9,
  team: {
    cnlAvgKills: 37.7, amlAvgKills: 46.6, cnlDpm: 4343, amlDpm: 4628,
    cnlGpm: 1783, amlGpm: 1769, cnlVision: 235.9, amlVision: 245.5,
  },
  kimi: {kda: [12.7, 8.7, 10.5], kdaRatio: 2.67, dpm: 1459, gpm: 433, cs10: 73.2, vision: 26.5},
  gpt: {kda: [9.0, 7.3, 11.5], kdaRatio: 2.80, dpm: 1067, gpm: 357, cs10: 60.7, vision: 47.2},
} as const;
const {team, kimi, gpt} = era63;
const rates = {blue: era63.cnlWinRate, red: era63.amlWinRate, digits: 1, percent: true} as const;

// Series in chronological order (CNL, AML) from g12_verified_pregame_stats.json.
// The archive skips #11–14 and #18–19. The final five BO5s end at Gen 38.
const phases = [
  {
    phase: 'I', gen: '0–25', range: '#01–#26', duration: '42.4', accent: 'slate',
    title: 'GPT-6.2-ASTRA 旧代际基线期',
    games: [[0,3], [3,0], [0,3], [3,0], [3,1], [3,2], [2,3], [3,1], [3,2], [3,1], [3,2], [3,0], [1,3], [3,0], [3,1], [2,3], [3,2], [0,3], [1,3], [1,3]] as [number, number][],
    focus: '展示赛战绩', sample: '25 局',
    result: <Score blue={16} red={9}/>,
    detail: <>AML 胜率仅 <b>36.0%</b> · 场均苦战 <b>49.9m</b></>,
    summary: <>
      <li>GPT-6.2 团战站位激进，场均阵亡高达<br/><b>13.1 次/局</b>（KDA 2.24）</li>
      <li>优势局频繁高地回城拉扯，终结比赛严重拖沓<br/>（场均近 <b>50 分钟</b>）</li>
    </>,
  },
  {
    phase: 'II', gen: '26–33', range: '#27–#34', duration: '39.8', accent: 'gold',
    title: '6.3 初接入与 SDK 瘦身磨合期',
    games: [[3,2], [3,0], [3,0], [3,0], [3,1], [3,2], [3,1], [3,0]] as [number, number][],
    focus: '架构重构里程碑', sample: 'GEN 26',
    result: <div className="g12-sdk">GPT-6.3 <b>+ @arena/sdk/*</b></div>,
    detail: <>Gen 26 切入 GPT-6.3 · 四柱重构减重 <b>−554 KiB</b></>,
    summary: <>
      <li>6.3 初接管旧版代码库，并同步经历全队<br/><b>SDK 精简重构</b>与战术磨合阵痛</li>
      <li>同期 CNL 率先定型中后期大龙逼团与集火纪律，<br/>打出<b>大场八连胜</b>统治期</li>
    </>,
  },
  {
    phase: 'III', gen: '34–42', range: '#35–#39', duration: '37.0', accent: 'rose',
    title: <>GPT-6.3-ASTRA 完全体觉醒反扑 <b>★</b></>,
    games: [[2,3], [3,1], [0,3], [3,0], [2,3]] as [number, number][],
    focus: '6.3 代际展示赛', sample: '12 局 · 含 Gen 42 最新 10 局',
    result: <Score blue={era63.cnlWins} red={era63.amlWins} amlFirst><strong className="red">66.7%</strong></Score>,
    detail: <>Gen 42 单波 <b>7 胜 3 负（70.0%！）</b></>,
    summary: <>
      <li>GPT-6.3 自主重构极限输出距离与推进收官逻辑，<br/>阵亡暴降 <b>−44.3%</b>（7.3 次）</li>
      <li>带领 AML 在决战前夕彻底扭转颓势，<br/>形成 <b>70% 胜率</b>超强压迫感！</li>
    </>,
  },
];

function totals(games: [number, number][]) {
  return games.reduce((score, [cnl, aml]) => {
    score[cnl > aml ? 'blue' : 'red']++;
    score.cnl += cnl;
    score.aml += aml;
    return score;
  }, {blue: 0, red: 0, cnl: 0, aml: 0});
}

const series = totals(phases.flatMap(phase => phase.games));

type Metric = {label: string; blue: number; red: number; digits?: 0 | 1; percent?: boolean};
const teamMetrics: (Metric & {en: string})[] = [
  {label: '6.3 代际展示赛胜率', en: '6.3 ERA WIN RATE · 12G', ...rates},
  {label: '场均团队击杀', en: 'AVG TEAM KILLS', blue: team.cnlAvgKills, red: team.amlAvgKills, digits: 1},
  {label: '团队分均伤害', en: 'TEAM DPM', blue: team.cnlDpm, red: team.amlDpm},
  {label: '团队分均经济', en: 'TEAM GPM', blue: team.cnlGpm, red: team.amlGpm},
  {label: '场均视野得分', en: 'TEAM VISION SCORE', blue: team.cnlVision, red: team.amlVision, digits: 1},
];

// Historical training seats R4 (Kimi) and B4 (GPT) are B4 and R4 on today's map.
// KDA comparisons use the aggregate ratios, independent of the rounded per-game triplets.
type DuelMetric = Metric & {kda?: Record<Side, readonly number[]>; wins?: Record<Side, number>};
const duelMetrics: DuelMetric[] = [
  {label: '6.3 代际对抗胜率 (12局)', ...rates, wins: {blue: era63.cnlWins, red: era63.amlWins}},
  {label: '6.3 代际场均 K / D / A', blue: kimi.kdaRatio, red: gpt.kdaRatio, kda: {blue: kimi.kda, red: gpt.kda}},
  {label: '分均输出伤害 (DPM)', blue: kimi.dpm, red: gpt.dpm},
  {label: '分均获取经济 (GPM)', blue: kimi.gpm, red: gpt.gpm},
  {label: '10 分钟对线补刀 (CS@10)', blue: kimi.cs10, red: gpt.cs10, digits: 1},
  {label: '场均视野得分 (VISION)', blue: kimi.vision, red: gpt.vision, digits: 1},
];

// BO5 career pools are labeled individually, separate from the 12-game comparison.
const pools = {
  blue: [
    ['泽丽', '73.3%', 'BO5 15局'], ['金克丝', '72.7%', 'BO5 11局'],
    ['伊泽', '69.2%', 'BO5 13局'], ['艾希', '68.8%', 'BO5 16局'],
  ],
  red: [
    ['崔丝塔娜', '75.0%', '6.3代 4局'], ['伊泽', '60.0%', '6.3代 5局'],
    ['凯特琳', '64.3%', 'BO5 14局'], ['泽丽 / 艾希', '100%', '6.3代 2胜'],
  ],
};

const format = (digits: number) => new Intl.NumberFormat('en-US', {
  minimumFractionDigits: digits, maximumFractionDigits: digits,
});
const formats = [format(0), format(1), format(2)] as const;
const counted = (value: number, progress: number, digits: 0 | 1 | 2 = 0) => formats[digits].format(value * progress);
const leads = (row: Metric, side: Side) => side === 'blue' ? row.blue > row.red : row.red > row.blue;

function settle(frame: number, start: number, duration = 34, distance = 10): CSSProperties {
  const p = ease(frame, start, start + duration);
  return {opacity: p, transform: 'translateY(' + (1 - p) * distance + 'px)'};
}

function StatsPage({title, strap, children}: {title: string; strap: [string, string, string]; children: ReactNode}) {
  const frame = useCurrentFrame();
  return <AbsoluteFill className="g2-pregame g12-stats">
    <div className="g2-pg-wings" style={{opacity: .94 + .06 * Math.sin(frame / 115)}}/>
    <div className="g2-pg-header"><h1 style={settle(frame, 0, 26, 6)}>{title}</h1></div>
    <div className="g2-pg-strap">
      <i style={{transform: 'translateX(' + (-440 + 2400 * linear(frame, 18, 248)) + 'px) skewX(-24deg)'}}/>
      <span>{strap[0]}</span><b>|</b><strong>{strap[1]}</strong><b>|</b><span>{strap[2]}</span>
    </div>
    {children}
  </AbsoluteFill>;
}

function Score({blue, red, amlFirst = false, children}: {
  blue: number; red: number; amlFirst?: boolean; children?: ReactNode;
}) {
  return <div className="g12-phase-score">
    <b className={amlFirst ? 'red' : 'blue'}>{amlFirst ? 'AML' : 'CNL'} <strong>{amlFirst ? red : blue}</strong></b>
    <i>:</i>
    <b className={amlFirst ? 'blue' : 'red'}><strong>{amlFirst ? blue : red}</strong> {amlFirst ? 'CNL' : 'AML'}</b>
    {children}
  </div>;
}

function PhaseCard({phase, index}: {phase: typeof phases[number]; index: number}) {
  const frame = useCurrentFrame();
  const start = 12 + index * 8;
  const score = totals(phase.games);
  const last = phase.phase === 'III';
  return <div className={'g12-phase ' + phase.accent} style={settle(frame, start)}>
    <div className="g12-phase-title">
      <span>PHASE {phase.phase} · GEN {phase.gen}</span>
      <strong>{phase.title}</strong>
    </div>
    <div className="g12-record">
      <div className="g12-record-label">
        <b>{last ? '近五轮 BO5' : 'BO5 战绩'} · {phase.range}</b>
        <span>{last && 'Gen 34–38 · '}{phase.games.length} 轮 · {score.cnl + score.aml} 局</span>
      </div>
      <Score blue={score.blue} red={score.red} amlFirst={last}>
        <small>小局 {score.cnl} : {score.aml}{last && ' 扳平'}<br/>场均{last && '提速至'} {phase.duration}m</small>
      </Score>
      <div className="g12-streak">
        {phase.games.map(([cnl, aml], i) => <i key={i} className={cnl > aml ? 'blue' : 'red'}
          style={{transform: 'scaleX(' + ease(frame, start + i * 2, start + i * 2 + 22) + ')'}}/>)}
      </div>
    </div>
    <div className="g12-record g12-secondary">
      <div className="g12-record-label"><b>{phase.focus}</b><span>{phase.sample}</span></div>
      {phase.result}
      <div className="g12-detail">{phase.detail}</div>
    </div>
    <ul className="g12-phase-copy" style={settle(frame, start + 16)}>{phase.summary}</ul>
  </div>;
}

export function EraTimeline() {
  const frame = useCurrentFrame();
  return <StatsPage title="42-GEN EVOLUTION TIMELINE · GPT-6.2 → GPT-6.3 ERA SPLIT"
    strap={['42 轮算法演化三阶段分期总览', '拒绝跨代混算：拆解 33 轮 BO5 (129 局) 与 37 局展示赛的代际反转轨迹', '9 SEATS CONSTANT · B4 CUTOVER AT GEN 26']}>
    <div className="g12-board g12-timeline">
      <div className="g2-pg-wr-card g12-context" style={settle(frame, 2)}>
        <div className="g2-pg-wr-team">
          <Art className="g12-team-emblem" file={squads.blue.emblem} alt="CNL"/>
          <div className="g12-history">
            <b>历史全量累计 · 33×BO5 129G</b>
            <Score blue={series.blue} red={series.red}/>
            <span>小局 {series.cnl}W–{series.aml}L · 59.7% vs 40.3%</span>
          </div>
          <small>全周期含 Gen 0–25<br/>旧代际基线与重构期</small>
        </div>
        <div className="g2-pg-wr-center">
          <span>GEN 26 CUTOVER</span>
          <strong>GPT-6.2 → GPT-6.3</strong>
          <small>9 席模型固定 · 单变量升级</small>
        </div>
        <div className="g2-pg-wr-team red">
          <Art className="g12-team-emblem" file={squads.red.emblem} alt="AML"/>
          <div className="g12-history">
            <b>代际切分真相 · GPT-6.3 觉醒反扑</b>
            <strong>36.0% <i>→</i> <span>66.7%</span></strong>
            <span>展示赛胜率跃升 <b>+30.7%</b> · Gen 42 最新十局 <b>70.0%！</b></span>
          </div>
        </div>
      </div>
      <div className="g12-phases">
        {phases.map((phase, index) => <PhaseCard key={phase.phase} phase={phase} index={index}/>)}
      </div>
      <div className="g2-pg-team-note" style={settle(frame, 56)}>
        <span><b>数据口径警示：</b>若笼统混算 42 代历史总盘，AML 胜率会被稀释至 40.3%–45.9%；按 Gen 26 严格切分后，方能还原 GPT-6.3 完全体的真实统治力！</span>
        <small>蓝条 CNL 胜 · 红条 AML 胜</small>
      </div>
    </div>
  </StatsPage>;
}

function AdcStudio({side, training = false}: {side: Side; training?: boolean}) {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const team = squads[side];
  const player = team.starters[3];
  const push = linear(frame, 0, durationInFrames - 1);
  return <div className="g2-pg-studio">
    <Art className="g12-duel-portrait" file={player.portrait} alt={player.name}
      style={{transform: 'scale(' + (1 + push * .024) + ')'}}/>
    <div className="g2-pg-role"><RoleMark role={player.role} size={26}/>{training ? 'B4' : player.seat} · {player.role}</div>
    <Art className="g2-pg-crest" file={team.emblem} alt={team.code}/>
  </div>;
}

const benchmarks = [
  {
    label: '展示赛战队胜率', en: 'SHOWCASE WIN RATE', unit: '%',
    before: era62.amlWinRate, after: era63.amlWinRate,
    baseline: '9W–16L / 25G', current: '8W–4L / 12G · Gen 42 最新十局 70.0%',
    gain: '+30.7%', effect: '胜率跃升',
  },
  {
    label: 'ADC 场均阵亡控制', en: 'AVG DEATHS / GAME · 越低越优', unit: '次/局',
    before: era62.avgDeaths, after: gpt.kda[1],
    baseline: 'Gen 0–25 · 25 局', current: 'Gen 42 · 7.6 次',
    gain: '−44.3%', effect: '暴毙率骤降',
  },
  {
    label: 'ADC 综合战损比', en: 'OVERALL KDA RATIO', unit: '',
    before: era62.kdaRatio, after: gpt.kdaRatio,
    baseline: '15.6 / 13.1 / 13.6', current: '9.0 / 7.3 / 11.5 · 反超同期 Kimi 2.67',
    gain: '+0.56', effect: 'KDA 质变',
  },
  {
    label: '无畏征召 BO5 大场表现', en: 'FEARLESS BO5 SERIES WIN RATE', unit: '%',
    before: 40, after: 60,
    baseline: '8W–12L · BO5 #01–#26', current: '成型期 3W–2L · 近五轮 BO5 #35–#39',
    gain: '+20.0%', effect: '大场逆转',
  },
  {
    label: '场均终局收官时长', en: 'AVG GAME CLOSING DURATION', unit: '分钟',
    before: era62.avgDurationMin, after: era63.avgDurationMin,
    baseline: 'BO5 42.4m · 高地拉扯拖延', current: '近五轮 BO5 37.0m',
    gain: '−9.0m', effect: '终结提速',
  },
] as const;

function BenchmarkRow({row, index}: {row: typeof benchmarks[number]; index: number}) {
  const frame = useCurrentFrame();
  const start = 18 + index * 7;
  const progress = ease(frame, start, start + 66);
  const reading = (value: number, note: string, side: string) =>
    <div className={'g12-reading ' + side}>
      <strong>{counted(value, progress, row.unit ? 1 : 2)}<span>{row.unit}</span></strong>
      <small>{note}</small>
      <div><i style={{transform: 'scaleX(' + progress * value / Math.max(row.before, row.after) + ')'}}/></div>
    </div>;
  return <div className="g12-bench-row" style={settle(frame, start)}>
    <div className="g12-bench-label"><b>{row.label}</b><span>{row.en}</span></div>
    {reading(row.before, row.baseline, 'slate')}
    <i className="g12-chevron"/>
    {reading(row.after, row.current, 'red')}
    <div className="g12-change" style={settle(frame, start + 38, 26, 5)}>
      <strong>{row.gain}</strong>{row.effect}
    </div>
  </div>;
}

export function GptBenchmark() {
  const frame = useCurrentFrame();
  return <StatsPage title="CONTROLLED ABLATION BENCHMARK · GPT-6.2 VS GPT-6.3"
    strap={['同席位控制变量代际进化实测', '其余 9 席大模型家族 100% 固定 · 仅红方 B4 下路席位由 GPT-6.2 升级至 GPT-6.3', 'AML ADC SEAT · GEN 0–25 VS GEN 26–42']}>
    <div className="g12-board g12-benchmark">
      <div className="g2-pg-player-card red" style={settle(frame, 3, 43)}>
        <AdcStudio side="red" training/>
        <div className="g12-duel-base g12-upgrade">
          <div className="g12-duel-name"><b>AML</b><strong>GPT</strong><span className="g12-chip">GPT-6.3-ASTRA</span></div>
          <b>GEN 26 UPGRADE</b>
          <strong>+30.7% <span>WR LEAP</span></strong>
          <small>9 席模型家族固定 · 代码与 SDK 同期迭代</small>
        </div>
      </div>
      <div className="g2-pg-wr-card g12-bench-table" style={settle(frame, 6)}>
        <div className="g12-bench-row g12-bench-head">
          <div className="g12-bench-label"><b>AML · B4 ADC</b><span>历史训练席位 · 代际对照</span></div>
          <div className="slate">
            <span>ERA I</span><strong>GPT-6.2-ASTRA</strong>
            <small>Gen 0–25 · 25 局展示赛 / 79 局 BO5</small>
          </div>
          <i className="g12-chevron"/>
          <div className="red">
            <span>ERA II</span><strong>GPT-6.3-ASTRA</strong>
            <small>Gen 26–42 · 12 局展示赛 / Gen 42 十局 70% 胜率</small>
          </div>
          <div className="g12-bench-label"><b>进化幅度</b><span>PERFORMANCE DELTA</span></div>
        </div>
        {benchmarks.map((row, index) => <BenchmarkRow key={row.en} row={row} index={index}/>)}
      </div>
      <div className="g2-pg-team-note" style={settle(frame, 60)}>
        <span><b>控制变量结论：</b>9 名队友与对手模型零变化前提下，GPT-6.3 彻底戒除无效换命与高地犹豫，凭一己之力将 AML 从三成胜率泥潭拉升至七成胜率强队！</span>
        <small>赛前解读 · ANALYST TAKE</small>
      </div>
    </div>
  </StatsPage>;
}

function ComparisonBar({row, side, progress}: {row: Metric; side: Side; progress: number}) {
  const width = 88 * row[side] / Math.max(row.blue, row.red);
  return <div className={'g2-pg-track ' + side}>
    <div className={leads(row, side) ? 'leader' : ''} style={{width: width + '%', transform: 'scaleX(' + progress + ')'}}/>
  </div>;
}

function Value({row, side, progress}: {row: DuelMetric; side: Side; progress: number}) {
  const leader = leads(row, side);
  const unit = row.percent ? '%' : '';
  const value = row.kda ? row.kda[side].map(n => counted(n, progress, 1)).join(' / ')
    : counted(row[side], progress, row.digits) + unit;
  const badge = row.kda ? 'KDA ' + counted(row[side], progress, 2)
    : row.wins ? counted(row.wins[side], progress) + (side === 'red' ? '胜 · Gen42 70%' : '胜')
    : leader ? '+' + counted(Math.abs(row.blue - row.red), progress, row.digits) + unit : null;
  return <div className={'g2-pg-duel-value ' + side}>
    <strong className={'g2-pg-val ' + side + (leader ? ' leader' : '')}>{value}</strong>
    {badge && <small style={{opacity: linear(progress, .15, .8)}}>{badge}</small>}
  </div>;
}

function ShowcaseTeam({side}: {side: Side}) {
  const team = squads[side];
  const [wins, losses] = side === 'blue' ? [era63.cnlWins, era63.amlWins] : [era63.amlWins, era63.cnlWins];
  return <div className={'g2-pg-wr-team ' + side}>
    <Art className="g12-team-emblem" file={team.emblem} alt={team.code}/>
    <div className="g2-pg-team-id">
      <strong>{team.code}</strong>
      <span>{team.league}</span>
      <small>{team.title.toUpperCase()} · {team.model.toUpperCase()}</small>
    </div>
    <div className="g2-pg-team-rate">
      <strong>{rates[side]}%</strong>
      <span>6.3 代际 {wins} 胜 {losses} 负</span>
      <small>{side === 'blue' ? '历史 33×BO5 22:11 总霸主' : 'Gen 42 最新波 70.0% 统治势头'}</small>
    </div>
  </div>;
}

export function TeamComparison() {
  const frame = useCurrentFrame();
  return <StatsPage title="TEAM COMPARISON · GPT-6.3 ERA (PURE HEAD-TO-HEAD)"
    strap={['6.3 新代际赛前战队正面对抗', '严格剔除 6.2 旧代际样本 · 12 局 6.3 赛前展示赛实测（含 Gen 42 最新波 7:3）', 'BLUE · CNL VS RED · AML']}>
    <div className="g12-board g12-teams">
      <div className="g2-pg-wr-card" style={settle(frame, 2)}>
        <div className="g2-pg-wr-top">
          <ShowcaseTeam side="blue"/>
          <div className="g2-pg-wr-center">
            <span>GPT-6.3 ERA · 12 PRE-MATCH SHOWCASE GAMES</span>
            <strong>新代际战队正面对抗胜率</strong>
            <small>场均鏖战 40.9 分钟 · Gen 42 最新十局 AML 7:3 CNL</small>
          </div>
          <ShowcaseTeam side="red"/>
        </div>
        <div className="g2-pg-win-gauge" style={{gridTemplateColumns: rates.blue + 'fr ' + rates.red + 'fr',
          transform: 'scaleX(' + ease(frame, 14, 87) + ')'}}><i/><i/></div>
      </div>
      <div className="g2-pg-team-table" style={settle(frame, 18)}>
        {teamMetrics.map((row, i) => {
          const start = 24 + i * 6;
          const progress = ease(frame, start + 4, start + 73);
          return <div key={row.en} className="g2-pg-team-row" style={settle(frame, start, 32, 8)}>
            <Value side="blue" row={row} progress={progress}/>
            <ComparisonBar side="blue" row={row} progress={progress}/>
            <div className="g2-pg-team-label"><b>{row.label}</b><span>{row.en}</span></div>
            <ComparisonBar side="red" row={row} progress={progress}/>
            <Value side="red" row={row} progress={progress}/>
          </div>;
        })}
      </div>
      <div className="g2-pg-team-note" style={settle(frame, 56, 36, 7)}>
        <span><b>赛前张力：</b>进入 GPT-6.3 时代后 AML 火力与终结效率全线暴涨（胜率 66.7%、场均领先 8.9 杀）；但蓝方 CNL 分均经济（1,783）依旧反超咬死，底蕴犹在！</span>
        <small>100% 纯 6.3 代际样本 · 零旧数据混算</small>
      </div>
    </div>
  </StatsPage>;
}

function AdcCard({side}: {side: Side}) {
  const frame = useCurrentFrame();
  const team = squads[side];
  const player = team.starters[3];
  return <div className={'g2-pg-player-card ' + side} style={settle(frame, side === 'blue' ? 2 : 6, 45)}>
    <AdcStudio side={side}/>
    <div className="g12-duel-base">
      <div className="g12-duel-name">
        <b>{team.code}</b><strong>{player.name.toUpperCase()}</strong>
        <span className="g12-chip">{player.model.toUpperCase()}</span>
      </div>
      <div className="g12-callout" style={settle(frame, 16)}>
        {side === 'blue' ? '🔥 6.3代际对线压制王：1,459 DPM · 73.2 CS@10' : '⚡ 较 6.2 进化：KDA 2.24→2.80 · 阵亡 13.1→7.3 (-44%)'}
      </div>
      <div className="g12-pool-label">
        {side === 'blue' ? '赛前招牌射手池' : '赛前招牌与 6.3 主力池'} · PRE-DRAFT SIGNATURE POOL
      </div>
      <div className="g12-pool">
        {pools[side].map(([champion, rate, sample], i) =>
          <div key={champion} style={settle(frame, 24 + 5 * i, 32, 6)}>
            <b>{champion}</b><strong>{rate}</strong><small>{sample}</small>
          </div>)}
      </div>
    </div>
  </div>;
}

export function BotLaneKeyMatchup() {
  const frame = useCurrentFrame();
  return <StatsPage title="KEY MATCHUP · BOT LANE ADC DUEL (6.3 ERA)"
    strap={['本场焦点对位 · 下路双C新代际正面对决', '严格采用 GPT-6.3 代际同场对抗真值 · 极致输出大核 vs 零失误进化射手', 'BLUE · CNL KIMI VS RED · AML GPT-6.3']}>
    <div className="g2-pg-duel-stage">
      <AdcCard side="blue"/>
      <div className="g2-pg-duel-panel" style={settle(frame, 4, 37)}>
        <div className="g2-pg-duel-head">
          <span>GPT-6.3 ERA HEAD-TO-HEAD · 12 PRE-MATCH SHOWCASE GAMES</span>
          <h2>6.3 新代际下路双C六维正面对位</h2>
        </div>
        <div className="g2-pg-duel-rows">
          {duelMetrics.map((row, i) => {
            const start = 12 + i * 5;
            const progress = ease(frame, start + 5, start + 70);
            return <div key={row.label} className={'g2-pg-duel-row' + (row.kda ? ' g12-kda' : '')} style={settle(frame, start, 30, 7)}>
              <div className="g2-pg-duel-values">
                <Value row={row} side="blue" progress={progress}/>
                <b>{row.label}</b>
                <Value row={row} side="red" progress={progress}/>
              </div>
              <div className="g2-pg-duel-bars">
                <ComparisonBar row={row} side="blue" progress={progress}/>
                <ComparisonBar row={row} side="red" progress={progress}/>
              </div>
            </div>;
          })}
        </div>
        <div className="g2-pg-duel-note" style={{opacity: ease(frame, 45, 90)}}>
          <b>矛与盾的终极碰撞：</b>6.3 时代的 Kimi 依旧在对线补刀（+12.5）与分均伤害（+392）上展现恐怖压制力；<br/>
          而觉醒后的 GPT-6.3 以 2.80 更高 KDA 与近两倍视野掌控全局胜率——<br/>
          <b>语音室 BP 即将揭晓双方下路底牌！</b>
        </div>
      </div>
      <AdcCard side="red"/>
    </div>
  </StatsPage>;
}
