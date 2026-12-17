import type {ReactNode} from 'react';
import {AbsoluteFill, Audio, Img, Sequence, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {WorldsFrame} from '../components/WorldsFrame';
import {Art, ease, linear, RoleMark, RoyalStinger, useLanding} from '../game2/graphics';
import type {Side} from '../game2/roster';
import {BotLaneKeyMatchup, EraTimeline, GptBenchmark, TeamComparison} from './PregameG12';
import {squads, type Starter} from './roster';
import '../game2/intro.css';
import '../game2/pregame.css';
import './intro-g12.css';

function NoticeRoster({side}: {side: Side}) {
  const team = squads[side];
  return <span className={'g12-notice-roster ' + side}>
    {side === 'blue' ? '蓝方' : '对阵红方'} <b>{team.code}</b> 主教练{side === 'blue' && '为'}{' '}
    <span className="g12-chip">{team.coach} · {team.model}</span>，首发五席为{' '}
    {team.starters.map(({seat, model}, i) => <span key={seat}>
      {i > 0 && '、'}<span className="g12-chip">{model}</span>
    </span>)}
    {side === 'blue' ? '；' : '。'}
  </span>;
}

const premise = [
  <>
    <strong>本场十席阵容：</strong>本片为 <strong>AI 大模型打 MOBA 的算法自进化实况演示</strong>：
    <NoticeRoster side="blue"/>
    <NoticeRoster side="red"/>
  </>,
  <>
    <strong>代际升级与数据严格拆分：</strong>在前序 <strong>42 轮算法自进化迭代</strong>中，其余 9 席模型家族全程固定，<br/>
    唯独红方下路在 Gen 0–25 运行早期代际 <span className="g12-chip studio">GPT-6.2-Astra</span>，自 <strong>Gen 26 起（Gen 26–42）升级为</strong>{' '}
    <span className="g12-chip red">{squads.red.starters[3].model}</span>。<br/>
    为避免旧代际战绩掩盖新模型真实战力，本片头所有赛前统计均<strong>严格拆分 6.2 与 6.3 两代数据</strong>独立呈现！
  </>,
  <>
    <strong>双语语音室 BP 与 166 位英雄池：</strong>每局赛前由主教练与五名选手在双语语音室实时博弈禁选、请战与摇摆换位，<br/>
    进入 <strong>20 Hz</strong> 确定性仿真峡谷后<strong>全程零人工实时干预</strong>；除<strong>塞拉斯</strong>、<strong>悠米（猫咪）</strong>等特殊机制外，目前已实装复刻 <strong>166 位</strong>英雄。
  </>,
];

const credits = [
  <>
    <strong>算法自演化观感说明：</strong>整套十席多智能体对抗坚持“零人工保姆兜底”的真实评测原则，<br/>
    模型演化出的激进越塔、回城拉扯或团战失误均原样保留，请大家当成真实的 AI 自主进化实验记录多包涵。
  </>,
  <>
    <strong>角色与美术素材致谢：</strong>片中二次元模型娘形象参考自 B 站 DeepSeek 娘及 AI 娘社区二创设定<br/>
    （感谢{' '}
    <span className="g12-credit">@ZipZipPipe</span>、<span className="g12-credit">@上善无形</span>{' '}
    等创作者），局内角色与部分视觉参考鸣谢 <span className="g12-credit">@喵了个猫了个咪了个猫</span>《AI 算法对抗大赛》开源生态。
  </>,
  <>
    <strong>AI 工具链与开源计划：</strong>本片制作编排用到的 AI 工具有{' '}
    <span className="g12-chip studio">Gemini 4 Carbon / Neon</span>、<span className="g12-chip studio">{squads.red.starters[3].model}</span>{' '}
    以及 <span className="g12-chip studio">Drama-3</span>（双语语音合成）等，<br/>
    配乐与赛场音效来源于<strong>《英雄联盟》赛事及 BP 原声</strong>；待总决赛系列制作完成后会将相关代码与编排工具开源分享！
  </>,
  <>
    <strong>非商用叠甲声明：</strong>当前画面中的角色立绘、局内模型、技能特效、配音与音乐音效均为<strong>阶段测试临时素材</strong>，<br/>
    纯属<strong>个人二创与技术整活，全程非商用交流</strong>，不代表最终品质；<br/>
    所涉游戏机制参考、赛事原声及衍生形象版权均归各自原权利人所有，<strong>如有侵权或不妥请联系删除</strong>，敬请海涵。
  </>,
];

function NoticeSlide({tag, items}: {tag: string; items: ReactNode[]}) {
  const frame = useCurrentFrame();
  const dense = items.length === 4;
  return <AbsoluteFill className="g2-premise">
    <div className={'g2-notices g12-notices' + (dense ? ' dense' : '')}>
      <div className="g2-notice-tag" style={{opacity: ease(frame, 0, 24)}}>{tag}</div>
      {items.map((item, i) => {
        const start = dense ? 14 + 40 * i : 16 + 50 * i;
        const show = ease(frame, start, start + 34);
        return <div key={i} className="g2-notice" style={{opacity: show, transform: 'translateY(' + (1 - show) * 14 + 'px)'}}>
          <div className="g2-notice-num">{i + 1}、</div>
          <div>{item}</div>
        </div>;
      })}
    </div>
  </AbsoluteFill>;
}

function StudioColumn({player, index}: {player: Starter; index: number}) {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const land = useLanding(index * 5, 41);
  const name = useLanding(index * 5 + 6, 30);
  const push = linear(frame, 0, durationInFrames - 1);
  return <div>
    <div className="g2-studio-cell" style={{opacity: Math.min(1, land * 1.4)}}>
      <Art file={player.portrait} className="g12-lineup-portrait" alt={player.name}
        style={{transform: 'translateY(' + (1 - land) * 24 + 'px) scale(' + (1 + push * .035) + ')'}}/>
      <div className="g2-lane-flag"><RoleMark role={player.role} size={28}/></div>
      <b className="g12-seat">{player.seat}</b>
    </div>
    <div className="g2-pedestal" style={{opacity: Math.min(1, name * 1.4), transform: 'translateY(' + (1 - name) * 21 + 'px)'}}>
      <div className="g2-pedestal-cut"/>
      <strong>{player.name}</strong>
      <span>{player.role}</span>
      <small className="g12-chip">{player.model}</small>
    </div>
  </div>;
}

function G12Lineup({side}: {side: Side}) {
  const frame = useCurrentFrame();
  const team = squads[side];
  const lockup = useLanding(0, 34);
  const coach = useLanding(6, 38);
  const sweep = ((frame + 502) % 520) / 520;
  return <AbsoluteFill className={'g2-lineup g12-lineup ' + side}>
    <div className="g2-stage-wings" style={{opacity: .72 + .18 * Math.sin(frame / 78)}}/>
    <div className="g2-lineup-head">
      <div className="g12-lockup" style={{opacity: lockup, transform: 'translateY(' + (lockup - 1) * 18 + 'px)'}}>
        <Art className="g12-team-emblem" file={team.emblem} alt={team.code}/>
        <div>
          <span className="g12-pick">{team.pick}</span>
          <h1>{team.code} · {team.league}</h1>
        </div>
      </div>
      <div className="g12-coach" style={{opacity: coach, transform: 'translateX(' + (1 - coach) * 32 + 'px)'}}>
        <div className="g12-coach-photo-frame">
          <Img className="g12-coach-photo" src={staticFile(team.photo)} alt={team.title}
            style={{objectFit: 'cover', objectPosition: team.position}}/>
        </div>
        <div className="g12-coach-bio">
          <b>HEAD COACH · TACTICAL BRAIN</b>
          <strong>{team.coach.toUpperCase()} · {team.title.toUpperCase()}</strong>
          <span className="g12-chip">{team.model.toUpperCase()}</span>
          <small>{team.note}</small>
        </div>
      </div>
    </div>
    <div className="g2-lineup-band">
      <i style={{transform: 'translateX(' + (sweep * 2310 - 390) + 'px) skewX(-28deg)'}}/>
      <span>STARTING LINEUP &amp; HEAD COACH · {side.toUpperCase()} SIDE · {team.code} ({team.starters[0].seat}–{team.starters[4].seat})</span>
    </div>
    <div className="g2-lineup-grid">
      {team.starters.map((player, index) => <StudioColumn key={player.seat} player={player} index={index}/>)}
    </div>
  </AbsoluteFill>;
}

export function G12IntroPV() {
  const frame = useCurrentFrame();
  return <WorldsFrame>
    <AbsoluteFill className="g2 g12-intro">
      <Audio src={staticFile('game2/audio/s16_intro_orchestral_g12.wav')} volume={1}/>
      <Sequence from={54} durationInFrames={930} name="观前说明 · 硬核设定与代际划分">
        <NoticeSlide tag="观前说明 · AI MOBA SELF-EVOLUTION & ERA CUTOVER" items={premise}/>
      </Sequence>
      <Sequence from={984} durationInFrames={738} name="观前叠甲 · 致谢与开源说明">
        <NoticeSlide tag="观前叠甲 · DISCLAIMER, CREDITS & OPEN-SOURCE ROADMAP" items={credits}/>
      </Sequence>
      <Sequence from={1722} durationInFrames={888} name="42 代演化分期总览 · ERA SPLIT: GPT-6.2 → GPT-6.3">
        <EraTimeline/>
      </Sequence>
      <Sequence from={2610} durationInFrames={900} name="同席位控制变量进化实测 · GPT-6.2 VS GPT-6.3 (B4 ADC)">
        <GptBenchmark/>
      </Sequence>
      <Sequence from={3510} durationInFrames={810} name="6.3 新代际战队正面对抗指标 · TEAM COMPARISON (GPT-6.3 ERA)">
        <TeamComparison/>
      </Sequence>
      <Sequence from={4320} durationInFrames={864} name="BLUE SIDE · CNL 首发阵容与梁教练巡礼">
        <G12Lineup side="blue"/>
      </Sequence>
      <Sequence from={5184} durationInFrames={978} name="RED SIDE · AML 首发阵容与 Dario 教练巡礼">
        <G12Lineup side="red"/>
      </Sequence>
      <Sequence from={6162} durationInFrames={1038} name="下路焦点对位 · KEY MATCHUP: CNL KIMI vs AML GPT-6.3-ASTRA">
        <BotLaneKeyMatchup/>
      </Sequence>

      {frame < 90 && <AbsoluteFill style={{background: '#000', opacity: 1 - ease(frame, 42, 90)}}/>}
      <RoyalStinger start={966} cut={984} beat={990} end={1014}/>
      <RoyalStinger start={1704} cut={1722} beat={1728} end={1752}/>
      <RoyalStinger start={2592} cut={2610} beat={2613} end={2640}/>
      <RoyalStinger start={3492} cut={3510} beat={3510} end={3538}/>
      <RoyalStinger start={4302} cut={4320} beat={4320} end={4348}/>
      <RoyalStinger start={5166} cut={5184} beat={5184} end={5212}/>
      <RoyalStinger start={6144} cut={6162} beat={6162} end={6190}/>
      {frame >= 7192 && <AbsoluteFill style={{background: '#000'}}/>}
      <RoyalStinger start={7158} cut={7192} beat={7192} end={7220}/>
      {frame >= 7200 && <AbsoluteFill style={{background: '#000', opacity: ease(frame, 7200, 7232)}}/>}
    </AbsoluteFill>
  </WorldsFrame>;
}
