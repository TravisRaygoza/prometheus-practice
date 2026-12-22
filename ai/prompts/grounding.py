"""Small syntax facts for learner questions. Never evaluate the draft or infer a passing result."""

import ast
from collections import Counter
import re

_ORIGIN = re.compile(
    r"(?i)\b(where|come[s]? from|receives?|assigned|assignments?|initialized|"
    r"get[s]? (?:its|the) value|origin|d[oó]nde|sale|recibe|asigna\w*|inicializa\w*)\b"
)
# Restrict these counts to a literal the learner supplies as a required string.
_NEEDED = re.compile(
    r"(?i)\b(?:need|needs|needed|require[ds]?|target|pattern|necesito|necesitamos|requiere|objetivo|patr[oó]n|t(?=\s*=))(?=\s|:|=)"
    r"\s*(?:is\b|es\b|:|=)?\s*(?:[`'\"]([^\s`'\"]{2,30})[`'\"]|(?-i:([A-Z]{2,20})\b))"
)


def repeated_symbols(question, description):
    if not re.search(r"(?i)\b(repeat\w*|duplicates?|multiplicit\w*|copies)\b", description):
        return None
    matches = _NEEDED.findall(question)
    if len(matches) == 1:
        value = matches[0][0] or matches[0][1]
        counts = Counter(value)
        if len(counts) < len(value):
            return dict(literal=value, occurrences=dict(counts))
    return None


def _targets(node):
    if isinstance(node, ast.Name):
        yield node.id
    elif isinstance(node, (ast.List, ast.Tuple)):
        for el in node.elts:
            yield from _targets(el)
    elif isinstance(node, ast.Starred):
        yield from _targets(node.value)


def _shadows_enumerate(node):
    if isinstance(node, ast.Name):
        return node.id == "enumerate" and not isinstance(node.ctx, ast.Load)
    if isinstance(node, ast.arg):
        return node.arg == "enumerate"
    if isinstance(node, ast.alias):
        return node.name == "*" or (node.asname or node.name.split(".")[0]) == "enumerate"
    return getattr(node, 'name', None) == "enumerate"


def binding_sites(question, source):
    """Return possible write sites with their enclosing function, never guessed runtime values."""
    if not source or len(source) > 3500 or not _ORIGIN.search(question):
        return []
    words = set(re.findall(r"\b[^\W\d]\w*\b", question))
    try:
        tree = ast.parse(source)
    except (SyntaxError, RecursionError, ValueError, OverflowError):
        return []
    builtin = not any(_shadows_enumerate(node) for node in ast.walk(tree))
    sites = []
    pending = [(tree, '<module>')]
    while pending and len(sites) < 6:
        node, owner = pending.pop()
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            owner = node.name
        pending.extend((child, owner) for child in reversed(list(ast.iter_child_nodes(node))))
        if isinstance(node, ast.arg) and node.arg in words:
            sites.append(dict(name=node.arg, line=node.lineno, scope=owner, source='parameter'))
            continue
        loop = isinstance(node, (ast.For, ast.AsyncFor, ast.comprehension))
        if loop:
            targets = [node.target]
        elif isinstance(node, ast.Assign):
            targets = node.targets
        elif isinstance(node, (ast.AnnAssign, ast.AugAssign, ast.NamedExpr)) and node.value is not None:
            targets = [node.target]
        else:
            continue
        for target in targets:
            for name in _targets(target):
                if name not in words or len(sites) >= 6:
                    continue
                item = dict(name=name, line=target.lineno, scope=owner)
                if loop:
                    iterable = node.iter
                    item['source'] = (
                        'for '
                        + ast.get_source_segment(source, target)
                        + ' in '
                        + ast.get_source_segment(source, iterable)
                    )[:170]
                    if (
                        builtin
                        and isinstance(iterable, ast.Call)
                        and isinstance(iterable.func, ast.Name)
                        and iterable.func.id == 'enumerate'
                        and isinstance(target, (ast.List, ast.Tuple))
                        and len(target.elts) == 2
                        and all(isinstance(x, ast.Name) for x in target.elts)
                        and target.elts[0].id != target.elts[1].id
                    ):
                        item['part'] = 'counter' if name == target.elts[0].id else 'element'
                else:
                    item['source'] = ast.get_source_segment(source, node)[:170]
                if isinstance(node, ast.AugAssign):
                    item['update'] = True
                sites.append(item)
    return sites


# Narrow direct questions only. Broader requests still go to the tutor.
_NAME = r"`?([^\W\d]\w*)`?"
_DIRECT = re.compile(
    r"(?ix)(?:please[ ,]+)?(?:"
    r"where\s+(?:exactly\s+)?does\s+"
    + _NAME
    + r"\s+(?:come\s+from|(?:get|receive|take)\s+(?:its|a|the)\s+value)"
    r"|where\s+(?:exactly\s+)?is\s+" + _NAME + r"\s+(?:(?:first|initially)\s+)?(?:assigned|initialized)"
    r"|¿?(?:de\s+)?d[oó]nde\s+(?:sale|viene|se\s+inicializa|se\s+asigna)\s+"
    + _NAME
    + r"|¿?d[oó]nde\s+(?:recibe|toma)\s+su\s+valor\s+"
    + _NAME
    + r")[?.! ]*(?:(?:in\s+)?one\s+sentence|(?:en\s+)?una\s+(?:sola\s+)?(?:frase|oraci[oó]n))?[?.! ]*"
)


def origin_check(question, context):
    """Locate a single simple write in the full draft without predicting its runtime value."""
    if (
        len(question) > 180
        or context.get('editRequest')
        or context.get('selection')
        or 'interview' in context
        or not context.get('code')
    ):
        return None
    match = _DIRECT.fullmatch(question.strip())
    if not match:
        return None
    name = next(part for part in match.groups() if part)
    sites = binding_sites("Where is " + name, context['code'])
    sites = [site for site in sites if site['name'] == name]
    if len(sites) != 1 or sites[0].get('update'):
        return None
    item = sites[0]
    source, line = item['source'], item['line']
    # Do not echo comments, hidden strings, markup or truncated expressions.
    if not re.fullmatch(r"[\w .,+*/=%:(){}\[\]-]{1,150}", source) or not source.isprintable():
        return None
    lang = context.get('language', 'auto')
    es = lang == 'es' or (lang == 'auto' and re.search(r"(?i)\bd[oó]nde\b", question))
    if source == 'parameter':
        statement = (
            f"`{name}` es un parámetro de la línea {line} y recibe su valor al llamar a la función."
            if es
            else f"`{name}` is a parameter on line {line} and receives its value when the function is called."
        )
    elif 'part' in item:
        counter = item['part'] == 'counter'
        what = (
            ('el contador' if counter else 'el elemento')
            if es
            else ('the counter' if counter else 'the element')
        )
        statement = (
            f"En `{source}` (línea {line}), `{name}` recibe {what} que entrega `enumerate` en cada iteración."
            if es
            else f"In `{source}` (line {line}), `{name}` receives {what} from `enumerate` on each iteration."
        )
    else:
        statement = (
            f"La línea {line} asigna un valor a `{name}` con `{source}`."
            if es
            else f"Line {line} assigns a value to `{name}` with `{source}`."
        )
    return ('**Sintaxis de Python** · ' if es else '**Python syntax** · ') + statement
