import { WORKSPACE_TEMPLATES } from '@arena/sandbox';
import type { TemplateName } from '@arena/sandbox';
import type { SeriesOptions } from '@arena/scrim-runner';
import { HttpError } from './http.js';

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new HttpError(400, 'Expected a configuration object');
  return value as Record<string, unknown>;
}
export function resourceId(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(value))
    throw new HttpError(400, 'Invalid resource identifier');
  return value;
}
export function count(v: unknown, name: string, min: number) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min) throw new HttpError(400, 'Invalid ' + name);
  return v;
}
export function templates(value: unknown): SeriesOptions['templates'] {
  if (value === undefined) return undefined;
  const result: NonNullable<SeriesOptions['templates']> = {};
  for (const [side, name] of Object.entries(object(value))) {
    if ((side !== 'blue' && side !== 'red') || typeof name !== 'string' || !Object.hasOwn(WORKSPACE_TEMPLATES, name))
      throw new HttpError(400, 'Invalid team template');
    result[side] = name as TemplateName;
  }
  return result;
}
export function seriesOptions(b: Record<string, unknown>): SeriesOptions {
  const o: SeriesOptions = { templates: templates(b.templates) };
  if (b.id !== undefined) o.id = resourceId(b.id);
  if (b.campaignId !== undefined) o.campaignId = resourceId(b.campaignId);
  if (b.generation !== undefined) o.generation = count(b.generation, 'generation', 0);
  if (b.seed !== undefined) o.seed = count(b.seed, 'seed', 0);
  if (b.maxTicks !== undefined) o.maxTicks = count(b.maxTicks, 'maxTicks', 0);
  if (b.interGameHotfix !== undefined) {
    const mode = b.interGameHotfix;
    if (typeof mode !== 'boolean' && mode !== 'both' && mode !== 'loser') throw new HttpError(400, 'Invalid interGameHotfix');
    o.interGameHotfix = mode;
  }
  if (b.alternateSides !== undefined) {
    if (typeof b.alternateSides !== 'boolean') throw new HttpError(400, 'Invalid alternateSides setting');
    o.alternateSides = b.alternateSides;
  }
  if (b.fearlessDraft !== undefined) {
    if (typeof b.fearlessDraft !== 'boolean') throw new HttpError(400, 'Invalid Fearless setting');
    o.fearlessDraft = b.fearlessDraft;
  }
  if (b.teams !== undefined) {
    o.teams = {};
    for (const [side, input] of Object.entries(object(b.teams))) {
      if (side !== 'blue' && side !== 'red') throw new HttpError(400, 'Invalid team side');
      const team = object(input);
      if (team.side !== undefined && team.side !== 'blue' && team.side !== 'red')
        throw new HttpError(400, 'Invalid training side');
      o.teams[side] = {
        campaignId: resourceId(team.campaignId),
        side: team.side,
        generation: team.generation === undefined ? undefined : count(team.generation, 'generation', 0),
      };
    }
  }
  return o;
}
