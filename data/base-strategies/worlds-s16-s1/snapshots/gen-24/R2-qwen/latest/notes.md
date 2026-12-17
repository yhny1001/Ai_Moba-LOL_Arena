# R2 私有笔记（BO5#24 → #25）

## 认账
- 0W-3L，avgDeaths 6.6→8.7（+2.1），KDA 2.31；两次大龙刷新前 60s 我在 red_jungle 距坑 4426u/2527u。
- 20m 后拆建筑 0 次/局、敌方高地占比 0%、高地受袭仍逛龙坑 37.4s/局。
- 回归自查：Gen23 我把 preEpic 走路眼位收紧到 tick>=9600，结果 5:00 龙 / 8:00 虫前坑周 0 实眼；同时 field() 里 `o.role==='jungle'` 让无支援也写 fieldTarget，是死亡回归的主因，不是视野补丁。

## 本轮改动（先拆错误分支，再补落位）
1. teamfight.js field：force 前先算 supportedFight（friends>=2 / WOMBO / GANK 指定目标），不满足直接 delete fieldTarget——删掉打野单挑豁免。
2. teamfight.js 选靶：priorityTargets + comboRole/dive_backline 生成 priorityFoe，插在 request 之后、order.focus 之前。
3. macro.js：publicEpics 后直接生成 order.preEpicRally（baron/elder 刷新前 1200tick，坑口 1150u）；高地紧急时打野强制 defense。
4. base.js：preEpicRally 分支去掉 reinforce/GANK 门槛，hp 门槛 55%→45%，并清 reinforce。
5. jungle.js：rally hp 门槛 45%；order.siege 不再跳过 preEpicRally 期间的 major。
6. vision.js：8 分钟前限制改为 firstClear && !preEpic，恢复龙/虫前 1800 码内实眼。
7. survival.js：charm/fear 立即 QSS，root 阈值 55%→70%（不动 cantItem 与同帧顺序）。
8. comms.js：boss 候选按 objectiveFocus 排序；steal_one_grub 已拿 1 只则不再提案。
9. shop.js：已穿成品鞋时不再买基础 boots（G3 唯一 ShopReject 归零）。

## 下局验收
- 大龙刷新前 45s 距坑 <=1150u（两节点都可核对）；avgDeaths <=6；无支援 fieldTarget=0。
- CS@10 >=75（preEpic 只在 <=1800 码且非首轮清野时走路，若 CS 仍跌就删走路分支只保留就地插眼）。
- 拿龙/巢虫后 5s 内转塔：下一步在 macro.conversion 里给打野加 major 击杀后的最近可拆建筑目标。
