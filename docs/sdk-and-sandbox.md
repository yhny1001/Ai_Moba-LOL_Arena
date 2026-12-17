# 选手算法 SDK、虚拟工作区与契约式通信协议规范

本文档定义 `packages/sandbox` 暴露给 10 个参赛选手席位的 `JavaScript` 编程环境、推荐多文件工作区结构、每帧感知与控制 API 签名，以及解决即时战斗内队友配合的 `Propose / Ack / Reject / SOS` 契约式通信协议。

---

## 1. 虚拟多文件工作区（`Seat Workspace`）

每个选手席位拥有一个完全隔离的虚拟文件系统目录（容量上限 `256 KB`，单文件上限 `64 KB`）。系统在 `v0` 初始化时提供如下**推荐分层目录模板**，但不锁定目录形态——参赛模型可根据自身工程偏好自由增删辅助模块（如自行抽出 `kalman_dodge.js` 或 `wave_freeze.js`），唯一硬性契约是入口文件 `index.js` 必须导出 `createAgent()` 工厂函数：

```text
seat-workspace/
├── index.js              # 唯一入口，导出 createAgent()，串联各子模块
├── base.js               # 通用基本功：补尾刀提前量计算、兵线态势评估、防 Gank 危险度、回城时机
├── coach.js              # 赛前主教练纲领 (CoachPlaybook) 解析与全局姿态权重转换
├── comms.js              # 队友信令发起条件与收到队友 Propose/SOS 时的接单/拒单评估器
├── heroes/               # 英雄池专精策略目录（按英雄 slug 动态分发或按机制分类）
│   ├── _archetypes.js    # 射手/法师/刺客/战士/坦克/辅助通用连招与出装骨架
│   └── <hero_slug>.js    # 训练营中针对特定化名英雄磨练出的专属连招、卡射程与主动装逻辑
└── matchups/             # 对线克制经验目录
    └── index.js          # 针对长手消耗、钩子强开、突进刺客等敌方对位特征的走位与换血修正
```

训练营会把近期常用英雄、对应技能和对局表现提供给选手。专精逻辑写在 `heroes/<slug>.js`，由 `index.js` 使用字面量相对路径 `require('./heroes/opus_arbiter')` 加载，再按 `ctx.self.championId` 选择策略。其余英雄沿用通用策略。代际记录中的 `specialistChampions` 和 `activeModuleCount` 可在正赛的「演进代码」抽屉核对。

### 沙箱隔离与执行预算

- 十席各用独立的 Node.js `vm.Context`，通过 `createAgent()` 创建自己的选手实例。选手只能读取己方视野内的观测和工作区模块。
- 每席每 tick 有 **32,768 个确定性插桩步**。运行结果分别记录已用步数 `fuelUsed` 与实耗 `elapsedMs`。旧版以 8 ms 墙钟时间判断超时，容易受主机负载影响。当前只有未插桩的原生调用等防死锁场景需要默认 1,000 ms 的 VM 看门狗。内存配额为 8 MiB。
- 动作离开沙箱后由 `validateTickAction` 快速检查字段、坐标、技能槽、装备和通信参数。非法动作、运行异常或预算耗尽时，该席本 tick 返回空动作 `{}`，并记录故障类型。
- 训练营对可加载的提交运行 100 ticks 冒烟并记录故障，随后按所提交的代码评测。BO5 局间热修采用不同规则，只有通过冒烟的席位才在下一局换用补丁。


---

## 2. 赛前主教练策略输入（`CoachPlaybook`）

在每局双轮 `10 Ban / 10 Pick` 完成后，主教练模型输出如下只读结构化对象注入本队 5 名选手的 `ctx.playbook`：

```ts
export interface CoachPlaybook {
  /** 一级团与开局布置 */
  readonly level1Plan: 'standard_guard' | 'invade_top_jungle' | 'invade_bot_jungle' | 'late_ward_river';
  /** 前 14 分钟打野与游走重点倾斜的强侧分路 */
  readonly strongSide: 'top' | 'mid' | 'bot';
  /** 需要稳健控线抗压、少换血防抓的弱侧分路 */
  readonly weakSide: 'top' | 'mid' | 'bot';
  /** 前中期中立资源取舍倾向 */
  readonly objectiveFocus: 'dragon_soul_first' | 'herald_plates_first' | 'scale_for_late';
  /** 团战阵型模式 */
  readonly teamfightStyle: 'front_to_back' | 'dive_backline' | 'poke_and_disengage' | 'split_1_3_1';
  /** 全队优先集火的敌方席位排序（如 ['R4', 'R3']） */
  readonly priorityTargets: readonly SeatId[];
  /** 针对每位本方选手的个性化赛前叮嘱参数 */
  readonly seatDirectives: Readonly<Partial<Record<SeatId, {
    readonly laningPosture: 'aggressive_trade' | 'freeze_near_tower' | 'fast_push_roam' | 'safe_farm';
    readonly recommendedCounterStat?: 'anti_heal' | 'armor_pen' | 'magic_pen' | 'zhonya_rush' | 'qss_tenacity';
  }>>>;
}
```

---

## 3. 选手核心 SDK 接口签名（`AgentContext`）

在每个 `tick` 中，引擎向 `agent.onTick(ctx)` 传入经己方战争迷雾严格过滤后的只读上下文 `ctx`，并提供干净的物理寻路底座与几何辅助库，使选手代码聚焦于真正的战术与微操博弈：

```ts
export interface PlayerAgent {
  /** 对局开始（tick 0）调用一次，可初始化持久记忆并规划首件出门装 */
  onMatchStart?(init: MatchInitContext): void;
  /** 每 50 ms（20 Hz）调用一次，返回本帧微操、购物、插眼与信令动作 */
  onTick(ctx: TickContext): TickAction;
}

export interface TickContext {
  readonly tick: number;                  // 当前 tick（20 ticks = 1.0 s）
  readonly gameTimeSec: number;           // 当前比赛秒数
  readonly self: SelfHeroState;           // 自身完整精确状态（坐标、速度、HP/MP、QWER/召唤师技能/主动装冷却、当前攻击前摇）
  readonly myHeroSpec: HeroKitMetadata;   // 所选化名英雄的精确技能几何参数（射程、弹速、延迟帧、是否被小兵阻挡等）
  readonly playbook: CoachPlaybook;       // 主教练赛前下发的战术纲领
  readonly allies: readonly AllyState[];  // 4 名队友完整状态（含其实时位置、大招冷却、回城状态）
  readonly sense: {
    readonly riftElement?: PlayerObservation['sense']['riftElement']; // 当前峡谷元素
    readonly riftZones?: PlayerObservation['sense']['riftZones'];     // 烧除或新增的草丛、岩壁或加速区
    readonly deadEnemies?: number;                         // 计分板上当前阵亡的敌方英雄人数，范围 0 至 5
    readonly alliedSiegeBuff?: boolean;                    // 存活队友持有大龙增益或先锋之眼，或己方先锋已在场
    readonly visibleEnemies: readonly VisibleEnemyState[];   // 己方视野内的敌方英雄（含普攻射程 attackRange、移动速度矢量与已观测到的关键技能）
    readonly lastSeenEnemies: Readonly<Partial<Record<SeatId, LastSeenRecord>>>; // 迷雾中消失敌人的最后露头坐标与经过时间
    readonly minions: readonly MinionState[];                // 视野内双方小兵（含当前受塔/受小兵集火的预计掉血速率）
    readonly structures: readonly StructureState[];          // 己方视野内的建筑（防御塔含当前锁定目标和剩余镀层）
    readonly monsters: readonly MonsterCampState[];          // 野怪营地与大小龙/先锋状态及刷新倒计时
    readonly activeSkillshots: readonly SkillshotEntity[];   // 视野内正在飞行中的弹道与地面延迟预警区（含圆心/起点、方向、半径、剩余引爆 ticks）
    readonly wards: readonly WardState[];                    // 己方视野守卫与被发现的敌方守卫
  };
  readonly comms: CommsView;              // 当前队内活跃契约与本帧收到的新提议/求救信号
  readonly nav: NavHelper;                // 底层避障寻路与地形查询工具（不替代决策，仅负责绕墙计算）
  readonly math: CombatMathHelper;        // 弹道提前量求解、线段是否被敌方小兵遮挡检测、斩杀伤害预估工具
  readonly shop: ShopHelper;              // 装备目录查询、金币差额计算与推荐合成路径查询
}
```

敌塔坐标由公开的 `RIFT_MAP_SPEC.structures` 给出。英雄视野半径为 1250 码，队友、小兵和守卫也能提供视野。远处的敌塔从 `ctx.sense.structures` 中消失时，席位仍可按静态坐标检查位移落点，并根据此前观测到的摧毁状态排除已倒的塔。

### 四个行动域与意图标签（`TickAction`）

```ts
export interface TickAction {
  /** 1. 移动与走位控制（可直接给目标点走 A* 避障，或给瞬时微操位移向量用于高频走 A / 扭身躲钩） */
  readonly move?:
    | { readonly mode: 'path_to'; readonly target: Vec2; readonly kiteKeepDistance?: number }
    | { readonly mode: 'step_dir'; readonly dir: Vec2 }
    | { readonly mode: 'stop' }
    | { readonly mode: 'recall' };

  /** 2. 普攻或技能施放（含 Q/W/E/R、闪现/惩戒/引燃召唤师技能、金身/救赎等主动装备） */
  readonly cast?: {
    readonly slot: 'AA' | 'Q' | 'W' | 'E' | 'R' | 'SUMMONER_1' | 'SUMMONER_2' | 'ITEM_ACTIVE' | 'WARD';
    readonly targetUnitId?: EntityId;
    readonly targetPos?: Vec2;
  };

  /** 3. 泉水购物与装备出售（仅在己方泉水范围内生效） */
  readonly shopOp?:
    | { readonly op: 'buy'; readonly itemId: ItemId }
    | { readonly op: 'sell'; readonly slotIndex: number };

  /** 4. 队内契约通信操作（发起提议、接单、拒单或紧急求救） */
  readonly commsOp?: CommsOperation;

  /** 5. 可选单行调试/意图标签（限 32 字符，直接用于在正赛 HUD 底部解说字幕条展示当前算法意图） */
  readonly intentTag?: string;
}
```

八种召唤师技能为 `flash`、`smite`、`teleport`、`ignite`、`exhaust`、`cleanse`、`heal` 和 `barrier`。席位按赛前选定的两个槽位施放。位于带缚地效果的敌方 `P19` 区域内时，闪现、`P07` 和 `P08` 位移受限。

S16 下，距己方泉心 ≤ 140 码（`fountain.radius / 4`）可回血并逐 tick 买卖和合成；旧规则使用完整泉水半径。用 `ctx.shop.goldNeeded(itemId)` 查询扣除背包组件后还需支付的金额，`buildPath(itemId)` 列出缺件和目标装备。六格已满时仍可消耗组件原位合成。已持有升级鞋时会拒绝再买鞋，已持有的同名成装也不能重复购买。卖出装备返还标价的 70%（向下取整）。

---

## 4. 毫秒级契约式通信协议（`Algorithmic Comms Protocol`）

为解决「10 个独立沙箱在连续即时战斗中如何真正协商配合，且在画面上直观好看、绝不刷屏混乱」的问题，引擎内置标准化契约状态机。

### 4.1 四类通信原语（`CommsOperation`）

1. **发起战术提议（`PROPOSE`）**
   ```ts
   {
     kind: 'PROPOSE',
     intent: 'GANK' | 'DIVE_TOWER' | 'CONTEST_DRAGON' | 'START_BARON' | 'PUSH_TOWER' | 'INVADE_BUFF',
     targetId?: EntityId,      // 集火目标或建筑/野怪 ID
     rallyPos: Vec2,           // 集结点坐标
     etaTicks: number,         // 预计就位/发起总攻倒计时（如 40 ticks = 2.0 s）
     invitedSeats: SeatId[],   // 点名请求配合的队友席位（1~4 人）
     needTag?: 'HARD_CC' | 'TANK_TOWER' | 'BURST_FOLLOW' | 'VISION_SWEEP'
   }
   ```
2. **确认接单（`ACK`）**
   - 被点名的队友算法在后续 `1～30 ticks`（`1.5 s` 内）通过自身代码评估（如血蓝是否健康、控制技能 CD 是否转好、兵线是否允许离开），调用：
   - `{ kind: 'ACK', proposalId: string, readyInTicks: number }`
   - 一旦至少 1 名受邀核心队友返回 `ACK`，该提议立即升级为 **`LOCKED_CONTRACT`（已锁定合击契约）**，发起者与接单者在 `ctx.comms.activeContract` 中共享同步倒计时，实现毫秒级同步闪现开团或越塔抗伤。
3. **明确拒单（`REJECT`）**
   - 若受邀队友算法判定不可行，调用：
   - `{ kind: 'REJECT', proposalId: string, reason: 'LOW_HP_MP' | 'SKILL_ON_CD' | 'WAVE_TRAPPED' | 'DANGER_FOG' }`
   - 若全部受邀者拒单或 `1.5 s` 超时无人接单，提议自动置为 `ABORTED`，防止打野一厢情愿盲目冲塔送人头。
4. **紧急保排求救（`SOS`）**
   - 当后排遭遇刺客切入或被集火时调用 `{ kind: 'SOS', threatId: EntityId }`；附近辅助或坦克若返回 `ACK` 则锁定保排护卫连线（触发护盾/控制反打）。

### 4.2 物理限流与战场视觉映射（防刷屏保证）
- **单席位信道冷却**：每个席位每 `60 ticks`（`3.0 s`）最多发起 `1` 次 `PROPOSE` 或 `SOS`（`ACK / REJECT` 响应已有提议不占发起冷却）。
- **全队主契约唯一性**：每支队伍同一时刻最多存在 `1` 条处于 `PENDING` 或 `LOCKED` 状态的主战术契约（新发起的高优先级 `SOS` 或团战契约可覆盖已过期的旧契约）。
- **零文字阅读成本的 3D 视觉渲染**：
  - `PROPOSE` 发出瞬间：发起者与受邀队友之间在浮岛地面拉出**半透明脉冲虚线**，头顶浮现极简图标胶囊（如 `[🎯 抓中?]`）；
  - 收到 `ACK` 锁死瞬间：虚线凝结为**高亮发光的金色/青色能量实线**（持续 `1.8 s`），双方脚底亮起同频协同光环，目标头顶锁定集火准星；
  - 收到 `REJECT` 瞬间：虚线崩裂为**红色短促叉号 `✕`** 并消散，观众无需阅读任何日志即可在 `0.2 s` 内看懂「试探沟通 → 达成合击或果断劝退」的完整配合过程。
