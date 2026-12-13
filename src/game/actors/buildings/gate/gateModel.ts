import { Group } from 'three'

import { boards, iron, plank } from '../timberModel'

const leafName = (side: number) => `gate-leaf-${side}`

export function poseGateLeaves(model: Group, openness: number) {
    for (const side of [-1, 1]) {
        const leaf = model.getObjectByName(leafName(side))
        if (leaf) leaf.rotation.y = -side * (Math.PI * (1 - openness) + 0.12 * openness)
    }
}

export function addGateLeaves(
    model: Group,
    halfWidth: number,
    front: number,
    leafHeight: (board: number) => number,
    topStrap: number,
    boardCount = boards.length,
) {
    const bottom = 0.14
    const width = halfWidth / boardCount
    for (const side of [-1, 1]) {
        const leaf = new Group()
        leaf.position.set(side * halfWidth, 0, front)
        leaf.name = leafName(side)
        model.add(leaf)
        for (let index = 0; index < boardCount; index++) {
            const height = leafHeight(index)
            plank(
                leaf, width - 0.001, height, 0.09,
                side * (index + 0.5) * width, bottom + height / 2, 0, boards[index % boards.length],
            )
        }
        for (const y of [0.52, topStrap]) {
            plank(leaf, halfWidth, 0.09, 0.06, side * halfWidth / 2, y, 0.06, iron)
        }
    }
    poseGateLeaves(model, 1)
}
