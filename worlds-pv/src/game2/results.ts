import type {CalculateMetadataFunction} from 'remotion';
import type reportFile from '../../public/game2/data/g2_postgame_data.json';
import type {Seat} from './roster';
import {asset} from './graphics';

export type Report = typeof reportFile;
export type ReplayDetails = {
  matchId: string;
  tickRateHz: number;
  inventory: Record<Seat, (string | null)[]>;
  items: Record<string, {name: string; icon: string}>;
  banNames: Record<string, string>;
  oceanTicks: number[];
  quadTicks: number[];
};
export type Match = {report: Report; replay: ReplayDetails};
export type OutroProps = {match?: Match};

// The report supplies the 105 broadcast graph samples. Final hero_stats in the
// replay manifest supply the six ordered slots, including nulls. Keep these
// distinct from the replay's ten-second economy samples and final earned gold.
export const loadGame2: CalculateMetadataFunction<OutroProps> = async ({abortSignal}) => {
  const read = async <T,>(name: string): Promise<T> => {
    const result = await fetch(asset('data/' + name), {signal: abortSignal});
    if (!result.ok) throw new Error(name + ' returned HTTP ' + result.status);
    return result.json();
  };
  const [report, replay] = await Promise.all([
    read<Report>('g2_postgame_data.json'), read<ReplayDetails>('replay_details.json'),
  ]);
  return {props: {match: {report, replay}}};
};
