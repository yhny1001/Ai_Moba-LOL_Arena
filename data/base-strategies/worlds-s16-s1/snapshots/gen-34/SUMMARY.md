# Worlds S16 10-Model 60xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-13T17:41:17.744Z`
- Completed BO5s: **34 / 60** (USA 8 - 20 CHN, 109 games total)
- Current primary routing uses Codex CLI for B4 and OpenRouter or OpenAI API for the other seats. The call counts include earlier routes.

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 34 | Gen 26 | 58.35 | 316.7 KB | 10 | $30.4279 |
| B2 | Grok | `cursor_cli` | `cursor/grok-4.7-medium` | Gen 34 | Gen 26 | 64.66 | 334.4 KB | 15 | $14.9566 |
| B3 | Claude | `cursor_cli` | `cursor/claude-opus-5-5-high` | Gen 34 | Gen 26 | 59.98 | 308.7 KB | 11 | $37.2524 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.3-astra` | Gen 34 | Gen 26 | 58.15 | 343.4 KB | 8 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 34 | Gen 26 | 58.56 | 312.1 KB | 18 | $8.2902 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 34 | Gen 30 | 93.02 | 295.0 KB | 16 | $7.7231 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 34 | Gen 20 | 92.34 | 351.4 KB | 18 | $8.7200 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 34 | Gen 20 | 86.65 | 310.3 KB | 18 | $0.7755 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 34 | Gen 20 | 86.05 | 304.4 KB | 15 | $3.6724 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 34 | Gen 20 | 80.58 | 284.1 KB | 11 | $3.7738 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":38,"cursor_cli":13,"openrouter":171,"openai_api":233}`
**Evolution Tracked Cost**: `$115.5920 USD` | **War-Room BP & Debrief Cost**: `$34.5568 USD` (6256 calls, 125,130,810 tokens) | **Grand Total**: `$150.1488 USD`
