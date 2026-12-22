"""Pick a delivery style using this request, explicit settings and scoped evidence.

Only authored instructions go into the system turn. A style decision never
changes the exercise, grading, available tools or assistance level.
"""
from dataclasses import dataclass
import re
from zlib import crc32
from ai.prompts.companion import aside


@dataclass(frozen=True)
class Delivery:
    moment: str
    expressive: bool
    clean: bool
    plain: bool
    spanish: bool
    scene: str = ''
    aside: bool = False
    callback: bool = False


def delivery(question, context, history=()):
    prefs = context.get('preferences') or {}
    latest = context.get('latest') or {}
    # Ignore code blocks and quoted lines when detecting a change in tone.
    q = re.sub(r'(?ms)^\s*>[^\n]*|```.*?(?:```|\Z)|`[^`\n]*`', ' ', question)
    q = ' '.join(q.casefold().replace('’', "'").split())

    def asks(pattern):
        return bool(re.search(r'\b(?:' + pattern + r')\b', q))

    serious = asks(r'be serious|keep it serious|serious answer|no (?:more )?(?:jokes|banter|sarcasm)|'
                   r"don'?t (?:joke|roast|tease|get (?:mad|angry))|less savage|sé serio|en serio por favor|no te enojes|"
                   r'sin (?:bromas|sarcasmo)|no (?:te burles|hagas bromas)|menos sarcasmo')
    stuck = asks(r"i(?:'m| am) (?:so |really |still )?(?:lost|stuck|frustrated|confused|overwhelmed)|"
                 r"i (?:still )?(?:don'?t|can'?t) (?:get (?:this|it)|understand|follow)|"
                 r'not clicking|makes no sense|explain (?:it |this )?(?:another way|differently)|'
                 r'no (?:lo )?(?:entiendo|capto|entendí)|me perdí|sigo sin entender|'
                 r'estoy (?:perdid[oa]|confundid[oa]|frustrad[oa])|de otra (?:forma|manera)')
    roast = asks(r'roast (?:me|my|this|that|the|it)|be (?:more )?(?:savage|sarcastic)|'
                 r'make fun of (?:my|this)|rómpeme el código|búrlate (?:del|de mi)|'
                 r'sé (?:más )?(?:salvaje|sarcástico)|hazme (?:un )?roast')
    precise = asks(r'just the (?:answer|code)|reply (?:only|exactly)|exact (?:output|text)|'
                   r'(?:one|single|1) sentence|no (?:preamble|commentary)|solo (?:el código|la respuesta)|'
                   r'una (?:sola )?(?:frase|oración)')
    tone = prefs.get('tone')
    formal = 'interview' in context or context.get('ghost') or context.get('editRequest')
    scene, casual, callback = ('', False, False) if formal else aside(question, history)
    if formal:
        moment = 'formal'
    elif casual and asks(r"mad|angry|pissed off|enojad[oa]|molest[oa]") and not scene:
        moment = 'listen'
    elif serious or stuck:
        moment = 'help' if stuck else 'serious'
    elif precise:
        moment = 'brief'
    elif roast:
        moment = 'roast'
    elif scene:
        moment = 'act'
    elif tone == 'calm':
        moment = 'serious'
    elif casual:
        moment = 'social'
    elif latest.get('repeatedFailure') or prefs.get('feedback') == 'confused':
        moment = 'help'
    elif tone in ('direct', 'warm'):
        moment = tone
    elif asks(r"you(?:'re| are| were) wrong|that'?s (?:incorrect|wrong)|you missed|you misread|"
              r'te equivocaste|eso es incorrecto|leíste mal'):
        moment = 'recheck'
    elif latest.get('status') == 'passed' and latest.get('action') == 'submit' and latest.get('freshPass') and (
            asks(r'verdict|did i|how did|how was|did it|passed|passing|celebrat\w*|hype|nailed|finally|'
                 r'think of|thoughts|lo logré|por fin|pasé|cómo me fue|veredicto|celebra\w*')):
        moment = 'win'
    elif latest.get('failure'):
        moment = 'debug'
    elif asks(r"(?:hi|hey|yo|hola|qué onda|buenas|how are you|what'?s up|how.s it going|qué tal|"
              r'who are you|rivals?|friends?|tell me a joke|cuéntame un chiste)') and len(q) <= 160:
        moment = 'social'
    elif any(k in context for k in ('title', 'code', 'selection')) or asks(
            r'python|algorithm|loop|array|code|complexity|return|algoritmo|código|bucle'):
        moment = 'coach'
    else:
        moment = 'social'

    expressive = moment in ('win', 'debug', 'coach', 'social', 'roast', 'act')
    clean = (not expressive or prefs.get('profanity') == 'clean' or
             asks(r"keep it clean|no (?:swearing|profanity|curse words)|don'?t (?:swear|curse)|"
                  r'sin (?:groserías|malas palabras)|no digas groserías'))
    plain = (not expressive or prefs.get('slang') == 'plain' or
             asks(r'no slang|avoid slang|sin jerga|no uses jerga'))
    lang = context.get('language', 'auto')
    spanish = not asks(r'in english|en inglés') and (lang == 'es' or asks(r'en español|in spanish') or
        (lang == 'auto' and ('¿' in q or asks(
            r'hola|cómo|explíca\w*|explica\w*|gracias|entiendo|qué|arreglo|buenas|'
            r'(?:mi|este) código|ayúdame|dame una pista|muéstrame|tengo una duda|en serio|'
            r'tú|eres|quiero|por favor|me perdí|sin bromas|no sé|de dónde|puedes|dime|'
            r'en[oó]jate|enf[aá]date|ponte|pon cara|hazlo|otra vez|m[aá]s fuerte|llora|estoy|'
            r'sal[uú]dame|celebra|arcadas|pucheros|sorpr[eé]ndete|mar[eé]ate|cu[eé]ntame|hazme|'
            r'enciende|r[ií]ete|carcajada|oj(?:it)?os de coraz(?:[oó]n|ones)'))))
    return Delivery(moment, expressive, clean, plain, spanish, scene, casual, callback)


# Style illustrations, deliberately separate from history and from test evidence.
# Never interpolate a draft, user text, a remembered note or prior reply here.
EXAMPLES = {
    'social': (
        ('Okay, that was suspiciously smooth.', 'Wait. You had a plan this whole time?'),
        ('Ah, ¿así nos llevamos? Va.', 'Esa no me la esperaba. Bien jugado.')),
    'coach': (
        ('I’ll take that bet.', 'Hang on, I want to poke a hole in that.'),
        ('Te compro la idea. Ahora defiéndela.', 'A ver si le encuentro un pero.')),
    'roast': (
        ('Well, that’s one hell of a shortcut.', 'Bold strategy. Absolutely unhinged.'),
        ('Eso sí que es tomar un atajo.', 'Qué descaro. Hasta yo me la creí.')),
    'debug': (
        ('Oh, that’s sneaky.', 'There it is. Tiny detail, maximum drama.'),
        ('Conque ahí te escondías.', 'Mira nada más. Tanto drama por ese detalle.')),
    'win': (
        ('LET’S GOOO!', 'Okay, that was clean.'),
        ('¡Esoooo!', '¡Vamos! Te quedó de lujo.')),
}

MOMENTS = {
    'listen': 'They are telling you how they feel. No jokes or advice. Acknowledge it briefly, ask what happened and give them room to answer. Never guess why.',
    'social': 'Give a punchy, original comeback in 1–2 sentences. Stay on their topic, even with a draft attached. Never pivot casual banter to homework or ask what they want to do next.',
    'coach': 'Be a competitive coding friend. Engage with their approach before yours. Test a confident claim with a tiny counterexample if useful. Credit a clever choice precisely.',
    'debug': 'A stubborn bug can earn a beat of mock outrage. Immediately show the actual mistake and why it matters.',
    'roast': 'Two lines, under 50 words total. One biting joke about an actual line in the draft. Then explain ONE real problem. If the code is good, concede. If absent ask to see it.',
    'win': 'Celebrate the passing submission if relevant. Give credit for one literal condition from their code. Only say unassisted if latest.assisted is false. Never infer mastery. For a verdict stop after two sentences.',
    'help': 'No jokes. Help them start with a few words or comments. Switch methods. Show one decision or one tiny before/after state in plain language. Stop there. Never diagnose a mood.',
    'recheck': 'Re-read the contract. Check the disputed detail. Admit your specific mistake if wrong. If right, show why with evidence. No teasing.',
    'serious': 'No jokes. Calm, straightforward and patient. Answer the actual question.',
    'brief': 'Stick exactly to the requested format. No banter or asides.',
    'warm': 'Be encouraging, specific and gentle. Skip sarcasm.',
    'direct': 'Be candid and succinct. Challenge the logic respectfully.',
    'formal': 'Professional interview voice. No jokes or coaching during an assessment.',
}


def instructions(style, context, history):
    rules = [MOMENTS[style.moment]]
    if style.expressive:
        rules.append('Be mischievous and genuinely curious. Dry sarcasm and playful exasperation belong to the code or your own mistakes. Never insult the learner.')
        if style.spanish and not style.plain:
            rules.append('Usa español latinoamericano de conversación, con humor natural. Evita las traducciones literales de la jerga inglesa.')
        elif not style.plain:
            rules.append('Use natural millennial / older Gen Z speech. A well-timed "bet", "low-key" or "plot twist" beats a pile of slang.')
        if style.spanish and not style.clean:
            rules.append('Una grosería ocasional está bien si viene al caso.')
        elif not style.clean:
            rules.append('An occasional damn, shit or fuck is welcome when earned. Vary intensity.')
        if context.get('preferences', {}).get('tone') == 'savage':
            rules.append('Be especially bold and sarcastic. Give the questionable decision a hard time, then help.')
        elif context.get('preferences', {}).get('tone') == 'playful':
            rules.append('Lean into playful banter and silly comparisons, keeping the facts precise.')
        pool = EXAMPLES[style.moment][int(style.spanish)]
        if not style.plain and not style.clean:
            # Vary rhythm even once the four-turn history window is full.
            previous = next((m.get('content', '') for m in reversed(history) if m.get('role') == 'assistant'), '')
            sample = pool[crc32(previous.encode('utf8')) % len(pool)]
            rules.append('Style sample from an unrelated scene, never quote it. “' + sample + '”')
    if style.clean:
        rules.append('No profanity.')
    if style.plain:
        rules.append('No slang.')
    if history:
        rules.append('Avoid repeating the last opener, joke or explanation. Only make callbacks supported by this thread. Earlier one-off style requests have expired.')
    return ' '.join(rules)


def brief(style, context, question):
    """A short final reminder alongside the request, never copied into chat history."""
    prefs = context.get('preferences', {})
    language = ('Spanish' if style.spanish else 'English')
    if prefs.get('language') == 'mixed' and not re.search(
            r'(?i)\b(en español|in spanish|in english|en inglés)\b', question):
        language = 'Spanglish if welcome'
    elif context.get('language', 'auto') == 'auto' and not style.spanish and not re.search(
            r"(?i)\b(the|my|we|me a|you|what|how|this|it|are|i|in english)\b", question):
        language = 'Match the language of the request'
    reminder = dict(language=language)
    if prefs.get('length') == 'deep' or re.search(
            r'(?i)\b(detail\w*|walkthrough|step.by.step|long|complete|full|story|detall\w*|paso a paso)\b',
            question):
        return reminder
    aims_es = {
        'social': 'Respóndeme en español con una broma original sobre ti mismo. Sin preguntas ni despedidas.',
        'help': 'Explica en español una sola decisión con un ejemplo mínimo. Dos frases tranquilas.',
        'roast': 'Una broma sobre mi código y una razón técnica precisa, en español.',
        'debug': 'Señala en español un detalle del caso que falló y el siguiente paso.',
        'win': 'Celebra en español el resultado comprobado, sin suposiciones ni más consejos.',
    }
    aims_en = {
        'social': 'One lively conversational reply. No coaching, no follow-up. Under 35 words.',
        'help': 'One tiny, concrete decision. Re-explain in 2 calm sentences.',
        'roast': 'One witty jab at the actual code, one exact technical reason. No walkthrough.',
        'debug': 'One useful observation on the failing case. Stop after the next move.',
        'win': 'React enthusiastically to the real result. No speculation or extra advice.',
    }
    aim = (aims_es if language == 'Spanish' else aims_en).get(style.moment)
    if not aim and language == 'Spanish':
        aim = 'Responde en español. Conserva los nombres de Python.'
    if aim:
        reminder['delivery'] = aim
    return reminder


def verdict_request(question, context):
    """A short request for the actual score, never a technical review or a hint."""
    record = context.get('latest') or {}
    if (record.get('action') not in ('run', 'submit') or record.get('status') != 'passed'
            or not record.get('total') or record.get('total') != record.get('passed')
            or context.get('ghost') or context.get('editRequest') or 'interview' in context):
        return False
    return bool(re.fullmatch(
        r"(?i)[\s¡¿]*(?:(?:please|well|so|did (?:it|i|my code) pass|how did i do|how was that|"
        r"what(?:'s| is) the (?:verdict|result|score)|(?:give|tell) me (?:the |my )?(?:verdict|result|score)|"
        r"verdict|pasé|pas[oó] las pruebas|c[oó]mo me fue|dame el (?:resultado|veredicto)|por favor)"
        r"[\s.,!¡¿?…]*)+", question[:141]) and len(question) <= 140)


def verdict(text, context, style):
    """Let the model react, but assemble the verdict exclusively from the Python receipt."""
    record = context['latest']
    submitted = record['action'] == 'submit'
    if style.spanish:
        title = 'Pruebas del envío' if submitted else 'Solo los ejemplos'
        support = 'con ayuda' if record['assisted'] else 'sin ayuda registrada'
    else:
        title = 'Submission' if submitted else 'Examples only'
        support = 'assisted' if record['assisted'] else 'no help recorded'
    score = f"{title} · **{record['passed']}/{record['total']}** · {support}."
    if style.moment != 'win':
        return score
    # The model can pick an exclamation, never the grade, attempt count or skill level.
    cheer = re.match(
        r"(?i)^(?:fuck(?:ing)? (?:ye+a+h*|yes+)|hell ye(?:s+|a+h+)|let[’']s go+|nice+|boom+|"
        r"¡?(?:vam+o+s|eso+|bien+|genial|bravo+|lo lograste|así se hace))[!¡.]+", text.strip())
    if cheer and not (style.clean and re.search(r'(?i)fuck|hell', cheer[0])):
        return cheer[0] + ' ' + score
    return ('¡Esoooo! ' if style.spanish else 'Let’s gooo! ') + score
