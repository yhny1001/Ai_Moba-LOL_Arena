import { belveth, evelynn, masterYi, naafiri } from './m4-b-roster-jungle.js';
import { irelia, nilah, olaf, quinn, urgot } from './m4-b-roster-lanes.js';
import { nocturne, rammus, shyvana, trundle, udyr, warwick } from './m4-b-roster-forms.js';
import type { ChampionHooks } from './types.js';

export const m4FighterHooks: Readonly<Record<string, ChampionHooks>> = Object.freeze({
  belveth,
  evelynn,
  irelia,
  master_yi: masterYi,
  naafiri,
  nilah,
  nocturne,
  olaf,
  quinn,
  rammus,
  shyvana,
  trundle,
  udyr,
  urgot,
  warwick,
});
