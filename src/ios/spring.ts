/* Damped springs as CSS easing curves.
 *
 * The numbers fed in here (stiffness, damping ratio, duration and bounce) are the motion values
 * that prism_ui (github.com/chen08209/prism_ui) measured on iOS. Only the values are taken; this
 * file is written from the physics, not from its code.
 *
 * A spring starts at 0, heads for 1 and is sampled into a CSS `linear()` curve, so the browser
 * plays it on its own thread like any other animation.
 */

export interface Spring {
	/** Mass, usually 1. */
	mass: number;
	/** Stiffness k. */
	stiffness: number;
	/** Damping coefficient c (not the ratio). */
	damping: number;
}

/** A spring by its damping ratio: 1 is critically damped, below 1 bounces. */
export function springByRatio(stiffness: number, ratio: number, mass = 1): Spring {
	return { mass, stiffness, damping: ratio * 2 * Math.sqrt(mass * stiffness) };
}

/**
 * A spring by its duration and bounce, the way SwiftUI and Flutter describe one: duration is the
 * period of the undamped spring, bounce 0 is critically damped, above 0 bounces.
 */
export function springByDuration(durationMs: number, bounce = 0, mass = 1): Spring {
	const d = durationMs / 1000;
	const stiffness = (4 * Math.PI * Math.PI * mass) / (d * d);
	const ratio = bounce > 0 ? 1 - bounce : 1 / (bounce + 1);
	return springByRatio(stiffness, ratio, mass);
}

/** Where the spring is (0 → 1) and how fast it moves (per second), t seconds after it lets go. */
export function springAt(s: Spring, t: number, v0 = 0): { x: number; v: number } {
	const w = Math.sqrt(s.stiffness / s.mass);
	const zeta = s.damping / (2 * Math.sqrt(s.stiffness * s.mass));
	const x0 = -1; // distance left to go, starting one whole step short of 1
	let d: number, dv: number;
	if (Math.abs(zeta - 1) < 1e-6) {
		const b = v0 + w * x0;
		const e = Math.exp(-w * t);
		d = (x0 + b * t) * e;
		dv = (b - w * (x0 + b * t)) * e;
	} else if (zeta < 1) {
		const wd = w * Math.sqrt(1 - zeta * zeta);
		const b = (v0 + zeta * w * x0) / wd;
		const e = Math.exp(-zeta * w * t);
		const c = Math.cos(wd * t), sn = Math.sin(wd * t);
		d = e * (x0 * c + b * sn);
		dv = e * (-zeta * w * (x0 * c + b * sn) + (-x0 * wd * sn + b * wd * c));
	} else {
		const r = w * Math.sqrt(zeta * zeta - 1);
		const r1 = -zeta * w + r, r2 = -zeta * w - r;
		const c2 = (v0 - r1 * x0) / (r2 - r1);
		const c1 = x0 - c2;
		d = c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t);
		dv = c1 * r1 * Math.exp(r1 * t) + c2 * r2 * Math.exp(r2 * t);
	}
	return { x: 1 + d, v: dv };
}

/** How long, in ms, until the spring stays within the tolerance of 1 (and of rest). */
export function settleMs(s: Spring, v0 = 0, distance = 1e-3, velocity = 1e-2): number {
	let last = 0;
	for (let ms = 0; ms <= 5000; ms++) {
		const { x, v } = springAt(s, ms / 1000, v0);
		if (Math.abs(1 - x) > distance || Math.abs(v) > velocity) last = ms;
	}
	return last + 1;
}

const round = (n: number) => String(Math.round(n * 10000) / 10000);

/**
 * The spring played to rest as a CSS easing, with the duration to play it over.
 * v0 is the speed it sets off at, in whole distances per second.
 */
export function springEasing(s: Spring, v0 = 0): { easing: string; duration: number } {
	const duration = settleMs(s, v0);
	const n = Math.max(12, Math.min(80, Math.ceil(duration / 10)));
	const pts: string[] = [];
	for (let i = 0; i < n; i++) pts.push(round(springAt(s, (duration * i) / n / 1000, v0).x));
	pts.push("1");
	return { easing: `linear(${pts.join(", ")})`, duration };
}

/**
 * The spring cut off after a set time, what is left of it added in evenly so it still ends at 1
 * (Flutter's way of fitting a spring into a fixed duration).
 */
export function springEasingOver(s: Spring, durationMs: number): string {
	const sec = durationMs / 1000;
	const residual = 1 - springAt(s, sec).x;
	const n = Math.max(12, Math.min(80, Math.ceil(durationMs / 10)));
	const pts: string[] = [];
	for (let i = 0; i < n; i++) {
		const f = i / n;
		pts.push(round(springAt(s, f * sec).x + residual * f));
	}
	pts.push("1");
	return `linear(${pts.join(", ")})`;
}

/** The motion values measured on iOS, as prism_ui lists them. */
export const IOS = {
	/** A menu opening out of its button or the touch point. */
	menuOpen: springByRatio(400, 0.754),
	/** A menu's round ends squaring off, a beat after it starts opening. */
	menuCorners: springByRatio(324, 0.75),
	menuCornersDelayMs: 70,
	/** A menu shrinking back into its button as one drop. */
	droplet: springByRatio(165, 0.8),
	dropletMs: 500,
	/** A menu with nothing to go back into: shrinks to 80% toward where it came from as it fades. */
	menuShrinkMs: 200,
	menuShrinkScale: 0.8,
	/** A centred alert grows in from 1.2 times its size. */
	alert: springByDuration(275),
	alertMs: 404,
	alertScale: 1.2,
	/** A page pushed in or popped off: critically damped, 0.3 s, setting off at 9 distances a second. */
	push: springByDuration(300),
	pushSpeed: 9,
	/** Letting go of a page dragged from the edge. */
	release: springByDuration(300, 0.15),
	/** UIScrollView: a touch is held this long before the row under it greys. */
	pressRevealMs: 150,
	pressReleaseMs: 250,
	/** The switch: 52 × 32 track, 24 thumb, 300 ms easeOutBack, 150 ms easeOutCubic while held. */
	switchToggleMs: 300,
	switchPressMs: 150,
	switchTapHoldMs: 200,
};
