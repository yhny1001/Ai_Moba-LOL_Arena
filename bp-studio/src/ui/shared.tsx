import { useEffect, useState } from 'react';
import { mediaUrl } from '../core/media';
import type { Envelope } from '../../server/store';
import type { Lane } from '../core/catalog';
import type { Team } from '../core/session';

export async function api<T = Envelope>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error ?? '请求失败');
  return data;
}
export function useFeed(live = true) {
  const [env, setEnv] = useState<Envelope | null>(null),
    [connected, setConnected] = useState(false);
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    let stopped = false,
      socket: WebSocket | undefined,
      retry: ReturnType<typeof setTimeout>;
    function receive(v: Envelope) {
      if (stopped) return;
      setOffset(v.serverTimeMs - Date.now());
      setEnv((old) => (old && old.revision > v.revision && socket?.readyState === WebSocket.OPEN ? old : v));
    }
    if (!live) {
      api('/api/session')
        .then(receive)
        .catch(() => {});
      return () => {
        stopped = true;
      };
    }
    function connect() {
      socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
      let first = true;
      socket.onopen = () => {
        if (!stopped) setConnected(true);
      };
      socket.onmessage = (e) => {
        const v = JSON.parse(e.data) as Envelope;
        if (first) {
          first = false;
          if (!stopped) {
            setEnv(v);
            setOffset(v.serverTimeMs - Date.now());
          }
        } else receive(v);
      };
      socket.onclose = () => {
        if (!stopped) {
          setConnected(false);
          retry = setTimeout(connect, 750);
        }
      };
      socket.onerror = () => socket?.close();
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket?.close();
    };
  }, [live]);
  return { env, connected, offset };
}
export function useWallTime(active: boolean, interval = 0) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    let id = 0,
      last = -Infinity;
    function tick(t: number) {
      if (t - last >= interval) {
        last = t;
        setNow(Date.now());
      }
      id = requestAnimationFrame(tick);
    }
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [active, interval]);
  return now;
}
const roleMarks: Record<Lane, { primary: string; secondary?: string }> = {
  TOP: {
    primary: 'M3 3h17v3.6H6.6V20H3V3Z',
    secondary: 'M9.5 9.5H20V20H9.5V9.5Zm3.3 3.3v3.9h3.9v-3.9h-3.9Z',
  },
  JUG: {
    primary:
      'M12 2.2c2.1 4.6 3.3 8.3 2.1 13.4 2.2-2 4-4.9 4.6-8.5 2 4.3 1.1 9.9-2.9 13.1-1.1.9-2.5 1.4-3.8 1.4s-2.7-.5-3.8-1.4C4.2 17 3.3 11.4 5.3 7.1c.6 3.6 2.4 6.5 4.6 8.5C8.7 10.5 9.9 6.8 12 2.2Z',
  },
  MID: {
    primary: 'M3 18.2 18.2 3H21v2.8L5.8 21H3v-2.8Z',
    secondary: 'M3 3h6.5v3.2H6.2v3.3H3V3Zm14.8 14.8H21V21h-6.5v-3.2h3.3v-3.3H21v3.3h-3.2Z',
  },
  ADC: {
    primary: 'M21 21H4v-3.6h13.4V4H21v17Z',
    secondary: 'M4 4h10.5v10.5H4V4Zm3.3 3.3v3.9h3.9V7.3H7.3Z',
  },
  SUP: {
    primary: 'M12 4.2 14.8 9l5.7 1.1-4.1 3.9 1 5.8L12 17l-5.4 2.8 1-5.8-4.1-3.9L9.2 9 12 4.2Z',
  },
};
export function RoleIcon({ lane, size = 20 }: { lane: Lane; size?: number }) {
  const mark = roleMarks[lane];
  return (
    <svg aria-label={lane} width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d={mark.primary} />
      {mark.secondary && <path d={mark.secondary} fillOpacity={0.34} />}
    </svg>
  );
}
export function Logo({ team }: { team: Team }) {
  return team.logo ? (
    <img
      className={'team-logo' + (team.whiteLogo ? ' white' : '')}
      src={
        team.whiteLogo && /^\/assets\/emblem_(cn|us)\.png$/.test(team.logo)
          ? team.logo.replace('.png', '_white.png')
          : mediaUrl(team.logo)
      }
      alt={team.name}
    />
  ) : (
    <b className="logo-text">{team.logoText || team.name}</b>
  );
}
