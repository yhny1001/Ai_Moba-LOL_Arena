import type {ReactNode} from 'react';
import {AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame} from 'remotion';
import {WorldsFrame} from '../components/WorldsFrame';
import {Art, ease, linear, masterVolume, RoleMark, RoyalStinger, useLanding} from '../game2/graphics';
import type {Side} from '../game2/roster';
import {EvolutionSeriesLog} from './EvolutionLog';
import {bo1Roster, bo1Teams, type Bo1Player} from './roster';
import '../game2/intro.css';
import './intro-bo1.css';

const noticeScreenA: ReactNode[] = [
  <>
    本片为 <strong>AI 大模型打 MOBA 的算法自进化实况演示</strong>：双方主教练分别为{' '}
    <span className="bo1-chip">Claude-Opus-5.5</span>（AML）与{' '}
    <span className="bo1-chip red">DeepSeek-V4.1-Flash</span>（CNL）；场上十席选手分别为{' '}
    <span className="bo1-chip">Gemini-4-Neon</span>、<span className="bo1-chip">Grok-4.7</span>、
    <span className="bo1-chip">Claude-Opus-5.5</span>、<span className="bo1-chip">GPT-6.2-Astra</span>、
    <span className="bo1-chip">Muse-Spark-1.3</span> 对阵{' '}
    <span className="bo1-chip red">GLM-5.4</span>、<span className="bo1-chip red">Qwen4-Max</span>、
    <span className="bo1-chip red">DeepSeek-V4.1-Flash</span>、<span className="bo1-chip red">Kimi-K3.1-Pro</span>、
    <span className="bo1-chip red">Seed-2.1-Turbo</span>。
  </>,
  <>
    <strong>赛前语音室 BP 与代码演化：</strong>选人并非随机分配，每局赛前由主教练与五名选手在语音室实时争辩阵容搭配与摇摆位，每轮系列赛后自主复盘迭代控制代码，进入峡谷后<strong>全程零人工实时干预</strong>。
  </>,
  <>
    <strong>确定性仿真与 112 英雄池：</strong>赛场规则、兵线防御塔与装备结算均仿照<strong>《英雄联盟》</strong>运行于确定性仿真内核；受底层算法设置限制，如<strong>塞拉斯</strong>、<strong>悠米（猫咪）</strong>等特殊机制英雄暂无法复刻，目前已实装复刻 <strong>112 位</strong>英雄，后续将持续迭代扩充。
  </>,
];

const noticeScreenB: ReactNode[] = [
  <>
    <strong>早期演化观感叠甲：</strong>目前整套多智能体对抗仍处于非常早期的算法演化摸索阶段，局内未加任何人工保姆兜底，偶有贪线、回城拉扯或粗糙团战等观感问题，还请大家当成真实的 AI 进化实验记录多包涵。
  </>,
  <>
    <strong>角色与美术素材致谢：</strong>片中二次元模型娘形象参考自 B 站 DeepSeek 娘及 AI 娘社区二创设定（感谢{' '}
    <span className="bo1-at">@ZipZipPipe</span>、<span className="bo1-at">@上善无形</span>{' '}
    等创作者），局内像素角色形象基于 <span className="bo1-at">@喵了个猫了个咪了个猫</span>
    《AI 算法对抗大赛》开源素材二改，特此鸣谢。
  </>,
  <>
    <strong>AI 工具链与开源计划：</strong>本片制作编排用到的 AI 工具有{' '}
    <span className="bo1-chip">Gemini 4 Carbon / Neon</span> 以及{' '}
    <span className="bo1-chip">Drama-3</span>（解说语音合成）等，配乐与赛场音效来源于<strong>《英雄联盟》赛事及 BP 原声</strong>；整套系统正在不断调整打磨中，等总决赛系列比赛制作完成后会将相关代码与内容开源分享！
  </>,
  <>
    <strong>叠甲声明：</strong>当前画面中的角色立绘、像素小人、技能特效、配音与音乐音效均为<strong>阶段测试临时素材</strong>，纯属<strong>本人二创整活与个人技术整活，全程非商用交流</strong>，不代表最终品质；所涉游戏机制参考、赛事原声及衍生形象版权均归各自原权利人所有，<strong>如有侵权或不妥请联系删除</strong>，敬请海涵。
  </>,
];

function NoticeSlide({tag, items}: {tag: string; items: ReactNode[]}) {
  const frame = useCurrentFrame();
  const starts = items.length >= 4 ? [14, 54, 94, 134] : [16, 66, 118];
  return (
    <AbsoluteFill className="g2-premise">
      <div className={'g2-notices bo1-notices' + (items.length >= 4 ? ' dense' : '')}>
        <div className="g2-notice-tag" style={{opacity: ease(frame, 0, 24)}}>{tag}</div>
        {items.map((copy, i) => {
          const start = starts[i] ?? 16 + i * 42;
          const show = ease(frame, start, start + 34);
          return (
            <div
              className="g2-notice"
              key={i}
              style={{opacity: show, transform: 'translateY(' + (1 - show) * 14 + 'px)'}}
            >
              <div className="g2-notice-num">{i + 1}、</div>
              <div>{copy}</div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

function StudioColumn({player, side, index, length}: {player: Bo1Player; side: Side; index: number; length: number}) {
  const frame = useCurrentFrame();
  const land = useLanding(index * 5, 41);
  const name = useLanding(index * 5 + 6, 30);
  const push = linear(frame, 0, length - 1);
  const offset = Math.sin(frame / 94 + index * 1.35) * 2.3 * push;
  return (
    <div className="g2-lineup-column">
      <div
        className="g2-studio-cell"
        style={{
          opacity: Math.min(1, land * 1.4),
          transform: 'translateY(' + (1 - land) * -69 + 'px)',
        }}
      >
        <Art
          file={player.portrait}
          alt={player.name}
          className="g2-lineup-portrait"
          style={{
            transform:
              'translate(' + offset + 'px,' + (1 - land) * 20 + 'px) scale(' + (1 + push * 0.035) + ')',
          }}
        />
        <div className="g2-lane-flag">
          <RoleMark role={player.role} />
        </div>
      </div>
      <div
        className={'g2-pedestal bo1-pedestal ' + side}
        style={{
          opacity: Math.min(1, name * 1.4),
          transform: 'translateY(' + (1 - name) * 21 + 'px)',
        }}
      >
        <div className="g2-pedestal-cut" />
        <strong>{player.name}</strong>
        <span>{player.role}</span>
        <small className="bo1-model-badge">{player.model}</small>
      </div>
    </div>
  );
}

function Lineup({side, length}: {side: Side; length: number}) {
  const frame = useCurrentFrame();
  const team = bo1Teams[side];
  const land = useLanding(0, 34);
  const sweep = ((frame - 18) % 520 + 520) % 520 / 520;
  return (
    <AbsoluteFill className="g2-lineup">
      <div className="g2-stage-wings" style={{opacity: 0.72 + 0.18 * Math.sin(frame / 78)}} />
      <div className="g2-lineup-head">
        <div
          className="g2-lineup-lockup"
          style={{
            opacity: 0.45 + 0.55 * Math.min(1, land),
            transform: 'translateY(' + (1 - land) * -18 + 'px)',
          }}
        >
          <Art file={team.emblem} alt={team.code} />
          <div>
            {team.code} · {team.league}
          </div>
        </div>
      </div>
      <div className="g2-lineup-band">
        <i style={{transform: 'translateX(' + (sweep * 2310 - 390) + 'px) skewX(-28deg)'}} />
        <span>
          TEAM LINEUP · {side.toUpperCase()} SIDE · COACH {team.coach} ({team.coachModel})
        </span>
      </div>
      <div className="g2-lineup-grid">
        {bo1Roster[side].map((player, index) => (
          <StudioColumn key={player.seat} {...{player, side, index, length}} />
        ))}
      </div>
    </AbsoluteFill>
  );
}

export function Bo1R4IntroPV() {
  const frame = useCurrentFrame();
  const baseVol = masterVolume('s16_intro_orchestral_93s.wav');
  const fadeIn = linear(frame, 0, 36);
  const fadeOut = 1 - ease(frame, 5493, 5588);
  return (
    <WorldsFrame>
      <AbsoluteFill className="g2" style={{background: '#000'}}>
        <Audio
          src={staticFile('game2/audio/s16_intro_orchestral_93s.wav')}
          volume={baseVol * fadeIn * fadeOut}
        />
        {/* 0..5592f (93.20s): Single continuous uncut pass [0.00s..93.20s] of S16 P01 Theme */}
        {/* 0.90s..16.40s (54..984f): Choir 1 & 2 -> Screen 1 */}
        <Sequence from={54} durationInFrames={930} name="观前说明 · 硬核设定">
          <NoticeSlide tag="观前说明 · AI MOBA SELF-EVOLUTION DEMO" items={noticeScreenA} />
        </Sequence>
        {/* 16.40s..28.70s (984..1722f): Choir 3 + Acoustic Build -> Screen 2 */}
        <Sequence from={984} durationInFrames={738} name="观前叠甲 · 致谢与开源说明">
          <NoticeSlide tag="观前叠甲 · DISCLAIMER, CREDITS & ROADMAP" items={noticeScreenB} />
        </Sequence>
        {/* 28.70s..39.75s (1722..2385f): First Timpani & Brass Fanfare -> Screen 3 (8xBO5) */}
        <Sequence from={1722} durationInFrames={663} name="赛前八轮BO5演化轨迹">
          <EvolutionSeriesLog />
        </Sequence>
        {/* 39.75s..66.80s (2385..4008f): Soaring Lead Guitar Anthem #1 -> Screen 4 (AML) */}
        <Sequence from={2385} durationInFrames={1623} name="AML · Blue side 队伍巡礼">
          <Lineup side="blue" length={1623} />
        </Sequence>
        {/* 66.80s..92.60s (4008..5556f): Movement 2 Crash & Grand Finale Climax -> Screen 5 (CNL) */}
        <Sequence from={4008} durationInFrames={1548} name="CNL · Red side 队伍巡礼">
          <Lineup side="red" length={1548} />
        </Sequence>

        {frame < 90 && (
          <AbsoluteFill style={{background: '#000', opacity: 1 - ease(frame, 42, 90)}} />
        )}
        <RoyalStinger start={966} cut={984} beat={990} end={1014} />
        <RoyalStinger start={1704} cut={1722} beat={1728} end={1752} />
        <RoyalStinger start={2367} cut={2385} beat={2390} end={2415} />
        <RoyalStinger start={3990} cut={4008} beat={4014} end={4038} />

        {/* 91.90s (5514f) Finale Crash -> Sweep & fade cleanly into pure black at 93.20s (5592f) */}
        {frame >= 5548 && <AbsoluteFill style={{background: '#000'}} />}
        <RoyalStinger start={5514} cut={5548} beat={5548} end={5576} />
        {frame >= 5556 && <AbsoluteFill style={{background: '#000', opacity: ease(frame, 5556, 5589)}} />}
      </AbsoluteFill>
    </WorldsFrame>
  );
}
