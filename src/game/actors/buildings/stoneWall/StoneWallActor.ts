import { config } from '+config'
import { BuildingActor } from '+game/core/BuildingActor'
import { ActorType } from '+game/types'

import { ConnectedWallRenderer } from '../walls/ConnectedWallRenderer'
import { findStoneFootingJoins, stoneFootingJoinPieces } from '../walls/stoneFootingJoins'
import { stoneWallLinkPieces } from '../walls/wallLinkModels'
import { type WallLink } from '../walls/wallLinks'
import { stoneWallBlueprint } from './StoneWallBlueprint'

export class StoneWallActor extends BuildingActor {
    public type = ActorType.StoneWall
    public blueprint = stoneWallBlueprint

    public maxHp = config.wall.hp * 2
    public hp = this.maxHp
}

export class StoneWallRenderer extends ConnectedWallRenderer<StoneWallActor> {
    public actorType = ActorType.StoneWall
    protected buildingModel = stoneWallBlueprint.buildingModel
    protected linkPieces = stoneWallLinkPieces

    protected extraWallPieces(actor: StoneWallActor) {
        return findStoneFootingJoins(actor).flatMap(stoneFootingJoinPieces)
    }

    protected wallModelAngle(links: readonly WallLink[]) {
        // Both diagonal directions line up with the same square post.
        return links.length && links.every(({ dx, dz }) => dx !== 0 && dz !== 0)
            ? Math.PI / 4
            : 0
    }
}
