import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { curateExportSegments, exportDuration, type MatchReplayPackage, type VideoExportJob, type VideoExportRequest } from '@arena/protocol';
import type { ArenaClient } from '../services/arenaClient.js';

const defaults = { mode: 'full', fps: 60, resolution: '1080p', speed: 1, hud: 'full', board: 'auto', audio: true } as const;
const stages: Record<VideoExportJob['stage'], string> = {
  preparing: '准备画面与声景', rendering: '渲染画面', muxing: '合成 MP4',
  completed: '导出完成', cancelled: '已取消导出', failed: '导出失败',
};
function duration(seconds: number) {
  const whole = Math.round(seconds);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}
function Choices<T extends string | number | boolean>({ title, options, value, change }: {
  title: string; options: readonly (readonly [T, string])[]; value: T; change: (v: T) => void;
}) {
  const name = useId();
  return <fieldset className="export-choice"><legend>{title}</legend><div>
    {options.map(([v, label]) => <label key={String(v)}>
      <input type="radio" name={name} checked={value === v} onChange={() => change(v)}/><span>{label}</span>
    </label>)}
  </div></fieldset>;
}

export function ExportVideoModal({ replay, hitstopTicks, seriesId, campaignId, camera, client, onClose }: {
  replay: MatchReplayPackage; hitstopTicks?: readonly number[]; client?: ArenaClient; seriesId?: string; campaignId?: string;
  camera?: VideoExportRequest['camera']; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [options, setOptions] = useState<Pick<VideoExportRequest, keyof typeof defaults>>(defaults);
  const [job, setJob] = useState<VideoExportJob>(), [sending, setSending] = useState(false), [error, setError] = useState('');
  const active = job?.status === 'running', locked = sending || active, jobId = job?.id;
  const segments = useMemo(() => curateExportSegments(replay.header, replay.highlights, { mode: options.mode, speed: options.speed }, hitstopTicks),
    [replay, hitstopTicks, options.mode, options.speed]);
  function change<K extends keyof typeof options>(key: K, value: typeof options[K]) {
    setOptions(current => ({ ...current, [key]: value }));
    setJob(undefined); setError('');
  }
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      if (!locked) onClose();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [locked, onClose]);
  useEffect(() => {
    if (!client || !active || !jobId || sending) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await client.getExport(jobId, controller.signal);
        if (controller.signal.aborted) return;
        setJob(next); setError('');
        if (next.status !== 'running') return;
      } catch (e) {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : '读取导出进度失败');
      }
      timer = setTimeout(poll, 650);
    };
    timer = setTimeout(poll, 400);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [client, active, jobId, sending]);
  async function submit(cancel: boolean) {
    if (!client || sending) return;
    setSending(true); setError('');
    try {
      const next = cancel && job ? await client.cancelExport(job.id) : await client.startExport({
        ...options, replayId: replay.header.matchId, camera, seriesId, campaignId, webUrl: window.location.origin,
      });
      setJob(next);
    } catch (e) { setError(e instanceof Error ? e.message : '导出请求失败'); }
    finally { setSending(false); }
  }
  return <dialog ref={dialog} role="dialog" aria-modal="true" aria-labelledby="export-title" className="export-dialog"
    onCancel={e => { e.preventDefault(); if (!locked) onClose(); }}
    onClick={e => { if (e.target === dialog.current && !locked) onClose(); }}>
    <section className="export-card">
      <header><h2 id="export-title">导出视频</h2><button type="button" disabled={locked} aria-label="关闭导出窗口" onClick={onClose}>×</button></header>
      <fieldset className="export-fields" disabled={locked}>
        <Choices title="导出模式" value={options.mode} change={v => change('mode', v)} options={[['full', '完整比赛'], ['highlights', '精选高光集锦']]}/>
        <p className="export-estimate">{options.mode === 'highlights' && segments.length + ' 个片段 · '}预计时长 {duration(exportDuration(segments))}</p>
        <Choices title="分辨率" value={options.resolution} change={v => change('resolution', v)}
          options={[['1080p', '1080p (1920×1080)'], ['720p', '720p (1280×720)']]}/>
        <div className="export-pair">
          <Choices title="帧率" value={options.fps} change={v => change('fps', v)} options={[[60, '60 fps'], [30, '30 fps']]}/>
          <Choices title="倍速" value={options.speed} change={v => change('speed', v)} options={[[1, '1× 原速'], [2, '2× 速览']]}/>
        </div>
        <Choices title="画面模式" value={options.hud} change={v => change('hud', v)} options={[['full', '完整转播 HUD'], ['clean', '纯净无 HUD']]}/>
        {options.hud === 'full' && <Choices title="底部装备栏" value={options.board} change={v => change('board', v)}
          options={[['auto', '自动切换'], ['equipment', '常驻十人装备'], ['detail', '常驻英雄详情']]}/>}
        <Choices title="音频" value={options.audio ?? true} change={v => change('audio', v)} options={[[true, '完整四层声景'], [false, '静音']]}/>
      </fieldset>
      {!client && <p className="export-note">在仓库根目录运行 <code>pnpm dev</code> 并连接本地赛事服务，即可导出视频。</p>}
      {job && <div className="export-progress">
        <div role="status"><b>{stages[job.stage]}</b><span>{job.percent}%</span></div>
        <progress aria-label="导出进度" value={job.percent} max={100}/>
        <small>{job.renderedFrames} / {job.totalFrames} 帧 · {job.effectiveFps.toFixed(1)} fps · 剩余 {job.etaSeconds == null ? '—' : duration(job.etaSeconds)}</small>
        {job.outputPath && <p>已保存至 <code>{job.outputPath}</code></p>}
      </div>}
      {(error || job?.error) && <p className="export-error" role="alert">{error || job?.error}</p>}
      <footer>
        {active ? <button type="button" disabled={sending} onClick={() => void submit(true)}>取消导出</button>
          : job?.status === 'completed' && client ? <a className="export-primary" download href={client.exportDownloadUrl(job.id)}>下载 MP4</a>
          : <button type="button" className="export-primary" disabled={!client || sending} onClick={() => void submit(false)}>开始导出</button>}
      </footer>
    </section>
  </dialog>;
}
