# Worlds S16 10-Model 35xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-12T23:04:40.867Z`
- Completed BO5s: **26 / 35** (USA 8 - 12 CHN, 79 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 26 | Gen 26 | 58.35 | 356.7 KB | 7 | $19.6959 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 26 | Gen 26 | 64.66 | 357.0 KB | 12 | $10.7988 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 26 | Gen 26 | 59.98 | 332.7 KB | 8 | $29.0746 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.3-astra` | Gen 26 | Gen 26 | 58.15 | 359.9 KB | 6 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 26 | Gen 26 | 58.56 | 348.6 KB | 15 | $6.4288 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 26 | Gen 20 | 88.7 | 325.5 KB | 12 | $6.2107 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 26 | Gen 20 | 92.34 | 362.1 KB | 15 | $6.4627 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 26 | Gen 20 | 86.65 | 344.2 KB | 14 | $0.5995 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 26 | Gen 20 | 86.05 | 340.1 KB | 14 | $3.1117 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 26 | Gen 20 | 80.58 | 322.8 KB | 8 | $3.0309 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":26,"openrouter":128,"openai_api":157}`
**Evolution Tracked Cost**: `$85.4135 USD` | **War-Room BP & Debrief Cost**: `$27.1910 USD` (5005 calls, 82,556,242 tokens) | **Grand Total**: `$112.6045 USD`
