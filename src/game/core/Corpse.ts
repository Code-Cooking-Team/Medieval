import { ActorType } from '+game/types'

import { type WalkableActor, type WalkableActorJSON } from './WalkableActor'

export const corpseLifetimeMs = 120_000
export const corpseFallMs = 950

export const meatFromCorpse = (type: ActorType) =>
    type === ActorType.Deer ? 20 : type === ActorType.Boar ? 30 : 0

export interface Corpse {
    actor: WalkableActor
    height: number
    ageMs: number
    meat: number
}

export interface CorpseJSON extends Omit<Corpse, 'actor'> {
    actor: WalkableActorJSON
}
