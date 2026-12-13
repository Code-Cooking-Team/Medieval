import { type BuildingSurface } from '+game/core/buildingSurfaces'
import { TIMBER_GALLERY_HEIGHT as deckHeight } from '+game/core/StandingSurfaces'
import { BuildingModel } from '+game/renderer/lib/BuildingModel'
import { ActorType, type ActorBlueprint } from '+game/types'
import { type TileCodeGrid } from '+game/world/tileCodes'

import { Group, Mesh } from 'three'

import { boards, brace, plank } from '../timberModel'
import {
    stoneDeckSurface,
    stoneFootingGeometry,
    stoneWallBodyBottom,
    stoneWallCoping,
    stoneWallCopingWidth,
    stoneWallMasonry,
    stoneWallWidth,
} from '../walls/wallLinkModels'
import { galleryDeckThickness, galleryHeight, galleryJoinOffsets, stoneDeckThickness } from './galleryJoins'

const deckTopCenter = deckHeight - galleryDeckThickness / 2
const stairLength = 4
const stairCenter = -0.5

function galleryModel() {
    const model = new Group()
    const depth = 1 / boards.length
    for (const [index, material] of boards.entries()) {
        const z = -0.5 + (index + 0.5) * depth
        plank(model, 1, galleryDeckThickness, depth, 0, deckTopCenter, z, material)
    }
    for (const x of [-0.35, 0.35]) {
        plank(model, 0.18, deckHeight - 0.26, 0.2, x, (deckHeight - 0.38) / 2, 0)
    }
    plank(model, 1, 0.21, 0.23, 0, deckHeight - 0.265, 0)
    brace(model, [-0.35, deckHeight - 1.08, 0], [0.35, deckHeight - 0.35, 0], 0.11)
    return model
}

function stoneGalleryModel(height: number) {
    const model = new Group()
    const baseHeight = height - stoneDeckThickness - stoneWallBodyBottom
    const base = new Mesh(stoneFootingGeometry(stoneWallWidth, baseHeight), stoneWallMasonry)
    base.position.y = stoneWallBodyBottom + baseHeight / 2
    const deck = new Mesh(stoneFootingGeometry(stoneWallCopingWidth, stoneDeckThickness), stoneDeckSurface)
    deck.position.y = height - stoneDeckThickness / 2
    base.castShadow = base.receiveShadow = deck.castShadow = deck.receiveShadow = true
    model.add(base, deck)
    return model
}

function stairModel() {
    const model = new Group()
    const stepCount = 12
    const treadDepth = stairLength / stepCount
    const bottom = stairCenter + stairLength / 2
    for (let step = 0; step < stepCount; step++) {
        const z = bottom - (step + 0.5) * treadDepth
        const height = ((step + 1) * deckHeight) / stepCount
        plank(
            model,
            0.94,
            0.13,
            treadDepth - 0.006,
            0,
            height - 0.065,
            z,
            boards[step % boards.length],
        )
    }
    const slope = Math.atan2(deckHeight, stairLength)
    for (const x of [-0.36, 0.36]) {
        plank(
            model,
            0.14,
            0.19,
            Math.hypot(stairLength, deckHeight),
            x,
            deckHeight / 2 + 0.02,
            stairCenter,
        ).rotation.x = slope
        for (const z of [-2.34, stairCenter, 1.34]) {
            const height = ((bottom - z) * deckHeight) / stairLength
            plank(model, 0.14, height, 0.14, x, height / 2 - 0.08, z)
        }
    }
    return model
}

function stoneStairModel(deckTop: number) {
    const model = new Group()
    const stepCount = 12
    const treadDepth = stairLength / stepCount
    const toe = stairCenter + stairLength / 2
    for (let step = 0; step < stepCount; step++) {
        const z = toe - (step + 0.5) * treadDepth
        const top = ((step + 1) * deckTop) / stepCount
        const baseHeight = top - stoneDeckThickness - stoneWallBodyBottom
        plank(
            model, stoneWallWidth, baseHeight, treadDepth,
            0, stoneWallBodyBottom + baseHeight / 2, z, stoneWallMasonry,
        )
        plank(
            model, stoneWallCopingWidth, stoneDeckThickness, treadDepth,
            0, top - stoneDeckThickness / 2, z, stoneWallCoping,
        )
    }
    return model
}

function blueprint(
    model: Group,
    grid: TileCodeGrid,
    standingSurfaces: BuildingSurface[],
    height = deckHeight,
) {
    const buildingModel = new BuildingModel(Promise.resolve(model))
    return {
        buildingModel,
        standingSurfaces,
        height,
        getGrid: () => grid,
        getPlaceholder: () => buildingModel.createModel(),
    } satisfies ActorBlueprint & { buildingModel: BuildingModel }
}

const gallerySurface = (height: number): BuildingSurface[] => [
    { offset: [0, 0], height, links: [], joins: galleryJoinOffsets },
]

const stoneDeckHeight = galleryHeight(ActorType.StoneGallery)
export const galleryBlueprint = blueprint(galleryModel(), [['🛖']], gallerySurface(deckHeight))
export const stoneGalleryBlueprint = blueprint(
    stoneGalleryModel(stoneDeckHeight),
    [['🧱']],
    gallerySurface(stoneDeckHeight),
    stoneDeckHeight,
)

function stairSurfaces(height: number): BuildingSurface[] {
    const rise = height / stairLength
    return [
        { offset: [0, 1], height: rise, links: [1], exits: [[0, 2]] },
        { offset: [0, 0], height: 2 * rise, links: [0, 2] },
        { offset: [0, -1], height: 3 * rise, links: [1, 3] },
        {
            offset: [0, -2],
            height,
            links: [2],
            joins: [
                [0, -3],
                [-1, -2],
                [1, -2],
            ],
        },
    ]
}

export const galleryStairsBlueprint = blueprint(
    stairModel(),
    [['🛖'], ['🧱'], ['🧱'], ['🧱']],
    stairSurfaces(deckHeight),
)
export const stoneGalleryStairsBlueprint = blueprint(
    stoneStairModel(stoneDeckHeight),
    [['🧱'], ['🧱'], ['🧱'], ['🧱']],
    stairSurfaces(stoneDeckHeight),
    stoneDeckHeight,
)
