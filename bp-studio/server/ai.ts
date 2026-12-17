import { z } from 'zod';
import { applyPatch, isRecord, sessionShape, type Session } from '../src/core/session';
import { catalog } from '../src/core/catalog';

const request = z.strictObject({
  instruction: z.string().trim().min(1).max(12000),
  apiKey: z.string().min(1).optional(),
  baseUrl: z.url({ protocol: /^https?$/ }).optional(),
  model: z.string().min(1).max(200).optional(),
});
export async function compileEdit(
  body: unknown,
  session: Session,
  send: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
) {
  const b = request.parse(body),
    key = b.apiKey ?? env.OPENAI_API_KEY;
  if (!key) throw Error('未配置 API Key。请设置 OPENAI_API_KEY，或在本次请求中传入 apiKey。');
  const base = (b.baseUrl ?? env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  const fields = sessionShape.omit({ source: true, transport: true, desk: true });
  const schema = z.toJSONSchema(fields, { unrepresentable: 'any' });
  const prompt =
    '你是赛事导播。返回 JSON 对象 {"patch":{...}}。patch 是当前 session 的局部深合并补丁，数组须完整替换。只改变指令涉及的字段。时间以秒计。不可修改 source、transport、desk。英雄使用 slug。生成剧本时先选与 20 步队伍须一致，全局禁用不可用于新选择。以下为完整可编辑字段的形状：' +
    JSON.stringify(schema);
  let response: Response;
  try {
    response = await send(base + '/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
      body: JSON.stringify({
        model: b.model ?? env.OPENAI_MODEL ?? 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: prompt },
          {
            role: 'user',
            content: JSON.stringify({
              instruction: b.instruction,
              session,
              champions: [...catalog.values()].map((c) => [c.slug, c.name, c.title]),
            }),
          },
        ],
      }),
    });
  } catch {
    throw Error('无法连接配置的 AI 服务，或请求已超时');
  }
  if (!response.ok) throw Error('AI 服务返回 HTTP ' + response.status);
  let patch: unknown;
  try {
    const result = await response.json();
    const reply = JSON.parse(result.choices[0].message.content);
    patch = reply.patch;
    if (
      !isRecord(patch) ||
      'source' in patch ||
      'transport' in patch ||
      'desk' in patch ||
      JSON.stringify(patch).includes(key)
    )
      throw Error();
    applyPatch(session, patch);
  } catch {
    throw Error('AI 返回的 SessionPatch 未通过校验，导播状态已保留');
  }
  return { patch, summary: '已更新 ' + Object.keys(patch as object).join('、') };
}
