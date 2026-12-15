import { test } from "node:test";
import assert from "node:assert/strict";
import { springCurve, carry, PRESS, TRAVEL, SETTLE, springVars } from "../src/ios/spring.ts";

const nums = (e: string) => e.slice(7, -1).split(", ").map(Number);

test("curves start at 0, end at 1 and stay short", () => {
	for (const s of [PRESS, TRAVEL, SETTLE]) {
		const c = springCurve(s);
		const p = nums(c.easing);
		assert.equal(p[0], 0);
		assert.equal(p[p.length - 1], 1);
		assert.ok(c.ms > 150 && c.ms < 1200, `ms ${c.ms}`);
	}
});

test("bouncy springs overshoot a little, a ratio of 1 does not", () => {
	const peak = (e: string) => Math.max(...nums(e));
	assert.ok(peak(springCurve(SETTLE).easing) > 1.05);
	assert.ok(peak(springCurve(SETTLE).easing) < 1.4);
	assert.ok(peak(springCurve({ stiffness: 300, ratio: 1 }).easing) <= 1.0001);
});

test("a fling carries its speed into the start of the curve", () => {
	const still = nums(carry(TRAVEL, 0, 100, 0).easing);
	const fast = nums(carry(TRAVEL, 0, 100, 1.5).easing);
	assert.ok(fast[2] > still[2]);
	assert.equal(fast[fast.length - 1], 1);
});

test("exposes css variables", () => {
	const v = springVars();
	assert.match(v["--mt-spring-press"], /^linear\(0, /);
	assert.match(v["--mt-spring-settle-ms"], /^\d+ms$/);
});
