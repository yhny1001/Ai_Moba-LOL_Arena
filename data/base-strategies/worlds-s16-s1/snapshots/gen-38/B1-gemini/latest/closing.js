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
					if (lastSeatAction && (lastSeatAction.cast || lastSeatAction.instantCast || lastSeatAction.move?.mode && lastSeatAction.move.mode !== 'stop')) {
						return lastSeatAction;
					}
					const home = h.seatId[0] === 'B' ? { x: 1620, y: 1620 } : { x: 14380, y: 14380 };
					return { ...res, move: { mode: 'path_to', target: home }, intentTag: '收官避火' };
				}
			}
			return res;
		}
	};
}

module.exports = { ...core, wrap };
