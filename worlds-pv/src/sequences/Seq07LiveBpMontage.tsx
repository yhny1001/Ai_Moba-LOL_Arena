import {AbsoluteFill, interpolate, Sequence, useCurrentFrame, useVideoConfig} from 'remotion';
import {BP_BANS, BP_SLOTS_BLUE, BP_SLOTS_RED, SHOT_SLOTS, type BpSlotData} from '../data/game5Data';
import {BroadcastShot, OpticalFlash} from '../components/BroadcastShot';
import {BanMarks} from '../components/BanMarks';
import {ChampionEmblem, RoleIcon, TeamMark} from '../components/WorldsLogos';
import {clamp, enter} from '../components/motion';

const shots = [
  {slot: SHOT_SLOTS.bpCoachDario, from: 0, duration: 225, team: 'AML' as const, role: 'AML HEAD COACH', subject: 'DARIO AMODEI'},
  {slot: SHOT_SLOTS.bpCoachLiang, from: 225, duration: 225, team: 'CNL' as const, role: 'CNL HEAD COACH', subject: '梁文锋 · LIANG WENFENG'},
  {slot: SHOT_SLOTS.bpCnlIso, from: 450, duration: 210, team: 'CNL' as const, role: 'CNL · BOT LANE', subject: 'KIMI'},
  {slot: SHOT_SLOTS.bpClaudeLock, from: 660, duration: 240, team: 'AML' as const, role: 'AML · MID LANE', subject: 'CLAUDE'},
];

function LiveCamTag({team, role, subject}: {team: 'AML' | 'CNL'; role: string; subject: string}) {
  const frame = useCurrentFrame();
  const show = enter(frame, 3, 22);
  const accent = team === 'AML' ? '#00E5FF' : '#FFFFFF';
  return (
    <div style={{position: 'absolute', left: 48, top: 790, height: 56, padding: '0 20px 0 14px',
      background: 'rgba(3, 10, 34, 0.92)', borderLeft: `4px solid ${accent}`,
      borderTop: '1px solid rgba(255,255,255,0.28)', borderRight: '1px solid rgba(255,255,255,0.2)',
      display: 'flex', alignItems: 'center', gap: 14, opacity: show,
      transform: `translateX(${(1 - show) * -22}px)`}}>
      <TeamMark team={team} width={36} height={36}/>
      <div style={{display: 'flex', flexDirection: 'column', justifyContent: 'center', lineHeight: 1.05}}>
        <span style={{fontSize: 15, fontWeight: 700, letterSpacing: 1.6, color: accent}}>{role}</span>
        <span className="han" style={{fontSize: 25, fontWeight: 700, letterSpacing: 0.4, color: '#FFFFFF'}}>{subject}</span>
      </div>
    </div>
  );
}
const draftOrder = [...BP_SLOTS_BLUE, ...BP_SLOTS_RED].sort((a, b) => a.lockAtFrame - b.lockAtFrame);
const midLockFrame = BP_SLOTS_BLUE.find((slot) => slot.seat === 'B3')!.lockAtFrame;

function DraftSlot({slot}: {slot: BpSlotData}) {
  const frame = useCurrentFrame();
  const blue = slot.side === 'blue';
  const accent = blue ? '#00E5FF' : '#FFFFFF';
  const age = frame - slot.lockAtFrame;
  const locked = age >= 0;
  const teasing = slot.seat === 'B3' && frame >= 560 && !locked;
  const burst = slot.seat === 'B3' && age >= 0 && age < 26;
  const reveal = locked ? enter(frame, slot.lockAtFrame, 20) : 1;
  const pick = locked ? slot.championShort : teasing ? slot.hoverShort : slot.role;
  const surface = blue
    ? 'linear-gradient(155deg,#102A74,#091743 68%,#030A28)'
    : 'linear-gradient(205deg,#29355B,#101A3B 68%,#060D25)';
  const beam = `conic-gradient(from ${(frame - 560) * 5}deg,#00E5FF, #143676 17%, #16224C 33%, #FFD883 46%, #FFFFFF 49%, #142252 57%, #142252 78%, #00E5FF 97%)`;
  return (
    <div aria-label={`${slot.seat} ${slot.player} · ${pick}`} style={{position: 'relative', minWidth: 0,
      borderRight: '1px solid rgba(255,255,255,.32)', background: teasing ? beam : surface}}>
      <div style={{position: 'absolute', inset: teasing ? 3 : 0, overflow: 'hidden', background: surface}}>
        <div style={{position: 'absolute', top: 7, left: 8, fontSize: 15, fontWeight: 700, color: '#C7D7EE'}}>{slot.seat}</div>
        <div style={{position: 'absolute', top: 11, height: 73, width: '100%', display: 'grid',
          placeItems: 'center', color: locked || teasing ? accent : '#8497BA',
          opacity: locked ? .72 + .28 * reveal : teasing ? 1 : .55,
          transform: `scale(${locked ? 1 + .14 * (1 - reveal) : 1})`}}>
          {locked ? <ChampionEmblem code={slot.championCode} width={73} height={73}/>
            : <RoleIcon role={slot.role} width={teasing ? 58 : 44} height={teasing ? 58 : 44}/>}
        </div>
        <div className="display" style={{position: 'absolute', left: 0, right: 0, top: 92, textAlign: 'center',
          fontSize: locked || teasing ? 26 : 21, color: teasing ? '#00E5FF' : locked ? '#FFFFFF' : '#96A8C5'}}>
          {pick}
        </div>
        <div style={{position: 'absolute', bottom: 0, left: 0, right: 0, height: 43,
          borderTop: `2px solid ${locked || teasing ? accent : '#425575'}`, background: '#030A22',
          display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 6}}>
          <RoleIcon role={slot.role} width={17} height={17} style={{color: accent}}/>
          <span style={{fontSize: 23, fontWeight: 700}}>{slot.player}</span>
        </div>
        {locked && age < 22 && <div style={{position: 'absolute', top: '-18%', height: '135%', width: '44%',
          left: `${interpolate(age, [0, 21], [-48, 142], clamp)}%`, transform: 'skewX(-22deg)',
          background: 'linear-gradient(90deg,transparent,rgba(143,249,255,.62),rgba(255,255,255,.74),transparent)'}}/>}
      </div>
      {burst && <div style={{position: 'absolute', bottom: '100%', left: '50%', height: 260, width: 108,
        transform: `translateX(-50%) scaleX(${interpolate(age, [0, 3, 25], [.36, 1, .12], clamp)})`,
        opacity: interpolate(age, [0, 8, 25], [1, .94, 0], clamp), zIndex: 2,
        background: 'linear-gradient(90deg,transparent,#00E5FF55 28%,#00E5FF 47%,white 50%,#00E5FF 54%,#00E5FF55 72%,transparent)',
        maskImage: 'linear-gradient(0deg,black 15%,rgba(0,0,0,.84) 57%,transparent)'}}/>}
    </div>
  );
}

function TeamEnd({team}: {team: 'AML' | 'CNL'}) {
  return (
    <div style={{display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      gap: 9, background: team === 'AML' ? '#081B68' : '#141F43'}}>
      <TeamMark team={team} width={78} height={78}/>
      <div className="display" style={{fontSize: 31}}>{team}</div>
    </div>
  );
}

function DraftDock() {
  const frame = useCurrentFrame();
  const {fps, durationInFrames} = useVideoConfig();
  const next = draftOrder.find((slot) => frame < slot.lockAtFrame);
  const remaining = 1 - frame / (durationInFrames - 1);
  const seconds = Math.ceil((durationInFrames - 1 - frame) / fps);
  return (
    <div style={{position: 'absolute', left: 0, top: 868, width: 1920, height: 212, background: '#030A22'}}>
      <div style={{position: 'relative', height: 34, display: 'grid', gridTemplateColumns: '1fr 400px 1fr',
        borderTop: '1px solid #88D3FF', borderBottom: '1px solid #40578D', background: '#06112E'}}>
        <div style={{padding: '0 16px', display: 'flex', alignItems: 'center', gap: 10}}>
          <b style={{fontSize: 15, color: '#00E5FF'}}>BAN</b><BanMarks models={BP_BANS.blue} size={25} names/>
        </div>
        <div style={{position: 'relative', display: 'grid', placeItems: 'center', paddingBottom: 3,
          fontSize: 18, fontWeight: 700, letterSpacing: 1}}>
          {next ? `${next.side === 'blue' ? 'AML' : 'CNL'} PICK · ${next.seat}` : 'DRAFT LOCKED'}
          <div style={{position: 'absolute', bottom: 0, left: 0, right: 0, height: 4, background: '#192C58'}}>
            <div style={{height: '100%', width: `${remaining * 100}%`, position: 'relative', background: '#00E5FF'}}>
              <div style={{position: 'absolute', right: 0, width: 8, height: 4, background: 'white', boxShadow: '0 0 9px 2px #00E5FF'}}/>
            </div>
          </div>
        </div>
        <div style={{padding: '0 16px', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10}}>
          <BanMarks models={BP_BANS.red} size={25} names/><b style={{fontSize: 15}}>BAN</b>
        </div>
      </div>
      <div style={{height: 178, display: 'grid',
        gridTemplateColumns: '110px repeat(5,minmax(0,1fr)) 168px repeat(5,minmax(0,1fr)) 110px'}}>
        <TeamEnd team="AML"/>
        {BP_SLOTS_BLUE.map((slot) => <DraftSlot key={slot.seat} slot={slot}/>)}
        <div style={{display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 9,
          background: 'linear-gradient(180deg,#10276C,#020820 78%)', borderInline: '1px solid #6785B2'}}>
          <div style={{fontSize: 21, fontWeight: 700, letterSpacing: 2}}>GAME 5</div>
          <div className="display" style={{fontSize: 51}}>00:{String(seconds).padStart(2, '0')}</div>
          <div style={{fontSize: 18, letterSpacing: 1}}>FEARLESS</div>
        </div>
        {BP_SLOTS_RED.map((slot) => <DraftSlot key={slot.seat} slot={slot}/>)}
        <TeamEnd team="CNL"/>
      </div>
    </div>
  );
}

export function Seq07LiveBpMontage() {
  return (
    <AbsoluteFill>
      {shots.map(({slot, from, duration, team, role, subject}) =>
        <Sequence key={slot.id} from={from} durationInFrames={duration} name={slot.label}>
          <BroadcastShot slot={slot} flashAtFrame={from > 0 ? 0 : undefined}/>
          <LiveCamTag team={team} role={role} subject={subject}/>
        </Sequence>,
      )}
      <OpticalFlash atFrame={midLockFrame} duration={22}/>
      <div style={{position: 'absolute', top: 22, left: 48, right: 48, height: 36, padding: '0 16px',
        background: 'linear-gradient(90deg,#061136,#101F51,#061136)', borderBottom: '1px solid #6E86B8',
        display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', fontSize: 20, fontWeight: 700}}>
        <span>WORLDS 26 · GAME 5 FEARLESS DRAFT</span>
        <span>AML 2 - 2 CNL</span>
        <span style={{textAlign: 'right'}}>G1–G4 GLOBAL EXHAUSTED POOL</span>
      </div>
      <DraftDock/>
    </AbsoluteFill>
  );
}
