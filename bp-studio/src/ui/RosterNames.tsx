import { useRef, useState, type FormEvent } from 'react';
import { laneLabels, lanes, sides, type Lane, type Side } from '../core/catalog';
import type { Session, Team } from '../core/session';
import { Logo } from './shared';

type Patch = (value: unknown) => Promise<boolean>;
type NameField = 'name' | Lane;
type Edits = Partial<Record<Side, Partial<Record<NameField, string>>>>;
const sideLabel = { blue: '蓝方', red: '红方' };

function CoachInput({ side, name, patch }: { side: Side; name: string; patch: Patch }) {
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<{ value: string; saved: Promise<void> } | null>(null);
  function commit() {
    if (draft === null) return;
    const value = draft;
    if (!pending.current && value === name) {
      setDraft(null);
      return;
    }
    if (pending.current?.value === value) return;
    const previous = pending.current?.saved ?? Promise.resolve();
    const saved = previous.then(async () => {
      const ok = await patch({ teams: { [side]: { coach: value } } });
      if (pending.current?.saved === saved) {
        pending.current = null;
        if (ok) setDraft((current) => (current === value ? null : current));
      }
    });
    pending.current = { value, saved };
  }
  return (
    <label className="roster-coach">
      <span>COACH:</span>
      <input
        aria-label={sideLabel[side] + '主教练'}
        title={name}
        placeholder="未设置"
        maxLength={60}
        value={draft ?? name}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

export function RosterNames({
  teams,
  patch,
  onStart,
}: {
  teams: Session['teams'];
  patch: Patch;
  onStart?: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState<Partial<Record<Side, boolean>>>({});
  const [edits, setEdits] = useState<Edits>({});
  const [saving, setSaving] = useState(false);
  const setup = Boolean(onStart);
  const editing = Boolean(setup || open.blue || open.red);

  function change(side: Side, field: NameField, value: string) {
    setEdits((prev) => ({ ...prev, [side]: { ...prev[side], [field]: value } }));
  }
  function toggle(side: Side) {
    setOpen((prev) => ({ ...prev, [side]: !prev[side] }));
    setEdits((prev) => ({ ...prev, [side]: undefined }));
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const start = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'start';
    const updates: Partial<Record<Side, Partial<Pick<Team, 'name' | 'players'>>>> = {};
    for (const side of sides) {
      const fields = edits[side];
      if (!fields) continue;
      const team = teams[side];
      const update: Partial<Pick<Team, 'name' | 'players'>> = {};
      if (fields.name !== undefined && fields.name.trim() !== team.name) update.name = fields.name.trim();
      const players = lanes.map((lane, i) => fields[lane]?.trim() ?? team.players[i]!);
      if (players.some((name, i) => name !== team.players[i])) update.players = players;
      if (Object.keys(update).length) updates[side] = update;
    }
    setSaving(true);
    try {
      if (Object.keys(updates).length && !(await patch({ teams: updates }))) return;
      setEdits({});
      setOpen({});
      if (start) await onStart?.();
    } finally {
      setSaving(false);
    }
  }
  return (
    <form className="roster-names" onSubmit={save}>
      <div className="roster-columns">
        {sides.map((side) => {
          const team = teams[side];
          return (
            <div className="roster-side" key={side}>
              <header className={side}>
                <div className="roster-identity">
                  <Logo team={{ ...team, whiteLogo: false }} />
                  <b title={team.name}>{team.name}</b>
                  <small>{sideLabel[side]}</small>
                </div>
                <CoachInput side={side} name={team.coach} patch={patch} />
                {!setup && (
                  <button
                    type="button"
                    className="edit-names"
                    aria-label={sideLabel[side] + (open[side] ? '取消编辑阵容名' : '编辑阵容名')}
                    aria-expanded={!!open[side]}
                    disabled={saving}
                    onClick={() => toggle(side)}
                  >
                    {open[side] ? '取消编辑' : '编辑阵容名'}
                  </button>
                )}
              </header>
              {(setup || open[side]) && (
                <fieldset className="roster-fields" aria-label={sideLabel[side] + '阵容名'} disabled={saving}>
                  <label>
                    战队简称
                    <input
                      aria-label={sideLabel[side] + '战队简称'}
                      required
                      maxLength={100}
                      value={edits[side]?.name ?? team.name}
                      onChange={(e) => change(side, 'name', e.target.value)}
                    />
                  </label>
                  {lanes.map((lane, i) => (
                    <label key={lane}>
                      {laneLabels[lane]}
                      <input
                        aria-label={sideLabel[side] + laneLabels[lane] + '选手 ID'}
                        required
                        maxLength={100}
                        value={edits[side]?.[lane] ?? team.players[i]}
                        onChange={(e) => change(side, lane, e.target.value)}
                      />
                    </label>
                  ))}
                </fieldset>
              )}
            </div>
          );
        })}
      </div>
      {editing && (
        <div className="roster-commands">
          <button type="submit" value="save" disabled={saving}>
            保存阵容名
          </button>
          {setup && (
            <button type="submit" value="start" className="primary" disabled={saving}>
              开始 BP
            </button>
          )}
        </div>
      )}
    </form>
  );
}
