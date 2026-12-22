"""Read optional portrait directions from the tutor, never from learner input."""
import re
from ai.prompts.companion import stage_line

SCENES = ("wave", "surprise", "cheer", "deadpan", "pout", "dizzy", "cry", "gag", "furious", "hands",
          "idea", "laugh", "love")
LIMIT = 3

# Practice validates both reply fields to strings. A prefix keeps the existing
# transport intact, and avoids counting code blocks as spoken paragraphs.
INSTRUCTIONS = """You control your animated alien portrait. Choose by meaning, in either language.
Start a spoken paragraph with one cue, for example [[face:surprise]] followed by the actual words.
Do not repeat the cue at the end. Use wave for hello, surprise for a discovery, cheer for a win,
idea for an aha moment, laugh only for a shared joke, love for heart-eyed delight at an elegant trick,
deadpan for dry wit, pout for playful protest,
dizzy for chaos, cry for comic tears. Save gag, furious and hands (hands run away) for a matching punchline.
Never mock a struggling learner. Stay neutral for serious or factual replies by omitting cues.
When your tone changes, start a new paragraph with a different cue. Use at most three. Never cue code,
quoted text or an exact-output request. Cues belong inside the existing JSON strings only."""

_TOKEN = re.compile(r"`[^`\n]*`|\[\[(?:face:([^\]\n]*)|(" + "|".join(SCENES) + r"))\]\]|\[face:([^\]\n]*)\]", re.I)
_FENCE = re.compile(r"^\s*```([^`]*)$")


def _phrases(line):
    """Allow a model to change tone between sentences or repeat a direction at the end."""
    if line.lstrip().startswith(('>', '"', '“', "'")) or line.startswith(('    ', '\t')):
        return [(None, line)]
    parts = []
    start = 0
    scene = None
    for match in _TOKEN.finditer(line):
        if match[0].startswith('`'):  # literal inline code
            continue
        words = line[start:match.start()].rstrip()
        if words.strip():
            parts.append((scene, words))
        scene = (match[1] or match[2] or match[3] or '').strip().lower()
        start = match.end()
    if not start:
        return [(None, line)]
    tail = line[start:].strip()
    if tail and parts and tail in ('.', '!', '?', '…'):
        parts[-1] = (parts[-1][0], parts[-1][1] + tail)
    elif tail or not parts:
        parts.append((scene, tail))
    elif parts[-1][0] is None:
        parts[-1] = (scene, parts[-1][1])
    return parts


def separate(text):
    """Index the same prose paragraphs as frontend/chat/messages.ts."""
    if '[[' not in text and '[face:' not in text.lower():
        return text, []
    lines, plan = [], []
    fenced = speaking = False
    pending = None
    paragraph = 0
    for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        fence = _FENCE.fullmatch(line)
        if fence and (not fenced or not fence[1].strip()):
            pending = None
            fenced = not fenced
            speaking = False
            lines.append(line)
        elif fenced:
            lines.append(line)
        else:
            # A cue can land on its own line. It belongs to the next spoken
            # paragraph, never to a previous example, a quotation or a fence.
            marker = _TOKEN.fullmatch(line.strip())
            if marker and not marker[0].startswith('`') and not line.startswith(('    ', '\t')):
                pending = (marker[1] or marker[2] or marker[3] or '').lower()
                continue
            for scene, words in _phrases(line):
                if pending and words.strip():
                    if not words.startswith(('    ', '\t')):
                        scene = scene or pending
                    pending = None
                if scene and speaking:
                    lines.append("")
                    speaking = False
                if not words.strip():
                    speaking = False
                elif not speaking:
                    if (scene in SCENES and len(plan) < LIMIT and
                            not words.lstrip().startswith(('>', '`', '"', '“')) and
                            (not plan or plan[-1]['scene'] != scene)):
                        plan.append(dict(scene=scene, paragraph=paragraph))
                    paragraph += 1
                    speaking = True
                lines.append(words)
    return "\n".join(lines).strip(), plan


# When a reply is missing a direction, accept only unmistakable spoken
# openings. Never search the question, a code block, a quote or saved chat.
_OPENING = (
    ('hands', r'(?:this is getting out of hand|se me está yendo de las manos)[.!…]*$'),
    ('gag', r'(?:¡?guácala|\[gags in spanish\])[.!…]*$'),
    ('furious', r'(?:one\. more\. bug|¡?un bug más)[.!…]*$'),
    ('cry', r'T[._]T$'), ('pout', r'>\.<$'), ('deadpan', r'-\.-$'),
    ('cheer', r'(?:\^_\^$|¡?(?:fuck (?:yes+|ye+a+h+)|hell yes|let[’\x27]s go+|esooo+|vamoo+s)[!¡.\s])'),
    ('wave', r'[¡¿]?(?:hey|hola|buenas|qué onda|qué tal|he+y+)[!,¡.\s?]'),
    ('surprise', r'¡?(?:plot twist|vaya sorpresa)[!.,]'),
    ('idea', r'¡?(?:aha|ajá|eureka)!|💡(?:\s|$)'),
    ('laugh', r'¡?(?:(?:ha){2,}|(?:ja){2,})!|😂(?:\s|$)'),
    ('love', r'😍(?:\s|$)'),
)


def perform(text, style):
    """Return visible prose and a transient plan. Never synthesize dialogue."""
    answer, plan = separate(text)
    if not style.expressive:
        return answer, []
    if style.scene and answer:
        # The learner directs the portrait. A model cue cannot override their
        # chosen scene or grant itself an exemption from the comic cooldown.
        return stage_line(answer, style), [dict(scene=style.scene, paragraph=0, requested=True)]
    if not plan and answer and not text.startswith(('    ', '\t')):
        first = answer.split('\n', 1)[0].strip()
        for scene, pattern in _OPENING:
            if re.match(pattern, first, re.I):
                plan = [dict(scene=scene, paragraph=0)]
                break
    if style.moment == 'debug':
        # A broken test is never the punchline.
        plan = [cue for cue in plan if cue['scene'] != 'laugh']
    return answer, plan
