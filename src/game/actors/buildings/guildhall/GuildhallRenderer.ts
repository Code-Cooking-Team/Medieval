import { config } from '+config'
import { actorByType } from '+game/actors'
import { InstancedBuildingRenderer } from '+game/renderer/lib/InstancedBuildingRenderer'
import { ActorType, type ClockInfo } from '+game/types'
import { type Tile } from '+game/world/Tile'

import { AxesHelper, type Camera } from 'three'

import { type GuildhallActor } from './GuildhallActor'
import { type GuildhallBlueprint } from './GuildhallBlueprint'
import { guildhallFlameTime } from './guildhallFlame'

export class GuildhallRenderer extends InstancedBuildingRenderer<GuildhallActor> {
    public actorType = ActorType.Guildhall

    protected get buildingModel() {
        return (actorByType[ActorType.Guildhall].blueprint as GuildhallBlueprint)
            .buildingModel
    }

    public render(clockInfo: ClockInfo, camera?: Camera) {
        guildhallFlameTime.value = clockInfo.elapsedTime
        super.render(clockInfo, camera)
    }

    public createActorModel(actor: GuildhallActor, tile: Tile) {
        const { group, interactionShape } = super.createActorModel(actor, tile)

        const ts = config.renderer.tileSize

        const light = this.addLocalLight(group, {
            color: 0xff982f,
            intensity: 75,
            range: 48,
            position: [0, 0.9, 3],
            nightOnly: false,
        })
        light.castShadow = config.renderer.shadow
        light.shadow.mapSize.setScalar(256)
        light.shadow.camera.near = 0.35 * ts
        light.shadow.camera.far = light.distance
        light.shadow.bias = -0.0001 * ts
        light.shadow.normalBias = 0.12 * ts

        if (config.debug.wireModel) {
            const lightHelper = new AxesHelper(ts)
            lightHelper.position.copy(light.position)
            group.add(lightHelper)

            const midlePointHelper = new AxesHelper(ts * 5)
            group.add(midlePointHelper)
        }

        return { group, interactionShape }
    }
}
