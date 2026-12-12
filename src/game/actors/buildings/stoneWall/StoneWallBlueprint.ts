import { BuildingModel } from '+game/renderer/lib/BuildingModel'
import { type ActorBlueprint } from '+game/types'
import { type TileCodeGrid } from '+game/world/tileCodes'

import { BoxGeometry, Group, Mesh } from 'three'

import { stoneWallCoping, stoneWallMasonry } from '../walls/wallLinkModels'

const height = 3.93

function createStoneWallModel() {
    const group = new Group()
    const block = (
        width: number,
        bottom: number,
        top: number,
        material = stoneWallMasonry,
    ) => {
        const mesh = new Mesh(new BoxGeometry(width, top - bottom, width), material)
        mesh.position.y = (top + bottom) / 2
        mesh.castShadow = mesh.receiveShadow = true
        group.add(mesh)
    }

    block(0.67, -0.2, 3.21)
    block(0.72, 3.21, 3.35, stoneWallCoping)
    block(0.43, 3.34, 3.82)
    block(0.49, 3.82, height, stoneWallCoping)
    return group
}

export const stoneWallBlueprint = {
    height,
    buildingModel: new BuildingModel(Promise.resolve(createStoneWallModel())),
    getGrid(): TileCodeGrid {
        return [['🧱']]
    },
    getPlaceholder() {
        return this.buildingModel.createModel()
    },
} satisfies ActorBlueprint & { buildingModel: BuildingModel }
