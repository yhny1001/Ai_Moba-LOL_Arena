# Worlds S16 10-Model 34xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-13T11:00:04.663Z`
- Completed BO5s: **30 / 34** (USA 8 - 16 CHN, 93 games total)
- Current primary routing uses Codex CLI for B4 and OpenRouter or OpenAI API for the other seats. The call counts include earlier routes.

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 30 | Gen 26 | 58.35 | 301.2 KB | 7 | $26.2381 |
| B2 | Grok | `cursor_cli` | `cursor/grok-4.7-high` | Gen 30 | Gen 26 | 64.66 | 321.5 KB | 12 | $14.4197 |
| B3 | Claude | `cursor_cli` | `cursor/claude-opus-5-5-high` | Gen 30 | Gen 26 | 59.98 | 292.3 KB | 8 | $37.2524 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.3-astra` | Gen 30 | Gen 26 | 58.15 | 329.4 KB | 6 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 30 | Gen 26 | 58.56 | 300.9 KB | 15 | $7.3957 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 30 | Gen 30 | 93.02 | 285.6 KB | 12 | $7.0850 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 30 | Gen 20 | 92.34 | 330.9 KB | 15 | $7.6744 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 30 | Gen 20 | 86.65 | 299.8 KB | 14 | $0.6948 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 30 | Gen 20 | 86.05 | 299.7 KB | 14 | $3.3671 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 30 | Gen 20 | 80.58 | 278.6 KB | 8 | $3.4998 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":33,"cursor_cli":4,"openrouter":156,"openai_api":202}`
**Evolution Tracked Cost**: `$107.6268 USD` | **War-Room BP & Debrief Cost**: `$30.1928 USD` (5589 calls, 103,828,076 tokens) | **Grand Total**: `$137.8196 USD`
