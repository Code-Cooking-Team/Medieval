import { RTSCamera } from '+game/core/RTSCamera'
import { Game } from '+game/Game'
import type { Renderer } from '+game/Renderer'
import { Tile } from '+game/world/Tile'
import { World } from '+game/world/World'

import { expect, mock, test } from 'bun:test'
import { Scene } from 'three'

import { TerrainInteractions } from './TerrainInteractions'

test.each([
    ['primary pointer', 0, true, 'pointerdown'],
    ['secondary pointer', 2, true, 'pointerdown'],
    [
        'held Ctrl with a secondary pointer event missing the modifier',
        2,
        false,
        'pointerdown',
    ],
    ['held Ctrl with only a context menu event', 2, false, 'contextmenu'],
] as const)(
    'picking an elevation through %s gives camera controls back to the map',
    (_name, button, ctrlKey, type) => {
        const canvas = document.createElement('canvas')
        const elevation = document.createElement('input')
        elevation.type = 'number'
        document.body.append(canvas, elevation)
        const game = new Game(
            new World(
                Array.from({ length: 10 }, () =>
                    Array.from({ length: 10 }, () => new Tile()),
                ),
            ),
            [],
        )
        const rtsCamera = new RTSCamera(canvas)
        rtsCamera.camera.position.set(0, 2, 2)
        rtsCamera.camera.lookAt(0, 0, 0)
        rtsCamera.init()
        const renderer = {
            canvas,
            rtsCamera,
            scene: new Scene(),
            groundDistance: () => Math.sqrt(8),
        } as unknown as Renderer
        const interactions = new TerrainInteractions(game, renderer)
        const onPick = mock((_height: number) => {})
        interactions.setBrush(
            { tool: 'flatten', size: 1, noise: 0, strength: 0.4, targetHeight: 4 },
            { armed: false, onPick },
        )

        try {
            elevation.focus()
            expect(document.activeElement).toBe(elevation)
            if (!ctrlKey) {
                elevation.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Control',
                        code: 'ControlLeft',
                        bubbles: true,
                    }),
                )
                expect(canvas.style.cursor).toBe('copy')
            }
            canvas.dispatchEvent(
                new PointerEvent(type, {
                    button,
                    buttons: button === 2 ? 2 : 1,
                    pointerType: 'mouse',
                    isPrimary: true,
                    ctrlKey,
                    cancelable: true,
                    clientX: window.innerWidth / 2,
                    clientY: window.innerHeight / 2,
                }),
            )
            expect(onPick).toHaveBeenCalledWith(0)
            if (type === 'pointerdown') {
                canvas.dispatchEvent(
                    new MouseEvent('contextmenu', {
                        button: 2,
                        cancelable: true,
                        ctrlKey,
                        clientX: window.innerWidth / 2,
                        clientY: window.innerHeight / 2,
                    }),
                )
                expect(onPick).toHaveBeenCalledTimes(1)
            }
            expect(game.world.tileRevision).toBe(0)
            expect(document.activeElement).toBe(canvas)
            if (!ctrlKey) {
                canvas.dispatchEvent(
                    new KeyboardEvent('keyup', {
                        key: 'Control',
                        code: 'ControlLeft',
                        bubbles: true,
                    }),
                )
                expect(canvas.style.cursor).toBe('crosshair')
            }

            const before = rtsCamera.camera.position.clone()
            const direction = rtsCamera.camera.quaternion.clone()
            canvas.dispatchEvent(
                new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }),
            )
            rtsCamera.render({ deltaTime: 0.016, elapsedTime: 1 })
            expect(rtsCamera.camera.position.equals(before)).toBe(false)
            expect(rtsCamera.camera.quaternion.equals(direction)).toBe(true)
            canvas.dispatchEvent(
                new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }),
            )
            canvas.dispatchEvent(
                new KeyboardEvent('keydown', { code: 'KeyQ', bubbles: true }),
            )
            rtsCamera.render({ deltaTime: 0.016, elapsedTime: 1 })
            expect(rtsCamera.camera.quaternion.equals(direction)).toBe(false)
        } finally {
            interactions.destroy()
            rtsCamera.destroy()
            canvas.remove()
            elevation.remove()
        }
    },
)

test.each([
    ['raise', 'Control', 'secondary click', 2, -1, false],
    ['lower', 'Control', 'secondary click', 2, 1, false],
    ['raise', 'Meta', 'primary click', 0, -1, false],
    ['lower', 'Meta', 'primary click', 0, 1, false],
    ['raise', 'Control', 'context menu only', 2, -1, true],
] as const)(
    'inverts %s with %s through %s and restores the brush afterward',
    (tool, key, _input, button, direction, contextOnly) => {
        const canvas = document.createElement('canvas')
        canvas.setPointerCapture = () => {}
        canvas.hasPointerCapture = () => false
        const game = new Game(
            new World(
                Array.from({ length: 10 }, () =>
                    Array.from({ length: 10 }, () => new Tile()),
                ),
            ),
            [],
        )
        const rtsCamera = new RTSCamera(canvas)
        rtsCamera.camera.position.set(0, 2, 2)
        rtsCamera.camera.lookAt(0, 0, 0)
        const renderer = {
            canvas,
            rtsCamera,
            scene: new Scene(),
            groundDistance: () => Math.sqrt(8),
        } as unknown as Renderer
        const interactions = new TerrainInteractions(game, renderer)
        interactions.setBrush({ tool, size: 1, noise: 0, strength: 0.4 })
        const position: [number, number] = [5, 5]
        const press = (type: 'pointerdown' | 'pointerup', button: number) =>
            canvas.dispatchEvent(
                new PointerEvent(type, {
                    pointerId: 1,
                    pointerType: 'mouse',
                    isPrimary: true,
                    button,
                    buttons: type === 'pointerup' ? 0 : button === 2 ? 2 : 1,
                    clientX: window.innerWidth / 2,
                    clientY: window.innerHeight / 2,
                }),
            )
        try {
            window.dispatchEvent(
                new KeyboardEvent('keydown', { key, code: key + 'Left' }),
            )
            if (!contextOnly) {
                press('pointerdown', button)
                press('pointerup', button)
            }
            if (button === 2) {
                canvas.dispatchEvent(
                    new MouseEvent('contextmenu', {
                        button,
                        cancelable: true,
                        clientX: window.innerWidth / 2,
                        clientY: window.innerHeight / 2,
                    }),
                )
            }
            expect(game.world.getTile(position).height).toBeCloseTo(direction * 0.8)
            window.dispatchEvent(new KeyboardEvent('keyup', { key, code: key + 'Left' }))
            press('pointerdown', 0)
            expect(game.world.getTile(position).height).toBeCloseTo(0)
        } finally {
            interactions.destroy()
        }
    },
)
