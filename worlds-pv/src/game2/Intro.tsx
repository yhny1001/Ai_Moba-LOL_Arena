import type {ReactNode} from 'react';
import {AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame} from 'remotion';
import {WorldsFrame} from '../components/WorldsFrame';
import {Art, ease, linear, masterVolume, RoleMark, RoyalStinger, useLanding} from './graphics';
import {JungleKeyMatchup, ScrimTeamComparison} from './PregameStats';
import {roster, teams, type Player, type Side} from './roster';
import './intro.css';

const notices: ReactNode[] = [
  <>本片为 <strong>AI 大模型打 MOBA 的早期算法实验演示</strong>：十位选手全部由各家大模型自主选人、靠多轮训练赛算法迭代驱动对局。目前整体仍处于<strong>非常早期、极不成熟的摸索阶段</strong>，局内经常会出现迷之走位、硬扛防御塔或粗糙团战，还请大家当成一次实验记录多包涵。</>,
  <>赛场规则、装备体系与转播视听均参考致敬<strong>《英雄联盟》</strong>等经典 MOBA 搭建；至于英雄方向，目前仍在纠结<strong>是由大模型从零重新写一套专属英雄，还是把《英雄联盟》部分经典机制移植进来方便理解</strong>，欢迎大家弹幕提建议。</>,
  <><strong>叠甲声明：</strong>当前画面中的角色立绘、体素小人、技能特效与音效均为<strong>阶段测试临时素材</strong>（本期先行版暂未加解说配音，仅保留局内原声），纯属个人技术整活与非商业交流，不代表最终品质，如有不妥敬请海涵。</>,
];

function Premise() {
  const frame = useCurrentFrame();
  return <AbsoluteFill className="g2-premise">
    <div className="g2-notices">
      <div className="g2-notice-tag" style={{opacity: ease(frame, 0, 25)}}>观前说明 · EARLY EXPERIMENTAL BUILD</div>
      {notices.map((copy, i) => {
        const start = [24, 96, 174][i];
        const show = ease(frame, start, start + 42);
        return <div className="g2-notice" key={i} style={{opacity: show, transform: 'translateY(' + (1 - show) * 14 + 'px)'}}>
          <div className="g2-notice-num">{i + 1}、</div><div>{copy}</div>
        </div>;
      })}
    </div>
  </AbsoluteFill>;
}

function StudioColumn({player, index, length}: {player: Player; index: number; length: number}) {
  const frame = useCurrentFrame();
  const land = useLanding(index * 5, 41);
  const name = useLanding(index * 5 + 6, 30);
  const push = linear(frame, 0, length - 1);
  const offset = Math.sin(frame / 94 + index * 1.35) * 2.3 * push;
  return <div className="g2-lineup-column">
    <div className="g2-studio-cell" style={{opacity: Math.min(1, land * 1.4),
      transform: 'translateY(' + (1 - land) * -69 + 'px)'}}>
      <Art file={player.portrait} alt={player.name} className="g2-lineup-portrait"
        style={{transform: 'translate(' + offset + 'px,' + (1 - land) * 20 + 'px) scale(' + (1 + push * .035) + ')'}}/>
      <div className="g2-lane-flag"><RoleMark role={player.role}/></div>
    </div>
    <div className="g2-pedestal" style={{opacity: Math.min(1, name * 1.4), transform: 'translateY(' + (1 - name) * 21 + 'px)'}}>
      <div className="g2-pedestal-cut"/><strong>{player.name}</strong><span>{player.role}</span>
    </div>
  </div>;
}

function Lineup({side, length}: {side: Side; length: number}) {
  const frame = useCurrentFrame();
  const team = teams[side];
  const land = useLanding(0, 34);
  return <AbsoluteFill className="g2-lineup">
    <div className="g2-stage-wings" style={{opacity: .72 + .18 * Math.sin(frame / 78)}}/>
    <div className="g2-lineup-head">
      <div className="g2-lineup-lockup" style={{opacity: .45 + .55 * Math.min(1, land), transform: 'translateY(' + (1 - land) * -18 + 'px)'}}>
        <Art file={team.emblem} alt={team.code}/><div>{team.code} · {team.league}</div>
      </div>
    </div>
    <div className="g2-lineup-band">
      <i style={{transform: 'translateX(' + (linear(frame, 18, length - 25) * 2310 - 390) + 'px) skewX(-28deg)'}}/>
      <span>TEAM LINEUP ON AI MOBA GRAND FINALS · {side.toUpperCase()} SIDE</span>
    </div>
    <div className="g2-lineup-grid">
      {roster[side].map((player, index) => <StudioColumn key={player.seat} {...{player, index, length}}/>)}
    </div>
  </AbsoluteFill>;
}

const slots = ['P', 'Q', 'W', 'E', 'R'];
function KitRow({player, side, index}: {player: Player; side: Side; index: number}) {
  const frame = useCurrentFrame();
  const land = useLanding(index * 4, 35);
  return <div className={'g2-kit-row ' + side} style={{opacity: Math.min(1, land * 1.3),
    clipPath: 'inset(0 0 ' + Math.max(0, (1 - land) * 90) + '% 0)',
    transform: 'translateY(' + (1 - land) * 17 + 'px)'}}>
    <div className="g2-kit-face">
      <Art file={player.portrait} alt={player.name} style={{transform: 'scale(' + (1 + .018 * linear(frame, 0, 959)) + ')'}}/>
      <span><RoleMark role={player.role} size={17}/></span>
    </div>
    <div className="g2-kit-text">
      <div className="g2-kit-identity"><b>{player.role} · {player.name}</b><strong>{player.hero}</strong><small>{player.tag}</small></div>
      <div className="g2-kit-description">
        {[[0, 1, 2], [3, 4]].map((row) => <div key={row[0]}>{row.map((k) =>
          <span key={k}><b>{slots[k]}</b>{player.kit[k]}</span>)}</div>)}
      </div>
    </div>
  </div>;
}

function SkillKits() {
  const frame = useCurrentFrame();
  const glow = .86 + .14 * Math.sin(frame / 55);
  return <AbsoluteFill className="g2-kits">
    <div className="g2-kits-title">SELECTED CHAMPIONS &amp; SKILL KITS</div>
    <div className="g2-kits-sub"><span>本局十席所选测试英雄与技能机制介绍</span>
      <span style={{color: '#ffda80', opacity: glow}}>⏸ 观赛提示：可暂停查看每位选手所选英雄的被动与 Q / W / E / R 核心机制</span></div>
    <div className="g2-kits-teams"><b><Art file={teams.blue.emblem}/>BLUE SIDE · CNL 首发英雄池</b>
      <b>RED SIDE · AML 首发英雄池<Art file={teams.red.emblem}/></b></div>
    <div className="g2-kits-grid">{(['blue', 'red'] as const).map(side => <div key={side}>
      {roster[side].map((player, index) => <KitRow key={player.seat} {...{player, index, side}}/>)}
    </div>)}</div>
  </AbsoluteFill>;
}

export function Game2IntroPV() {
  const frame = useCurrentFrame();
  return <WorldsFrame><AbsoluteFill className="g2">
    <Audio src={staticFile('game2/audio/s16_intro_orchestral_65s.wav')} volume={masterVolume('s16_intro_orchestral_65s.wav')}/>
    <Sequence from={0} durationInFrames={855} name="观前说明"><Premise/></Sequence>
    <Sequence from={855} durationInFrames={445} name="CNL · Blue side"><Lineup side="blue" length={445}/></Sequence>
    <Sequence from={1290} durationInFrames={445} name="AML · Red side"><Lineup side="red" length={445}/></Sequence>
    <Sequence from={1725} durationInFrames={670} name="Pre-match scrim comparison"><ScrimTeamComparison/></Sequence>
    <Sequence from={2385} durationInFrames={565} name="Key matchup · Jungle duel"><JungleKeyMatchup/></Sequence>
    <Sequence from={2940} durationInFrames={960} name="Selected champions & skill kits"><SkillKits/></Sequence>
    <RoyalStinger start={835} cut={855} beat={865} end={885}/>
    <RoyalStinger start={1275} cut={1290} beat={1290} end={1315}/>
    <RoyalStinger start={1710} cut={1725} beat={1725} end={1750}/>
    <RoyalStinger start={2370} cut={2385} beat={2385} end={2410}/>
    <RoyalStinger start={2925} cut={2940} beat={2940} end={2965}/>
    {frame >= 3873 && <AbsoluteFill style={{background: '#000'}}/>}
    <RoyalStinger start={3845} cut={3873} beat={3873} end={3899}/>
    {frame >= 3882 && <AbsoluteFill style={{background: '#000', opacity: ease(frame, 3882, 3899)}}/>}
  </AbsoluteFill></WorldsFrame>;
}
