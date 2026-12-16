// App state shape + the real share-link encode/decode. The query format
// (?x=..&colors=hex:cfgIndex,...&cfg0=hue;sat;val&cfg1=...&n0=name...) is the same
// shape the mockup already built as a display-only string
// (Main.dc.html:2364-2369, using encodeShift) - this just also parses it
// back on load and writes it to location.hash instead of only displaying it.

var MAX_BASE_COLORS = 30;
var MAX_COLOR_NAME_LENGTH = 32;

function makeColorEntry(id, hex) {
  var fields = deriveColorFields(hex);
  return Object.assign({
    id: id,
    hex: hex,
    name: '',
    pickerOpen: false,
    pickerMode: 'hsv',
    hexDraft: hex,
    configIndex: 0,
    actionsOpen: false,
  }, fields);
}

function createDefaultState() {
  var initialX = 2;
  return {
    colors: [
      makeColorEntry(1, randomAutoColorHex()),
      makeColorEntry(2, randomAutoColorHex()),
    ],
    nextId: 3,
    X: initialX,
    shiftConfigs: makeDefaultShiftConfigs(SHIFT_CONFIG_COUNT_INITIAL),
    activeConfig: 0,
    copied: false,
    colorDisplayMode: 'hsv',
    copiedColorId: null,
    rightTab: 'shift',
    compactRamps: false,
    selectedStep: null,
    selectedAnchor: null,
    mobileTab: 'ramps',
    previewIndex: 0,
    infoOpen: false,
    selectedColorId: null,
  };
}

// Builds the share query string from live state - same shape/order as the
// mockup's own shareQuery (only configurations actually assigned to a color
// are included, since an unused configuration is still just its defaults).
function encodeShareQuery(state) {
  var usedConfigIndexes = Array.from(new Set(state.colors.map(function (c) { return c.configIndex || 0; }))).sort();
  return 'x=' + state.X + '&colors=' + state.colors.map(function (c) {
    return c.hex.replace('#', '') + ':' + (c.configIndex || 0);
  }).join(',') +
    usedConfigIndexes.map(function (i) {
      var cfg = state.shiftConfigs[i];
      return '&cfg' + i + '=' + encodeURIComponent(encodeShift(cfg.hue) + ';' + encodeShift(cfg.sat) + ';' + encodeShift(cfg.val));
    }).join('') +
    // Names go in their own n<index> params (index = position in colors)
    // rather than inside the colors token: URLSearchParams decodes the whole
    // colors value before it's split on ',' / ':', so a name containing
    // either would break that split. Unnamed colors are omitted.
    state.colors.map(function (c, i) {
      return c.name ? '&n' + i + '=' + encodeURIComponent(c.name) : '';
    }).join('');
}

// Parses a share query (the part after '#' or '?') back into a partial
// state patch, or null if it's missing/malformed - callers fall back to
// createDefaultState() in that case rather than showing a broken palette.
function decodeShareQuery(query) {
  if (!query) return null;
  try {
    var params = new URLSearchParams(query);
    var xRaw = params.get('x');
    var colorsRaw = params.get('colors');
    if (!xRaw || !colorsRaw) return null;
    var X = clamp(Math.round(Number(xRaw)), 1, 4);
    if (!isFinite(X)) return null;

    var configsByIndex = {};
    params.forEach(function (value, key) {
      var m = /^cfg(\d+)$/.exec(key);
      if (!m) return;
      var parts = value.split(';');
      if (parts.length !== 3) return;
      var hue = decodeShift(parts[0]) || defaultComponent('hue');
      var sat = decodeShift(parts[1]) || defaultComponent('sat');
      var val = decodeShift(parts[2]) || defaultComponent('val');
      configsByIndex[Number(m[1])] = { hue: hue, sat: sat, val: val };
    });

    var colorEntries = colorsRaw.split(',').filter(Boolean).map(function (token, idx) {
      var bits = token.split(':');
      var hex = '#' + bits[0];
      if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
      var configIndex = clamp(Math.round(Number(bits[1] || 0)) || 0, 0, SHIFT_CONFIG_COUNT_MAX - 1);
      var entry = makeColorEntry(idx + 1, hex.toLowerCase());
      entry.configIndex = configIndex;
      entry.name = (params.get('n' + idx) || '').slice(0, MAX_COLOR_NAME_LENGTH);
      return entry;
    }).filter(Boolean).slice(0, MAX_BASE_COLORS);
    if (colorEntries.length === 0) return null;

    var maxConfigIndex = Math.max(0, colorEntries.reduce(function (m, c) { return Math.max(m, c.configIndex); }, 0));
    var configCount = Math.max(SHIFT_CONFIG_COUNT_INITIAL, maxConfigIndex + 1);
    var shiftConfigs = [];
    for (var i = 0; i < configCount; i++) {
      shiftConfigs.push(configsByIndex[i] || makeDefaultShiftConfig());
    }

    return {
      X: X,
      colors: colorEntries,
      nextId: colorEntries.length + 1,
      shiftConfigs: shiftConfigs,
      activeConfig: 0,
    };
  } catch (e) {
    return null;
  }
}

function readStateFromLocation() {
  var hash = location.hash.replace(/^#/, '');
  return decodeShareQuery(hash);
}

var _hashWriteTimer = null;
// Debounced so a drag (many state changes per second) doesn't spam
// history.replaceState; replaceState (not pushState) so it never pollutes
// back-button history.
function scheduleWriteStateToHash(state) {
  clearTimeout(_hashWriteTimer);
  _hashWriteTimer = setTimeout(function () {
    var query = encodeShareQuery(state);
    history.replaceState(null, '', '#' + query);
  }, 200);
}

function shareUrlFor(state) {
  return location.origin + location.pathname + '#' + encodeShareQuery(state);
}

// Undo/redo history snapshots - the output-affecting subset of state (same
// idea as encodeShareQuery above, but capturing full shiftConfigs rather
// than just the ones currently assigned to a color, so edits to an unused
// config slot are undoable too). Excludes view/selection-only state
// (selectedStep, rightTab, pickerOpen, activeConfig - which configuration the
// Shift tab happens to be displaying, not something that changes any ramp -
// etc.) so those never create undo steps.
var CONFIG_HISTORY_MAX = 30;
function configSnapshot(state) {
  return {
    X: state.X,
    nextId: state.nextId,
    shiftConfigs: state.shiftConfigs.map(function (c) { return Object.assign({}, c); }),
    colors: state.colors.map(function (c) { return { id: c.id, hex: c.hex, configIndex: c.configIndex || 0, name: c.name || '' }; }),
  };
}
function snapshotsEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
