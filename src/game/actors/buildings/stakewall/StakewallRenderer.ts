import { config } from '+config'
import { ActorType } from '+game/types'
import { type Tile } from '+game/world/Tile'

import { AxesHelper } from 'three'

import { ConnectedWallRenderer } from '../walls/ConnectedWallRenderer'
import { findMixedPalisadeLinks } from '../walls/wallLinks'
import { type StakewallActor } from './StakewallActor'
import { palisadeLinkPieces, stakewallBlueprint } from './StakewallBlueprint'

export class StakewallRenderer extends ConnectedWallRenderer<StakewallActor> {
    public actorType = ActorType.Stakewall
    protected buildingModel = stakewallBlueprint.buildingModel
    protected linkPieces = palisadeLinkPieces

    protected extraWallLinks(actor: StakewallActor) {
        // The palisade owns the join regardless of which side the masonry is on.
        const { world } = this.game
        return findMixedPalisadeLinks(
            actor.type,
            actor.position,
            world.getTile(actor.position).height,
            (position) => {
                const tile = world.hasTile(position)
                const neighbor = tile?.buildingId
                    ? this.game.getActorById(tile.buildingId)
                    : undefined
                if (tile && neighbor?.player === actor.player) {
                    return { type: neighbor.type, height: tile.height }
                }
            },
        )
    }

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
