// Adapted from Jun Li twins/ghost-view.js (source SHA-256 e3b1d736bda7b82345a91443bbc3d11ba584d1bf10c68af02cd139be386f50bc).
import {StateEffect, StateField, Text} from '@codemirror/state';
import {Decoration, EditorView, ViewPlugin, WidgetType} from '@codemirror/view';
import {highlightTree} from '@lezer/highlight';
import {pythonLanguage} from '@codemirror/lang-python';
import {tracingGhostLayout, makeGhostGuide} from './ghost.js';

export const showGhostGuide = StateEffect.define();
export const setGhostDisplay = StateEffect.define();

export const ghostTheme = EditorView.baseTheme({
  '.cm-ghost-layer': {position: 'absolute', top: '0', left: '0', width: '0', height: '0',
    pointerEvents: 'none', userSelect: 'none', zIndex: '2'},
  '.cm-ghost-reference': {position: 'absolute', color: 'var(--muted)', opacity: '.68',
    pointerEvents: 'none', userSelect: 'none', margin: '0', padding: '0', border: '0'},
  '.cm-ghost-covered': {visibility: 'hidden'},
  '.cm-ghost-subgoal': {fontStyle: 'italic'},
  '.cm-lineWrapping .cm-ghost-slot': {display: 'flow-root'},
  // A zero-net-width float reserves wrapped reference height without moving
  // the editable text or supplying any DOM text for copy, search or input.
  '.cm-lineWrapping .cm-ghost-slot::before': {content: 'attr(data-ghost-measure)',
    float: 'left', width: '100%', marginRight: '-100%', visibility: 'hidden', pointerEvents: 'none'},
  '.cm-ghost-space-row': {minHeight: '1lh', pointerEvents: 'none', userSelect: 'none'},
  '.cm-ghost-space-row::before': {content: 'attr(data-ghost-measure)', display: 'block', visibility: 'hidden'},
  '@media (prefers-contrast: more)': {'.cm-ghost-reference': {opacity: '1'}},
});

export function prepareGhostGuide(options, highlighter) {
  const guide = makeGhostGuide(options);
  if (!guide) return null;
  const source = guide.rows.map(row => row.text).join('\n');
  const doc = Text.of(source.split('\n'));
  const spans = new Map();
  highlightTree(pythonLanguage.parser.parse(source), highlighter, (from, to, className) => {
    for (let pos = from; pos < to;) {
      const line = doc.lineAt(pos), end = Math.min(to, line.to);
      if (end > pos) {
        if (!spans.has(line.number)) spans.set(line.number, []);
        spans.get(line.number).push({from: pos - line.from, to: end - line.from, className});
      }
      pos = end + 1;
    }
  });
  for (const row of guide.visible) {
    if (row.original) row.spans = spans.get(row.index + 1);
  }
  return guide;
}

// Run only on explicit Adapt. Use the same parser and mapping as the editor.
// Exclude declarations already supplied by the starter from the fit count.
export function matchedBeyondStarter(guide, doc, starter, tabSize) {
  const supplied = tracingGhostLayout(guide, Text.of(starter.split('\n')), tabSize, true).referenceRows;
  const existing = new Set(supplied.filter(x => x.done).map(x => x.row.index));
  const entries = tracingGhostLayout(guide, doc, tabSize, true).referenceRows;
  return entries.filter(x => x.done && !existing.has(x.row.index) && x.row.text.trim() &&
    x.row.original && x.row.goal !== 'comment').length;
}

function slotAttributes(row) {
  return {'data-ghost-slot': String(row.index + 1), 'data-ghost-measure': row.text};
}

// CodeMirror owns these empty spacers. The actual reference is painted in a
// sibling of contentDOM, so input, selection and clipboard never enter it.
class GhostSpace extends WidgetType {
  constructor(rows) {super(); this.rows = rows;}
  eq(other) {
    return this.rows.length === other.rows.length && this.rows.every((row, i) =>
      row?.index === other.rows[i]?.index && row?.text === other.rows[i]?.text);
  }
  toDOM(view) {
    const doc = view.dom.ownerDocument, group = doc.createElement('div');
    group.className = 'cm-ghost-space';
    group.setAttribute('aria-hidden', 'true');
    group.setAttribute('contenteditable', 'false');
    for (const row of this.rows) {
      const slot = doc.createElement('div');
      slot.className = 'cm-ghost-space-row';
      if (row) for (const [key, value] of Object.entries(slotAttributes(row))) slot.setAttribute(key, value);
      group.append(slot);
    }
    return group;
  }
}

const empty = {mode:'inline',referenceRows:[],guide: null, pending: [], bySlot: new Map(), decorations: Decoration.none};
export const ghostGuideField = StateField.define({
  create() {return empty;},
  update(previous, tr) {
    let guide = previous.guide, mode=previous.mode;
    for (const effect of tr.effects) if (effect.is(setGhostDisplay)) mode=effect.value;
    for (const effect of tr.effects) if (effect.is(showGhostGuide)) guide = effect.value;
    if (!guide || mode==='hidden') return guide===previous.guide && mode===previous.mode ? previous : {...empty,mode,guide};
    if (guide === previous.guide && mode===previous.mode && !tr.docChanged) return previous;
    const doc = tr.newDoc, tab = tr.startState.tabSize;
    // An unusually large/deep parse must never block a CodeMirror transaction.
    let layout;
    try {
      if (doc.length <= 24000) layout = tracingGhostLayout(guide, doc, tab, mode==='side');
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
    }
    if (!layout) return {...empty,mode,guide,paused:true};
    const bySlot = new Map(), placed = [], pending = [];
    if (mode==='side') {
      const referenceRows=layout.referenceRows || [];
      return {guide,mode,referenceRows,pending:referenceRows.filter(v=>!v.done).map(v=>v.row),bySlot,decorations:Decoration.none};
    }
    for (const {line, row, covered = 0} of layout.lines) {
      const anchor = doc.line(line);
      bySlot.set(row.index + 1, {row, line, covered});
      if (covered < row.text.length) pending.push(row);
      placed.push(Decoration.line({attributes: {class: 'cm-ghost-slot', ...slotAttributes(row)}}).range(anchor.from));
    }
    for (const {line, before, rows} of layout.blocks) {
      const anchor = doc.line(line);
      for (const row of rows) if (row) {
        bySlot.set(row.index + 1, {row, line: 0, covered: 0});
        pending.push(row);
      }
      placed.push(Decoration.widget({side: before ? -1 : 1, block: true, widget: new GhostSpace(rows)})
        .range(before ? anchor.from : anchor.to));
    }
    const position = row => layout.positions?.get(row.index) ?? row.index;
    return {guide,mode,referenceRows:[], pending: pending.sort((a, b) => position(a) - position(b)), bySlot, decorations: Decoration.set(placed, true)};
  },
  provide: field => EditorView.decorations.from(field, value => value.decorations),
});

export function referenceNode(doc, row, covered) {
  const el = doc.createElement('div');
  el.className = 'cm-ghost-reference' + (row.original ? '' : ' cm-ghost-subgoal');
  el.dataset.ghostLine = String(row.index + 1);
  const prefix = doc.createElement('span');
  prefix.className = 'cm-ghost-covered';
  if (covered) el.append(prefix);
  // Keep the covered characters in the reference's own layout, including
  // their highlighting and tab stops. This also handles unequal soft wraps.
  function fragment(from, to, color) {
    function append(parent, text) {
      if (!text) return;
      if (!color) {parent.append(doc.createTextNode(text)); return;}
      const token = doc.createElement('span');
      token.className = color;
      token.textContent = text;
      parent.append(token);
    }
    if (from < covered) append(prefix, row.text.slice(from, Math.min(to, covered)));
    if (to > covered) append(el, row.text.slice(Math.max(from, covered), to));
  }
  let offset = 0;
  for (const {from, to, className} of row.spans || []) {
    fragment(offset, from);
    fragment(from, to, className);
    offset = to;
  }
  fragment(offset, row.text.length);
  return el;
}

// Clip away occupied cells independently on each soft-wrapped line. Browser
// text ranges supply real glyph widths, including indentation, tabs and zoom.
function occupiedClip(view, anchor, rect, left, lineHeight) {
  const line = view.state.doc.line(anchor);
  if (!line.length) return '';
  const start = view.domAtPos(line.from), end = view.domAtPos(line.to);
  const range = view.dom.ownerDocument.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  const edges = [];
  for (const box of range.getClientRects()) {
    if (!box.width || !box.height) continue;
    const band = Math.max(0, Math.floor(((box.top + box.bottom) / 2 - rect.top) / view.scaleY / lineHeight));
    const width = (box.right - rect.left) / view.scaleX - left;
    edges[band] = Math.max(edges[band] || 0, width);
  }
  if (!edges.length) return '';
  if (edges.length === 1 && !view.lineWrapping) return 'inset(0 0 0 ' + edges[0] + 'px)';
  const points = ['100% 0', '100% 100%', '0 100%', '0 ' + edges.length * lineHeight + 'px'];
  for (let i = edges.length - 1; i >= 0; i--) {
    const edge = (edges[i] || 0) + 'px ';
    points.push(edge + (i + 1) * lineHeight + 'px', edge + i * lineHeight + 'px');
  }
  return 'polygon(' + points.join(',') + ')';
}

const fontProperties = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariantLigatures',
  'fontFeatureSettings', 'letterSpacing', 'wordSpacing', 'lineHeight', 'tabSize', 'whiteSpace', 'overflowWrap', 'wordBreak'];

export const ghostLayer = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.layer = view.dom.ownerDocument.createElement('div');
    this.layer.className = 'cm-ghost-layer';
    this.layer.setAttribute('aria-hidden', 'true');
    this.layer.setAttribute('inert', '');
    this.layer.setAttribute('contenteditable', 'false');
    view.scrollDOM.append(this.layer);
    this.nodes = new Map();
    this.measure = {key: this, read: () => this.read(), write: rows => this.paint(rows)};
    this.request();
  }
  request() {
    if (this.view.state.field(ghostGuideField).guide && this.view.state.field(ghostGuideField).mode==='inline') this.view.requestMeasure(this.measure);
  }
  update(update) {
    if (!update.state.field(ghostGuideField).guide || update.state.field(ghostGuideField).mode!=='inline') {
      if (this.nodes.size) {this.layer.replaceChildren(); this.nodes.clear();}
      return;
    }
    if (update.geometryChanged || update.viewportChanged || update.startState.field(ghostGuideField) !==
        update.state.field(ghostGuideField) || update.transactions.some(tr => tr.reconfigured)) this.request();
  }
  docViewUpdate() {this.request();}
  read() {
    const view = this.view, {guide, bySlot} = view.state.field(ghostGuideField);
    if (!guide || view.state.field(ghostGuideField).mode!=='inline') return null;
    const win = view.dom.ownerDocument.defaultView;
    const style = win.getComputedStyle(view.contentDOM), metrics = {};
    for (const key of fontProperties) metrics[key] = style[key];
    const lineHeight = parseFloat(metrics.lineHeight) || view.defaultLineHeight;
    const origin = this.layer.getBoundingClientRect(), rows = [];
    for (const slot of view.contentDOM.querySelectorAll('[data-ghost-slot]')) {
      const id = Number(slot.dataset.ghostSlot), item = bySlot.get(id);
      if (!item) continue;
      const rect = slot.getBoundingClientRect(), css = win.getComputedStyle(slot);
      const left = parseFloat(css.paddingLeft) || 0, right = parseFloat(css.paddingRight) || 0;
      rows.push({id, row: item.row, covered: item.covered, x: (rect.left - origin.left) / view.scaleX + left,
        y: (rect.top - origin.top) / view.scaleY, width: view.lineWrapping ? Math.max(0, rect.width / view.scaleX - left - right) + 'px' : 'max-content',
        clip: item.line && item.covered > 0 ? occupiedClip(view, item.line, rect, left, lineHeight) : ''});
    }
    return {rows, metrics, field: view.state.field(ghostGuideField)};
  }
  paint(data) {
    if (!data || this.view.state.field(ghostGuideField) !== data.field) return;
    Object.assign(this.layer.style, data.metrics);
    const current = new Map();
    for (const {id, row, covered, x, y, width, clip} of data.rows) {
      let item = this.nodes.get(id);
      if (!item || item.row.text !== row.text || item.guide !== data.field.guide || item.covered !== covered) {
        item?.node.remove();
        item = {row, covered, guide: data.field.guide, node: referenceNode(this.layer.ownerDocument, row, covered)};
        this.layer.append(item.node);
      }
      Object.assign(item.node.style, {left: x + 'px', top: y + 'px', width, clipPath: clip});
      current.set(id, item);
    }
    for (const [id, item] of this.nodes) if (!current.has(id)) item.node.remove();
    this.nodes = current;
  }
  destroy() {this.layer.remove(); this.nodes.clear();}
});
