import { FAMILIES, sideOf, SIDES } from '@arena/protocol';
import type { MatchReplayPackage, Side } from '@arena/protocol';

export const WORLDS_SERIES = 'worlds-s1-grand-finals';
export const WORLDS_CAMPAIGN = 'worlds-s1-codex-scrim';

const showcaseNames = new Map([
  ['S1', 'S1'],
  [WORLDS_SERIES, 'Worlds S1 总决赛'],
  [WORLDS_CAMPAIGN, 'Worlds S1 训练营'],
  ['worlds-s2-grand-finals', 'Worlds S2 总决赛'],
  ['worlds-s2-invitational-finals', 'Worlds S2 邀请赛'],
  ['worlds-s2-v2-scrim', 'Worlds S2 训练营'],
  ['worlds-s2-invitational-scrim', 'Worlds S2 邀请赛训练营'],
  ['worlds-s16-all-stars', 'Worlds S16 全明星赛'],
  ['worlds-s16-10model-scrim', 'Worlds S16 十模型进化训练营'],
]);
export function tournamentName(id: string): string {
  const known = showcaseNames.get(id);
  if (known) return known;
  const sBo5Match = /^worlds-s16-s(\d+)(?:-[a-z0-9-]+)?-bo5-(\d+)$/i.exec(id);
  if (sBo5Match) return `Worlds S${sBo5Match[1]} · 第 ${Number(sBo5Match[2])} 轮 BO5`;
  const sBo1Match = /^worlds-s16-s(\d+)(?:-[a-z0-9-]+)?-gen(\d+)-showcase-bo1-([a-z0-9-]+)$/i.exec(id);
  if (sBo1Match) {
    const tag = sBo1Match[3]!.replace(/^opus-/, '');
    const genSuffix = Number(sBo1Match[2]) > 0 ? `G${sBo1Match[2]}` : '';
    return `Worlds S${sBo1Match[1]}${genSuffix} · 正式单场 (${tag})`;
  }
  const sCampMatch = /^worlds-s16-s(\d+)(?:-[a-z0-9-]+)?$/i.exec(id);
  if (sCampMatch) return `Worlds S${sCampMatch[1]} · 正式赛季`;
  const bo5Match = /^worlds-s16-v(\d+)-[a-z0-9-]+-bo5-(\d+)$/i.exec(id);
  if (bo5Match) return `Worlds S16 · V${bo5Match[1]} 第 ${Number(bo5Match[2])} 轮 BO5`;
  const bo1Match = /^worlds-s16-v(\d+)-[a-z0-9-]+-gen(\d+)-showcase-bo1-([a-z0-9-]+)$/i.exec(id);
  if (bo1Match) {
    const tag = bo1Match[3]!.replace(/^opus-/, '');
    return `Worlds S16 · V${bo1Match[1]}G${bo1Match[2]} 表演赛 (${tag})`;
  }
  const campMatch = /^worlds-s16-v(\d+)-[a-z0-9-]+$/i.exec(id);
  if (campMatch) return `Worlds S16 · V${campMatch[1]} 进化训练营`;
  return id;
}

export function isBo1Series(
  series?: { id?: string; bestOf?: number; format?: string },
  idFallback?: string,
): boolean {
  if (series?.bestOf === 1 || series?.format === 'bo1') return true;
  const id = series?.id ?? idFallback ?? '';
  return /(?:^|[-_])bo1(?:$|[-_])/i.test(id);
}

const worlds = {
  blue: { name: 'AML', tag: 'AML', crest: 'crest_aml' },
  red: { name: 'CNL', tag: 'CNL', crest: 'crest_cnl' },
};
const exhibition = {
  blue: { name: '湛蓝星潮', tag: 'ASTRA', crest: 'crest_blue' },
  red: { name: '绯烬赤焰', tag: 'EMBER', crest: 'crest_red' },
};
export const teamsFor = (seriesId?: string) =>
  seriesId === 'S1' || seriesId?.startsWith('S1-') || seriesId?.startsWith('worlds-') ? worlds : exhibition;

interface GameSides {
  gameNumber: number;
  sides?: Record<Side, Side>;
}
export interface GameResult extends GameSides {
  winner: Side;
  winningSquad?: Side;
}
export const oppositeSide = (side: Side): Side => side === 'blue' ? 'red' : 'blue';

export function sidesForGameNumber(gameNumber: number): Record<Side, Side> {
  return gameNumber % 2 === 0 ? { blue: 'red', red: 'blue' } : { blue: 'blue', red: 'red' };
}
export function sidesForReplay(replay: Pick<MatchReplayPackage, 'header'>, game?: Pick<GameSides, 'sides'>): Record<Side, Side> {
  if (game?.sides && SIDES.includes(game.sides.blue) && SIDES.includes(game.sides.red)) return game.sides;
  const blueSquad = sideOf(FAMILIES[replay.header.roster.B1.family].defaultSeat);
  return { blue: blueSquad, red: oppositeSide(blueSquad) };
}
export const sidesForSeriesGame = (game: GameSides): Record<Side, Side> => game.sides ?? sidesForGameNumber(game.gameNumber);
export const winningSquadOfGame = (game: GameResult): Side => game.winningSquad ?? sidesForSeriesGame(game)[game.winner];

export function teamsForMapSides(seriesId: string | undefined, sides: Record<Side, Side>) {
  const squads = teamsFor(seriesId);
  return { blue: squads[sides.blue], red: squads[sides.red] };
}
export function computeSeriesSquadScore(games: readonly GameResult[]): Record<Side, number> {
  const wins = { blue: 0, red: 0 };
  for (const game of games) wins[winningSquadOfGame(game)]++;
  return wins;
}
export function computePastMatchPoints({ currentGameNumber, currentSides, games = [], live }: {
  currentGameNumber: number;
  currentSides: Record<Side, Side>;
  games?: readonly GameResult[];
  live: boolean;
}): Record<Side, number> {
  const wins = live ? computeSeriesSquadScore(games.filter(g => g.gameNumber < currentGameNumber)) : { blue: 0, red: 0 };
  if (!live) for (let i = 1; i < currentGameNumber; i++) wins[i % 2 ? 'red' : 'blue']++;
  return { blue: wins[currentSides.blue], red: wins[currentSides.red] };
}
