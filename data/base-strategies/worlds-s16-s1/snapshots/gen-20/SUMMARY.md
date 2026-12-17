# Worlds S16 10-Model 29xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-11T19:46:09.854Z`
- Completed BO5s: **20 / 29** (USA 4 - 10 CHN, 54 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 20 | Gen 20 | 54.31 | 306.0 KB | 7 | $13.7869 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 20 | Gen 20 | 60.96 | 308.7 KB | 12 | $7.2047 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 20 | Gen 20 | 55.95 | 291.2 KB | 8 | $21.6166 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 20 | Gen 20 | 54.4 | 296.9 KB | 6 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 20 | Gen 20 | 48.1 | 312.7 KB | 15 | $4.3156 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 20 | Gen 20 | 88.7 | 289.5 KB | 12 | $4.1719 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 20 | Gen 20 | 92.34 | 315.0 KB | 15 | $4.2553 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 20 | Gen 20 | 86.65 | 301.8 KB | 14 | $0.3887 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 20 | Gen 20 | 86.05 | 299.9 KB | 14 | $2.4350 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 20 | Gen 20 | 80.58 | 287.9 KB | 8 | $2.3110 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":18,"openrouter":92,"openai_api":112}`
**Evolution Tracked Cost**: `$60.4855 USD` | **War-Room BP & Debrief Cost**: `$23.7385 USD` (4229 calls, 55,042,576 tokens) | **Grand Total**: `$84.2240 USD`
