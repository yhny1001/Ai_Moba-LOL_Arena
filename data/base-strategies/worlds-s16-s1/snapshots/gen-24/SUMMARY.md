# Worlds S16 10-Model 29xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-12T00:33:49.135Z`
- Completed BO5s: **24 / 29** (USA 6 - 12 CHN, 71 games total)
- Strict 4-Channel Routing: AGY Subagent (B1), Codex Subagent (B4), OpenRouter & OpenAI API (B2/B3/B5/R1-R5)

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 24 | Gen 22 | 54.91 | 320.6 KB | 7 | $17.9917 |
| B2 | Grok | `openai_api` | `x-ai/grok-4.7` | Gen 24 | Gen 20 | 60.96 | 319.8 KB | 12 | $9.4606 |
| B3 | Claude | `openrouter` | `anthropic/claude-opus-5-5` | Gen 24 | Gen 20 | 55.95 | 297.8 KB | 8 | $26.4113 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.2-astra` | Gen 24 | Gen 20 | 54.4 | 312.3 KB | 6 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 24 | Gen 20 | 48.1 | 316.7 KB | 15 | $5.7882 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 24 | Gen 20 | 88.7 | 292.5 KB | 12 | $5.5474 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 24 | Gen 20 | 92.34 | 326.6 KB | 15 | $5.6422 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 24 | Gen 20 | 86.65 | 310.0 KB | 14 | $0.5371 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 24 | Gen 20 | 86.05 | 307.1 KB | 14 | $2.9706 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 24 | Gen 20 | 80.58 | 290.9 KB | 8 | $2.8966 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":23,"openrouter":117,"openai_api":142}`
**Evolution Tracked Cost**: `$77.2456 USD` | **War-Room BP & Debrief Cost**: `$25.8634 USD` (4732 calls, 72,832,100 tokens) | **Grand Total**: `$103.1090 USD`
