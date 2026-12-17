import { games, roster } from './scrim-snapshot.js';

// The training set belongs to these ten players, independent of display aliases and model picks.
export function scrimsFor(match) {
  const { blue, red } = match.teams;
  if (blue.roster === roster.blue && red.roster === roster.red) return games;
  if (blue.roster !== roster.red || red.roster !== roster.blue) return [];
  return games.map(game => ({
    ...game,
    winner: { blue: 'red', red: 'blue', draw: 'draw' }[game.winner],
    kills: { blue: game.kills.red, red: game.kills.blue },
  }));
}
