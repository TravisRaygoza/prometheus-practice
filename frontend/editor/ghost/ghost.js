// Adapted from Jun Li twins/ghost.js (source SHA-256 2dd0bfe5b32bdbf0e755c7d6a7086bcef07068899b76e65f29b6dce0e4622705).
import {Text} from '@codemirror/state';
import {pythonLanguage} from '@codemirror/lang-python';
import {compileGhostSteps, matchGhostSteps} from './ghost-steps.js';
import {projectGhostRow, projectGhostIndent} from './ghost-names.js';
import {orderedGhostRows} from './ghost-order.js';

const parser = pythonLanguage.parser;
const limit = 24_000;
const lineLimit = 300;
const statements = Object.freeze({
  ImportStatement: 'initialization',
  FunctionDefinition: 'structure',
  ClassDefinition: 'structure',
  AssignStatement: 'assignment',
  UpdateStatement: 'state-updates',
  ForStatement: 'iteration',
  WhileStatement: 'iteration',
  IfStatement: 'condition',
  MatchStatement: 'condition',
  TryStatement: 'edge-cases',
  RaiseStatement: 'edge-cases',
  BreakStatement: 'edge-cases',
  ContinueStatement: 'edge-cases',
  ReturnStatement: 'return',
  YieldStatement: 'return',
  ExpressionStatement: 'state-updates',
  DeleteStatement: 'state-updates',
});
export const ghostSubgoals = Object.freeze({
  initialization: 'Set up the state needed before processing.',
  iteration: 'Decide what should repeat and what stops it.',
  condition: 'Check the rule that decides what happens next.',
  'state-updates': 'Update the state in the right order.',
  'edge-cases': 'Handle the input or candidate that needs a separate rule.',
  return: 'Produce the output required by the contract.',
});
const structure = 'structure';
const bodyNames = new Set(['Body', 'MatchBody']);
const controlBlocks = new Set(['iteration', 'condition', 'edge-cases', 'structure']);
const continuation = 'continuation';

function hasError(node) {
  if (node.type.isError) return true;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (hasError(child)) return true;
  }
  return false;
}

function container(node, names) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (names.includes(parent.name)) return parent;
  }
  return null;
}

function describeStatement(node, kind) {
  if (kind === 'assignment') {
    const first = node.firstChild;
    if (first?.name === 'MemberExpression' || container(node, ['ForStatement','WhileStatement','IfStatement','MatchStatement'])) {
      return 'state-updates';
    }
    return 'initialization';
  }
  if (kind === 'condition' && !container(node, ['ForStatement','WhileStatement'])) {
    const firstBranch = node.getChild('Body');
    if (firstBranch?.getChild('ReturnStatement') || firstBranch?.getChild('RaiseStatement')) return 'edge-cases';
  }
  return kind;
}

function isComplete(node, kind) {
  if (controlBlocks.has(kind)) {
    const tree = node.getChild('Body') || node.getChild('MatchBody');
    for (let child = node.firstChild; child && child.to <= (tree?.from ?? node.to); child = child.nextSibling) {
      if (child !== tree && hasError(child)) return false;
    }
    if (tree && bodyNames.has(tree.name)) return tree.firstChild?.name === ':';
  }
  return !hasError(node);
}

function blockDepth(node) {
  let depth = 0;
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (bodyNames.has(parent.name)) depth++;
  }
  return depth;
}

function statementScope(node, source) {
  const names = [];
  for (let item = node; item; item = item.parent) {
    if (item.name !== 'FunctionDefinition' && item.name !== 'ClassDefinition') continue;
    const identifier = item.getChild('VariableName');
    if (identifier) names.unshift(source.slice(identifier.from, identifier.to));
  }
  return names.join('/');
}

function interpretedRows(source) {
  const lines = source.split('\n');
  const doc = Text.of(lines);
  const rows = lines.map((text, index) => ({text, index, end: index, depth: 0,
    goal: text.trimStart().startsWith('#') ? 'comment' : continuation, complete: false, shape: ''}));
  const tree = parser.parse(source);
  tree.iterate({enter({node, name, from, to}) {
    if (/^(?:else|elif|except|finally|case)$/.test(name)) {
      const {number, text} = doc.lineAt(from);
      if (text.trimStart().startsWith(name) && rows[number - 1].shape === '') {
        const row = rows[number - 1];
        const expectedBody = node.nextSibling;
        row.goal = name === 'except' || name === 'finally' ? 'edge-cases' : 'condition';
        row.shape = 'branch';
        row.depth = blockDepth(node);
        row.scope = statementScope(node, source);
        row.complete = /:\s*(?:#.*)?$/.test(text);
        if (expectedBody?.name === 'Body') row.end = doc.lineAt(Math.max(from, expectedBody.to - 1)).number - 1;
      }
      return;
    }
    if (!Object.hasOwn(statements, name)) return;
    const line = doc.lineAt(from), row = rows[line.number - 1];
    if (row.shape || source.slice(line.from, from).trim()) return;
    const goal = describeStatement(node, statements[name]);
    row.goal = goal;
    row.depth = blockDepth(node);
    row.scope = statementScope(node, source);
    row.shape = goal === 'iteration' ? 'loop' : goal === 'condition' ? 'branch' : name;
    row.end = doc.lineAt(Math.max(from, to - 1)).number - 1;
    const body = node.getChild('Body') || node.getChild('MatchBody');
    row.headerEnd = body ? doc.lineAt(body.from).number - 1 : row.end;
    row.complete = isComplete(node, goal);
  }});
  return {rows, tree};
}

function coverageKey(row) {
  return row.shape ? row.scope + ':' + row.shape + ':' + row.depth : '';
}

function coveredRows(referenceRows, draftRows) {
  const actual = new Map();
  for (const row of draftRows) {
    if (!row.complete || !row.shape) continue;
    const key = coverageKey(row);
    const waiting = actual.get(key) || [];
    waiting.push(row.index);
    actual.set(key, waiting);
  }
  // Match steps in order within each definition so moving a supplied helper
  // does not make its neighbors appear to be missing.
  const last = new Map();
  const covered = new Set();
  for (const row of referenceRows) {
    const queue = actual.get(coverageKey(row));
    if (!queue) continue;
    while (queue.length && queue[0] <= (last.get(row.scope) ?? -1)) queue.shift();
    if (!queue.length) continue;
    last.set(row.scope, queue.shift());
    covered.add(row.index);
    for (let i = row.index + 1; i <= row.headerEnd; i++) {
      if (referenceRows[i].goal === continuation) covered.add(i);
    }
  }
  return covered;
}

function partialMask(rows) {
  const byScope = new Map();
  for (const row of rows) {
    if (!Object.hasOwn(ghostSubgoals, row.goal)) continue;
    const scope = row.scope || '';
    if (!byScope.has(scope)) byScope.set(scope, new Map());
    const goals = byScope.get(scope);
    if (!goals.has(row.goal)) goals.set(row.goal, row);
  }
  const starts = [...byScope.values()].flatMap(goals => {
    const selected = [goals.get('condition'), goals.get('state-updates')].filter(Boolean);
    return selected.length ? selected : [...goals.values()].filter(row =>
      ['return', 'initialization', 'iteration'].includes(row.goal)).slice(0, 1);
  }).sort((a, b) => a.index - b.index);
  const masked = new Map();
  for (const start of starts) {
    if (masked.has(start.index)) continue;
    for (let i = start.index; i <= start.end; i++) masked.set(i, i === start.index ? start : null);
  }
  return masked;
}

function hint(row, text) {
  return {...row, text: row.text.match(/^\s*/)[0] + text, original: false};
}

function skeleton(row) {
  if (row.goal === structure || row.goal === 'comment') return {...row, original: true};
  if (row.goal === 'iteration') return hint(row, /^\s*while\b/.test(row.text) ? 'while …:' : 'for … in …:');
  if (row.goal === 'condition') return hint(row, /^\s*else\b/.test(row.text) ? 'else:' : 'if …:');
  if (row.goal === 'return') return hint(row, 'return …');
  if (Object.hasOwn(ghostSubgoals, row.goal)) return hint(row, '# ' + ghostSubgoals[row.goal]);
  return null;
}

/** The returned guide is presentation data and is never an editor document. */
export function makeGhostGuide({level = 1, source = '', starter = '', completed = false, targetSubgoals = [], hiddenSubgoals = [], rpnEntry} = {}) {
  if (!Number.isInteger(level) || level < 1 || level > 4 || completed || typeof source !== 'string' || source.length > limit) return null;
  source = source.replace(/\r\n?/g, '\n');
  if (!source.trim() || source.split('\n').length > lineLimit) return null;
  const {rows, tree} = interpretedRows(source);
  if (hasError(tree.topNode)) return null;
  const targets = new Set(Array.isArray(targetSubgoals) ? targetSubgoals.filter(goal => Object.hasOwn(ghostSubgoals, goal)) : []);
  const hidden = new Set(Array.isArray(hiddenSubgoals) ? hiddenSubgoals.filter(goal => Object.hasOwn(ghostSubgoals, goal)) : []);
  const starterRows = typeof starter === 'string' && starter.length <= limit && starter.trim()
    ? interpretedRows(starter.replace(/\r\n?/g, '\n')).rows : [];
  const supplied = coveredRows(rows, starterRows);
  const masked = level === 2 ? partialMask(rows.filter(row => !supplied.has(row.index) &&
    (!targets.size || targets.has(row.goal)) && !hidden.has(row.goal))) : new Map();
  const seen = new Set();
  const visible = [];
  for (const row of rows) {
    if (!row.text.trim() && level > 2) continue;
    if (targets.size && !targets.has(row.goal)) continue;
    if (hidden.has(row.goal)) continue;
    if (level === 2 && masked.has(row.index)) {
      const first = masked.get(row.index);
      if (first) visible.push(hint(first, '# Reconstruct this step. ' + ghostSubgoals[first.goal]));
      continue;
    }
    if (level <= 2) visible.push({...row, original: true});
    else if (level === 3) {
      const line = skeleton(row);
      if (line) visible.push(line);
    } else if (Object.hasOwn(ghostSubgoals, row.goal) && !supplied.has(row.index)) {
      const key = `${row.scope}:${row.goal}`;
      if (!seen.has(key)) {
        seen.add(key);
        visible.push(hint({...row, text:''}, '# ' + ghostSubgoals[row.goal]));
      }
    }
  }
  return {level, rows, visible, targets, steps: compileGhostSteps(source, tree, true, rpnEntry), landmarks: starterLandmarks(rows, starterRows)};
}

// Supplied declarations and top-level imports can divide a tracing section.
// A learner's new loop, assignment or partially typed line never can.
function landmarkKey(row) {
  if (!row.complete) return '';
  if (row.goal === structure) return row.shape + ':' + row.scope;
  if (row.shape === 'ImportStatement' && row.depth === 0) return 'import:' + row.text;
  return '';
}

function starterLandmarks(reference, starter) {
  const definitions = new Map();
  for (const row of reference) {
    const key = landmarkKey(row);
    if (!key) continue;
    if (!definitions.has(key)) definitions.set(key, []);
    definitions.get(key).push(row);
  }
  let previousIndex = -1;
  const landmarks = [];
  for (const row of starter) {
    const key = landmarkKey(row);
    if (!key) continue;
    const header = starter.slice(row.index, row.headerEnd + 1).map(item => item.text);
    const match = definitions.get(key)?.find(item => item.index > previousIndex &&
      (row.goal === structure || (header.length === item.headerEnd - item.index + 1 &&
        header.every((text, i) => reference[item.index + i].text === text))));
    if (!match) continue;
    previousIndex = match.index;
    const firstBody = starter[row.headerEnd + 1]?.text;
    const bodyPlaceholder = row.shape === 'FunctionDefinition' && typeof firstBody === 'string' &&
      /^[ \t]+(?:pass[ \t]*)?$/.test(firstBody);
    landmarks.push({reference: match, scope: row.scope, header, bodyPlaceholder});
  }
  return landmarks;
}

function locateHeaders(doc, landmarks) {
  const found = [];
  if (!landmarks.length) return found;
  const candidates = new Map();
  for (const landmark of landmarks) {
    const first = landmark.header[0];
    if (!candidates.has(first)) candidates.set(first, []);
    candidates.get(first).push(landmark);
  }
  // Lexical declaration boundaries remain usable while the draft contains an
  // unfinished expression. Check the whole supplied header, scope and order.
  const scopes = [];
  let next = 0, index = 0;
  for (const text of doc.iterLines()) {
    const name = /^([ \t]*)(?:(?:async[ \t]+)?def|class)[ \t]+([^\s:(\[]+)/.exec(text);
    if (name) {
      const indent = name[1].replace(/\t/g, '        ').length;
      while (scopes.length && scopes.at(-1).indent >= indent) scopes.pop();
      scopes.push({indent, name: name[2]});
    }
    for (const landmark of candidates.get(text) || []) {
      if (landmark.reference.index < next || (name && landmark.scope !== scopes.map(part => part.name).join('/'))) continue;
      if (index + landmark.header.length > doc.lines ||
          !landmark.header.every((line, i) => !i || doc.line(index + i + 1).text === line)) continue;
      found.push({index, landmark});
      next = landmark.reference.headerEnd + 1;
      if (landmark === landmarks.at(-1)) return found;
      break;
    }
    index++;
  }
  return found;
}

/** Place each reference step once. A matched statement anchors the following
 * steps to its real end. Text between anchors is never treated as an answer
 * just because it occupies the same physical row. */
export function tracingGhostLayout(guide, doc, tabSize = 4, side = false) {
  const lines = [], blocks = [];
  if (!guide?.visible.length) return {lines, blocks};
  const visible = new Map();
  for (const row of guide.visible) {
    if (!row.text.trim()) continue;
    const indent = guide.level === 4 ? guide.rows[row.index].text.match(/^[ \t]*/)[0] : '';
    visible.set(row.index, indent ? {...row, text: indent + row.text} : row);
  }
  const headers = locateHeaders(doc, guide.landmarks || []);
  const anchors = headers.map(({index, landmark}) => ({
    ref: landmark.reference.index, end: landmark.reference.headerEnd,
    actual: index, last: index + landmark.header.length - 1, placeholder: landmark.bodyPlaceholder,
  }));
  const spelling = new Map();
  let ordering;
  if (doc.length <= limit) {
    const {steps, matches, spellingEdits, moves, spans, inlineBodies, indentation} = matchGhostSteps(guide.steps, doc.toString(), {
      anchors: anchors.map(a => ({referenceRow: a.ref, documentRow: a.actual})),
    });
    ordering = orderedGhostRows(guide.rows.length, moves);
    for (const [index, edits] of spellingEdits) {
      if (visible.has(index)) visible.set(index, projectGhostRow(visible.get(index), edits));
    }
    for (const [index,body] of inlineBodies) {
      const row=visible.get(index);
      if (!row?.original) continue;
      let column=body.column;
      for (const edit of spellingEdits.get(index) || []) {
        if (edit.to <= body.column) column += edit.replacement.length - (edit.to-edit.from);
      }
      const shift=body.indent.length-column;
      visible.set(index,{...row,text:body.indent+row.text.slice(column),
        spans:row.spans?.filter(span=>span.from>=column).map(span=>({...span,from:span.from+shift,to:span.to+shift}))});
    }
    for (const step of steps) {
      if (step.unannotated) {
        const row = guide.rows[step.fromRow];
        const edits = spellingEdits.get(step.fromRow);
        // Annotation spans can contain identifiers of their own. Remove the
        // annotation first and translate only the edits outside that span.
        const targetEnd = step.annotationColumn;
        const removed = row.text.length - step.unannotated.length;
        const shorter = edits?.filter(e => e.to <= targetEnd || e.from >= targetEnd + removed)
          .map(e => e.to <= targetEnd ? e : {...e, from: e.from - removed, to: e.to - removed});
        spelling.set(step.fromRow, projectGhostRow({original: true, text: step.unannotated}, shorter).text);
      }
      const match = matches.get(step.id);
      if (match) {
        // A reference comment introduces its step. Once the learner supplied
        // the step, omitting the explanation should not leave a ghost behind.
        for (let i = step.leadRow ?? step.fromRow; i < step.fromRow; i++) visible.delete(i);
        anchors.push({ref: step.fromRow, end: step.toRow, actual: match.fromRow, last: match.toRow,...spans.get(step.id)});
      }
    }
    for (const [index,prefix] of indentation) {
      const row=visible.get(index);
      if (row && !inlineBodies.has(index)) visible.set(index,projectGhostIndent(row,prefix));
      if (spelling.has(index)) spelling.set(index,projectGhostIndent({text:spelling.get(index)},prefix).text);
    }
  }
  const referenceRows=side ? [...visible.values()].map(row=>({row,done:false,docLine:null})) : null;
  if (side) {
    const byIndex=new Map(referenceRows.map(entry=>[entry.row.index,entry]));
    for(const a of anchors)for(let i=a.ref;i<=a.end;i++){
      const entry=byIndex.get(i);
      if(entry){entry.done=true;entry.docLine=1+Math.min(a.last,a.actual+i-a.ref);}
    }
  }
  const sourceRow = position => ordering?.order[position] ?? position;
  if (ordering) {
    for (const anchor of anchors) {
      anchor.ref = ordering.position.get(anchor.ref);
      anchor.end = ordering.position.get(anchor.end);
    }
  }
  let ref = 0, actual = 0;
  function gap(refEnd, actualEnd, before) {
    // An inserted blank or comment above a partially typed step belongs to the
    // draft. Leave it alone when there is actual input ahead in this gap.
    let lastInput = actualEnd - 1;
    while (lastInput >= actual && !doc.line(lastInput + 1).text.trim()) lastInput--;
    while (actual < actualEnd && ref < refEnd) {
      const line = actual + 1, typed = doc.line(line).text, row = visible.get(sourceRow(ref));
      if (!row) {
        // Hidden teaching blocks and intentional reference separators retain
        // their slot, but must never consume an unrelated learner statement.
        if (!typed.trim() || guide.rows[sourceRow(ref)].text.trim()) actual++;
        ref++;
        continue;
      }
      if (!typed.trim()) {
        if (actual >= lastInput) {
          lines.push({line, row});
          ref++;
        }
      } else if (row.original) {
        // Equal editor columns can be written using tabs or spaces. Expand only
        // leading indentation; string literals, operators and operands stay intact.
        const typedBody = typed.trimStart(), target = row.text.trimStart();
        const aligned = indentColumns(typed, tabSize) === indentColumns(row.text, tabSize);
        let shown = row;
        const shorter = spelling.get(sourceRow(ref));
        if (aligned && shorter && !target.startsWith(typedBody) && shorter.trimStart().startsWith(typedBody)) {
          shown = {...row, text: shorter, spans: undefined};
        }
        if (aligned && shown.text.trimStart().startsWith(typedBody)) {
          if (typedBody.length < shown.text.trimStart().length) {
            const covered = shown.text.length - shown.text.trimStart().length + typedBody.length;
            lines.push({line, row: shown, covered});
            ref++;
          } else if (row.goal === 'comment') {
            // A reference comment can be visually covered, never matched as code.
            ref++;
          }
        }
      } else if (!typed.trimStart().startsWith('#')) {
        // Do not superimpose prose or structural shorthand on actual code.
        ref++;
      }
      actual++;
    }
    const remaining = [];
    for (; ref < refEnd; ref++) remaining.push(visible.get(sourceRow(ref)) || null);
    if (!before) while (remaining.length && !remaining.at(-1)) remaining.pop();
    if (remaining.some(Boolean)) {
      blocks.push({line: before ? actualEnd + 1 : doc.lines, before, rows: remaining});
    }
  }
  anchors.sort((a, b) => a.ref - b.ref || a.actual - b.actual);
  for (const anchor of anchors) {
    if (anchor.ref < ref || anchor.actual < actual) continue;
    gap(anchor.ref, anchor.actual, true);
    ref = anchor.end + 1;
    actual = anchor.last + 1;
    // Some saved starters contain a real pass. Retain it unchanged and
    // place the first exercise cue below it until the learner removes it.
    if (anchor.placeholder && actual < doc.lines && doc.line(actual + 1).text.trim() === 'pass' &&
        guide.rows[sourceRow(ref)]?.text.trim() !== 'pass') actual++;
  }
  gap(guide.rows.length, doc.lines, false);
  if (side) {
    const pending=new Map(lines.map(item=>[item.row.index,item]));
    for(const entry of referenceRows) {
      const slot=pending.get(entry.row.index);
      if(slot && !entry.done){entry.row=slot.row;entry.docLine=slot.line;}
    }
    if(ordering)referenceRows.sort((a,b)=>ordering.position.get(a.row.index)-ordering.position.get(b.row.index));
  }
  return {lines,blocks,...(ordering && {positions:ordering.position}),...(side && {referenceRows})};
}

function indentColumns(text, tabSize) {
  let columns = 0;
  for (const char of text) {
    if (char === ' ') columns++;
    else if (char === '\t') columns += tabSize - columns % tabSize;
    else break;
  }
  return columns;
}
