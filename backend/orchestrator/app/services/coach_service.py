"""Accionables por atleta y chat sobre la carrera.

Tres ideas, las mismas del relato (ver `narration_service.py`):

1. El modelo no ve series de datos: ve una hoja de hechos ya resumida (`build_facts`) más
   un resumen del pronóstico. Es la única fuente de verdad.
2. La respuesta se pide con `tool_choice` obligado, así que siempre tiene la forma esperada.
3. Se valida antes de mostrarla: ids que existen y cifras que están en los hechos. Si algo
   no calza, se reintenta una vez; si vuelve a fallar, salen reglas deterministas sobre las
   mismas cifras. La sección nunca queda vacía ni gasta una llamada de más.
"""

import asyncio
import hashlib
import json
import re

from anthropic import AsyncAnthropic

from app.clients.storage import Storage
from app.core.config import settings
from app.core.domain_errors import ExternalServiceError, ValidationDomainError
from app.core.logger import logger
from app.cv.race_facts import allowed_numbers, build_facts
from app.schemas.coach import (
    CoachAction,
    CoachAthlete,
    CoachChatRequest,
    CoachChatResponse,
    CoachPlanRequest,
    CoachPlanResponse,
)

LLM_TIMEOUT_S = 30.0
PROMPT_VERSION = 1
MAX_ACTIONS = 3
# Un chat largo no se lee sobre el video: se pide una respuesta de comentarista, no un ensayo.
MAX_ANSWER_CHARS = 900

DIGITS = re.compile(r"\d+(?:[.,]\d+)?")

PLAN_SYSTEM = """\
Eres entrenador de medio fondo y fondo, chileno, con años de pista. Trabajas con lo que un \
sistema de visión por computador midió de un clip de carrera: posición en la pista, calle, \
velocidad y metros extra por ir por fuera. Tu trabajo es decirle a cada atleta QUÉ HACER.

Recibes un JSON con HECHOS. Es la ÚNICA fuente de verdad: no puedes agregar cifras, nombres \
ni resultados que no estén ahí.

CÓMO SE ESCRIBE UNA ACCIÓN
- En imperativo y ejecutable: "Entrar a la cuerda antes de la curva 1", "Lanzar el cambio \
30 m antes de la salida de la curva", "No abrirse a la calle 3 en la recta opuesta".
- Cada acción se sostiene en una cifra de HECHOS y esa cifra va en `evidence`, tal cual \
(por ejemplo "+2,4 m" o "perdió 2 puestos").
- Explica el costo o la ganancia en la misma frase: metros, puestos o velocidad. Nada de \
consejos genéricos tipo "entrenar más" o "mejorar la técnica".
- Máximo 3 acciones por atleta, ordenadas de la más urgente a la menos.
- `headline` es el diagnóstico en una frase: dónde está y qué lo está frenando.

REGLAS DURAS
1. Nombra a los atletas solo como "#" + su id. No inventes nombres, clubes ni dorsales.
2. Todo número que escribas debe estar en HECHOS. Prohibido estimar, redondear o convertir.
   Las velocidades vienen en km/h: úsalas en km/h.
3. `rank` ordena solo al grupo medido en el clip; nunca digas que alguien gana o pierde la \
carrera. Si hablas de puestos, di "del grupo medido".
4. Si HECHOS no trae `athletes`, no inventes atletas: devuelve la lista vacía.
5. `extra_m` nulo significa que no pierde metros apreciables: no hables de metros extra.
6. Si HECHOS trae `tactics`, puedes usar `p_win`, `eta_p50_s` y las oportunidades de \
`attacks` (acción attack/wait/hold) como apoyo, aclarando que es un pronóstico del modelo.
7. Español de Chile, directo, sin muletillas ni signos de exclamación.

Devuelve el plan con la herramienta `plan`.
"""

CHAT_SYSTEM = """\
Eres el entrenador que acompaña esta pantalla. Respondes preguntas sobre la carrera que un \
sistema de visión por computador ya midió, usando SOLO el JSON de HECHOS que recibes.

- Responde en menos de 120 palabras, en español de Chile, directo y con la cifra a mano.
- Nombra a los atletas como "#" + su id.
- Todo número que menciones debe estar en HECHOS: nada de estimaciones ni conversiones.
- Puedes recomendar qué hacer (por dentro, cuándo atacar, a quién seguir) apoyándote en las \
cifras; no puedes afirmar quién gana ni inventar tiempos finales.
- Si la pregunta pide algo que los hechos no miden, dilo en una frase y ofrece lo que sí \
se puede responder.
- Nada de relleno: ni "claro", ni "por supuesto", ni "como puedes ver".

Devuelve la respuesta con la herramienta `respuesta`.
"""

PLAN_SCHEMA = {
    "type": "object",
    "properties": {
        "athletes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "headline": {"type": "string"},
                    "actions": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "title": {"type": "string"},
                                "detail": {"type": "string"},
                                "evidence": {"type": "string"},
                                "urgency": {"type": "string", "enum": ["alta", "media", "baja"]},
                            },
                            "required": ["title", "detail", "urgency"],
                        },
                    },
                },
                "required": ["id", "headline", "actions"],
            },
        }
    },
    "required": ["athletes"],
}

CHAT_SCHEMA = {
    "type": "object",
    "properties": {"answer": {"type": "string"}},
    "required": ["answer"],
}

DISCLAIMER = (
    "Las acciones salen de posición y velocidad estimadas desde el video; el puesto es dentro "
    "del grupo medido, no de la carrera completa."
)


def _n(value: float, digits: int = 1) -> str:
    """Número a la chilena: coma decimal."""
    return f"{value:.{digits}f}".replace(".", ",")


def _pct(value: float) -> str:
    return f"{round(value * 100)}"


def _tactics_digest(request: CoachPlanRequest | CoachChatRequest) -> dict | None:
    """El último pronóstico, aplanado: lo único del modelo que las acciones pueden citar."""
    tactics = request.tactics
    if tactics is None or not tactics.steps:
        return None
    last = tactics.steps[-1]
    return {
        "winner_s": [round(v, 1) for v in last.winner] if last.winner else None,
        "athletes": [
            {
                "id": a.id,
                "p_win_pct": round(a.p_win * 100),
                "p_podium_pct": round(a.p_podium * 100),
                "eta_p50_s": round(a.eta[1], 1),
            }
            for a in last.athletes[:8]
        ],
        "attacks": [
            {
                "id": a.id,
                "rival": a.rival,
                "action": a.action,
                "at_m": round(a.at_m),
                "zone": a.zone,
                "p_attack_pct": round(a.p_attack * 100),
                "draft_m": round(a.draft_m, 1),
                "extra_m": round(a.extra_m, 1),
            }
            for a in last.attacks[:4]
        ],
        "note": (
            "Pronóstico de un modelo sobre lo medido, no un resultado: sirve para decidir "
            "cuándo atacar, nunca para afirmar quién gana."
        ),
    }


def _facts(request: CoachPlanRequest | CoachChatRequest) -> tuple[dict, dict[int, dict]]:
    facts = build_facts(request.tracks, request.zones, request.athletes)
    digest = _tactics_digest(request)
    if digest is not None:
        facts["tactics"] = digest
    runners = {r["id"]: r for r in facts.get("athletes", {}).get("runners", [])}
    return facts, runners


def _targets(request: CoachPlanRequest, runners: dict[int, dict]) -> list[dict]:
    if request.focus_id is not None:
        focus = runners.get(request.focus_id)
        return [focus] if focus else []

    # Primero quien más pierde por fuera y quien más cambia de puesto: ahí hay algo que decir.
    def interest(runner: dict) -> tuple[float, float, float]:
        return (
            runner["extra_m"] or 0.0,
            abs(runner["rank_end"] - runner["rank_start"]),
            runner["avg_kmh"],
        )

    return sorted(runners.values(), key=interest, reverse=True)[: request.max_athletes]


def _numbers_in(*texts: str | None) -> set[float]:
    """Cifras escritas en un texto. Se comparan todas contra las de los hechos."""
    found: set[float] = set()
    for text in texts:
        if not text:
            continue
        found.update(round(float(raw.replace(",", ".")), 1) for raw in DIGITS.findall(text))
    return found


def _allowed_numbers(facts: dict) -> set[float]:
    """Cifras que se pueden decir.

    Acepta también la versión redondeada de una cifra medida: decir "24 km/h" cuando la
    medición dice 24,1 es redactar, no inventar. Una cifra que no exista en los hechos
    (por ejemplo 99) sigue quedando fuera.
    """
    strict = allowed_numbers(facts)
    return strict | {float(round(value)) for value in strict}


class CoachService:
    def __init__(self, storage: Storage) -> None:
        self._storage = storage

    # ------------------------------------------------------------------ plan

    async def plan(self, request: CoachPlanRequest) -> CoachPlanResponse:
        facts, runners = _facts(request)
        if not runners:
            raise ValidationDomainError(
                "Sin atletas medidos no hay accionables: corre el módulo de atletas "
                "(POST /api/athletes/) sobre un plano donde se vean los carriles."
            )
        targets = _targets(request, runners)
        if not targets:
            raise ValidationDomainError("El atleta elegido no está entre los medidos")

        ids = [t["id"] for t in targets]
        key = self._key(facts, ids)
        stored = await self._storage.get(f"coach/plan/{key}.json")
        if stored is not None:
            payload = json.loads(stored)
            return CoachPlanResponse(cached=True, **payload)

        athletes, source = await self._build_plan(facts, targets)
        payload = {
            "source": source,
            "disclaimer": DISCLAIMER,
            "athletes": [a.model_dump() for a in athletes],
        }
        await self._storage.put(
            f"coach/plan/{key}.json", json.dumps(payload).encode(), "application/json"
        )
        return CoachPlanResponse(cached=False, **payload)

    async def _build_plan(self, facts: dict, targets: list[dict]) -> tuple[list[CoachAthlete], str]:
        if settings.anthropic_api_key:
            feedback: str | None = None
            for attempt in (1, 2):
                try:
                    athletes = await self._ask_plan(facts, targets, feedback)
                except Exception as exc:  # noqa: BLE001 - cualquier fallo cae a las reglas
                    logger.warning("Accionables: Claude falló (%s)", exc)
                    break
                problem = self._validate(facts, targets, athletes)
                if problem is None:
                    logger.info("Accionables: plan de Claude en el intento %d", attempt)
                    return athletes, "llm"
                logger.warning(
                    "Accionables: plan descartado en el intento %d: %s", attempt, problem
                )
                feedback = f"{problem}\nTu intento anterior fue:\n{_as_text(athletes)}"
        return _template_plan(facts, targets), "template"

    async def _ask_plan(
        self, facts: dict, targets: list[dict], feedback: str | None = None
    ) -> list[CoachAthlete]:
        user = (
            f"HECHOS:\n{json.dumps(facts, ensure_ascii=False)}\n\n"
            f"Atletas a detallar (en este orden): {', '.join('#' + str(t['id']) for t in targets)}\n"
            "Lee `athletes.runners[]` para cada uno: puesto al entrar y salir (rank_start/"
            "rank_end, dentro del grupo medido), velocidad media y máxima (avg_kmh/max_kmh), "
            "calle (lane, 1 = la de adentro) y metros extra por ir por fuera (extra_m).\n"
            "Usa `athletes.passes` para saber si adelantó o lo adelantaron, y `athletes.field` "
            "para el ritmo del grupo.\n"
        )
        if feedback:
            user += f"\nCORRIGE ESTO DEL INTENTO ANTERIOR:\n{feedback}\n"
        user += "Entrega el plan con la herramienta `plan`."

        data = await self._call(PLAN_SYSTEM, user, "plan", PLAN_SCHEMA, max_tokens=1800)
        out: list[CoachAthlete] = []
        for raw in data.get("athletes") or []:
            actions = [
                CoachAction(
                    title=str(a["title"]).strip(),
                    detail=str(a["detail"]).strip(),
                    evidence=(str(a["evidence"]).strip() if a.get("evidence") else None),
                    urgency=a.get("urgency")
                    if a.get("urgency") in {"alta", "media", "baja"}
                    else "media",
                )
                for a in (raw.get("actions") or [])[:MAX_ACTIONS]
            ]
            if actions:
                out.append(
                    CoachAthlete(
                        id=int(raw["id"]),
                        headline=str(raw["headline"]).strip(),
                        actions=actions,
                    )
                )
        return out

    def _validate(
        self, facts: dict, targets: list[dict], athletes: list[CoachAthlete]
    ) -> str | None:
        """Qué está mal en el plan. `None` si se puede mostrar tal cual."""
        if not athletes:
            return "El plan llegó vacío"
        wanted = {t["id"] for t in targets}
        got = {a.id for a in athletes}
        if got - wanted:
            return f"Habló de atletas que no estaban pedidos: {sorted(got - wanted)}"
        missing = wanted - got
        if missing:
            return f"Faltó detallar atletas: {sorted(missing)}"
        allowed = _allowed_numbers(facts)
        for athlete in athletes:
            if not athlete.headline:
                return f"El atleta #{athlete.id} no tiene diagnóstico"
            for action in athlete.actions:
                if len(action.title) < 8 or len(action.title) > 120:
                    return f"Una acción del #{athlete.id} no tiene título legible"
                if len(action.detail) < 20 or len(action.detail) > 400:
                    return f"Una acción del #{athlete.id} no explica el porqué"
                stray = (
                    _numbers_in(action.title, action.detail, action.evidence, athlete.headline)
                    - allowed
                )
                if stray:
                    return f"Cifras que no están en los hechos: {sorted(stray)}"
        return None

    # ------------------------------------------------------------------ chat

    async def chat(self, request: CoachChatRequest) -> CoachChatResponse:
        facts, _ = _facts(request)
        if not facts.get("athletes") and not facts.get("tracks"):
            raise ValidationDomainError("No hay nada medido sobre qué responder")
        if settings.anthropic_api_key:
            feedback: str | None = None
            for attempt in (1, 2):
                try:
                    answer = await self._ask_chat(facts, request, feedback)
                except Exception as exc:  # noqa: BLE001
                    logger.warning("Accionables (chat): Claude falló (%s)", exc)
                    break
                allowed = _allowed_numbers(facts) | _numbers_in(request.question)
                stray = _numbers_in(answer) - allowed
                if not stray and len(answer) <= MAX_ANSWER_CHARS:
                    return CoachChatResponse(answer=answer, source="llm", disclaimer=DISCLAIMER)
                problem = (
                    f"Cifras que no están en los hechos: {sorted(stray)}"
                    if stray
                    else "La respuesta es demasiado larga"
                )
                logger.warning("Accionables (chat): respuesta descartada (%s)", problem)
                feedback = problem
        return CoachChatResponse(
            answer=_template_answer(facts, request), source="template", disclaimer=DISCLAIMER
        )

    async def _ask_chat(self, facts: dict, request: CoachChatRequest, feedback: str | None) -> str:
        history = "\n".join(f"{t.role}: {t.text}" for t in request.history[-8:])
        parts = [f"HECHOS:\n{json.dumps(facts, ensure_ascii=False)}"]
        if request.focus_id is not None:
            parts.append(f"Atleta en foco: #{request.focus_id}")
        if history:
            parts.append(f"Conversación previa:\n{history}")
        parts.append(f"Pregunta: {request.question}")
        if feedback:
            parts.append(f"Corrige esto: {feedback}")
        parts.append("Responde con la herramienta `respuesta`.")
        user = "\n\n".join(parts)
        data = await self._call(CHAT_SYSTEM, user, "respuesta", CHAT_SCHEMA, max_tokens=700)
        return str(data.get("answer", "")).strip()

    # ------------------------------------------------------------------ común

    async def _call(self, system: str, user: str, tool: str, schema: dict, max_tokens: int) -> dict:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        response = await asyncio.wait_for(
            client.messages.create(
                model=settings.anthropic_model,
                max_tokens=max_tokens,
                system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
                messages=[{"role": "user", "content": user}],
                tools=[
                    {"name": tool, "description": "Respuesta estructurada", "input_schema": schema}
                ],
                tool_choice={"type": "tool", "name": tool},
            ),
            timeout=LLM_TIMEOUT_S,
        )
        block = next((b for b in response.content if getattr(b, "type", None) == "tool_use"), None)
        if block is None:
            raise ExternalServiceError("El modelo no devolvió la respuesta", code="coach_failed")
        return block.input

    def _key(self, facts: dict, ids: list[int]) -> str:
        raw = json.dumps(
            {"facts": facts, "ids": ids, "prompt": PROMPT_VERSION},
            sort_keys=True,
            ensure_ascii=False,
        )
        return hashlib.sha256(raw.encode()).hexdigest()[:32]


def _as_text(athletes: list[CoachAthlete]) -> str:
    return "\n".join(
        f"#{a.id}: {a.headline}\n"
        + "\n".join(f"  - {x.title} ({x.evidence or 'sin cifra'}): {x.detail}" for x in a.actions)
        for a in athletes
    )


# ---------------------------------------------------------------------------------------------
# Sin modelo: las mismas cifras, convertidas en reglas. Es lo que se ve si Claude falla.
# ---------------------------------------------------------------------------------------------


def _action(title: str, detail: str, evidence: str, urgency: str = "media") -> CoachAction:
    return CoachAction(title=title, detail=detail, evidence=evidence, urgency=urgency)  # type: ignore[arg-type]


def _template_plan(facts: dict, targets: list[dict]) -> list[CoachAthlete]:
    tactics = facts.get("tactics") or {}
    attacks = {a["id"]: a for a in tactics.get("attacks", [])}
    forecast = {a["id"]: a for a in tactics.get("athletes", [])}
    out: list[CoachAthlete] = []

    for runner in targets:
        actions: list[CoachAction] = []
        extra = runner["extra_m"]
        if extra:
            actions.append(
                _action(
                    "Entrar a la cuerda antes de cada curva",
                    f"Corrió {_n(extra)} m de más por ir por fuera de la calle 1. En una curva "
                    "cada metro de más se paga dos veces: en distancia y en el ritmo que cuesta "
                    "recuperarlo en la recta.",
                    f"+{_n(extra)} m",
                    "alta",
                )
            )

        swing = runner["rank_start"] - runner["rank_end"]
        if swing > 0:
            actions.append(
                _action(
                    "Sostener la posición en la salida de la curva",
                    f"Ganó {swing} puestos dentro del grupo medido "
                    f"({runner['rank_start']}.º al {runner['rank_end']}.º). El siguiente paso es "
                    "defender esa línea por dentro en vez de buscar espacio por fuera.",
                    f"+{swing} puestos",
                    "media",
                )
            )
        elif swing < 0:
            actions.append(
                _action(
                    "Cerrar la puerta al que viene de atrás",
                    f"Perdió {-swing} puestos dentro del grupo medido "
                    f"({runner['rank_start']}.º al {runner['rank_end']}.º): el costo aparece en "
                    "los últimos metros, cuando hay que volver a pasar.",
                    f"−{-swing} puestos",
                    "alta",
                )
            )

        gap = runner["max_kmh"] - runner["avg_kmh"]
        if len(actions) < MAX_ACTIONS and gap >= 2.0:
            actions.append(
                _action(
                    "Lanzar el cambio antes",
                    f"Su pico fue {_n(runner['max_kmh'])} km/h y su media {_n(runner['avg_kmh'])} "
                    f"km/h. Ese margen de {_n(gap)} km/h alcanza para sostener el ritmo más tiempo "
                    "en vez de guardarlo para el final del clip.",
                    f"{_n(gap)} km/h de margen",
                    "media",
                )
            )

        attack = attacks.get(runner["id"])
        if len(actions) < MAX_ACTIONS and attack:
            if attack["action"] == "attack":
                actions.append(
                    _action(
                        f"Atacar ahora al #{attack['rival']}",
                        f"El modelo le da {_pct(attack['p_attack_pct'] / 100)} % de pasar al "
                        f"#{attack['rival']} si ataca en este punto, a {attack['at_m']} m del "
                        f"rival. Lleva {_n(attack['draft_m'])} m a rebufo.",
                        f"{attack['p_attack_pct']} % de pasar",
                        "alta",
                    )
                )
            elif attack["action"] == "wait":
                actions.append(
                    _action(
                        f"Esperar a la zona {attack['zone']} para atacar",
                        f"Ahora tiene {attack['p_attack_pct']} % de pasar al #{attack['rival']}; "
                        f"conviene esperar a {attack['at_m']} m del rival, cuando el costo de ir "
                        f"por fuera baja a {_n(attack['extra_m'])} m.",
                        f"{attack['p_attack_pct']} % ahora",
                    )
                )

        lane = runner["lane"]
        if len(actions) < MAX_ACTIONS and lane >= 3:
            actions.append(
                _action(
                    "Buscar la calle 1 en la próxima recta",
                    f"Corrió la mayor parte del clip en la calle {lane}. El radio de la curva "
                    "crece con la calle: mientras antes entre a la cuerda, menos metros regala.",
                    f"calle {lane}",
                )
            )

        if not actions:
            actions.append(
                _action(
                    "Repetir el plan de ritmo",
                    f"Mantuvo {_n(runner['avg_kmh'])} km/h de media en {runner['lane']}. No hay "
                    "un error que corregir en este tramo: la mejora está en sostenerlo más tiempo.",
                    f"{_n(runner['avg_kmh'])} km/h",
                    "baja",
                )
            )

        headline = f"Va {runner['rank_end']}.º del grupo medido a {_n(runner['avg_kmh'])} km/h"
        if extra:
            headline += f", con {_n(extra)} m regalados por fuera"
        if runner["id"] in forecast:
            headline += f"; el pronóstico le da {forecast[runner['id']]['p_win_pct']} % de ganar"

        out.append(CoachAthlete(id=runner["id"], headline=headline, actions=actions[:MAX_ACTIONS]))
    return out


def _template_answer(facts: dict, request: CoachChatRequest) -> str:
    """Respuesta por reglas cuando no hay modelo. Contesta lo que sí está medido."""
    runners = facts.get("athletes", {}).get("runners", [])
    field = facts.get("athletes", {}).get("field", {})
    tactics = facts.get("tactics") or {}
    q = request.question.lower()
    focus = next((r for r in runners if r["id"] == request.focus_id), None)

    if not runners:
        return (
            "En este clip no hay atletas medidos sobre la pista, así que no puedo hablar de "
            "posiciones ni de metros extra. Con la posición medida, sí puedo decirte por dónde "
            "corre cada uno y qué le cuesta."
        )

    widest = max(runners, key=lambda r: r["extra_m"] or 0)
    if any(word in q for word in ("curva", "cuerda", "calle", "por fuera", "borde")):
        if widest["extra_m"]:
            return (
                f"El que más regala por fuera es el #{widest['id']}: {_n(widest['extra_m'])} m "
                f"de más, corriendo la mayor parte en la calle {widest['lane']}. La corrección es "
                "entrar a la cuerda antes de la curva, no después: la primera mitad de la curva "
                "es donde se gana el radio."
            )
        return (
            "Nadie pierde metros apreciables por ir por fuera en este clip: el grupo corrió "
            "pegado a la cuerda. La diferencia está en el ritmo, no en la línea."
        )

    if any(word in q for word in ("gana", "ganar", "podio", "quién", "quien", "resultado")):
        if tactics.get("athletes"):
            best = max(tactics["athletes"], key=lambda a: a["p_win_pct"])
            return (
                f"El pronóstico del modelo le da {best['p_win_pct']} % al #{best['id']} "
                f"({best['p_podium_pct']} % de podio). Es un modelo sobre lo medido en el clip, "
                "no un resultado: no hay tiempos finales ni puestos de la carrera completa."
            )
        return (
            "No puedo decir quién gana: el clip es un fragmento y el sistema mide posición "
            "dentro del grupo que se ve. Lo que sí sé es el orden actual y a qué ritmo van."
        )

    if any(word in q for word in ("ritmo", "velocidad", "rápido", "lento", "km")):
        target = focus or max(runners, key=lambda r: r["avg_kmh"])
        return (
            f"El grupo va a {_n(field.get('pace_kmh', 0))} km/h de mediana. El #{target['id']} "
            f"sostiene {_n(target['avg_kmh'])} km/h de media y llegó a {_n(target['max_kmh'])} "
            f"km/h de pico, en la calle {target['lane']}."
        )

    if any(word in q for word in ("mejorar", "hacer", "consejo", "estrategia", "plan")):
        target = focus or widest
        if target["extra_m"]:
            return (
                f"Para el #{target['id']}, lo primero es la línea: {_n(target['extra_m'])} m de "
                "más por fuera. Después, el ritmo: sostener el pico en vez de guardarlo. Abre la "
                "sección de accionables de ese atleta y ahí está el detalle con las cifras."
            )
        return (
            f"El #{target['id']} va {target['rank_end']}.º del grupo medido a "
            f"{_n(target['avg_kmh'])} km/h sin perder metros por fuera. La mejora está en "
            "estirar el ritmo, no en la línea."
        )

    return (
        f"En el clip se miden {field.get('measured', len(runners))} atletas, a "
        f"{_n(field.get('pace_kmh', 0))} km/h de mediana, con "
        f"{_n(field.get('spread_end_m', 0))} m entre el primero y el último. Pregúntame por un "
        "atleta, por las curvas o por cuándo atacar."
    )
