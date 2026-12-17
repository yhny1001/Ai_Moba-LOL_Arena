# Worlds S16 10-Model 10xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-09T14:17:40.340Z`
- Completed BO5s: **2 / 10** (USA 1 - 1 CHN, 6 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 2 | Gen 2 | 47.86 | 268.9 KB | 15 | $1.2423 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 2 | Gen 2 | 34.83 | 266.5 KB | 15 | $0.7016 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 2 | Gen 2 | 45.34 | 251.1 KB | 15 | $1.9405 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 2 | Gen 2 | 47.46 | 248.9 KB | 15 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 2 | Gen 2 | 26.22 | 266.1 KB | 15 | $0.6584 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 2 | Gen 2 | 85.71 | 246.0 KB | 15 | $0.3304 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 2 | Gen 2 | 84.12 | 262.7 KB | 15 | $0.5049 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 2 | Gen 2 | 49.55 | 253.8 KB | 15 | $0.0596 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 2 | Gen 2 | 75.42 | 247.4 KB | 15 | $0.4051 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 2 | Gen 2 | 74.17 | 252.4 KB | 15 | $0.2788 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":2,"openrouter":9,"openai_api":13}`
**Evolution Tracked Cost**: `$6.1215 USD` | **War-Room BP & Debrief Cost**: `$1.9679 USD` (327 calls, 4,549,540 tokens) | **Grand Total**: `$8.0894 USD`
