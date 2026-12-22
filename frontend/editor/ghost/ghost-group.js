// Adapted from Jun Li twins/ghost-group.js (source SHA-256 fbca91d8513d5211c083f15b73d0c817b88b2e1cc3aa23312f43ac6a6cbe14c6).
// Compare first assignments only. Sequential and simultaneous evaluation differ
// when an RHS depends on another target, invokes arbitrary code, or shares a mutable value.
import {parts, fingerprint, isBuiltin} from './ghost-syntax.js';
import {matchWithGhostNames} from './ghost-names.js';

const atomic = new Set(['Number','String','Boolean','None']);
function simpleValue(node, source, slots) {
  if (atomic.has(node.name) || node.name === 'VariableName') return true;
  const items = parts(node);
  if (['ArrayExpression','DictionaryExpression','TupleExpression'].includes(node.name)) return items.length === 2;
  if (node.name === 'CallExpression') {
    const [callee,args] = items;
    return callee.name === 'VariableName' && source.slice(callee.from,callee.to) === 'len' &&
      isBuiltin(slots.get(callee.from)) && args?.getChild('VariableName') && parts(args).length === 3;
  }
  if (node.name === 'BinaryExpression') return items.length === 3 && ['+','-'].includes(source.slice(items[1].from,items[1].to)) &&
    simpleValue(items[0],source,slots) && items[2].name === 'Number';
  return false;
}
function sequence(nodes) {
  if (nodes.length===1 && nodes[0].name==='TupleExpression') nodes=parts(nodes[0]).slice(1,-1);
  return nodes.length % 2 === 1 && nodes.every((n,i)=>i%2 ? n.name===',' : n.name!==',') && nodes.filter((_,i)=>i%2===0);
}
export function assignmentGroup(node,source,slots) {
  if (!slots || node.name!=='AssignStatement') return;
  const nodes=parts(node), ops=nodes.filter(n=>n.name==='AssignOp');
  if (!ops.length || ops.some(op=>source.slice(op.from,op.to)!=='=')) return;
  const chain=ops.length>1;
  let targets, values, annotation;
  if (chain) {
    const value=nodes.at(-1);
    if (!atomic.has(value.name) || nodes.length!==ops.length*2+1 || !ops.every((op,i)=>nodes[i*2+1]===op)) return;
    targets=ops.map((_,i)=>nodes[i*2]); values=targets.map(()=>value);
  } else {
    const i=nodes.indexOf(ops[0]), lhs=nodes.slice(0,i);
    if (lhs[1]?.name==='TypeDef' && lhs.length===2) annotation=fingerprint([lhs.pop()],source,slots).key;
    targets=sequence(lhs); values=sequence(nodes.slice(i+1));
  }
  if (!targets || !values || targets.length!==values.length || targets.length>4) return;
  const result=[];
  for (const [i,target] of targets.entries()) {
    const slot=slots.get(target.from);
    if (target.name!=='VariableName' || !slot?.scope.functionLocal || slot.scope.reflective || slot.scope.wildcard ||
        slot.scope.symbols.get(slot.name)?.first!==slot || !simpleValue(values[i],source,slots)) return;
    result.push({name:slot.name, target:fingerprint([target],source,slots), value:fingerprint([values[i]],source,slots),annotation});
  }
  return result;
}

function independent(items) {
  const names=new Set(items.map(x=>x.name));
  return names.size===items.length && items.every(item=>!item.value.names.some(({slot})=>names.has(slot.name)));
}
export function matchAssignmentGroup(refs,ri,drafts,di,state) {
  const ref=refs[ri]?.group, draft=drafts[di]?.group;
  if (!ref || !draft || (ref.length===1 && draft.length===1)) return;
  const width=Math.max(ref.length,draft.length);
  function collect(steps,i,first) {
    if (first.length===width) return [steps[i]];
    const range=steps.slice(i,i+width);
    return first.length===1 && range.length===width && range.every(s=>s.group?.length===1) && range;
  }
  const left=collect(refs,ri,ref), right=collect(drafts,di,draft);
  if (!left || !right) return;
  const a=left.flatMap(s=>s.group), b=right.flatMap(s=>s.group);
  if (!independent(a) || !independent(b)) return;
  const trial={...state,aliases:new Map(state.aliases)};
  for (let i=0;i<width;i++) {
    if ((a[i].annotation && b[i].annotation && a[i].annotation!==b[i].annotation) ||
        !matchWithGhostNames(a[i].value,b[i].value,trial,false) ||
        !matchWithGhostNames(a[i].target,b[i].target,trial,true)) return;
  }
  state.aliases=trial.aliases;
  return {left,right};
}
