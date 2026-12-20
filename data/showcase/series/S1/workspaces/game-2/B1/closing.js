const core = require('@arena/sdk/closing-core');
const { hypot, max } = Math;

function wrap(agent) {
	let lastSeatAction = null;
	const spy = {
		...agent,
		onMatchStart(init) {
			lastSeatAction = null;
			return agent.onMatchStart?.(init);
		},
		onTick(ctx) {
			lastSeatAction = agent.onTick(ctx);
			return lastSeatAction;
		}
	};
	const wrapped = core.wrap(spy);
	let prevHp = Infinity, lastTick = -1, underFireUntil = 0;
	return {
		...wrapped,
		onMatchStart(init) {
			prevHp = Infinity; lastTick = -1; underFireUntil = 0;
			return wrapped.onMatchStart?.(init);
		},
		onTick(ctx) {
			const h = ctx.self;
			if (!h || !h.hp) {
				prevHp = Infinity; lastTick = ctx.tick; underFireUntil = 0;
				return wrapped.onTick(ctx);
			}
			const tookDmg = ctx.tick === lastTick + 1 && h.hp < prevHp;
			const res = wrapped.onTick(ctx);
			prevHp = h.hp;
			lastTick = ctx.tick;
			if (res && res.intentTag === '收官等兵线' && res.move?.mode === 'stop' && !res.cast && !res.instantCast) {
				if (tookDmg) underFireUntil = ctx.tick + 25;
				const here = h.position, range = h.stats.attackRange || 175;
				const foeClose = ctx.sense.visibleEnemies.some(e => e.hp > 0 &&
					hypot(e.position.x - here.x, e.position.y - here.y) <= max(range + 180, (e.attackRange || 450) + 120));
				if (tookDmg || ctx.tick < underFireUntil || foeClose) {
					const info = core.inspect(ctx);
					const mySide = h.seatId[0] === 'B' ? 'blue' : 'red';
					const home = mySide === 'blue' ? { x: 1620, y: 1620 } : { x: 14380, y: 14380 };
					const clip = v => Math.round(Math.max(0, Math.min(16000, v)));
					const stepToward = (from, to, len) => {
						const dx = to.x - from.x, dy = to.y - from.y, d = hypot(dx, dy) || 1;
						const k = Math.min(1, len / d);
						return { x: clip(from.x + dx * k), y: clip(from.y + dy * k) };
					};
					if (info?.zeroThreatTicks > 0 && info.onEnemyHighGround) {
						const aggroTower = ctx.sense.structures.find(t => t.side !== mySide && t.kind === 'turret' && t.hp > 0 &&
							(t.aggroTargetId === h.id || hypot(t.position.x - here.x, t.position.y - here.y) <= 840));
						if (!aggroTower && h.hp >= h.maxHp * 0.35) return res;
						if (aggroTower) {
							const td = hypot(here.x - aggroTower.position.x, here.y - aggroTower.position.y) || 1;
							const out = { x: clip(aggroTower.position.x + (here.x - aggroTower.position.x) * 900 / td), y: clip(aggroTower.position.y + (here.y - aggroTower.position.y) * 900 / td) };
							const dest = ctx.nav.isWalkable(out) ? out : stepToward(here, home, 260);
							return { ...res, move: { mode: 'path_to', target: dest }, intentTag: '收官避火' };
						}
					}
					if (lastSeatAction && (lastSeatAction.cast || lastSeatAction.instantCast || lastSeatAction.move?.mode && lastSeatAction.move.mode !== 'stop')) {
						return lastSeatAction;
					}
					const allyWave = ctx.sense.minions
						.filter(m => m.hp > 0 && m.side === mySide && hypot(m.position.x - here.x, m.position.y - here.y) <= 900)
						.sort((a, b) => hypot(a.position.x - home.x, a.position.y - home.y) - hypot(b.position.x - home.x, b.position.y - home.y))[0];
					const behindWave = allyWave && stepToward(allyWave.position, home, 160);
					const shortBack = behindWave && ctx.nav.isWalkable(behindWave) ? behindWave : stepToward(here, home, 280);
					return { ...res, move: { mode: 'path_to', target: shortBack }, intentTag: '收官避火' };
				}
			}
			return res;
		}
	};
}

module.exports = { ...core, wrap };
