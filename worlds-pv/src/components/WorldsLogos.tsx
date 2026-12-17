import type {ReactNode, SVGProps} from 'react';
import type {BpSlotData} from '../data/game5Data';

type MarkProps = SVGProps<SVGSVGElement>;

export function AML(props: MarkProps) {
  return (
    <svg viewBox="0 0 100 100" fill="currentColor" aria-label="AML" {...props}>
      <path d="M4 68 42 9h16l38 59-20-8-26-39-26 39z"/>
      <path d="m14 71 23-31 13 19 13-19 23 31-14-5-10-12-12 21-12-21-10 12z"/>
      <path d="m22 72 18 6 10 9 10-9 18-6-28 25z"/>
    </svg>
  );
}

export function CNL(props: MarkProps) {
  return (
    <svg viewBox="0 0 100 100" fill="currentColor" aria-label="CNL" {...props}>
      <path d="M6 22 72 7 55 22 25 29l-1 23 24 23 20-12-19 30L6 59z"/>
      <path d="m33 35 54-15 8 9-15 32-17 8 12-25-24 12 5-14-24 8z"/>
      <path d="m62 27 25-17-4 13-15 9z"/>
    </svg>
  );
}

export function TeamMark({team, ...props}: MarkProps & {team: string}) {
  return team === 'AML' ? <AML {...props}/> : <CNL {...props}/>;
}

function CrownPaths() {
  return (
    <g stroke="currentColor" strokeWidth="3.8" fill="none" strokeLinejoin="miter">
      <path d="m6 18 11 1 6-9 9 8 7-9 7 4 5-6 7 5 7-3 7 10 8-9 6 9 9-1c-1 22-7 37-18 50L65 57l7-8-5-18-10-5-8-7-9 8-8 6-5 17 9 8-13 11C13 54 7 37 6 18Z"/>
      <path d="M20 19 23 31m55-12-2 12M35 49l5-14 9-6 11 7 6 13-11 9H45Z"/>
      <path fill="currentColor" stroke="none" d="m42 42 7 3 10-5-4 12-6 4-5-7z"/>
      <path d="m29 68 15-11 13 1 16 11 13 14-4 5-6-1-19-17-8-2-19 16-9 4-6-4 2-6Z"/>
      <path d="M36 78v8l14 9 14-9V75l-13-6-9 5m8 1v19"/>
    </g>
  );
}

export function WorldsCrest(props: MarkProps) {
  return <svg viewBox="0 0 100 100" aria-label="Worlds" {...props}><CrownPaths/></svg>;
}

export function Worlds26Mark(props: MarkProps) {
  return (
    <svg viewBox="0 0 178 100" fill="currentColor" aria-label="Worlds 26" {...props}>
      <CrownPaths/>
      <path d="M101 32V21q0-17 17-17t17 17v9q0 10-7 23l-14 27h21v15h-35V81l17-36q5-11 5-18v-5q0-5-4-5t-4 5v10Z"/>
      <path fillRule="evenodd" d="M141 24q0-20 17-20 17 0 17 18v10h-13V21q0-4-4-4t-4 5v20q4-4 9-4 13 0 13 16v24q0 18-18 18-17 0-17-18Zm13 32v22q0 5 4 5t4-5V56q0-5-4-5t-4 5Z"/>
    </svg>
  );
}

const rolePaths: Record<BpSlotData['role'], ReactNode> = {
  TOP: <><path d="M7 7h50L45 19H19v26L7 57z"/><path opacity=".48" d="M25 25h15v15H25zM46 45l11-11v23H34z"/></>,
  JUG: <path d="m10 7 18 16 7 15-3-23 7-13 5 22-4 19 14-22 5-4-5 23-18 18-14-11-8-19 10 7z"/>,
  MID: <><path d="M6 46 46 6h12v12L18 58H6z"/><path opacity=".55" d="M7 7h22L7 29zm50 50H35l22-22z"/></>,
  ADC: <><path d="M7 57h50V7L45 19v26H19z"/><path opacity=".48" d="M25 25h15v15H25zM7 7h23L7 30z"/></>,
  SUP: <path d="m2 14 20 7 10-6 10 6 20-7-7 14-14 4-4 7-5-6-5 6-4-7-14-4zm26 28 4-5 4 5v10l-4 7-4-7z"/>,
};

export function RoleIcon({role, ...props}: MarkProps & {role: BpSlotData['role']}) {
  return <svg viewBox="0 0 64 64" fill="currentColor" aria-label={role} {...props}>{rolePaths[role]}</svg>;
}

const emblems: Record<string, ReactNode> = {
  OP5: <>{Array.from({length: 13}, (_, i) =>
    <path key={i} transform={`rotate(${i * 360 / 13} 50 50)`} d={i % 2 ? 'm47 9 7 2-2 41-5-2z' : 'm46 4 8 1-2 48-6-3z'}/>
  )}<circle cx="50" cy="50" r="10"/></>,
  V4F: <path fillRule="evenodd" d="M4 38q15 8 27 0l14-11q19-10 36 11l13-12-2 16-12 9q-6 20-25 26l6-13Q29 77 4 38Zm47-1 5 5 6-5-7-3Z"/>,
  SOL: <g fill="none" stroke="currentColor" strokeWidth="6">{Array.from({length: 6}, (_, i) =>
    <path key={i} transform={`rotate(${i * 60} 50 50)`} d="m49 33 14-8q13-7 20 5l4 8q4 9-4 16L67 64V45L50 35"/>
  )}</g>,
  KM3: <><path d="M13 13h18v46L68 13h24L55 54l34 33H64L38 61l-7 8v18H13z"/><path d="m80 5 4 7 8 2-8 3-4 7-2-7-7-3 7-2z"/></>,
  GK3: <><path fillRule="evenodd" d="M84 19 72 33a29 29 0 0 0-41 37l-9 12a43 43 0 0 1 62-63ZM32 85l12-13a29 29 0 0 0 33-30l11-13a43 43 0 0 1-56 56Z"/><path d="M12 93 68 24 95 7 39 77z"/></>,
  GM8: <><path d="m49 4 11 29 31 16-31 12-11 32-12-32L7 49l30-16z"/><path d="m81 5 4 10 11 4-11 4-4 12-4-12-10-4 10-4z"/></>,
  QW4: <>{[0, 120, 240].map((r) => <path key={r} transform={`rotate(${r} 50 50)`} d="M48 5 73 46l-7 13-19-31-12 20H19z"/>)}</>,
  SCT: <path fillRule="evenodd" d="m22 88 6-31-9-14 7-17 8 7 3-25 12 26 10-23 4 27 13 10 13 3-4 15-20 3-9 19Zm35-41 5 7 6-5Z"/>,
  SD2: <><path d="M48 81Q11 77 12 40q34 0 36 41ZM51 73Q39 27 87 13q2 44-36 60Z"/><path d="m44 89 7-26 7-8-7 34z"/></>,
  GLM: <><path d="m9 27 38-20 39 19-38 20zM9 34l35 18v38L9 70zM51 53l38-20v15L65 60v8l24-12v15L51 91z"/></>,
};

export function ChampionEmblem({code, ...props}: MarkProps & {code: string}) {
  return <svg viewBox="0 0 100 100" fill="currentColor" aria-label={code} {...props}>{emblems[code]}</svg>;
}
