import { ActorType } from '+game/types'

import {
    Castle,
    DoorOpen,
    Fence,
    Flame,
    Hammer,
    House,
    Landmark,
    Mountain,
    PawPrint,
    Sprout,
    TreePine,
    UserRound,
    Warehouse,
} from 'lucide-react'

const icons = {
    [ActorType.Empty]: null,
    [ActorType.Human]: UserRound,
    [ActorType.Guildhall]: Landmark,
    [ActorType.House]: House,
    [ActorType.WoodCamp]: Warehouse,
    [ActorType.HunterHut]: House,
    [ActorType.Barracks]: Castle,
    [ActorType.Stakewall]: Fence,
    [ActorType.StoneWall]: Castle,
    [ActorType.TimberGate]: DoorOpen,
    [ActorType.StoneGate]: DoorOpen,
    [ActorType.Gallery]: Warehouse,
    [ActorType.StoneGallery]: Castle,
    [ActorType.GalleryStairs]: Hammer,
    [ActorType.StoneGalleryStairs]: Hammer,
    [ActorType.ConstructionSite]: Hammer,
    [ActorType.Torch]: Flame,
    [ActorType.Tree]: TreePine,
    [ActorType.Bush]: Sprout,
    [ActorType.SmallRock]: Mountain,
    [ActorType.MediumRock]: Mountain,
    [ActorType.LargeRock]: Mountain,
    [ActorType.Boar]: PawPrint,
    [ActorType.Deer]: PawPrint,
} satisfies Record<ActorType, typeof UserRound | null>

export const ActorIcon = ({ type }: { type: ActorType }) => {
    const Icon = icons[type]
    return Icon && <Icon size={16} aria-hidden="true" />
}
