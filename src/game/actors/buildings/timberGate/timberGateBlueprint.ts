import { TIMBER_GALLERY_HEIGHT as deckHeight } from '+game/core/StandingSurfaces'

import { Group } from 'three'

import { gateBlueprint } from '../gate/gateBlueprint'
import { addGateLeaves } from '../gate/gateModel'
import { brace, plank, timberDeck } from '../timberModel'

function gateModel() {
    const model = new Group()
    timberDeck(model, 3, deckHeight)
    plank(model, 3, 0.24, 0.42, 0, deckHeight - 0.28, 0)
    for (const side of [-1, 1]) {
        const wallHeight = deckHeight - 0.17
        plank(model, 0.75, wallHeight, 0.69, side * 1.125, wallHeight / 2 - 0.1, -0.15)
        brace(model, [side * 0.82, 2.35, 0], [side * 0.53, deckHeight - 0.36, 0], 0.14)
    }
    addGateLeaves(model, 0.75, 0.245, (index) => 2.64 - index * 0.035, 2.36)
    return model
}

export const timberGateBlueprint = gateBlueprint(gateModel(), deckHeight)
