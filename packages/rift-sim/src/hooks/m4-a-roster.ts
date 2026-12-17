import { aurelionSol, aurora, brand, kassadin, taliyah, vex, vladimir } from './m4-area-mages.js';
import { choGath, fiddlesticks, maokai, nunu, singed, teemo } from './m4-area-field.js';
import { yorick, ziggs } from './m4-area-siege.js';
import type { ChampionHooks } from './types.js';
export const m4AreaHooks = {
  aurelion_sol: aurelionSol,
  aurora,
  brand,
  cho_gath: choGath,
  fiddlesticks,
  kassadin,
  maokai,
  nunu,
  singed,
  taliyah,
  teemo,
  vex,
  vladimir,
  yorick,
  ziggs,
} satisfies Record<string, ChampionHooks>;
