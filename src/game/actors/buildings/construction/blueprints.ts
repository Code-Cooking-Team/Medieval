import { barracksBlueprint } from '+game/actors/buildings/barracks/BarracksBlueprint'
import { guildhallBlueprint } from '+game/actors/buildings/guildhall/GuildhallBlueprint'
import { houseBlueprint } from '+game/actors/buildings/house/HouseBlueprint'
import { hunterHutBlueprint } from '+game/actors/buildings/hunterHut/HunterHutBlueprint'
import { stakewallBlueprint } from '+game/actors/buildings/stakewall/StakewallBlueprint'
import { stoneGateBlueprint } from '../stoneGate/stoneGateBlueprint'
import { stoneWallBlueprint } from '+game/actors/buildings/stoneWall/StoneWallBlueprint'
import { woodCampBlueprint } from '+game/actors/buildings/woodCamp/WoodCampBlueprint'
import { type ActorBlueprint, ActorType } from '+game/types'

import {
    galleryBlueprint,
    galleryStairsBlueprint,
    stoneGalleryBlueprint,
    stoneGalleryStairsBlueprint,
} from '../gallery/galleryBlueprints'
import { timberGateBlueprint } from '../timberGate/timberGateBlueprint'
import type { ConstructionType } from './costs'

export const buildingBlueprints = {
    [ActorType.Barracks]: barracksBlueprint,
    [ActorType.Guildhall]: guildhallBlueprint,
    [ActorType.House]: houseBlueprint,
    [ActorType.HunterHut]: hunterHutBlueprint,
    [ActorType.Gallery]: galleryBlueprint,
    [ActorType.StoneGallery]: stoneGalleryBlueprint,
    [ActorType.StoneGalleryStairs]: stoneGalleryStairsBlueprint,
    [ActorType.GalleryStairs]: galleryStairsBlueprint,
    [ActorType.Stakewall]: stakewallBlueprint,
    [ActorType.StoneWall]: stoneWallBlueprint,
    [ActorType.StoneGate]: stoneGateBlueprint,
    [ActorType.TimberGate]: timberGateBlueprint,
    [ActorType.WoodCamp]: woodCampBlueprint,
} satisfies Record<ConstructionType, ActorBlueprint>
