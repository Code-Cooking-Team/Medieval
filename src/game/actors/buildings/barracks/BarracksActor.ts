import { config } from '+config'
import type { HumanActor } from '+game/actors/units/human/HumanActor'
import { BuildingActor } from '+game/core/BuildingActor'
import { buildingSurfaceId } from '+game/core/buildingSurfaces'
import { toStep } from '+game/core/StandingSurfaces'
import { GuardianProfession } from '+game/professions/GuardianProfession'
import { ProfessionType } from '+game/professions/types'
import { ActorType } from '+game/types'

import { barracksBlueprint } from './BarracksBlueprint'

export class BarracksActor extends BuildingActor {
    public type = ActorType.Barracks
    public blueprint = barracksBlueprint

    public maxHp = config.barracks.hp
    public hp = this.maxHp

    public tick(): void {}

    public readonly workerAssignmentLabel: string = `Assign as ${ProfessionType.Guardian}`

    public readonly recruitment = {
        destination: () => {
            const landing = this.game.pf.surfaces.get(
                buildingSurfaceId(this, this.blueprint.armoryLanding),
            )
            return landing && toStep(landing)
        },
        equip: (actor: HumanActor) => {
            const guardian =
                actor.profession instanceof GuardianProfession
                    ? actor.profession
                    : new GuardianProfession(this.game, actor)
            actor.setProfession(guardian)
        },
    }
}
