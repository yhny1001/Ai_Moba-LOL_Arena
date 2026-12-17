# R3 私人笔记（跨局/跨BO5）

- 本 BO5 我方 3-0，核心池 vex/mel/ahri 之前全部走通用 fallback；面板 Q 命中 30%（184/610）、E 命中 30.5%（58/190），命中偏低。
- 已为 ahri/vex/mel 各写专用 micro：E 一律 predictIntercept 预判 + isBlockedByMinion 封路过滤；延迟圆形（vex E、mel Q）按 castDelay*velocity 提前量；投射物（Q/梅尔 E）按 projectileSpeed 预判并对超距目标 clamp 到 reach。
- 远程法师红线：绝不以 P07/R 冲刺 0 距离贴脸。ahri R 仅在孤立且<32% 执行，或低血且对每个敌人都严格拉远时用于开身位；vex R 仅在孤立且<45% 先手接二段斩杀；mel R 仅在带印记且残血/多目标时放。
- 核心修正：teamfight use() 的 dash_to_mark 二段回退原需 `!e.marks`，目标只要挂任何印记就无法接二段；改为按 `mem[slot+'Target']` 记忆目标召回，安全落点仍由 commits(P07/dash_to_mark)+safe 把关。
- 下一步：跟踪三英雄 R 命中与 Q/E 命中率是否抬升；若 E 仍低，再收窄施法距离并加 ledge 提前量。
