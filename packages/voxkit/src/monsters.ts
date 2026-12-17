import type { MonsterCampState } from '@arena/protocol';
import type { Group } from 'three';
import { glow } from './builder.js';
import type { VoxelMeshBuilder } from './builder.js';
import { DRAGON_COLORS, dragonBody, dragonHead, dragonWing } from './dragons.js';
import type { DragonElement } from './dragons.js';
import { hoop, jewel, lock, Sculpture } from './sculpt.js';

export type MonsterKind = MonsterCampState['kind'];
export interface MonsterOptions { element?: DragonElement; single?: boolean }
const amethyst = 0x9352be, violet = 0x5b397f, obsidian = 0x393047, lilac = 0xc08ddc;
const voidLight = glow(0xf380ff), bone = 0xe8d5be;

function runeGolem(b: VoxelMeshBuilder) {
  b.ellipsoid(0, 6, 0, 4.4, 4.4, 3.4, 0x61758b).box(-3, 5, -2, 3, 8, 2, 0x8293a2);
  for (const s of [-1, 1]) {
    b.box(s * 2 - 1, 0, -1, s * 2 + 1, 3, 2, 0x536578);
    b.ellipsoid(s * 4.6, 7.5, 0, 2.9, 2.6, 2.7, 0x89939b)
      .ellipsoid(s * 5.5, 4.3, 1, 2.2, 3.2, 2.4, 0x697c89);
    // Lichen overhangs the broken granite plates. One shoulder still carries a menhir.
    b.ellipsoid(s * 4.8, 9.3, -0.6, 2.8, 1.3, 2.8, 0x638263)
      .box(s * 5 - 1, 10, -1, s * 5 + 1, s === 1 ? 14 : 11, 1, 0x7c8d95)
      .disc(s * 5, s === 1 ? 15 : 12, 0, 1.6, 0xa0b277);
    b.stroke([[s * 6, 9, 1], [s * 7, 8, 1], [s * 6, 7, 2]], 0x8baf71, 1);
    jewel(b, s * 5, 8, 2, 2, 3, 1, 0x496ca3, glow(0x71cdec));
    b.stroke([[s * 5, 7, 2], [s * 6, 6, 2], [s * 5, 5, 3], [s * 6, 4, 3]], glow(0x77dffb));
  }
  b.ellipsoid(0, 6, 3, 3.1, 3.4, 1.2, 0x344f67);
  jewel(b, 0, 6, 4, 2, 3, 1, 0x3658af, glow(0x5edcff));
}

function emberTreant(b: VoxelMeshBuilder) {
  b.cylinder(0, 2, 8, 0, 3.6, 0x715046).ellipsoid(0, 7, 0, 4.1, 3.2, 3, 0x8f5942);
  for (const s of [-1, 1]) {
    for (const z of [-2, 2]) lock(b, [[s, 4, z * 0.5, 2.1], [s * 3, 1.5, z, 1.6],
      [s * 5, 0, z * 1.7, 0.7]], 0x705343, 0xa37753);
    lock(b, [[s * 2, 7, 0, 2.5], [s * 5, 7, 0, 2.1], [s * 6, 4, 1, 1.75]], 0x6b4640, 0x9a6b4e);
    b.stroke([[s * 3, 8, -1], [s * 5, 11, -2], [s * 5, 13, -3]], 0x65483b, 1);
    // A fork of blackened wood braces each blade of incandescent heartwood.
    lock(b, [[s*4, 8, -2, 2.2], [s*6, 12, -3, 1.6], [s*8, 14, -3, 0.7]], 0x44373b, 0x94503a);
    lock(b, [[s*4, 9, -2, 1.9], [s*3, 13, -3, 1.4], [s*4, 16, -4, 0.65]], 0xab4033, 0xec7941);
    b.stroke([[s*4, 11, -1], [s*3, 13, -2], [s*4, 16, -4]], glow(0xff9940));
    b.stroke([[s*2, 9, 2], [s*3, 7, 3], [s*2, 4, 3], [s*3, 2, 2]], 0x493336, 1);
    b.stroke([[s*5, 7, 2], [s*6, 5, 2], [s*5, 3, 3]], glow(0xff9940));
  }
  jewel(b, 0, 13, -3, 2, 5, 1, 0xcc4e32, glow(0xff9940));
  jewel(b, 0, 6, 3, 2, 3, 1, 0xbc5736, glow(0xff9940));
}

function frog(b: VoxelMeshBuilder) {
  b.ellipsoid(0, 3, -1, 5.7, 3.8, 5.3, 0x9875a8).ellipsoid(0, 2.5, 2, 4.8, 2.4, 2.8, 0xaaa979);
  for (const s of [-1, 1]) {
    b.ellipsoid(s * 4.2, 2, -2, 2.8, 2.6, 3.2, 0x806895);
    for (const z of [-3, 2]) {
      b.stroke([[s * 3, 3, z], [s * 5, 1, z + 1], [s * 5, 0, z + 2]], 0x9485a1, 1);
      for (const toe of [-1, 1]) b.stroke([[s * 5, 0, z + 2], [s * 5 + toe, 0, z + 3]], 0xc3bf85);
    }
    b.set(s * 4, 4, -3, 0xc0a2b7);
  }
  for (const [x, z, r] of [[-3,-2,2], [2,-3,2], [0,0,1.5]] as const) {
    b.cylinder(x, 5, 7, z, 0.8, 0xe4d7bb).ellipsoid(x, 7.3, z, r, 1.5, r, 0x8e639d).set(x, 8, z, 0xd5adbb);
  }
}

function wolfHead(b: VoxelMeshBuilder, pale: boolean) {
  const fur = pale ? 0x79859c : 0x56556c, crest = pale ? 0xaeafbb : 0x827c92;
  b.ellipsoid(0, 0, 0, 2.35, 2.5, 2.6, fur).ellipsoid(0, -0.5, 2, 1.6, 1.35, 2.1, crest);
  for (const s of [-1, 1]) {
    lock(b, [[s, 1, -1, 1.5], [s * 2, 4, -2, 0.65]], fur, crest);
    b.set(s * 2, 1, 2, glow(pale ? 0x78d9ff : 0xffb456)).set(s, -1, 3, bone);
    lock(b, [[s, -1, 0, 1.6], [s * 3, -2, -1, 1.1], [s * 4, -3, -2, 0.6]], crest, fur);
  }
  b.set(0, 0, 4, 0x3c3545);
}

function bird(b: VoxelMeshBuilder) {
  b.ellipsoid(0, 4, 0, 3.2, 3.6, 4.35, 0xa44a45);
  for (const s of [-1, 1]) {
    b.stroke([[s * 2, 3, 0], [s * 2, 1, -1], [s * 2, 0, 1]], 0xda9b5d, 1);
    b.stroke([[s*2, 1, 1], [s*3, 2, 3], [s*3, 1, 4]], bone);
    for (let i = 0; i < 3; i++)
      lock(b, [[s * 2, 6, 0, 1.65], [s * (3 + i * 0.6), 4 - i, -2, 1.55],
        [s * (4 + i * 0.5), 3 - i, -5 - i, 0.66]], 0x873745, i % 2 ? 0xe27951 : 0xc15b4d);
    lock(b, [[s, 4, -3, 1.8], [s * 2, 5, -6, 1.25], [s * 3, 6, -8, 0.7]], 0x823e54, 0xd67754);
  }
}

function krugBoulders(b: VoxelMeshBuilder) {
  const shale = 0x746159, ochre = 0xaa8768, amber = glow(0xffc46a);
  for (const s of [-1, 1]) {
    b.ellipsoid(s*2, 1, 0, 2.2, 1.8, 3.2, shale)
      .ellipsoid(s*4, 4, 0, 2.1, 2.7, 2.4, ochre)
      .ellipsoid(s*5, 2, 2, 2.2, 1.9, 2.4, shale);
  }
  b.ellipsoid(0, 4, -1, 4.2, 3.1, 3.5, shale).ellipsoid(-1, 6, -1, 3.7, 2.6, 3.1, ochre)
    .ellipsoid(1, 7, -2, 2.6, 1.9, 2.6, 0xc1a480).box(-2, 4, 2, 2, 5, 2, 0x594b4c);
  for (const s of [-1, 1]) b.set(s, 5, 3, amber);
  b.stroke([[-3, 7, 0], [-1, 7, 1], [0, 6, 2], [2, 6, 1], [3, 5, 1]], 0xe7bc7d);
  jewel(b, 2, 8, -1, 1, 2, 1, 0xbf8855, amber);
}

function riverCrab(b: VoxelMeshBuilder) {
  b.ellipsoid(0, 2, 0, 4.8, 2.4, 3.7, 0x39797d).ellipsoid(0, 3.5, -0.6, 4, 2.1, 3.3, 0x72c3ad);
  for (const s of [-1, 1]) {
    for (const z of [-2, 0, 2])
      b.stroke([[s * 3, 2, z], [s * 5, 2, z - 1], [s * 6, 0, z]], 0x4d9990, 1);
    for (let i = 0; i < 3; i++)
      b.ellipsoid(s * (2.4 - i * 0.5), 4.2 + i * 0.45, 1 - i * 1.6, 1.9, 1.25, 1.55, i % 2 ? 0x9ec393 : 0x72ab8f);
    b.stroke([[s * 2, 4, -2], [s * 3, 5, -4], [s * 4, 6, -5]], 0xa5d9a8);
    b.stroke([[s, 3, 2], [s * 2, 5, 4], [s * 3, 6, 4]], 0xa0d6a9).set(s * 3, 6, 5, glow(0xc5ffbd));
    b.stroke([[0, 5, 1], [s * 2, 5, 0], [s * 3, 4, -2]], 0xb6ddaa);
  }
}

function voidgrub(b: VoxelMeshBuilder) {
  // Overlapping dorsal plates follow the curve of each larva and taper into its tail.
  b.ellipsoid(0, 2, 0, 3.1, 2, 4.8, obsidian);
  for (const [z, y, radius] of [[-4, 2, 1.8], [-2, 3, 2.5], [0, 3.5, 3], [2, 3.4, 2.8]] as const) {
    b.ellipsoid(0, y, z, radius, radius * .8, 1.6, violet)
      .stroke([[-radius, y, z], [0, y + radius * .8, z], [radius, y, z]], amethyst);
  }
  b.ellipsoid(0, 2.8, 3.8, 2.5, 2.1, 1.9, obsidian).set(0, 3, 6, voidLight);
  for (const s of [-1, 1]) {
    b.stroke([[s * 2, 2, 4], [s * 3, 2, 6], [s * 2, 1, 7]], lilac);
    for (const z of [-2, 0, 2]) b.stroke([[s * 2, 2, z], [s * 4, 0, z + 1]], violet);
  }
}

function heraldShell(b: VoxelMeshBuilder) {
  b.ellipsoid(0, 5, -0.7, 5.6, 4.4, 5.9, violet);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      b.ellipsoid(s * (2 + i * 0.5), 7 - i * 0.4, -3 + i * 2, 3.2, 2.4, 2.45,
        i % 2 ? 0x756688 : 0x65537a);
      b.stroke([[s * 4, 4, i * 2 - 3], [s * 6, 2, i * 2 - 3], [s * 6, 0, i * 2 - 2]], 0x53405e, 1);
    }
    lock(b, [[s * 4, 6, -2, 2], [s * 6, 9, -3, 1.6], [s * 5, 12, -4, 0.7]], 0x665079, amethyst);
  }
  b.ellipsoid(0, 9, -1, 3.45, 1.3, 2.55, 0x38283e);
  jewel(b, 0, 8, -4, 2, 3, 2, amethyst, lilac);
}

function baronCoil(b: VoxelMeshBuilder) {
  b.disc(0, 0, 0, 6.4, obsidian);
  for (let i = 0; i < 9; i++) {
    const t = i * Math.PI * 2 / 9, x = Math.cos(t) * 6, z = Math.sin(t) * 5.5;
    lock(b, [[x, 0, z, 1.9], [x * 1.14, 3, z * 1.12, 1.25], [x * 1.25, 4 + i % 3, z * 1.23, 0.65]], obsidian, 0x705585);
  }
  const path = [];
  for (let i = 0; i < 28; i++) {
    const t = i * 0.23;
    path.push([4.65 * Math.cos(t), 1.8 + i / 12, 4.2 * Math.sin(t), 1.25 + i / 15] as const);
  }
  lock(b, path, violet, amethyst, 0.96);
  lock(b, [[4, 4, 0, 3.1], [2, 7, -1, 3.3], [-1, 10, -2, 3.0],
    [-2, 14, -1, 2.7], [0, 17, 1, 2.75]], violet, amethyst, 1);
  for (let y = 6; y <= 16; y += 2) {
    const x = y < 9 ? 2 : y < 15 ? -2 : -1;
    b.stroke([[x - 2, y + 1, 1], [x, y, 2], [x + 2, y + 1, 1]], 0xae74c3);
    lock(b, [[x, y, -3, 1.25], [x, y + 2, -5, 0.6]], 0x49345e, 0x956da9);
  }
  for (const s of [-1, 1]) for (let i = 0; i < 2; i++) {
    lock(b, [[s * 2, 14 - i * 2, -1, 2], [s * 5, 16 - i * 2, -2, 2.3],
      [s * (8 + i), 15 - i * 2, -1, 1.75], [s * (9 + i), 12 - i * 2, 1, 1.0],
      [s * (9 + i), 10 - i * 2, 2, 0.6]], 0x745c8b, 0xd4b7bb);
  }
}

function baronHead(b: VoxelMeshBuilder) {
  b.ellipsoid(0, 1, 0, 4.1, 3.0, 3.3, violet).ellipsoid(0, -0.2, 3, 2.8, 1.45, 2.7, amethyst);
  for (const s of [-1, 1]) {
    lock(b, [[s * 2, 2, 0, 1.9], [s * 4, 4, -2, 1.6], [s * 6, 4, -3, 0.7]], violet, lilac);
    for (let i = 0; i < 3; i++) {
      const x = s * (1 + i), y = 2 + (i % 2), z = 4 - i;
      b.set(x, y, z, voidLight).set(x, y + 1, z - 1, lilac);
    }
    b.box(s * 2, -2, 4, s * 2, -1, 4, bone);
    lock(b, [[s * 2, 3, -1, 1.4], [s * 3.5, 5, -2, 1.0], [s * 4, 7, -3, 0.65]], 0xb6874f, 0xf7d68c);
    b.stroke([[0, 3, 3], [s * 2, 4, 1], [s * 3, 5, -1]], 0xe7ba70, 1);
  }
  jewel(b, 0, 6, 0, 2, 3, 1, 0xb7844c, 0xf9d68c);
  jewel(b, 0, 6, 1, 1, 2, 1, amethyst, voidLight);
}

export class MonsterRig extends Sculpture {
  readonly body: Group; readonly head: Group;
  readonly wingL?: Group; readonly wingR?: Group; readonly wingRearL?: Group; readonly wingRearR?: Group;
  readonly jaw?: Group;
  private readonly aura?: Group;
  private readonly campIdle?: (t: number, beat: number) => void;
  private roar = 0;
  private time = 0;

  constructor(readonly kind: MonsterKind, options: MonsterOptions = {}) {
    const brood = kind === 'elder_dragon' ? 'elder' : options.element ?? 'infernal';
    const epic = ['voidgrubs','herald','baron','elemental_dragon','elder_dragon'].includes(kind);
    super(kind, kind === 'elder_dragon' ? 0.082 : epic ? 0.075 : 0.068,
      'monster/' + kind + (kind === 'elemental_dragon' ? '/' + brood : ''));
    this.body = this.joint(this.root, 'body');
    this.head = this.joint(this.body, 'head');
    const headAt = (x: number, y: number, z: number) => this.head.position.set(x, y, z).multiplyScalar(this.unit);
    if (kind === 'elemental_dragon' || kind === 'elder_dragon' || kind === 'blue_buff' || kind === 'red_buff') {
      const tint = kind === 'blue_buff' ? 0x6be6ff : kind === 'red_buff' ? 0xff884d : DRAGON_COLORS[brood].core;
      const radius = epic ? 11 : 7;
      this.aura = this.joint(this.root, 'orbiting-runes');
      this.part(this.aura, kind === 'blue_buff' ? 'sapphire-rune-ring' : 'rune-shards', (b) => {
        if (kind === 'blue_buff') {
          for (let i = 0; i < 6; i++) {
            const a = i * Math.PI / 3;
            hoop(b, [0, 1, 0], radius, radius, 'xz', 0x5574c2, a + 0.12, a + 0.88);
          }
        }
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3,
            x = Math.round(Math.sin(a) * radius),
            z = Math.round(Math.cos(a) * radius);
          b.set(x, 1, z, glow(tint)).set(x, 2, z, glow(tint));
          if (i % 2 === 0) b.set(x, 3, z, 0xfff3cb);
        }
      });
    }
    switch (kind) {
      case 'blue_buff':
        this.part(this.body, 'carved-basalt', runeGolem); headAt(0, 10, 0);
        this.part(this.head, 'runic-brow', b => b.ellipsoid(0, 0, 0, 2.6, 2.1, 2.3, 0x8a99a7)
          .box(-2, 0, 2, 2, 0, 2, 0x475e70).set(-1, 0, 2, glow(0x8ff4ff)).set(1, 0, 2, glow(0x8ff4ff))
          .ellipsoid(-0.6, 2, 0, 2.5, 1, 2.2, 0x88a478));
        this.campIdle = (_, beat) => { this.head.rotation.y = beat * 0.14; };
        break;
      case 'red_buff':
        this.part(this.body, 'roots-and-canopy', emberTreant); headAt(0, 10, 1);
        this.part(this.head, 'bark-mask', b => b.ellipsoid(0, 0, 0, 2.9, 2.5, 2.5, 0xa17657)
          .box(-2, 0, 2, 2, 1, 2, 0x4f3435)
          .stroke([[-2, 1, 3], [-1, 0, 3]], glow(0xffc458)).stroke([[2, 1, 3], [1, 0, 3]], glow(0xffc458)));
        this.campIdle = (_, beat) => {
          this.body.scale.y = 1 + beat * 0.028;
          this.head.rotation.x = 0.09 * beat - 0.18 * this.roar;
        };
        break;
      case 'gromp':
        this.part(this.body, 'mushroom-haunches', frog); headAt(0, 4, 2);
        this.part(this.head, 'wide-frog-grin', b => {
          b.ellipsoid(0, 0, 1, 4.75, 2.4, 2.9, 0xa58aa7).stroke([[-3, 0, 3], [0, -1, 4], [3, 0, 3]], 0x705b77);
          for (const s of [-1,1]) b.sphere(3*s, 2, 1, 1.8, 0xa9a773).set(3*s, 2, 3, glow(0xffdf6c)).set(3*s, 3, 2, 0x54475c);
        });
        this.campIdle = (t, beat) => {
          const hop = Math.max(0, Math.sin(t * 3.4)) ** 2;
          this.body.position.y = hop * 0.15;
          this.body.scale.set(1 - 0.045 * beat, 1 + 0.07 * beat, 1 - 0.045 * beat);
          this.head.rotation.x = -0.12 * hop;
        };
        break;
      case 'wolves': {
        this.part(this.body, 'wolf-pelt', b => {
          b.ellipsoid(0, 4, -1, 3.15, 2.9, 5.0, 0x68687d);
          lock(b, [[0, 4, -4, 2], [1, 5, -7, 1.65], [1, 7, -9, 0.65]], 0x5a586a, 0x958697);
          for (const s of [-1,1]) for (const z of [-3,2])
            b.stroke([[s*2, 4, z], [s*3, 2, z-1], [s*3, 0, z]], 0x595567, 1).set(s*3,0,z+1,0x928595);
        });
        headAt(-2, 7, 3); this.head.rotation.y = -0.24;
        this.part(this.head, 'dusk-head', b => wolfHead(b, false));
        const twin = this.joint(this.body, 'secondHead', 2.1, 6.4, 2.9); twin.rotation.y = 0.33;
        this.part(twin, 'ash-head', b => wolfHead(b, true));
        this.campIdle = (t, beat) => {
          this.head.rotation.y = -0.24 + 0.18 * beat;
          twin.rotation.y = 0.33 + 0.21 * Math.sin(t * 2.1 + 1);
          this.head.rotation.x = -0.08 - this.roar * 0.30;
        };
        break;
      }
      case 'raptors':
        this.part(this.body, 'scarlet-plumage', bird); headAt(0, 7, 2);
        this.part(this.head, 'hooked-beak', b => {
          b.ellipsoid(0, 1, 0, 2.7, 2.7, 2.8, 0xc2574a);
          lock(b, [[0, 1, 2, 1.9], [0, 1, 4, 1.4], [0, 0, 5, 0.7]], 0xd79a58, 0xf4c477);
          for (const s of [-1,1]) b.set(s*2, 2, 2, glow(0xffbb52)).stroke([[s, 3, 0], [s*2, 5, -2]], 0xf08651, 1);
          lock(b, [[0, 3, -1, 1.6], [0, 5, -3, 1.25], [0, 7, -5, 0.6]], 0xb84145, 0xfca75d);
        });
        this.campIdle = (t, beat) => {
          this.head.rotation.x = 0.32 * Math.max(0, beat) ** 3;
          this.body.rotation.z = 0.075 * Math.sin(t * 3.4);
        };
        break;
      case 'krugs': {
        this.part(this.body, 'ancient-shell', krugBoulders);
        const twin = this.joint(this.body, 'hatchling', 7, 0, 4.2); twin.scale.setScalar(0.57); twin.rotation.y = 0.45;
        this.part(twin, 'ancient-shell', krugBoulders);
        this.campIdle = (t, beat) => {
          this.body.rotation.z = 0.045 * beat;
          twin.position.y = 0.085 * Math.max(0, Math.sin(t * 5.2));
          twin.rotation.z = -0.15 * beat;
        };
        break;
      }
      case 'scuttle': {
        this.part(this.body, 'river-carapace', riverCrab);
        const claws = [-1, 1].map(s => {
          const claw = this.joint(this.body, s < 0 ? 'clawR' : 'clawL', s*3, 2, 2);
          this.part(claw, 'river-pincer-' + s, b => {
            lock(b, [[0, 0, 0, 1.2], [s*2, 1, 2, 1.8], [s*3, 2, 4, 1.1], [s*2, 2, 5, 0.6]], 0x3d817a, 0xafe2b4);
            b.stroke([[s, 1, 2], [0, 1, 3], [s, 2, 4]], 0xe1dfa8);
          });
          return claw;
        });
        this.campIdle = (_, beat) => {
          claws[0]!.rotation.y = -0.25 * beat; claws[1]!.rotation.y = 0.25 * beat;
          this.body.rotation.z = 0.05 * beat;
        };
        break;
      }
      case 'voidgrubs': {
        const placements = options.single ? [[0, 0, 0]] as const : [[0, 4, 0], [-5, -3, -.55], [5, -3, .55]] as const;
        const larvae = placements.map(([x, z, yaw], i) => {
          const grub = this.joint(this.body, 'voidgrub-' + i, x, 0, z);
          this.part(grub, 'segmented-carapace', voidgrub);
          return { grub, yaw, phase: i * Math.PI * 2 / 3 };
        });
        this.campIdle = t => {
          for (const { grub, yaw, phase } of larvae) {
            const pulse = Math.sin(t * 2.8 + phase);
            grub.rotation.y = yaw + .12 * pulse;
            grub.scale.set(1 - .035 * pulse, 1 + .08 * pulse, 1 + .035 * pulse);
            grub.position.y = .025 * (1 + pulse);
          }
        };
        break;
      }
      case 'herald': {
        this.part(this.body, 'void-eye-carapace', heraldShell); headAt(0, 5, 4);
        this.part(this.head, 'visor', b => {
          b.ellipsoid(0, 0, 0, 3.15, 2.55, 2.7, 0x786888);
          jewel(b, 0, 0, 2, 2, 2, 1, obsidian, amethyst); b.set(0, 0, 4, voidLight);
        });
        const eye = this.joint(this.body, 'dorsal-eye', 0, 10, -1);
        this.part(eye, 'slit-iris', b => b.ellipsoid(0, 0, 0, 2.7, 0.9, 1.9, glow(0xd462ec))
          .box(0, 0, -1, 0, 1, 1, 0x48244e).set(-1, 1, 0, 0xffdcff));
        const iris = this.materials.get(0xd462ec);
        const pinchers = [-1, 1].map(s => {
          const claw = this.joint(this.body, s === 1 ? 'clawL' : 'clawR', s * 4, 5, 2);
          this.part(claw, 'pincer-' + s, b => {
            lock(b, [[0, 0, 0, 2.3], [s*3, -1, 2, 2.8], [s*4, 0, 4, 2.2], [s*4, 2, 6, 1.4], [s*3, 4, 7, 0.65]], violet, lilac);
          });
          const thumb = this.joint(claw, 'pincer-thumb-' + s, s*2, -1, 3);
          this.part(thumb, 'inner-talon-' + s, b => lock(b,
            [[0, 0, 0, 1.6], [-s, 1, 2, 1.2], [0, 3, 3, 0.65]], amethyst, bone));
          return { claw, thumb, s };
        });
        this.campIdle = (t, beat) => {
          const snap = Math.max(0, Math.sin(t * 3.2)) ** 4;
          eye.scale.z = 0.85 + 0.15 * beat;
          iris.emissiveIntensity = 1.7 + 0.7 * beat;
          for (const { claw, thumb, s } of pinchers) {
            claw.rotation.y = s * (0.10 * beat - 0.14 * this.roar);
            thumb.rotation.y = s * (-0.48 + 0.70 * snap);
          }
        };
        break;
      }
      case 'baron':
        this.part(this.body, 'coils-and-bone-scythes', baronCoil); headAt(0, 17.5, 1);
        this.part(this.head, 'six-eyed-crown', baronHead);
        this.jaw = this.joint(this.head, 'jaw', 0, -1.1, 0);
        this.part(this.jaw, 'serpent-jaw', b => b.ellipsoid(0, -1, 2, 2.5, 1.1, 2.9, violet)
          .set(0,-1,4,voidLight).set(-2,0,3,bone).set(2,0,3,bone));
        break;
      case 'elemental_dragon':
      case 'elder_dragon': {
        const p = DRAGON_COLORS[brood];
        this.part(this.body, 'armoured-neck-and-tail', b => dragonBody(b, brood, p)); headAt(0, 13, 6);
        this.part(this.head, 'crowned-skull', b => dragonHead(b, brood, p));
        this.jaw = this.joint(this.head, 'jaw', 0, -0.8, 0);
        this.part(this.jaw, 'dragon-jaw', b => b.ellipsoid(0,-1,2.6,2.2,1.1,3,p.rim)
          .box(-1,0,2,1,0,4,glow(p.core)).set(-1,0,5,bone).set(1,0,5,bone));
        const wing = (s: number, rear: boolean) => {
          const name = (rear ? 'wingRear' : 'wing') + (s === 1 ? 'L' : 'R');
          const joint = this.joint(this.body,name,s * 3,rear ? 6 : 8,rear ? -4 : 1);
          this.part(joint, name + '-membrane', b => dragonWing(b, brood, s, rear));
          if (rear) joint.rotation.y = s * 0.32;
          return joint;
        };
        this.wingL = wing(1,false); this.wingR = wing(-1,false);
        if (kind === 'elder_dragon') { this.wingRearL = wing(1,true); this.wingRearR = wing(-1,true); }
        break;
      }
    }
    this.update(0);
  }

  setRoar(amount: number) {
    const next = Math.min(1, Math.max(0, amount));
    if (this.roar === next) return;
    this.roar = next;
    this.update(this.time);
  }
  override update(t: number) {
    super.update(t); this.time = t;
    const beat = Math.sin(t * 2.6);
    this.campIdle?.(t, beat);
    if (this.aura) {
      this.aura.rotation.y = t * 0.7;
      this.aura.position.y = (this.kind === 'blue_buff' ? 14 * this.unit : 0.04) + beat * 0.035;
      if (this.kind === 'blue_buff') this.aura.rotation.z = 0.13;
    }
    if (this.wingL && this.wingR) {
      this.wingL.rotation.z = 0.12 + beat * 0.24; this.wingR.rotation.z = -this.wingL.rotation.z;
      if (this.wingRearL && this.wingRearR) {
        this.wingRearL.rotation.z = 0.03 + Math.sin(t * 2.6 - 0.65) * 0.21;
        this.wingRearR.rotation.z = -this.wingRearL.rotation.z;
      }
    }
    if (this.jaw) {
      this.head.rotation.x = -0.12 - this.roar * 0.48 + 0.035 * beat;
      this.jaw.rotation.x = 0.13 + this.roar * 0.55;
    }
  }
}
export const createMonsterRig = (kind: MonsterKind, options?: MonsterOptions) => new MonsterRig(kind, options);
