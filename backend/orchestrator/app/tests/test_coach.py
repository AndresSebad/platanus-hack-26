"""Accionables: la parte que no puede fallar es que no invente ni se quede vacía.

Igual que el relato: se apaga Claude y se prueba el camino determinista (hechos, validación,
reglas, caché), que es el que se ve cuando algo externo falla.
"""

import asyncio
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.clients.storage import LocalStorage
from app.core.config import settings
from app.cv.race_facts import allowed_numbers
from app.dependencies.common import get_storage
from app.main import app
from app.schemas.coach import CoachAthlete, CoachChatRequest, CoachPlanRequest
from app.services.coach_service import CoachService, _facts, _numbers_in
from app.tests.test_narration import _athletes, _tracks, _zones


@pytest.fixture
def service(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> CoachService:
    # Sin credenciales: el camino que corre cuando Claude no está disponible.
    monkeypatch.setattr(settings, "anthropic_api_key", "")
    return CoachService(LocalStorage(tmp_path))


def _plan_request(**overrides: object) -> CoachPlanRequest:
    payload: dict = {"tracks": _tracks(), "zones": _zones(), "athletes": _athletes()}
    payload.update(overrides)
    return CoachPlanRequest.model_validate(payload)


def test_plan_covers_the_atletes_and_survives_validation(service: CoachService) -> None:
    plan = asyncio.run(service.plan(_plan_request()))

    assert plan.source == "template"
    assert {a.id for a in plan.athletes} == {1, 2}
    assert plan.disclaimer
    for athlete in plan.athletes:
        assert athlete.headline
        assert 1 <= len(athlete.actions) <= 3
        for action in athlete.actions:
            assert action.title and action.detail and action.evidence

    # Las acciones por reglas también pasan la validación que se le exige al modelo.
    facts, _ = _facts(_plan_request())
    assert service._validate(facts, [{"id": 1}, {"id": 2}], plan.athletes) is None


def test_the_one_who_runs_wide_gets_the_curve_fix(service: CoachService) -> None:
    plan = asyncio.run(service.plan(_plan_request(focus_id=2)))

    assert [a.id for a in plan.athletes] == [2]
    titles = " ".join(x.title for x in plan.athletes[0].actions).lower()
    assert "cuerda" in titles or "curva" in titles


def test_plan_is_cached(service: CoachService) -> None:
    first = asyncio.run(service.plan(_plan_request()))
    second = asyncio.run(service.plan(_plan_request()))

    assert first.cached is False
    assert second.cached is True
    assert second.athletes == first.athletes


def test_validation_rejects_numbers_that_are_not_measured(service: CoachService) -> None:
    facts, _ = _facts(_plan_request())
    invented = CoachAthlete(
        id=1,
        headline="Va primero con 22,7 km/h",
        actions=[
            {
                "title": "Atacar en la curva 1",
                "detail": "Con 18,4 m por delante alcanza para pasar.",
                "evidence": "+99 m",
                "urgency": "alta",
            }
        ],
    )
    problem = service._validate(facts, [{"id": 1}], [invented])
    assert problem is not None and "Cifras" in problem


def test_chat_answers_only_with_measured_figures(service: CoachService) -> None:
    request = CoachChatRequest.model_validate(
        {
            "tracks": _tracks(),
            "zones": _zones(),
            "athletes": _athletes(),
            "question": "¿Quién corre más por fuera y qué debería hacer?",
        }
    )
    answer = asyncio.run(service.chat(request))

    assert answer.source == "template"
    assert "#2" in answer.answer
    facts, _ = _facts(request)
    assert not _numbers_in(answer.answer) - allowed_numbers(facts)


def test_chat_does_not_promise_a_winner(service: CoachService) -> None:
    request = CoachChatRequest.model_validate(
        {
            "tracks": _tracks(),
            "zones": _zones(),
            "athletes": _athletes(),
            "question": "¿Quién gana la carrera?",
        }
    )
    answer = asyncio.run(service.chat(request))
    assert "pronóstico" in answer.answer.lower() or "no puedo decir" in answer.answer.lower()


def test_endpoints_return_a_plan_and_a_chat_answer(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "anthropic_api_key", "")
    app.dependency_overrides[get_storage] = lambda: LocalStorage(tmp_path)
    body = {
        "tracks": _tracks().model_dump(),
        "zones": _zones().model_dump(),
        "athletes": _athletes().model_dump(),
    }
    try:
        with TestClient(app) as client:
            plan = client.post("/api/coach/plan", json=body)
            chat = client.post("/api/coach/chat", json={**body, "question": "¿Cómo mejora el #1?"})
    finally:
        app.dependency_overrides.clear()

    assert plan.status_code == 200, plan.text
    assert plan.json()["source"] == "template"
    assert len(plan.json()["athletes"]) == 2
    assert chat.status_code == 200, chat.text
    assert chat.json()["answer"]
