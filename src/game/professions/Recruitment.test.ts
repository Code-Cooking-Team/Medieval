import { BarracksActor } from '+game/actors/buildings/barracks/BarracksActor'
import { HunterHutActor } from '+game/actors/buildings/hunterHut/HunterHutActor'
import { WoodCampActor } from '+game/actors/buildings/woodCamp/WoodCampActor'
import { HumanActor } from '+game/actors/units/human/HumanActor'
import { PICKUP_TICKS } from '+game/const'
import { type BuildingActor } from '+game/core/BuildingActor'
import { buildingSurfaceId } from '+game/core/buildingSurfaces'
import { Game } from '+game/Game'
import { HumanPlayer } from '+game/player/HumanPlayer'
import { ProfessionType } from '+game/professions/types'
import { Tile, WallTile } from '+game/world/Tile'
import { World } from '+game/world/World'

import { expect, test } from 'bun:test'

function fixture() {
    const player = new HumanPlayer()
    const game = new Game(
        new World(
            Array.from({ length: 42 }, () =>
                Array.from({ length: 52 }, () => new Tile()),
            ),
        ),
        [player],
    )
    const unit = game.spawnActor(HumanActor, player, [34, 20])!
    return { game, player, unit }
}

async function tickUntil(game: Game, done: () => boolean, afterTick?: () => void) {
    for (let i = 0; i < 100 && !done(); i++) {
        game.tick()
        afterTick?.()
        await Bun.sleep(1)
    }
    expect(done()).toBe(true)
}

test.each([
    [HunterHutActor, ProfessionType.Hunter, 'spear'],
    [WoodCampActor, ProfessionType.Woodcutter, 'hatchet'],
    [BarracksActor, ProfessionType.Guardian, 'sword'],
] as const)(
    'collects equipment from the rotated building before becoming a %s',
    async (Building, type, weapon) => {
        const { game, player, unit } = fixture()
        const building = game.spawnActor<BuildingActor>(Building, player, [18, 19], 1)!
        const entrance = building.recruitment!.destination()!
        const visited = new Set<string>()

        expect(building.interact([unit])).toBe(true)
        expect(unit.profession).toBeUndefined()
        expect(unit.getEquippedItem('Hands')).toBeNull()

        await tickUntil(
            game,
            () => unit.lastAction?.kind === 'pickup',
            () => {
                if (unit.surface) visited.add(unit.surface)
                expect(unit.profession).toBeUndefined()
            },
        )
        expect(unit.standingPosition).toEqual({ ...entrance, surface: entrance.surface })
        if (Building === BarracksActor) {
            expect(visited.has(buildingSurfaceId(building, 0))).toBe(true)
            expect(unit.surface).toBe(buildingSurfaceId(building, 1))
        }

        for (let i = 0; i < PICKUP_TICKS - 1; i++) game.tick()
        expect(unit.getEquippedItem('Hands')).toBeNull()
        game.tick()
        expect(unit.profession?.type).toBe(type)
        expect(unit.getEquippedItem('Hands')).toBe(weapon)
    },
)

test('resumes a pending assignment after loading a game', async () => {
    const { game, player, unit } = fixture()
    const camp = game.spawnActor(WoodCampActor, player, [18, 19], 3)!
    camp.interact([unit])
    await tickUntil(game, () => unit.hasPath())

    const restored = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    const savedUnit = restored.getActorById(unit.id) as HumanActor
    expect(savedUnit.profession).toBeUndefined()
    await tickUntil(
        restored,
        () => savedUnit.profession?.type === ProfessionType.Woodcutter,
    )
    expect(savedUnit.getEquippedItem('Hands')).toBe('hatchet')
})

test('a later move order cancels the equipment pickup', async () => {
    const { game, player, unit } = fixture()
    const hut = game.spawnActor(HunterHutActor, player, [18, 19])!
    hut.interact([unit])
    await tickUntil(game, () => unit.lastAction?.kind === 'pickup')

    void unit.orderMoveTo([35, 20])
    await tickUntil(game, () => unit.position[0] === 35 && unit.position[1] === 20)
    expect(unit.toJSON().recruitmentBuildingId).toBeUndefined()
    expect(unit.profession).toBeUndefined()
    expect(unit.getEquippedItem('Hands')).toBeNull()
})

test('a blocked or demolished entrance cannot equip a worker', async () => {
    const { game, player, unit } = fixture()
    const hut = game.spawnActor(HunterHutActor, player, [18, 19])!
    const camp = game.spawnActor(WoodCampActor, player, [25, 30])!
    const entrance = hut.recruitment.destination()
    game.world.setTile([entrance.x, entrance.y], new WallTile())
    expect(hut.interact([unit])).toBe(true)
    await tickUntil(game, () => !unit.toJSON().recruitmentBuildingId)

    camp.interact([unit])
    await tickUntil(game, () => unit.lastAction?.kind === 'pickup')
    game.removeActor(camp)
    game.tick()
    expect(unit.toJSON().recruitmentBuildingId).toBeUndefined()
    expect(unit.profession).toBeUndefined()
    expect(unit.getEquippedItem('Hands')).toBeNull()
})
