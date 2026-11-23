from typing import Annotated

from fastapi import APIRouter, Depends

from app.dependencies.common import get_coach_service
from app.schemas.coach import (
    CoachChatRequest,
    CoachChatResponse,
    CoachPlanRequest,
    CoachPlanResponse,
)
from app.services.coach_service import CoachService

router = APIRouter(prefix="/coach", tags=["coach"])

ServiceDep = Annotated[CoachService, Depends(get_coach_service)]


@router.post("/plan", response_model=CoachPlanResponse)
async def plan(request: CoachPlanRequest, service: ServiceDep) -> CoachPlanResponse:
    """Accionables por atleta: qué corregir, con la cifra medida que lo sostiene."""
    return await service.plan(request)


@router.post("/chat", response_model=CoachChatResponse)
async def chat(request: CoachChatRequest, service: ServiceDep) -> CoachChatResponse:
    """Una pregunta sobre la carrera, respondida solo con lo que se midió."""
    return await service.chat(request)
