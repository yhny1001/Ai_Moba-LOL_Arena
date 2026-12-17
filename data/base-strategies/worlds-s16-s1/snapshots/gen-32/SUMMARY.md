# Worlds S16 10-Model 34xBO5 Evolution Strategy Vault (worlds-s16-s1)

- Updated At: `2026-12-13T14:20:04.817Z`
- Completed BO5s: **32 / 34** (USA 8 - 18 CHN, 102 games total)
- Current primary routing uses Codex CLI for B4 and OpenRouter or OpenAI API for the other seats. The call counts include earlier routes.

| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |
| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B1 | Gemini | `openai_api` | `google/gemini-4-neon` | Gen 32 | Gen 26 | 58.35 | 305.0 KB | 7 | $28.1585 |
| B2 | Grok | `cursor_cli` | `cursor/grok-4.7-high-fast` | Gen 32 | Gen 26 | 64.66 | 325.2 KB | 12 | $14.7326 |
| B3 | Claude | `cursor_cli` | `cursor/claude-opus-5-5-high` | Gen 32 | Gen 26 | 59.98 | 296.8 KB | 8 | $37.2524 |
| B4 | GPT | `codex_subagent` | `codex/gpt-6.3-astra` | Gen 32 | Gen 26 | 58.15 | 333.7 KB | 6 | $0.0000 |
| B5 | Muse | `openai_api` | `meta/muse-spark-1.3` | Gen 32 | Gen 26 | 58.56 | 302.5 KB | 15 | $7.7682 |
| R1 | GLM | `openrouter` | `z-ai/glm-5.4` | Gen 32 | Gen 30 | 93.02 | 287.6 KB | 12 | $7.3443 |
| R2 | Qwen | `openai_api` | `qwen/qwen4-max` | Gen 32 | Gen 20 | 92.34 | 335.6 KB | 15 | $8.0184 |
| R3 | DeepSeek | `openrouter` | `deepseek/deepseek-v4.1-flash` | Gen 32 | Gen 20 | 86.65 | 299.9 KB | 14 | $0.7219 |
| R4 | Kimi | `openai_api` | `moonshotai/kimi-k3.1-pro` | Gen 32 | Gen 20 | 86.05 | 300.5 KB | 14 | $3.4882 |
| R5 | Seed | `openrouter` | `bytedance-seed/seed-2.1-turbo` | Gen 32 | Gen 20 | 80.58 | 278.4 KB | 8 | $3.6082 |

**BP Mode**: `coach_only` (USA Coach: `deepseek/deepseek-v4.1-flash`, CHN Coach: `deepseek/deepseek-v4.1-flash`)
**4-Channel Audit Counts**: `{"ai_studio":0,"agy_subagent":0,"codex_subagent":35,"cursor_cli":7,"openrouter":162,"openai_api":215}`
**Evolution Tracked Cost**: `$111.0927 USD` | **War-Room BP & Debrief Cost**: `$32.6111 USD` (5961 calls, 115,363,749 tokens) | **Grand Total**: `$143.7038 USD`
