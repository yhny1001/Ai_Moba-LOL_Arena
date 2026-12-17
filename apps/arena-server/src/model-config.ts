import { readFile } from 'node:fs/promises';
import { SEAT_IDS, SIDES, seatsForSide } from '@arena/protocol';
import type { ExternalApiOptions, ModelBinding } from '@arena/scrim-runner';

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a model configuration object');
  return value as Record<string, unknown>;
}

function binding(value: unknown): ModelBinding {
  const { model, baseUrl, apiKeyEnv, protocol, headers } = object(value);
  if (typeof model !== 'string' || !model.trim() || typeof baseUrl !== 'string' ||
    typeof apiKeyEnv !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(apiKeyEnv)) throw new Error('Invalid model binding');
  if (protocol !== undefined && protocol !== 'openai_chat' && protocol !== 'anthropic_messages')
    throw new Error('Unknown model protocol');
  const endpoint = new URL(baseUrl);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
    throw new Error('Invalid model endpoint');
  const extra: Record<string, string> = {};
  for (const [name, text] of Object.entries(object(headers ?? {}))) {
    if (typeof text !== 'string' || /^(authorization|x-api-key|api-key|x-goog-api-key|proxy-authorization|cookie)$/i.test(name))
      throw new Error('Use apiKeyEnv for credentials and strings for custom headers');
    extra[name] = text;
  }
  return { model, baseUrl, apiKeyEnv, protocol, headers: extra };
}

export async function modelOptionsFromEnv(env: NodeJS.ProcessEnv) {
  const source = env.ARENA_MODELS_CONFIG?.trim();
  const allowLiveApi = env.ARENA_ALLOW_LIVE_API === '1';
  if (!source) return { allowLiveApi };
  const config = object(JSON.parse(source.startsWith('{') ? source : await readFile(source, 'utf8')));
  const bindings: NonNullable<ExternalApiOptions['bindings']> = {};
  const externalApi: ExternalApiOptions = { bindings };
  if (config.defaultBinding) externalApi.defaultBinding = binding(config.defaultBinding);
  for (const [side, value] of Object.entries(object(config.teams ?? {}))) {
    if (side !== 'blue' && side !== 'red') throw new Error('Unknown team binding');
    const team = binding(value);
    bindings[side] = team;
    for (const seat of seatsForSide(side)) bindings[seat] = team;
  }
  for (const [slot, value] of Object.entries(object(config.bindings ?? {}))) {
    const id = [...SEAT_IDS, ...SIDES].find(id => slot === id);
    if (!id) throw new Error('Unknown model slot');
    bindings[id] = binding(value);
  }
  if ([...SEAT_IDS, ...SIDES].some(id => !(bindings[id] ?? externalApi.defaultBinding)))
    throw new Error('Configure a model for all ten seats and both coaches');
  for (const key of ['concurrency', 'retries', 'timeoutMs', 'maxRequests', 'maxTokens', 'maxOutputTokens'] as const) {
    if (config[key] === undefined) continue;
    const n = config[key];
    const min = ['retries', 'maxRequests', 'maxTokens'].includes(key) ? 0 : 1;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < min) throw new Error('Invalid model option ' + key);
    externalApi[key] = n;
  }
  return { allowLiveApi, externalApi };
}
