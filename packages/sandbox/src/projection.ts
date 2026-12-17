import { CompanionStateSchema, EnemyScoreboardEntrySchema, LastSeenRecordSchema, PlayerObservationSchema, SkillStatesSchema, MapPointSchema, MinionStateSchema, MonsterCampStateSchema, SelfHeroStateSchema,
  StructureStateSchema, VisibleEnemyStateSchema, WardStateSchema } from '@arena/protocol';

type FieldSpec = { type: string; unwrap?: () => FieldSpec };
function scalarProjector(spec: FieldSpec): string {
  let cur = spec;
  let nullable = false;
  if (cur.type === 'optional' && cur.unwrap) cur = cur.unwrap();
  if (cur.type === 'nullable' && cur.unwrap) { nullable = true; cur = cur.unwrap(); }
  if (!nullable) {
    if (cur.type === 'number') return 'numeric';
    if (cur.type === 'string' || cur.type === 'enum' || cur.type === 'literal') return 'textual';
    if (cur.type === 'boolean') return 'primitive';
    return 'project';
  }
  if (['number', 'string', 'enum', 'literal', 'boolean'].includes(cur.type)) return 'primitive';
  return 'project';
}

// These field lists come from the authoritative wire shapes. Emit fixed-shape local
// records so repeated reads of visible units use V8's ordinary property loads without
// per-optional-field spread allocations.
function record(name: string, schema: {shape: Record<string, FieldSpec>}, fields: Record<string,string> = {}) {
  const required: string[] = [];
  const optional: string[] = [];
  for (const [key, spec] of Object.entries(schema.shape)) {
    const prop = JSON.stringify(key);
    const fn = fields[key] ?? scalarProjector(spec);
    if (spec.type === 'optional') {
      optional.push(`v=r[${prop}];if(v!==undefined)o[${prop}]=${fn}(v);else if(own(r,${prop}))o[${prop}]=undefined;`);
    } else {
      required.push(`${prop}:${fn}(r[${prop}])`);
    }
  }
  if (!optional.length) return `function ${name}(r){return protect({${required.join(',')}})}`;
  return `function ${name}(r){let v;const o={${required.join(',')}};${optional.join('')}return protect(o)}`;
}
const position = {position:'point'}, moving = {...position, velocity:'point'};
const champion = {...moving, marks:'dictionary', stacks:'dictionary', buffs:'buffList'};
const sense = PlayerObservationSchema.shape.sense;
export const observationRecords = [
  record('point',MapPointSchema),
  record('skill',SkillStatesSchema.shape.Q),
  record('skills',SkillStatesSchema,{Q:'skill',W:'skill',E:'skill',R:'skill'}),
  record('summoner',SelfHeroStateSchema.shape.summoners.def.items[0]),
  record('buff',SelfHeroStateSchema.shape.buffs.unwrap().element),
  record('hero',SelfHeroStateSchema,{...champion,stats:'stable',inventory:'stable',skills:'skills',summoners:'spells'}),
  record('minion',MinionStateSchema,moving),record('enemy',VisibleEnemyStateSchema,champion),
  record('monster',MonsterCampStateSchema,position),record('ward',WardStateSchema,position),
  record('companion',CompanionStateSchema,position),
  record('scoreboardEntry',EnemyScoreboardEntrySchema,{lastKnownInventory:'primitiveList'}),
  record('lastSeen',LastSeenRecordSchema,position),
  record('voidgrubs',sense.shape.voidgrubs.unwrap()),
  record('objectiveBounties',sense.shape.objectiveBounties.unwrap()),
  ...StructureStateSchema.options.map(spec=>record(spec.shape.kind.value+'View',spec,position)),
  ...['hero','minion','structure','monster','ward','enemy','companion','scoreboardEntry','buff'].map(name =>
    `function ${name}List(rows){const len=rows.length;if(!len)return emptyArray;const result=[];for(let i=0;i<len;i++)result[i]=${name}(rows[i]);return protect(result);}`),
  `function primitiveList(rows){const len=rows.length;if(!len)return emptyArray;const result=[];for(let i=0;i<len;i++)result[i]=primitive(rows[i]);return protect(result);}`,
  `function lastSeenMap(raw){let local;for(const k in raw){if(!own(raw,k))continue;(local??={})[k]=lastSeen(raw[k]);}return local?protect(local):emptyObject;}`,
  record('sense', sense, {
    voidgrubs:'voidgrubs', objectiveBounties:'objectiveBounties',
    riftZones:'stable', minions:'minionList', structures:'structureList', monsters:'monsterList',
    wards:'wardList', visibleEnemies:'enemyList', companions:'companionList',
    enemyScoreboard:'scoreboardEntryList', lastSeenEnemies:'lastSeenMap',
    public:'stable', intel:'stable',
  }),
].join('\n');
