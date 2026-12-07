import { config } from '+config'
import { actorByType } from '+game/actors'
import { InstancedBuildingRenderer } from '+game/renderer/lib/InstancedBuildingRenderer'
import { ActorType } from '+game/types'
import { type Tile } from '+game/world/Tile'

import { AxesHelper } from 'three'

import { type HouseActor } from './HouseActor'
import { type HouseBlueprint } from './HouseBlueprint'

export class HouseRenderer extends InstancedBuildingRenderer<HouseActor> {
    public actorType = ActorType.House

    protected get buildingModel() {
        return (actorByType[ActorType.House].blueprint as HouseBlueprint).buildingModel
    }

    public createActorModel(actor: HouseActor, tile: Tile) {
        const { group, interactionShape } = super.createActorModel(actor, tile)

        const ts = config.renderer.tileSize

        this.addLocalLight(group, {
            color: 0xffa44f,
            intensity: 5,
            range: 18,
            position: [1, 2, 1],
        })
        if (config.debug.wireModel) {
            const midlePointHelper = new AxesHelper(ts * 5)
            group.add(midlePointHelper)
        }

        return { group, interactionShape }
    }
}
