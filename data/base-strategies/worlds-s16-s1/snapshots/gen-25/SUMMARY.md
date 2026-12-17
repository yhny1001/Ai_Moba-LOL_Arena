# Worlds S16 10-Model 29xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-12T06:05:06.164Z`
- Completed BO5s: **25 / 29** (USA 7 - 12 CHN, 75 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 25 | Gen 22 | 54.91 | 323.5 KB | 7 | $18.8828 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 25 | Gen 20 | 60.96 | 324.0 KB | 12 | $9.9077 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 25 | Gen 20 | 55.95 | 302.3 KB | 8 | $27.8594 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 25 | Gen 20 | 54.4 | 316.3 KB | 6 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 25 | Gen 20 | 48.1 | 318.4 KB | 15 | $5.9872 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 25 | Gen 20 | 88.7 | 293.7 KB | 12 | $5.7439 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 25 | Gen 20 | 92.34 | 328.2 KB | 15 | $5.9027 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 25 | Gen 20 | 86.65 | 310.8 KB | 14 | $0.5818 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 25 | Gen 20 | 86.05 | 306.8 KB | 14 | $3.0286 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 25 | Gen 20 | 80.58 | 290.2 KB | 8 | $2.8966 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":24,"openrouter":122,"openai_api":149}`
**Evolution Tracked Cost**: `$80.7907 USD` | **War-Room BP & Debrief Cost**: `$26.4629 USD` (4857 calls, 77,394,892 tokens) | **Grand Total**: `$107.2536 USD`
