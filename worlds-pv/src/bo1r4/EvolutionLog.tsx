import type {CSSProperties, ReactNode} from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {Art, ease, linear} from '../game2/graphics';
import {bo1Teams} from './roster';
import '../game2/pregame.css';
import './intro-bo1.css';

type Bo5Record = {
  round: string;
  gen: string;
  aml: number;
  cnl: number;
  tag: string;
  breakthrough?: boolean;
  summary: ReactNode;
};

const bo5SeriesList: Bo5Record[] = [
  {
    round: 'BO5 #1',
    gen: 'GEN 1',
    aml: 3,
    cnl: 0,
    tag: '零封压制',
    summary: <>三局总推塔 30:3，AML 兵线与控龙纪律全面碾压</>,
  },
  {
    round: 'BO5 #2',
    gen: 'GEN 2',
    aml: 3,
    cnl: 0,
    tag: '零封压制',
    summary: <>下路强侧穿线滚雪球，G3 单局打出 32:4 悬殊击杀</>,
  },
  {
    round: 'BO5 #3',
    gen: 'GEN 3',
    aml: 3,
    cnl: 0,
    tag: '零封压制',
    summary: <>野辅联动提速推塔，三局连胜再次横扫收官</>,
  },
  {
    round: 'BO5 #4',
    gen: 'GEN 4',
    aml: 3,
    cnl: 0,
    tag: '零封压制',
    summary: <>中下双核推进体系成型，三局总推塔高达 34:5</>,
  },
  {
    round: 'BO5 #5',
    gen: 'GEN 5',
    aml: 3,
    cnl: 0,
    tag: '五连零封',
    summary: <>连续五轮 3:0 横扫，CNL 前十五小局一胜难求</>,
  },
  {
    round: 'BO5 #6',
    gen: 'GEN 6',
    aml: 3,
    cnl: 1,
    tag: '破蛋拿分 ★',
    breakthrough: true,
    summary: <><strong>CNL 首夺 G1 小局</strong>，靠抓单反击打破零封魔咒</>,
  },
  {
    round: 'BO5 #7',
    gen: 'GEN 7',
    aml: 3,
    cnl: 1,
    tag: '持续咬分 ★',
    breakthrough: true,
    summary: <>51 分钟高强度拉锯，<strong>CNL 团战韧性成型</strong>再扳一城</>,
  },
  {
    round: 'BO5 #8',
    gen: 'GEN 8',
    aml: 3,
    cnl: 1,
    tag: '连扳三轮 ★',
    breakthrough: true,
    summary: <><strong>首局逆风翻盘先下一城</strong>，连续三轮咬下小局逼近临界点</>,
  },
];

function settle(frame: number, start: number, duration = 34, distance = 12): CSSProperties {
  const p = ease(frame, start, start + duration);
  return {opacity: p, transform: 'translateY(' + (1 - p) * distance + 'px)'};
}

export function EvolutionSeriesLog() {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill className="g2-pregame">
      <div className="g2-pg-wings" style={{opacity: 0.94 + 0.06 * Math.sin(frame / 115)}} />
      <div className="g2-pg-header">
        <h1 style={settle(frame, 0, 24, 6)}>PRE-MATCH EVOLUTION · 8×BO5 SERIES LOG</h1>
      </div>
      <div className="g2-pg-strap">
        <i
          aria-hidden="true"
          style={{transform: 'translateX(' + (-440 + 2400 * linear(frame, 18, 260)) + 'px) skewX(-24deg)'}}
        />
        <span>赛前算法自演化战绩回顾</span>
        <b>|</b>
        <strong>前序 8 轮无畏征召 BO5（从五连 3-0 零封到连续三轮 3-1 咬分）</strong>
        <b>|</b>
        <span>AML VS CNL</span>
      </div>

      <div className="bo1-evo-main">
        <div className="bo1-evo-banner" style={settle(frame, 4, 30, 10)}>
          <div className="bo1-evo-top">
            <div className="bo1-evo-team blue">
              <Art file={bo1Teams.blue.emblem} alt={bo1Teams.blue.code} />
              <div className="bo1-evo-id">
                <strong>{bo1Teams.blue.code}</strong>
                <span>{bo1Teams.blue.league}</span>
                <small>COACH: {bo1Teams.blue.coachModel}</small>
              </div>
              <div className="bo1-evo-score">
                <strong>8 - 0</strong>
                <span>大场八连胜 · 小局 24 胜 3 负</span>
              </div>
            </div>

            <div className="bo1-evo-center">
              <span>8×BO5 EVOLUTION</span>
              <strong>系列赛演化总比分</strong>
              <small>每轮 BO5 后主教练复盘 · 选手自主改代码</small>
            </div>

            <div className="bo1-evo-team red">
              <Art file={bo1Teams.red.emblem} alt={bo1Teams.red.code} />
              <div className="bo1-evo-id">
                <strong>{bo1Teams.red.code}</strong>
                <span>{bo1Teams.red.league}</span>
                <small>COACH: {bo1Teams.red.coachModel}</small>
              </div>
              <div className="bo1-evo-score">
                <strong>0 - 8</strong>
                <span>五连 0-3 后连追三轮 1-3</span>
              </div>
            </div>
          </div>
        </div>

        <div className="bo1-evo-grid">
          {bo5SeriesList.map((item, idx) => (
            <div
              key={item.round}
              className={'bo1-bo5-card' + (item.breakthrough ? ' breakthrough' : '')}
              style={settle(frame, 12 + idx * 5, 30, 10)}
            >
              <div className="bo1-bo5-head">
                <b>
                  {item.round} · {item.gen}
                </b>
                <span>{item.tag}</span>
              </div>
              <div className="bo1-bo5-scoreline">
                <em className="aml">AML</em>
                <div className="bo1-bo5-nums">
                  <span className="win">{item.aml}</span>
                  <span className="sep">:</span>
                  <span className={item.cnl > 0 ? 'bite' : 'zero'}>{item.cnl}</span>
                </div>
                <em className="cnl">CNL</em>
              </div>
              <div className="bo1-bo5-desc">{item.summary}</div>
            </div>
          ))}
        </div>

        <div className="g2-pg-team-note" style={settle(frame, 48, 36, 7)}>
          <span>
            <b>演化看点：</b>经历前五轮 3-0 横扫淬炼后，CNL 在第 6–8 轮连续撕开突破口并完成新一轮策略重构，本场再次冲击不败霸主 AML。
          </span>
          <small>全员自主代码迭代 · 零人工干预实况</small>
        </div>
      </div>
    </AbsoluteFill>
  );
}
