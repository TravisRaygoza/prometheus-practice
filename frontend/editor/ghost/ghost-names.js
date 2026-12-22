// Adapted from Jun Li twins/ghost-names.js (source SHA-256 6da0478d428f332c02a62521f810dd0ab5b17b4fa7fa5f3110090bf6a750dff7).
// Binding-aware spelling for the visual tracing guide. Each draft gets a fresh
// mapping. Nothing here changes editor text, a stored solution or a grade.
function flatBinders(node) {
  const loop = node.name === 'ForStatement';
  if (!loop && node.name !== 'AssignStatement') return [];
  let part = loop ? node.getChild('for')?.nextSibling : node.firstChild;
  const names = [];
  if (part?.name === 'TupleExpression' || part?.name === 'ArrayExpression') {
    for (let child = part.firstChild?.nextSibling; child?.nextSibling; child = child.nextSibling) {
      if (child.name === 'VariableName') names.push(child.from);
      else if (child.name !== ',') return [];
    }
    part = part.nextSibling;
  }
  while (part?.name === 'VariableName') {
    names.push(part.from);
    part = part.nextSibling;
    if (part?.name !== ',') break;
    part = part.nextSibling;
  }
  if (loop) return part?.name === 'in' ? names : [];
  if (part?.name === 'TypeDef') part = part.nextSibling;
  return part?.name === 'AssignOp' && node.getChildren('AssignOp').length === 1 ? names : [];
}

const opaque = /Comprehension|Lambda|^FormatString$|^TypeDef$|^ParamList$|^ScopeStatement$|^ImportStatement$|^CapturePattern$|^AsPattern$/;

// These targets can invalidate an existing correspondence. They cannot
// introduce a new spelling for the guide. In "del a[i]", neither a nor i
// is rebound. In "del (a, i)", both local names are removed.
function markTarget(node, bindings, kind) {
  if (node?.name === 'VariableName') bindings.set(node.from, kind);
  else if (['TupleExpression','ArrayExpression','ParenthesizedExpression'].includes(node?.name)) {
    for (let child = node.firstChild; child; child = child.nextSibling) markTarget(child, bindings, kind);
  }
}

function otherWrites(node, bindings) {
  if (node.name === 'AssignStatement' || node.name === 'ForStatement') {
    const boundary = node.name === 'AssignStatement' ? node.getChildren('AssignOp').at(-1) : node.getChild('in');
    for (let part = node.firstChild; boundary && part && part.from < boundary.from; part = part.nextSibling) {
      markTarget(part, bindings, 'write');
    }
  }
  if (node.name === 'NamedExpression') markTarget(node.firstChild, bindings, 'write');
  if (node.name === 'DeleteStatement') {
    for (let child = node.firstChild; child; child = child.nextSibling) markTarget(child, bindings, 'delete');
  }
  if (['TryStatement','WithStatement'].includes(node.name)) {
    for (const as of node.getChildren('as')) markTarget(as.nextSibling, bindings, 'write');
  }
  if (node.name === 'ImportStatement') {
    let first = true;
    for (let part = node.getChild('import')?.nextSibling; part; part = part.nextSibling) {
      if (part.name === ',') first = true;
      else if (part.name === 'VariableName' && first) {
        first = false;
        let target = part;
        while (target?.nextSibling?.name === '.') target = target.nextSibling.nextSibling;
        markTarget(target?.nextSibling?.name === 'as' ? target.nextSibling.nextSibling : part, bindings, 'import');
      }
    }
  }
}

// Evidence for distinguishing two locals that start with the same value.
// Their consumers can identify a role; a second identical empty list cannot.
function consumer(node, source) {
  const parent=node.parent;
  if (parent?.name === 'MemberExpression' && node.from === parent.from) {
    if (node.nextSibling?.name === '[') return 'indexed';
    if (node.nextSibling?.name === '.') {
      const prop=node.nextSibling.nextSibling;
      if (prop?.name === 'PropertyName') {
        const args=parent.parent?.name==='CallExpression' && parent.parent.getChild('ArgList');
        const first=args?.firstChild?.nextSibling;
        const shape=first && ['TupleExpression','ArrayExpression','DictionaryExpression'].includes(first.name) ? ' with ' + first.name : '';
        return 'attribute ' + source.slice(prop.from,prop.to) + shape;
      }
    }
  }
  if (parent?.name === 'ReturnStatement' && !node.nextSibling) return 'returned';
  if (parent?.name === 'ArgList' && parent.parent?.name === 'CallExpression') {
    const callee=parent.parent.firstChild;
    if (callee?.name !== 'VariableName' && callee?.name !== 'MemberExpression') return;
    let index=0;
    for (let p=node.prevSibling;p;p=p.prevSibling) if (p.name===',') index++;
    return 'argument ' + index + ' to ' + source.slice(callee.from,callee.to);
  }
}

// A name used across an opaque or nested scope stays in its original
// spelling. A keyword argument label and an attribute are never local reads.
export function indexGhostNames(tree, source, doc) {
  const slots = new Map(), bindings = new Map();
  function visit(node, scope, locked) {
    if (node.name === 'FunctionDefinition' || node.name === 'ClassDefinition') {
      const local = {parent: scope, symbols: new Map(), reflective: false, functionLocal: node.name === 'FunctionDefinition'};
      const name = node.getChild('VariableName');
      if (name) bindings.set(name.from, 'definition');
      for (let child = node.firstChild; child; child = child.nextSibling) {
        visit(child, name && child.from === name.from ? scope : local, child.name !== 'Body' || node.name === 'ClassDefinition');
      }
      return;
    }
    locked ||= opaque.test(node.name);
    if (node.name === 'ImportStatement' && node.getChild('*')) scope.wildcard = true;
    if (node.name.includes('Comprehension') || node.name==='ArgList' && node.getChild('for')) {
      for (const keyword of node.getChildren('for')) {
        const targets=new Map();
        for (let n=keyword.nextSibling; n && n.name!=='in'; n=n.nextSibling) markTarget(n,targets,'comprehension');
        for (const offset of targets.keys()) {
          const name=tree.resolveInner(offset,1);
          (scope.comprehensionTargets ||= new Set()).add(source.slice(name.from,name.to));
        }
      }
    }
    otherWrites(node, bindings);
    for (const from of flatBinders(node)) bindings.set(from, node.name === 'ForStatement' ? 'loop' : 'assignment');
    if (node.name === 'UpdateStatement' && node.firstChild?.name === 'VariableName') {
      bindings.set(node.firstChild.from, 'update');
    }
    if (node.name === 'VariableName') {
      if (node.parent?.name === 'ArgList' && node.nextSibling?.name === 'AssignOp') return;
      const name = source.slice(node.from, node.to);
      if (['locals', 'globals', 'eval', 'exec', 'vars'].includes(name) && node.nextSibling?.name === 'ArgList') {
        scope.reflective = true;
      }
      const line = doc.lineAt(node.from);
      const slot = {name, from: node.from, col: node.from - line.from, row: line.number - 1,
        binding: bindings.get(node.from), scope, protectedUse: locked};
      slots.set(node.from, slot);
      for (let owner = scope; owner; owner = owner.parent) {
        if (!owner.symbols.has(name)) owner.symbols.set(name, {first: slot, locked: false});
        if (owner === scope && (slot.binding || node.parent?.name === 'ParamList')) owner.symbols.get(name).declared = true;
        if (locked || owner !== scope) owner.symbols.get(name).locked = true;
      }
      if (!locked && !slot.binding) {
        const role = consumer(node, source);
        if (role) {
          const symbol = scope.symbols.get(name);
          (symbol.uses ||= new Set()).add(role);
        }
      }
    }
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child, scope, locked);
  }
  visit(tree.topNode, {parent: null, symbols: new Map(), reflective: false}, false);
  // Resolve only read-only captures of a known outer local. Refuse scopes
  // with rebinding, nonlocal/global declarations, reflection, or opaque uses.
  const candidates=new Map();
  for (const slot of slots.values()) {
    const symbol=slot.scope.symbols.get(slot.name);
    if (symbol.first===slot && symbol.locked && slot.scope.functionLocal &&
        ['assignment','loop'].includes(slot.binding)) candidates.set(symbol,{captures:[],safe:true});
  }
  for (const slot of slots.values()) {
    let blocked=slot.protectedUse, depth=0;
    for (let owner=slot.scope;owner;owner=owner.parent,depth++) {
      const symbol=owner.symbols.get(slot.name);
      const candidate=candidates.get(symbol);
      if (owner.reflective || owner.wildcard || !owner.functionLocal) blocked=true;
      if (candidate) {
        if (blocked) candidate.safe=false;
        else if (depth) candidate.captures.push({slot,owner,depth});
      }
      if (symbol?.declared) blocked=true;
    }
  }
  for (const [symbol,{safe,captures}] of candidates) {
    if (!safe || !captures.length) continue;
    symbol.locked=false;
    for (const {slot,owner,depth} of captures) {
      slot.scope=owner;
      slot.captureDepth=depth;
    }
  }
  return slots;
}

function isFirstBinding(slot) {
  const symbol = slot.scope.symbols.get(slot.name);
  return (slot.binding === 'loop' || slot.binding === 'assignment') && slot.scope.functionLocal &&
    !slot.scope.reflective && !slot.scope.wildcard && !symbol.locked && symbol.first === slot &&
    !/^__.*__$/.test(slot.name);
}

function reserveAlias(names, reference, learner) {
  const from = reference.name, to = learner.name, scope = reference.scope;
  if (from === to || [...names.values()].includes(to)) return false;
  const displaced = scope.symbols.get(to);
  if (displaced && !names.has(to)) {
    // A later, distinct local must get a fresh spelling before the user can
    // copy its guide. In the floor exercise the DFS pop also binds r and c.
    if (displaced.first.from <= reference.from || !isFirstBinding(displaced.first)) return false;
    const stem = (to === 'r' || to === 'c' ? 'cell_' : 'current_') + to;
    let fresh = stem, i = 2;
    while (scope.symbols.has(fresh) || learner.scope.symbols.get(fresh)?.first.from < learner.from ||
           [...names.values()].includes(fresh)) {
      fresh = stem + '_' + i++;
    }
    names.set(to, fresh);
  }
  names.set(from, to);
  return true;
}

/** Commit names only after comparing the complete syntax of the step. */
export function matchWithGhostNames(expected, actual, state, allowNewNames) {
  if (expected.words.length !== actual.words.length) return false;
  const refNames = expected.names;
  // Check before the exact-text fast path: identical code can still read
  // an undefined, shadowed or differently imported local.
  const actualAt=new Map(actual.names.map(entry=>[entry.index,entry.slot]));
  for (const {index,slot} of refNames) {
    const other=actualAt.get(index);
    if (slot.needsEarlierWrite && !other?.earlierWrite || (slot.captureDepth || 0)!==(other?.captureDepth || 0) ||
        slot.importOrigin && other?.importOrigin!==slot.importOrigin) return false;
  }
  if (expected.key===actual.key && !refNames.some(({slot})=>state.aliases.has(slot.scope))) return true;
  const proposals=new Map();
  for (const {index,slot} of refNames) {
    if (!slot.binding) continue;
    const other=actualAt.get(index);
    if (!other || slot.binding!==other.binding) continue;
    const scope=slot.scope;
    const names=proposals.get(scope) || state.aliases.get(scope);
    if ((names?.get(slot.name) ?? slot.name)===other.name) continue;
    if (!allowNewNames || !isFirstBinding(slot) || !isFirstBinding(other) ||
        refNames.some(entry=>!entry.slot.binding && entry.slot.name===slot.name && entry.slot.scope===scope)) return false;
    if (slot.binding==='assignment' && !names?.has(slot.name)) {
      if (scope.symbols.has(other.name) || other.scope.symbols.get(slot.name)?.declared) return false;
      const symbol=scope.symbols.get(slot.name);
      if (symbol.peers && ![...(other.scope.symbols.get(other.name).uses || [])].some(use=>
        symbol.uses?.has(use) && symbol.peers.every(peer=>!peer.uses?.has(use)))) return false;
    }
    if (!proposals.has(scope)) proposals.set(scope,new Map(names));
    if (!reserveAlias(proposals.get(scope),slot,other)) return false;
  }
  let next=0;
  for (let i=0;i<expected.words.length;i++) {
    let word=expected.words[i];
    if (refNames[next]?.index===i) {
      const slot=refNames[next++].slot;
      const aliases=proposals.get(slot.scope) || state.aliases.get(slot.scope);
      if (aliases?.has(slot.name)) {
        word=aliases.get(slot.name);
        const actualSlot=actualAt.get(i);
        if (!actualSlot || state.overwritten.has(actualSlot.scope.symbols.get(word))) return false;
      }
    }
    if (word!==actual.words[i]) return false;
  }
  for (const [scope,names] of proposals) state.aliases.set(scope,names);
  return true;
}

// A straight-line import establishes its exact binding in the current scope.
// Process reads before writes. A conditional import cannot supply a missing
// function-level import; a later import cannot justify an earlier read.
export function indexGhostImports(steps) {
  const origins = new Map(), available=new Set();
  for (const step of steps) {
    // An inline for-header binds its target before its one-line body reads it.
    const segments=step.inline ? [step.inline.header,step.inline.body] : [step.pattern];
    for (const {names} of segments) {
      for (const {slot} of names) {
        if (slot.binding) continue;
        const local=slot.scope.symbols.get(slot.name);
        slot.earlierWrite=available.has(local);
        slot.needsEarlierWrite=slot.earlierWrite && slot.scope.functionLocal &&
          ['loop','assignment'].includes(local.first.binding);
        for (let scope = slot.scope; scope; scope = scope.parent) {
          const symbol = scope.symbols.get(slot.name);
          if (!symbol?.declared) continue;
          slot.importOrigin = origins.get(symbol);
          break;
        }
      }
      for (const {slot} of names) {
        if (!slot.binding) continue;
        const symbol = slot.scope.symbols.get(slot.name);
        if (slot.binding==='delete') available.delete(symbol);
        else if (step.complete) available.add(symbol);
        if (slot.binding === 'import' && step.straightImport && step.complete) origins.set(symbol, step.key);
        else origins.delete(symbol);
      }
    }
  }
}

// After an unmatched inner loop or explicit assignment overwrites an alias,
// its later reads no longer demonstrate that the original value was used.
export function markUnmatchedWrites(step, state) {
  if (!state.aliases.size) return;
  for (const {slot} of step.pattern.names) {
    if (slot.binding) state.overwritten.add(slot.scope.symbols.get(slot.name));
  }
  for (const child of step.children) markUnmatchedWrites(child, state);
}

export function ghostSpellingEdits(slots, aliases) {
  const byRow = new Map();
  if (!aliases.size) return byRow;
  for (const slot of slots.values()) {
    const replacement = aliases.get(slot.scope)?.get(slot.name);
    if (!replacement || replacement === slot.name) continue;
    if (!byRow.has(slot.row)) byRow.set(slot.row, []);
    byRow.get(slot.row).push({from: slot.col, to: slot.col + slot.name.length, replacement});
  }
  return byRow;
}

// Keep syntax-highlight boundaries and terminal columns attached to their
// tokens even when replacing row with r, or a short name with a longer one.
export function projectGhostRow(row, edits) {
  if (!edits?.length || !row.original) return row;
  let text = '', cursor = 0;
  for (const edit of edits) {
    text += row.text.slice(cursor, edit.from) + edit.replacement;
    cursor = edit.to;
  }
  function project(pos) {
    let delta = 0;
    for (const edit of edits) {
      if (edit.to > pos) break;
      delta += edit.replacement.length - (edit.to - edit.from);
    }
    return pos + delta;
  }
  return {...row, text: text + row.text.slice(cursor),
    spans: row.spans?.map(span => ({...span, from: project(span.from), to: project(span.to)}))};
}

export function projectGhostIndent(row, prefix) {
  if (!prefix || !row.text.startsWith(prefix.from)) return row;
  const delta=prefix.to.length-prefix.from.length;
  return {...row,text:prefix.to+row.text.slice(prefix.from.length),
    spans:row.spans?.map(span=>({...span,from:Math.max(0,span.from+delta),to:Math.max(0,span.to+delta)}))};
}
