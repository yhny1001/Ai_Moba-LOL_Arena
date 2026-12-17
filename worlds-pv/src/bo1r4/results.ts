import type {CalculateMetadataFunction} from 'remotion';
import type reportFile from '../../public/game2/data/bo1r4_postgame_data.json';
import type {Seat} from '../game2/roster';
import {asset} from '../game2/graphics';

export type Bo1Report = typeof reportFile;
export type Bo1ReplayDetails = {
  matchId: string;
  tickRateHz: number;
  inventory: Record<Seat, (string | null)[]>;
  items: Record<string, {name: string; icon: string}>;
  banNames: Record<string, string>;
  soulTicks: number[];
  clutchTicks: number[];
};
export type Bo1Match = {report: Bo1Report; replay: Bo1ReplayDetails};
export type Bo1OutroProps = {
  match?: Bo1Match;
  stingerCutFrame?: number;
  endingStartFrame?: number;
  endingFrames?: number;
  muteDefaultAudio?: boolean;
};

export const loadBo1R4: CalculateMetadataFunction<Bo1OutroProps> = async ({props, abortSignal}) => {
  const read = async <T,>(name: string): Promise<T> => {
    const result = await fetch(asset('data/' + name), {signal: abortSignal});
    if (!result.ok) throw new Error(name + ' returned HTTP ' + result.status);
    return result.json();
  };
  const [report, replay] = await Promise.all([
    read<Bo1Report>('bo1r4_postgame_data.json'),
    read<Bo1ReplayDetails>('bo1r4_replay_details.json'),
  ]);
  const stingerCutFrame = props.stingerCutFrame ?? 775;
  const endingStartFrame = props.endingStartFrame ?? 1485;
  const endingFrames = props.endingFrames ?? 435;
  return {
    durationInFrames: endingStartFrame + endingFrames,
    props: {
      ...props,
      match: {report, replay},
      stingerCutFrame,
      endingStartFrame,
      endingFrames,
    },
  };
};
