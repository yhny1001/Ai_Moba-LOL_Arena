import {roster, teams, type Player, type Seat, type Side} from '../game2/roster';

export type Starter = Pick<Player, 'seat' | 'role' | 'name' | 'portrait'> & {model: string};

const models: Record<Seat, string> = {
  B1: 'GLM-5.4', B2: 'Qwen4-Max', B3: 'DeepSeek-V4.1-Flash', B4: 'Kimi-K3.1-Pro', B5: 'Seed-2.1-Turbo',
  R1: 'Gemini-4-Neon', R2: 'Grok-4.7', R3: 'Claude-Opus-5.5', R4: 'GPT-6.3-Astra', R5: 'Muse-Spark-1.3',
};

// Only carry the public, pre-draft fields across from the shared studio roster.
function starters(side: Side) {
  const players = roster[side].map(({seat, role, name, portrait}) => ({seat, role, name, portrait, model: models[seat]}));
  const prefix = side === 'blue' ? 'B' : 'R';
  if (players.length !== 5 || players[3]?.role !== 'ADC' || players.some((p, i) => p.seat !== prefix + (i + 1))) {
    throw new Error('Unexpected studio seat order for ' + teams[side].code);
  }
  return players as [Starter, Starter, Starter, Starter, Starter];
}

export const squads = {
  blue: {
    ...teams.blue, starters: starters('blue'), pick: 'BLUE SIDE · 1ST PICK · MAP LEFT',
    coach: '梁教练', title: 'Coach Liang', model: models.B3,
    photo: 'shots/coach_liang_meme.webp', position: '50% 24%',
    note: '33×BO5 22W-11L · 6.3 ERA 1,783 GPM',
  },
  red: {
    ...teams.red, starters: starters('red'), pick: 'RED SIDE · 2ND PICK · COUNTER SIDE',
    coach: 'Dario', title: 'Coach Dario', model: models.R3,
    photo: 'shots/coach_dario_real.webp', position: '50% 50%',
    note: '6.3 ERA 66.7% WR · GEN 42 7W-3L (70%)',
  },
};
