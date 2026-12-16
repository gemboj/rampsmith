// Curve/ramp math, ported verbatim from mockup/Main.dc.html, plus new
// decodeAnchor/decodeShift (inverse of the original encodeAnchor/encodeShift)
// needed for the real share-link. See project memory:
// [[curve-graph-no-fixed-center]], [[auto-mode-breaks-anchor-independence]],
// [[exact-base-color-invariant]], [[global-ramp-selection]] - none of this
// math should be "fixed" or re-derived, only relocated.

// The plot's SVG viewBox is kept in sync with the card's actual rendered
// pixel size (see buildCard's ResizeObserver in app.js) instead of a fixed
// logical size scaled via preserveAspectRatio - that's what used to distort
// the curve and its round anchor handles into ellipses whenever a card's
// aspect ratio drifted from the original 360x208. Every coordinate helper
// below therefore takes the CURRENT plot width/height as an explicit
// parameter rather than closing over a fixed constant. Only the margins
// stay fixed (in pixels) regardless of size.
var PLOT_W = 360, PLOT_H = 208, PLOT_MARGIN_X = 20, PLOT_MARGIN_Y = 52;

function valToY(v, domainMin, domainMax, plotH) {
  var t = (v - domainMin) / (domainMax - domainMin);
  return (plotH - PLOT_MARGIN_Y) - t * (plotH - 2 * PLOT_MARGIN_Y);
}
function yToVal(y, domainMin, domainMax, plotH) {
  var t = ((plotH - PLOT_MARGIN_Y) - y) / (plotH - 2 * PLOT_MARGIN_Y);
  return domainMin + clamp(t, -0.5, 1.5) * (domainMax - domainMin);
}
function fracToPx(frac, plotW) { return PLOT_MARGIN_X + frac * (plotW - 2 * PLOT_MARGIN_X); }
function pxToFrac(px, plotW) { return clamp((px - PLOT_MARGIN_X) / (plotW - 2 * PLOT_MARGIN_X), 0, 1); }
function handleFracToPx(frac, side, plotW) {
  var cx = plotW / 2, half = cx - PLOT_MARGIN_X;
  return side === 'right' ? cx + frac * half : cx - frac * half;
}
function pxToHandleFrac(px, side, plotW) {
  var cx = plotW / 2, half = cx - PLOT_MARGIN_X;
  var frac = side === 'right' ? (px - cx) / half : (cx - px) / half;
  return clamp(frac, -1, 1);
}
function pxToHandleVal(y, domainMin, domainMax, plotH) { return yToVal(y, domainMin, domainMax, plotH); }
// Background frame (well border + zero/center reference lines) as a
// function of the plot's actual size - see computeCurveSvg's callers.
function computeCurvePlotFrame(plotW, plotH) {
  return {
    rect: { x: 4, y: PLOT_MARGIN_Y, width: plotW - 8, height: plotH - 2 * PLOT_MARGIN_Y },
    hLine: { x1: PLOT_MARGIN_X, x2: plotW - PLOT_MARGIN_X, y: plotH / 2 },
    vLine: { x: plotW / 2, y1: PLOT_MARGIN_Y - 8, y2: (plotH - PLOT_MARGIN_Y) + 8 },
  };
}
function svgLocalPoint(e) {
  var svg = e.target.closest('svg');
  var rect = svg.getBoundingClientRect();
  var vb = svg.viewBox.baseVal;
  return {
    x: (e.clientX - rect.left) * (vb.width / (rect.width || 1)),
    y: (e.clientY - rect.top) * (vb.height / (rect.height || 1)),
  };
}
function wheelLocalPoint(e, size) {
  var disc = e.target.closest('.wheel-disc');
  var rect = disc.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * (size / rect.width),
    y: (e.clientY - rect.top) * (size / rect.height),
  };
}

function cubicAt(p0, p1, p2, p3, s) {
  var mt = 1 - s;
  return mt * mt * mt * p0 + 3 * mt * mt * s * p1 + 3 * mt * s * s * p2 + s * s * s * p3;
}
function solveSForStep(targetStep, p0x, p1x, p2x, p3x) {
  if (Math.abs(targetStep - p0x) < 1e-9) return 0;
  if (Math.abs(targetStep - p3x) < 1e-9) return 1;
  var N = 48, prevS = 0, prevF = p0x - targetStep, found = null;
  for (var i = 1; i <= N; i++) {
    var curS = i / N;
    var curF = cubicAt(p0x, p1x, p2x, p3x, curS) - targetStep;
    if ((prevF <= 0 && curF >= 0) || (prevF >= 0 && curF <= 0)) {
      var lo = prevS, hi = curS, loF = prevF;
      for (var k = 0; k < 30; k++) {
        var mid = (lo + hi) / 2;
        var midF = cubicAt(p0x, p1x, p2x, p3x, mid) - targetStep;
        if ((loF <= 0 && midF >= 0) || (loF >= 0 && midF <= 0)) { hi = mid; } else { lo = mid; loF = midF; }
      }
      found = (lo + hi) / 2;
      break;
    }
    prevS = curS; prevF = curF;
  }
  return found !== null ? found : clamp((targetStep - p0x) / (p3x - p0x), 0, 1);
}
function autoHandles(comp, X) {
  var leftSlope = (comp.center.range - comp.left.range) / X;
  var rightSlope = (comp.right.range - comp.center.range) / X;
  var centerSlope = (comp.right.range - comp.left.range) / (2 * X);
  var third = X / 3;
  return {
    leftHandle: { tFrac: 2 / 3, y: comp.left.range + leftSlope * third },
    centerHandleLeft: { tFrac: 1 / 3, y: comp.center.range - centerSlope * third },
    centerHandleRight: { tFrac: 1 / 3, y: comp.center.range + centerSlope * third },
    rightHandle: { tFrac: 2 / 3, y: comp.right.range - rightSlope * third },
  };
}
function resolveHandles(comp, X) {
  var auto = autoHandles(comp, X);
  return {
    leftHandle: comp.left.handleType === 'auto' ? auto.leftHandle : comp.leftHandle,
    centerHandleLeft: comp.center.handleType === 'auto' ? auto.centerHandleLeft : comp.centerHandleLeft,
    centerHandleRight: comp.center.handleType === 'auto' ? auto.centerHandleRight : comp.centerHandleRight,
    rightHandle: comp.right.handleType === 'auto' ? auto.rightHandle : comp.rightHandle,
  };
}
function curveValueAt(comp, X, step) {
  if (step === 0) return comp.center.range;
  var left = step < 0;
  var handles = resolveHandles(comp, X);
  var p0x, p1x, p2x, p3x, p0y, p1y, p2y, p3y;
  if (left) {
    p0x = -X; p1x = -handles.leftHandle.tFrac * X; p2x = -handles.centerHandleLeft.tFrac * X; p3x = 0;
    p0y = comp.left.range; p1y = handles.leftHandle.y; p2y = handles.centerHandleLeft.y; p3y = comp.center.range;
  } else {
    p0x = 0; p1x = handles.centerHandleRight.tFrac * X; p2x = handles.rightHandle.tFrac * X; p3x = X;
    p0y = comp.center.range; p1y = handles.centerHandleRight.y; p2y = handles.rightHandle.y; p3y = comp.right.range;
  }
  var s = solveSForStep(step, p0x, p1x, p2x, p3x);
  return cubicAt(p0y, p1y, p2y, p3y, s);
}
function targetRelativeShift(p, M, base) {
  if (Math.abs(p - M) < 1e-9) return 0;
  if (p < M) {
    if (M <= 1e-9) return -base;
    return base * (p / M) - base;
  }
  if (M >= 100 - 1e-9) return 100 - base;
  return ((p - M) / (100 - M)) * (100 - base);
}
function hueRotationSign(h, landmark) {
  var toYellow = ((landmark - h) % 360 + 360) % 360;
  return toYellow <= 180 ? 1 : -1;
}
function shiftFor(comp, X, step) {
  var M = curveValueAt(comp, X, 0);
  return curveValueAt(comp, X, step) - M;
}
// Same math as genRamp, but keeps the L/C percentages around long enough to
// report which steps are sitting right at the 0%/100% boundary - genRamp
// itself just throws that away and returns hex strings, which is all most
// callers (export.js, the shift preview) want. updateColorItem uses this
// version instead so it can flag steps whose L or C hit the gamut/domain
// boundary - see [[ramp-clip-consistency-check]].
function genRampSteps(hex, X, hue, sat, val) {
  var rgb = hexToRgb(hex);
  var oklch = rgbToOklch(rgb[0], rgb[1], rgb[2]);
  var L0 = oklch[0], C0 = oklch[1], H0 = oklch[2];
  var baseMaxC = maxChromaAt(L0, H0);
  var baseCFrac = baseMaxC > 1e-6 ? (C0 / baseMaxC) * 100 : 0;
  var baseLPct = L0 * 100;
  var satM = curveValueAt(sat, X, 0), valM = curveValueAt(val, X, 0);
  var steps = [];
  for (var step = -X; step <= X; step++) {
    // lPct/cPct are the final (already-clamped) percentages, kept on every
    // step - rampClipFlags only cares whether the OUTPUT sits at 0/100, not
    // how it got there (clamped past the domain, or landed there exactly
    // through valid interpolation - e.g. an anchor set to exactly 100).
    if (step === 0) { steps.push({ hex: toHex(rgb[0], rgb[1], rgb[2]), lPct: baseLPct, cPct: baseCFrac }); continue; }
    var nh = ((H0 + hueRotationSign(H0, OKLCH_YELLOW_H) * shiftFor(hue, X, step)) % 360 + 360) % 360;
    var nLPct = clamp(baseLPct + targetRelativeShift(curveValueAt(val, X, step), valM, baseLPct), 0, 100);
    var nCFracPct = clamp(baseCFrac + targetRelativeShift(curveValueAt(sat, X, step), satM, baseCFrac), 0, 100);
    var nL = nLPct / 100;
    var nC = (nCFracPct / 100) * maxChromaAt(nL, nh);
    steps.push({ hex: oklchToHex(nL, nC, nh), lPct: nLPct, cPct: nCFracPct });
  }
  return steps;
}
function genRamp(hex, X, hue, sat, val) {
  return genRampSteps(hex, X, hue, sat, val).map(function (s) { return s.hex; });
}
// A single step sitting at 0%/100% is tolerated - that's just the color (or
// the curve's own anchor) running out of room at one step, and the result
// still reads as a normal ramp. Two or more steps *in a row* sitting at the
// SAME 0%/100% value is the pattern that actually loses color: whatever the
// curve wanted to keep doing, the output stopped changing for multiple
// consecutive steps, which reads as a flattened/banded patch rather than a
// smooth ramp - regardless of whether any one of them got there by being
// clamped past the domain, or simply computed to exactly 0/100 on its own
// (small undershoots that individually look "not quite clamped" still end
// up clamped to the exact same output, so checking the final percentage
// directly - not some "was it clamped" magnitude test - is what actually
// matches what the eye sees).
//
// This epsilon is intentionally tight (not the ~0.5 a naive "matches the
// rounded label" test would need). A value can round to a displayed 100%
// while sitting meaningfully below it (e.g. 99.6%) with real headroom left
// and a genuinely still-changing output across steps - see
// [[clip-flag-threshold-stays-tight]] in project memory. That's not
// banding, just coarse display rounding, and flagging it reads as a false
// "may be an unintended clip" on a ramp that isn't clipped at all. Keep
// this narrow so the flag stays reserved for genuine at-the-ceiling clamps.
var BOUNDARY_EPSILON = 0.05;
function boundaryDir(pct) {
  if (pct >= 100 - BOUNDARY_EPSILON) return 'high';
  if (pct <= BOUNDARY_EPSILON) return 'low';
  return null;
}
function rampClipFlags(steps) {
  var n = steps.length;
  var flags = steps.map(function () { return { l: false, c: false }; });
  function hasMatchingNeighbor(i, pctKey) {
    var dir = boundaryDir(steps[i][pctKey]);
    if (!dir) return false;
    var left = i > 0 && boundaryDir(steps[i - 1][pctKey]) === dir;
    var right = i < n - 1 && boundaryDir(steps[i + 1][pctKey]) === dir;
    return left || right;
  }
  for (var i = 0; i < n; i++) {
    flags[i].l = hasMatchingNeighbor(i, 'lPct');
    flags[i].c = hasMatchingNeighbor(i, 'cPct');
  }
  return flags;
}

function round2(n) { return Math.round(n * 100) / 100; }
function encodeAnchor(anchor, handle1, handle2) {
  if (anchor.handleType === 'auto') return 'a:' + anchor.range;
  var s = 'm:' + anchor.range + ':' + round2(handle1.tFrac) + ':' + round2(handle1.y);
  if (handle2) s += ':' + round2(handle2.tFrac) + ':' + round2(handle2.y);
  return s;
}
function encodeShift(comp) {
  return encodeAnchor(comp.left, comp.leftHandle) + '|' +
    encodeAnchor(comp.center, comp.centerHandleLeft, comp.centerHandleRight) + '|' +
    encodeAnchor(comp.right, comp.rightHandle);
}
// Inverse of encodeAnchor - 'a:<range>' or 'm:<range>:<tFrac>:<y>[:<tFrac>:<y>]'.
// Returns null on any malformed input so the caller can fall back to
// defaults rather than crash on a hand-edited/corrupt share link.
function decodeAnchor(str) {
  if (!str) return null;
  var parts = str.split(':');
  if (parts[0] === 'a') {
    var range = Number(parts[1]);
    if (!isFinite(range)) return null;
    return { anchor: { range: range, handleType: 'auto' }, handle1: null, handle2: null };
  }
  if (parts[0] === 'm') {
    var mRange = Number(parts[1]);
    var h1 = { tFrac: Number(parts[2]), y: Number(parts[3]) };
    if (!isFinite(mRange) || !isFinite(h1.tFrac) || !isFinite(h1.y)) return null;
    var h2 = null;
    if (parts.length > 4) {
      h2 = { tFrac: Number(parts[4]), y: Number(parts[5]) };
      if (!isFinite(h2.tFrac) || !isFinite(h2.y)) return null;
    }
    return { anchor: { range: mRange, handleType: 'manual' }, handle1: h1, handle2: h2 };
  }
  return null;
}
// Inverse of encodeShift - 'left|center|right', each an encodeAnchor string.
// Returns null (caller falls back to defaultComponent) on any parse failure.
function decodeShift(str) {
  if (!str) return null;
  var parts = str.split('|');
  if (parts.length !== 3) return null;
  var left = decodeAnchor(parts[0]);
  var center = decodeAnchor(parts[1]);
  var right = decodeAnchor(parts[2]);
  if (!left || !center || !right) return null;
  var comp = { left: left.anchor, center: center.anchor, right: right.anchor };
  comp.leftHandle = left.handle1 || { tFrac: 2 / 3, y: left.anchor.range };
  comp.centerHandleLeft = center.handle1 || { tFrac: 1 / 3, y: center.anchor.range };
  comp.centerHandleRight = center.handle2 || { tFrac: 1 / 3, y: center.anchor.range };
  comp.rightHandle = right.handle1 || { tFrac: 2 / 3, y: right.anchor.range };
  return comp;
}

// Factory defaults per component - identical to the mockup's
// DEFAULT_COMPONENTS/defaultComponent, used both to seed initial state and
// to power each card's Reset button.
var DEFAULT_COMPONENTS = {
  hue: {
    left: { range: -15, handleType: 'auto' }, center: { range: 0, handleType: 'auto' }, right: { range: 15, handleType: 'auto' },
    leftHandle: { tFrac: 2 / 3, y: -10 }, centerHandleLeft: { tFrac: 1 / 3, y: -5 },
    centerHandleRight: { tFrac: 1 / 3, y: 5 }, rightHandle: { tFrac: 2 / 3, y: 10 },
  },
  // range values are the raw 0..100 storage domain - the display shown to
  // the user (see buildCard's toDisplayRange in app.js) is -45/0/55 for
  // this card's left/center/right, i.e. (display + 100) / 2.
  sat: {
    left: { range: 27.5, handleType: 'auto' }, center: { range: 50, handleType: 'auto' }, right: { range: 77.5, handleType: 'auto' },
    leftHandle: { tFrac: 2 / 3, y: 27.5 + (50 - 27.5) / 3 }, centerHandleLeft: { tFrac: 1 / 3, y: 50 - (77.5 - 27.5) / 6 },
    centerHandleRight: { tFrac: 1 / 3, y: 50 + (77.5 - 27.5) / 6 }, rightHandle: { tFrac: 2 / 3, y: 77.5 - (77.5 - 50) / 3 },
  },
  // Displayed as -55/0/55 (see sat's comment above for the mapping).
  val: {
    left: { range: 22.5, handleType: 'auto' }, center: { range: 50, handleType: 'auto' }, right: { range: 77.5, handleType: 'auto' },
    leftHandle: { tFrac: 2 / 3, y: 22.5 + (50 - 22.5) / 3 }, centerHandleLeft: { tFrac: 1 / 3, y: 50 - (77.5 - 22.5) / 6 },
    centerHandleRight: { tFrac: 1 / 3, y: 50 + (77.5 - 22.5) / 6 }, rightHandle: { tFrac: 2 / 3, y: 77.5 - (77.5 - 50) / 3 },
  },
};
function defaultComponent(key) {
  var d = DEFAULT_COMPONENTS[key];
  return {
    left: Object.assign({}, d.left),
    center: Object.assign({}, d.center),
    right: Object.assign({}, d.right),
    leftHandle: Object.assign({}, d.leftHandle),
    centerHandleLeft: Object.assign({}, d.centerHandleLeft),
    centerHandleRight: Object.assign({}, d.centerHandleRight),
    rightHandle: Object.assign({}, d.rightHandle),
  };
}

var SHIFT_CONFIG_COUNT_MAX = 6;
var SHIFT_CONFIG_COUNT_INITIAL = 2;
function makeDefaultShiftConfig() {
  return { hue: defaultComponent('hue'), sat: defaultComponent('sat'), val: defaultComponent('val') };
}
function makeDefaultShiftConfigs(n) {
  var configs = [];
  for (var i = 0; i < n; i++) configs.push(makeDefaultShiftConfig());
  return configs;
}

// Dice-face icon for each of the 6 configurations.
var DICE_COLORS = [
  'oklch(75% 0.16 140)', 'oklch(75% 0.18 345)', 'oklch(85% 0.17 95)',
  'oklch(70% 0.16 255)', 'oklch(75% 0.16 300)', 'oklch(72% 0.18 45)',
];
var DICE_PIP_LAYOUTS = [
  [[10, 10]],
  [[5, 5], [15, 15]],
  [[5, 5], [10, 10], [15, 15]],
  [[5, 5], [15, 5], [5, 15], [15, 15]],
  [[5, 5], [15, 5], [10, 10], [5, 15], [15, 15]],
  [[5, 5], [15, 5], [5, 10], [15, 10], [5, 15], [15, 15]],
];
function dicePips(configIndex) {
  var i = ((configIndex % SHIFT_CONFIG_COUNT_MAX) + SHIFT_CONFIG_COUNT_MAX) % SHIFT_CONFIG_COUNT_MAX;
  var color = DICE_COLORS[i];
  return DICE_PIP_LAYOUTS[i].map(function (p) { return { cx: p[0], cy: p[1], color: color }; });
}

// This function draws curveValueAt's own two Bezier segments exactly as
// constructed. absoluteTarget only picks the vertical domain (0..100 for
// Saturation/Value, -100..100 for Hue's signed degree deltas).
function computeCurveSvg(comp, X, absoluteTarget, plotW, plotH) {
  var N = 40;
  var domainMin = absoluteTarget ? 0 : -100, domainMax = 100;
  function raw(step) { return curveValueAt(comp, X, step); }
  var pts = [];
  for (var i = 0; i <= N; i++) {
    var frac = i / N;
    var step = -X + frac * 2 * X;
    pts.push(fracToPx(frac, plotW).toFixed(1) + ',' + valToY(raw(step), domainMin, domainMax, plotH).toFixed(1));
  }
  var handles = resolveHandles(comp, X);
  return {
    points: pts.join(' '),
    centerX: (plotW / 2).toFixed(1),
    centerY: valToY(comp.center.range, domainMin, domainMax, plotH).toFixed(1),
    leftAnchor: { x: fracToPx(0, plotW).toFixed(1), y: valToY(comp.left.range, domainMin, domainMax, plotH).toFixed(1) },
    rightAnchor: { x: fracToPx(1, plotW).toFixed(1), y: valToY(comp.right.range, domainMin, domainMax, plotH).toFixed(1) },
    leftHandle: { x: handleFracToPx(handles.leftHandle.tFrac, 'left', plotW).toFixed(1), y: valToY(handles.leftHandle.y, domainMin, domainMax, plotH).toFixed(1) },
    centerHandleLeft: { x: handleFracToPx(handles.centerHandleLeft.tFrac, 'left', plotW).toFixed(1), y: valToY(handles.centerHandleLeft.y, domainMin, domainMax, plotH).toFixed(1) },
    centerHandleRight: { x: handleFracToPx(handles.centerHandleRight.tFrac, 'right', plotW).toFixed(1), y: valToY(handles.centerHandleRight.y, domainMin, domainMax, plotH).toFixed(1) },
    rightHandle: { x: handleFracToPx(handles.rightHandle.tFrac, 'right', plotW).toFixed(1), y: valToY(handles.rightHandle.y, domainMin, domainMax, plotH).toFixed(1) },
  };
}

// Per-configuration L/C summary - what the Wheel tab's range charts compare
// side by side (configurations stand for object types, e.g. background vs
// foreground, so the point is checking one sits in a narrower/lower band
// than another). For each configuration, over every color assigned to it:
//   min/max   - the outer range across every step of every ramp
//   baseMin/baseMax - the range of the base (main, step 0) patches alone
//   mean      - average over all steps of all ramps (the overall level)
// Values are genRampSteps' lPct/cPct: L 0..100, C as % of the gamut max at
// that L/H (the OKLCH picker's own units). An unused configuration is null.
function configRangeStats(colors, shiftConfigs, X) {
  return shiftConfigs.map(function (cfg, configIndex) {
    var members = colors.filter(function (c) { return (c.configIndex || 0) === configIndex; });
    if (members.length === 0) return null;
    var acc = { l: [], c: [], lBase: [], cBase: [] };
    members.forEach(function (c) {
      genRampSteps(c.hex, X, cfg.hue, cfg.sat, cfg.val).forEach(function (s, i) {
        acc.l.push(s.lPct); acc.c.push(s.cPct);
        if (i === X) { acc.lBase.push(s.lPct); acc.cBase.push(s.cPct); }
      });
    });
    function summary(all, base) {
      return {
        min: Math.min.apply(null, all), max: Math.max.apply(null, all),
        baseMin: Math.min.apply(null, base), baseMax: Math.max.apply(null, base),
        mean: all.reduce(function (a, v) { return a + v; }, 0) / all.length,
      };
    }
    return { count: members.length, l: summary(acc.l, acc.lBase), c: summary(acc.c, acc.cBase) };
  });
}
