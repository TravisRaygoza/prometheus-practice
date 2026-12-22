// Adapted from Jun Li twins/ghost-syntax.js (source SHA-256 d535088e80e803e19844429338f86b8e5a46a6efdda19b4e58e363c8d9a227bd).
// Structural comparison for the read-only guide. Preserve the expression tree
// when removing grouping. A flat token stream cannot distinguish a*(b+c)
// from a*b+c, or a grouped comparison from a Python comparison chain.
export function parts(node) {
  const result = [];
  for (let child = node?.firstChild; child; child = child.nextSibling) {
    if (child.name !== 'Comment') result.push(child);
  }
  return result;
}

export function isBuiltin(slot) {
  if (!slot) return false;
  for (let scope=slot.scope; scope; scope=scope.parent) {
    if (scope.reflective || scope.wildcard || scope.comprehensionTargets?.has(slot.name) || scope.symbols.get(slot.name)?.declared) return false;
  }
  return true;
}

function integer(text) {
  if (text.length > 128) return null;
  const digits=text.replaceAll('_','');
  if (!/^(?:0+|[1-9][0-9]*|0[bB][01]+|0[oO][0-7]+|0[xX][0-9a-fA-F]+)$/.test(digits)) return null;
  return BigInt(digits).toString();
}

function constantInt(node, source) {
  if (node?.name==='Number') return integer(source.slice(node.from,node.to));
  if (node?.name==='UnaryExpression') {
    const [sign,value]=parts(node);
    const n=value?.name==='Number' && integer(source.slice(value.from,value.to));
    const op=source.slice(sign.from,sign.to);
    if (typeof n==='string' && ['+','-'].includes(op)) return String(op==='-' ? -BigInt(n) : BigInt(n));
  }
  return null;
}

function commaItems(nodes) {
  const groups=[[]];
  for (const item of nodes) {
    if (item.name===',') groups.push([]);
    else groups.at(-1).push(item);
  }
  if (!groups.at(-1).length) groups.pop();
  return groups;
}

const delimited=new Set(['ArgList','ArrayExpression','SetExpression','DictionaryExpression']);
const emptyKind={ArrayExpression:'list',DictionaryExpression:'dict',TupleExpression:'tuple'};

function comparisonGroup(node) {
  if (node?.name!=='BinaryExpression') return false;
  return parts(node).some(p=>['CompareOp','in','is','and','or'].includes(p.name));
}

export function fingerprint(nodes, source, slots, operatorLiteral, truth) {
  const words=[], names=[];
  let expressionLocals;
  const text=node=>source.slice(node.from,node.to);
  function atom(type,value) {words.push(type,value);}
  function group(type,fn) {words.push('['+type);fn();words.push(']');}
  function sequence(items) {
    if (items.some(node=>node.name===',')) group('tuple',()=>commaItems(items).forEach(nodes=>nodes.forEach(visit)));
    else items.forEach(visit);
  }
  function builtinCall(node) {
    const [name,args]=parts(node);
    if (name?.name!=='VariableName' || args?.name!=='ArgList' || !isBuiltin(slots?.get(name.from))) return false;
    const id=text(name);
    if (expressionLocals?.has(id) || args.getChild('for')) return false;
    const argumentsList=commaItems(parts(args).slice(1,-1));
    if (!argumentsList.length && ['list','dict','tuple'].includes(id)) {
      atom('empty',id);return true;
    }
    if (id!=='range' && id!=='enumerate') return false;
    const literal=(arg,n)=>arg?.length===1 && constantInt(arg[0],source)===n;
    if (id==='range' && argumentsList.every(arg=>arg.length===1)) {
      if (argumentsList.length===3 && literal(argumentsList[2],'1')) argumentsList.pop();
      if (argumentsList.length===2 && literal(argumentsList[0],'0')) argumentsList.shift();
    }
    if (id==='enumerate' && argumentsList.length===2) {
      const start=argumentsList[1];
      const keyword=start.length===3 && start[0].name==='VariableName' && text(start[0])==='start' && start[1].name==='AssignOp';
      if (literal(start,'0') || keyword && constantInt(start[2],source)==='0') argumentsList.pop();
    }
    group('builtin.'+id,()=>argumentsList.forEach(arg=>group('arg',()=>arg.forEach(visit))));
    return true;
  }
  // A single Python comprehension has its own bindings. Its iterable is
  // evaluated outside that scope; keyword labels and attributes stay literal.
  function comprehension(node, items) {
    if (!node.name.includes('Comprehension') && node.name!=='ArgList') return false;
    const loop=items.findIndex(part=>part.name==='for');
    const end=items.findIndex((part,i)=>i>loop && part.name==='in');
    if (loop<0 || end<0 || items.filter(part=>part.name==='for').length!==1) return false;
    const targets=items.slice(loop+1,end), locals=new Map();
    if (!targets.length || targets.some(part=>part.name!==',' && part.name!=='VariableName')) return false;
    for (const target of targets.filter(part=>part.name==='VariableName')) {
      const name=text(target);
      if (locals.has(name)) return false;
      locals.set(name,locals.size);
    }
    function ambiguous(part) {
      if (/Comprehension|Lambda|NamedExpression|FormatString/.test(part.name) ||
          part.name==='ArgList' && part.getChild('for') ||
          part.name==='VariableName' && ['locals','globals','vars','eval','exec'].includes(text(part))) return true;
      return parts(part).some(ambiguous);
    }
    if (items.some(ambiguous)) return false;
    group(node.name,()=>{
      let filters=false;
      for(let i=0;i<items.length;i++) {
        if(i>end && items[i].name==='if') filters=true;
        expressionLocals=i<end || filters ? locals : undefined;
        visit(items[i]);
      }
      expressionLocals=undefined;
    });
    return true;
  }
  function visit(node) {
    if (node.name==='Comment') return;
    if (truth && node.from===truth.node.from && node.to===truth.node.to && node.name===truth.node.name) {
      atom('container truth',truth.nonempty);
      atom('VariableName',truth.slot.name);
      names.push({index:words.length-1,slot:truth.slot});
      return;
    }
    if (node.name==='VariableName' && expressionLocals?.has(text(node)) &&
        !(node.parent?.name==='ArgList' && node.nextSibling?.name==='AssignOp')) {
      atom('comprehension binding',expressionLocals.get(text(node)));return;
    }
    if (operatorLiteral && node.from===operatorLiteral.from && node.to===operatorLiteral.to && node.name===operatorLiteral.name) {
      atom('RpnOperatorSet','+-*/');return;
    }
    if (node.name==='String') {
      const value=text(node), plain=!value.startsWith('"""') && !value.startsWith("'''") && /^(["'])([^\\\r\n]*)\1$/.exec(value);
      atom(plain?'plain string':'String',plain?plain[2]:value);return;
    }
    if (node.name==='Number') {const n=integer(text(node));atom(n===null?'Number':'integer',n??text(node));return;}
    if (!node.firstChild || node.name==='FormatString') {
      atom(node.name,text(node));
      const slot=node.name==='VariableName' && slots?.get(node.from);
      if (slot) names.push({index:words.length-1,slot});
      return;
    }
    const items=parts(node);
    if (comprehension(node,items)) return;
    if (node.name==='ParenthesizedExpression' && items.length===3) {
      let inside=items[1];
      while (inside.name==='ParenthesizedExpression' && parts(inside).length===3) inside=parts(inside)[1];
      if (comparisonGroup(inside) && comparisonGroup(node.parent)) group('grouped comparison',()=>visit(inside));
      else visit(inside);
      return;
    }
    if (Object.hasOwn(emptyKind,node.name) && items.length===2) {atom('empty',emptyKind[node.name]);return;}
    if (node.name==='TupleExpression') {
      group('tuple',()=>commaItems(items.slice(1,-1)).forEach(nodes=>nodes.forEach(visit)));return;
    }
    if (node.name==='CallExpression' && builtinCall(node)) return;
    if (node.name==='ReturnStatement') {group('ReturnStatement',()=>sequence(items.slice(1)));return;}
    if (node.name==='AssignStatement') {
      group('AssignStatement',()=>{
        let start=0;
        for(let i=0;i<items.length;i++) {
          if(items[i].name!=='AssignOp') continue;
          sequence(items.slice(start,i));visit(items[i]);start=i+1;
        }
        sequence(items.slice(start));
      });return;
    }
    if (delimited.has(node.name) && items.at(-2)?.name===',') items.splice(-2,1);
    group(node.name,()=>items.forEach(visit));
  }
  if (nodes[0]?.name==='for' && nodes.at(-1)?.name===':') {
    const pivot=nodes.findIndex(n=>n.name==='in');
    visit(nodes[0]);sequence(nodes.slice(1,pivot));nodes.slice(pivot).forEach(visit);
  } else nodes.forEach(visit);
  return {words,names,key:JSON.stringify(words)};
}

// A container created by the reference and never rebound has ordinary Python
// truth semantics. An arbitrary user-supplied object may define __bool__.
export function certifyContainers(tree, source, slots) {
  const writes=new Map();
  for (const slot of slots.values()) {
    if (!slot.binding) continue;
    const symbol=slot.scope.symbols.get(slot.name);
    writes.set(symbol,(writes.get(symbol)||0)+1);
  }
  function visit(node) {
    if (node.name==='AssignStatement' && node.parent?.parent?.name==='FunctionDefinition') {
      const [target,op,rhs,...rest]=parts(node).filter(n=>n.name!=='TypeDef');
      const slot=target && slots.get(target.from), symbol=slot?.scope.symbols.get(slot.name);
      if (target?.name==='VariableName' && op?.name==='AssignOp' && rhs && !rest.length && slot?.binding==='assignment' &&
          symbol.first===slot && writes.get(symbol)===1 && !symbol.locked && !slot.scope.reflective) {
        const callee=rhs.firstChild;
        const built=rhs.name==='CallExpression' && callee?.name==='VariableName' && isBuiltin(slots.get(callee.from)) &&
          ['list','dict','set','tuple'].includes(source.slice(callee.from,callee.to));
        symbol.container=built || ['ArrayExpression','TupleExpression','DictionaryExpression','SetExpression',
          'ArrayComprehensionExpression','SetComprehensionExpression','DictionaryComprehensionExpression'].includes(rhs.name);
      }
    }
    for (let child=node.firstChild;child;child=child.nextSibling) visit(child);
  }
  visit(tree.topNode);
}

export function containerCondition(nodes,source,slots) {
  if (!slots || !['if','while','elif'].includes(nodes[0]?.name) || nodes[2]?.name!==':') return;
  const test=nodes[1];
  function ungroup(node) {
    while (node?.name==='ParenthesizedExpression') node=parts(node)[1];
    return node;
  }
  function lengthOf(node) {
    if (node?.name!=='CallExpression') return;
    const [fn,args]=parts(node);
    if (fn?.name!=='VariableName' || source.slice(fn.from,fn.to)!=='len' || !isBuiltin(slots.get(fn.from))) return;
    const [open,value,close,...rest]=parts(args);
    if (open?.name==='(' && close?.name===')' && !rest.length) return ungroup(value);
  }
  let node=ungroup(test), nonempty=true;
  if (node?.name==='UnaryExpression' && node.firstChild?.name==='not') {nonempty=false;node=ungroup(node.lastChild);}
  if (node?.name==='BinaryExpression') {
    const [left,op,right,...rest]=parts(node);
    if (rest.length || op?.name!=='CompareOp' || constantInt(ungroup(right),source)!=='0') return;
    const relation=source.slice(op.from,op.to);
    if (relation==='==') nonempty=!nonempty;
    else if (relation!=='>' && relation!=='!=') return;
    node=lengthOf(ungroup(left));
  } else node=lengthOf(node) || node;
  const slot=node?.name==='VariableName' && slots.get(node.from);
  const symbol=slot && slot.scope.symbols.get(slot.name);
  if (symbol?.container && slot.from>symbol.first.from) return fingerprint(nodes,source,slots,undefined,{node:test,slot,nonempty});
}

// For plain integer locals, += and x = x + n have the same value and
// aliasing behavior. Prove the initial value and every write in the scope.
export function integerWrite(node, source, slots) {
  if (!slots || !['AssignStatement','UpdateStatement'].includes(node.name)) return null;
  const atoms=parts(node).filter(n=>n.name!=='TypeDef');
  const [target,operator,rhs]=atoms;
  if(atoms.length!==3 || target.name!=='VariableName') return null;
  const slot=slots.get(target.from);
  if(!slot) return null;
  const sym=slot.scope.symbols.get(slot.name);
  if(!slot.scope.functionLocal || sym.locked || slot.scope.reflective) return null;
  const text=n=>source.slice(n.from,n.to);
  const op=text(operator);
  if (op==='=' && constantInt(rhs,source)!==null) return {slot,seed:node.parent?.parent?.name==='FunctionDefinition'};
  let sign=op, change=rhs;
  if(op==='=') {
    if(rhs?.name!=='BinaryExpression') return null;
    const [read,math,n]=parts(rhs);
    if(read?.name!=='VariableName' || text(read)!==slot.name || math?.name!=='ArithOp') return null;
    sign=text(math)+'=';change=n;
  }
  const n=constantInt(change,source);
  if (!['+=','-='].includes(sign) || n===null) return null;
  const words=['integer update',slot.name,String(sign==='-='?-BigInt(n):BigInt(n))];
  return {slot,pattern:{words,names:[{index:1,slot}],key:JSON.stringify(words)}};
}

export function certifyCounters(steps, slots) {
  const valid=new Set(), writes=new Set();
  for (const step of steps) {
    const entry=step.integerWrite;
    if (!entry || !step.complete) continue;
    const slot=entry.slot, symbol=slot.scope.symbols.get(slot.name);
    writes.add(slot);
    if (entry.seed && symbol.first===slot) valid.add(symbol);
  }
  for (const slot of slots.values()) {
    if (slot.binding && !writes.has(slot)) valid.delete(slot.scope.symbols.get(slot.name));
  }
  for (const step of steps) {
    const entry=step.integerWrite;
    if(entry?.pattern && valid.has(entry.slot.scope.symbols.get(entry.slot.name))) step.counter=entry.pattern;
  }
}
