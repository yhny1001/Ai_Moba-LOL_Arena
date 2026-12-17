# Worlds S16 10-Model 10xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-09T17:22:34.791Z`
- Completed BO5s: **5 / 10** (USA 2 - 3 CHN, 16 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 5 | Gen 2 | 47.86 | 277.0 KB | 15 | $3.5486 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 5 | Gen 2 | 34.83 | 272.7 KB | 15 | $1.6582 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 5 | Gen 2 | 45.34 | 252.7 KB | 15 | $4.7243 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 5 | Gen 2 | 47.46 | 257.6 KB | 15 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 5 | Gen 2 | 26.22 | 270.0 KB | 15 | $1.1654 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 5 | Gen 2 | 85.71 | 247.6 KB | 15 | $0.9724 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 5 | Gen 2 | 84.12 | 268.9 KB | 15 | $1.1872 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 5 | Gen 2 | 49.55 | 257.7 KB | 15 | $0.1134 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 5 | Gen 2 | 75.42 | 254.1 KB | 16 | $0.8621 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 5 | Gen 2 | 74.17 | 252.4 KB | 15 | $0.9410 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":5,"openrouter":25,"openai_api":30}`
**Evolution Tracked Cost**: `$15.1727 USD` | **War-Room BP & Debrief Cost**: `$2.5752 USD` (608 calls, 11,490,594 tokens) | **Grand Total**: `$17.7479 USD`
