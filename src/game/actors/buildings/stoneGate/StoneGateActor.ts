import { ActorType } from '+game/types'

import { GateActor, type GateJSON } from '../gate/GateActor'
import { GateRenderer } from '../gate/GateRenderer'
import { shallowStoneGateBlueprint, stoneGateBlueprint } from './stoneGateBlueprint'

interface StoneGateJSON extends GateJSON {
    depth?: 1 | 2
}

export class StoneGateActor extends GateActor {
    public type = ActorType.StoneGate
    public blueprint = stoneGateBlueprint

    public override toJSON(): StoneGateJSON {
        return { ...super.toJSON(), depth: this.blueprint === stoneGateBlueprint ? 2 : 1 }
    }

    public override fromJSON(json: StoneGateJSON) {
        super.fromJSON(json)
        this.blueprint = json.depth === 2 ? stoneGateBlueprint : shallowStoneGateBlueprint
    }
}

export class StoneGateRenderer extends GateRenderer<StoneGateActor> {
    public actorType = ActorType.StoneGate
    protected cloneModel(actor: StoneGateActor) {
        return actor.blueprint.cloneModel()
    }
}
