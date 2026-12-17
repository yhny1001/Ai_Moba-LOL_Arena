# R3 私人笔记（跨局/跨BO5）

- 本 BO5 我方 3-0，核心池 vex/mel/ahri 之前全部走通用 fallback；面板 Q 命中 30%（184/610）、E 命中 30.5%（58/190），命中偏低。
- 已为 ahri/vex/mel 各写专用 micro：E 一律 predictIntercept 预判 + isBlockedByMinion 封路过滤；延迟圆形（vex E、mel Q）按 castDelay*velocity 提前量；投射物（Q/梅尔 E）按 projectileSpeed 预判并对超距目标 clamp 到 reach。
- 远程法师红线：绝不以 P07/R 冲刺 0 距离贴脸。ahri R 仅在孤立且<32% 执行，或低血且对每个敌人都严格拉远时用于开身位；vex R 仅在孤立且<45% 先手接二段斩杀；mel R 仅在带印记且残血/多目标时放。
- 核心修正：teamfight use() 的 dash_to_mark 二段回退原需 `!e.marks`，目标只要挂任何印记就无法接二段；改为按 `mem[slot+'Target']` 记忆目标召回，安全落点仍由 commits(P07/dash_to_mark)+safe 把关。
- 下一步：跟踪三英雄 R 命中与 Q/E 命中率是否抬升；若 E 仍低，再收窄施法距离并加 ledge 提前量。
- Gen35→36 回归：base.js preEpicRally 对 mid 在史诗前 60s 即拉走中线，CS@10 61.2→54.8。Gen36 已把 mid 窗口收到 24s 并要求 waveCrashed 或空线，macro.js 让 alive 史诗不再以 eta=0 遮挡下一个 preEpic（仍保留 pit 视野用 preEpicPit）。
- vision.js wardBlocked 原本只要 action.cast 存在就禁插眼，resourceEyes 也被自家 AA 卡死；已允许非斩杀小兵 AA 让位资源眼，recall/secure/pitMode 仍然硬拦。
- lane-safety.js 加 spacing 迟滞：keepSpacing 后 8t 内若威胁仍在 rng+lanePad+12 内，不再急着回补刀站位（对应 G4 tick2135 / G1 11526 / G2 20668 / G3 23625 的两帧折返）。
- teamfight.js victim 的 burst 分支加 (hp>45% 且非撤退态) 门控，避免残血/脱战被 burst 条件绕过 hold 冲脸；GANK 合约仍优先。
- orianna 专精重写：R/W 只吃球位附近目标，Q 补分层清兵，E 只在自保/前排低血时给，不再无脑 E 任意队友，末尾补 AA 与无敌人 flow。
- Gen39：mel R 原 cast('R',h,f.here) 以自身为目标导致核心大招落空，改为对带印记敌将按预判落点施放；index.js flank/ambush 早 return 前补 applySurvivalAndActives/applySustainAndToggles；base.js 无药早期回城清零阈值 disengageRatio+0.06→+0.14（修 Gen38 死亡回归），mid preEpic 窗口 tick>=12000 用 900 否则 480。
- Gen38→39：CS@10 60.7（目标70）、recalls0-14m 7.3、peakUnspent 2479g。修 base.js 回城级联（stayForWave 仅敌人真能补刀才失效、resetting 清零点对齐 disengageRatio、fallBack 前用 safeToRecall 预判）+ recall.js postWaveRecall 兵线排除仅在 gold<下一件时才拦回城 + macro.js elder_dragon 归回 dragon 坑 + orianna Q 加 predictIntercept 预判。
- Gen44（BO5#44）：G4 CS@10=40（对位79）、4局共47死。R3 preEpic 入河改为默认退塔：中线未清或 B2/B3 未见时，只有锁定坑约或（坑区1500内己方真眼+1900内有队友）才落位；macro criticalBase 不再 needed=5 拉全队，3+ 人已在敌方破口高地时前线 0 回抽、纯兵线只派最近 1-2 人；龙坑坦克/近战 650 内破坑原先不在 diver 名单导致续打龙，已补 primaryFocusId→最近破坑者；onTick 加 try/catch，TP 支援加读条/落点安全门（沉默/弹道/落地孤立不 cast）。下一步跟踪 CS@10 与 734/867/930 类死亡。
- Gen44-G1（BO5 G1 胜，R3 7/18/18，18 死，602s 带 931g+TP 死于 bot_river）：base.js 去掉 pitCall 对 midRiverOk 的短路；mid 的 START_BARON/CONTEST_DRAGON 与资源前手动落位统一校验——兵线已释放（或已在坑/在基地）、坑区≥2 实眼且含控制眼或 inspectPit 入口安全、队友或自己在坑、B2/B3 不失踪（B4 只在近坑失踪时计入）、契约坐标距坑≤1900；不满足即清 request/pitInvitation 并置 longGank 让 comms 回 REJECT(WAVE_TRAPPED)，继续清中/退塔。
- survival.js 把 TP 提为独立撤离分支：B3/B4 失踪、被以多打少或残血时，先验落点安全（700 内无敌人、无弹道）再 TP，flash 只在 TP 不可用或无落点后；保留硬控/grounded 过滤。96s/602s 两次带 TP 进河白给应被覆盖。
- Gen44-G2（mel 20/3/4 胜）：146s/524s/1173s 三次河带死亡时闪现/净化/护盾/治疗全空、血量<40%。base.js 将 mid 入河收敛到 resourceEntryGate：只读锁定契约（START_BARON/CONTEST_DRAGON 或打野对 grubs/herald 的 PUSH_TOWER，targetId 对齐），要求 rallyPos 距坑≤1900、eta=executeTick-tick≥400（或已在坑/队友在坑）、≥3 席 ACK（或邀请席全 ACK）、早期≥1 坑口实眼、20 分钟后≥2 且含控制眼；任一不满足即清 request/pitInvitation 并置 longGank。删除 mid 专属 480/900 本地窗口，统一 1200。
- survival.js 新增河带硬撤退：|x+y-16000|<1600 且独自（enemiesNear>0、alliesNear≤1）且无闪/净/盾/疗，若坑区无深眼或 HP<40%，则 laneDisengage+hold 并把 action.move 指回 retreat，覆盖 keepSpacing 迟滞；对 146s 类 0 施法低血接战直接退塔。
- 下一步：跟踪河带死亡数、pit 邀请 ACK 率与 CS@10 是否因后撤掉刀；若 CS 下滑明显，考虑把“无深眼”阈值从坑区 1500 放宽到河带本地 1400 眼位。