import assert from 'node:assert/strict';
import test from 'node:test';
import { fallbackPhysicalRect, mapPointToVirtualDesktop, matchCaptureOutput, resolveCaptureTarget } from './displayGeometry.ts';

// A laptop like the one in the field report: its own panel at 150 % on the
// iGPU, two 100 % monitors on the dGPU to its right. Electron lists the panel
// first; DXGI lists the iGPU output first, then the dGPU's in ITS order.
const laptop = { id: 11, bounds: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: 1.5 };
const mon1 = { id: 22, bounds: { x: 1280, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };
const mon2 = { id: 33, bounds: { x: 3200, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };
const displays = [laptop, mon1, mon2];
const physicalById = {
  11: { x: 0, y: 0, width: 1920, height: 1080 },
  22: { x: 1920, y: 0, width: 1920, height: 1080 },
  33: { x: 3840, y: 0, width: 1920, height: 1080 },
};
const toPhysical = (d) => physicalById[d.id];
const outputs = [
  { index: 0, adapter: 0, left: 0, top: 0, right: 1920, bottom: 1080 },       // laptop panel (iGPU)
  { index: 1, adapter: 1, left: 3840, top: 0, right: 5760, bottom: 1080 },    // monitor 2 (dGPU)
  { index: 2, adapter: 1, left: 1920, top: 0, right: 3840, bottom: 1080 },    // monitor 1 (dGPU)
];

test('capture picks the output that shows the selected display, not its list position', () => {
  assert.equal(resolveCaptureTarget(laptop, displays, outputs, toPhysical).outputIndex, 0);
  assert.equal(resolveCaptureTarget(mon1, displays, outputs, toPhysical).outputIndex, 2);
  assert.equal(resolveCaptureTarget(mon2, displays, outputs, toPhysical).outputIndex, 1);
  assert.equal(resolveCaptureTarget(mon1, displays, outputs, toPhysical).how, 'matched');
});

test('old capture addon without listOutputs keeps the Electron-order index', () => {
  const t = resolveCaptureTarget(mon2, displays, null, toPhysical);
  assert.equal(t.outputIndex, 2);
  assert.equal(t.how, 'electron-order');
  assert.deepEqual(t.physical, physicalById[33]);
});

test('a slightly different rect still matches by overlap', () => {
  const o = matchCaptureOutput({ x: 1921, y: 0, width: 1918, height: 1080 }, outputs);
  assert.equal(o.index, 2);
  assert.equal(matchCaptureOutput({ x: 0, y: 0, width: 10, height: 10 }, []), null);
});

test('mouse lands on the captured screen in physical pixels', () => {
  const all = Object.values(physicalById);
  const W = 5760 - 1; // Windows maps 0..65535 onto pixels 0..W
  // Centre of monitor 1 -> pixel 2880.
  let p = mapPointToVirtualDesktop(0.5, 0.5, physicalById[22], all);
  assert.equal(Math.round(p.x * W), 2880);
  assert.equal(Math.round(p.y * (1080 - 1)), 540);
  // Left edge of monitor 2 is pixel 3840, right edge is the last pixel 5759.
  p = mapPointToVirtualDesktop(0, 0, physicalById[33], all);
  assert.equal(Math.round(p.x * W), 3840);
  p = mapPointToVirtualDesktop(1, 1, physicalById[33], all);
  assert.equal(Math.round(p.x * W), 5759);
  assert.equal(Math.round(p.y * (1080 - 1)), 1079);
  // The laptop panel's middle stays on the laptop despite 150 % scaling.
  p = mapPointToVirtualDesktop(0.5, 0.5, physicalById[11], all);
  assert.equal(Math.round(p.x * W), 960);
});

test('screens to the left of / above the primary (negative coordinates)', () => {
  const left = { x: -2560, y: -360, width: 2560, height: 1440 };
  const primary = { x: 0, y: 0, width: 1920, height: 1080 };
  const p = mapPointToVirtualDesktop(0.5, 0.5, left, [left, primary]);
  assert.equal(Math.round(p.x * (4480 - 1)), 1280);           // pixel -1280
  assert.equal(Math.round(p.y * (1440 - 1)), 720);            // pixel 360
});

test('fallback physical rect scales DIP bounds', () => {
  assert.deepEqual(fallbackPhysicalRect(laptop), { x: 0, y: 0, width: 1920, height: 1080 });
});
