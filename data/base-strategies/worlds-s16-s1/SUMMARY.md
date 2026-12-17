# Worlds S16 10-Model 10xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-15T10:09:00.000Z`
- Completed BO5s: **44 / 10** (USA 11 - 22 CHN, 129 games total)
- Current primary routing uses Codex CLI for B4 and OpenRouter or OpenAI API for the other seats. The call counts include earlier routes.

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 45 | Gen 26 | 58.35 | 357.6 KB | 15 | $36.7541 |
| B2 | Grok | `cursor_cli` | `cursor/grok-4.7-high-fast` | Gen 45 | Gen 26 | 64.66 | 355.0 KB | 17 | $15.3471 |
| B3 | Claude | `cursor_cli` | `cursor/claude-opus-5-5-high` | Gen 45 | Gen 26 | 59.98 | 335.3 KB | 14 | $37.2524 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.3-astra` | Gen 45 | Gen 26 | 58.15 | 373.4 KB | 14 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 45 | Gen 26 | 58.56 | 322.1 KB | 21 | $9.6697 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 45 | Gen 30 | 93.02 | 305.3 KB | 19 | $9.4277 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 45 | Gen 20 | 92.34 | 383.5 KB | 19 | $11.4036 |
| R3 | DeepSeek | `openai_api` | `deepseek/deepseek-v4.1-flash` | Gen 45 | Gen 20 | 86.65 | 315.3 KB | 18 | $0.9014 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 45 | Gen 20 | 86.05 | 299.8 KB | 16 | $4.2339 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 45 | Gen 20 | 80.58 | 278.4 KB | 12 | $4.3664 |

**BP Mode**: `tournament_bo5` (USA Coach: `cursor/claude-opus-5-5-high`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":51,"cursor_cli":28,"openrouter":206,"openai_api":283}`
**Evolution Tracked Cost**: `$129.3564 USD` | **War-Room BP & Debrief Cost**: `$67.6559 USD` (10024 calls, 209,776,828 tokens) | **Grand Total**: `$197.0123 USD`
