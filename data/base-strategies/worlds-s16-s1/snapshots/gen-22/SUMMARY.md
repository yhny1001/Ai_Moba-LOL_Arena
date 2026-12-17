# Worlds S16 10-Model 29xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-11T22:16:45.434Z`
- Completed BO5s: **22 / 29** (USA 5 - 11 CHN, 63 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 22 | Gen 22 | 54.91 | 312.0 KB | 7 | $15.4332 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 22 | Gen 20 | 60.96 | 317.2 KB | 12 | $8.0559 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 22 | Gen 20 | 55.95 | 296.7 KB | 8 | $23.8796 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 22 | Gen 20 | 54.4 | 305.8 KB | 6 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 22 | Gen 20 | 48.1 | 313.9 KB | 15 | $5.1556 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 22 | Gen 20 | 88.7 | 290.6 KB | 12 | $4.7828 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 22 | Gen 20 | 92.34 | 320.9 KB | 15 | $5.1024 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 22 | Gen 20 | 86.65 | 307.1 KB | 14 | $0.4654 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 22 | Gen 20 | 86.05 | 302.4 KB | 14 | $2.8088 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 22 | Gen 20 | 80.58 | 290.8 KB | 8 | $2.7011 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":20,"openrouter":104,"openai_api":128}`
**Evolution Tracked Cost**: `$68.3849 USD` | **War-Room BP & Debrief Cost**: `$24.8813 USD` (4496 calls, 64,358,471 tokens) | **Grand Total**: `$93.2662 USD`
