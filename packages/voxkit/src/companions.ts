import type { ChampionClass, CompanionVariant, FamilyId, Side } from '@arena/protocol';
import type { CompanionKind } from './animations.js';
import { glow } from './builder.js';
import { FamilyRig } from './families.js';
import type { FamilyPose, PoseCues } from './families.js';
import { hoop, jewel, lock, Sculpture, SIDE_COLOR } from './sculpt.js';

export interface CompanionOptions {
  familyId?: FamilyId;
  championClass?: ChampionClass;
  weaponId?: string;
  /** Optional live source. The shadow keeps its own position and follows the rendered joints. */
  owner?: FamilyRig;
  variant?: CompanionVariant;
  pillarMaterial?: 'ice' | 'stone';
}

export class ShadowCompanionRig extends FamilyRig {
  readonly kind = 'shadow';
  private readonly owner?: FamilyRig;

  constructor(readonly side: Side, options: CompanionOptions = {}) {
    super(options.owner?.familyId ?? options.familyId ?? 'qwen', {
      side, championClass: options.owner?.championClass ?? options.championClass, showBaseRing: false,
    });
    this.root.name = side + '-shadow';
    this.owner = options.owner;
    const weapon = this.owner?.equippedWeapon?.spec;
    const weaponId = weapon?.weaponId ?? options.weaponId;
    if (weaponId) this.equipWeapon(weaponId, weapon?.class ?? this.championClass);
    this.setTint(0x67418d);
    this.setStealthOpacity(1);
    if (this.owner) {
      this.root.scale.copy(this.owner.root.scale);
      if (!this.owner.isDeadPose) this.copyPoseFrom(this.owner);
    }
  }

  override setStealthOpacity(value: number) { super.setStealthOpacity(value * .46); }

  override update(t: number, pose?: FamilyPose, cues?: PoseCues) {
    if (this.owner?.isDeadPose) pose ??= 'idle';
    super.update(t, pose, cues);
    if (this.owner && !pose) {
      const weapon = this.owner.equippedWeapon?.spec;
      if (weapon && this.equippedWeapon?.spec.weaponId !== weapon.weaponId) this.equipWeapon(weapon.weaponId, weapon.class);
      this.copyPoseFrom(this.owner);
    }
  }
}

type PropKind = Exclude<CompanionKind, 'shadow'>;

export class CompanionRig extends Sculpture {
  private readonly animate: (timeSec: number) => void;

  constructor(readonly kind: CompanionKind, readonly side: Side, options: CompanionOptions = {}) {
    const stone = kind === 'pillar' && options.pillarMaterial === 'stone';
    super(side + '-' + kind, .044, 'companion/' + side + '/' + kind + (stone ? '/stone' : '') + '/' + (options.variant ?? 'base'));
    const energy = glow(SIDE_COLOR[side]);
    if (options.variant) {
      this.animate=this.buildVariant(options.variant);
      this.update(0);
      return;
    }
    switch (kind) {
      case 'shadow': throw new Error('Shadow companions require an owner rig or sculpture variant');
      case 'orb': {
        const float = this.joint(this.root, 'clockwork-ball');
        this.part(float, 'brass-shell', b => {
          b.sphere(0,0,0,4.2,0xbb905f).ellipsoid(0,0,3,2.6,2.5,1.8,0x504758);
          jewel(b,0,0,5,1,2,1,0xa1e6ed,energy);
          for (const sign of [-1,1]) hoop(b,[0,sign*2,0],3.5,3.5,'xz',0xe3c387);
        });
        const cog = this.joint(float, 'toothed-escapement');
        this.part(cog, 'cog-rim', b => {
          hoop(b,[0,0,0],5.5,5.5,'xz',0xe5bc79);
          for (let i=0;i<10;i++) {
            const a = i*Math.PI/5;
            b.stroke([[5*Math.cos(a),0,5*Math.sin(a)],[7*Math.cos(a),0,7*Math.sin(a)]],0xbd884f,1);
          }
        });
        cog.rotation.z = .56;
        this.animate = t => {
          float.position.y = .37 + .048*Math.sin(t*3);
          float.rotation.y = .24*Math.sin(t*1.6);
          cog.rotation.y = t*2.2;
        };
        break;
      }
      case 'trap': {
        this.part(this.root, 'hextech-pressure-plate', b => {
          b.disc(0,1,0,4.6,0x59485d).disc(0,2,0,3.3,0xb48859);
          hoop(b,[0,2,0],3.6,3.6,'xz',energy);
          jewel(b,0,3,0,2,1,2,0xe9ae84,energy);
        });
        const jaws = [-1,1].map(sign => {
          const jaw = this.joint(this.root,'spring-jaw-' + sign,0,2,0);
          this.part(jaw,'serrated-arc-' + sign,b => {
            const angle = sign < 0 ? Math.PI : 0;
            hoop(b,[0,0,0],5,5,'xz',0xc0b7ad,angle,angle+Math.PI,1);
            for (let i=1;i<=5;i++) {
              const a = angle + i*Math.PI/6;
              b.stroke([[5*Math.cos(a),0,5*Math.sin(a)],[4*Math.cos(a),3,4*Math.sin(a)]],i%2 ? 0xe6d3b7 : energy);
            }
          });
          return jaw;
        });
        this.animate = t => jaws.forEach((jaw,i) => { jaw.rotation.x = (1-2*i)*(.23+.13*Math.sin(t*3.5)); });
        break;
      }
      case 'lantern': {
        const cage = this.joint(this.root,'soul-lantern');
        this.part(cage,'hook-and-iron-cage',b => {
          hoop(b,[0,8,0],2,2.4,'xy',0x648a79);
          b.disc(0,5,0,3.7,0x325a56).disc(0,6,0,2.2,0x82a38a).disc(0,-4,0,3,0x335751);
          for (const x of [-2,2]) for (const z of [-2,2])
            b.stroke([[x,5,z],[x*1.6,1,z*1.6],[x,-4,z],[0,-6,0]],0x678471,1);
        });
        const flame = this.joint(cage,'soul-flame');
        this.part(flame,'ghostfire',b => {
          jewel(b,0,0,0,2,4,2,glow(0x24aa79),glow(0xabffd0));
          b.stroke([[0,1,0],[1,3,0],[1,4,1]],energy);
        });
        this.animate = t => {
          cage.position.y = .34 + .027*Math.sin(t*2.6);
          cage.rotation.z = .16*Math.sin(t*2);
          flame.rotation.y = t*2.7;
          flame.scale.y = .86+.15*Math.cos(t*6);
        };
        break;
      }
      case 'pet': {
        const bear = this.joint(this.root,'tibbers');
        const char = 0x513031, fur = 0x86503a, fire = glow(0xff853b);
        this.part(bear,'scorched-teddy',b => {
          b.ellipsoid(0,6,0,4,4.5,3,char).ellipsoid(0,11,1,3.8,3.1,3,fur)
            .ellipsoid(0,10,3,2.5,1.7,1.8,0xba8258).set(0,11,5,char);
          for (const s of [-1,1]) {
            b.sphere(s*3,14,1,1.9,fur).set(s*3,14,2,0xdbaa6a)
              .ellipsoid(s*2,2,1,2.1,2.1,2.8,fur).set(s*2,12,4,fire);
            lock(b,[[s*2,8,-2,1.8],[s*3,11,-2,1.4],[s*4,14,-2,.6]],0xcc5136,fire);
          }
          b.stroke([[-2,8,3],[0,6,3],[-1,4,3],[1,3,3]],fire).set(0,9,3,energy);
        });
        const paws = [-1,1].map(s => {
          const paw = this.joint(bear,'paw-' + s,s*4,8,0);
          this.part(paw,'charred-paw',b => b.ellipsoid(0,-2,0,2,3,2,fur)
            .box(-1,-4,1,1,-3,2,char).set(-1,-4,3,fire).set(1,-4,3,fire));
          return paw;
        });
        this.animate = t => {
          bear.position.y = .023*Math.abs(Math.sin(t*5));
          paws.forEach((paw,i) => { paw.rotation.x = (1-2*i)*.52*Math.sin(t*5); });
        };
        break;
      }
      case 'turret': {
        this.part(this.root,'turret-tripod',b => {
          for (let i=0;i<3;i++) {
            const a = i*Math.PI*2/3;
            b.stroke([[0,3,0],[5*Math.cos(a),0,5*Math.sin(a)]],0x716177,1);
          }
          b.disc(0,3,0,3.6,0xc7985a);
        });
        const head = this.joint(this.root,'swivel',0,5,0);
        this.part(head,'twin-barrel-turret',b => {
          b.ellipsoid(0,1,0,3.3,2.7,3,0xc5a56e);
          for (const x of [-2,2]) b.box(x-1,0,2,x+1,1,7,0x514b60).set(x,1,8,energy);
          jewel(b,0,3,0,1,2,1,0x7393a1,energy);
        });
        this.animate = t => { head.rotation.y = .86*Math.sin(t*1.7); };
        break;
      }
      case 'pillar': {
        const ridge = this.joint(this.root,'jagged-spire');
        this.part(ridge,'fractured-columns',b => {
          const base = stone ? 0x59566b : 0x365f8c, cap = stone ? 0xb4a287 : 0xbdf8ff;
          b.disc(0,0,0,7,base);
          for (const [x,z,h,r] of [[0,0,16,3],[-4,1,9,2],[3,-3,12,2],[2,3,6,2]] as const) {
            for (let y=1;y<=h;y++) {
              const radius = Math.max(.7,r*Math.min(1,(h-y+1)/4));
              b.disc(x,y,z,radius,y>h-3 ? cap : base);
            }
            b.stroke([[x-r,1,z],[x-r,5,z+1],[x-1,h-2,z+1],[x,h,z]],stone ? cap : energy);
          }
        });
        this.animate = t => { ridge.scale.y = 1+.019*Math.sin(t*2.1); };
        break;
      }
    }
    this.update(0);
  }

  private buildVariant(variant: CompanionVariant) {
    const gold=0xe8b657, brass=0x977145, wood=0x9a613b, jade=0x39967e;
    const pivot=this.joint(this.root,variant);
    switch (variant) {
      case 'sand_soldier':
        this.part(pivot,'gilded-spearman',b=>{
          b.box(-2,5,-1,2,9,1,gold).ellipsoid(0,12,0,2,2,2,brass)
            .stroke([[0,13,0],[0,16,-1],[0,15,-4]],0xd28a39)
            .stroke([[2,9,0],[4,7,1],[5,9,2]],gold,1)
            .stroke([[5,0,2],[5,17,2]],brass);
          jewel(b,5,18,2,1,3,1,gold,0xffe5a2);
          for (const sign of [-1,1]) b.stroke([[sign,5,0],[sign*2,2,sign],[sign*2,0,sign+1]],brass,1);
        });
        return (t:number)=>{pivot.rotation.y=.17*Math.sin(2*t);pivot.rotation.x=.07*Math.sin(3*t);};
      case 'sun_disc':
        this.part(this.root,'stepped-solar-tower',b=>{
          for(let y=0;y<11;y++) b.disc(0,y,0,y<2?6:y<4?5:3, y%3===0?gold:brass);
        });
        pivot.position.y=15*this.unit;
        this.part(pivot,'relief-disc',b=>{
          hoop(b,[0,0,0],5,5,'xy',gold,0,2*Math.PI,1);
          jewel(b,0,0,0,2,3,2,brass,glow(0xffed94));
          for(let i=0;i<8;i++){const a=i*Math.PI/4;b.stroke([[3*Math.cos(a),3*Math.sin(a),0],[7*Math.cos(a),7*Math.sin(a),0]],gold);}
        });
        return (t:number)=>{pivot.rotation.y=t*.9;};
      case 'hex_turret':
        this.part(this.root,'articulated-tripod',b=>{
          for(let i=0;i<3;i++){const a=i*2*Math.PI/3;b.stroke([[0,5,0],[4*Math.cos(a),4,4*Math.sin(a)],[6*Math.cos(a),0,6*Math.sin(a)]],brass,1);}
        });
        pivot.position.y=6*this.unit;
        this.part(pivot,'hextech-cannon',b=>{
          b.ellipsoid(0,1,0,4,3,3,gold).box(-1,1,2,1,3,9,brass);
          hoop(b,[0,2,9],2,2,'xy',gold);
          jewel(b,0,4,0,2,2,2,0x4286ad,glow(0x8efaff));
        });
        return (t:number)=>{pivot.rotation.y=.74*Math.sin(2*t);pivot.rotation.x=.08*Math.cos(t*3);};
      case 'toxic_mushroom':
        this.part(pivot,'spotted-cap',b=>{
          b.ellipsoid(0,3,0,2,4,2,0xe8d6ab).ellipsoid(0,7,0,6,3,5,0xa94f89);
          for(const [x,y,z] of [[0,10,0],[3,8,3],[-4,8,1],[1,8,-4],[-2,8,-3]] as const)
            b.ellipsoid(x,y,z,1.4,1,1.4,glow(0xb4ef62));
        });
        return (t:number)=>{pivot.scale.y=1+.07*Math.sin(3*t);};
      case 'powder_keg':
        this.part(pivot,'staves-and-hoops',b=>{
          for(let y=0;y<=9;y++) b.disc(0,y,0,4+Math.sin(y*Math.PI/9),y===2||y===7?0x595966:wood);
          for(let i=0;i<8;i++){const a=i*Math.PI/4;b.stroke([[4*Math.cos(a),3,4*Math.sin(a)],[5*Math.cos(a),6,5*Math.sin(a)]],0x714633);}
          b.stroke([[0,9,0],[1,11,0],[3,11,1]],0xe4ca93).set(3,12,1,glow(0xff7635));
        });
        return (t:number)=>{pivot.rotation.z=.035*Math.sin(6*t);};
      case 'tentacle':
        this.part(pivot,'suckered-coil',b=>{
          for(let y=0;y<18;y++){
            const x=Math.round(4*Math.sin(y*.27)),z=Math.round(2*Math.cos(y*.23)),r=3.4-y*.15;
            b.disc(x,y,z,r,jade);
            if(y%3===1) hoop(b,[x,y,z+Math.round(r)],1,1,'xy',0xa0e2b2);
          }
        });
        return (t:number)=>{pivot.rotation.z=.24*Math.sin(2*t);pivot.rotation.y=.35*Math.cos(t);};
      case 'brush':
        this.part(pivot,'grass-tuft',b=>{for(let i=0;i<13;i++){const a=i*2.4;b.stroke([[0,0,0],[3*Math.cos(a),4,3*Math.sin(a)],[5*Math.cos(a),7+i%4,5*Math.sin(a)]],i%2?0x81bb58:0x426f42);}});
        return (t:number)=>{pivot.rotation.z=.09*Math.sin(t*3);};
      case 'spell_shard':
        this.part(pivot,'faceted-shard',b=>{jewel(b,0,5,0,3,5,2,0x8980cd,glow(0xfdabe7));});
        return (t:number)=>{pivot.rotation.y=t*2;pivot.position.y=.05*Math.sin(t*3);};
      case 'daisy':
        this.part(pivot,'blossoming-golem',b=>{b.ellipsoid(0,7,0,5,5,3,0x809579).sphere(0,14,0,3,0x9ca684);
          for(const sign of [-1,1]) b.ellipsoid(sign*6,7,0,2,4,2,0x849979).box(sign*2-1,0,-1,sign*2+1,4,2,0x77856c);
          for(let i=0;i<5;i++) b.sphere(2*Math.cos(i*1.26),16,2*Math.sin(i*1.26),1,0xffddd7);});
        return (t:number)=>{pivot.rotation.z=.085*Math.sin(4*t);};
      case 'spirit':
        this.part(pivot,'wisp',b=>{jewel(b,0,5,0,3,4,2,0x8192c2,glow(0xbefaff));b.stroke([[0,2,0],[-2,1,-1],[-3,3,-3]],0x8be5e1);});
        return (t:number)=>{pivot.position.y=.12+.06*Math.sin(3*t);pivot.rotation.y=t;};
      case 'void_coral': {
        this.part(pivot,'branching-void-reef',b=>{
          b.ellipsoid(0,1,0,5,2,4,0x4d395b);
          for(let i=0;i<7;i++){
            const angle=i*2.4, x=Math.round(4*Math.cos(angle)), z=Math.round(4*Math.sin(angle)), y=5+i%4;
            b.stroke([[0,1,0],[x,3,z],[x,y,z],[2*x,y+2,z]],0x905aa2,1)
              .stroke([[x,y-2,z],[x+1,y,2*z],[x+1,y+2,2*z]],0xb071b0);
            jewel(b,2*x,y+3,z,1,2,1,0xcc84cb,glow(0xf8a8ed));
          }
        });
        return (t:number)=>{pivot.scale.set(1+.035*Math.cos(2*t),1+.09*Math.sin(2*t),1+.035*Math.cos(2*t));};
      }
      case 'packmate': {
        this.part(pivot,'darkin-hound',b=>{
          b.ellipsoid(0,5,0,2.5,2.3,5,0x774345).ellipsoid(0,7,4,2,2,2,0x904645)
            .box(-1,6,5,1,7,8,0x633642).stroke([[0,5,-4],[0,7,-7],[0,8,-9]],0x913644);
          for(const side of [-1,1]){
            b.stroke([[side,8,3],[side*2,10,2]],0x542a38).set(side,8,6,glow(0xff845d));
            for(const z of [-3,2]) b.stroke([[side,5,z],[side*2,2,z-1],[side*2,0,z+1]],0x553541,1);
          }
          for(let z=-4;z<=2;z+=2) b.stroke([[0,6,z],[0,9,z-2]],0xd06c60);
        });
        return (t:number)=>{pivot.rotation.x=.13*Math.sin(7*t);pivot.position.y=.07*Math.abs(Math.cos(7*t));};
      }
      case 'mist_walker': {
        this.part(pivot,'hunched-grave-ghoul',b=>{
          b.ellipsoid(0,5,0,2.4,4,2,0x526b68).ellipsoid(0,8,2,2,2,2,0x80948a);
          for(const side of [-1,1]){
            b.stroke([[side,7,0],[side*4,5,2],[side*3,1,4]],0x617e73,1)
              .stroke([[side,4,0],[side*2,2,-2],[side*2,0,0]],0x415b58,1)
              .set(side,8,4,glow(0x8bf2bf));
          }
        });
        return (t:number)=>{pivot.rotation.y=.24*Math.sin(5*t);pivot.rotation.z=.13*Math.cos(5*t);};
      }
      case 'mist_maiden': {
        this.part(pivot,'veiled-wraith',b=>{
          b.ellipsoid(0,13,0,3,4,2,0x3e6263).ellipsoid(0,14,1,2,2,2,0x839d96);
          for(const side of [-1,1]){
            b.stroke([[side,16,0],[side*3,18,-1],[side*4,19,-2]],0x84b3a5)
              .stroke([[side*2,11,0],[side*5,9,-1],[side*6,11,1]],0x649991,1)
              .set(side,14,3,glow(0xa9ffe4));
          }
          for(let i=0;i<9;i++){
            const a=i*2*Math.PI/9,x=Math.cos(a),z=Math.sin(a);
            b.stroke([[2*x,12,2*z],[3*x,7,3*z],[5*x,3,4*z],[5*x+1,i%3,5*z-1]],i%2?0x598881:0x466e6f,1);
          }
        });
        return (t:number)=>{pivot.position.y=.14+.08*Math.sin(t*2.1);pivot.rotation.y=.15*Math.sin(t*1.3);};
      }
      case 'voidling':
        this.part(pivot,'chitin-and-claws',b=>{b.ellipsoid(0,4,0,3,2,5,0x704a8e);
          for(const sign of [-1,1]) for(let z=-3;z<=3;z+=3)b.stroke([[sign*2,4,z],[sign*5,5,z+1],[sign*6,0,z+2]],0xb488b9);
          b.set(-1,5,4,glow(0xf5acd8)).set(1,5,4,glow(0xf5acd8));});
        return (t:number)=>{pivot.position.y=.04*Math.abs(Math.sin(t*7));};
      case 'spiderling': {
        this.part(pivot,'arachnid-brood',b=>{
          b.ellipsoid(0,4,2,2.4,1.9,2.8,0x2a1e2f).ellipsoid(0,5,-3,3.6,2.8,4.2,0x431829)
            .ellipsoid(0,6,-3,2.2,1.4,2.8,0x9e213b);
          for(const sign of [-1,1]){
            b.stroke([[sign,3,4],[sign*2,2,6]],0xc8374d)
              .set(sign,5,4,glow(0xff425c)).set(sign*2,4,4,glow(0xff7d6b));
            for(const [z,spread] of [[-4,6],[-1,7],[1,7],[3,5]] as const){
              b.stroke([[sign*2,4,z],[sign*spread,7,z+1],[sign*(spread+1),0,z+2]],0x372338,1);
            }
          }
        });
        return (t:number)=>{pivot.position.y=.036*Math.abs(Math.sin(t*8));pivot.rotation.y=.14*Math.sin(t*8);};
      }
      case 'wolf_spirit': {
        this.part(pivot,'lupine-phantasm',b=>{
          b.ellipsoid(0,7,0,3.2,2.8,4.4,0x342a5a).ellipsoid(0,6,4,2.0,1.7,3.0,0x493b78)
            .box(-1,4,4,1,5,7,0x261d46);
          for(const sign of [-1,1]){
            b.stroke([[sign*2,9,-1],[sign*3,13,-3],[sign*2,11,-4]],0x5d4c96,1)
              .set(sign*2,8,3,glow(0x7ef4ff));
            lock(b,[[sign*2,7,-3,1.8],[sign*3,8,-6,1.3],[sign*2,10,-9,.7]],0x6e5bb0,glow(0xa9dcff));
          }
          jewel(b,0,9,1,1,2,1,0x7bc7ff,glow(0xc5f8ff));
        });
        return (t:number)=>{pivot.position.y=.11+.055*Math.sin(t*4.2);pivot.rotation.y=.16*Math.sin(t*2.1);};
      }
    }
  }

  override update(t: number) { super.update(t); this.animate(t); }
}

export function createCompanionRig(kind: 'shadow', side: Side, options?: CompanionOptions & {variant?: undefined}): ShadowCompanionRig;
export function createCompanionRig(kind: PropKind, side: Side, options?: CompanionOptions): CompanionRig;
export function createCompanionRig(kind: CompanionKind, side: Side, options?: CompanionOptions): CompanionRig | ShadowCompanionRig;
export function createCompanionRig(kind: CompanionKind, side: Side, options?: CompanionOptions) {
  return kind === 'shadow' && !options?.variant ? new ShadowCompanionRig(side, options) : new CompanionRig(kind, side, options);
}
