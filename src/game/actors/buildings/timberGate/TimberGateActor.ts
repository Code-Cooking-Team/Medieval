import { ActorType } from '+game/types'

import { GateActor } from '../gate/GateActor'
import { timberGateBlueprint } from './timberGateBlueprint'

export class TimberGateActor extends GateActor {
    public type = ActorType.TimberGate
    public blueprint = timberGateBlueprint
}
