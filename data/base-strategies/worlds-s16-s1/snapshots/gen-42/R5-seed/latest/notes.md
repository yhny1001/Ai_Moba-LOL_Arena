# BO5 #40 修复记录
## 本次修复
1. 修复 index.js 中 visibleEnemies 未定义错误，改为从 ctx.sense.visibleEnemies 读取
2. 修复 lane-safety.js 中 mem 未定义错误，将 blockedSince 改为模块级局部变量
3. 修复 jungle.js 中 inspectPit 返回值使用错误：pit.pitCenter 直接是{x,y}点对象、enemiesContest等字段是数字计数，避免读取 undefined 报错
## 待验证
- G3 10:38 静止死锁问题是否解决
- 大龙坑 pitMode 同步逻辑是否正常工作
## 下轮优化目标
- 前14分钟回城次数降到≤3，经验出席率≥70%
- 资源前45-60秒提前到河道安全口集结