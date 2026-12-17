# Worlds S16 10-Model 10xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-09T21:10:21.447Z`
- Completed BO5s: **8 / 10** (USA 3 - 5 CHN, 30 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 8 | Gen 2 | 47.86 | 280.6 KB | 15 | $5.6619 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 8 | Gen 6 | 36.7 | 278.1 KB | 15 | $2.8426 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 8 | Gen 2 | 45.34 | 256.4 KB | 15 | $9.9022 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 8 | Gen 2 | 47.46 | 263.9 KB | 15 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 8 | Gen 2 | 26.22 | 270.4 KB | 15 | $2.2516 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 8 | Gen 2 | 85.71 | 249.2 KB | 15 | $1.6411 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 8 | Gen 2 | 84.12 | 275.8 KB | 15 | $1.8675 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 8 | Gen 2 | 49.55 | 260.0 KB | 15 | $0.1633 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 8 | Gen 2 | 75.42 | 257.0 KB | 16 | $1.0590 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 8 | Gen 2 | 74.17 | 256.2 KB | 15 | $1.2876 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":8,"openrouter":40,"openai_api":49}`
**Evolution Tracked Cost**: `$26.6770 USD` | **War-Room BP & Debrief Cost**: `$3.3507 USD` (1000 calls, 20,419,378 tokens) | **Grand Total**: `$30.0277 USD`
