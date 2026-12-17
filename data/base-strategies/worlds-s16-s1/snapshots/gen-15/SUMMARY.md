# Worlds S16 10-Model 17xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-10T21:12:57.991Z`
- Completed BO5s: **15 / 17** (USA 3 - 8 CHN, 44 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 15 | Gen 2 | 47.86 | 282.2 KB | 7 | $10.8187 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 15 | Gen 6 | 36.7 | 293.6 KB | 12 | $5.5556 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 15 | Gen 2 | 45.34 | 260.3 KB | 8 | $18.6016 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 15 | Gen 2 | 47.46 | 273.6 KB | 6 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 15 | Gen 2 | 26.22 | 286.3 KB | 15 | $3.5297 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 15 | Gen 2 | 85.71 | 260.4 KB | 12 | $3.0251 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 15 | Gen 2 | 84.12 | 298.4 KB | 15 | $3.5138 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 15 | Gen 12 | 51.98 | 276.7 KB | 14 | $0.2895 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 15 | Gen 2 | 75.42 | 275.1 KB | 14 | $1.8901 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 15 | Gen 2 | 74.17 | 259.2 KB | 8 | $1.8305 |

**BP Mode**: `tournament_bo5` (USA Coach: `anthropic/claude-opus-5.5`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":15,"openrouter":72,"openai_api":90}`
**Evolution Tracked Cost**: `$49.0546 USD` | **War-Room BP & Debrief Cost**: `$14.9560 USD` (3018 calls, 40,946,000 tokens) | **Grand Total**: `$64.0106 USD`
