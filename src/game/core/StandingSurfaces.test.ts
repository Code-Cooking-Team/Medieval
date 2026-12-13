import { config } from '+config'
import '+game/actors'
import { BarracksActor } from '+game/actors/buildings/barracks/BarracksActor'
import {
    GalleryActor,
    GalleryRenderer,
    GalleryStairsActor,
    StoneGalleryActor,
    StoneGalleryRenderer,
    StoneGalleryStairsActor,
} from '+game/actors/buildings/gallery/GalleryActor'
import { galleryHeight, galleryLinkPieces } from '+game/actors/buildings/gallery/galleryJoins'
import { GuildhallActor } from '+game/actors/buildings/guildhall/GuildhallActor'
import { StoneGateActor, StoneGateRenderer } from '+game/actors/buildings/stoneGate/StoneGateActor'
import { shallowStoneGateBlueprint } from '+game/actors/buildings/stoneGate/stoneGateBlueprint'
import { StoneWallActor, StoneWallRenderer } from '+game/actors/buildings/stoneWall/StoneWallActor'
import { boards } from '+game/actors/buildings/timberModel'
import { stoneDeckSurface, stoneWallMasonry } from '+game/actors/buildings/walls/wallLinkModels'
import { TimberGateActor } from '+game/actors/buildings/timberGate/TimberGateActor'
import { TimberGateRenderer } from '+game/actors/buildings/timberGate/TimberGateRenderer'
import { SmallRockActor } from '+game/actors/RockActor'
import { HumanActor } from '+game/actors/units/human/HumanActor'
import { Game } from '+game/Game'
import { HumanPlayer } from '+game/player/HumanPlayer'
import { createCliffShelfGeometry } from '+game/renderer/lib/createCliffShelfGeometry'
import { StandingSurfaceRenderer } from '+game/renderer/StandingSurfaceRenderer'
import { ActorType, type Position } from '+game/types'
import { getCliffShelves } from '+game/world/cliffShelves'
import { MeadowTile, StepTile, Tile, WallTile, WaterTile } from '+game/world/Tile'
import { World } from '+game/world/World'

import { expect, test } from 'bun:test'
import { Box3, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Vector3 } from 'three'

import { Pathfinding } from './Pathfinding'
import { TIMBER_GALLERY_HEIGHT, toStep } from './StandingSurfaces'

const flatWorld = () =>
    new World(
        Array.from({ length: 32 }, () =>
            Array.from({ length: 32 }, () =>
                Object.assign(new MeadowTile(), { height: 0 }),
            ),
        ),
    )

function fixture() {
    const player = new HumanPlayer()
    return { player, game: new Game(flatWorld(), [player]) }
}

test('walks up and down a rock, restores standing height from a save, and drops to restored ground on removal', async () => {
    const { game, player } = fixture()
    const rock = game.spawnActor(SmallRockActor, player, [12, 12])!
    const human = game.spawnActor(HumanActor, player, [11, 12])!
    const top = toStep([...game.pf.surfaces.all()][0]!)
    const order = await human.setPathTo(top)
    expect(order).toEqual([top])
    human.move()
    expect(human.standingPosition).toEqual(top)
    expect(game.world.getTile([12, 12]).height).toBe(0)
    expect(game.pf.surfaces.height(top)).toBeCloseTo(0.41)

    const loaded = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    const restored = loaded.getActorById(human.id) as HumanActor
    expect(restored.standingPosition).toEqual(top)
    expect(loaded.pf.surfaces.height(restored.standingPosition)).toBeCloseTo(0.41)

    await human.setPathTo([11, 12])
    human.move()
    expect(human.standingPosition).toEqual({ x: 11, y: 12, surface: undefined })

    const second = loaded.spawnActor(HumanActor, loaded.players[0]!, [11, 12])!
    await second.setPathTo(top)
    expect(second.hasPath()).toBe(true)
    loaded.removeActor(loaded.getActorById(rock.id)!)
    expect(second.hasPath()).toBe(false)
    expect(restored.surface).toBeUndefined()
    expect(restored.position).toEqual([12, 12])
    expect(loaded.world.getTile(restored.position).canWalk).toBe(true)
})

test('layered movement rejects solid sides, steep rises, and unlinked levels at the same coordinates', async () => {
    const pf = new Pathfinding(new World([[new Tile(), new Tile(), new Tile()]]))
    pf.surfaces.replace('object', [
        {
            id: 'lower',
            position: [1, 0],
            height: 0.9,
            ground: [[0, 0]],
            links: ['upper'],
        },
        { id: 'upper', position: [2, 0], height: 2.1, ground: [], links: ['lower'] },
    ])
    const lower = { x: 1, y: 0, surface: 'lower' }
    const upper = { x: 2, y: 0, surface: 'upper' }
    expect(pf.canMove({ x: 1, y: 0 }, lower)).toBe(false)
    expect(pf.canMove({ x: 2, y: 0 }, lower)).toBe(false)
    expect(pf.canMove(lower, upper)).toBe(false)
    expect(pf.canMove(upper, lower)).toBe(false)
    expect(await pf.findMovementPath({ x: 0, y: 0 }, upper)).toBeUndefined()
})

test('a designated surface can connect ground tiles separated by an obstacle', async () => {
    const pf = new Pathfinding(new World([[new Tile(), new WallTile(), new Tile()]]))
    pf.surfaces.replace('bridge', [
        {
            id: 'deck',
            position: [1, 0],
            height: 0.8,
            ground: [
                [0, 0],
                [2, 0],
            ],
            links: [],
        },
    ])
    const route = pf.findMovementPath({ x: 0, y: 0 }, { x: 2, y: 0 })
    pf.tick()
    expect(await route).toEqual([
        { x: 1, y: 0, surface: 'deck' },
        { x: 2, y: 0 },
    ])
})

test.each([0, 1, 2, 3])(
    'building layouts connect to their rotated approaches (%i)',
    async (rotation) => {
        for (const Building of [BarracksActor, GuildhallActor]) {
            const { game, player } = fixture()
            const building = game.spawnActor<BarracksActor | GuildhallActor>(
                Building,
                player,
                [16, 16],
                rotation,
            )!
            expect(building).toBeDefined()
            const surfaces = [...game.pf.surfaces.all()]
            const [startX, startY] = surfaces[0]!.ground[0]!
            const human = game.spawnActor(HumanActor, player, [startX, startY])!
            if (Building === GuildhallActor)
                expect(surfaces.filter(({ group }) => group)).toHaveLength(9)
            const destinations =
                Building === GuildhallActor
                    ? [surfaces[12]!, surfaces[13]!]
                    : [surfaces.at(-1)!]
            for (const destination of destinations) {
                const target = toStep(destination)
                const fromUpperFloor = !!human.surface
                const route = await human.setPathTo(target)
                if (fromUpperFloor) {
                    expect(route?.every((step) => step.surface)).toBe(true)
                    expect(route).toContainEqual(toStep(surfaces[14]!))
                    expect(game.world.getTile(surfaces[14]!.position).canWalk).toBe(true)
                }
                expect(route?.at(-1)).toEqual(target)
                while (human.hasPath()) human.move()
                expect(human.standingPosition).toEqual(target)
            }
            expect((await human.setPathTo([startX, startY]))?.at(-1)).toEqual({
                x: startX,
                y: startY,
            })
            game.removeActor(building)
            expect(human.surface).toBeUndefined()
            expect(human.hasPath()).toBe(false)
        }
    },
)

test('separate gallery modules join end to end with the stairs', async () => {
    const { game, player } = fixture()
    const stairs = game.spawnActor(GalleryStairsActor, player, [12, 15])!
    expect(game.pf.canStep([11, 13], [12, 13])).toBe(true)
    expect(game.pf.canStep([12, 13], [13, 13])).toBe(true)
    expect(game.pf.canStep([11, 15], [12, 15])).toBe(false)
    const gallery = game.spawnActor(GalleryActor, player, [12, 12])!
    game.spawnActor(GalleryActor, player, [12, 11])!
    const side = game.spawnActor(GalleryActor, player, [13, 11])!
    const human = game.spawnActor(HumanActor, player, [12, 17])!
    const target = toStep(game.pf.surfaces.get(`building:${gallery.id}:0`)!)
    const sideTarget = toStep(game.pf.surfaces.get(`building:${side.id}:0`)!)
    expect(game.pf.canMove(target, sideTarget)).toBe(true)
    const path = await human.setPathTo(target)
    expect(path?.map(({ x, y }) => [x, y])).toEqual(
        [16, 15, 14, 13, 12].map((y) => [12, y]),
    )
    game.removeActor(stairs)
    expect(human.hasPath()).toBe(false)
    expect(await human.setPathTo(target)).toBeUndefined()
})

test('units can reach a gallery beside the top of the stairs', async () => {
    const { game, player } = fixture()
    game.spawnActor(GalleryStairsActor, player, [12, 15])!
    const gallery = game.spawnActor(GalleryActor, player, [11, 13])!
    const human = game.spawnActor(HumanActor, player, [12, 17])!
    const target = toStep(game.pf.surfaces.get(`building:${gallery.id}:0`)!)

    const path = await human.setPathTo(target)
    expect(path?.map(({ x, y }) => [x, y])).toEqual([
        [12, 16],
        [12, 15],
        [12, 14],
        [12, 13],
        [11, 13],
    ])
})

test('a diagonal gallery join adds decking and lets units cross after loading', async () => {
    const { game, player } = fixture()
    game.spawnActor(GalleryStairsActor, player, [12, 15])!
    const first = game.spawnActor(GalleryActor, player, [12, 12])!
    game.world.getTile([13, 11]).height = 0.35
    const last = game.spawnActor(GalleryActor, player, [13, 11], 1)!
    const human = game.spawnActor(HumanActor, player, [12, 17])!
    const end = toStep(game.pf.surfaces.get(`building:${last.id}:0`)!)
    const start = toStep(game.pf.surfaces.get(`building:${first.id}:0`)!)
    expect((await human.setPathTo(end))?.slice(-2)).toEqual([start, end])

    const loaded = Game.fromJSON(game.toJSON())
    const restored = loaded.getActorById(human.id) as HumanActor
    while (restored.hasPath()) restored.move()
    expect(restored.standingPosition).toEqual(end)
    expect(await loaded.pf.findMovementPath(end, start)).toEqual([start])

    const renderer = new GalleryRenderer(loaded, loaded.players[0] as HumanPlayer)
    renderer.init()
    await Promise.resolve()
    const frame = { elapsedTime: 0, deltaTime: 0 }
    const camera = new PerspectiveCamera()
    renderer.render(frame, camera)
    const ts = config.renderer.tileSize
    const ray = new Raycaster(
        new Vector3(12.62 * ts, 1, 11.62 * ts),
        new Vector3(0, -1, 0),
    )
    renderer.group.updateMatrixWorld(true)
    const height =
        (loaded.pf.surfaces.height(start)! + loaded.pf.surfaces.height(end)!) / 2
    for (const offset of [0, 0.44 / Math.SQRT2]) {
        ray.ray.origin.set((12.5 + offset) * ts, 1, (11.5 + offset) * ts)
        expect(ray.intersectObjects(renderer.getSolidMeshes(), false)[0]?.point.y)
            .toBeCloseTo(height * ts, 2)
    }
    ray.ray.origin.set(12.62 * ts, 1, 11.62 * ts)

    loaded.removeActor(loaded.getActorById(first.id)!)
    await Promise.resolve()
    renderer.render(frame, camera)
    expect(loaded.pf.canMove(end, start)).toBe(false)
    expect(ray.intersectObjects(renderer.getSolidMeshes(), false)).toEqual([])
    renderer.destroy()
})

test('a double diagonal timber gallery covers the tile enclosed by its decks', async () => {
    const { game, player } = fixture()
    for (const position of [[12, 12], [13, 13], [12, 14], [11, 13]] as Position[]) {
        game.spawnActor(GalleryActor, player, position)
    }
    const renderer = new GalleryRenderer(game, player)
    renderer.init()
    await Promise.resolve()
    renderer.render({ elapsedTime: 0, deltaTime: 0 }, new PerspectiveCamera())
    renderer.group.updateMatrixWorld(true)
    const ts = config.renderer.tileSize
    const ray = new Raycaster(new Vector3(12 * ts, 1, 13 * ts), new Vector3(0, -1, 0))
    expect(ray.intersectObjects(renderer.getSolidMeshes(), false)[0]?.point.y)
        .toBeCloseTo(TIMBER_GALLERY_HEIGHT * ts, 3)
    renderer.destroy()
})

test('diagonal gallery spans use timber at mixed joins in either direction', () => {
    const link = { dx: 1, dz: 1, rise: 0.5 }
    const timberFirst = galleryLinkPieces(link, ActorType.Gallery, ActorType.StoneGallery)
    const stoneFirst = galleryLinkPieces(
        { dx: -1, dz: -1, rise: -link.rise },
        ActorType.StoneGallery,
        ActorType.Gallery,
    )
    expect(timberFirst.map(({ mesh }) => mesh.material)).toEqual(boards)
    expect(stoneFirst.map(({ mesh }) => mesh.material)).toEqual(boards)
    expect(galleryLinkPieces(link, ActorType.StoneGallery, ActorType.StoneGallery)
        .map(({ mesh }) => mesh.material)).toEqual([stoneWallMasonry, stoneDeckSurface])
})

test('parallel stone and timber galleries join at a straight timber edge below the stone deck', async () => {
    const { game, player } = fixture()
    for (const x of [11, 12, 13]) {
        game.spawnActor(StoneGalleryActor, player, [x, 12])
        game.spawnActor(GalleryActor, player, [x, 13])
    }
    const renderers = [new StoneGalleryRenderer(game, player), new GalleryRenderer(game, player)]
    for (const renderer of renderers) renderer.init()
    await Promise.resolve()
    for (const renderer of renderers) {
        renderer.render({ elapsedTime: 0, deltaTime: 0 }, new PerspectiveCamera())
        renderer.group.updateMatrixWorld(true)
    }
    const meshes = renderers.flatMap((renderer) => renderer.getSolidMeshes())
    const ts = config.renderer.tileSize
    const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
    for (const x of [11.4, 12, 12.4, 13]) {
        for (const z of [12.42, 12.6, 12.8]) {
            ray.ray.origin.set(x * ts, 1, z * ts)
            expect(ray.intersectObjects(meshes, false)[0]?.point.y)
                .toBeCloseTo(TIMBER_GALLERY_HEIGHT * ts, 3)
        }
    }
    for (const renderer of renderers) renderer.destroy()
})

test('stone gallery seals the ground across a diagonal and joins the walkable deck', async () => {
    const { game, player } = fixture()
    game.spawnActor(GalleryStairsActor, player, [12, 15])!
    const first = game.spawnActor(StoneGalleryActor, player, [12, 12])!
    const second = game.spawnActor(StoneGalleryActor, player, [13, 11])!
    const timber = game.spawnActor(GalleryActor, player, [14, 11])!
    const human = game.spawnActor(HumanActor, player, [12, 17])!
    const step = (id: string) => toStep(game.pf.surfaces.get(`building:${id}:0`)!)

    expect(game.pf.canStep([11, 12], [12, 12])).toBe(false)
    expect(game.pf.canStep([12, 11], [13, 12])).toBe(false)
    expect((await human.setPathTo(step(timber.id)))?.slice(-3)).toEqual([
        step(first.id), step(second.id), step(timber.id),
    ])

    const loaded = Game.fromJSON(game.toJSON())
    expect(loaded.getActorById(first.id)).toBeInstanceOf(StoneGalleryActor)
    expect(loaded.pf.canStep([12, 11], [13, 12])).toBe(false)

    const renderer = new StoneGalleryRenderer(loaded, loaded.players[0] as HumanPlayer)
    renderer.init()
    await Promise.resolve()
    renderer.render({ elapsedTime: 0, deltaTime: 0 }, new PerspectiveCamera())
    renderer.group.updateMatrixWorld(true)
    const ts = config.renderer.tileSize
    const ray = new Raycaster(
        new Vector3(11.9 * ts, (TIMBER_GALLERY_HEIGHT * ts) / 2, 10.9 * ts),
        new Vector3(1, 0, 1).normalize(),
    )
    expect(ray.intersectObjects(renderer.getSolidMeshes(), false)).not.toHaveLength(0)
    renderer.destroy()
})

test('stone galleries cover the gap to wall coping on straight runs and at a turn', async () => {
    const { game, player } = fixture()
    const first = game.spawnActor(StoneWallActor, player, [12, 12])!
    const second = game.spawnActor(StoneWallActor, player, [13, 12])!
    game.spawnActor(StoneWallActor, player, [14, 13])!
    game.spawnActor(StoneWallActor, player, [15, 14])!
    for (const [x, z] of [[12, 13], [13, 13], [14, 14], [15, 15]] as const) {
        game.spawnActor(StoneGalleryActor, player, [x, z])
    }

    const renderer = new StoneGalleryRenderer(game, player)
    renderer.init()
    await Promise.resolve()
    const frame = { elapsedTime: 0, deltaTime: 0 }
    const camera = new PerspectiveCamera()
    renderer.render(frame, camera)
    renderer.group.updateMatrixWorld(true)

    const ts = config.renderer.tileSize
    const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
    const deck = galleryHeight(ActorType.StoneGallery) * ts
    const hit = (x: number, z: number) => {
        ray.ray.origin.set(x * ts, 1, z * ts)
        return ray.intersectObjects(renderer.getSolidMeshes(), false)[0]?.point.y
    }
    expect(hit(11.8, 12.5)).toBeCloseTo(deck, 3)
    expect(hit(12.5, 12.5)).toBeCloseTo(deck, 3)
    expect(hit(13.45, 12.75)).toBeCloseTo(deck, 3)
    expect(hit(14.55, 14.05)).toBeCloseTo(deck, 3)

    game.removeActor(first)
    game.removeActor(second)
    renderer.render(frame, camera)
    renderer.group.updateMatrixWorld(true)
    expect(hit(12.5, 12.5)).toBeUndefined()
    renderer.destroy()
})

test('a double stone wall has a filled crown and flush sides between its posts', async () => {
    const { game, player } = fixture()
    for (const [x, z] of [[12, 12], [13, 12], [12, 13], [13, 13], [14, 13], [14, 14]] as const) {
        game.spawnActor(StoneWallActor, player, [x, z])
    }
    const renderer = new StoneWallRenderer(game, player)
    renderer.init()
    await Promise.resolve()
    renderer.render({ elapsedTime: 0, deltaTime: 0 }, new PerspectiveCamera())
    renderer.group.updateMatrixWorld(true)

    const ts = config.renderer.tileSize
    const vertical = new Raycaster(new Vector3(12.5 * ts, 1, 12.5 * ts), new Vector3(0, -1, 0))
    const meshes = renderer.getSolidMeshes()
    const deck = galleryHeight(ActorType.StoneGallery) * ts
    expect(vertical.intersectObjects(meshes, false)[0]?.point.y).toBeCloseTo(deck, 3)
    vertical.ray.origin.set(13.29 * ts, 1, 13.71 * ts)
    expect(vertical.intersectObjects(meshes, false)[0]?.point.y).toBeCloseTo(deck, 3)

    const side = new Raycaster(new Vector3(0, ts, 14.5 * ts), new Vector3(0, 0, -1))
    // The aligned faces beneath the coping are at the same depth at a post and between them.
    const hit = (x: number) => {
        side.ray.origin.x = x * ts
        return side.intersectObjects(meshes, false)[0]?.point.z
    }
    expect(hit(12)).toBeCloseTo(hit(12.5)!, 3)
    renderer.destroy()
})

test('stone stairs reach the gallery at the height and width of the wall coping', async () => {
    const { game, player } = fixture()
    const stairs = game.spawnActor(StoneGalleryStairsActor, player, [12, 15])!
    const gallery = game.spawnActor(StoneGalleryActor, player, [12, 12])!
    const wall = game.spawnActor(StoneWallActor, player, [13, 12])!
    const human = game.spawnActor(HumanActor, player, [12, 17])!
    const deck = game.pf.surfaces.get(`building:${gallery.id}:0`)!
    const landing = game.pf.surfaces.get(`building:${stairs.id}:3`)!

    expect(landing.height).toBe(deck.height)
    expect(game.pf.canStep([11, 16], [12, 16])).toBe(false)
    expect((await human.setPathTo(toStep(deck)))?.map(({ x, y }) => [x, y])).toEqual(
        [16, 15, 14, 13, 12].map((y) => [12, y]),
    )

    const galleryModel = gallery.blueprint.getPlaceholder()
    const wallModel = wall.blueprint.getPlaceholder()
    await Promise.all([galleryModel.promise, wallModel.promise])
    const galleryBounds = new Box3().setFromObject(galleryModel.model)
    wallModel.model.updateMatrixWorld(true)
    const parts = wallModel.model.children[0]!.children
    const coping = parts
        .map((part) => new Box3().setFromObject(part))
        .sort((a, b) => b.getSize(new Vector3()).x - a.getSize(new Vector3()).x)[0]!
    expect(galleryBounds.max.y).toBeCloseTo(coping.max.y, 6)
    expect(galleryBounds.getSize(new Vector3()).x).toBeCloseTo(coping.getSize(new Vector3()).x, 6)
    expect(Game.fromJSON(game.toJSON()).getActorById(stairs.id)).toBeInstanceOf(
        StoneGalleryStairsActor,
    )
})

test('diagonal galleries cannot join across a rise taller than a step', async () => {
    const { game, player } = fixture()
    const first = game.spawnActor(GalleryActor, player, [12, 12])!
    const tile = game.world.getTile([13, 11])
    tile.height = 1.2
    const last = game.spawnActor(GalleryActor, player, [13, 11])!
    const start = toStep(game.pf.surfaces.get(`building:${first.id}:0`)!)
    const end = toStep(game.pf.surfaces.get(`building:${last.id}:0`)!)
    expect(game.pf.canMove(start, end)).toBe(false)
    expect(await game.pf.findMovementPath(start, end)).toBeUndefined()
})

test('units can cross above and below a rotated timber gate', async () => {
    const { game, player } = fixture()
    game.spawnActor(GalleryStairsActor, player, [12, 17])!
    const gate = game.spawnActor(TimberGateActor, player, [12, 13], 1)!
    const gallery = game.spawnActor(GalleryActor, player, [12, 11])!
    const human = game.spawnActor(HumanActor, player, [12, 19])!
    const target = toStep(game.pf.surfaces.get(`building:${gallery.id}:0`)!)

    const path = await human.setPathTo(target)
    expect(path?.slice(-4).map(({ surface }) => surface)).toEqual([
        `building:${gate.id}:2`,
        `building:${gate.id}:1`,
        `building:${gate.id}:0`,
        target.surface,
    ])
    expect(game.pf.canStep([11, 13], [12, 13])).toBe(true)
    expect(game.pf.canStep([12, 13], [13, 13])).toBe(true)
})

test('stone gate connects raised galleries, with a closable arch and front-only battlements', async () => {
    const { game, player } = fixture()
    game.spawnActor(StoneGalleryStairsActor, player, [13, 17])!
    const gate = game.spawnActor(StoneGateActor, player, [12, 13], 1)!
    const gallery = game.spawnActor(StoneGalleryActor, player, [13, 11])!
    const human = game.spawnActor(HumanActor, player, [13, 19])!
    const target = toStep(game.pf.surfaces.get(`building:${gallery.id}:0`)!)
    const gateWalk = [
        `building:${gate.id}:2`,
        `building:${gate.id}:1`,
        `building:${gate.id}:0`,
        target.surface,
    ]
    expect((await human.setPathTo(target))?.slice(-4).map(({ surface }) => surface))
        .toEqual(gateWalk)
    expect(game.pf.canStep([11, 13], [12, 13])).toBe(true)
    expect(game.pf.canStep([12, 13], [13, 13])).toBe(true)
    expect(game.pf.canStep([13, 13], [14, 13])).toBe(true)
    expect(game.world.getTile([13, 13]).buildingId).toBe(gate.id)
    expect(game.world.getTile([13, 12]).buildingId).toBe(gate.id)
    expect(game.world.getTile([13, 12]).canWalk).toBe(false)
    expect(game.pf.surfaces.get(`building:${gate.id}:1`)?.position).toEqual([13, 13])
    expect(gate.setOpen(false)).toBe(true)
    expect(game.pf.canStep([11, 13], [12, 13])).toBe(false)
    expect((await human.setPathTo(target))?.slice(-4).map(({ surface }) => surface))
        .toEqual(gateWalk)

    const restored = Game.fromJSON(game.toJSON())
    const restoredGate = restored.getActorById(gate.id) as StoneGateActor
    expect(restoredGate).toBeInstanceOf(StoneGateActor)
    expect(restoredGate.open).toBe(false)
    expect(restoredGate.setOpen(true)).toBe(true)
    expect(restored.pf.canStep([11, 13], [12, 13])).toBe(true)

    const renderer = new StoneGateRenderer(restored, restored.players[0] as HumanPlayer)
    renderer.init()
    renderer.group.updateMatrixWorld(true)
    const ts = config.renderer.tileSize
    const ray = new Raycaster(new Vector3(11 * ts, ts, 13 * ts), new Vector3(1, 0, 0), 0, 3 * ts)
    const meshes = renderer.getSolidMeshes()
    expect(ray.intersectObjects(meshes, false)).toEqual([])
    ray.far = Infinity
    ray.ray.direction.set(0, -1, 0)
    const deck = restored.pf.surfaces.get(`building:${gate.id}:1`)!.height * ts
    ray.ray.origin.set(13 * ts, 1, 13 * ts)
    expect(ray.intersectObjects(meshes, false)[0]?.point.y).toBeCloseTo(deck, 6)
    ray.ray.origin.x = 11.58 * ts
    expect(ray.intersectObjects(meshes, false)[0]?.point.y).toBeGreaterThan(deck)
    ray.ray.origin.x = 12.72 * ts
    expect(ray.intersectObjects(meshes, false)[0]?.point.y).toBeCloseTo(deck, 6)
    renderer.destroy()
})

test('a saved one-row stone gate keeps the tile behind it available to another building', () => {
    class OldStoneGate extends StoneGateActor {
        public blueprint = shallowStoneGateBlueprint
    }
    const { game, player } = fixture()
    const gate = game.spawnActor(OldStoneGate, player, [12, 12])!
    const wall = game.spawnActor(StoneWallActor, player, [12, 11])!
    const save = game.toJSON()
    const oldGate = save.actors.find(({ id }) => id === gate.id)! as ReturnType<typeof gate.toJSON>
    delete oldGate.depth

    const restored = Game.fromJSON(save)
    expect(restored.pf.surfaces.get(`building:${gate.id}:1`)?.position).toEqual([12, 12])
    expect(restored.world.getTile([12, 11]).buildingId).toBe(wall.id)
    restored.removeActor(restored.getActorById(gate.id)!)
    expect(restored.world.getTile([12, 11]).buildingId).toBe(wall.id)
})

test('closing a timber gate blocks two ground tiles and preserves its raised deck', () => {
    const { game, player } = fixture()
    const gate = game.spawnActor(TimberGateActor, player, [12, 13], 1)!
    const human = game.spawnActor(HumanActor, player, [11, 13])!
    const front = game.world.getTile([11, 13])

    expect(gate.setOpen(false)).toBe(false)
    expect(gate.open).toBe(true)
    human.position = [10, 13]
    expect(gate.setOpen(false)).toBe(true)
    expect(game.world.getTile([11, 13]).canWalk).toBe(false)
    expect(game.world.getTile([12, 13]).canWalk).toBe(false)
    expect(game.pf.canStep([10, 13], [11, 13])).toBe(false)
    const left = toStep(game.pf.surfaces.get(`building:${gate.id}:0`)!)
    const middle = toStep(game.pf.surfaces.get(`building:${gate.id}:1`)!)
    expect(game.pf.canMove(left, middle)).toBe(true)

    const restored = Game.fromJSON(game.toJSON())
    const restoredGate = restored.getActorById(gate.id) as TimberGateActor
    expect(restoredGate.open).toBe(false)
    expect(restored.world.getTile([11, 13]).canWalk).toBe(false)
    expect(restored.world.getTile([12, 13]).canWalk).toBe(false)
    restored.removeActor(restoredGate)
    expect(restored.world.getTile([11, 13]).canWalk).toBe(true)
    expect(restored.world.getTile([12, 13]).canWalk).toBe(true)

    expect(gate.setOpen(true)).toBe(true)
    expect(game.world.getTile([11, 13])).toBe(front)
    expect(game.pf.canStep([11, 13], [12, 13])).toBe(true)
})

test('the gate shows intermediate poses even after a stalled render frame', () => {
    const { game, player } = fixture()
    const gate = game.spawnActor(TimberGateActor, player, [12, 13])!
    const renderer = new TimberGateRenderer(game, player)
    renderer.init()
    try {
        const model = renderer.getPortraitModel(gate)!
        const leaf = model.getObjectByName('gate-leaf-1')!
        const openAngle = leaf.rotation.y

        gate.setOpen(false)
        renderer.render({ deltaTime: 1.5, elapsedTime: 1.5 })
        expect(leaf.rotation.y).toBeLessThan(openAngle)
        expect(leaf.rotation.y).toBeGreaterThan(-Math.PI)

        for (let frame = 1; frame <= 80; frame++) {
            renderer.render({ deltaTime: 1 / 60, elapsedTime: 1.5 + frame / 60 })
        }
        expect(leaf.rotation.y).toBeCloseTo(-Math.PI)
    } finally {
        renderer.destroy()
    }
})

test('the raised marker receives movement clicks near the edge of the square', () => {
    const { game } = fixture()
    const position = [5, 5] as const
    game.pf.surfaces.replace('deck', [
        { id: 'deck', position: [...position], height: 2.4, ground: [], links: [] },
    ])
    const renderer = new StandingSurfaceRenderer(game.pf.surfaces)
    const size = config.renderer.tileSize
    const raycaster = new Raycaster(
        new Vector3(5.47 * size, 10 * size, 5 * size),
        new Vector3(0, -1, 0),
    )
    const previous = config.debug.standingSurfaceMarkers
    try {
        for (const value of [undefined, true, false] as const) {
            if (value === undefined) {
                Reflect.deleteProperty(config.debug, 'standingSurfaceMarkers')
            } else {
                config.debug.standingSurfaceMarkers = value
            }
            expect(renderer.pick(raycaster)).toEqual({ x: 5, y: 5, surface: 'deck' })
            expect(renderer.group.children[0]?.visible).toBe(value === true)
        }
    } finally {
        config.debug.standingSurfaceMarkers = previous
        renderer.destroy()
    }
})

test.each([2, 3])(
    'a %i-wide cliff shelf stays visible and has no walkable surface',
    async (size) => {
        const world = new World(
            Array.from({ length: 16 }, () =>
                Array.from({ length: 16 }, (_, x) =>
                    Object.assign(
                        x < 7
                            ? new StepTile()
                            : size === 2 && x >= 9
                              ? new WaterTile()
                              : new Tile(),
                        {
                            height: x < 7 ? 5 : 0,
                        },
                    ),
                ),
            ),
        )
        const pf = new Pathfinding(world)
        const [shelf] = getCliffShelves(world)
        expect(shelf?.tops).toHaveLength(size ** 2)
        expect([...pf.surfaces.all()]).toHaveLength(0)
        const geometry = createCliffShelfGeometry(world, 1)
        const material = new MeshBasicMaterial()
        const mesh = new Mesh(geometry, material)
        for (const {
            position: [x, y],
            height,
        } of shelf!.tops) {
            const raycaster = new Raycaster(new Vector3(x, 10, y), new Vector3(0, -1, 0))
            expect(raycaster.intersectObject(mesh)[0]?.point.y).toBeCloseTo(height)
            const target = { x, y, surface: `cliff:${x},${y}` }
            expect(await pf.findMovementPath({ x: 7, y: 1 }, target)).toBeUndefined()
        }
        geometry.dispose()
        material.dispose()
    },
)

test('loads old walkable cliff tiles as blocked and moves stranded units to safe ground', () => {
    const { game, player } = fixture()
    const unit = game.spawnActor(HumanActor, player, [8, 8])!
    unit.path = [{ x: 9, y: 8 }]
    const saved = game.toJSON()
    const legacyCliff = { ...new StepTile().toJSON(), height: 5, canWalk: true }
    for (let y = 7; y <= 9; y++) {
        for (let x = 7; x <= 9; x++) saved.world.tiles[y]![x] = legacyCliff
    }
    const restored = Game.fromJSON(saved)
    const human = restored.getActorById(unit.id) as HumanActor
    expect(restored.world.getTile([8, 8]).canWalk).toBe(false)
    expect(restored.pf.canStandOnGround(human.position)).toBe(true)
    expect(human.hasPath()).toBe(false)
})
