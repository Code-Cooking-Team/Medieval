import { type BuildingSurface } from '+game/core/buildingSurfaces'
import { BuildingModel } from '+game/renderer/lib/BuildingModel'
import { type TileCodeGrid } from '+game/world/tileCodes'

import { type Group } from 'three'

function standingSurfaces(deckHeight: number, depth: number): BuildingSurface[] {
    const row = 1 - depth
    return [
        {
            offset: [-1, row],
            height: deckHeight,
            links: [1],
            joins: depth === 1 ? [[-2, row], [-1, -1], [-1, 1]] : [[-2, row], [-1, row - 1]],
        },
        { offset: [0, row], height: deckHeight, links: [0, 2] },
        {
            offset: [1, row],
            height: deckHeight,
            links: [1],
            joins: depth === 1 ? [[2, row], [1, -1], [1, 1]] : [[2, row], [1, row - 1]],
        },
    ]
}

export function gateBlueprint(model: Group, deckHeight: number, height = deckHeight, depth = 1) {
    const grid: TileCodeGrid = Array.from({ length: depth }, () => ['🧱', '🛖', '🧱'])
    const buildingModel = new BuildingModel(Promise.resolve(model))
    return {
        buildingModel,
        height,
        standingSurfaces: standingSurfaces(deckHeight, depth),
        getGrid: () => grid,
        getPlaceholder: () => buildingModel.createModel(),
        cloneModel: () => model.clone(),
    }
}
