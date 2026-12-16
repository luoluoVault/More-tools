import { test } from "node:test";
import assert from "node:assert/strict";
import { springAt, springByDuration, springByRatio, settleMs, springEasing, springEasingOver, IOS } from "../src/ios/spring.ts";

test("withDurationAndBounce matches Flutter's formula", () => {
	const s = springByDuration(300);
	assert.ok(Math.abs(s.stiffness - (4 * Math.PI ** 2) / 0.09) < 1e-9);
	assert.ok(Math.abs(s.damping - 2 * Math.sqrt(s.stiffness)) < 1e-9); // critical
	const b = springByDuration(300, 0.15);
	assert.ok(Math.abs(b.damping / (2 * Math.sqrt(b.stiffness)) - 0.85) < 1e-9);
});

test("starts at 0 and ends at 1 for every damping", () => {
	for (const s of [springByRatio(400, 0.754), springByRatio(165, 1), springByRatio(165, 1.4)]) {
		assert.ok(Math.abs(springAt(s, 0).x) < 1e-12);
		assert.ok(Math.abs(springAt(s, 3).x - 1) < 1e-6);
	}
});

test("velocity is the slope of position", () => {
	for (const s of [springByRatio(400, 0.754), springByRatio(300, 1), springByRatio(300, 1.3)]) {
		const t = 0.05, h = 1e-6;
		const slope = (springAt(s, t + h, 4).x - springAt(s, t - h, 4).x) / (2 * h);
		assert.ok(Math.abs(slope - springAt(s, t, 4).v) < 1e-4);
	}
});

test("settle times are near prism_ui's own durations", () => {
	assert.ok(Math.abs(settleMs(IOS.menuOpen) - 450) < 60);
	// The page push sets off at 9 distances a second and settles in well under half a second
	const push = settleMs(IOS.push, IOS.pushSpeed);
	assert.ok(push > 250 && push < 450, String(push));
});

test("an under-damped menu overshoots a little, a critical one never does", () => {
	let peak = 0;
	for (let ms = 0; ms < 600; ms++) peak = Math.max(peak, springAt(IOS.menuOpen, ms / 1000).x);
	assert.ok(peak > 1.01 && peak < 1.05, String(peak));
	let over = 0;
	for (let ms = 0; ms < 600; ms++) over = Math.max(over, springAt(IOS.push, ms / 1000).x);
	assert.ok(over <= 1 + 1e-9);
});

test("curves are valid CSS linear() strings that end at 1", () => {
	const { easing, duration } = springEasing(IOS.menuOpen);
	assert.match(easing, /^linear\(0, [0-9., ]+, 1\)$/);
	assert.ok(duration > 0);
	const fixed = springEasingOver(IOS.alert, IOS.alertMs);
	assert.match(fixed, /^linear\(0, [0-9., ]+, 1\)$/);
});
