import type { ChampionHooks } from './types.js';
import { darius } from './darius.js';
import { malphite } from './malphite.js';
import { aatrox } from './aatrox.js';
import { leeSin } from './lee-sin.js';
import { pyke } from './pyke.js';
import { yasuo } from './yasuo.js';
import { orianna } from './orianna.js';
import { zed } from './zed.js';
import { vayne } from './vayne.js';
import { caitlyn } from './caitlyn.js';
import { thresh } from './thresh.js';
import { lux } from './lux.js';

import { garen } from './garen.js';
import { nasus } from './nasus.js';
import { veigar } from './veigar.js';
import { renekton } from './renekton.js';
import { jhin } from './jhin.js';
import { ahri } from './ahri.js';
import { annie } from './annie.js';
import { jinx } from './jinx.js';
import { katarina } from './katarina.js';
import { yone } from './yone.js';
import { braum } from './braum.js';
import { kennen } from './kennen.js';
import { tryndamere } from './tryndamere.js';
import { velKoz } from './vel-koz.js';
import { senna } from './senna.js';
import { karma } from './karma.js';
import { nidalee } from './hunter-traps.js';
import { ekko } from './ekko.js';
import { elise } from './elise.js';
import { sivir } from './sivir.js';
import { twitch } from './twitch.js';
import { volibear } from './volibear.js';
import { xinZhao } from './xin-zhao.js';
import { gnar } from './gnar.js';
import { gwen } from './gwen.js';
import { kindred } from './kindred.js';
import { milio } from './milio.js';

import { akshan } from './akshan.js';
import { ambessa } from './ambessa.js';
import { azir } from './azir.js';
import { briar } from './briar.js';
import { gangplank } from './gangplank.js';
import { heimerdinger } from './heimerdinger.js';
import { illaoi } from './illaoi.js';
import { ivern } from './ivern.js';
import { kalista } from './kalista.js';
import { karthus } from './karthus.js';
import { kayle } from './kayle.js';
import { kled } from './kled.js';
import { ksante } from './ksante.js';
import { locke } from './locke.js';
import { malzahar } from './malzahar.js';
import { mel } from './mel.js';
import { qiyana } from './qiyana.js';
import { rengar } from './rengar.js';
import { tahmKench } from './tahm-kench.js';
import { taric } from './taric.js';
import { yunara } from './yunara.js';
import { zaahen } from './zaahen.js';
import { zilean } from './zilean.js';
import { galio } from './galio.js';
import { lulu } from './lulu.js';
import { poppy } from './poppy.js';
import { vi } from './vi.js';
import { varus } from './varus.js';
import { zoe } from './zoe.js';
import { m4AreaHooks } from './m4-a-roster.js';
import { m4FighterHooks } from './m4-b-roster.js';
import { m23TopFighterHooks } from './m23-top-fighters.js';
import { m23JungleHooks } from './m23-jungle.js';
import { m23MidHooks } from './m23-mid.js';
import { m23BotSupportHooks } from './m23-bot-support.js';

export const championHooks: Readonly<Record<string, ChampionHooks | undefined>> = Object.freeze({
  darius, malphite, aatrox, lee_sin: leeSin, pyke, yasuo, orianna, zed, vayne, caitlyn, thresh, lux,
  garen, nasus, veigar, renekton, jhin, ahri, annie, jinx, katarina, yone, braum, kennen, tryndamere, vel_koz: velKoz, senna, sivir, twitch, ekko, elise, kindred, nidalee, karma, volibear, gwen, gnar, xin_zhao: xinZhao, milio,
  akshan, ambessa, azir, briar, gangplank, heimerdinger, illaoi, ivern, kalista, karthus, kayle, kled,
  ksante, locke, malzahar, mel, qiyana, rengar, tahm_kench: tahmKench, taric, yunara, zaahen, zilean, zoe,
  galio,
  lulu,
  poppy,
  vi,
  varus,
  ...m4AreaHooks, ...m4FighterHooks,
  ...m23TopFighterHooks, ...m23JungleHooks, ...m23MidHooks, ...m23BotSupportHooks,
});
export const HOMING_P01_CHAMPIONS = Object.freeze(Object.keys(championHooks).filter(id => championHooks[id]?.homingP01).sort());
