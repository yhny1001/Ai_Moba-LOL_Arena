import type { FamilyId } from '@arena/protocol';
import { Color } from 'three';
import { glow } from './builder.js';
import type { VoxelMeshBuilder } from './builder.js';
import { hoop, jewel, lock, relief } from './sculpt.js';

type Hair = readonly [shade: number, body: number, highlight: number, tip: number];
export interface Costume {
  hair: Hair; eyes: readonly [right: number, left: number]; coat: number; skirt: number; piping: number;
}
export const ivory = 0xfff3e6, skin = 0xffdfc8, blush = 0xf2aca4, ink = 0x372c40, gold = 0xedbf6b;
export const COSTUMES: Record<FamilyId, Costume> = {
  claude: { hair: [0xb95431, 0xef8744, 0xffbb72, 0xe78048], eyes: [0xb8752e, 0xb8752e], coat: 0xffedde, skirt: 0x8d5644, piping: 0xdb9b72 },
  dpsk:   { hair: [0x273e83, 0x4468c4, 0x78aaef, 0x85d3fa], eyes: [0x368ac0, 0x368ac0], coat: 0xe4e8fc, skirt: 0x29345e, piping: 0x87bfdc },
  gemini: { hair: [0x615295, 0xa194ed, 0xc5bdff, 0xe4a6ee], eyes: [0xcb68b4, 0xe0a041], coat: 0x373064, skirt: 0x302950, piping: 0xcca6e8 },
  glm:    { hair: [0x242432, 0x383444, 0x615971, 0x354466], eyes: [0x948294, 0x948294], coat: 0xffebe0, skirt: 0x353142, piping: 0xe2cfce },
  gpt:    { hair: [0xb1a2c5, 0xe8def0, 0xfff3fb, 0xd4bde8], eyes: [0xb299e6, 0xb299e6], coat: 0xf6edf5, skirt: 0xd9c8e4, piping: 0x987dad },
  grok:   { hair: [0xc28951, 0xf2bb78, 0xffdfa4, 0xffcf8c], eyes: [0x527cb6, 0x527cb6], coat: 0x43323f, skirt: 0x342a37, piping: 0xd8a948 },
  kimi:   { hair: [0xa39dbf, 0xdad3ea, 0xf7f0ff, 0xb9bcec], eyes: [0xa575d3, 0xa575d3], coat: 0xf6ece6, skirt: 0x2e335a, piping: 0xead5a5 },
  muse:   { hair: [0xc8ae9e, 0xf0ddc9, 0xffefdc, 0xe9cfbc], eyes: [0xcb9bcf, 0xcb9bcf], coat: 0xf6e5d3, skirt: 0xdbc5b8, piping: 0x4babe9 },
  qwen:   { hair: [0x534881, 0x8274c8, 0xaf9ce9, 0x827bc9], eyes: [0x8585ca, 0x8585ca], coat: 0xf1e1c8, skirt: 0x484075, piping: 0xddaf70 },
  seed:   { hair: [0x6340a6, 0xa366e4, 0xd9a1fc, 0x80e3f6], eyes: [0xa878e0, 0xa878e0], coat: 0xf4effb, skirt: 0x6241a6, piping: 0x64dfe8 },
};

export function dress(b: VoxelMeshBuilder, id: FamilyId, p: Costume) {
  // Four-cell waist, flared hem with recessed pleats and alternating edge piping.
  for (let y = -2; y <= 2; y++) {
    const radius = 4.9 - (y + 2) * 0.42;
    for (let x = -5; x <= 5; x++) for (let z = -4; z <= 4; z++) {
      const r = Math.hypot(x / radius, z / (radius * 0.78));
      if (r > 1) continue;
      const pleat = Math.cos(12 * Math.atan2(z, x));
      if (r > 0.84 && pleat < -0.35 && y < 1) continue;
      b.set(x, y, z, y === -2 && pleat > 0.1 ? p.piping : p.skirt);
    }
  }
  b.ellipsoid(0, 3, 0, 3.6, 3.4, 2.5, p.coat).box(-2, 1, 2, 2, 5, 2, p.coat);
  b.cylinder(0, 5, 6, 0, 1.7, id === 'gemini' || id === 'seed' ? p.skirt : ivory);
  const ribbon = (color: number, stone: number) => {
    b.stroke([[-3, 5, 2], [-1, 4, 3], [0, 4, 3], [2, 5, 2]], color, 1);
    b.stroke([[0, 4, 3], [1, 2, 3], [2, 1, 3]], color);
    b.set(0, 4, 4, stone);
  };
  switch (id) {
    case 'claude':
    case 'glm':
    case 'dpsk':
    case 'kimi':
      for (const s of [-1, 1]) {
        b.stroke([[s, 6, 1], [s * 2, 5, 2], [s * 3, 5, 1], [s * 3, 4, 1]], ivory, 1);
        b.stroke([[s * 2, 4, 2], [s * 2, 2, 3], [s, 1, 3]], id === 'dpsk' ? 0xb0b4d0 : p.piping);
      }
      ribbon(id === 'claude' ? 0x3c302f : 0x2e304c, id === 'claude' ? 0xf4933f : id === 'dpsk' ? 0x36d8ec : 0x8184a2);
      if (id === 'kimi') {
        for (const s of [-1, 1]) {
          b.stroke([[s * 2, 5, -1], [s * 4, 4, 0], [s * 4, 1, 1], [s * 5, -1, 0]], p.skirt, 1);
          b.set(s * 4, 2, 2, gold);
        }
        hoop(b, [-3, 3, 3], 1.2, 1.3, 'xy', gold, 2.3, 5.8);
      }
      if (id === 'glm') b.stroke([[-2, 0, 3], [0, -1, 4], [2, 0, 3]], ivory);
      break;
    case 'gemini':
    case 'gpt':
    case 'seed':
      relief(b, ['p.p', '.p.', 'pwp', 'www', '.w.'], -1, 5, 3, { p: p.piping, w: ivory });
      if (id === 'gpt') jewel(b, 0, 3, 4, 1, 2, 1, 0xa58bad, 0xf3defa);
      if (id === 'seed') {
        for (const s of [-1, 1]) b.stroke([[0, 6, 2], [s * 3, 3, 2], [s * 3, 1, 1]], p.piping);
        b.box(-3, 0, 2, 3, 0, 2, 0x36325f).set(0, 0, 3, glow(p.piping));
      }
      break;
    case 'grok':
      for (const s of [-1, 1]) {
        b.stroke([[0, 3, 3], [s * 3, 6, 1], [s * 3, 6, -1]], 0x953747, 1);
        b.stroke([[0, 3, 4], [s * 3, 5, 2]], gold);
      }
      b.stroke([[0, 4, 3], [0, 0, 3]], 0xfae6d2);
      break;
    case 'muse':
      b.ellipsoid(0, 4, -2, 4.4, 3, 2.8, 0xd2b9a9);
      hoop(b, [0, 5, -2], 3.6, 2.2, 'xz', ivory, 0, Math.PI * 2, 1);
      b.ellipsoid(0, 1, 0, 4.5, 3, 3, p.coat);
      for (const s of [-1, 1]) {
        b.stroke([[s, 5, 3], [s, 3, 3], [2 * s, 1, 3]], p.piping);
        b.sphere(2 * s, 0, 3, 1.35, ivory);
      }
      break;
    case 'qwen':
      for (const y of [2, 4]) b.box(-2, y, 3, 2, y, 3, gold).set(0, y, 4, 0xaa753c);
      for (const s of [-1, 1]) {
        b.stroke([[s * 2, 5, -2], [s * 4, 3, 0], [s * 4, 1, 2], [s * 3, 0, 2]], p.skirt, 1);
        b.stroke([[s * 4, 2, 2], [s * 3, 3, 3], [s * 4, 3, 2]], gold);
      }
      break;
  }
}

export function backHair(b: VoxelMeshBuilder, id: FamilyId, { hair: [shade, mid, hi, tip] }: Costume) {
  const cuts: Record<FamilyId, readonly [length: number, curl: number, flare: number]> = {
    claude:[12.5,2.5,1.4], dpsk:[14,3.6,2.5], gemini:[12,3.5,1.2], glm:[13,0.7,0.5],
    gpt:[13,2.8,1.9], grok:[4,1.7,0.6], kimi:[13,1.8,1.5], muse:[11.5,3.6,2.1],
    qwen:[13,1.5,1.6], seed:[4.5,1.6,0.7],
  };
  const [length, curl, flare]=cuts[id];
  const gradient=new Color(mid).lerp(new Color(tip),0.53).getHex();
  b.ellipsoid(0, -1, -1, 7.3, 4.6, 3.0, shade);
  for (const s of [-1, 1]) for (const lane of [0, 1, 2]) {
    const x=s*(1+lane*2.1), end=length-(lane===1 ? 0 : 1.6);
    lock(b,[[x,2,-1,2.55],[x+s,-2,-2.2,2.65],[x+s*curl,-end*0.53,-3,2.4]],mid,hi);
    lock(b,[[x+s*curl,-end*0.53,-3,2.4],[x+s*flare,-end*0.72,-3.4,2.0],
      [x-s*0.5,-end*0.84,-2.6,1.85]],gradient,tip);
    lock(b,[[x-s*0.5,-end*0.84,-2.6,1.85],[x+s*flare,-end,-1.4,1.2],
      [x+s*(curl+0.7),-end+0.2,0,0.62]],tip,hi);
    b.stroke([[x,0,-4],[x+s*(curl*0.8),-end*0.43,-5],[x+s*flare,-end*0.7,-5]],lane===1 ? gradient : mid);
  }
}

export function scalp(b: VoxelMeshBuilder, id: FamilyId, { hair: [shade, mid, hi, tip] }: Costume) {
  b.ellipsoid(0, 6, -0.7, 8.15, 7.3, 6.9, mid).clearBox(-10, -4, 0, 10, 8, 9);
  // Sweep locks along the actual ellipsoid surface from a side part to the hairline.
  const partX=id==='seed' ? -3 : id==='qwen' ? 2.5 : id==='dpsk' ? -2 : -0.8;
  const sheen=new Color(mid).lerp(new Color(hi),0.42).getHex();
  const low=new Color(mid).lerp(new Color(shade),0.32).getHex();
  for(let strand=0;strand<10;strand++) {
    let last: readonly [number,number,number] | undefined;
    for(let j=1;j<=12;j++) {
      const t=j/13, a=strand*Math.PI/5+(1-t)*0.52;
      const x=Math.round(partX*(1-t)+7.8*t*Math.cos(a)), z=Math.round(-1+6.45*t*Math.sin(a));
      const h=6+7.3*Math.sqrt(Math.max(0,1-(x/8.15)**2-((z+0.7)/6.9)**2));
      const point=[x,Math.floor(h)+(j>=4 && j<=8 ? 1 : 0),z] as const;
      if(last) b.stroke([last,point],strand%3===1 ? low : j>=4 && j<=9 ? sheen : mid);
      last=point;
    }
  }
  for (const s of [-1, 1]) {
    const long = id === 'seed' ? 0 : id === 'muse' ? -2 : -4;
    lock(b, [[s * 4, 10, 4, 2.0], [s * 6, 7, 4.5, 2], [s * 7, 3, 4, 1.85],
      [s * 6, long + 2, 4.5, 1.5], [s * 5.4, long, 5.4, 0.65]], mid, hi);
    if (id === 'seed' || id === 'gemini') {
      lock(b, [[s * 6.6, 2, 4, 1.65], [s * 6, long + 1, 4.8, 1.35], [s * 5, long, 5.5, 0.7]], tip, tip);
    }
  }
  // Taper the fringe above the lashes; one longer offset strand frames the nose bridge.
  lock(b, [[-1, 12, 2, 1.8], [-3, 11, 4, 2.1], [-5, 9, 5.8, 1.8], [-6, 6.8, 6, 0.8]], mid, hi);
  lock(b, [[0, 12.5, 1.5, 1.7], [1, 11, 4.7, 2.4], [2, 9, 6, 1.8], [3, 8, 6.5, 0.7]], mid, hi);
  lock(b, [[-2, 11.5, 4, 1.7], [-1.6, 9.7, 6, 1.8], [0, 8, 7, 1.35], [1, 6.5, 7, 0.66]], mid, hi);
}
