# Worlds S16 10-Model 28xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-13T04:33:51.347Z`
- Completed BO5s: **28 / 28** (USA 8 - 14 CHN, 87 games total)
- Current primary routing uses Codex CLI for B4 and OpenRouter or OpenAI API for the other seats. The call counts include earlier routes.

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 28 | Gen 26 | 58.35 | 366.6 KB | 7 | $21.5129 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 28 | Gen 26 | 64.66 | 367.2 KB | 12 | $12.3662 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 28 | Gen 26 | 59.98 | 339.3 KB | 8 | $32.3797 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.3-astra` | Gen 28 | Gen 26 | 58.15 | 380.4 KB | 6 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 28 | Gen 26 | 58.56 | 354.8 KB | 15 | $7.0175 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 28 | Gen 20 | 88.7 | 334.3 KB | 12 | $6.6872 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 28 | Gen 20 | 92.34 | 375.4 KB | 15 | $7.3341 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 28 | Gen 20 | 86.65 | 353.4 KB | 14 | $0.6641 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 28 | Gen 20 | 86.05 | 348.9 KB | 14 | $3.2880 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 28 | Gen 20 | 80.58 | 328.8 KB | 8 | $3.3348 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":30,"openrouter":141,"openai_api":174}`
**Evolution Tracked Cost**: `$94.5845 USD` | **War-Room BP & Debrief Cost**: `$28.2411 USD` (5243 calls, 91,484,980 tokens) | **Grand Total**: `$122.8256 USD`
