// Spring motion, after the feel of FlClash's prism_ui (its own code is GPL, so none of it is
// copied here; only the idea and the published spring numbers). A damped spring is simulated
// once and turned into a CSS linear() easing, so the browser runs the motion by itself and
// nothing is computed per frame while you type or scroll.

export interface SpringSpec {
	/** stiffness, with mass 1 */
	stiffness: number;
	/** damping ratio: 1 settles without overshoot, below 1 swings past and back */
	ratio: number;
	/** starting speed, in "whole distances per second" (0 = starts still) */
	v0?: number;
}

export interface SpringCurve {
	/** a CSS easing, e.g. "linear(0, 0.12, …, 1)" */
	easing: string;
	/** how long it runs until it is still, in milliseconds */
	ms: number;
}

/** A spring given as duration and bounce (the way Apple and Flutter describe them). */
export function withDuration(seconds: number, bounce: number, v0 = 0): SpringSpec {
	const w = (2 * Math.PI) / seconds;
	return { stiffness: w * w, ratio: 1 - Math.max(0, Math.min(0.9, bounce)), v0 };
}

/** The press spring from prism_ui's dock: mass 1, stiffness 311, damping ratio 0.593. */
export const PRESS: SpringSpec = { stiffness: 311, ratio: 0.593 };
/** prism_ui's "travel" spring: 400 ms, bounce 0.15 */
export const TRAVEL: SpringSpec = withDuration(0.4, 0.15);
/** prism_ui's "settle" spring: 500 ms, bounce 0.32 */
export const SETTLE: SpringSpec = withDuration(0.5, 0.32);
/** the travel spring without the overshoot, for things that close or that sit against a screen edge */
export const GLIDE: SpringSpec = { stiffness: TRAVEL.stiffness, ratio: 1 };

/** Runs the spring from 0 to 1 and returns it as a linear() easing and its length. */
export function springCurve(spec: SpringSpec, maxMs = 1200): SpringCurve {
	const k = spec.stiffness, c = 2 * spec.ratio * Math.sqrt(k);
	let y = 1, v = -(spec.v0 ?? 0);            // y = distance still to go, v its speed (per second)
	const dt = 0.0005, track: number[] = [0];
	let t = 0, end = maxMs / 1000;
	while (t < end) {
		v += (-k * y - c * v) * dt;
		y += v * dt;
		t += dt;
		track.push(1 - y);
		if (Math.abs(y) < 0.001 && Math.abs(v) < 0.02) { end = t; break; }
	}
	const n = Math.max(8, Math.min(60, Math.round(end * 80)));
	const pts: string[] = [];
	for (let i = 0; i <= n; i++) {
		const p = i === n ? 1 : i === 0 ? 0 : track[Math.round((i / n) * (track.length - 1))];
		pts.push(String(+p.toFixed(4)));
	}
	return { easing: `linear(${pts.join(", ")})`, ms: Math.max(1, Math.round(end * 1000)) };
}

/**
 * The easing for moving something from `from` to `to` (in px) when it is already moving at
 * `speed` px/ms, as a finger lets go. The motion carries that speed on, then settles.
 */
export function carry(spec: SpringSpec, from: number, to: number, speed: number): SpringCurve {
	const d = to - from;
	const v0 = Math.abs(d) < 1 ? 0 : Math.max(-20, Math.min(40, (speed * 1000) / d));
	return springCurve({ ...spec, v0 });
}

/** The CSS variables the stylesheet reads: --mt-spring-press / -travel / -settle / -glide, and their -ms. */
export function springVars(): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [name, spec] of [["press", PRESS], ["travel", TRAVEL], ["settle", SETTLE], ["glide", GLIDE]] as const) {
		const c = springCurve(spec);
		out[`--mt-spring-${name}`] = c.easing;
		out[`--mt-spring-${name}-ms`] = `${c.ms}ms`;
	}
	return out;
}
