import type { FamilyId } from '@arena/protocol';
import type { Group } from 'three';
import { glow } from './builder.js';
import type { VoxelMeshBuilder } from './builder.js';
import { gold, ivory } from './costumes.js';
import { hoop, jewel, lock, Sculpture } from './sculpt.js';

function rosette(b: VoxelMeshBuilder, daisy: boolean) {
  const count = daisy ? 12 : 5, radius = daisy ? 8 : 6.5;
  const edge = daisy ? 0xb94f24 : 0x9870a9, petal = daisy ? 0xfb812c : 0xdec3ef;
  const lit = daisy ? 0xffb356 : 0xffe9ff;
  for (let layer = 0; layer < (daisy ? 2 : 1); layer++) for (let i = 0; i < count; i++) {
    const t = 2 * Math.PI * (i + layer * 0.5) / count, cs = Math.cos(t), sn = Math.sin(t);
    const r = radius * (layer ? 0.65 : 1);
    for (let u = 1; u <= r; u++) {
      const w = Math.sin(Math.PI * u / (r + 1)) * (daisy ? 1.6 : 2.65);
      for (let v = -Math.round(w); v <= w; v++) {
        const x = Math.round(u * cs - v * sn), y = Math.round(u * sn + v * cs);
        const z = 1 + layer * 2 + Math.round((u / r) ** 2 * 1.3);
        b.box(x,y,z-2,x,y,z, v === -Math.round(w) ? edge : petal);
        if (v===0 && u>r/2) b.set(x,y,z+1,lit);
      }
    }
  }
  b.ellipsoid(0,0,3.8,daisy ? 2.5 : 1.7,daisy ? 2.5 : 1.7,1.4,daisy ? 0x9d4a2e : gold);
  b.set(-1,1,5,daisy ? 0xffbc64 : ivory);
}

function sleepMask(b: VoxelMeshBuilder) {
  const dark = 0x302b38;
  for (let x=-13;x<=13;x++) {
    const t=x/13, span=Math.sqrt(Math.max(0,1-t*t)), mid=-Math.abs(t)*1.8;
    const lo=Math.round(mid-span*3.9), hi=Math.round(mid+span*4.2);
    const z=Math.round(-2.6*t*t);
    for (let y=lo; y<=hi; y++) b.box(x,y,z-1,x,y,z,
      y===lo || y===hi || Math.abs(x)===13 ? 0xffe9dd : dark);
    if (x%2===0) b.set(x,lo-1,z-1,0xedd4ce);
  }
  for (const s of [-1,1]) {
    b.stroke([[s*3,1,1],[s*5,0,1],[s*7,-1,0],[s*9,0,0],[s*10,1,-1]],ivory);
    b.set(s*6,-2,0,ivory).set(s*9,-1,0,ivory);
  }
}

export function addJewellery(model: Sculpture, head: Group, id: FamilyId) {
  const fine = model.unit / 4;
  if (id==='claude' || id==='gpt') {
    const daisy=id==='claude';
    const pin=model.joint(head,'flowerPin',daisy ? 3.62 : 3.75,daisy ? 5.65 : 4.55,daisy ? 2.8 : 2.25);
    pin.rotation.set(-0.53,0.36,-0.14);
    model.part(pin,daisy ? 'chrysanthemum' : 'five-petal-silver-flower',b=>rosette(b,daisy),fine);
  } else if (id==='glm') {
    const mask=model.joint(head,'sleepMask',0,5.61,2.89);
    mask.rotation.x=-0.56;
    model.part(mask,'scalloped-embroidered-mask',sleepMask,fine);
  } else if (id==='kimi') {
    const pin=model.joint(head,'moonPin',3.65,4.88,2.9); pin.rotation.set(-0.48,0.3,-0.27);
    model.part(pin,'silver-crescent-and-sapphire',b=>{
      for(let x=-6;x<=6;x++) for(let y=-7;y<=7;y++) {
        if ((x/6)**2+(y/7)**2>1 || ((x+2)/5.6)**2+((y-2)/6.25)**2<1) continue;
        b.box(x,y,-1,x,y,1,0xbdb6c5).set(x,y,2,0xffedd7);
      }
      for(let i=0;i<6;i++) {
        const w=Math.floor(i*0.62);
        b.box(-w,5-i,1,w,5-i,2,gold);
        if(w>0) b.box(1-w,5-i,3,w-1,5-i,3,i%2 ? 0x33599a : 0x233a6c);
      }
      b.set(0,3,4,0x7ab8dc);
    },fine);
  } else if (id==='dpsk') {
    model.part(head,'curled-forelock',b=>lock(b,[[-3,25,-1,1.35],[-6,27,-1,1.35],[-6,30,-1,1.2],
      [-3,33,-1,1.1],[2,34,0,1.0],[6,33,1,0.9],[8,31,2,0.8],[7,30,2,0.7],[5,30,2,0.65]],
    0x3f59aa,0x7397e4),fine);
  } else if (id==='gemini') {
    const pin=model.joint(head,'starPin',3.55,4.6,3.18);pin.rotation.set(-0.43,0.2,-0.12);
    model.part(pin,'gilt-lozenge',b=>{
      jewel(b,0,0,0,4,7,1,0xc38e47,0xffdb84);
      jewel(b,0,0,2,3,5,1,0x714b9c,0xbd8be9);
    },fine);
  } else if (id==='grok') {
    const crown=model.joint(head,'crownArches',0,7.03,0);
    model.part(crown,'gilt-filigree',b=>{
      for(const s of [-1,1]){
        b.stroke([[s*6,0,1],[s*7,4,0],[s*5,7,-1],[s*3,7,0],[0,5,1]],gold);
        b.stroke([[s*5,1,3],[s*4,5,4],[s*2,6,5],[0,5,5]],0xe6ae59);
      }
      jewel(b,0,4,6,2,3,1,0xac7147,glow(0xe95560));
    },fine);
  } else if (id==='qwen') {
    const hat=model.joint(head,'hatCockade',-2.40,7.03,0.65);
    hat.rotation.z=0.49;
    model.part(hat,'pleated-silk-cockade',b=>{
      hoop(b,[0,0,0],8.25,6.45,'xz',0xf4d8c5);
      for(let i=0;i<14;i++){
        const t=i*Math.PI/7;
        b.stroke([[8*Math.cos(t),0,6*Math.sin(t)],[9*Math.cos(t),-1,7*Math.sin(t)]],ivory);
      }
    },fine);
  }
}
