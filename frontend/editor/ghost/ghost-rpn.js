// Adapted from Jun Li twins/ghost-rpn.js (source SHA-256 0320072286cf4f3701b54d253ee55d4a640e479c3a3f061715d2c96211636969).
// Both public contracts guarantee integer tokens or one-character arithmetic
// operators. Only these contracts justify testing membership in a string:
// arbitrary strings such as "+-" (and the empty string) would disagree.
function hasFourOperators(values) {
  return values.length === 4 && [...'+-*/'].every(op => values.includes(op));
}

function operatorLiteral(node, source) {
  if (node?.name !== 'String') return '';
  return /^(["'])([+*/-]+)\1$/.exec(source.slice(node.from,node.to))?.[2] || '';
}

function operatorSet(node, source) {
  while (node?.name === 'ParenthesizedExpression') node = node.firstChild?.nextSibling;
  if (node?.name === 'TupleExpression') {
    const values = [];
    for (let part = node.firstChild; part; part = part.nextSibling) {
      if (['(',')',',','Comment'].includes(part.name)) continue;
      const value = operatorLiteral(part,source);
      if (value.length !== 1) return false;
      values.push(value);
    }
    return hasFourOperators(values);
  }
  return hasFourOperators([...operatorLiteral(node, source)]);
}

// Return the one literal eligible for a secondary comparison. Check both
// the reference and draft independently. Narrow this to a direct traversal
// of the original parameter, before the loop variable can be transformed.
export function rpnMembership(tree, source, slots, entry) {
  if (!slots || !['evalRPN','evaluate_formula'].includes(entry)) return null;
  const text = node => node && source.slice(node.from,node.to);
  const entries = tree.topNode.getChildren('FunctionDefinition').filter(fn => text(fn.getChild('VariableName')) === entry);
  if (entries.length !== 1) return null;
  const fn = entries[0], params = fn.getChild('ParamList')?.getChildren('VariableName') || [];
  if (params.length !== 1 || text(params[0]) !== 'tokens') return null;
  const body = fn.getChild('Body');
  if (!body) return null;
  for (const loop of body.getChildren('ForStatement')) {
    const target = loop.getChild('for')?.nextSibling, iterable = loop.getChild('in')?.nextSibling;
    if (target?.name !== 'VariableName' || target.nextSibling?.name !== 'in' ||
        iterable?.name !== 'VariableName' || text(iterable) !== 'tokens' || text(target) === 'tokens' ||
        iterable.nextSibling?.name !== 'Body') continue;
    // Other uses could alias, mutate or reassign the iterable. Leave those
    // versions to ordinary matching, even if the mutation is below the guard.
    for (const slot of slots.values()) {
      if (slot.name === 'tokens' && slot.from >= body.from && slot.from < body.to && slot.from !== iterable.from) return null;
    }
    let guard = iterable.nextSibling.firstChild?.nextSibling;
    while (guard?.name === 'Comment') guard = guard.nextSibling;
    const test = guard?.getChild('if')?.nextSibling;
    if (guard?.name !== 'IfStatement' || test?.name !== 'BinaryExpression' ||
        test.firstChild?.name !== 'VariableName' || text(test.firstChild) !== text(target)) return null;
    let op = test.firstChild.nextSibling;
    if (op?.name === 'not') op = op.nextSibling;
    if (op?.name !== 'in' || op.nextSibling?.nextSibling || !operatorSet(op.nextSibling, source)) return null;
    return {guard:guard.from, literal:op.nextSibling};
  }
  return null;
}
