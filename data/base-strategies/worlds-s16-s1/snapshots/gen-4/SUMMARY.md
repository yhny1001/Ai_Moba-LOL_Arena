# Worlds S16 10-Model 10xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-09T16:11:37.613Z`
- Completed BO5s: **4 / 10** (USA 2 - 2 CHN, 12 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 4 | Gen 2 | 47.86 | 274.6 KB | 15 | $2.6877 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 4 | Gen 2 | 34.83 | 268.5 KB | 15 | $1.2349 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 4 | Gen 2 | 45.34 | 252.6 KB | 15 | $3.9190 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 4 | Gen 2 | 47.46 | 255.0 KB | 15 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 4 | Gen 2 | 26.22 | 269.9 KB | 15 | $1.0011 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 4 | Gen 2 | 85.71 | 247.3 KB | 15 | $0.6523 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 4 | Gen 2 | 84.12 | 267.7 KB | 15 | $0.9606 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 4 | Gen 2 | 49.55 | 255.5 KB | 15 | $0.0901 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 4 | Gen 2 | 75.42 | 250.8 KB | 15 | $0.7726 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 4 | Gen 2 | 74.17 | 252.4 KB | 15 | $0.7244 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":4,"openrouter":19,"openai_api":25}`
**Evolution Tracked Cost**: `$12.0427 USD` | **War-Room BP & Debrief Cost**: `$2.3515 USD` (495 calls, 8,849,505 tokens) | **Grand Total**: `$14.3942 USD`
