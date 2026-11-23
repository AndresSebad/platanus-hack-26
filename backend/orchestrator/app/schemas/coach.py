"""Accionables: lo que un entrenador sacaría de la medición.

Mismo contrato que el relato (ver `narration.py`): el front manda lo que ya tiene de
/track, /zones, /athletes y /tactics; el servicio lo resume en hechos y recién ahí se lo
pasa al modelo. Nada de lo que responda puede salir de esas cifras.
"""

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.athletes import AthletesResult
from app.schemas.tactics import TacticsResult
from app.schemas.tracking import TrackingResult
from app.schemas.zones import ZonesResult


class CoachAction(BaseModel):
    title: str = Field(
        description="La acción, en imperativo y en una línea: «Entrar a la cuerda antes de la curva 1»"
    )
    detail: str = Field(description="Por qué, apoyado en la cifra medida")
    evidence: str | None = Field(
        default=None, description="La cifra que respalda la acción, tal cual aparece en los HECHOS"
    )
    urgency: Literal["alta", "media", "baja"] = Field(
        default="media", description="Cuánto pesa esta acción frente a las demás"
    )


class CoachAthlete(BaseModel):
    id: int = Field(description="Atleta (el mismo id de /api/athletes/)")
    headline: str = Field(description="Diagnóstico del atleta en una frase")
    actions: list[CoachAction] = Field(min_length=1, max_length=3)


class CoachPlanRequest(BaseModel):
    tracks: TrackingResult = Field(description="Salida de /api/tracking/track")
    zones: ZonesResult | None = Field(default=None, description="Salida de /api/zones/")
    athletes: AthletesResult | None = Field(
        default=None, description="Salida de /api/athletes/ (sin ella no hay accionables)"
    )
    tactics: TacticsResult | None = Field(
        default=None, description="Salida de /api/tactics/ (opcional: enriquece las acciones)"
    )
    focus_id: int | None = Field(default=None, description="Si viene, solo se detalla ese atleta")
    max_athletes: int = Field(
        default=4, ge=1, le=8, description="Cuántos atletas se detallan si no hay focus_id"
    )


class CoachPlanResponse(BaseModel):
    source: Literal["llm", "template"] = Field(description="De dónde salieron las acciones")
    cached: bool = False
    disclaimer: str = Field(description="Qué no mide el sistema; se muestra al pie")
    athletes: list[CoachAthlete]


class CoachTurn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(max_length=2000)


class CoachChatRequest(BaseModel):
    tracks: TrackingResult
    zones: ZonesResult | None = None
    athletes: AthletesResult | None = None
    tactics: TacticsResult | None = None
    question: str = Field(min_length=2, max_length=600)
    history: list[CoachTurn] = Field(default_factory=list, max_length=12)
    focus_id: int | None = None


class CoachChatResponse(BaseModel):
    answer: str
    source: Literal["llm", "template"]
    disclaimer: str
