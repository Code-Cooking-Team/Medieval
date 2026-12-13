import { ActorType, type Position } from '+game/types'

import { expect, test } from 'bun:test'

import { findMixedPalisadeLinks, findWallLinks, ownsWallLink, wallTileKey } from './wallLinks'

const origin: Position = [0, 0]

const linksFromOrigin = (neighbors: Record<string, number>) =>
    findWallLinks(
        origin,
        0,
        (position) => neighbors[wallTileKey(position)],
        (position) => ownsWallLink(origin, position),
    )

test('connects straight and diagonal neighbors once and follows their elevations', () => {
    expect(linksFromOrigin({ '1,0': 0.3, '-1,1': -0.5, '0,-1': 0 })).toEqual([
        { dx: 1, dz: 0, rise: 0.3 },
        { dx: -1, dz: 1, rise: -0.5 },
    ])
})

test('leaves missing tiles and cliffs open, and avoids bracing across a corner', () => {
    expect(linksFromOrigin({ '2,0': 0, '0,1': 1.2 })).toEqual([])
    expect(linksFromOrigin({ '1,0': 0, '1,1': 0 })).toEqual([{ dx: 1, dz: 0, rise: 0 }])
    expect(linksFromOrigin({ '1,0': 0, '1,1': 1.3 })).toEqual([
        { dx: 1, dz: 0, rise: 0 },
        { dx: 1, dz: 1, rise: 1.3 },
    ])
})

test('palisade joins meet masonry in either placement direction and follow the terrain', () => {
    const palisade = { type: ActorType.Stakewall, height: 0 }
    const masonry = { type: ActorType.StoneWall, height: 0.5 }
    const tiles = new Map([
        ['0,0', palisade],
        ['-1,0', masonry],
        ['0,1', { type: ActorType.StoneGallery, height: 0 }],
        ['1,0', { type: ActorType.StoneWall, height: 2 }],
    ])
    const neighborAt = (position: Position) => tiles.get(wallTileKey(position))

    expect(
        findMixedPalisadeLinks(palisade.type, [0, 0], palisade.height, neighborAt),
    ).toEqual([
        { dx: 0, dz: 1, rise: 0 },
        { dx: -1, dz: 0, rise: 0.5 },
    ])
    expect(
        findMixedPalisadeLinks(masonry.type, [-1, 0], masonry.height, neighborAt),
    ).toEqual([{ dx: 1, dz: 0, rise: -0.5 }])
})

test('a diagonal masonry join is needed only until two straight joins cover the corner', () => {
    const tiles = new Map([
        ['0,0', { type: ActorType.Stakewall, height: 0 }],
        ['1,1', { type: ActorType.StoneWall, height: 0 }],
    ])
    const neighborAt = (position: Position) => tiles.get(wallTileKey(position))
    const links = () => findMixedPalisadeLinks(ActorType.Stakewall, [0, 0], 0, neighborAt)

    expect(links()).toEqual([{ dx: 1, dz: 1, rise: 0 }])
    tiles.set('1,0', { type: ActorType.StoneWall, height: 0 })
    expect(links()).toEqual([{ dx: 1, dz: 0, rise: 0 }])
})
