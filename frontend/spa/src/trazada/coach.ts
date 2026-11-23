// Accionables: el backend resume la carrera, decide qué corregir y (si hay chat) responde
// preguntas. Aquí solo viaja lo que ya se procesó, nunca el video.

import { apiPost } from '../lib/api'
import type { components } from '../types/api.gen'
import type { Race } from './types'

export type CoachPlan = components['schemas']['CoachPlanResponse']
export type CoachAthlete = components['schemas']['CoachAthlete']
export type CoachAction = components['schemas']['CoachAction']
export type CoachAnswer = components['schemas']['CoachChatResponse']

export type CoachTurn = { role: 'user' | 'assistant'; text: string }

function body(race: Race) {
  return {
    tracks: race.raw.tracks,
    zones: race.raw.zones,
    athletes: race.raw.athletes,
  }
}

/** Plan de accionables. Con `focusId` se detalla solo ese atleta. */
export function fetchPlan(race: Race, focusId?: number, signal?: AbortSignal): Promise<CoachPlan> {
  return apiPost<CoachPlan>(
    '/coach/plan',
    {
      ...body(race),
      focus_id: focusId,
      max_athletes: focusId === undefined ? 8 : 1,
    },
    { signal },
  )
}

/** Pregunta al entrenador. El historial se manda para que la respuesta no repita lo ya dicho. */
export function askCoach(
  race: Race,
  question: string,
  history: CoachTurn[],
  focusId?: number,
  signal?: AbortSignal,
): Promise<CoachAnswer> {
  return apiPost<CoachAnswer>(
    '/coach/chat',
    { ...body(race), question, history, focus_id: focusId },
    { signal },
  )
}
