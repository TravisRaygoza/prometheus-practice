// Adapted from Jun Li twins/ghost-order.js (source SHA-256 e483a66e3b399eebd78cac6d337d942675c40dd9c6b6224253b61673d81bf3af).
// Supported presentation orders in the function's own suite. Imports can run
// earlier on the empty-input path; this is tracing guidance, not a claim that
// arbitrary Python statements commute.
import {isBuiltin} from './ghost-syntax.js';

const library = new Map(Object.entries({
  collections: ['deque', 'Counter', 'defaultdict', 'OrderedDict'],
  heapq: ['heapify', 'heappush', 'heappop', 'heappushpop', 'heapreplace', 'nlargest', 'nsmallest'],
  bisect: ['bisect', 'bisect_left', 'bisect_right', 'insort', 'insort_left', 'insort_right'],
  functools: ['cache', 'lru_cache', 'reduce'],
  itertools: ['accumulate', 'chain', 'combinations', 'count', 'groupby', 'permutations', 'product'],
  math: ['ceil', 'floor', 'gcd', 'inf', 'isqrt', 'sqrt'],
}));

function parts(node) {
  const items = [];
  for (let child = node?.firstChild; child; child = child.nextSibling) {
    if (child.name !== 'Comment') items.push(child);
  }
  return items;
}

function literal(node) {
  if (!node) return false;
  if (['Number', 'Boolean', 'None', 'String'].includes(node.name)) return true;
  const items = parts(node);
  if (['ArrayExpression', 'DictionaryExpression', 'TupleExpression'].includes(node.name)) return items.length === 2;
  return node.name === 'UnaryExpression' && items.length === 2 && items[0].name === 'ArithOp' && items[1].name === 'Number';
}

function functionInfo(fn, source, cache) {
  if (cache.has(fn.from)) return cache.get(fn.from);
  const parameters = new Set(fn.getChild('ParamList')?.getChildren('VariableName').map(n => source.slice(n.from, n.to)));
  const external = new Set();
  function visit(node) {
    if (node.name === 'FunctionDefinition' || node.name === 'ClassDefinition') return;
    if (node.name === 'ScopeStatement') {
      for (const name of node.getChildren('VariableName')) external.add(source.slice(name.from, name.to));
      return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child);
  }
  visit(fn.getChild('Body'));
  const info = {parameters, external};
  cache.set(fn.from, info);
  return info;
}

export function setupOrderRule(node, source, cache, slots) {
  if (!['ImportStatement', 'AssignStatement', 'IfStatement'].includes(node.name)) return null;
  const body=node.parent;
  if (body?.name !== 'Body') return null;
  let fn=body.parent;
  if (node.name==='AssignStatement') {
    while(fn && fn.name!=='FunctionDefinition' && fn.name!=='ClassDefinition') fn=fn.parent;
  }
  if (fn?.name!=='FunctionDefinition') return null;
  const text = n => source.slice(n.from, n.to);
  const items = parts(node);
  const {parameters, external} = functionInfo(fn, source, cache);
  function binding(kind, target) {
    const name = target && text(target);
    return name && !parameters.has(name) && !external.has(name) ? {kind, name} : null;
  }
  if (node.name === 'ImportStatement') {
    const shape = items.map(item => item.name).join(' ');
    if (shape === 'import VariableName' && library.has(text(items[1]))) return binding('import', items[1]);
    if ((shape === 'from VariableName import VariableName' || shape === 'from VariableName import VariableName as VariableName') &&
        library.get(text(items[1]))?.includes(text(items[3]))) return binding('import', items.at(-1));
    return null;
  }
  if (node.name === 'AssignStatement') {
    const [target,op,value,...rest]=items.filter(item=>item.name!=='TypeDef');
    const slot=slots?.get(target.from), symbol=slot?.scope.symbols.get(slot.name);
    if(rest.length || target.name!=='VariableName' || op?.name!=='AssignOp' || text(op)!=='=' ||
        !value || slot && (symbol.first!==slot || symbol.locked || slot.scope.reflective)) return null;
    const [callee,args]=parts(value);
    const emptyConstructor=value.name==='CallExpression' && callee?.name==='VariableName' &&
      ['set','list','dict','tuple'].includes(text(callee)) && parts(args).length===2 && isBuiltin(slots?.get(callee.from));
    if(literal(value) || emptyConstructor) return binding('literal',target);
    return null;
  }
  if (items.length !== 3 || items[2].name !== 'Body') return null;
  const suite = parts(items[2]);
  if (suite.length !== 2 || suite[0].name !== ':' || suite[1].name !== 'ReturnStatement') return null;
  const returned = parts(suite[1]);
  if (returned.length !== 1 && (returned.length !== 2 || !literal(returned[1]))) return null;
  const condition = items[1], terms = parts(condition);
  let name;
  if (condition.name === 'VariableName') name = text(condition);
  else if (condition.name === 'UnaryExpression' && terms.length === 2 && terms[0].name === 'not' &&
           terms[1].name === 'VariableName') name = text(terms[1]);
  else if (condition.name === 'BinaryExpression' && terms[0]?.name === 'VariableName' &&
           ['is None', 'is not None'].includes(terms.slice(1).map(term => term.name).join(' '))) name = text(terms[0]);
  return parameters.has(name) ? {kind: 'guard', name} : null;
}

export function canPassSetup(first, second) {
  const a = first.orderRule, b = second.orderRule;
  if (!first.complete || !second.complete || !a || !b || a.name === b.name) return false;
  if (a.kind === 'guard' && b.kind === 'guard') return false;
  if (a.kind === 'import' && b.kind === 'import') return false;
  return true;
}

// Preserve stable source row IDs; reorder only their virtual positions in
// the guide. Each move travels with its own suite, including the return.
export function orderedGhostRows(count, moves) {
  if (!moves?.length) return null;
  const order = Array.from({length: count}, (_, row) => row);
  for (const {first, last, before} of moves) {
    const from = order.indexOf(first), through = order.indexOf(last), insert = order.indexOf(before);
    if (insert < 0 || from <= insert || through < from) continue;
    order.splice(insert, 0, ...order.splice(from, through - from + 1));
  }
  return {order, position: new Map(order.map((row, index) => [row, index]))};
}
