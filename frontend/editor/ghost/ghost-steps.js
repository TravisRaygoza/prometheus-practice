// Adapted from Jun Li twins/ghost-steps.js (source SHA-256 6384a0a193cc4191aa3ce1c0036ab39d6e8ace61646d7fa875d59c6acb6cae68).
import {Text} from '@codemirror/state';
import {pythonLanguage} from '@codemirror/lang-python';
import {indexGhostNames, indexGhostImports, matchWithGhostNames, markUnmatchedWrites, ghostSpellingEdits} from './ghost-names.js';
import {rpnMembership} from './ghost-rpn.js';
import {fingerprint, integerWrite, certifyCounters, certifyContainers, containerCondition} from './ghost-syntax.js';

import {assignmentGroup, matchAssignmentGroup} from './ghost-group.js';
import {setupOrderRule, canPassSetup} from './ghost-order.js';

const maxCharacters = 24_000;
const lookAhead = 8;
const suites = new Set(['Body', 'MatchBody']);
const declarations = new Set(['FunctionDefinition', 'ClassDefinition']);

function children(node) {
  const result = [];
  for (let child = node.firstChild; child; child = child.nextSibling) result.push(child);
  return result;
}

function errorFree(node) {
  if (node.type.isError) return false;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (!errorFree(child)) return false;
  }
  return true;
}

/** A simple local name with one "=" and one value. Preserve both explicit
 * annotations when both sides supply them. Never strip an attribute type,
 * function signature, class annotation, chained target, or annotated value. */
function localAssignment(node, source, slots) {
  const parts = children(node).filter(child => child.name !== 'Comment');
  const annotated = parts[1]?.name === 'TypeDef';
  const op = annotated ? 2 : 1;
  if (parts.length !== op + 2 || parts[0].name !== 'VariableName' ||
      parts[op].name !== 'AssignOp' || source.slice(parts[op].from, parts[op].to) !== '=') return null;
  return {annotated, target:fingerprint([parts[0]],source,slots), pattern: fingerprint([parts[0], parts[op], parts[op + 1]], source, slots),
    annotationFrom: annotated ? parts[0].to : null, annotationTo: annotated ? parts[1].to : null};
}

/** Source-relative inclusive rows, all zero based. A header owns its suite.
 * Subsequent clauses also belong to their specific compound statement, so two
 * else suites cannot match merely because they share indentation. */
export function compileGhostSteps(source, tree, localNames = true, rpnEntry) {
  const plan = {steps: [], roots: [], rpnEntry};
  if (typeof source !== 'string' || !source.trim() || source.length > maxCharacters) return plan;
  const doc = Text.of(source.split('\n'));
  const syntax = tree || pythonLanguage.parser.parse(source);
  const orderScopes = new Map();
  plan.slots = localNames ? indexGhostNames(syntax, source, doc) : null;
  if (plan.slots) certifyContainers(syntax,source,plan.slots);
  const membership = rpnMembership(syntax, source, plan.slots, rpnEntry);

  function add(kind, nodes, parent, inFunction, suiteIndent, assignmentNode) {
    const first = nodes[0], last = nodes.at(-1);
    const line = doc.lineAt(first.from);
    const end = doc.lineAt(Math.max(first.from, last.to - 1));
    const prefix = source.slice(line.from, first.from);
    const indent = /^[\t ]*/.exec(line.text)[0];
    const tail = source.slice(last.to, end.to).trimStart();
    const complete = prefix === indent && indent === suiteIndent && (!tail || tail.startsWith('#')) &&
      nodes.every(errorFree);
    const pattern = fingerprint(nodes, source, plan.slots);
    const step = {
      id: `step:${line.number - 1}:${first.from - line.from}`,
      kind, parentId: parent?.id ?? null, fromRow: line.number - 1, toRow: end.number - 1,
      indent, offset:first.from, complete: !!complete, key: pattern.key, pattern, children: [],
      local: complete && inFunction && assignmentNode ? localAssignment(assignmentNode, source, plan.slots) : null,
      name: null, unannotated: null,
    };
    if (membership?.guard === first.from && kind === 'IfStatement') {
      step.operatorPattern = fingerprint(nodes, source, plan.slots, membership.literal);
    }
    if (localNames && inFunction && ['IfStatement', 'ImportStatement', 'AssignStatement'].includes(kind)) {
      step.orderText = line.number === end.number ? line.text.trimStart() : '';
      let firstRow = step.fromRow;
      while (firstRow > 0) {
        const prior = doc.line(firstRow).text;
        if (!prior.startsWith(indent + '#')) break;
        firstRow--;
      }
      step.leadRow = firstRow;
    }
    if (step.local?.annotated && line.number === end.number) {
      step.annotationColumn = step.local.annotationFrom - line.from;
      step.unannotated = source.slice(line.from, step.local.annotationFrom) +
        source.slice(step.local.annotationTo, line.to);
    }
    plan.steps.push(step);
    (parent?.children || plan.roots).push(step);
    return step;
  }

  function visit(node, parent, inFunction, suiteIndent) {
    if (!/(?:Statement|Definition)$/.test(node.name) &&
        node.name !== 'MatchClause' && node.name !== 'StatementGroup') return;
    const parts = children(node);
    if (node.name === 'DecoratedStatement') {
      for (const child of parts) {
        if (child.name === 'Decorator') add('Decorator',[child],parent,inFunction,suiteIndent);
        else visit(child,parent,inFunction,suiteIndent);
      }
      return;
    }
    if (!parts.some(part => suites.has(part.name))) {
      // Lezer may include a trailing newline in StatementGroup's outer range.
      // Use the last actual token for its ending row.
      const group = node.name === 'StatementGroup' ? parts : [node];
      if (group.length) {
        const step = add(node.name, group, parent, inFunction, suiteIndent, node.name === 'AssignStatement' ? node : null);
        if (localNames && inFunction) {
          if (step.complete) step.group = assignmentGroup(node,source,plan.slots);
          step.integerWrite = integerWrite(node, source, plan.slots);
          const binders = step.pattern.names.filter(({slot}) => slot.binding === 'assignment' && slot.scope.symbols.get(slot.name).first === slot);
          if (node.name === 'AssignStatement' && binders.length) {
            const eq = parts.findIndex(n => n.name === 'AssignOp');
            step.initializer = fingerprint(parts.slice(eq + 1), source, plan.slots).key;
            step.targets = binders.map(b => b.slot.scope.symbols.get(b.slot.name));
          }
        }
        if (node.name === 'ImportStatement') step.straightImport = !parent || parent.kind === 'FunctionDefinition';
        if (localNames && inFunction && step.complete) step.orderRule = setupOrderRule(node, source, orderScopes, plan.slots);
      }
      return;
    }
    let start = 0, owner = null;
    for (let index = 0; index < parts.length; index++) {
      const body = parts[index];
      if (!suites.has(body.name)) continue;
      const header = parts.slice(start, index).filter(child => child.name !== 'Comment');
      start = index + 1;
      if (!header.length) continue;
      const [colon, ...items] = children(body);
      const content = items.filter(item => item.name !== 'Comment');
      const inline = colon && content.some(item => item.from < doc.lineAt(colon.from).to && item.to > item.from);
      const span = colon ? [...header, colon] : header;
      if (inline) span.push(...content);
      const step = add(owner ? header[0].name : node.name, span, owner || parent, inFunction, suiteIndent);
      step.truth = containerCondition(span,source,plan.slots);
      if (inline && content.length === 1 && step.fromRow === step.toRow &&
          ['IfStatement','elif','else','ForStatement','WhileStatement'].includes(step.kind) &&
          ['ReturnStatement','BreakStatement','ContinueStatement','PassStatement','ExpressionStatement','RaiseStatement','AssignStatement'].includes(content[0].name)) {
        step.inline = {header:fingerprint([...header,colon],source,plan.slots),truth:containerCondition([...header,colon],source,plan.slots), kind:content[0].name,
          body:fingerprint(content,source,plan.slots), column:content[0].from - doc.line(step.fromRow+1).from};
      }
      if (colon?.name !== ':') step.complete = false;
      if (localNames && inFunction && !owner && step.complete) step.orderRule = setupOrderRule(node, source, orderScopes, plan.slots);
      if (!owner && declarations.has(node.name)) {
        const name = node.getChild('VariableName');
        if (name) step.name = source.slice(name.from, name.to);
      }
      owner ||= step;
      const local = node.name === 'FunctionDefinition' || (inFunction && node.name !== 'ClassDefinition');
      // An unexpected extra indent can be recovered as a zero-width error
      // followed by an otherwise valid sibling. Establish this actual suite's
      // indentation with its first statement, independently of the reference.
      const first = content.find(item => !item.type.isError);
      if (!inline && first) {
        const bodyIndent = source.slice(doc.lineAt(first.from).from, first.from);
        for (const item of content) visit(item, step, local, bodyIndent);
      }
    }
  }
  for (const node of children(syntax.topNode)) visit(node, null, false, '');
  if (plan.slots) {
    indexGhostImports(plan.steps);
    certifyCounters(plan.steps, plan.slots);
    const groups = new Map();
    for (const step of plan.steps) {
      if (!step.targets) continue;
      const key = JSON.stringify([step.parentId,step.initializer,step.targets.length]);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(step);
    }
    for (const siblings of groups.values()) {
      if (siblings.length < 2) continue;
      for (const step of siblings) {
        step.targets.forEach((symbol,i) => {
          symbol.peers = siblings.filter(other => other !== step).map(other => other.targets[i]);
        });
      }
    }
  }
  return plan;
}

const clause = step => ['else','elif'].includes(step.kind);
function suiteBody(step) {return step.children.filter(child=>!clause(child));}

function equivalent(expected, actual, state, allowNewNames) {
  if (!expected.complete || !actual.complete) return false;
  if (expected.kind !== actual.kind) {
    return !!(expected.counter && actual.counter && matchWithGhostNames(expected.counter, actual.counter, state, false));
  }
  if (Boolean(expected.inline) !== Boolean(actual.inline)) {
    const compact = expected.inline || actual.inline;
    const body = suiteBody(expected.inline ? actual : expected);
    if (body.length !== 1 || !body[0].complete || body[0].kind !== compact.kind) return false;
    // Commit bindings atomically across the header and its single body.
    const trial = {...state,aliases:new Map(state.aliases)};
    const refTruth=expected.inline?.truth || expected.truth, actualTruth=actual.inline?.truth || actual.truth;
    const headerMatches=matchWithGhostNames(expected.inline?.header || expected.pattern,actual.inline?.header || actual.pattern,trial,allowNewNames) ||
      refTruth && actualTruth && matchWithGhostNames(refTruth,actualTruth,trial,allowNewNames);
    if (!headerMatches || !matchWithGhostNames(expected.inline?.body || body[0].pattern, actual.inline?.body || body[0].pattern, trial, allowNewNames)) return false;
    state.aliases = trial.aliases;
    return true;
  }
  if (expected.local && actual.local && expected.local.annotated !== actual.local.annotated) {
    return matchWithGhostNames(expected.local.pattern, actual.local.pattern, state, allowNewNames);
  }
  return matchWithGhostNames(expected.pattern, actual.pattern, state, allowNewNames) ||
    Boolean(expected.truth && actual.truth && matchWithGhostNames(expected.truth,actual.truth,state,allowNewNames)) ||
    Boolean(expected.operatorPattern && actual.operatorPattern &&
      matchWithGhostNames(expected.operatorPattern, actual.operatorPattern, state, allowNewNames));
}

// Infer a suite's indentation only from matched parent/child statements.
// Autoindent on an empty line does not provide evidence. Sibling functions
// may intentionally use different widths.
function projectedIndentation(steps, written) {
  const byId=new Map(), scope=new Map(), units=new Map();
  for (const step of steps) {
    byId.set(step.id,step);
    const parent=byId.get(step.parentId);
    const owner=parent?.kind==='FunctionDefinition' ? parent.id : scope.get(step.parentId);
    scope.set(step.id,owner);
    if (!owner || !parent || !written.has(parent.id) || !written.has(step.id)) continue;
    const base=written.get(parent.id), child=written.get(step.id);
    if (!step.indent.startsWith(parent.indent) || !child.startsWith(base)) continue;
    const from=step.indent.slice(parent.indent.length), to=child.slice(base.length);
    if (!from || !to) continue;
    const prev=units.get(owner);
    if (prev===undefined) units.set(owner,{from,to});
    else if (prev && (prev.from!==from || prev.to!==to)) units.set(owner,null);
  }
  const prefixes=new Map(), byRow=new Map();
  for (const step of steps) {
    const parent=byId.get(step.parentId), unit=units.get(scope.get(step.id));
    let prefix=written.get(step.id);
    if (prefix===undefined && parent && step.indent.startsWith(parent.indent)) {
      const extra=step.indent.slice(parent.indent.length);
      prefix=prefixes.get(parent.id)+(unit && unit.from===extra ? unit.to : extra);
    }
    prefix ??= step.indent;
    prefixes.set(step.id,prefix);
    if (prefix!==step.indent) for (let i=step.leadRow ?? step.fromRow;i<=step.toRow;i++) {
      byRow.set(i,{from:step.indent,to:prefix});
    }
  }
  return {byRow,units,scope};
}

/** The result describes reference visibility only. Every edit recomputes
 * matches from the current document; it neither grades nor records progress. */
export function matchGhostSteps(plan, source, {anchors = [], tree, draftPlan} = {}) {
  const draft = draftPlan ?? compileGhostSteps(source, tree, !!plan.slots, plan.rpnEntry);
  const state = {aliases: new Map(), overwritten: new Set()};
  const matches = new Map(), documentParents = new Map([[null, null]]);
  const moves = [], spans = new Map(), inlineBodies = new Map(), writtenIndents = new Map();
  const supplied = new Map(anchors.map(anchor => [anchor.documentRow, anchor.referenceRow]));
  function align(original, actual) {
    let expected = original, next = 0;
    function earliest(index) {
      let insert = index;
      while (insert > next && canPassSetup(expected[index], expected[insert - 1])) insert--;
      return insert;
    }
    function move(index, insert) {
      if (insert === index) return;
      const step = expected[index], preceding = expected[insert];
      moves.push({first: step.leadRow ?? step.fromRow, last: step.children.at(-1)?.toRow ?? step.toRow,
        before: preceding.leadRow ?? preceding.fromRow});
      if (expected === original) expected = original.slice();
      expected.splice(index, 1);
      expected.splice(insert, 0, step);
    }
    function preview(written) {
      // The last unfinished line may identify an alternative opening before
      // it parses as a complete step. Preview only one unambiguous prefix;
      // do not create a match or hide its guard/return.
      if (written !== actual.at(-1) || !written.orderText || !/^(from |import |if |\w+\s*=)/u.test(written.orderText)) return;
      let candidate = -1;
      for (let i = next; i < Math.min(expected.length, next + lookAhead); i++) {
        const step = expected[i];
        if (step.kind !== written.kind || !step.orderRule || !step.orderText?.startsWith(written.orderText) ||
            earliest(i) !== next) continue;
        if (candidate >= 0) return;
        candidate = i;
      }
      if (candidate > next) move(candidate, next);
    }
    for (let wi=0;wi<actual.length;wi++) {
      const written=actual[wi];
      if (!written.complete) {
        preview(written);
        continue;
      }
      const group=matchAssignmentGroup(expected,next,actual,wi,state);
      if (group) {
        const last=group.right.at(-1);
        for (const step of group.left) {
          matches.set(step.id,{fromRow:written.fromRow,toRow:last.toRow});
          writtenIndents.set(step.id,written.indent);
        }
        for (const supplied of group.right) documentParents.set(supplied.id,group.left[0].id);
        spans.set(group.left[0].id,{end:group.left.at(-1).toRow,last:last.toRow});
        next+=group.left.length;
        wi+=group.right.length-1;
        continue;
      }
      const suppliedRow = supplied.get(written.fromRow);
      const trusted = suppliedRow === undefined ? -1 : expected.findIndex((step, i) =>
        i >= next && step.complete && step.fromRow === suppliedRow && step.kind === written.kind &&
        declarations.has(step.kind) && step.name && step.name === written.name);
      let found = trusted;
      if (found < 0) {
        const end = Math.min(expected.length, next + lookAhead);
        // A later sibling may already be an exact match. Prefer that over
        // inventing a rename for an earlier loop with the same iterable.
        for (const allowNewNames of [false, true]) {
          for (let i = next; i < end; i++) {
            if (equivalent(expected[i], written, state, allowNewNames)) { found = i; break; }
          }
          if (found >= 0 || !plan.slots) break;
        }
      }
      if (found < 0) {
        preview(written);
        const candidate=expected[next];
        if (candidate?.inline && !written.inline && written.kind===candidate.kind &&
            source.indexOf('\n',written.offset)!==-1 &&
            (matchWithGhostNames(candidate.inline.header,written.pattern,state,false) ||
             candidate.inline.truth && written.truth && matchWithGhostNames(candidate.inline.truth,written.truth,state,false))) {
          inlineBodies.set(candidate.fromRow,{id:candidate.id,column:candidate.inline.column,
            parentIndent:written.indent,indent:written.children[0]?.indent});
        }
        markUnmatchedWrites(written, state);
        continue;
      }
      const step = expected[found];
      const sameRole = step.orderRule && step.orderRule.kind === written.orderRule?.kind &&
        (step.orderRule.name === written.orderRule.name ||
         state.aliases.get(step.pattern.names[0]?.slot.scope)?.get(step.orderRule.name) === written.orderRule.name);
      const emptyGuard = step.orderRule?.kind === 'guard' && written.children.length === 0;
      const insert = sameRole || emptyGuard ? earliest(found) : found;
      move(found, insert);
      next = insert + 1;
      matches.set(step.id, {fromRow: written.fromRow, toRow: written.toRow});
      documentParents.set(written.id, step.id);
      writtenIndents.set(step.id,written.indent);
      if (Boolean(step.inline) !== Boolean(written.inline)) {
        const leaf=suiteBody(step.inline ? written : step)[0];
        spans.set(step.id, {end:step.inline ? step.toRow : leaf.toRow, last:written.inline ? written.toRow : leaf.toRow});
        if (!step.inline) matches.set(leaf.id,{fromRow:written.fromRow,toRow:written.toRow});
        align(step.children.filter(clause),written.children.filter(clause));
      } else align(step.children, written.children);
    }
  }
  align(plan.roots, draft.roots);
  const projected=projectedIndentation(plan.steps,writtenIndents);
  for (const body of inlineBodies.values()) {
    body.indent ??= body.parentIndent+(projected.units.get(projected.scope.get(body.id))?.to || '    ');
  }
  return {steps: plan.steps, matches, documentSteps: draft.steps, documentParents, moves, spans, inlineBodies,
    indentation:projected.byRow, nameState:state, spellingEdits: ghostSpellingEdits(plan.slots, state.aliases)};
}
