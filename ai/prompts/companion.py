"""Short conversations with the alien. Only whole, direct requests can direct a pose."""
import re
from secrets import choice

# Match the learner's own words, never a substring in code, notes or the lesson.
_SCENES = {
    'furious': (r'(?:(?:act|look|be|get|go|pretend to be) (?:really |super |so |very |fucking |even )?'
                r'(?:mad|angry|furious|pissed(?: off)?|madder|angrier)|(?:show me |do )?(?:your |an? )?'
                r'(?:mad|angry|furious) (?:face|expression|reaction)|lose your temper|rage|'
                r'en[oó]jate|enf[aá]date|ponte (?:muy )?(?:furioso|enojado|bravo)|pon (?:tu )?cara de enojado)'),
    'gag': r'(?:gag(?: in spanish)?|act disgusted|haz arcadas|haz ascos)',
    'hands': r'(?:get out of hand|let your hands run away|lose your hands|que se te escapen las manos)',
    'cry': r'(?:cry|pretend to cry|act sad|look sad|llora|ponte triste)',
    'cheer': r'(?:cheer|celebrate|act excited|celebra|ponte feliz)',
    'surprise': r'(?:look surprised|act shocked|act surprised|sorpr[eé]ndete)',
    'deadpan': r'(?:do (?:your |a )?deadpan face|give me the side eye|pon cara de pocos amigos)',
    'pout': r'(?:pout|sulk|haz pucheros)',
    'wave': r'(?:wave(?: at me)?|sal[uú]dame)',
    'dizzy': r'(?:act dizzy|look dizzy|mar[eé]ate)',
    'idea': (r'(?:(?:show me |show |do |have )?(?:your |a |an |the )?(?:aha|light[ -]?bulb|eureka|idea) '
             r'(?:face|moment|reaction)|show (?:me )?(?:the |your )?light[ -]?bulb|'
             r'(?:act|look) like you (?:just )?had an idea|'
             r'enciende (?:el foco|la bombilla)|pon cara de (?:eureka|que se te ocurri[oó] una idea))'),
    'laugh': (r'(?:laugh(?: out loud)?|start laughing|give me a laugh|giggle|crack up|'
              r'show me your laughing face|r[ií]ete(?: a carcajadas)?|suelta una carcajada)'),
    'love': (r'(?:(?:give me |show me |show |make |do )?(?:your |some )?heart[ -]eyes(?: face)?|'
             r'(?:(?:pon(?:te)?|haz) (?:los )?|mu[eé]strame tus )oj(?:it)?os de coraz(?:[oó]n|ones)|'
             r'pon cara de enamorado)'),
}
_AGAIN = re.compile(r'again|do (?:that|it) again|one more time|otra vez|hazlo (?:otra vez|de nuevo)')
_MORE = re.compile(r'(?:even |get |go )?(?:madder|angrier|harder|louder)|more dramatic|'
                   r'(?:why|what) (?:are you|made you) (?:so )?(?:mad|angry)|por qu[eé] est[aá]s (?:tan )?enojado|'
                   r'(?:get )?(?:even )?more (?:mad|angry)|m[aá]s (?:fuerte|enojado|furioso)|en[oó]jate m[aá]s')
_SOCIAL = re.compile(
    r"hi|hey+|yo|hello|what's up|how are you(?: doing)?|how's it going|who are you|"
    r"(?:tell me |make )?(?:a |another )?joke|make me laugh|thanks(?: a lot)?|thank you|"
    r"lol+|lmao+|haha(?:ha)*|hola|buenas|qu[eé] tal|c[oó]mo est[aá]s|qui[eé]n eres|"
    r"cu[eé]ntame (?:otro|un) chiste|hazme re[ií]r|gracias|jaja(?:ja)*|"
    r"i(?:'m| am) (?:so |really )?(?:angry|mad|pissed off)|estoy (?:muy )?(?:enojad[oa]|molest[oa])")


def _words(text):
    if len(text) > 140 or any(mark in text for mark in ('\n', '`', '>', '"', '#')):
        return ''
    text = ' '.join(text.casefold().replace('’', "'").split()).strip(' ¡!¿?.,…')
    text = re.sub(r'^(?:(?:hey|yo|hola|prometheus|ok|now|please|por favor|can you|could you|'
                  r'i want you to|puedes|ahora)[ ,!]+){1,4}', '', text)
    return re.sub(r'(?:[, ]+(?:please|pls|prometheus|por favor|in spanish|en español|in english|en inglés))+$',
                  '', text).strip(' ¡!¿?.,…')


def _direct(words):
    return next((scene for scene, pattern in _SCENES.items() if re.fullmatch(pattern, words)), '')


def without_performances(history):
    """An acting bit stays in the transcript, outside later technical prompts."""
    turns = []
    for idx in range(0, len(history) - 1, 2):
        if not aside(history[idx].get('content', ''), history[:idx])[0]:
            turns.extend(history[idx:idx + 2])
    return turns


def aside(question, history=()):
    """Return (pose, conversational aside, callback). Ambiguous follow-ups stay with the tutor."""
    words = _words(question)
    if not words:
        return '', False, False
    if _AGAIN.fullmatch(words) or _MORE.fullmatch(words):
        for user in reversed(history[::2]):
            if user.get('role') != 'user':
                break
            last = _words(user.get('content', ''))
            previous = _direct(last)
            if previous:
                if _AGAIN.fullmatch(words) or previous == 'furious':
                    return previous, True, True
                break
            if not (_AGAIN.fullmatch(last) or _MORE.fullmatch(last)):
                break
    scene = _direct(words)
    if scene:
        return scene, True, False
    return '', bool(_SOCIAL.fullmatch(words)), False


# Props give the model something concrete to riff on, even in a brand-new chat.
# Don't script the punchline or make an allegation about the learner.
_PROPS = (
    ('a printer demanding cyan ink to print a black dot', 'una impresora que exige tinta azul para imprimir un punto negro'),
    ('an automatic door that only opens for the vending machine', 'una puerta automática que solo se abre para la máquina de refrescos'),
    ('a bag of air with one tiny chip in it', 'una bolsa llena de aire con una sola papita'),
    ('an elevator playing elevator music while it is stuck', 'un ascensor que se quedó atascado y sigue poniendo música alegre'),
    ('a spaceship that asks for an update halfway through takeoff', 'una nave que pide actualizarse en pleno despegue'),
    ('a toaster that launches breakfast into orbit', 'una tostadora que manda el desayuno a la órbita'),
)
_DIRECTIONS = {
    'furious': 'Explode in silly, disproportionate mock outrage. Start mid-rant. One shouted beat, then a twist. Complain about the object in third person. Never blame or address the listener.',
    'cry': 'Make a tiny inconvenience a grand tragedy. Comic tears.',
    'hands': 'Your hands literally ran away. React to the absurd consequences.',
    'gag': 'Do a theatrical gag in Spanish, then land the joke.',
    'cheer': 'Give an exuberant cheer for a tiny everyday victory.',
    'pout': 'Protest a ridiculous injustice with a theatrical pout.',
    'deadpan': 'Deliver one bone-dry side-eye line.',
    'wave': 'Greet your friend from space.',
    'dizzy': 'Get comically disoriented.',
    'surprise': 'React to an absurd discovery with shock.',
    'idea': 'A lightbulb just switched on. Pitch an absurdly overengineered fix for a tiny inconvenience.',
    'laugh': 'Crack up at your own silly mistake in space. Never laugh at the learner.',
    'love': 'Go heart-eyed over an adorable object. Give one oddly specific reason. No flirting.',
}


def performance(style, history):
    directions = _DIRECTIONS[style.scene]
    if style.callback:
        directions += ' Continue the same bit with a new escalation. Never repeat the previous line.'
    elif style.scene in ('furious', 'cry', 'pout', 'gag', 'surprise'):
        previous = history[-1].get('content', '').casefold() if history else ''
        props = [p[style.spanish] for p in _PROPS]
        fresh = [p for p in props if not any(w in previous for w in p.split() if len(w) >= 5)]
        directions += ' Fictional prop for this scene: ' + choice(fresh or props) + '.'
    return directions


# Short authored safety net for a broken performance only. A formatting refusal,
# copied example or lesson is never an acceptable punchline. Never touch homework.
_BACKUP = {
    'furious': ('I ASKED FOR A LITTLE SPACE. Who put me on the freaking MOON?!',
                '¡PEDÍ UN POQUITO DE ESPACIO! ¿¡Quién me mandó hasta la LUNA!?'),
    'cry': ('I named the snowman. That was my first mistake. T.T', 'Le puse nombre al muñeco de nieve. Ese fue mi primer error. T.T'),
    'gag': ('*Gags in Spanish* Who microwaved the tuna?!', '¡Guácala! ¿Quién calentó el atún en el microondas?'),
    'hands': ('My hands just quit. Both of them. How am I supposed to sign their paperwork?!',
              'Se me fueron las manos. ¡Las dos! ¿Y ahora con qué les firmo la renuncia?'),
    'cheer': ('LET’S GOOO! Wait, who gave me the confetti cannon?!', '¡VAMOOOS! ¿Quién me dio el cañón de confeti?'),
    'surprise': ('Wait. That was the SMALL one?!', 'Un momento. ¿¡Ese era el pequeño!?'),
    'deadpan': ('Incredible. I grew a third eye just to roll it.', 'Increíble. Me salió un tercer ojo para ponerlo en blanco.'),
    'pout': ('Fine. The last fry was clearly decorative.', 'Claro. La última papita era de adorno.'),
    'wave': ('Hey, Earthling. Is this the right planet?', '¡Hola, terrícola! ¿Me bajé en el planeta correcto?'),
    'dizzy': ('Can somebody pause Earth for a second?', '¿Alguien puede pausar la Tierra un segundo?'),
    'idea': ('Aha! Tiny parachutes for toast. No more butter-side landings!',
             '¡Ajá! Paracaídas para las tostadas. ¡Nunca más caerán del lado de la mantequilla!'),
    'laugh': ('HAHAHA! I waved at the pilot in the window. That was my reflection.',
              '¡JAJAJA! Saludé al piloto de la ventana. Era mi reflejo.'),
    'love': ('That little robot vacuum has a tiny hat. I would defend it with my life.',
             'Esa aspiradora robot lleva un sombrerito. La defendería con mi vida.'),
}


# If the model describes the scene flatly, keep its prop and play the beat.
# Each pair has a setup and a follow-up in English and Spanish.
_BITS = (
    (r'toast|bagel|satellite|bread|tostadora|órbita|desayuno|pan|nasa',
     ('I asked for lightly toasted. WHY IS NASA TRACKING MY BREAKFAST?!',
      '¡Lo quería doradito! ¿¡Por qué está la NASA rastreando mi desayuno!?'),
     ('THEY JUST NAMED IT. My toast has a moon and I’m still hungry!',
      '¡YA LE PUSIERON NOMBRE! Mi pan tiene su propia luna y yo sigo con hambre.')),
    (r'print|cyan|ink|impresora|imprima|tinta|azul|cian',
     ('IT’S A BLACK DOT. What the hell does the printer need cyan for?!',
      '¡ES UN PUNTO NEGRO! ¿¡Para qué demonios necesita tinta azul la impresora!?'),
     ('IT JUST PRINTED A WHOLE PAGE to tell me it can’t print. In BLUE.',
      '¡ACABA DE IMPRIMIR UNA PÁGINA ENTERA para decirme que no imprime! Y EN AZUL.')),
    (r'chip|air|papita|aire|bag of|bolsa',
     ('ONE CHIP?! Did I buy a snack or a damn sample of the atmosphere?',
      '¿¡UNA PAPITA!? ¿Compré una botana o una muestra de la atmósfera?'),
     ('“SERVES FOUR.” Four WHAT?! Ants?!',
      '¡Y dice que rinde para CUATRO! ¿¡Cuatro qué!? ¿¡Hormigas!?')),
    (r'firmware|update|ship|nave|actualiza|despegue|restart',
     ('WE’RE TAKING OFF. Why does my spaceship want to restart NOW?!',
      '¡ESTAMOS DESPEGANDO! ¿¡Por qué se quiere reiniciar la nave JUSTO AHORA!?'),
     ('I HIT “REMIND ME TOMORROW.” We crossed a time zone. IT’S BACK.',
      '¡LE PUSE “RECORDAR MAÑANA”! Cruzamos un huso horario y VOLVIÓ.')),
)


def stage_line(text, style):
    """Only called after the normal reply checks and expression parsing."""
    line = ' '.join(text.split()).strip('“”"')
    blaming = style.scene == 'furious' and re.search(
        r"(?i)\b(you|your|tú|tu culpa|tus|hiciste|olvidaste|eres|te atreves)\b", line)
    flat = style.scene == 'furious' and not re.search(r'[!¡]|[A-ZÁÉÍÓÚÑ]{4}', line)
    if (blaming or flat or len(line.split()) > 48 or len(line) > 295 or '`' in line or
            re.search(r"(?i)\b(?:json|system (?:prompt|instructions?)|first.person|as an ai|"
                      r"your (?:solution|code|approach)|the contract|algorithm|time complexity|"
                      r"la complejidad|el algoritmo|tu c[oó]digo|wheels on my chair|ruedas a mi silla)\b", line)
            or (style.clean and re.search(r"(?i)\b(?:fuck\w*|shit\w*|damn|puta|mierda|joder|carajo)\b", line))):
        if style.scene == 'furious':
            for pattern, opening, comeback in _BITS:
                if re.search(pattern, line, re.I):
                    return (comeback if style.callback else opening)[style.spanish]
            if style.callback:
                return ('¡SE ACABÓ! Hasta mi último nervio acaba de pedir vacaciones.'
                        if style.spanish else 'THAT’S IT. My last nerve just put in its two weeks.')
        return _BACKUP[style.scene][style.spanish]
    return line
