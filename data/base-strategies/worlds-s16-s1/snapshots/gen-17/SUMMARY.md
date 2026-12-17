# Worlds S16 10-Model 17xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-10T23:07:17.503Z`
- Completed BO5s: **17 / 17** (USA 4 - 9 CHN, 51 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 17 | Gen 2 | 47.86 | 292.2 KB | 7 | $13.0250 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 17 | Gen 17 | 43.38 | 299.7 KB | 12 | $6.2923 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 17 | Gen 2 | 45.34 | 264.5 KB | 8 | $20.6387 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 17 | Gen 2 | 47.46 | 279.7 KB | 6 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 17 | Gen 17 | 32.91 | 290.3 KB | 15 | $3.9010 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 17 | Gen 2 | 85.71 | 261.3 KB | 12 | $3.7942 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 17 | Gen 2 | 84.12 | 304.5 KB | 15 | $3.9909 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 17 | Gen 17 | 55.56 | 280.2 KB | 14 | $0.3451 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 17 | Gen 2 | 75.42 | 279.5 KB | 14 | $2.2351 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 17 | Gen 2 | 74.17 | 259.2 KB | 8 | $2.1290 |

**BP Mode**: `tournament_bo5` (USA Coach: `anthropic/claude-opus-5.5`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":17,"openrouter":85,"openai_api":104}`
**Evolution Tracked Cost**: `$56.3512 USD` | **War-Room BP & Debrief Cost**: `$15.4079 USD` (3211 calls, 47,310,529 tokens) | **Grand Total**: `$71.7591 USD`
