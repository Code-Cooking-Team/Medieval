import '+game/actors'
import { BarracksActor } from '+game/actors/buildings/barracks/BarracksActor'
import { GuildhallActor } from '+game/actors/buildings/guildhall/GuildhallActor'
import { HouseActor } from '+game/actors/buildings/house/HouseActor'
import { StakewallActor } from '+game/actors/buildings/stakewall/StakewallActor'
import { StoneWallActor } from '+game/actors/buildings/stoneWall/StoneWallActor'
import { WoodCampActor } from '+game/actors/buildings/woodCamp/WoodCampActor'
import { TreeActor } from '+game/actors/flora/tree/TreeActor'
import { HumanActor } from '+game/actors/units/human/HumanActor'
import { PICKUP_TICKS } from '+game/const'
import { Game } from '+game/Game'
import { HumanPlayer } from '+game/player/HumanPlayer'
import { type BuilderProfession } from '+game/professions/BuilderProfession'
import { GuardianProfession } from '+game/professions/GuardianProfession'
import { type WoodcutterProfession } from '+game/professions/WoodcutterProfession'
import { ActorType, type Position } from '+game/types'
import { ImportantFootpathTile, InsideTile, Tile, WallTile } from '+game/world/Tile'
import { World } from '+game/world/World'

import { expect, test } from 'bun:test'

import { type ConstructionSiteActor } from './ConstructionSiteActor'
import { type ConstructionType } from './costs'

const fixture = () => {
    const player = new HumanPlayer()
    const world = new World(
        Array.from({ length: 42 }, () => Array.from({ length: 52 }, () => new Tile())),
    )
    const game = new Game(world, [player])
    const human = game.spawnActor(HumanActor, player, [15, 21])!
    const camp = game.spawnActor(WoodCampActor, player, [10, 20])!
    const sites = (type: ConstructionType, positions: Position[], rotation = 0) => {
        expect(
            game.placeConstructionSites(
                human,
                type,
                positions.map((position) => ({ position })),
                rotation,
            ),
        ).toBe(true)
        return game.findActorsByType(
            ActorType.ConstructionSite,
        ) as ConstructionSiteActor[]
    }
    return { game, player, human, camp, sites }
}

function tickUntil(game: Game, done: () => boolean) {
    for (let tick = 0; tick < 200 && !done(); tick++) game.tick()
    expect(done()).toBe(true)
}

test('reserves the rotated footprint and completes a house after partial deliveries and reload', () => {
    const { game, human, camp, sites, player } = fixture()
    const [house] = sites(ActorType.House, [[24, 20]], 1) as [ConstructionSiteActor]
    expect(game.spawnActor(HouseActor, player, [28, 22])).toBeUndefined()
    expect(
        game.placeConstructionSites(
            human,
            ActorType.Stakewall,
            [{ position: [30, 20] }, { position: [28, 20] }],
            0,
        ),
    ).toBe(false)
    expect(game.findActorsByType(ActorType.ConstructionSite)).toEqual([house])

    const builder = human.profession as BuilderProfession
    expect(human.getEquippedItem('Hands')).toBe('hammer')
    camp.collectTree(200)
    tickUntil(game, () => human.lastAction?.kind === 'pickup')
    for (let i = 0; i < PICKUP_TICKS - 1; i++) game.tick()
    expect(builder.carriedWood).toBe(0)
    expect(camp.woodStock).toBe(200)
    game.tick()
    expect(builder.carriedWood).toBe(150)
    expect(camp.woodStock).toBe(50)
    tickUntil(game, () => house.deliveredWood > 0)
    expect(house.deliveredWood).toBe(2)
    expect(builder.carriedWood).toBe(148)
    expect(human.lastAction?.kind).toBe('build')
    expect(game.getConstructionWorkSpots(house)).toContainEqual({
        position: human.position,
        target: human.lastAction!.target,
    })
    expect(house.hp).toBe(house.maxHp)
    game.tick()
    expect(house.deliveredWood).toBe(4)
    expect(builder.carriedWood).toBe(146)
    tickUntil(game, () => house.deliveredWood === 150)
    tickUntil(game, () => house.deliveredWood === 200)
    expect(camp.woodStock).toBe(0)
    camp.collectTree(175)
    tickUntil(game, () => builder.carriedWood === 100)

    const loaded = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    const loadedHuman = loaded.getActorById(human.id) as HumanActor
    const loadedBuilder = loadedHuman.profession as BuilderProfession
    const loadedHouse = loaded.getActorById(house.id) as ConstructionSiteActor
    expect(loadedBuilder.queue).toEqual([house.id])
    expect(loadedBuilder.carriedWood).toBe(100)
    expect(loadedHouse.isAssignedTo(loadedBuilder)).toBe(true)
    expect(loadedHouse.deliveredWood).toBe(200)
    expect((loaded.getActorById(camp.id) as WoodCampActor).woodStock).toBe(75)
    tickUntil(loaded, () => loadedBuilder.queue.length === 0)
    const completed = loaded.findActorsByType(ActorType.House)[0] as HouseActor
    expect(completed.position).toEqual(house.position)
    expect(completed.rotation).toBe(1)
    expect(completed.traits).toHaveLength(1)
    expect(loaded.world.getTile(completed.getSpawnPosition()).canWalk).toBe(true)
})

test('skips an unreachable site, then retries it after the next site completes', () => {
    const { game, human, camp, sites } = fixture()
    const [blocked, reachable] = sites(ActorType.Stakewall, [
        [31, 20],
        [18, 20],
    ]) as [ConstructionSiteActor, ConstructionSiteActor]
    const barrier = game.world.tiles.map((row, y) => ({
        position: [28, y] as Position,
        tile: row[28]!,
    }))
    game.world.setMultipleTiles((set) =>
        barrier.forEach(({ position }) => set(position, new WallTile())),
    )
    camp.collectTree(60)
    tickUntil(game, () => !game.getActorById(reachable.id))
    expect(blocked.deliveredWood).toBe(0)
    expect((human.profession as BuilderProfession).queue).toEqual([blocked.id])
    game.world.setMultipleTiles((set) =>
        barrier.forEach(({ position, tile }) => set(position, tile)),
    )
    tickUntil(game, () => !game.getActorById(blocked.id))
    expect(camp.woodStock).toBe(0)
})

test('reassigns existing progress and returns a load after the last site is removed', () => {
    const { game, player, human, camp, sites } = fixture()
    const [site] = sites(ActorType.House, [[24, 20]]) as [ConstructionSiteActor]
    camp.collectTree(150)
    tickUntil(game, () => site.deliveredWood === 150)
    const previousBuilder = human.profession as BuilderProfession
    human.setProfession(new GuardianProfession(game, human))
    expect(site.isAssignedTo(previousBuilder)).toBe(false)

    const replacement = game.spawnActor(HumanActor, player, [16, 23])!
    expect(site.interact([replacement])).toBe(true)
    expect(site.isAssignedTo(replacement.profession as BuilderProfession)).toBe(true)
    expect(site.deliveredWood).toBe(150)
    camp.collectTree(150)
    const builder = replacement.profession as BuilderProfession
    tickUntil(game, () => builder.carriedWood === 150)
    game.removeActor(site)
    expect(builder.queue).toEqual([])
    expect(game.world.getTile(site.position).previousTile).toBeUndefined()
    tickUntil(game, () => replacement.lastAction?.kind === 'dropWood')
    for (let i = 0; i < PICKUP_TICKS - 1; i++) game.tick()
    expect(builder.carriedWood).toBe(150)
    expect(camp.woodStock).toBe(0)
    game.tick()
    expect(builder.carriedWood).toBe(0)
    expect(camp.woodStock).toBe(150)
    expect(game.findActorsByType(ActorType.House)).toHaveLength(0)
})

test('two builders can share a site without duplicating it in either queue', () => {
    const { game, player, human, sites } = fixture()
    const [site] = sites(ActorType.Stakewall, [[19, 20]]) as [ConstructionSiteActor]
    human.position = [18, 20]
    const second = game.spawnActor(HumanActor, player, [20, 20])!
    expect(site.interact([second])).toBe(true)
    expect(site.interact([second])).toBe(true)
    const firstBuilder = human.profession as BuilderProfession
    const secondBuilder = second.profession as BuilderProfession
    expect(firstBuilder.queue).toEqual([site.id])
    expect(secondBuilder.queue).toEqual([site.id])

    firstBuilder.carriedWood = 15
    secondBuilder.carriedWood = 15
    tickUntil(game, () => !!human.lastAction && !!second.lastAction)
    expect(human.position).not.toEqual(second.position)
    for (const worker of [human, second]) {
        expect(worker.lastAction?.target).toEqual(site.position)
        expect(
            Math.abs(worker.position[0] - site.position[0]) +
                Math.abs(worker.position[1] - site.position[1]),
        ).toBe(1)
    }
    tickUntil(game, () => !game.getActorById(site.id))
    expect(firstBuilder.queue).toEqual([])
    expect(secondBuilder.queue).toEqual([])
})

test('a stakewall site reserves its footprint while keeping the tile walkable', () => {
    const { game, player, human, sites } = fixture()
    const position: Position = [19, 20]
    const terrain = game.world.getTile(position)
    const [site] = sites(ActorType.Stakewall, [position]) as [ConstructionSiteActor]
    expect(game.world.getTile(position)).toBe(terrain)
    expect(game.world.getTile(position).canWalk).toBe(true)
    expect(game.canPlaceBuildings(site.blueprint, [position], 0)).toBe(false)

    const walker = game.spawnActor(HumanActor, player, [18, 20])!
    walker.path = [
        { x: 19, y: 20 },
        { x: 20, y: 20 },
    ]
    walker.move()
    walker.move()
    expect(walker.position).toEqual([20, 20])

    const builder = human.profession as BuilderProfession
    expect(site.deliver(builder, 30)).toBe(30)
    expect(game.world.getTile(position).canWalk).toBe(false)
    walker.path = [{ x: 19, y: 20 }]
    walker.move()
    expect(walker.position).toEqual([20, 20])
})

test('a completed stone wall blocks movement, survives reload and can be removed', () => {
    const { game, human, sites } = fixture()
    const position: Position = [19, 20]
    const [site] = sites(ActorType.StoneWall, [position]) as [ConstructionSiteActor]
    expect(game.world.getTile(position).canWalk).toBe(true)
    site.deliver(human.profession as BuilderProfession, site.remainingWood)

    const loaded = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    const [wall] = loaded.findActorsByType(ActorType.StoneWall)
    expect(wall).toBeInstanceOf(StoneWallActor)
    expect(wall?.position).toEqual(position)
    expect(loaded.world.getTile(position).canWalk).toBe(false)
    loaded.removeActor(wall!)
    expect(loaded.world.getTile(position).canWalk).toBe(true)
})

test('loads unfinished legacy footprints as walkable terrain', () => {
    const { game, human, sites } = fixture()
    const [site] = sites(ActorType.Stakewall, [[19, 20]]) as [ConstructionSiteActor]
    const snapshot = game.toJSON()
    delete snapshot.constructionTerrainDeferred
    snapshot.world.tiles[20]![19] = new WallTile(
        game.world.getTile(site.position),
    ).toJSON()

    const loaded = Game.fromJSON(snapshot)
    const loadedSite = loaded.getActorById(site.id) as ConstructionSiteActor
    const builder = (loaded.getActorById(human.id) as HumanActor)
        .profession as BuilderProfession
    expect(loaded.world.getTile(site.position).canWalk).toBe(true)
    expect(loadedSite.isAssignedTo(builder)).toBe(true)
    expect(loaded.canPlaceBuildings(loadedSite.blueprint, [site.position], 0)).toBe(false)
})

test('grades the footprint and nearby slope, then restores the terrain after loading', () => {
    const { game, player } = fixture()
    const naturalHeight = (x: number) => (x - 27) * 0.42
    game.world.forEachTile((tile, [x]) => {
        if (x >= 20) tile.height = naturalHeight(x)
    })
    const first = game.spawnActor(HouseActor, player, [27, 22], 0, 18)!
    const height = (x: number) => game.world.getTile([x, 22]).height
    expect(height(27)).toBe(0)
    expect(height(31)).toBeGreaterThan(0)
    expect(height(31)).toBeLessThan(naturalHeight(31))
    expect(height(32)).toBeLessThan(naturalHeight(32))
    expect(height(34)).toBeLessThan(naturalHeight(34))
    expect(height(36)).toBe(naturalHeight(36))

    const second = game.spawnActor(HouseActor, player, [38, 22])!
    const loaded = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    const secondEdge = loaded.world.getTile([33, 22]).height
    loaded.removeActor(loaded.getActorById(first.id)!)
    expect(loaded.world.getTile([33, 22]).height).toBe(secondEdge)
    loaded.removeActor(loaded.getActorById(second.id)!)
    for (let x = 21; x <= 46; x++) {
        expect(loaded.world.getTile([x, 22]).height).toBeCloseTo(naturalHeight(x))
    }
})

test('the same building seed repeats its uneven grading along a uniform slope', () => {
    const apron = (seed: number) => {
        const { game, player } = fixture()
        game.world.forEachTile((tile, [x]) => {
            if (x >= 20) tile.height = (x - 27) * 0.42
        })
        game.spawnActor(HouseActor, player, [27, 22], 0, seed)
        return Array.from(
            { length: 8 },
            (_, i) => game.world.getTile([32, 18 + i]).height,
        )
    }
    const first = apron(18)
    expect(Math.max(...first) - Math.min(...first)).toBeGreaterThan(0.03)
    expect(apron(18)).toEqual(first)
    expect(apron(19)).not.toEqual(first)
})

test('a barracks can wrap around a tree and a barrier in its open corner', () => {
    const { game, player } = fixture()
    const treePosition: Position = [36, 25]
    const treeGround = game.world.getTile(treePosition)
    const tree = game.spawnActor(TreeActor, player, treePosition)!
    expect(game.spawnActor(WoodCampActor, player, treePosition)).toBeUndefined()
    const wall = new WallTile()
    game.world.setTile([37, 25], wall)

    const barracks = game.spawnActor(BarracksActor, player, [32, 22])
    expect(barracks).toBeDefined()
    expect(game.getActorById(tree.id)).toBe(tree)
    expect(game.world.getTile(treePosition)).toBe(treeGround)
    expect(game.world.getTile([37, 25])).toBe(wall)
    expect(game.world.getTile([37, 25]).canWalk).toBe(false)
    const interior = game.world.getTile([30, 22])
    expect(interior).toBeInstanceOf(InsideTile)
    expect(interior.canWalk).toBe(true)
    expect(interior.canBuild).toBe(false)
})

test('adjacent houses preserve each wall when their paths overlap', () => {
    const { game, player } = fixture()
    const first = game.spawnActor(HouseActor, player, [27, 22])!
    expect(game.spawnActor(HouseActor, player, [34, 22])).toBeUndefined()

    const snapshot = JSON.parse(JSON.stringify(game.toJSON()))
    delete snapshot.buildingTerrainOwners
    for (const row of snapshot.world.tiles) {
        for (const tile of row) delete tile.buildingId
    }
    const loaded = Game.fromJSON(snapshot)
    const second = loaded.spawnActor(HouseActor, loaded.players[0]!, [35, 22])!
    expect(second).toBeDefined()
    expect(loaded.world.getTile([30, 18]).buildingId).toBe(first.id)
    expect(loaded.world.getTile([31, 18]).buildingId).toBe(second.id)
    expect(loaded.world.getTile([30, 18]).canWalk).toBe(false)

    loaded.removeActor(loaded.getActorById(first.id)!)
    expect(loaded.world.getTile([31, 18]).canWalk).toBe(false)
    loaded.removeActor(second)
    expect(loaded.world.getTile([31, 18]).canWalk).toBe(true)
    expect(loaded.world.getTile([31, 18]).previousTile).toBeUndefined()
})

test('group placement converts every worker and appends the same ordered sites', () => {
    const { game, player, human, sites } = fixture()
    const [previous] = sites(ActorType.Stakewall, [[19, 20]])
    const second = game.spawnActor(HumanActor, player, [16, 23])!
    second.setProfession(new GuardianProfession(game, second))
    player.selectActors([human, second])
    player.selectBuilding(ActorType.Stakewall, [human, second])
    expect(
        game.placeConstructionSites(
            player.constructionBuilders,
            ActorType.Stakewall,
            [{ position: [21, 20] }, { position: [22, 20] }],
            0,
        ),
    ).toBe(true)
    const ids = game.findActorsByType(ActorType.ConstructionSite).map((site) => site.id)
    expect((human.profession as BuilderProfession).queue).toEqual(ids)
    expect((second.profession as BuilderProfession).queue).toEqual(
        ids.filter((id) => id !== previous!.id),
    )
    expect(second.getEquippedItem('Hands')).toBe('hammer')
    game.removeActor(human)
    expect(player.constructionBuilders).toEqual([second])
    expect(player.selectedBuilding).toBe(ActorType.Stakewall)
    player.unselectBuilding()
    expect(player.constructionBuilders).toEqual([])
})

test.each([0, 1, 2, 3])(
    'a Guildhall starts full with a walkable delivery point at rotation %i',
    (rotation) => {
        const { game, player } = fixture()
        const hall = game.spawnActor(GuildhallActor, player, [34, 20], rotation)!
        expect(hall.woodStock).toBe(500)
        expect(hall.meatStock).toBe(300)
        for (const position of hall.getDeliveryPositions()) {
            expect(game.world.hasTile(position)).toBeInstanceOf(ImportantFootpathTile)
        }
        expect(hall.collectTree(10)).toBe(0)
        expect(hall.collectMeat(10)).toBe(0)
    },
)

test.each([0, 1, 2, 3])(
    'the Wood Camp stockyard is reachable at rotation %i',
    (rotation) => {
        const { game, player } = fixture()
        const camp = game.spawnActor(WoodCampActor, player, [34, 20], rotation)!
        for (const position of camp.getDeliveryPositions()) {
            expect(
                game.pf.findRoute([25, 20], [{ target: camp, positions: [position] }]),
            ).toBeDefined()
        }
    },
)

test('builders and woodcutters use the remaining wood point when others are blocked', async () => {
    const { game, camp, human, player, sites } = fixture()
    const [site] = sites(ActorType.Stakewall, [[23, 20]]) as [ConstructionSiteActor]
    const points = camp.getDeliveryPositions()
    const open = points.at(-1)!
    game.world.setMultipleTiles((set) => {
        for (const point of points) {
            if (point !== open) set(point, new WallTile())
        }
    })
    camp.collectTree(30)
    const builder = human.profession as BuilderProfession
    tickUntil(game, () => builder.carriedWood > 0)
    expect(human.position).toEqual(open)
    tickUntil(game, () => !game.getActorById(site.id))

    const worker = game.spawnActor(HumanActor, player, [17, 18])!
    camp.recruitment.equip(worker)
    const woodcutter = worker.profession as WoodcutterProfession
    woodcutter.fromJSON({ ...woodcutter.toJSON(), collectedTreeHP: 50 })
    for (let tick = 0; tick < 100 && woodcutter.hasWood; tick++) {
        game.tick()
        await Bun.sleep(1)
    }
    expect(camp.woodStock).toBe(50)
    expect(worker.position).toEqual(open)
})

test('builders use Guildhall wood and a reassigned woodcutter refills it after reload', async () => {
    const { game, player, camp, sites } = fixture()
    const hall = game.spawnActor(GuildhallActor, player, [34, 20], 1)!
    const [house] = sites(ActorType.House, [[24, 20]]) as [ConstructionSiteActor]
    tickUntil(game, () => house.deliveredWood > 0)
    expect(hall.woodStock).toBe(350)

    const worker = game.spawnActor(HumanActor, player, [41, 20])!
    camp.recruitment.equip(worker)
    const woodcutter = worker.profession as WoodcutterProfession
    woodcutter.fromJSON({ ...woodcutter.toJSON(), collectedTreeHP: 20 })
    expect(hall.interact([worker])).toBe(true)
    expect(worker.profession).toBe(woodcutter)

    const loaded = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    const savedHall = loaded.getActorById(hall.id) as GuildhallActor
    expect(savedHall.woodStock).toBe(350)
    expect(savedHall.meatStock).toBe(300)
    for (let tick = 0; tick < 40 && savedHall.woodStock === 350; tick++) {
        loaded.tick()
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
    expect(savedHall.woodStock).toBe(370)
})

test('spawning a wall line publishes one terrain update and blocks the route', async () => {
    const player = new HumanPlayer()
    const world = new World(
        Array.from({ length: 3 }, () => Array.from({ length: 5 }, () => new Tile())),
    )
    const game = new Game(world, [player])
    const updates: number[] = []
    world.emitter.on('tailUpdate', () => {
        updates.push(world.tileRevision)
    })
    const placements = [0, 1, 2].map((y) => ({ position: [2, y] as Position }))
    expect(game.spawnActors(StakewallActor, player, placements, 0)).toBe(true)
    expect(updates).toEqual([])
    await Promise.resolve()
    expect(updates).toEqual([3])

    const across = game.pf.findPath([1, 1], [3, 1])
    game.pf.tick()
    expect(await across).toBeUndefined()

    game.removeActor(game.findActorsByType(ActorType.Stakewall)[1]!)
    const through = game.pf.findPath([1, 1], [3, 1])
    game.pf.tick()
    expect(await through).toEqual([
        { x: 2, y: 1 },
        { x: 3, y: 1 },
    ])
})
