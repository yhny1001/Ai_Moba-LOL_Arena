# Worlds S16 10-Model 17xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-10T22:02:34.402Z`
- Completed BO5s: **16 / 17** (USA 3 - 9 CHN, 47 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 16 | Gen 2 | 47.86 | 288.3 KB | 7 | $12.1559 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 16 | Gen 6 | 36.7 | 297.9 KB | 12 | $5.9168 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 16 | Gen 2 | 45.34 | 261.4 KB | 8 | $19.7053 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 16 | Gen 2 | 47.46 | 279.0 KB | 6 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 16 | Gen 2 | 26.22 | 288.5 KB | 15 | $3.7191 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 16 | Gen 2 | 85.71 | 261.3 KB | 12 | $3.3876 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 16 | Gen 2 | 84.12 | 302.3 KB | 15 | $3.7518 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 16 | Gen 16 | 55.31 | 278.2 KB | 14 | $0.3071 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 16 | Gen 2 | 75.42 | 278.5 KB | 14 | $2.1066 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 16 | Gen 2 | 74.17 | 259.2 KB | 8 | $1.9352 |

**BP Mode**: `tournament_bo5` (USA Coach: `anthropic/claude-opus-5.5`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":16,"openrouter":78,"openai_api":98}`
**Evolution Tracked Cost**: `$52.9856 USD` | **War-Room BP & Debrief Cost**: `$15.1800 USD` (3102 calls, 43,822,679 tokens) | **Grand Total**: `$68.1656 USD`
