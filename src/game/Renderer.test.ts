import { expect, spyOn, test } from 'bun:test'

import { Game } from './Game'
import { HumanPlayer } from './player/HumanPlayer'
import { MeadowTile } from './world/Tile'
import { World } from './world/World'

test('caps the drawing buffer pixel ratio at 2 on resize', async () => {
    // Stats.js initializes its debug panel at import time.
    const getContext = spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        fillRect() {},
        fillText() {},
    } as unknown as CanvasRenderingContext2D)
    const { Renderer } = await import('./Renderer').finally(() =>
        getContext.mockRestore(),
    )
    const player = new HumanPlayer()
    const world = new World(
        Array.from({ length: 2 }, () => [new MeadowTile(), new MeadowTile()]),
    )
    const renderer = new Renderer(
        new Game(world, [player]),
        player,
        document.createElement('div'),
    )
    const devicePixelRatio = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio')

    try {
        for (const [deviceRatio, expectedRatio] of [
            [3, 2],
            [2, 2],
            [1.5, 1.5],
            [1, 1],
        ] as const) {
            Object.defineProperty(window, 'devicePixelRatio', {
                configurable: true,
                value: deviceRatio,
            })
            renderer['resize']()

            expect(renderer.canvas.width).toBe(
                Math.floor(window.innerWidth * expectedRatio),
            )
            expect(renderer.canvas.height).toBe(
                Math.floor(window.innerHeight * expectedRatio),
            )
            expect(renderer.canvas.style.width).toBe(`${window.innerWidth}px`)
            expect(renderer.rtsCamera.camera.aspect).toBe(
                window.innerWidth / window.innerHeight,
            )
        }
    } finally {
        if (devicePixelRatio)
            Object.defineProperty(window, 'devicePixelRatio', devicePixelRatio)
        else Reflect.deleteProperty(window, 'devicePixelRatio')
        renderer.destroy()
    }
})
