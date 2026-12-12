import { type Position } from '+game/types'

import { expect, test } from 'bun:test'

import { findWallLinks, ownsWallLink, wallTileKey } from './wallLinks'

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
