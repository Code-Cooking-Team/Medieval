import { buildingTraitFromJSON } from '+game/actors/buildingTraits'
import {
    type BuildingTrait,
    type BuildingTraitJSON,
} from '+game/actors/buildingTraits/types'
import { type HumanActor } from '+game/actors/units/human/HumanActor'
import { type ActorBlueprint, ActorType, type PathStep, type Position } from '+game/types'
import { addPosition, rotatePositionOnGrind } from '+helpers/math'

import { Actor, type ActorJSON } from './Actor'

export abstract class BuildingActor extends Actor {
    public readonly workerAssignmentLabel?: string

    public readonly recruitment?: {
        destination: () => PathStep | undefined
        equip: (actor: HumanActor) => void
    }

    public canAssignWorker(actor: Actor): actor is HumanActor {
        return (
            !!this.recruitment &&
            !this.isDead() &&
            actor.type === ActorType.Human &&
            actor.player === this.player &&
            !actor.isDead()
        )
    }

    public override interact(actors: Actor[]) {
        let ordered = false
        for (const actor of actors) {
            if (this.canAssignWorker(actor) && actor.orderProfessionFrom(this))
                ordered = true
        }
        return ordered
    }

    public selectImportance = 1
    public blueprint = {} as ActorBlueprint

    public traits: BuildingTrait[] = []
    public terrainApron?: [Position, number][]

    public tick(): void {
        super.tick()
        this.traits.forEach((trait) => trait.tick())
    }

    // TODO Take into account ROTATION
    // Watch out for the fact that interaction mesh needs NOT rotated size
    public getSize() {
        const grid = this.blueprint.getGrid()
        const height = this.blueprint.height

        if (!grid[0]) throw new Error('[BuildingActor] Grid is empty')

        // IMPORTANT:
        // The grid is rotated so te X length is a grid[0].length, and the Y length is a grid.length
        return [grid[0].length, grid.length, height] as [number, number, number]
    }

    public getGlobalPosition() {
        const [sizeX, sizeY] = this.getSize()
        const [x, y] = this.position

        return [x - Math.floor(sizeX / 2), y - Math.floor(sizeY / 2)] as Position
    }

    public getGlobalPositionOfLocalPoint(point: Position) {
        const transposedPoint = rotatePositionOnGrind(
            point,
            this.getSize(),
            this.rotation,
        )
        return addPosition(this.getGlobalPosition(), transposedPoint)
    }

    public toJSON(): BuildingActorJSON {
        return {
            ...super.toJSON(),
            traits: this.traits.map((trait) => trait.toJSON()),
            terrainApron: this.terrainApron,
        }
    }

    public fromJSON(json: BuildingActorJSON): void {
        super.fromJSON(json)
        this.traits = json.traits.map((trait) => buildingTraitFromJSON(trait, this))
    }
}

export interface BuildingActorJSON extends ActorJSON {
    traits: BuildingTraitJSON[]
    terrainApron?: [Position, number][]
}
