import type { ChampionClass, Side } from '@arena/protocol';
import { Color, type Group } from 'three';
import { glow } from './builder.js';
import { gold, ivory } from './costumes.js';
import type { Costume } from './costumes.js';
import { hoop, jewel, lock, SIDE_COLOR } from './sculpt.js';
import type { Sculpture, Sculpt } from './sculpt.js';

type Carrier = Sculpture & { body: Group; head: Group; armL: Group; armR: Group };

/** Pivots use the family grid. Carve each rigid piece on its half-size costume grid. */
export function attachClassGear(rig: Carrier, role: ChampionClass, p: Costume, side: Side) {
  const emission = side === 'blue' ? 0x52ddff : 0xff667e;
  const dyed = (pigment: number, tint: number, amount: number) =>
    new Color(pigment).lerp(new Color(tint), amount).getHex();
  const light = glow(SIDE_COLOR[side], emission);
  const mount = (parent: Group, name: string, x: number, y: number, z: number, shape: Sculpt) => {
    const pivot = rig.joint(parent, name, x, y, z);
    rig.part(pivot, role + '/' + name + '/' + side, shape, rig.unit / 2);
    return pivot;
  };
  const pauldron = (sign: number, notched: boolean) => {
    const name = sign === 1 ? 'left-pauldron' : 'right-pauldron';
    const steel = dyed(p.skirt, 0x607b89, 0.55), silver = dyed(p.coat, 0x9eb9cb, 0.62);
    const plate = mount(sign === 1 ? rig.armL : rig.armR, name, sign * 2.45, -0.25, 1.6, b => {
      b.ellipsoid(0, -1, 0, 4.6, 2, 3.4, steel)
        .ellipsoid(0, 0, 0, 4.9, 2, 3.7, p.piping)
        .ellipsoid(0, 1, 0, 4.6, 2.6, 3.6, silver);
      b.stroke([[sign * 4, 0, 2], [sign * 3, -1, 3], [0, -1, 4]], gold);
      if (notched) {
        b.clearBox(0, 1, 1, 2, 4, 4);
        lock(b, [[1, 2, -1, 2], [4, 4, -2, 1.5], [7, 5, -2, 0.7]], steel, gold);
      }
      b.set(sign * 4, 1, 0, light).set(0, 1, 3, gold);
    });
    plate.rotation.z = -sign * 0.2;
  };
  let animate: (t: number) => void;
  switch (role) {
    case 'Tank': {
      pauldron(1, false);
      pauldron(-1, false);
      const shield = mount(rig.body, 'tower-shield', 0, 3.6, -5.0, b => {
        // Six-sided outline with a raised rim, sloping facets and a central spine.
        for (let y = -10; y <= 10; y++) {
          const width = Math.min(8, 2 + y + 10, 11 - Math.max(0, y - 4));
          for (let x = -width; x <= width; x++) {
            const ridge = Math.floor((width - Math.abs(x)) / 3);
            const rim = Math.abs(x) === width || y === 10 || y === -10;
            b.box(x, y, -ridge, x, y, 1, rim ? gold : x < 0 ? p.piping : p.skirt);
          }
        }
        for (const s of [-1, 1]) b.stroke([[s * 5, 4, -2], [s * 3, 1, -3], [0, -2, -3]], light);
        jewel(b, 0, 2, -3, 2, 4, 1, light, ivory);
      });
      animate = t => { shield.rotation.x = -0.12 + 0.035 * Math.sin(2 * t); };
      break;
    }
    case 'Assassin': {
      const silk = dyed(0x92364f, p.skirt, 0.16), hem = dyed(0xe06d68, p.piping, 0.25);
      const scarf = mount(rig.body, 'wind-scarf', 0, 3.25, -1, b => {
        b.ellipsoid(0, 0, 1, 4, 1.8, 3.6, silk);
        // Offset both ribbons downwind; the shorter fork falls below the crest.
        for (const fork of [0, 1]) {
          const length = fork ? 14 : 19;
          for (let i = 0; i <= length; i++) {
            const y = Math.round((fork ? -2 : 3) + 2.4 * Math.sin(i * 0.45) + i * 0.18);
            const z = -Math.round(i * (fork ? 0.86 : 0.55));
            const width = i > length - 3 ? 1 : 3;
            b.box(i, y - width, z, i, y, z, silk).set(i, y, z, i === length - 4 ? light : hem);
          }
        }
      });
      mount(rig.body, 'crossed-sheaths', 0, 0.25, -4.1, b => {
        for (const s of [-1, 1]) {
          const z = s;
          b.stroke([[-s * 8, -3, z], [s * 4, 3, z]], p.skirt, 1)
            .stroke([[s * 3, 4, z], [s * 6, 2, z]], gold)
            .stroke([[s * 5, 4, z], [s * 8, 6, z]], hem, 1).set(s * 8, 6, z + 1, light);
          b.set(-s * 7, -3, z + 1, gold);
        }
      });
      animate = t => { scarf.rotation.y = 0.12 * Math.sin(t * 3.7); scarf.rotation.x = 0.07 * Math.sin(t * 4.2); };
      break;
    }
    case 'Mage': {
      const halo = mount(rig.body, 'runic-halo', 0, 6.8, -5.2, b => {
        hoop(b, [0, 0, 0], 12, 12, 'xy', gold);
        for (let i = 0; i < 8; i++) {
          const a = i * Math.PI / 4, x = Math.round(12 * Math.cos(a)), y = Math.round(12 * Math.sin(a));
          jewel(b, x, y, 0, 1, 2, 1, p.piping, light);
        }
      });
      const book = mount(rig.body, 'floating-grimoire', 6.45, 3.8, 0.5, b => {
        for (const s of [-1, 1]) for (let i = 1; i <= 4; i++) {
          const z = Math.floor(i / 2), x = s * i;
          b.box(x, -3, z - 1, x, 3, z, p.skirt).box(x, -2, z + 1, x, 3, z + 1, ivory);
          b.set(x, 1, z + 1, i % 2 ? p.piping : light).set(x, -1, z + 1, gold);
        }
        b.box(0, -3, -1, 0, 3, 0, gold).box(1, -4, 0, 1, -3, 0, light);
      });
      animate = t => {
        halo.rotation.z = t * 0.38;
        book.position.y = (3.8 + 0.45 * Math.sin(2.6 * t)) * rig.unit;
        book.rotation.set(-0.34, -0.24, 0.10 * Math.sin(1.8 * t));
      };
      break;
    }
    case 'Marksman': {
      const quiver = mount(rig.body, 'arrow-quiver', 0.7, 3.8, -5, b => {
        b.cylinder(0, -7, 3, 0, 3, 0x80543e).cylinder(0, -6, -5, 0, 3.2, p.piping)
          .cylinder(0, 3, 4, 0, 3.4, gold).disc(0, 4, 0, 2.2, p.skirt);
        for (const [x, z, h] of [[-1, -1, 11], [1, 1, 13], [2, -1, 9]] as const) {
          b.box(x, 5, z, x, h, z, gold);
          for (const s of [-1, 1]) b.stroke([[x, h - 2, z], [x + s, h - 1, z], [x + s, h, z]], ivory);
          b.set(x, h, z, light);
        }
      });
      mount(rig.head, 'precision-visor', 0, 2.8, 3.9, b => {
        b.box(1, -1, 0, 6, 1, 0, p.skirt).box(2, 0, 1, 5, 1, 1, light)
          .stroke([[6, 1, 0], [8, 1, -2], [8, 1, -5]], gold).set(3, 1, 2, ivory);
      });
      animate = t => { quiver.rotation.z = -0.54 + 0.035 * Math.sin(t * 2.3); };
      break;
    }
    case 'Fighter': {
      pauldron(1, true);
      const wool = dyed(0xa73e46, p.skirt, 0.21), fold = dyed(0x693744, p.skirt, 0.28);
      const cape = mount(rig.body, 'split-mantle', 0, 4.0, -4.0, b => {
        for (let row = 0; row <= 11; row++) {
          const z = -Math.round(row * 0.56);
          const edge = 5 + Math.floor(row * 0.68);
          for (const s of [-1, 1]) for (let i = Math.max(0, row - 5); i <= edge; i++) {
            if (row > 8 && row + (i % 4) > 12) continue;
            b.set(s * i, -row, z - Math.floor(i / 5), i === edge ? gold : i % 4 === 0 ? fold : wool);
          }
        }
      });
      animate = t => { cape.rotation.x = 0.13 + 0.10 * Math.sin(t * 2.8); cape.rotation.z = 0.05 * Math.cos(t * 2.1); };
      break;
    }
    case 'Support': {
      mount(rig.body, 'crystal-winglets', 0, 3.2, -3.8, b => {
        for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
          const x = 3 + i * 3, y = 1 + i * 2;
          lock(b, [[s * 2, 0, 0, 1.6], [s * x, y, 0, 2], [s * (x + 4), y + 2 + i * 2, -i, 0.6]],
            p.piping, ivory);
          b.stroke([[s * x, y, 1], [s * (x + 3), y + 1 + i * 2, 1 - i]], light);
        }
      });
      const lantern = mount(rig.body, 'spirit-lantern', 6.6, 4, 0, b => {
        hoop(b, [0, 4, 0], 1.5, 2, 'xy', gold);
        b.disc(0, 3, 0, 3.4, p.skirt).disc(0, 4, 0, 2.3, gold).disc(0, -3, 0, 2.7, p.skirt);
        for (const x of [-3, 3]) b.stroke([[x, 3, 0], [x, -1, 0], [x * 0.5, -3, 0]], gold);
        jewel(b, 0, 0, 0, 2, 3, 2, light, glow(ivory, emission));
        b.set(0, -4, 0, gold).set(0, -5, 0, light);
      });
      animate = t => {
        lantern.position.set(6.6 + 0.6 * Math.cos(t * 1.7), 4 + 0.48 * Math.sin(t * 2.8),
          0.6 + 1.4 * Math.sin(t * 1.7)).multiplyScalar(rig.unit);
        lantern.rotation.y = t * 0.7;
      };
      break;
    }
  }
  const trim = rig.materials.get(emission);
  return (t: number, castPulse: number) => {
    animate(t);
    trim.emissiveIntensity = 1 + castPulse * 2.8;
  };
}
