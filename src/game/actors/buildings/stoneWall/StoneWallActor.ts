import { config } from '+config'
import { BuildingActor } from '+game/core/BuildingActor'
import { ActorType } from '+game/types'

import { ConnectedWallRenderer } from '../walls/ConnectedWallRenderer'
import { stoneWallLinkPieces } from '../walls/wallLinkModels'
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
}
