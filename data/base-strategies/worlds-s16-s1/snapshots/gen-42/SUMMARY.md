# Worlds S16 10-Model 10xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-14T15:32:40.729Z`
- Completed BO5s: **42 / 10** (USA 11 - 22 CHN, 129 games total)
- Current primary routing uses Codex CLI for B4 and OpenRouter or OpenAI API for the other seats. The call counts include earlier routes.

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 42 | Gen 26 | 58.35 | 343.2 KB | 15 | $36.7541 |
| B2 | Grok | `cursor_cli` | `cursor/grok-4.7-high-fast` | Gen 42 | Gen 26 | 64.66 | 340.0 KB | 17 | $15.3471 |
| B3 | Claude | `cursor_cli` | `cursor/claude-opus-5-5-high` | Gen 42 | Gen 26 | 59.98 | 317.5 KB | 13 | $37.2524 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.3-astra` | Gen 42 | Gen 26 | 58.15 | 352.8 KB | 13 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 42 | Gen 26 | 58.56 | 313.2 KB | 21 | $9.6697 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 42 | Gen 30 | 93.02 | 292.2 KB | 19 | $9.4277 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 42 | Gen 20 | 92.34 | 359.3 KB | 19 | $11.4036 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 42 | Gen 20 | 86.65 | 300.4 KB | 18 | $0.9014 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 42 | Gen 20 | 86.05 | 291.5 KB | 16 | $4.2339 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 42 | Gen 20 | 80.58 | 274.4 KB | 12 | $4.3664 |

**BP Mode**: `tournament_bo5` (USA Coach: `anthropic/claude-opus-5.5`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":51,"cursor_cli":28,"openrouter":206,"openai_api":283}`
**Evolution Tracked Cost**: `$129.3564 USD` | **War-Room BP & Debrief Cost**: `$58.8572 USD` (8379 calls, 178,074,232 tokens) | **Grand Total**: `$188.2136 USD`
