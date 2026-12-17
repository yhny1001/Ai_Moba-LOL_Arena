# Worlds S16 10-Model 60xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-13T23:26:11.448Z`
- Completed BO5s: **38 / 60** (USA 10 - 22 CHN, 124 games total)
- Current primary routing uses Codex CLI for B4 and OpenRouter or OpenAI API for the other seats. The call counts include earlier routes.

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 38 | Gen 26 | 58.35 | 328.6 KB | 13 | $34.0029 |
| B2 | Grok | `cursor_cli` | `cursor/grok-4.7-medium` | Gen 38 | Gen 26 | 64.66 | 342.2 KB | 17 | $15.3471 |
| B3 | Claude | `cursor_cli` | `cursor/claude-opus-5-5-high` | Gen 38 | Gen 26 | 59.98 | 320.6 KB | 13 | $37.2524 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.3-astra` | Gen 38 | Gen 26 | 58.15 | 353.9 KB | 11 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 38 | Gen 26 | 58.56 | 318.5 KB | 20 | $9.0707 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 38 | Gen 30 | 93.02 | 300.3 KB | 17 | $8.9201 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 38 | Gen 20 | 92.34 | 359.0 KB | 18 | $10.7384 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 38 | Gen 20 | 86.65 | 313.0 KB | 18 | $0.8626 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 38 | Gen 20 | 86.05 | 306.0 KB | 15 | $3.9873 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 38 | Gen 20 | 80.58 | 284.7 KB | 11 | $4.0831 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":46,"cursor_cli":21,"openrouter":192,"openai_api":267}`
**Evolution Tracked Cost**: `$124.2648 USD` | **War-Room BP & Debrief Cost**: `$38.4405 USD` (6880 calls, 145,460,293 tokens) | **Grand Total**: `$162.7053 USD`
