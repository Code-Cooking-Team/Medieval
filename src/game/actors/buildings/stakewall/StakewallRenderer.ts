import { config } from '+config'
import { ActorType } from '+game/types'
import { type Tile } from '+game/world/Tile'

import { AxesHelper } from 'three'

import { ConnectedWallRenderer } from '../walls/ConnectedWallRenderer'
import { palisadeLinkPieces } from '../walls/wallLinkModels'
import { type StakewallActor } from './StakewallActor'
import { stakewallBlueprint } from './StakewallBlueprint'

export class StakewallRenderer extends ConnectedWallRenderer<StakewallActor> {
    public actorType = ActorType.Stakewall
    protected buildingModel = stakewallBlueprint.buildingModel
    protected linkPieces = palisadeLinkPieces

    public createActorModel(actor: StakewallActor, tile: Tile) {
        const { group, interactionShape } = super.createActorModel(actor, tile)

        if (config.debug.wireModel) {
            const ts = config.renderer.tileSize
            const midlePointHelper = new AxesHelper(ts * 2)
            group.add(midlePointHelper)
        }
        return { group, interactionShape }
    }
}
