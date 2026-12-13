import { BuildingModel } from '+game/renderer/lib/BuildingModel'
import { type ActorBlueprint } from '+game/types'
import { type TileCodeGrid } from '+game/world/tileCodes'

import { BoxGeometry, Group, Mesh } from 'three'

import {
    stoneDeckSurface,
    stoneFootingGeometry,
    stoneWallBodyBottom,
    stoneWallBodyTop,
    stoneWallCoping,
    stoneWallCopingTop,
    stoneWallCopingWidth,
    stoneWallHeight as height,
    stoneWallMasonry,
    stoneWallWidth,
} from '../walls/wallLinkModels'

function createStoneWallModel() {
    const group = new Group()
    const block = (
        width: number,
        bottom: number,
        top: number,
        material = stoneWallMasonry,
        footing = false,
    ) => {
        const depth = top - bottom
        const geometry = footing ? stoneFootingGeometry(width, depth) : new BoxGeometry(width, depth, width)
        const mesh = new Mesh(geometry, material)
        mesh.position.y = (top + bottom) / 2
        mesh.castShadow = mesh.receiveShadow = true
        group.add(mesh)
    }

    block(stoneWallWidth, stoneWallBodyBottom, stoneWallBodyTop, stoneWallMasonry, true)
    block(stoneWallCopingWidth, stoneWallBodyTop, stoneWallCopingTop, stoneDeckSurface, true)
    block(0.43, stoneWallBodyTop + 0.13, height - 0.11)
    block(0.49, height - 0.11, height, stoneWallCoping)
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
