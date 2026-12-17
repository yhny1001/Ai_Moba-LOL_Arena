import type { ChampionProfile } from '../data/champion-profile.js';
import { exportSegmentTiming, type ExportAudioPlan, type ExportAudioSegment, type SeatId } from '@arena/protocol';
import { bySeat } from '../data/catalog.js';
import { resolveBoard } from '../hud/autoBoard.js';
import type { CheckpointOptions } from './exportCheckpoints.js';
import type { ReplayIndex } from '../services/replayIndex.js';
import { BroadcastAudioTrack } from './audio.js';
import { audioAssetPath, contractPingGain, riftBed, voicePriority, type CombatCue, type CombatSpatial } from './audioContracts.js';
import { BroadcastFraming } from './broadcastFraming.js';
import { CombatCues } from './combatCues.js';
import { combatVariations, fightEnvelope, spatialMix } from './soundscape.js';
import { forEachCombatCue, forEachHitstopCue, matchPhaseAt } from './stageAudioBridge.js';
import { HITSTOP_MS, replayCinematics } from './timeline.js';

type Champions = Readonly<Record<SeatId, ChampionProfile>>;
export interface AudioOptions { fps?: number; includeAudio?: boolean }

const epsilon = 1e-9;
function nonnegative(n: number) { return Number.isFinite(n) && n >= 0; }

/** Simulate the capture cadence with the same CPU camera, combat projection and fight
 * envelope as the stage. Each clip owns its director history and transient mix. */
export function extractAudioPlan(index: ReplayIndex, champions: Champions, segments: readonly ExportAudioSegment[],
  { fps = 60, includeAudio = true, camera = 'auto', board = 'auto', seat: selected, zoom = 1, aspect = 16 / 9 }:
    AudioOptions & Partial<Pick<CheckpointOptions, 'camera' | 'board' | 'seat' | 'zoom'>> & { aspect?: number } = {}): ExportAudioPlan {
  if (!Number.isFinite(fps) || fps <= 0) throw new RangeError('Expected positive export fps');
  const plan: ExportAudioPlan = { durationSec: 0, bgmSamples: [], ambienceSegments: [], cues: [], segmentCutsSec: [] };
  const { durationTicks } = index.replay.header;
  const { marks } = replayCinematics(index,undefined,champions);
  const lines = includeAudio && new BroadcastAudioTrack(index);
  const baseHp = bySeat(id => champions[id].baseStats.health);
  for (const [i, segment] of segments.entries()) {
    const { startTick, endTick, outputStartSec, speed, finaleHoldSec = 0 } = segment;
    if (!nonnegative(startTick) || !nonnegative(endTick) || endTick < startTick || endTick > durationTicks ||
        !nonnegative(outputStartSec) || outputStartSec + epsilon < plan.durationSec ||
        !Number.isFinite(speed) || speed <= 0 || !nonnegative(finaleHoldSec)) throw new RangeError('Invalid export segment ' + i);
    const timing = exportSegmentTiming(segment);
    const length = timing.playSec + finaleHoldSec, endSec = outputStartSec + length;
    const firstFrame = Math.ceil(outputStartSec * fps - epsilon), endFrame = Math.ceil(endSec * fps - epsilon);
    if (!Number.isFinite(endSec) || !Number.isSafeInteger(endFrame)) throw new RangeError('Invalid export segment duration');
    const timeAt = (tick: number) => outputStartSec + timing.timeAt(tick);
    const adjacent = segments[i - 1]?.endTick === startTick && Math.abs(outputStartSec - plan.durationSec) < epsilon;
    if (i) plan.segmentCutsSec.push(outputStartSec);
    plan.durationSec = endSec;
    if (!lines) continue;

    const rift = index.riftChange;
    const weather = (start: number, end: number, element = false) => {
      if (end > start) plan.ambienceSegments.push({ startSec: start, endSec: end, asset: audioAssetPath(riftBed(element ? rift?.riftElement : undefined)) });
    };
    const shiftSec = !rift || rift.tick > endTick ? endSec : Math.max(outputStartSec, timeAt(rift.tick));
    weather(outputStartSec, shiftSec);
    weather(shiftSec, endSec, true);

    // Include a marker on a clip's first tick. A common endpoint in a continuous cut sounds once.
    let from = adjacent ? startTick : Math.ceil(startTick) - 1;
    lines.forEachLine(from, endTick, (cue, tick) => {
      const ping = cue === 'contract_ping';
      plan.cues.push({ tSec: timeAt(tick), layer: ping ? 'sfx' : 'voice', asset: audioAssetPath(cue), gain: ping ? contractPingGain : 1, pan: 0,
        ...(!ping && { priority: voicePriority[cue] }) });
    });
    const combat = new CombatCues(index, baseHp), framing = new BroadcastFraming(index, combat, champions);
    framing.zoom = zoom;
    framing.camera.aspect = aspect;
    framing.camera.updateProjectionMatrix();
    const vary = combatVariations();
    const emit = (cue: CombatCue, spatial: CombatSpatial, tick: number) => {
      const { gain, pan } = spatialMix(cue, spatial);
      if (gain) plan.cues.push({ tSec: timeAt(tick), layer: 'sfx', asset: audioAssetPath(cue), gain: vary(cue, gain, speed).trim, pan });
    };
    let envelope = { fight: 0, holdUntil: 0 }, nextSample = 0, previousSec = 0;
    const sampleBgm = () => {
      plan.bgmSamples.push({ tSec: outputStartSec + nextSample, phase: matchPhaseAt(index, timing.sample(nextSample).tick), fight: envelope.fight });
      nextSample += .25;
    };
    for (let frame = firstFrame; frame <= endFrame; frame++) {
      const sec = frame === endFrame ? length : Math.max(0, frame / fps - outputStartSec);
      const { tick, cinematicStrength, finaleSeconds } = timing.sample(sec);
      while (nextSample < sec - epsilon) sampleBgm();
      const seat = resolveBoard(board, index, tick, selected, camera).seat;
      const view = framing.sample(tick, frame === firstFrame ? 0 : sec - previousSec, camera, seat, index.frame(tick),
        { cinematic: true, cinematicStrength, finaleSeconds });
      envelope = fightEnvelope(view.viewportCombatHeat, envelope.fight, envelope.holdUntil, outputStartSec + sec);
      if (nextSample < length && nextSample <= sec + epsilon) sampleBgm();
      if (tick > from) {
        // Slow capture cadences can cross more than the 15-tick decoded impact window.
        for (let a = from; a < tick;) {
          const b = Math.min(tick, a + 12);
          forEachCombatCue(index, champions, a, b, b === tick ? view : { ...view, ...combat.sample(b) }, emit);
          a = b;
        }
        forEachHitstopCue(index, marks, from, tick, view, (spatial, at, hasKill) => {
          if (!spatialMix('kill_drop', spatial).gain) return;
          if (!hasKill) emit('kill_drop', spatial, at);
          (plan.hitstopDucks ??= []).push({ tSec: timeAt(at), durationSec: HITSTOP_MS / 1000 });
        });
      }
      from = tick;
      previousSec = sec;
    }
  }
  plan.cues.sort((a, b) => a.tSec - b.tSec);
  return plan;
}
