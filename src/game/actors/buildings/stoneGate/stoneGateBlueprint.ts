import { toOcclusionDitherMaterial } from '+game/renderer/lib/occlusionDither'

import { ExtrudeGeometry, Group, Mesh, Shape } from 'three'

import { gateBlueprint } from '../gate/gateBlueprint'
import { addGateLeaves } from '../gate/gateModel'
import { plank } from '../timberModel'
import {
    stoneWallBodyBottom,
    stoneWallBodyTop,
    stoneWallCoping,
    stoneWallCopingTop,
    stoneWallCopingWidth,
    stoneWallHeight,
    stoneWallMasonry,
    stoneWallWidth,
} from '../walls/wallLinkModels'

const halfOpening = 0.6
const springHeight = 2.13
const archRise = 0.79
// Each pier overlaps the tile edge just enough to meet the adjacent wall post.
const gateWidth = 3 + (1 - stoneWallWidth)

function gateModel(depth: number) {
    const model = new Group()
    const halfWidth = gateWidth / 2
    const centerZ = (1 - depth) / 2
    const front = depth === 1 ? stoneWallWidth / 2 : 0.5
    const bodyDepth = depth === 1 ? stoneWallWidth : depth
    const deckDepth = depth === 1 ? stoneWallCopingWidth : depth
    const outline = new Shape()
    outline.moveTo(-halfWidth, stoneWallBodyBottom)
    outline.lineTo(-halfOpening, stoneWallBodyBottom)
    outline.lineTo(-halfOpening, springHeight)
    outline.absellipse(0, springHeight, halfOpening, archRise, Math.PI, 0, true, 0)
    outline.lineTo(halfOpening, stoneWallBodyBottom)
    outline.lineTo(halfWidth, stoneWallBodyBottom)
    outline.lineTo(halfWidth, stoneWallBodyTop)
    outline.lineTo(-halfWidth, stoneWallBodyTop)
    outline.closePath()

    const geometry = new ExtrudeGeometry(outline, {
        depth: bodyDepth,
        bevelEnabled: false,
    })
    geometry.translate(0, 0, front - bodyDepth)
    const arch = new Mesh(geometry, stoneWallMasonry)
    arch.castShadow = arch.receiveShadow = true
    model.add(arch)

    const coping = stoneWallCopingTop - stoneWallBodyTop
    plank(
        model, gateWidth, coping, deckDepth,
        0, stoneWallBodyTop + coping / 2, centerZ, stoneWallCoping,
    )

    const parapetDepth = 0.16
    const parapetHeight = 0.17
    const parapetZ = centerZ + deckDepth / 2 - parapetDepth / 2
    const parapetTop = stoneWallCopingTop + parapetHeight
    plank(
        model, gateWidth, parapetHeight, parapetDepth,
        0, stoneWallCopingTop + parapetHeight / 2, parapetZ, stoneWallMasonry,
    )
    const capHeight = 0.09
    const merlonHeight = stoneWallHeight - parapetTop - capHeight
    for (const x of [-1.23, -0.615, 0, 0.615, 1.23]) {
        plank(
            model, 0.29, merlonHeight, parapetDepth,
            x, parapetTop + merlonHeight / 2, parapetZ, stoneWallMasonry,
        )
        plank(
            model, 0.36, capHeight, 0.2,
            x, stoneWallHeight - capHeight / 2, parapetZ, stoneWallCoping,
        )
    }

    const leafBoards = 8
    addGateLeaves(
        model,
        halfOpening,
        front + 0.055,
        (index) =>
            springHeight + archRise * Math.sqrt(1 - (1 - index / leafBoards) ** 2) - 0.16,
        springHeight - 0.24,
        leafBoards,
    )
    model.traverse((part) => {
        if (part instanceof Mesh) part.material = toOcclusionDitherMaterial(part.material)
    })
    return model
}

export const stoneGateBlueprint = gateBlueprint(gateModel(2), stoneWallCopingTop, stoneWallHeight, 2)
export const shallowStoneGateBlueprint = gateBlueprint(gateModel(1), stoneWallCopingTop, stoneWallHeight)
