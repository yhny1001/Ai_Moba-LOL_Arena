import { statAtLevel, type ChampionProfile } from '../data/champion-profile.js';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ChampionClassSchema, ITEM_IDS, LOL_S16_ITEM_IDS, PowerSpikeSchema, resolveItemSpec, SKILL_SLOTS, TICK_RATE_HZ } from '@arena/protocol';
import type { ItemId, ItemSpec, ItemStats, SkillPrimitiveSpecV2, UniquePassive } from '@arena/protocol';
import { S16_CATALOG, seasonPool, championLanes, laneNames, lanesForChampion, roleNames } from '../data/catalog.js';
import { filterHeroes, loadMetaHistory, offlineHeroes, offlineMeta, primitiveLabels, recipeFor, sortMeta } from '../data/metaStats.js';
import type { HeroFilter, SortMetric } from '../data/metaStats.js';
import { abilityArt, Icon, itemArt, WeaponArt, weaponName } from '../hud/art.js';
import { HeroTurntable3D } from '../hud/HeroTurntable3D.js';
import type { ArenaClient, LiveData } from '../services/arenaClient.js';

const spikes = { early: '前期', mid: '中期', late: '后期', balanced: '均衡' };
const traits = { compact: '轻量', flagship: '旗舰', reasoning: '推理', coder: '代码', long_context: '长上下文', moe: '混合专家', multimodal: '多模态' };
const resources = { mana: '法力', energy: '能量', none: '无消耗', fury: '怒气', ammo: '弹药', courage: '勇气', ferocity: '残暴', crimson_rush: '猩红冲刺' };
const stances = { heavy_twohand: '双手重武器', katana_side: '侧身持刀', long_rifle: '长枪弓弩', dual_agile: '灵巧双持',
  staff_orb: '法杖与法球', tower_shield: '塔盾', martial_brawler: '徒手格斗', heavy_cannon: '肩扛重炮' };
const targeting = { self: '自身', unit: '单位', point: '地面选点', direction: '方向' };
const triggers = { always: '常驻', on_attack: '普攻时', on_hit: '命中时', on_cast: '施法时', on_damage_taken: '受击时', on_takedown: '参与击杀', periodic: '周期触发' };
const primitiveIds = Object.keys(primitiveLabels) as SkillPrimitiveSpecV2['id'][];
const number = (n: number) => n.toLocaleString('en-US');
const seconds = (ticks: number) => ticks / TICK_RATE_HZ;
const subviews = { heroes: '英雄图鉴', items: '装备合成库', meta: '跨赛季梯队榜' } as const;
const heroStats = { health: '生命 HP', attackDamage: '攻击 AD', abilityPower: '法强 AP', armor: '护甲 AR',
  magicResist: '魔抗 MR', moveSpeed: '移速 MS', attackRange: '射程 RNG', attacksPerThousandTicks: '攻速 AS' };

function Pills<T extends string>({ name, values, selected, label, onChange }: {
  name: string; values: readonly T[]; selected?: T; label: (v: T) => string; onChange: (v?: T) => void;
}) {
  return <fieldset className="cx-pills"><legend>{name}</legend>
    <button aria-pressed={!selected} onClick={() => onChange()}>全部</button>
    {values.map(v => <button key={v} aria-pressed={v === selected} onClick={() => onChange(v === selected ? undefined : v)}
      className={['P17', 'P18', 'P19'].includes(v) ? 'cx-special' : ''}>{label(v)}</button>)}
  </fieldset>;
}
function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return <div className="cx-section-title"><h3>{children}</h3>{aside && <small>{aside}</small>}</div>;
}
function KeyValues({ values }: { values: object }) {
  return <dl className="cx-params">{Object.entries(values).map(([key, value]) => <div key={key}>
    <dt>{key}</dt><dd>{typeof value === 'object' ? <KeyValues values={value} /> : String(value)}</dd>
  </div>)}</dl>;
}
const controlNames: Readonly<Record<string, string | undefined>> = {
  taunt: '嘲讽', blind: '致盲', suppress: '压制', polymorph: '变形', stun: '眩晕', root: '禁锢',
  slow: '减速', silence: '沉默', knockback: '击退',
};
function Primitive({ p }: { p: SkillPrimitiveSpecV2 }) {
  const highlights: string[] = [];
  const control = 'control' in p ? p.control :
    p.id === 'P12' ? { kind: p.controlKind ?? 'root', durationTicks: p.rootTicks } :
    'effect' in p && 'durationTicks' in p.effect ? p.effect : undefined;
  if (control && controlNames[control.kind]) highlights.push(controlNames[control.kind] + ' ' + seconds(control.durationTicks) + ' 秒');
  if (p.range) highlights.push('射程 ' + p.range);
  if (p.radius) highlights.push('半径 ' + p.radius);
  if (p.id === 'P17') highlights.push((p.mode === 'heal' ? '治疗 ' : '护盾 ') + p.base + ' + ' + p.perRank + '/级');
  if (p.id === 'P18') highlights.push('攻速 +' + p.attackSpeedBps / 100 + '%', '移速 +' + p.moveSpeedBps / 100 + '%',
    '吸血 ' + p.lifestealBps / 100 + '%', '韧性 ' + p.tenacityBps / 100 + '%');
  if (p.id === 'P19') highlights.push(p.grounding ? '禁止位移' : '允许位移', '减速 ' + p.slowBps / 100 + '%',
    '脉冲 ' + seconds(p.pulseIntervalTicks) + ' s');
  if ('durationTicks' in p && p.durationTicks) highlights.push('持续 ' + seconds(p.durationTicks) + ' s');
  return <details className="cx-primitive"><summary><b>{p.id} {primitiveLabels[p.id]}</b> {highlights.join(' · ')}</summary>
    <KeyValues values={p} /></details>;
}
export function HeroDossier({ hero }: { hero: ChampionProfile }) {
  const [level, setLevel] = useState(1);
  const model = hero.prototype, passive = hero.kit.passive;
  return <article className="cx-detail" aria-label="英雄档案">
    <div className="cx-hero-banner">
      <HeroTurntable3D hero={hero} />
      <div className="cx-identity"><span className="cx-code">{hero.slug}</span><h2>{hero.name}</h2>
        <p>{hero.title}</p><div className="cx-chips"><span>{roleNames[hero.class]}</span>{hero.powerSpike && <span>{hero.powerSpike === 'balanced' ? '全期均衡' : spikes[hero.powerSpike] + '强势'}</span>}{hero.resourceType && <span>{resources[hero.resourceType]}</span>}{hero.weaponStance && <span>{stances[hero.weaponStance]}</span>}</div>
        <small>{hero.weaponId !== hero.class.toLowerCase() ? weaponName(hero.weaponId) : roleNames[hero.class]}{hero.lolPatch && ' · ' + hero.lolPatch}</small></div>
      {model && <div className="cx-model"><span className="cx-code">OPENROUTER 模型原型</span><h3>{model.displayName}</h3><code>{model.modelId}</code>
        <dl><div><dt>上下文</dt><dd>{number(model.contextLength)} tokens</dd></div>
          <div><dt>输入 → 输出</dt><dd>{model.architecture.inputModalities.join(' / ')} → {model.architecture.outputModalities.join(' / ')}</dd></div></dl>
        <div className="cx-chips">{model.traits.map(t => <span key={t}>{traits[t]}</span>)}</div></div>}
    </div>
    <div className="cx-section"><SectionTitle aside="基础面板 · 无装备">等级成长</SectionTitle>
      <label className="cx-level"><b>LV. {String(level).padStart(2, '0')}</b>
        <input type="range" aria-label="英雄等级" min="1" max="18" value={level} onChange={e => setLevel(Number(e.target.value))} /><span>18</span></label>
      <div className="cx-statgrid">{(Object.keys(heroStats) as (keyof typeof heroStats)[]).map(k => {
        const base = hero.baseStats[k], value = statAtLevel(hero, k, level), max = statAtLevel(hero, k, 18);
        const scale = k === 'moveSpeed' && hero.lolChampionKey ? 2 : 1;
        const fmt = (n: number) => k === 'attacksPerThousandTicks' ? (n * TICK_RATE_HZ / 1000).toFixed(2) + '/s' : number(n * scale);
        return <div key={k}><small>{heroStats[k]}</small><b>{fmt(value)}</b><span className="cx-bar"><i style={{ width: (max ? value / max * 100 : 0) + '%' }} /></span>
          <em>{fmt(base)} → {fmt(max)}</em></div>;
      })}</div></div>
    <div className="cx-section"><SectionTitle aside={hero.skillOrder && '加点优先级　' + hero.skillOrder.join(' → ')}>技能档案</SectionTitle>
      <div className="cx-skills"><section><div className="cx-skill-head">{hero.lolChampionKey && <Icon name={abilityArt(hero.slug, 'P')} size={28}/>}<b>P</b><h4>{passive.name}</h4><small>被动{passive.trigger && ' · ' + triggers[passive.trigger]}</small></div>
        <p>{passive.description}</p>{passive.cooldownTicks !== undefined && <div className="cx-cost">冷却 {seconds(passive.cooldownTicks)} s</div>}
        {passive.effect && (passive.effect.kind === 'primitive' ? <Primitive p={passive.effect.primitive} /> :
          <details className="cx-primitive"><summary>被动效果参数</summary><KeyValues values={passive.effect} /></details>)}</section>
      {SKILL_SLOTS.map(slot => { const skill = hero.kit[slot]; return <section key={slot}>
        <div className="cx-skill-head">{hero.lolChampionKey && <Icon name={abilityArt(hero.slug, slot)} size={28}/>}<b>{slot}</b><h4>{skill.name}</h4><small>{skill.targeting && targeting[skill.targeting]}</small></div>
        <p>{skill.description}</p><div className="cx-cost">冷却 {skill.cooldownTicksByRank.map(seconds).join(' / ')} s<br />{resources[hero.resourceType ?? 'mana']}{hero.resourceType !== 'none' && ' ' + skill.manaCostByRank.join(' / ')}</div>
        {skill.primitives.map((p, i) => <Primitive key={i} p={p} />)}</section>; })}</div>
    </div>
  </article>;
}
function HeroLibrary({ catalog, picked, choose }: { catalog: readonly ChampionProfile[]; picked?: string; choose: (id: string) => void }) {
  const [filter, setFilter] = useState<HeroFilter>({});
  const hasLanes=catalog.some(h=>lanesForChampion(h).length>0);
  const result = filterHeroes(catalog, filter), hero = result.find(h => h.slug === picked) ?? result[0];
  const change = (patch: HeroFilter) => setFilter(old => ({ ...old, ...patch }));
  return <div className="cx-columns"><aside className="cx-index">
    <div className="cx-controls"><SectionTitle aside={result.length + ' / ' + catalog.length}>英雄检索</SectionTitle>
      <input type="search" className="cx-search" aria-label="搜索英雄" placeholder="搜索英雄、称号或模型 ID" value={filter.query ?? ''} onChange={e => change({ query: e.target.value })} />
      <Pills name="职业" values={ChampionClassSchema.options} selected={filter.role} label={v => roleNames[v] + ' ' + v} onChange={role => change({ role })} />
      {hasLanes && <Pills name="分路" values={championLanes} selected={filter.lane} label={l=>laneNames[l]} onChange={lane=>change({lane})}/>}
      <Pills name="强势期" values={PowerSpikeSchema.options} selected={filter.spike} label={v => spikes[v]} onChange={spike => change({ spike })} />
      <Pills name="物理算子" values={hasLanes ? primitiveIds : primitiveIds.filter(p=>p<='P19')} selected={filter.primitive} label={v => ['P17','P18','P19'].includes(v) ? v + ' ' + primitiveLabels[v] : v} onChange={primitive => change({ primitive })} />
    </div>
    <div className="cx-roster">{result.map(h => <button key={h.slug} aria-pressed={h === hero} onClick={() => choose(h.slug)}>
      <span className="cx-tile"><WeaponArt id={h.weaponId} /></span><span><b>{h.name}</b><small>{h.title}</small></span><em>{roleNames[h.class]}</em></button>)}</div>
    </aside>{hero ? <HeroDossier hero={hero} /> : <div className="cx-empty">没有符合条件的英雄。<button onClick={() => setFilter({})}>清除筛选</button></div>}</div>;
}

const tierNames = { basic: '基础散件', intermediate: '进阶散件', boots: '鞋子', finished: '成装' };
const itemStats: Record<keyof ItemStats, string> = {
  health: '生命值', mana: '法力值', attackDamage: '攻击力', abilityPower: '法术强度', armor: '护甲', magicResist: '魔抗',
  attackSpeedBps: '攻速', critChanceBps: '暴击率', lifeStealBps: '生命偷取', moveSpeed: '移速', moveSpeedBps: '移速加成',
  abilityHaste: '技能急速', armorPen: '固定物穿', magicPen: '固定法穿', armorPenBps: '护甲穿透', magicPenBps: '魔法穿透',
  healShieldPowerBps: '治疗与护盾强度', healthRegen: '生命回复', healthRegenBps: '基础生命回复', manaRegen: '法力回复',
};
const itemTags = {
  攻击: (i: ItemSpec) => i.stats.attackDamage,
  法强: (i: ItemSpec) => i.stats.abilityPower,
  攻速暴击: (i: ItemSpec) => i.stats.attackSpeedBps || i.stats.critChanceBps,
  坦克双抗: (i: ItemSpec) => i.stats.armor || i.stats.magicResist || i.stats.health,
  辅助功能: (i: ItemSpec) => i.stats.healShieldPowerBps || i.stats.abilityHaste || i.stats.mana || i.stats.moveSpeed || i.active,
  重伤与穿透: (i: ItemSpec) => i.stats.armorPen || i.stats.magicPen || i.stats.armorPenBps || i.stats.magicPenBps || i.uniquePassives.includes('grievous_wounds'),
};
const passiveDescriptions: Record<UniquePassive, string> = {
  grievous_wounds: '重伤使敌方英雄受到的治疗降低 40%。', lifeline: '生命值将低于 30% 时触发救主护盾或急救效果。',
  spellblade: '施法后强化下一次普攻，按装备流派造成额外物理或魔法咒刃伤害。', crit_amp: '暴击伤害倍率大幅提升。',
  last_whisper: '按面板百分比忽略目标护甲。', void_pen: '按面板百分比忽略目标魔抗。',
  mist_edge: '普攻附加目标当前生命值 8% 的伤害。', energized_range: '停止普攻 5 秒后，下一次普攻射程增加 150。',
  spectral_waltz: '普攻命中英雄后获得短暂移速加成。', revive: '受到致命伤害后触发凝滞复活。',
  echo: '技能命中时对附近敌人造成溅射伤害。', spell_amp: '总法术强度按百分比大幅放大。',
  burn: '技能命中英雄后按目标最大生命值造成持续灼烧。', spell_shield: '周期性抵挡一次敌方技能。',
  ultimate_refund: '参与击杀后缩短终极技能的剩余冷却。', slow_on_hit: '技能命中时附加减速。',
  armor_shred: '物理伤害施加可叠加的百分比护甲削减。', damage_deferral: '将部分承受的非真实伤害延后流血结算，参与击杀清零流血债。',
  immolate: '对周围敌人持续造成魔法灼烧伤害。', thorns: '遭受普攻时向攻击者反弹魔法伤害并挂重伤。',
  magic_absorption: '承受魔法伤害时叠加额外魔抗。', crit_guard: '受到的普攻暴击伤害降低 25%。',
  inspire: '治疗或护盾使友方目标获得攻速加成。', attack_guard: '受到的英雄/小兵普攻伤害降低 10%。',
  tenacity: '受控制的时间缩短 30%。', overheal: '溢出治疗转为护盾。',
  focus_minion: '普攻对小兵额外造成 5 点物理伤害。', drain_mana: '击杀小兵回复 4 点法力值（无蓝条英雄回复 4 点生命）。',
  enduring_focus: '受到敌方英雄伤害后 8 秒内按已损生命持续回复生命值。', enlighten: '升级时回复 20% 最大法力值。',
  slow_resist: '减速效果的抗性提高 25%。', glory_stacks: '参与击杀叠加荣耀层数提供法强（上限 10 层），阵亡失去 5 层。',
  glory_stacks_maj: '参与击杀叠加荣耀层数提供法强（上限 25 层），达到 10 层额外获得 10% 移速。',
  mana_charge: '施放技能叠加额外最大法力值（上限 360）。', reap: '普攻回复 3 点生命，补刀额外获得金币并在满 100 刀时结算 350 金。',
  cleave: '普攻对目标周围 350 码内敌人造成物理顺劈溅射。', magic_lifeline: '承受魔法伤害跌破 30% 生命时触发魔法护盾与全能吸血。',
  eternity: '承受英雄伤害回复法力值，消耗法力值回复生命值。', icathian_bite: '普攻附加 15 + 15% 法强的额外魔法伤害。',
  void_corruption: '额外生命转化为法强，与英雄交战持续提升伤害并在满层获得全能吸血。',
  cinderbloom: '对生命低于 40% 的目标，魔法和真实伤害暴击增伤 20%。', awe_ap: '额外法力值的 2% 转化为法术强度。',
  timeless: '每经过 1 分钟叠加一层生命、法力与法强（最高 10 层）。', spelldance: '技能命中敌方英雄后获得 4 秒 +12% 移速。',
  hypershot: '远距离技能命中或控制敌方英雄使其 6 秒内受到的伤害提高 10%。',
  baleful_blaze: '技能灼烧敌人，且每名燃烧中的敌方英雄为你提供 +4% 法强。',
  scorn_hatefog: '提供 20 终极技能急速，大招命中灼烧并削减 10 点魔抗。',
  squall: '2.5 秒内打掉目标 25% 最大生命值时触发延迟落雷与移速爆发。',
  life_from_death: '参与击杀在目标位置释放范围治疗新星。', vile_decay: '魔法伤害叠加削减目标魔抗，最高 4 层共 30%。',
  omnivamp_item: '所有造成的伤害提供 10% 全能吸血。', bring_it_down: '每第 3 次普攻附带按目标已损生命增伤的额外物理伤害。',
  death_and_taxes: '对生命低于 5% 的敌方英雄造成伤害直接斩杀并额外获得 25 金币。',
  essence_drain: '普攻命中回复法力值。', seething_strike: '普攻附带魔法特效并叠加攻速，满层每第 3 击双倍触发攻击特效。',
  winds_fury: '远程普攻额外向目标附近最多 2 名敌人发射分裂箭。', electrospark: '充能后 3 次普攻连锁电击附近敌人，参与击杀重置冷却。',
  transcendence_cd: '普攻缩短基础技能 Q/W/E 剩余冷却 15%。',
  practice_makes_lethal: '普攻永久叠加暴击率至 25%，攻击英雄触发短暂高额攻速爆发。',
  juxtaposition: '普攻附带魔法特效并交替叠加光明双抗与黑暗双穿（各最高 3 层）。',
  fray: '普攻按等级附加 15–80 点魔法伤害。', awe_ad: '最大法力值的 2% 转化为攻击力。',
  shock: '普攻与技能命中英雄附带基于最大法力值的额外物理伤害。',
  bolt_energized: '充能普攻附带 100 魔法伤害并获得 45% 移速爆发。',
  night_vigil: '提供 25 终极技能急速，开大后 3 次普攻获得 +50% 攻速与必暴/真伤强化。',
  magnification: '普攻按射击距离最高增伤 10%，参与击杀后 6 秒内射程 +100。',
  titanic_cleave: '普攻附带最大生命值百分比物理伤害及范围溅射。', temper: '造成物理伤害提供 2 秒 +20 移速。',
  lightshield_strike: '对每名敌方英雄的首次普攻必暴并回复生命（单目标 8 秒冷却）。',
  focused_will: '提供 15 基础技能急速，技能命中叠加最高 +12% 技能增伤。',
  skipper: '每第 5 次普攻造成高额额外物理伤害，对防御塔大幅加倍。',
  ever_rising_moon: '2 秒内命中同一英雄两次造成百分比最大生命伤害并获得护盾。',
  hexcharged_overdrive: '提供 30 终极技能急速，开大后获得 8 秒攻速与移速爆发。',
  tyranny_retribution: '额外生命转化为攻击力，并随已损生命进一步放大攻击力。',
  famine_feast: '每 25 额外攻击力转化为 5 技能急速，常驻 10% 全能吸血且参与击杀后大幅提升。',
  eminence: '参与击杀永久叠加雕像层数，并在 90 秒内获得高额攻击力加成。',
  preparation: '脱战 8 秒后获得额外穿甲并持续至进战后 3 秒；参与击杀获得移速爆发。',
  firmament: '充能普攻附加 100 物理伤害并施加重度减速。',
  shield_reaver: '命中敌方英雄立即削减其当前与后续获得的护盾（近战 50% / 远程 35%）。',
  blackout: '显形周围 450 码内敌方隐形守卫并对守卫造成 3 倍伤害。',
  sabotage_shaped_charge: '技能对英雄附带额外真实伤害，参与击杀后强化下一次对塔/史诗怪重击。',
  colossal_consumption: '靠近敌方英雄充能 3 秒后重击造成基于最大生命的额外伤害并永久增长最大生命值。',
  winters_caress: '光环降低周围 700 码内敌方英雄 20% 攻击速度。',
  boundless_vitality: '自身受到的所有治疗与护盾效果提高 25%。',
  magebane: '12 秒未承受魔法伤害后获得 15% 最大生命值的纯魔法护盾。',
  voidborn_resilience: '与英雄交战 5 秒后额外护甲与魔抗提高 30%。',
  anguish: '交战每 4 秒对周围敌方英雄造成魔法伤害并双倍治疗自身。',
  desolate: '击杀非英雄单位时引发 350 码魔法爆炸。',
  shipwrecker: '移动积攒动量提升移速，满层下次普攻消耗动量造成额外物理伤害。',
  warmogs_heart: '额外生命满 1500 时增加 10% 额外生命，脱战 6 秒后每秒回复 5% 最大生命。',
  unmake: '周围 700 码内敌方英雄承受的魔法伤害提高 12%。',
  awe_hp: '额外法力值的 15% 转化为最大生命值。',
  everlasting: '定身或减速敌方英雄时获得基于当前法力值的护盾。',
  starlit_grace: '治疗或护盾队友时向附近另一名残血队友连锁弹射。',
  rapids: '治疗或护盾队友时使自身与队友获得 6 秒 +45 法强。',
  coordinated_fire: '控制或减速敌方英雄留下印记，队友打爆造成百分比当前生命魔伤并加速。',
  soul_siphon: '攻击英雄积攒灵魂碎片，治疗或护盾队友时消耗碎片额外治疗并反击敌人。',
  first_light: '按装备法力回复提供额外法强与治疗护盾强度。',
  sacrifice_vow: '替附近友军核心分摊 12% 伤害，并吸取其对英雄伤害的 10% 治疗自身。',
  frostfire_tempest: '施放终极技能在周围掀起 5 秒冰火风暴持续造伤并减速。',
  lead_the_way: '为附近队友提供 15% 移速光环，充能普攻减速目标 50%。',
  fanfare: '控制或减速敌方英雄后为自身与 900 码内友军提供移速与 25% 攻速光环。',
  crescendo_heal: '交战期间每秒自动治疗 850 码内生命比例最低的队友。',
  support_quest: '每 20 秒充能 1 层（上限 3 层）：附近有友军时攻击敌方英雄/防御塔获得赏金，或处决低血小兵并与最近友军共享 100% 补刀金币；满 400g/800g 自动升级为符文罗盘/异界赏金并解锁眼石。',
};
function describeActive(active: NonNullable<ItemSpec['active']>) {
  switch (active.kind) {
    case 'zhonya_stasis': return '进入凝滞 ' + seconds(active.durationTicks) + ' 秒。';
    case 'redemption_heal': return '在射程 ' + active.range + ' 内指定位置，' + seconds(active.delayTicks) + ' 秒后治疗半径 ' + active.radius + ' 内的队友 ' + active.heal + ' 点。';
    case 'locket_shield': return '为半径 ' + active.radius + ' 内的友军提供 ' + active.shield + ' 点护盾，持续 ' + seconds(active.durationTicks) + ' 秒。';
    case 'ghostblade_haste': return '移动速度提高 ' + active.moveSpeedBps / 100 + '%，持续 ' + seconds(active.durationTicks) + ' 秒。';
    case 'gargoyle_fortify': return '获得 ' + active.shield + ' + ' + active.bonusHealthShieldBps / 100 + '% 额外生命值的护盾，持续 ' + seconds(active.durationTicks) + ' 秒。';
    case 'rocketbelt_dash': return '向前突进 ' + active.dashDistance + ' 码并对周围敌人造成 ' + active.damage + ' + ' + active.abilityPowerBps / 100 + '% 法强的魔法伤害。';
    case 'gunblade_bolt': return '对 ' + active.range + ' 码内敌方英雄造成 ' + active.damage + ' + ' + active.abilityPowerBps / 100 + '% 法强魔伤并减速 ' + active.slowBps / 100 + '%。';
    case 'actualizer_overdrive': return '持续 ' + seconds(active.durationTicks) + ' 秒：技能增伤 ' + active.damageAmpBps / 100 + '%、额外技能急速 +' + active.bonusAbilityHaste + '，蓝耗提升至 ' + active.manaCostBps / 100 + '%。';
    case 'ravenous_crescent': return '对半径 ' + active.radius + ' 内敌人挥砍造成 ' + active.attackDamageBps / 100 + '% 攻击力物理伤害并触发吸血。';
    case 'titanic_crescent': return '对半径 ' + active.radius + ' 内敌人造成 ' + active.damage + ' + ' + active.maxHealthBps / 100 + '% 最大生命值的物理冲击。';
    case 'breaking_shockwave': return '对半径 ' + active.radius + ' 内敌人造成 ' + active.attackDamageBps / 100 + '% 攻击力伤害并减速 ' + active.slowBps / 100 + '%。';
    case 'heretical_cleave': return '对半径 ' + active.radius + ' 内敌人造成 ' + active.attackDamageBps / 100 + '% 攻击力伤害（半血以下提升至 ' + active.executeAttackDamageBps / 100 + '%）。';
    case 'shurelya_rush': return '为半径 ' + active.radius + ' 内友军提供 ' + active.moveSpeedBps / 100 + '% 移速加成，持续 ' + seconds(active.durationTicks) + ' 秒。';
    case 'mikael_purify': return '净化 ' + active.range + ' 码内队友的控制效果并回复 ' + active.healBase + ' + ' + active.healPerLevel + '/级 生命值。';
    case 'consume_health_potion': return '饮用后消耗，在 ' + seconds(active.durationTicks) + ' 秒内共回复 ' + active.heal + ' 点生命值。';
    case 'consume_refillable_potion': return '每次消耗 1 层，在 ' + seconds(active.durationTicks) + ' 秒内共回复 ' + active.heal + ' 点生命值。最多 2 层，回到泉水补满。';
    case 'consume_elixir': {
      const effect = {
        elixir_of_iron: '获得 300 点最大生命值与 25% 韧性。移动时为 450 码内的队友提高 10% 移速。',
        elixir_of_sorcery: '获得 50 点法术强度。法力英雄每秒回复 15 点法力。对英雄或防御塔造成伤害时附加 25 点真实伤害，冷却 5 秒。',
        elixir_of_wrath: '获得 30 点攻击力。对英雄造成物理伤害时，按实际伤害的 12% 回复生命值。',
      }[active.elixir];
      return '9 级起可购买，六格装备已满时也可直接购买。购买即饮，持续 ' + seconds(active.durationTicks) + ' 秒，替换当前合剂。' + effect;
    }
    case 'place_control_ward': return '在 ' + active.range + ' 码内放置永久显形的控制守卫（上限 1 颗），显形并禁用周围敌方隐形守卫。敌方需普攻 4 次拆除，幽影阔剑每次普攻削减 3 格。';
    case 'place_sightstone_ward': return '消耗 1 层眼石充能，在 ' + active.range + ' 码内放置隐形侦查守卫（回泉水自动补满，符文罗盘 3 层 / 异界赏金 4 层）。';
    case 'qss_cleanse': return '立即解除自身所有控制效果（包括召唤师净化无法解除的压制状态）。';
  }
}
const prices = new Map(ITEM_IDS.map(id => resolveItemSpec(id, true)).filter(i => i.tier === 'basic' && Object.keys(i.stats).length === 1).map(i => {
  const [key, amount] = Object.entries(i.stats)[0]!;
  return [key, i.gold / amount];
}));
function RecipeBranch({ id, count = 1, root = false, jump }: { id: ItemId; count?: number; root?: boolean; jump: (id: ItemId) => void }) {
  const item = resolveItemSpec(id, true), recipe = recipeFor(id, LOL_S16_ITEM_IDS, true), parts = new Map<ItemId, number>();
  for (const part of recipe.buildsFrom) parts.set(part.id, (parts.get(part.id) ?? 0) + 1);
  const contents = <><Icon name={itemArt(id)} size={root ? 38 : 25} /><span><b>{item.name}{count > 1 && ' ×' + count}</b>
    <small>{number(item.gold)} G{parts.size > 0 && ' · 合成费 ' + number(recipe.combineFee) + ' G'}</small></span></>;
  return <li>{root ? <div className="cx-recipe-node root">{contents}</div> : <button className="cx-recipe-node" onClick={() => jump(id)}>{contents}</button>}
    {!!parts.size && <ul>{Array.from(parts, ([part, qty]) => <RecipeBranch id={part} count={qty} jump={jump} key={part} />)}</ul>}</li>;
}
function ItemLibrary() {
  const [tier, setTier] = useState<'散件' | '鞋子' | '成装'>(), [tag, setTag] = useState<keyof typeof itemTags>(),
    [selected, setSelected] = useState<ItemId>('infinity_edge');
  const items = LOL_S16_ITEM_IDS.map(id => resolveItemSpec(id, true)).filter(i => {
    const boots = i.tier === 'boots' || i.id === 'boots';
    return (!tier || tier === (boots ? '鞋子' : i.tier === 'finished' ? '成装' : '散件')) && (!tag || itemTags[tag](i));
  });
  const item = items.find(i => i.id === selected) ?? items[0];
  const jump = (id: ItemId) => {
    if (!items.some(i => i.id === id)) { setTier(undefined); setTag(undefined); }
    setSelected(id);
  };
  const stats = Object.entries(item?.stats ?? {}) as [keyof ItemStats, number][];
  const value = stats.reduce((sum, [stat, points]) => sum + points * (prices.get(stat) ?? 0), 0);
  return <div className="cx-columns"><aside className="cx-index"><div className="cx-controls">
    <SectionTitle aside={items.length + ' / ' + LOL_S16_ITEM_IDS.length}>装备检索</SectionTitle>
    <Pills name="品阶" values={['散件','鞋子','成装'] as const} selected={tier} label={v => v} onChange={setTier} />
    <Pills name="属性标签" values={Object.keys(itemTags) as (keyof typeof itemTags)[]} selected={tag} label={v => v} onChange={setTag} />
    </div><div className="cx-roster">{items.map(i => <button key={i.id} aria-pressed={i === item} onClick={() => setSelected(i.id)}>
      <span className="cx-tile"><Icon name={itemArt(i.id)} size={35} /></span><span><b>{i.name}</b><small>{tierNames[i.tier]}</small></span>
      <em>{number(i.gold)} G</em></button>)}</div></aside>
    {item ? <article className="cx-detail" key={item.id}><div className="cx-item-banner"><div className="cx-item-emblem"><Icon name={itemArt(item.id)} size={90} /></div>
      <div className="cx-identity"><span className="cx-code">{item.id}</span><h2>{item.name}</h2><p>{tierNames[item.tier]}</p></div>
      <div className="cx-price"><small>商店售价</small><b>{number(item.gold)} <em>G</em></b></div></div>
      <div className="cx-section"><SectionTitle>装备属性</SectionTitle><div className="cx-item-stats">{stats.map(([k,v]) => <div key={k}>
        <small>{itemStats[k]}</small><b>+{k.endsWith('Bps') ? v / 100 + '%' : k === 'moveSpeed' ? v * 2 : v}</b></div>)}</div>
        <p className="cx-note">{value > 0
          ? `按基础散件单价估值 ${number(Math.round(value))} G，占售价 ${(100 * value / item.gold).toFixed(1)}%。仅计有基础散件定价的属性，特效另计。`
          : stats.length ? '这些属性没有可比的基础散件单价。' : '功能道具，效果详见下方说明。'}</p>
      </div><div className="cx-section"><SectionTitle aside="BUILDS FROM">合成路径</SectionTitle>
        <ul className="cx-recipe"><RecipeBranch id={item.id} root jump={jump} /></ul>
        <SectionTitle aside="BUILDS INTO">可合成大件</SectionTitle>
        <div className="cx-parents">{recipeFor(item.id, LOL_S16_ITEM_IDS, true).buildsInto.length ? recipeFor(item.id, LOL_S16_ITEM_IDS, true).buildsInto.map(id => <button key={id} onClick={() => jump(id)}>
          <Icon name={itemArt(id)} size={22} />{resolveItemSpec(id, true).name} →</button>) : <small>已到合成终点</small>}</div>
      </div><div className="cx-section"><SectionTitle>唯一特效</SectionTitle>
        {item.uniquePassives.map(p => <div className="cx-effect" key={p}><b>被动</b><p>{passiveDescriptions[p]}</p></div>)}
        {item.active && <div className="cx-effect"><b>{item.active.kind === 'consume_elixir' ? '购买生效' : '主动'}</b><p>{describeActive(item.active)}
          {item.active.kind !== 'consume_elixir' && ` 冷却 ${seconds(item.active.cooldownTicks)} 秒。`}</p></div>}
        {!item.active && !item.uniquePassives.length && <p className="cx-note">仅提供面板属性。</p>}
      </div></article> : <div className="cx-empty">没有符合条件的装备。<button onClick={() => { setTier(undefined); setTag(undefined); }}>清除筛选</button></div>}
  </div>;
}

const metricNames = { presence: 'BP 出现率', winrate: '胜率', picks: '选取', bans: '禁用' };
const pct = (n: number | null) => n === null ? '—' : n.toFixed(1) + '%';
function MetaBoard({ live, client, catalog, inspect }: { live?: LiveData; client?: ArenaClient; catalog: readonly ChampionProfile[]; inspect: (slug: string) => void }) {
  const [metric, setMetric] = useState<SortMetric>('presence');
  const [history, setHistory] = useState<Awaited<ReturnType<typeof loadMetaHistory>>>(), [error, setError] = useState('');
  useEffect(() => {
    setHistory(undefined); setError('');
    if (!live || !client) return;
    const cancel = new AbortController();
    void loadMetaHistory(client, live, cancel.signal).then(result => {
      if (!cancel.signal.aborted) setHistory(result);
    }).catch(e => { if (!cancel.signal.aborted) setError(e instanceof Error ? e.message : '赛事统计读取失败'); });
    return () => cancel.abort();
  }, [live, client]);
  const data = live ? history : offlineMeta;
  const heroes = useMemo(() => new Map(catalog.map(h => [h.slug, h])), [catalog]);
  if (!data) return <div className="cx-empty" role="status">{error || '正在汇总历届赛事档案与击杀记录…'}</div>;
  function sortable(key: SortMetric) {
    return <th aria-sort={metric === key ? 'descending' : 'none'}><button onClick={() => setMetric(key)}>
      {metricNames[key]} <span>{metric === key ? '↓' : '↕'}</span></button></th>;
  }
  return <section className="cx-meta"><div className="cx-meta-head"><div><span className="cx-code">{live ? '本地服务 · 全部赛季' : '离线存档 · WORLDS S1'}</span>
    <h2>跨赛季英雄梯队榜</h2></div><dl>{[[data.games,'归档对局'],[data.draftGames,'完整征召'],[data.replayGames,'KDA 回放']].map(([n,title]) =>
      <div key={title}><dt>{title}</dt><dd>{n}</dd></div>)}</dl></div>
    <p className="cx-note">选取与胜率统计全部归档对局。禁用与 BP 出现率取自完整征召，KDA 取自有击杀记录的回放。</p>
    {!!(live && history?.missing.length) && <p role="status">有 {history?.missing.length} 份档案读取失败，榜单仅显示已读取样本。</p>}
    <div className="cx-table-scroll"><table><thead><tr><th>#</th><th>英雄</th>{sortable('presence')}{sortable('picks')}{sortable('bans')}<th>胜 / 负</th>{sortable('winrate')}<th>K / D / A</th><th>KDA</th></tr></thead>
      <tbody>{sortMeta(data.rows, metric).map((r, i) => { const h = heroes.get(r.hero); return <tr key={r.hero}><td>{String(i + 1).padStart(2, '0')}</td>
        <td>{h ? <button className="cx-table-hero" onClick={() => inspect(r.hero)}><WeaponArt id={h.weaponId} /><b>{h.name}</b><small>{roleNames[h.class]}</small></button> : r.hero}</td>
        <td><div className="cx-presence"><span>{pct(r.presence)}</span><i style={{ width: (r.presence ?? 0) + '%' }} /></div></td>
        <td>{r.picks}</td><td>{r.bans}</td><td>{r.wins} / {r.losses}</td><td>{pct(r.winrate)}</td><td>{r.kdaGames ? [r.kills,r.deaths,r.assists].join(' / ') : '—'}</td><td>{r.kda?.toFixed(2) ?? '—'}</td>
      </tr>; })}</tbody></table></div></section>;
}

export function CodexEncyclopediaView({ live, client }: { live?: LiveData; client?: ArenaClient }) {
  const [tab, setTab] = useState<keyof typeof subviews>('heroes'), [picked, choose] = useState<string>();
  const catalog = useMemo(() => {
    const current = live ? seasonPool(live.catalog) : S16_CATALOG;
    const archived = live?.catalog ?? offlineHeroes;
    return picked && !current.some(h => h.slug === picked) && archived.some(h => h.slug === picked) ? archived : current;
  }, [live, picked]);
  return <main className="codex"><header className="cx-heading"><div><span className="cx-code">RIFT ARENA / CODEX</span><h1>英雄与装备百科</h1></div>
    <nav aria-label="百科栏目">{(Object.keys(subviews) as (keyof typeof subviews)[]).map(key => <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
      {subviews[key]}{key !== 'meta' && <small>{key === 'heroes' ? catalog.length : LOL_S16_ITEM_IDS.length}</small>}</button>)}</nav></header>
    {tab === 'heroes' ? <HeroLibrary catalog={catalog} picked={picked} choose={choose} /> : tab === 'items' ? <ItemLibrary />
      : <MetaBoard live={live} client={client} catalog={live?.catalog ?? offlineHeroes} inspect={id => { choose(id); setTab('heroes'); }} />}
  </main>;
}
