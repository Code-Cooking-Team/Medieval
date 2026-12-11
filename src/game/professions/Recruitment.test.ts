import { BarracksActor } from '+game/actors/buildings/barracks/BarracksActor'
import { HunterHutActor } from '+game/actors/buildings/hunterHut/HunterHutActor'
import { WoodCampActor } from '+game/actors/buildings/woodCamp/WoodCampActor'
import { items } from '+game/actors/units/human/equipment'
import { HumanActor } from '+game/actors/units/human/HumanActor'
import { PICKUP_TICKS } from '+game/const'
import { type BuildingActor } from '+game/core/BuildingActor'
import { buildingSurfaceId } from '+game/core/buildingSurfaces'
import { Game } from '+game/Game'
import { HumanPlayer } from '+game/player/HumanPlayer'
import { GuardianProfession } from '+game/professions/GuardianProfession'
import { ProfessionType } from '+game/professions/types'
import { WoodcutterProfession } from '+game/professions/WoodcutterProfession'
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
        const normalMaxHp = unit.maxHp
        const visited = new Set<string>()

        expect(building.interact([unit])).toBe(true)
        expect(unit.profession).toBeUndefined()
        expect(unit.getEquippedItem('Hands')).toBeNull()
        expect(unit.getEquippedItem('Armor')).toBeNull()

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
        const guard = type === ProfessionType.Guardian
        expect(unit.getEquippedItem('Armor')).toBe(guard ? 'paddedArmor' : null)
        expect(unit.maxHp).toBe(normalMaxHp + (guard ? items.paddedArmor.healthBonus : 0))
        expect(unit.hp).toBe(unit.maxHp)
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

test('guard armor is counted once after re-equipping and loading, and comes off when changing jobs', () => {
    const { game, unit } = fixture()
    const baseHp = unit.maxHp
    const bonus = items.paddedArmor.healthBonus
    const guardian = new GuardianProfession(game, unit)
    unit.hit(18)
    unit.setProfession(guardian)
    unit.setProfession(guardian)
    expect(unit.maxHp).toBe(baseHp + bonus)
    expect(unit.hp).toBe(baseHp + bonus - 18)

    const restored = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    const guard = restored.getActorById(unit.id) as HumanActor
    expect(guard.getEquippedItem('Armor')).toBe('paddedArmor')
    expect(guard.maxHp).toBe(baseHp + bonus)
    expect(guard.hp).toBe(baseHp + bonus - 18)

    guard.setProfession(new WoodcutterProfession(restored, guard))
    expect(guard.getEquippedItem('Armor')).toBeNull()
    expect(guard.maxHp).toBe(baseHp)
    expect(guard.hp).toBe(baseHp - 18)
})

test('loads older guards with armor while leaving other saved combat gear intact', () => {
    const { game, unit, player } = fixture()
    const baseHp = unit.maxHp
    unit.setProfession(new GuardianProfession(game, unit))
    unit.equip('Armor', null)
    unit.hit(18)
    const civilian = game.spawnActor(HumanActor, player, [35, 20])!
    civilian.equip('Armor', 'paddedArmor')
    civilian.hit(10)

    const restored = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    const guard = restored.getActorById(unit.id) as HumanActor
    expect(guard.getEquippedItem('Armor')).toBe('paddedArmor')
    expect(guard.maxHp).toBe(baseHp + items.paddedArmor.healthBonus)
    expect(guard.hp).toBe(guard.maxHp - 18)
    const other = restored.getActorById(civilian.id) as HumanActor
    expect(other.getEquippedItem('Armor')).toBe('paddedArmor')
    expect(other.maxHp).toBe(civilian.maxHp)
    expect(other.hp).toBe(civilian.hp)
})
