# Worlds S16 10-Model 60xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-13T20:38:23.745Z`
- Completed BO5s: **36 / 60** (USA 9 - 21 CHN, 118 games total)
- Current primary routing uses Codex CLI for B4 and OpenRouter or OpenAI API for the other seats. The call counts include earlier routes.

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 36 | Gen 26 | 58.35 | 322.8 KB | 12 | $32.3124 |
| B2 | Grok | `cursor_cli` | `cursor/grok-4.7-medium` | Gen 36 | Gen 26 | 64.66 | 340.5 KB | 17 | $14.9566 |
| B3 | Claude | `cursor_cli` | `cursor/claude-opus-5-5-high` | Gen 36 | Gen 26 | 59.98 | 316.0 KB | 12 | $37.2524 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.3-astra` | Gen 36 | Gen 26 | 58.15 | 349.9 KB | 10 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 36 | Gen 26 | 58.56 | 318.9 KB | 20 | $8.5647 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 36 | Gen 30 | 93.02 | 295.1 KB | 16 | $8.1294 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 36 | Gen 20 | 92.34 | 354.4 KB | 18 | $9.5795 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 36 | Gen 20 | 86.65 | 312.2 KB | 18 | $0.8226 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 36 | Gen 20 | 86.05 | 304.8 KB | 15 | $3.8567 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 36 | Gen 20 | 80.58 | 283.6 KB | 11 | $3.9166 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":42,"cursor_cli":17,"openrouter":180,"openai_api":249}`
**Evolution Tracked Cost**: `$119.3907 USD` | **War-Room BP & Debrief Cost**: `$36.8704 USD` (6626 calls, 136,722,013 tokens) | **Grand Total**: `$156.2611 USD`
