import type { ChampionProfile } from '../data/champion-profile.js';
import * as T from 'three';
import { createWeaponModel } from '@arena/voxkit';

import { weaponTiles as tiles } from '../data/weapon-icons.js';
/** Render straight from the match rigs, in row order, for both packaged and custom catalogs. */
export function renderWeaponSheet(weapons: readonly Pick<ChampionProfile, 'weaponId' | 'class'>[]) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(100, 100);
  renderer.setClearColor(0, 0);
  const sheet = document.createElement('canvas');
  sheet.width = sheet.height = 800;
  const ctx = sheet.getContext('2d')!;
  const scene = new T.Scene(),
    sun = new T.DirectionalLight('#FFE8BD', 2.5);
  sun.position.set(-2, 4, 4);
  scene.add(sun, new T.HemisphereLight('#F2FAFF', '#B9A495', 1.6));
  try {
    weapons.forEach((c, i) => {
      const rig = createWeaponModel(c.weaponId, c.class);
      try {
        scene.add(rig.root);
        rig.root.rotation.z = -0.28;
        const box = new T.Box3().setFromObject(rig.root),
          center = box.getCenter(new T.Vector3()),
          size = box.getSize(new T.Vector3()),
          r = Math.max(size.x, size.y, size.z) * 0.61;
        const camera = new T.OrthographicCamera(-r, r, r, -r, 0.01, 12);
        camera.position.copy(center).add(new T.Vector3(0.7, 0.42, 2.6));
        camera.lookAt(center);
        renderer.render(scene, camera);
        ctx.drawImage(renderer.domElement, (i % 8) * 100, Math.floor(i / 8) * 100);
      } finally {
        rig.dispose();
      }
    });
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return sheet.toDataURL('image/webp', 0.94);
}

export function liveAtlas(catalog: readonly ChampionProfile[]) {
  const missing = [...new Map(catalog.filter(c => !tiles.has(c.weaponId)).map(c => [c.weaponId, c])).values()];
  if (!missing.length) return () => {};
  for (let start=0; start<missing.length; start+=64) {
    const page=missing.slice(start,start+64), url=renderWeaponSheet(page);
    page.forEach((c,i)=>tiles.set(c.weaponId,{url,position:((i%8)*100)/7+'% '+(Math.floor(i/8)*100)/7+'%'}));
  }
  return () => {
    for (const c of missing) tiles.delete(c.weaponId);
  };
}
