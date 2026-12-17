import { getWeaponIconSpec } from '@arena/voxkit';
import { useMemo } from 'react';
import { weaponName, weaponTiles } from '../data/weapon-icons.js';
export { weaponName } from '../data/weapon-icons.js';
import { KEYSTONE_CATALOG, normalizeLegacyKeystone, type Expression, type FamilyId, type ItemId, type KeystoneId, type KeystoneSpec, type KeystoneTree } from '@arena/protocol';

const iconFallbacks: Readonly<Record<string, string | undefined>> = { obj_voidgrubs: 'obj_herald' };
export const img = (name: string) =>
  name.startsWith('items/') || name.startsWith('abilities/')
    ? '/assets/' + name + '.png'
    : '/assets/icons/' + (iconFallbacks[name] ?? name) + '.png';
/** Current keystone id for raw replay/draft data, mapping removed ids (phase_rush -> stormraiders_surge); undefined when unknown. */
export function currentKeystone(id: unknown): KeystoneId | undefined {
  const normalized = normalizeLegacyKeystone(id);
  return typeof normalized === 'string' && Object.hasOwn(KEYSTONE_CATALOG, normalized) ? normalized as KeystoneId : undefined;
}
export function keystoneSpec(id: unknown): KeystoneSpec | undefined {
  const key = currentKeystone(id);
  return key && KEYSTONE_CATALOG[key];
}
export const runeTreeNames: Readonly<Record<KeystoneTree, string>> = {
  precision: '精密', domination: '主宰', sorcery: '巫术', resolve: '坚决', inspiration: '启迪',
};
export function KeystoneBadge({ id, secondaryTree }: { id: KeystoneId; secondaryTree?: KeystoneTree | undefined }) {
  const spec = keystoneSpec(id);
  if (!spec) return null;
  const { nameZh, summary } = spec;
  const badge = <small className="keystone-badge" title={nameZh + ' · ' + summary}>{nameZh}</small>;
  if (!secondaryTree) return badge;
  return <>{badge}<small className="keystone-badge rune-secondary" title={'副系 · ' + runeTreeNames[secondaryTree]}>{runeTreeNames[secondaryTree]}</small></>;
}
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const label = name.startsWith('spell_') ? spellNames[name.slice(6)] : name === 'obj_voidgrubs' ? '虚空巢虫' : undefined;
  return (
    <img
      className="icon"
      src={img(name)}
      width={size}
      height={size}
      alt={label ?? ''}
      aria-label={label}
      draggable={false}
    />
  );
}
export function Portrait({
  family,
  expression = 'normal',
  className = '',
}: {
  family: FamilyId;
  expression?: Expression;
  className?: string;
}) {
  return (
    <img
      className={'portrait ' + className}
      src={'/assets/portraits/' + family + '/' + expression + '.png'}
      alt={family + ' · ' + expression}
      draggable={false}
    />
  );
}
export function WeaponCrest({ id }: { id: string }) {
  const icon = useMemo(() => {
    const { pattern,palette,name }=getWeaponIconSpec(id), rows=pattern.split('/');
    const colors: Record<string,number>={ s:palette.shadow,m:palette.metal,h:palette.edge,e:palette.energy,g:palette.gilding,w:palette.leather,'@':palette.gilding };
    const paths=new Map<string,string>();
    rows.forEach((row,y)=>[...row].forEach((ink,x)=>{
      if (colors[ink]!==undefined) paths.set(ink,(paths.get(ink) ?? '')+`M${x} ${y}h1v1h-1z`);
    }));
    const width=Math.max(...rows.map(r=>r.length)), size=Math.max(width,rows.length);
    return { name,box:[(width-size)/2-1,(rows.length-size)/2-1,size+2,size+2].join(' '),
      paths:[...paths].map(([k,d])=>({key:k,color:'#'+colors[k]!.toString(16).padStart(6,'0'),d})) };
  },[id]);
  return <span className="weapon-crest" data-weapon={id} title={weaponName(id)}><svg viewBox={icon.box} role="img" aria-label={icon.name}>
    {icon.paths.map(({key,color,d})=><path key={key} fill={color} d={d}/>)}
  </svg></span>;
}
export function WeaponArt({ id }: { id: string }) {
  const tile = weaponTiles.get(id);
  return !tile ? (
    <WeaponCrest id={id}/>
  ) : (
    <span
      className="weapon-art"
      role="img"
      aria-label={weaponName(id)}
      style={{ backgroundImage: 'url(' + tile.url + ')', backgroundPosition: tile.position }}
    />
  );
}

export function itemArt(id: ItemId) {
  return 'items/' + id;
}
export function abilityArt(slug: string, slot: 'P' | 'Q' | 'W' | 'E' | 'R') {
  return 'abilities/' + slug + '_' + slot;
}
export const spellNames: Record<string, string> = {
  flash: '闪现',
  ghost: '疾跑',
  smite: '惩戒',
  cleanse: '净化',
  ignite: '引燃',
  teleport: '传送',
  exhaust: '虚弱',
  heal: '治疗',
  barrier: '屏障',
};
export const marks = {
  first_blood: '第一滴血',
  solo_kill: '单点击杀',
  multi_kill: '连续击杀',
  teamfight: '河道团战',
  ace: '团灭',
  tower: '防御塔告破',
  dragon: '巨龙争夺',
  baron: '史诗讨伐',
  steal: '史诗目标抢夺',
  contract: '金线合击',
};
export const markGlyph = {
  first_blood: '✦',
  solo_kill: '◆',
  multi_kill: '✦',
  teamfight: '✧',
  ace: '★',
  tower: '▴',
  dragon: '◇',
  baron: '⬟',
  steal: '✦',
  contract: '⌁',
};
