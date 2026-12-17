# Worlds S16 10-Model 10xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-09T23:40:18.343Z`
- Completed BO5s: **10 / 10** (USA 3 - 7 CHN, 39 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 10 | Gen 2 | 47.86 | 282.7 KB | 15 | $7.1800 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 10 | Gen 6 | 36.7 | 282.6 KB | 15 | $3.6073 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 10 | Gen 2 | 45.34 | 258.3 KB | 15 | $13.1443 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 10 | Gen 2 | 47.46 | 263.8 KB | 15 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 10 | Gen 2 | 26.22 | 272.9 KB | 15 | $2.6007 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 10 | Gen 2 | 85.71 | 250.1 KB | 15 | $2.1366 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 10 | Gen 2 | 84.12 | 279.4 KB | 15 | $2.3214 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 10 | Gen 2 | 49.55 | 261.1 KB | 15 | $0.2017 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 10 | Gen 2 | 75.42 | 259.5 KB | 16 | $1.4421 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 10 | Gen 2 | 74.17 | 257.8 KB | 15 | $1.4389 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":10,"openrouter":51,"openai_api":60}`
**Evolution Tracked Cost**: `$34.0731 USD` | **War-Room BP & Debrief Cost**: `$3.8982 USD` (1249 calls, 26,239,666 tokens) | **Grand Total**: `$37.9713 USD`
