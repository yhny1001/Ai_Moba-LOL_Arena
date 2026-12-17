import archive from './record-snapshot.js';

const sides = ['blue', 'red'];

// The named series is tied to the two player rosters, independently of their drafted models.
const seriesRosters = archive.find(game => game.id === 'rift-v1-5-showcase').teams;

function nameSeries(record) {
  if (!sides.every(side => record.teams[side].roster === seriesRosters[side].roster)) return record;
  const teams = {
    blue: {...record.teams.blue, name:'AML'},
    red: {...record.teams.red, name:'CNL'},
  };
  const frames = record.frames.map(frame => ({...frame, events:frame.events.map(event => {
    if (!['structure_down','game_over'].includes(event.type) || !teams[event.side]) return event;
    const prefix = record.teams[event.side].name + ' ';
    return event.text.startsWith(prefix) ? {...event, text:teams[event.side].name + ' ' + event.text.slice(prefix.length)} : event;
  })}));
  return {...record, teams, title:'CNL VS AML', frames};
}

export function teamLocation(text, teams) {
  return text.replace(/(上路|中路|下路)?(蓝方|红方)/g, (_,lane,side) =>
    ' '+teams[side==='蓝方'?'blue':'red'].name+' '+(lane || '')).trim();
}

function withModelLabel(entry) {
  if (/(?:^|\/)deepseek-v4\.1-flash(?:-1017)?$/i.test(entry.heroId)) {
    const name = 'DeepSeek V4.1 Flash';
    return {...entry, hero:name, short:name};
  }
  const gemma = /^Gemma[- ]4[- ](E[24]B)(?:[- ]it)?$/i.exec(entry.hero);
  if (gemma) {
    // Totals include embedding tables: https://gemma.ai/models/gemma-4/model-card/#dense-models
    const size = gemma[1].toUpperCase() === 'E2B' ? '5.1B' : '8B';
    return {...entry, hero:'Gemma 4 · ' + size, short:size};
  }
  const sized = /^(.*?)\s+(?:·\s+)?(\d+(?:\.\d+)?B)(?:\s+A\d+(?:\.\d+)?B)?$/i.exec(entry.hero);
  if (!sized) return entry;
  const [, model, size] = sized;
  return { ...entry, hero: model + ' · ' + size.toUpperCase(), short: size.toUpperCase() };
}

function unpack(record) {
  record = nameSeries(record);
  record = { ...record, players: record.players.map(withModelLabel), draft: record.draft.map(withModelLabel) };
  const seatList = record.players.map(player => player.seat);
  const bySeat = getValue => Object.fromEntries(seatList.map((seat, index) => [seat, getValue(index)]));
  const frames = record.frames.map(({ turn, rows, events }) => {
    const stats = bySeat(i => {
      const [, , level, gold, k, d, a, itemIds] = rows[i];
      return { level, gold, k, d, a, items: itemIds.map(index => record.itemNames[index]) };
    });
    const total = (side, key) => record.players.reduce((sum, p) => sum + (p.side === side ? stats[p.seat][key] : 0), 0);
    const displayEvents = events.map(event => {
      if (event.place) return {...event, place:teamLocation(event.place,record.teams)};
      if (event.type==='structure_down') return {...event, text:teamLocation(event.text,record.teams)};
      return event;
    });
    return { turn, events:displayEvents, stats, blueGold: total('blue','gold'), redGold: total('red','gold'),
      kills: sides.map(side => total(side,'k')), damage: bySeat(i => rows[i][8]),
      positions: bySeat(i => rows[i][0]), hp: bySeat(i => rows[i][1]), items: bySeat(i => rows[i][7].length) };
  });
  // Prefer a turn with several takedowns, then the most damage to heroes during that turn.
  function combatOrder(frame) {
    return [frame.events.filter(event => event.type === 'kill').length,
      Object.values(frame.damage).reduce((sum, damage) => sum + damage, 0)];
  }
  const highlight = frames.slice(1).reduce((best, frame) => {
    const [kills, damage] = combatOrder(frame);
    const [bestKills, bestDamage] = combatOrder(best);
    return kills > bestKills || (kills === bestKills && damage > bestDamage) ? frame : best;
  });
  const winnerRoster = record.players.filter(p => p.side === record.winner);
  const mvp = winnerRoster.reduce((best, p) => !best || p.rating > best.rating ? p : best, null);
  return { ...record, frames, highlight, mvp };
}

export const games = archive.map(unpack).sort((a, b) => a.date.localeCompare(b.date));
export const defaultGameId = 'rift-v1-5-showcase';

export function readCurrentGame() {
  try {
    if (new URLSearchParams(location.search).get('match') !== 'current') return null;
    const raw = sessionStorage.getItem('rift-broadcast-current');
    return raw ? unpack(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function priorGames(game) {
  return games.filter(previous => previous.id !== game.id && Date.parse(previous.date) < Date.parse(game.date));
}

export function priorMeetings(game) {
  const rosters = sides.map(side => game.teams[side].roster);
  return priorGames(game).filter(previous => sides.every(side => rosters.includes(previous.teams[side].roster)));
}
