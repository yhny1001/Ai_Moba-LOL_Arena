import { Fragment, useState } from 'react';
import type { SeatSnapshot } from '../data/scrim-campaign.js';

function tokens(line: string) {
  const parts = line.split(
    /(\/\/.*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:const|let|return|if|else|function|exports|module|true|false|undefined|require|new|Math|Number)\b|\b\d+(?:\.\d+)?\b)/g,
  );
  return parts.map((p, i) => (
    <span
      key={i}
      className={p.startsWith('//') ? 'comment' : /^['"]/.test(p) ? 'str' : /^\d/.test(p) ? 'num' : i % 2 ? 'kw' : ''}
    >
      {p}
    </span>
  ));
}
function Line({ text, n, sign = '' }: { text: string; n?: number; sign?: string }) {
  return (
    <div className={'code-line ' + (sign === '+' ? 'added' : sign === '-' ? 'removed' : '')}>
      <i>{n ?? ''}</i>
      <em>{sign}</em>
      <code>{tokens(text)}</code>
    </div>
  );
}
interface DiffLine {
  text: string;
  sign: string;
  old?: number;
  next?: number;
}
function parsePatch(patch: string | undefined, source: string): DiffLine[] {
  if (!patch)
    return source
      .trimEnd()
      .split('\n')
      .map((text, i) => ({ text, sign: ' ', old: i + 1, next: i + 1 }));
  const rows: DiffLine[] = [];
  let before = 0,
    after = 0,
    hunk = false;
  for (const line of patch.trimEnd().split('\n')) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (head) {
      before = Number(head[1]);
      after = Number(head[2]);
      hunk = true;
      continue;
    }
    if (!hunk || ![' ', '-', '+'].includes(line[0] ?? '')) continue;
    const sign = line[0]!;
    rows.push({
      text: line.slice(1),
      sign,
      old: sign === '+' ? undefined : before++,
      next: sign === '-' ? undefined : after++,
    });
  }
  return rows;
}
function align(rows: DiffLine[]) {
  const pairs: [DiffLine | undefined, DiffLine | undefined][] = [];
  for (let i = 0; i < rows.length;) {
    if (rows[i]!.sign === ' ') {
      const context = rows[i++]!;
      pairs.push([context, context]);
      continue;
    }
    const removed: DiffLine[] = [],
      added: DiffLine[] = [];
    while (i < rows.length && rows[i]!.sign !== ' ') {
      const row = rows[i++]!;
      (row.sign === '+' ? added : removed).push(row);
    }
    for (let j = 0; j < Math.max(removed.length, added.length); j++) pairs.push([removed[j], added[j]]);
  }
  return pairs;
}
type FileGroup = 'changed' | 'core' | 'heroes' | 'archetypes' | 'all';

function groupOfFile(path: string): Exclude<FileGroup, 'changed' | 'all'> {
  if (path.startsWith('heroes/')) return 'heroes';
  if (path.startsWith('archetypes/')) return 'archetypes';
  return 'core';
}

export function CodeReader({
  snapshot,
  diff = false,
  initial = 'base.js',
  featuredFile,
}: {
  snapshot: SeatSnapshot;
  diff?: boolean;
  initial?: string;
  featuredFile?: string;
}) {
  const files = Object.keys(snapshot.files),
    changes = new Map(snapshot.changedFiles.map((file) => [file.path, file]));
  const defaultFile = diff && !changes.has(initial) && snapshot.changedFiles[0] && files.includes(snapshot.changedFiles[0].path)
    ? snapshot.changedFiles[0].path
    : (featuredFile && files.includes(featuredFile) ? featuredFile : initial);
  const [choice, choose] = useState(defaultFile),
    [mode, setMode] = useState<'unified' | 'split'>('unified');
  const path = files.includes(choice) ? choice : (files[0] ?? '');
  const showGroups = files.length > 10;
  const [group, setGroup] = useState<FileGroup>(() =>
    diff && changes.size > 0 ? 'changed' : groupOfFile(files.includes(defaultFile) ? defaultFile : (files[0] ?? '')),
  );
  const grouped = {
    changed: files.filter((f) => changes.has(f)),
    core: [
      ...(featuredFile && files.includes(featuredFile) ? [featuredFile] : []),
      ...files.filter((f) => groupOfFile(f) === 'core' && f !== featuredFile),
    ],
    heroes: [
      ...(featuredFile && files.includes(featuredFile) && featuredFile.startsWith('heroes/') ? [featuredFile] : []),
      ...files.filter((f) => groupOfFile(f) === 'heroes' && f !== featuredFile),
    ],
    archetypes: files.filter((f) => groupOfFile(f) === 'archetypes'),
    all: files,
  };
  const visibleFiles = showGroups ? (grouped[group].length ? grouped[group] : files) : files;
  const patch = changes.get(path)?.unifiedDiff;
  const contents = snapshot.files[path] ?? '';
  const delta = parsePatch(patch, contents);
  const groupDefs: { id: FileGroup; label: string; count: number }[] = [
    ...(diff && grouped.changed.length > 0 ? [{ id: 'changed' as const, label: '已修改', count: grouped.changed.length }] : []),
    { id: 'core', label: '核心模块', count: files.filter((f) => groupOfFile(f) === 'core').length },
    ...(grouped.heroes.length > 0 ? [{ id: 'heroes' as const, label: '英雄专精', count: grouped.heroes.length }] : []),
    ...(grouped.archetypes.length > 0 ? [{ id: 'archetypes' as const, label: '流派模板', count: grouped.archetypes.length }] : []),
    { id: 'all', label: '全部', count: files.length },
  ];
  return (
    <section className="reader">
      <header>
        <span className="kicker">WORKSPACE</span>
        <b>多文件工作区</b>
        {diff && (
          <div className="seg">
            <button className={mode === 'unified' ? 'active' : ''} onClick={() => setMode('unified')}>
              Unified
            </button>
            <button className={mode === 'split' ? 'active' : ''} onClick={() => setMode('split')}>
              Split
            </button>
          </div>
        )}
      </header>
      {showGroups && (
        <div className="file-groups" role="tablist" aria-label="工作区模块分组">
          {groupDefs.map((g) => (
            <button
              key={g.id}
              type="button"
              role="tab"
              aria-selected={group === g.id}
              className={group === g.id ? 'active' : ''}
              onClick={() => {
                setGroup(g.id);
                const list = grouped[g.id];
                if (list.length > 0 && !list.includes(path)) choose(list[0]!);
              }}
            >
              {g.label}
              <small>{g.count}</small>
            </button>
          ))}
        </div>
      )}
      <div className="file-tabs">
        {visibleFiles.map((f) => {
          const change = diff && changes.get(f);
          const shortLabel =
            group === 'heroes' && f.startsWith('heroes/')
              ? f.slice('heroes/'.length)
              : group === 'archetypes' && f.startsWith('archetypes/')
                ? f.slice('archetypes/'.length)
                : f;
          const isFeatured = f === featuredFile;
          return (
            <button key={f} title={change ? f + (change.kind === 'add' ? ' · 新增' : ' · 已修改') : f}
              className={(path === f ? 'active' : '') + (isFeatured ? ' featured-file' : '')} onClick={() => choose(f)}>
              {isFeatured ? '★ ' + shortLabel : shortLabel}{change && <small aria-hidden="true">{change.kind === 'add' ? 'A' : 'M'}</small>}
            </button>
          );
        })}
      </div>
      {diff && (
        <div className="file-status">
          <span>
            {snapshot.previousVersion ?? '∅'} → {snapshot.version}
          </span>
          <b>{patch ? '已修改' : '沿用此文件'}</b>
        </div>
      )}
      <div className={'code-scroll ' + (diff && mode === 'split' ? 'split' : '')}>
        {diff && mode === 'split' ? (
          <>
            <small>上一版</small>
            <small>当前版</small>
            {align(delta).map(([before, after], i) => (
              <Fragment key={i}>
                <Line n={before?.old} sign={before?.sign} text={before?.text ?? ''} />
                <Line n={after?.next} sign={after?.sign} text={after?.text ?? ''} />
              </Fragment>
            ))}
          </>
        ) : diff ? (
          delta.map((l, i) => <Line key={i} n={l.next ?? l.old} sign={l.sign} text={l.text} />)
        ) : (
          contents
            .trimEnd()
            .split('\n')
            .map((l, i) => <Line key={i} n={i + 1} text={l} />)
        )}
      </div>
    </section>
  );
}
