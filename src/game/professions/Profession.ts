import type { ItemId } from '+game/actors/units/human/equipment'
import { type HumanActor } from '+game/actors/units/human/HumanActor'
import { ACTOR_MODEL_OBJECT3D_NAME } from '+game/const'
import { type Actor } from '+game/core/Actor'
import { type Game } from '+game/Game'
import { type ClassType } from '+helpers/types'

import { Group, type Object3D } from 'three'

import { ProfessionType } from './types'

export abstract class Profession {
    public readonly controlsCombat: boolean = false
    public type = ProfessionType.Empty
    public readonly defaultHeldItem: ItemId | null = null
    public readonly defaultArmor: ItemId | null = null
    public selectImportance = 4
    public isPristine = true
    public onMoveOrder?(): void
    public orderWorkOn?(target: Actor): boolean

    constructor(
        public game: Game,
        public actor: HumanActor,
    ) {}

    public getAttackDamage(): number {
        return 0
    }

    public getModel(): Object3D {
        const group = new Group()
        group.name = ACTOR_MODEL_OBJECT3D_NAME
        return group
    }

    public async tick(): Promise<void> {
        if (this.isPristine) this.isPristine = false
    }

    public reset(): void {
        this.isPristine = true
    }

    public toJSON(): ProfessionJSON {
        return {
            type: this.type,
            selectImportance: this.selectImportance,
            isPristine: this.isPristine,
        }
    }

    public fromJSON(json: ProfessionJSON) {
        Object.assign(this, json)
    }
}

export interface ProfessionJSON {
    type: ProfessionType
    selectImportance: number
    isPristine: boolean
}

export type ProfessionClass<T extends Profession = Profession> = ClassType<
    T,
    ConstructorParameters<typeof Profession>
>
