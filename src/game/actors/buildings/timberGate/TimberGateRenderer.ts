import { ActorType } from '+game/types'

import { GateRenderer } from '../gate/GateRenderer'
import { type TimberGateActor } from './TimberGateActor'
import { timberGateBlueprint } from './timberGateBlueprint'

export class TimberGateRenderer extends GateRenderer<TimberGateActor> {
    public actorType = ActorType.TimberGate
    protected cloneModel = timberGateBlueprint.cloneModel
}
