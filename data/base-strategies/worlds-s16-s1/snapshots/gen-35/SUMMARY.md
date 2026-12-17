# Worlds S16 10-Model 60xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-13T19:09:12.753Z`
- Completed BO5s: **35 / 60** (USA 9 - 20 CHN, 114 games total)
- Current primary routing uses Codex CLI for B4 and OpenRouter or OpenAI API for the other seats. The call counts include earlier routes.

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 35 | Gen 26 | 58.35 | 320.9 KB | 11 | $31.3642 |
| B2 | Grok | `cursor_cli` | `cursor/grok-4.7-medium` | Gen 35 | Gen 26 | 64.66 | 337.7 KB | 16 | $14.9566 |
| B3 | Claude | `cursor_cli` | `cursor/claude-opus-5-5-high` | Gen 35 | Gen 26 | 59.98 | 313.0 KB | 12 | $37.2524 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.3-astra` | Gen 35 | Gen 26 | 58.15 | 348.2 KB | 10 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 35 | Gen 26 | 58.56 | 315.7 KB | 19 | $8.4219 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 35 | Gen 30 | 93.02 | 293.8 KB | 16 | $7.9988 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 35 | Gen 20 | 92.34 | 350.3 KB | 18 | $9.0496 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 35 | Gen 20 | 86.65 | 310.1 KB | 18 | $0.7912 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 35 | Gen 20 | 86.05 | 304.4 KB | 15 | $3.7938 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 35 | Gen 20 | 80.58 | 283.0 KB | 11 | $3.8597 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":40,"cursor_cli":15,"openrouter":176,"openai_api":241}`
**Evolution Tracked Cost**: `$117.4883 USD` | **War-Room BP & Debrief Cost**: `$35.8033 USD` (6462 calls, 131,435,466 tokens) | **Grand Total**: `$153.2916 USD`
