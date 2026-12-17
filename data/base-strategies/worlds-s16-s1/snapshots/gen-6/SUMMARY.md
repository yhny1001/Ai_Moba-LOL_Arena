# Worlds S16 10-Model 10xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-09T18:45:33.266Z`
- Completed BO5s: **6 / 10** (USA 2 - 4 CHN, 21 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 6 | Gen 2 | 47.86 | 278.8 KB | 15 | $4.3396 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 6 | Gen 6 | 36.7 | 275.5 KB | 15 | $2.0809 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 6 | Gen 2 | 45.34 | 254.0 KB | 15 | $5.9507 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 6 | Gen 2 | 47.46 | 259.5 KB | 15 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 6 | Gen 2 | 26.22 | 269.7 KB | 15 | $1.5455 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 6 | Gen 2 | 85.71 | 248.0 KB | 15 | $1.3045 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 6 | Gen 2 | 84.12 | 270.4 KB | 15 | $1.4036 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 6 | Gen 2 | 49.55 | 258.3 KB | 15 | $0.1270 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 6 | Gen 2 | 75.42 | 255.0 KB | 16 | $0.9183 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 6 | Gen 2 | 74.17 | 254.4 KB | 15 | $1.0280 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":6,"openrouter":30,"openai_api":36}`
**Evolution Tracked Cost**: `$18.6983 USD` | **War-Room BP & Debrief Cost**: `$2.8214 USD` (748 calls, 14,609,917 tokens) | **Grand Total**: `$21.5197 USD`
