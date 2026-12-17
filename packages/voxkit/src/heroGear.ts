import type { FamilyId } from '@arena/protocol';
import { glow } from './builder.js';
import type { VoxelMeshBuilder } from './builder.js';
import { COSTUMES } from './costumes.js';
import type { FamilyRig } from './families.js';
import { hoop, jewel, relief, Sculpture } from './sculpt.js';

export const HERO_GEAR_KINDS = ['aatrox_wings', 'titan_aura', 'blood_rage', 'wind_shield', 'mastery_badge',
  'celestial_wings', 'dragon_flame_crest', 'void_empress_mantle', 'starforger_orbit', 'transcendent_halo'] as const;
export type HeroGearKind = typeof HERO_GEAR_KINDS[number];

const crests: Record<FamilyId, readonly string[]> = {
  gemini: ['..x..','..x..','xxxxx','..x..','..x..'],
  grok:   ['...xx','..xx.','.x.x.','xx...','x....'],
  claude: ['x.x.x','.xxx.','xx.xx','.xxx.','x.x.x'],
  gpt:    ['.xxx.','xx..x','x.x.x','x..xx','.xxx.'],
  muse:   ['x...x','xx.xx','x.x.x','x...x','x...x'],
  glm:    ['x...x','.x.x.','..x..','.xxx.','xxxxx'],
  qwen:   ['..x..','.x.x.','xxxxx','x.x.x','.xxx.'],
  dpsk:   ['....x','x..xx','xxxxx','.xxx.','..x..'],
  kimi:   ['..xx.','.xx..','xx...','.xx..','..xxx'],
  seed:   ['...xx','xx.xx','.xxx.','..x..','..x..'],
};

function bloodWing(b: VoxelMeshBuilder, side: number) {
  const ember = glow(0xff4357);
  for (let x = 0; x <= 20; x++) {
    const t = x / 20;
    const ridge = Math.round(13 * Math.sin(t * 2.22));
    const span = Math.round((1 - t) * (7 + 6 * Math.abs(Math.cos(t * Math.PI * 2))));
    const z = -Math.round(t * t * 7);
    for (let y = ridge - span; y <= ridge; y++)
      b.set(side*x, y, z, y === ridge ? 0x532436 : y === ridge - span ? 0xbc2c47 : 0x8d1e37);
    b.set(side*x, ridge, z + 1, t < .54 ? ember : 0xf26363);
  }
  for (const [x,y,z] of [[5,-4,0],[12,4,-3],[20,11,-7]] as const)
    b.stroke([[side*4,6,0],[side*9,11,-1],[side*x,y,z]], 0x491e34, 1);
  b.stroke([[side*8,10,-1],[side*10,14,-2],[side*12,15,-2]], ember);
}

interface TransformCue { time: number; from: number; to: number }

function strength(cue: TransformCue | undefined, t: number) {
  if (!cue) return 0;
  const p = Math.max(0, Math.min(1, (t - cue.time) / .12));
  return cue.from + (cue.to - cue.from) * p * p * (3 - 2*p);
}

export class HeroGear extends Sculpture {
  private readonly animate: (t: number, weight: number) => void;
  private readonly cues: TransformCue[] = [];
  private time = 0;
  private onRelease?: () => void;
  weight = 0;

  constructor(rig: FamilyRig, readonly kind: HeroGearKind, onRelease: () => void) {
    const badge = kind === 'mastery_badge';
    super(kind, rig.unit / 2, 'hero-gear/' + kind + (badge ? '/' + rig.familyId : ''));
    this.onRelease = onRelease;
    const mount = ['aatrox_wings','celestial_wings','dragon_flame_crest','void_empress_mantle'].includes(kind) ? rig.body : rig.root;
    mount.add(this.root);
    this.root.visible = false;
    switch (kind) {
      case 'aatrox_wings': {
        this.root.position.set(0, .18, -.21);
        const wings = [-1,1].map(side => {
          const wing = this.joint(this.root, side < 0 ? 'right-wing' : 'left-wing', side * 2, 0, 0);
          this.part(wing, 'scalloped-membrane-' + side, b => bloodWing(b, side));
          return wing;
        });
        this.animate = (t, weight) => wings.forEach((wing, i) => {
          const side = i * 2 - 1;
          wing.rotation.y = side * (1.23 * (1 - weight) + .21 + .24 * Math.sin(t * 5));
          wing.rotation.z = side * (.12 + .18 * Math.cos(t * 5));
        });
        break;
      }
      case 'celestial_wings':
      case 'dragon_flame_crest':
      case 'void_empress_mantle': {
        this.root.position.set(0,.21,-.22);
        const wings = [-1,1].map(sign => {
          const wing = this.joint(this.root,'wing-' + sign,sign*2,0,0);
          this.part(wing,kind + sign,b => {
            if (kind === 'celestial_wings') {
              for (let layer=0;layer<3;layer++) for (let i=0;i<6;i++) {
                const x=sign*(3+i*2+layer), y=3+i-layer*3;
                b.stroke([[sign,0,0],[x,y,-layer],[x+sign*(6-layer),y+5,-layer-2]],
                  [0xfff1c9,0xf6c167,0xeb7952][layer]!,1);
              }
            } else if (kind === 'dragon_flame_crest') {
              hoop(b,[0,4,0],6,6,'xy',glow(0xff7539));
              for (let i=0;i<4;i++)
                b.stroke([[sign*2,1,-1],[sign*(7+i),6,-2],[sign*(11+i*2),11-i*3,-3]],
                  i%2 ? 0xe74529 : 0xffbf4b,1);
              b.stroke([[sign*3,3,0],[sign*5,10,-2],[sign*4,14,-3]],0xeba454,1);
            } else {
              for (let x=0;x<=19;x++) {
                const width=Math.round(8*(1-x/20)), z=-Math.round(x*x/65);
                for (let y=-width;y<=width;y++)
                  b.set(sign*x,y+Math.round(x*.35),z,Math.abs(y)===width ? 0xf3c07d : (x+y)%5===0 ? 0xa763bc : 0x5e347e);
              }
              b.stroke([[sign*2,0,0],[sign*5,-7,-5],[sign*3,-12,-10]],0xe7b464,1);
            }
          });
          return wing;
        });
        this.animate=(t,w)=>wings.forEach((wing,i)=>{
          wing.rotation.y=(2*i-1)*(.85*(1-w)+.22*Math.sin(t*4));
          wing.rotation.z=(2*i-1)*.13*Math.cos(t*4);
        });
        break;
      }
      case 'starforger_orbit':
      case 'transcendent_halo': {
        const stars=kind==='starforger_orbit';
        this.root.position.y=stars ? .72 : 1.26;
        this.part(this.root,kind,b=>{
          const radius=stars ? 19 : 8, count=stars ? 3 : 8;
          if (!stars) hoop(b,[0,0,0],radius,radius,'xz',0xf9d390);
          for (let i=0;i<count;i++) {
            const a=i*2*Math.PI/count, x=Math.round(radius*Math.cos(a)), z=Math.round(radius*Math.sin(a));
            jewel(b,x,0,z,stars?3:2,stars?4:2,2,stars?0x697cdb:0xdd9f69,glow(stars?0xaee9ff:0xffedcd));
            if (stars) hoop(b,[x,0,z],4,2,'xy',0xd4c783);
          }
        });
        this.animate=(t,w)=>{this.root.rotation.y=t*(stars?1.8:.95);this.root.scale.setScalar(.55+.45*w+.025*Math.sin(t*3));};
        break;
      }
      case 'titan_aura': {
        this.part(this.root, 'sand-fire-crown', b => {
          for (let i = 0; i < 9; i++) {
            const a = i * 2 * Math.PI / 9;
            hoop(b,[0,0,0],13,13,'xz',glow(0xffad46),a,a+.51);
            b.stroke([[13*Math.cos(a),0,13*Math.sin(a)], [12*Math.cos(a+.16),2,12*Math.sin(a+.16)],
              [13*Math.cos(a+.32),4+i%3,13*Math.sin(a+.32)]], i%2 ? 0xef7736 : glow(0xffda76));
          }
        });
        this.animate = t => { this.root.rotation.y = t * 1.9; };
        break;
      }
      case 'blood_rage': {
        this.root.position.y = .012;
        const sigil = this.part(this.root, 'noxian-axe-sigil', b => {
          hoop(b,[0,0,0],11,11,'xz',0xba2943,.25,5.86);
          b.stroke([[-5,0,-7],[5,0,7]],glow(0xff4652),1);
          for (const s of [-1,1]) b.stroke([[2,0,3],[2+s*4,0,3-s*3],[2+s*6,0,6-s*3],
            [2+s*5,0,8-s*3]],glow(0xf21d3c),1);
        });
        this.animate = t => { sigil.scale.setScalar(.94 + .08 * Math.sin(t * 9)); };
        break;
      }
      case 'wind_shield': {
        this.part(this.root, 'spiral-wind-bands', b => {
          for (let band = 0; band < 3; band++) {
            const start = band * 2.1;
            for (let i = 0; i < 17; i++) {
              const a = start + i * .115, r = 9 + i * .24;
              b.stroke([[r*Math.cos(a),2+i*.9,r*Math.sin(a)],
                [r*Math.cos(a+.13),3+i*.9,r*Math.sin(a+.13)]], i > 12 ? 0xbbebd9 : glow(0x77dccc));
            }
          }
        });
        this.animate = t => { this.root.rotation.y = -t * 5; };
        break;
      }
      case 'mastery_badge': {
        const p = COSTUMES[rig.familyId];
        this.part(this.root, 'winged-enamel-crest', b => {
          for (const s of [-1,1]) for (let i = 0; i < 3; i++)
            b.stroke([[s*2,1-i,0],[s*(5+i),3-i,0],[s*(7+i),5-i,0]],0xe3b264,1);
          jewel(b,0,1,0,4,5,1,p.skirt,0xf9d67f);
          relief(b,crests[rig.familyId],-2,3,2,{x:glow(p.piping)});
        }, rig.unit / 3);
        this.animate = (t, weight) => {
          this.root.position.y = 1.03 + weight * .24 + .022 * Math.sin(t * 5);
          this.root.rotation.y = t * 2.8;
          this.root.scale.setScalar(.4 + .6 * weight);
        };
        break;
      }
    }
  }

  private after(t: number) {
    let lo = 0, hi = this.cues.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.cues[mid]!.time <= t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** Replay time of the transform event. Reversing an in-flight transition starts at its current size. */
  setActive(active: boolean, timeSec = this.time) {
    const next = this.after(timeSec), previous = this.cues[next-1], to = Number(active);
    if ((previous?.to ?? 0) === to) return;
    const at = previous?.time === timeSec ? next-1 : next;
    this.cues.splice(at,next-at,{time:timeSec,from:0,to});
    // A replay can supply an earlier event after a seek. Recalculate only subsequent transitions.
    for (let i=at; i<this.cues.length;) {
      const cue = this.cues[i]!, before = this.cues[i-1];
      if ((before?.to ?? 0) === cue.to) this.cues.splice(i,1);
      else { cue.from = strength(before,cue.time); i++; }
    }
    this.update(timeSec);
  }

  override update(timeSec: number) {
    super.update(timeSec);
    this.time = timeSec;
    this.weight = strength(this.cues[this.after(timeSec)-1],timeSec);
    this.root.visible = this.weight > 0;
    if (this.root.visible) {
      this.animate(timeSec, this.weight);
      this.setStealthOpacity(this.ownerOpacity * this.weight);
    }
  }

  private ownerOpacity = 1;
  setOwnerOpacity(opacity: number) {
    this.ownerOpacity = opacity;
    this.setStealthOpacity(opacity * this.weight);
  }

  override dispose() {
    super.dispose();
    this.cues.length = 0;
    this.onRelease?.();
    this.onRelease = undefined;
  }
}

export function attachHeroGear(rig: FamilyRig, kind: HeroGearKind) { return rig.attachHeroGear(kind); }
