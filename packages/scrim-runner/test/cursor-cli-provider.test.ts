import { describe, expect, it } from 'vitest';
import {
  CursorCliEvolutionProvider,
  DeterministicMockRiftSimulator,
  aggregateBatchTelemetry,
  parseCursorStreamJsonReply,
} from '../src/index.js';
import type { CursorCliCallRecord } from '../src/index.js';
import { request } from './helpers.js';

describe('CursorCliEvolutionProvider and parseCursorStreamJsonReply', () => {
  it('parses standard stream-json output and reports usage metadata', () => {
    const raw = [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1', model: 'grok-4.7-high' }),
      JSON.stringify({ type: 'thinking', subtype: 'delta', text: 'checking code...' }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: '{"summary":"clean edit","expression":"smile","edits":[]}' }] },
      }),
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        duration_ms: 4321,
        result: '{"summary":"clean edit","expression":"smile","edits":[]}',
        session_id: 'sess-1',
        usage: { inputTokens: 1200, outputTokens: 350, cacheReadTokens: 800, cacheWriteTokens: 0 },
      }),
    ].join('\n');

    const parsed = parseCursorStreamJsonReply(raw);
    expect(JSON.parse(parsed.reply)).toEqual({
      summary: 'clean edit',
      expression: 'smile',
      edits: [],
    });
    expect(parsed.sessionId).toBe('sess-1');
    expect(parsed.durationMs).toBe(4321);
    expect(parsed.promptTokens).toBe(2000);
    expect(parsed.completionTokens).toBe(350);
    expect(parsed.totalTokens).toBe(2350);
  });

  it('throws retryable error when stream truncates after thinking without assistant or result event', () => {
    const truncated = [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-trunc' }),
      JSON.stringify({ type: 'thinking', subtype: 'delta', text: 'working out patch...' }),
      JSON.stringify({ type: 'thinking', subtype: 'completed', session_id: 'sess-trunc' }),
    ].join('\n');

    expect(() => parseCursorStreamJsonReply(truncated)).toThrow(/stream ended prematurely/);
  });

  it('recovers post-reconnect JSON when cursor-agent concatenates pre-retry and post-retry assistant replies', () => {
    const preRetry = '{"summary":"stale pre-retry","expression":"think","edits":[]}';
    const postRetry = '{"summary":"final post-retry","expression":"fire","edits":[]}';
    const raw = [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-retry' }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: preRetry }] },
      }),
      JSON.stringify({ type: 'connection', subtype: 'reconnecting', attempt: 1 }),
      JSON.stringify({ type: 'retry', subtype: 'starting', attempt: 1, is_resume: true }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: postRetry }] },
      }),
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: preRetry + postRetry,
        session_id: 'sess-retry',
      }),
    ].join('\n');

    const parsed = parseCursorStreamJsonReply(raw);
    expect(JSON.parse(parsed.reply)).toEqual({
      summary: 'final post-retry',
      expression: 'fire',
      edits: [],
    });
  });

  it('recovers mid-token resumed JSON across a retry boundary', () => {
    const partA = '{"summary":"resumed ';
    const partB = 'mid-stream","expression":"cool","edits":[]}';
    const raw = [
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: partA }] },
      }),
      JSON.stringify({ type: 'retry', subtype: 'starting', attempt: 1, is_resume: true }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: partB }] },
      }),
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: partA + partB,
      }),
    ].join('\n');

    const parsed = parseCursorStreamJsonReply(raw);
    expect(JSON.parse(parsed.reply)).toEqual({
      summary: 'resumed mid-stream',
      expression: 'cool',
      edits: [],
    });
  });

  it('handles fenced JSON and retries once on transient runner error', async () => {
    const req = await request();
    const sim = new DeterministicMockRiftSimulator();
    const res = sim.runMatch(req);
    const batch = aggregateBatchTelemetry([res.telemetry]);

    let calls = 0;
    const completions: CursorCliCallRecord[] = [];
    const provider = new CursorCliEvolutionProvider({
      model: 'claude-opus-5-5-high',
      retries: 1,
      runner: async (_bin, args) => {
        calls++;
        expect(args).toContain('--mode');
        expect(args).toContain('ask');
        expect(args).toContain('claude-opus-5-5-high');
        if (calls === 1) throw new Error('cursor-agent transient connection drop');
        return [
          JSON.stringify({
            type: 'assistant',
            message: {
              role: 'assistant',
              content: [
                {
                  type: 'text',
                  text: '```json\n{"summary":"fixed via opus","expression":"cool","edits":[{"path":"notes.md","source":"# ok\\n"}]}\n```',
                },
              ],
            },
          }),
          JSON.stringify({
            type: 'result',
            subtype: 'success',
            is_error: false,
            duration_ms: 1500,
            result: '```json\n{"summary":"fixed via opus","expression":"cool","edits":[{"path":"notes.md","source":"# ok\\n"}]}\n```',
            usage: { inputTokens: 500, outputTokens: 100 },
          }),
        ].join('\n');
      },
      onCompletion: (rec) => completions.push(rec),
    });

    const rev = await provider.evolveSeat({
      seatId: 'B3',
      generation: 30,
      files: { 'index.js': 'exports.createAgent = () => ({ onTick: () => ({}) });\n', 'notes.md': '# old\n' },
      telemetry: batch.seats.B3,
      faults: [],
      unreachableFiles: [],
    });

    expect(calls).toBe(2);
    expect(rev.summary).toBe('fixed via opus');
    expect(rev.files['notes.md']).toBe('# ok\n');
    expect(completions).toHaveLength(1);
    expect(completions[0]?.model).toBe('claude-opus-5-5-high');
    expect(completions[0]?.totalTokens).toBe(600);
  });
});
