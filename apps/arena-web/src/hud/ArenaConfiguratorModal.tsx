import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { SEAT_IDS } from '@arena/protocol';
import { STARTER_TEMPLATES } from '../services/arenaClient.js';
import type { ArenaClient, ArenaUsage, CampaignLaunch, HotfixMode, LiveData } from '../services/arenaClient.js';

type Props = {
  client?: ArenaClient;
  live?: LiveData;
  onClose: () => void;
  onAccepted: (client: ArenaClient, resource: 'campaign' | 'series', id: string, campaignId?: string) => void;
};
function Field({ title, children }: { title: string; children: ReactNode }) {
  return <label className="cx-field"><span>{title}</span>{children}</label>;
}
function SeedField() {
  return <Field title="随机种子（可选）"><input name="seed" type="number" min="0" max={Number.MAX_SAFE_INTEGER} step="1" placeholder="自动分配" /></Field>;
}
function seedFrom(data: FormData) {
  const value = data.get('seed');
  return value ? { seed: Number(value) } : {};
}
function Usage({ client, provider }: { client?: ArenaClient; provider?: string }) {
  const [usage, setUsage] = useState<ArenaUsage>(), [error, setError] = useState(''), [revision, refresh] = useState(0);
  useEffect(() => {
    setUsage(undefined); setError('');
    if (!client) return;
    const cancel = new AbortController();
    void client.usage(cancel.signal).then(data => { if (!cancel.signal.aborted) setUsage(data); })
      .catch(e => { if (!cancel.signal.aborted) setError(e instanceof Error ? e.message : '账单读取失败'); });
    return () => cancel.abort();
  }, [client, revision]);
  const driver = usage?.provider ?? provider;
  const unmetered = usage?.requests === 0 && driver && driver !== 'external_api';
  return <section className="cx-usage"><div className="cx-section-title"><h3>外部 API 用量</h3>
    <button className="cx-secondary" disabled={!client} onClick={() => refresh(n => n + 1)}>刷新账单</button></div>
    <p className="cx-note">{unmetered
      ? <>当前后端驱动为 <code>{driver}</code>，算力账单仅统计 external_api 外部实时调用</>
      : <>本次服务进程累计用量。当前训练营供应商 <code>{provider ?? '—'}</code>。</>}</p>
    {!usage ? <p role="status">{error || (client ? '正在读取账单…' : '连接本地服务后可查看账单。')}</p> : <>
      <div className="cx-bill"><div><small>总请求</small><b>{usage.requests.toLocaleString('en-US')}</b></div>
        <div><small>总 Tokens</small><b>{usage.tokens.toLocaleString('en-US')}</b></div>
        <div><small>外部供应商</small><strong>{usage.requests ? '已有调用记录' : '暂无外部 API 调用'}</strong></div></div>
      <div className="cx-usage-table"><table><caption>逐席位与教练用量</caption><thead><tr><th>席位</th><th>请求数</th><th>Tokens</th></tr></thead>
        <tbody>{[...new Set([...SEAT_IDS, ...Object.keys(usage.usageBySlot)])].map(id => <tr key={id}><th>{id}</th>
          <td>{(usage.usageBySlot[id]?.requests ?? 0).toLocaleString('en-US')}</td>
          <td>{(usage.usageBySlot[id]?.tokens ?? 0).toLocaleString('en-US')}</td></tr>)}</tbody></table></div>
    </>}
  </section>;
}
export function ArenaConfiguratorModal({ client, live, onClose, onAccepted }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<'config' | 'usage'>('config'), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const [selected, setSelected] = useState(live?.campaign?.id);
  const campaign = live?.campaigns.find(c => c.id === selected) ?? live?.campaigns[0];
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>, kind: 'campaign' | 'series') {
    event.preventDefault();
    if (!client || busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true); setNotice('');
    try {
      let id: string;
      if (kind === 'campaign') {
        const template = (side: string) => String(data.get(side)) as CampaignLaunch['templates']['blue'];
        id = await client.launchCampaign({
          id: String(data.get('id')).trim(), gamesPerGeneration: Number(data.get('games')), maxTicks: Number(data.get('ticks')),
          templates: { blue: template('blue'), red: template('red') }, recordRepresentativeReplay: data.has('record'), ...seedFrom(data),
        });
        setSelected(id);
      } else {
        if (!campaign) return;
        id = await client.launchSeries({ campaignId: campaign.id, generation: Number(data.get('generation')),
          interGameHotfix: data.get('hotfix') as HotfixMode, alternateSides: data.has('alternate'),
          fearlessDraft: data.has('fearless'), ...seedFrom(data) });
      }
      onAccepted(client, kind, id, campaign?.id);
      setNotice((kind === 'campaign' ? '训练营已开始运行 · ' : 'BO5 已进入生成队列 · ') + id);
    } catch (e) { setNotice(e instanceof Error ? e.message : '任务提交失败'); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="cx-console" aria-labelledby="console-title" onCancel={onClose}
    onClick={e => { if (e.target === dialog.current) {
      const r = dialog.current.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose();
    } }}>
    <header><div><span className="cx-code">RIFT ARENA / OPERATIONS</span><h2 id="console-title">赛事控制台</h2></div>
      <small className={client ? 'cx-online' : ''}>{client ? '本地服务已连接' : '离线模式'}</small><button className="cx-close" onClick={onClose} aria-label="关闭控制台">×</button></header>
    <nav aria-label="控制台栏目"><button aria-pressed={tab === 'config'} onClick={() => setTab('config')}>新建训练营 / 自定义 BO5</button>
      <button aria-pressed={tab === 'usage'} onClick={() => setTab('usage')}>模型与算力账单</button></nav>
    {!client && <p className="cx-offline">在仓库根目录运行 <code>pnpm dev:server</code>，再从「赛季与赛事」连接本地服务。</p>}
    <div hidden={tab !== 'config'}><div className="cx-forms">
      <form onSubmit={e => void submit(e, 'campaign')}><h3>新建训练营</h3><p className="cx-note">使用本地 Stub 选手训练一代。</p>
        <fieldset disabled={!client || busy}><Field title="训练营 ID"><input required name="id" maxLength={96} pattern={'[A-Za-z0-9][A-Za-z0-9_\\-]{0,95}'} placeholder="例如 scrim-season-02" /></Field>
          <div className="cx-form-row"><Field title="每代场数"><input required type="number" name="games" min="1" max="8" step="1" defaultValue="4" /></Field>
            <Field title="对局上限"><select name="ticks"><option value="0">推平水晶</option><option value="12000">12,000 ticks</option><option value="24000">24,000 ticks</option></select></Field></div>
          {(['blue', 'red'] as const).map(side => <Field key={side} title={side === 'blue' ? '蓝方初始模板' : '红方初始模板'}><select name={side}>
            {STARTER_TEMPLATES.map(t => <option key={t}>{t}</option>)}</select></Field>)}
          <SeedField /><label className="cx-check"><input name="record" type="checkbox" defaultChecked />保存代表局回放</label>
          <button className="cx-launch">创建并运行训练营</button></fieldset></form>
      <form onSubmit={e => void submit(e, 'series')}><h3>自定义 BO5</h3><p className="cx-note">从已归档的训练代次异步生成系列赛。</p>
        <fieldset disabled={!client || busy || !campaign}><Field title="来源训练营"><select name="campaignId" value={campaign?.id ?? ''} onChange={e => setSelected(e.target.value)}>
          {!campaign && <option value="">暂无训练营</option>}{live?.campaigns.map(c => <option key={c.id}>{c.id}</option>)}</select></Field>
          <div className="cx-form-row"><Field title="训练代次"><input key={campaign?.id} type="number" name="generation" required min="0" max={campaign?.currentGeneration ?? 0} step="1" defaultValue={campaign?.currentGeneration ?? 0} /></Field>
            <Field title="局间热修"><select name="hotfix" defaultValue="off"><option value="off">关闭</option><option value="loser">负方</option><option value="both">双方</option></select></Field></div>
          <SeedField /><label className="cx-check"><input name="fearless" type="checkbox" defaultChecked />无畏征召</label>
          <label className="cx-check"><input name="alternate" type="checkbox" defaultChecked />轮换红蓝方</label>
          <button className="cx-launch">生成自定义 BO5</button></fieldset></form>
    </div>{notice && <p className="cx-notice" role="status">{notice}</p>}</div>
    {tab === 'usage' && <Usage client={client} provider={live?.campaign?.provider} />}
  </dialog>;
}
