import '+game/actors'
import { GuildhallActor } from '+game/actors/buildings/guildhall/GuildhallActor'
import { HunterHutActor } from '+game/actors/buildings/hunterHut/HunterHutActor'
import { BoarActor } from '+game/actors/units/boars/BoarActor'
import { DeerActor } from '+game/actors/units/deer/DeerActor'
import { HumanActor } from '+game/actors/units/human/HumanActor'
import { PICKUP_TICKS } from '+game/const'
import { corpseLifetimeMs } from '+game/core/Corpse'
import { Game } from '+game/Game'
import { HumanPlayer } from '+game/player/HumanPlayer'
import { NaturePlayer } from '+game/player/NaturePlayer'
import { landedLifetime } from '+game/projectiles/Projectiles'
import { ActorType, type Position } from '+game/types'
import { Tile, WallTile } from '+game/world/Tile'
import { World } from '+game/world/World'

import { afterEach, expect, mock, spyOn, test } from 'bun:test'

import { type HunterProfession, spearWindupTicks } from './HunterProfession'

const fixture = () => {
    const player = new HumanPlayer()
    const nature = new NaturePlayer()
    const world = new World(
        Array.from({ length: 40 }, () => Array.from({ length: 52 }, () => new Tile())),
    )
    const game = new Game(world, [player, nature])
    const hut = game.spawnActor(HunterHutActor, player, [10, 10])!
    const human = game.spawnActor(HumanActor, player, [10, 16])!
    hut.recruitment.equip(human)
    const hunter = human.profession as HunterProfession
    const deer = () => game.spawnActor(DeerActor, nature, [12, 16])!
    return { game, player, nature, hut, human, hunter, deer }
}

function tickUntil(game: Game, done: () => boolean, limit = 240) {
    for (let i = 0; i < limit && !done(); i++) game.tick()
    expect(done()).toBe(true)
}

function throwSpear(hunter: HumanActor) {
    for (let i = 0; i <= spearWindupTicks; i++) hunter.tick()
}

afterEach(() => {
    mock.restore()
})

test('assigns only living owned humans and equips a spear without losing an existing load', () => {
    const { game, hut, human, hunter } = fixture()
    expect(human.getEquippedItem('Hands')).toBe('spear')
    expect(hunter.hutId).toBe(hut.id)
    hunter.carriedMeat = 20
    hut.recruitment.equip(human)
    expect(human.profession).toBe(hunter)
    expect(hunter.carriedMeat).toBe(20)
    const outsider = game.spawnActor(HumanActor, new HumanPlayer(), [20, 20])!
    expect(hut.interact([outsider])).toBe(false)
    expect(outsider.profession).toBeUndefined()
    human.hp = 0
    expect(hut.interact([human])).toBe(false)
})

test('a single spear kills a deer, then the hunter walks over, gathers meat, and delivers it', () => {
    const { game, hut, human, hunter, deer } = fixture()
    const prey = deer()
    spyOn(Math, 'random').mockReturnValue(0)
    throwSpear(human)
    expect(human.lastAction?.kind).toBe('throw')
    expect(prey.hp).toBe(prey.maxHp)
    expect(hunter.carriedMeat).toBe(0)
    expect(hut.meatStock).toBe(0)

    game.tick()
    expect(prey.isDead()).toBe(true)
    expect(game.getActorById(prey.id)).toBeUndefined()
    expect(hunter.carriedMeat).toBe(0)
    const corpse = game.corpses.get(prey.id)!
    expect(corpse.meat).toBe(20)
    expect(game.projectiles.shots).toHaveLength(0)
    tickUntil(game, () => human.lastAction?.kind === 'pickup')
    expect(
        Math.abs(human.position[0] - prey.position[0]) +
            Math.abs(human.position[1] - prey.position[1]),
    ).toBeLessThanOrEqual(1)
    for (let i = 0; i < PICKUP_TICKS - 1; i++) game.tick()
    expect(hunter.carriedMeat).toBe(0)
    expect(corpse.meat).toBe(20)
    game.tick()
    expect(hunter.carriedMeat).toBe(20)
    expect(corpse.meat).toBe(0)
    expect(game.corpses.get(prey.id)).toBe(corpse)
    tickUntil(game, () => hut.meatStock === 20)
    expect(hunter.carriedMeat).toBe(0)
})

test('takes one step per tick, then winds up for four ticks before releasing the spear', () => {
    const { game, human, deer } = fixture()
    const prey = deer()
    prey.position = [26, 16]
    spyOn(Math, 'random').mockReturnValue(0)
    for (let x = 11; x <= 13; x++) {
        human.tick()
        expect(human.position).toEqual([x, 16])
        expect(game.projectiles.shots).toHaveLength(0)
    }
    human.tick()
    expect(human.position).toEqual([14, 16])
    expect(human.lastAction?.kind).toBe('aimSpear')
    expect(game.projectiles.shots).toHaveLength(0)
    for (let i = 0; i < 3; i++) {
        game.tick(250)
        expect(human.position).toEqual([14, 16])
        expect(human.lastAction?.kind).toBe('aimSpear')
        expect(game.projectiles.shots).toHaveLength(0)
    }
    game.tick(250)
    expect(human.lastAction?.kind).toBe('throw')
    expect(game.projectiles.shots[0]?.duration).toBeCloseTo(0.5)
    expect(prey.isDead()).toBe(false)
    game.tick(250)
    expect(prey.isDead()).toBe(false)
    game.tick(250)
    expect(prey.isDead()).toBe(true)
})

test('a fast miss still requires a full four-tick cooldown before the next windup', () => {
    const { game, human } = fixture()
    const opponent = game.spawnActor(HumanActor, new HumanPlayer(), [12, 16])!
    human.setTarget(opponent)
    spyOn(Math, 'random').mockReturnValue(0.99)
    throwSpear(human)
    const miss = game.projectiles.shots[0]!

    for (let i = 0; i < 3; i++) {
        game.tick()
        expect(human.lastAction?.kind).toBe('throw')
        expect(game.projectiles.shots).toEqual([miss])
    }
    expect(miss.landed).toBe(true)
    game.tick()
    expect(human.lastAction?.kind).toBe('aimSpear')
    expect(game.projectiles.shots).toEqual([miss])

    for (let i = 0; i < 3; i++) {
        game.tick()
        expect(game.projectiles.shots).toEqual([miss])
    }
    game.tick()
    expect(human.lastAction?.kind).toBe('throw')
    expect(game.projectiles.shots.some((shot) => shot !== miss)).toBe(true)
})

test('loading a game preserves the remaining throw cooldown', () => {
    const { game, human, deer } = fixture()
    const prey = deer()
    prey.position = [22, 16]
    spyOn(Math, 'random').mockReturnValue(0.99)
    throwSpear(human)
    game.tick()

    const loaded = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    const restored = loaded.getActorById(human.id) as HumanActor
    loaded.tick()
    loaded.tick()
    expect(restored.lastAction).toBeUndefined()
    loaded.tick()
    expect(restored.lastAction?.kind).toBe('aimSpear')
})

test('the same roll hits nearby but misses at throw range, where the spear lands and expires', () => {
    const { game, human, hunter, deer } = fixture()
    const prey = deer()
    prey.position = [22, 16]
    spyOn(Math, 'random').mockReturnValue(0.65)
    throwSpear(human)
    const miss = game.projectiles.shots[0]!
    expect(miss.target).toBeUndefined()
    expect(miss.landing.z).not.toBe(prey.position[1])
    expect(miss.duration).toBeGreaterThan(0.5)
    game.projectiles.tick(1000, () => true)
    expect(miss.landed).toBe(true)
    expect(game.projectiles.shots).toEqual([miss])
    expect(prey.hp).toBe(prey.maxHp)
    expect(hunter.carriedMeat).toBe(0)

    prey.position = [15, 16]
    for (let i = 0; i < spearWindupTicks - 1; i++) human.tick()
    throwSpear(human)
    const hit = game.projectiles.shots[1]!
    expect(hit.target).toBe(prey)
    expect(hit.duration).toBeLessThan(miss.duration)
    game.tick(landedLifetime * 1000)
    expect(prey.isDead()).toBe(true)
    expect(game.projectiles.shots).toHaveLength(0)
})

test.each([
    { advantage: 2, roll: 0.75, hits: true },
    { advantage: 0, roll: 0.75, hits: false },
    { advantage: 0, roll: 0.55, hits: true },
    { advantage: -2, roll: 0.55, hits: false },
])(
    'a height advantage of $advantage changes the result of a $roll roll',
    ({ advantage, roll, hits }) => {
        const { game, human, deer } = fixture()
        const prey = deer()
        prey.position = [18, 16]
        for (let x = 10; x <= 18; x++) {
            game.world.getTile([x, 16]).height = 2 + advantage * ((18 - x) / 8)
        }
        spyOn(Math, 'random').mockReturnValue(roll)
        throwSpear(human)

        const shot = game.projectiles.shots[0]!
        expect(shot.target).toBe(hits ? prey : undefined)
        game.tick(750)
        expect(prey.isDead()).toBe(hits)
        expect(shot.landed).toBe(!hits)
    },
)

test.each([
    { advantage: 4, distance: 16, aims: true },
    { advantage: 0, distance: 16, aims: false },
    { advantage: 0, distance: 10, aims: true },
    { advantage: -4, distance: 10, aims: false },
])(
    'starts aiming at $distance tiles with a height advantage of $advantage only if in range',
    ({ advantage, distance, aims }) => {
        const { human, game, deer } = fixture()
        const prey = deer()
        const targetX = human.position[0] + distance
        prey.position = [targetX, 16]
        for (let x = 10; x <= targetX; x++) {
            game.world.getTile([x, 16]).height =
                4 + advantage * ((targetX - x) / distance)
        }

        human.tick()

        expect(human.lastAction?.kind === 'aimSpear').toBe(aims)
        expect(human.position).toEqual(aims ? [10, 16] : [11, 16])
    },
)

test('shoots beyond the flat-ground range from a raised post without leaving it', () => {
    const { human, game, deer, hunter } = fixture()
    const distant = deer()
    distant.position = [35, 16]
    const lookout = {
        id: 'lookout',
        position: human.position,
        height: 4,
        ground: [],
        links: [],
    }
    game.pf.surfaces.replace('lookout', [lookout])
    human.surface = lookout.id
    human.tick()
    expect(hunter.preyId).toBeUndefined()
    expect(human.lastAction).toBeUndefined()

    const prey = deer()
    prey.position = [34, 16]
    spyOn(Math, 'random').mockReturnValue(0)
    tickUntil(game, () => game.projectiles.shots.length > 0)

    const shot = game.projectiles.shots[0]!
    expect(shot.target).toBe(prey)
    expect(shot.origin.y).toBeCloseTo(5.15)
    expect(shot.duration).toBeCloseTo(1)
    expect(human.standingPosition).toEqual({ x: 10, y: 16, surface: lookout.id })
})

test('cancels the throw if the target climbs out of range during the windup', () => {
    const { human, game, deer } = fixture()
    const prey = deer()
    prey.position = [22, 16]
    human.tick()
    expect(human.lastAction?.kind).toBe('aimSpear')

    prey.position = [24, 16]
    game.world.getTile(prey.position).height = 6
    human.tick()

    expect(human.lastAction).toBeUndefined()
    expect(game.projectiles.shots).toHaveLength(0)
})

test('even a point-blank throw can land away from the deer', () => {
    const { game, human, deer } = fixture()
    const prey = deer()
    prey.position = [...human.position]
    spyOn(Math, 'random').mockReturnValue(0.95)
    throwSpear(human)

    const miss = game.projectiles.shots[0]!
    expect(miss.target).toBeUndefined()
    expect([miss.landing.x, miss.landing.z]).not.toEqual(prey.position)
    game.tick(500)
    expect(miss.landed).toBe(true)
    expect(prey.hp).toBe(prey.maxHp)
})

test('a miss can kill another deer that moves onto the landing tile before impact', () => {
    const { game, human, hunter, nature, deer } = fixture()
    const prey = deer()
    prey.position = [22, 16]
    const bystander = game.spawnActor(DeerActor, nature, [24, 20])!
    spyOn(Math, 'random').mockReturnValue(0.85)
    throwSpear(human)
    const miss = game.projectiles.shots[0]!

    game.tick(250)
    expect(bystander.isDead()).toBe(false)
    bystander.position = [miss.landing.x, miss.landing.z]
    game.tick(500)

    expect(prey.hp).toBe(prey.maxHp)
    expect(bystander.isDead()).toBe(true)
    expect(hunter.carriedMeat).toBe(0)
    expect(game.corpses.get(bystander.id)?.meat).toBe(20)
    expect(game.projectiles.shots).toHaveLength(0)
})

test('a missed spear on an occupied tile damages one human and leaves the building intact', () => {
    const { game, human, player, deer } = fixture()
    const prey = deer()
    prey.position = [22, 16]
    spyOn(Math, 'random').mockReturnValue(0.85)
    throwSpear(human)
    const miss = game.projectiles.shots[0]!
    const landing: Position = [miss.landing.x, miss.landing.z]
    const building = game.spawnActor(HunterHutActor, player, landing)!
    const first = new HumanActor(game, player, landing)
    const second = new HumanActor(game, player, landing)
    first.hp = 1
    game.addActor(first)
    game.addActor(second)

    game.tick(750)

    expect(building.hp).toBe(building.maxHp)
    expect(first.isDead()).toBe(true)
    expect(second.hp).toBe(second.maxHp)
    expect(game.projectiles.shots).toHaveLength(0)
})

test('a missed spear can land on a building without damaging it', () => {
    const { game, human, player, deer } = fixture()
    const prey = deer()
    prey.position = [22, 16]
    spyOn(Math, 'random').mockReturnValue(0.85)
    throwSpear(human)
    const miss = game.projectiles.shots[0]!
    const building = game.spawnActor(HunterHutActor, player, [
        miss.landing.x,
        miss.landing.z,
    ])!

    game.tick(750)

    expect(building.hp).toBe(building.maxHp)
    expect(miss.landed).toBe(true)
})

test('a missed spear scares nearby deer on landing, and the herd settles again', () => {
    const { game, human, hunter, nature, deer } = fixture()
    const prey = deer()
    prey.position = [22, 16]
    const nearby = game.spawnActor(DeerActor, nature, [24, 20])!
    const far = game.spawnActor(DeerActor, nature, [33, 25])!
    spyOn(Math, 'random').mockReturnValue(0.85)
    throwSpear(human)
    const miss = game.projectiles.shots[0]!

    game.setTimeOfDay(0)
    hunter.preyId = undefined
    game.tick(250)
    expect(prey.isFleeing).toBe(false)
    expect(nearby.isFleeing).toBe(false)

    const distanceFromImpact = () =>
        Math.hypot(prey.position[0] - miss.landing.x, prey.position[1] - miss.landing.z)
    const initialDistance = distanceFromImpact()
    game.tick(500)
    expect(miss.landed).toBe(true)
    expect(prey.isFleeing).toBe(true)
    expect(nearby.isFleeing).toBe(true)
    expect(far.isFleeing).toBe(false)
    expect(distanceFromImpact()).toBeGreaterThan(initialDistance)

    for (let i = 0; i < 10; i++) game.tick()
    expect(prey.isFleeing).toBe(true)
    tickUntil(game, () => !prey.isFleeing && !nearby.isFleeing, 30)
})

test('hunts on an open map and returns the meat', () => {
    const { game, hut, deer } = fixture()
    const prey = deer()
    prey.position = [26, 20]
    spyOn(Math, 'random').mockReturnValue(0)
    tickUntil(game, () => hut.meatStock === 20)
    expect(game.getActorById(prey.id)).toBeUndefined()
})

test('hunts a closer boar and collects its meat after two throws', () => {
    const { game, nature, human, hunter, deer } = fixture()
    deer().position = [25, 16]
    const boar = game.spawnActor(BoarActor, nature, [20, 16])!
    const hit = spyOn(boar, 'hit')
    const launch = spyOn(game.projectiles, 'launch')
    spyOn(Math, 'random').mockReturnValue(0)

    throwSpear(human)
    expect(hunter.preyId).toBe(boar.id)
    expect(human.target).toBeUndefined()
    expect(game.projectiles.shots[0]?.target).toBe(boar)

    game.tick(500)
    expect(boar.isDead()).toBe(false)
    expect(boar.hp).toBe(boar.maxHp / 2)
    tickUntil(game, () => boar.isDead())
    expect(hit).toHaveBeenCalledTimes(2)
    expect(launch).toHaveBeenCalledTimes(2)
    expect(hit.mock.calls.map(([damage]) => damage)).toEqual([
        boar.maxHp / 2,
        boar.maxHp / 2,
    ])
    expect(human.isDead()).toBe(false)
    expect(hunter.carriedMeat).toBe(0)
    tickUntil(game, () => hunter.carriedMeat === 30)
})

test.each([
    [11, 16],
    [11, 17],
] as const)(
    'a boar that reaches adjacent tile (%i, %i) during windup is fought in melee',
    (x, y) => {
        const { game, human, nature } = fixture()
        const boar = game.spawnActor(BoarActor, nature, [17, 16])!

        human.tick()
        expect(human.lastAction?.kind).toBe('aimSpear')
        boar.position = [x, y]
        human.tick()
        expect(human.lastAction?.kind).toBe('attack')
        expect(boar.hp).toBe(boar.maxHp / 2)
        expect(game.projectiles.shots).toHaveLength(0)

        for (let i = 0; i < spearWindupTicks - 1; i++) game.tick()
        expect(boar.hp).toBe(boar.maxHp / 2)
        game.tick()
        expect(boar.isDead()).toBe(true)
        expect(game.projectiles.shots).toHaveLength(0)
    },
)

test('chooses a nearer deer over a farther boar', () => {
    const { game, human, hunter, nature, deer } = fixture()
    const prey = deer()
    game.spawnActor(BoarActor, nature, [20, 16])

    human.tick()

    expect(hunter.preyId).toBe(prey.id)
    expect(human.lastAction?.target).toEqual(prey.position)
})

test('a boar remains reserved while its hunter defends against it', () => {
    const { game, player, nature, hut, human, hunter, deer } = fixture()
    const second = game.spawnActor(HumanActor, player, [11, 16])!
    hut.recruitment.equip(second)
    const prey = deer()
    prey.position = [25, 16]
    const boar = game.spawnActor(BoarActor, nature, [14, 16])!

    human.tick()
    human.hit(5, boar)
    human.tick()
    second.tick()

    expect(human.target).toBe(boar)
    expect(hunter.preyId).toBe(boar.id)
    expect((second.profession as HunterProfession).preyId).toBe(prey.id)
})

test('retaliation interrupts pursuit and delivery without losing already carried meat', () => {
    const { game, nature, human, hunter, deer } = fixture()
    const prey = deer()
    prey.position = [26, 16]
    human.tick()
    expect(hunter.preyId).toBe(prey.id)
    hunter.carriedMeat = 20
    const boar = game.spawnActor(BoarActor, nature, [11, 16])!
    human.hit(5, boar)
    boar.hp = 1
    human.tick()
    expect(hunter.carriedMeat).toBe(20)
    expect(game.corpses.get(boar.id)?.meat).toBe(30)
    expect(human.target).toBeUndefined()
})

test('a second hunter selects a different deer while the first is pursuing its prey', () => {
    const { game, player, hut, human, hunter, deer } = fixture()
    const other = game.spawnActor(HumanActor, player, [11, 16])!
    hut.recruitment.equip(other)
    const second = other.profession as HunterProfession
    const firstDeer = deer()
    firstDeer.position = [25, 16]
    const secondDeer = deer()
    secondDeer.position = [30, 16]

    human.tick()
    other.tick()
    expect(hunter.preyId).toBe(firstDeer.id)
    expect(second.preyId).toBe(secondDeer.id)
})

test('a terrain order selects prey from the destination only after arrival', async () => {
    const { game, hut, human, hunter, deer } = fixture()
    const oldPrey = deer()
    const atDestination = deer()
    atDestination.position = [32, 16]
    spyOn(oldPrey, 'tick').mockImplementation(() => {})
    spyOn(atDestination, 'tick').mockImplementation(() => {})
    human.tick()
    expect(hunter.preyId).toBe(oldPrey.id)

    const destination: Position = [30, 16]
    const path = human.orderMoveTo(destination)
    for (let i = 0; i < 80 && hunter.preyId !== atDestination.id; i++) {
        game.tick()
        if (human.position[0] !== destination[0]) expect(hunter.preyId).toBeUndefined()
        await Bun.sleep(1)
    }
    expect(await path).toBeDefined()
    expect(human.position).toEqual(destination)
    expect(hunter.preyId).toBe(atDestination.id)
    expect(hunter.toJSON().workPosition).toEqual(destination)

    hunter.carriedMeat = 20
    human.position = hut.getDeliveryPosition()
    game.tick()
    expect(hut.meatStock).toBe(20)
    game.tick()
    expect(hunter.preyId).toBe(atDestination.id)
})

test('prioritizes the animal explicitly ordered and reserves it for one hunter', () => {
    const { game, player, hut, human, hunter, deer } = fixture()
    const other = game.spawnActor(HumanActor, player, [11, 16])!
    hut.recruitment.equip(other)
    const closer = deer()
    const ordered = deer()
    ordered.position = [21, 16]
    human.tick()
    expect(hunter.preyId).toBe(closer.id)

    expect(human.orderWorkOn(ordered)).toBe(true)
    expect(other.orderWorkOn(ordered)).toBe(false)
    human.tick()
    expect(human.lastAction?.target).toEqual(ordered.position)
    expect(hunter.preyId).toBe(ordered.id)
})

test('a move order cancels the windup and immediately makes the deer available', () => {
    const { game, player, hut, human, hunter, deer } = fixture()
    const other = game.spawnActor(HumanActor, player, [11, 16])!
    hut.recruitment.equip(other)
    const second = other.profession as HunterProfession
    const prey = deer()

    human.tick()
    expect(hunter.preyId).toBe(prey.id)
    expect(human.lastAction?.kind).toBe('aimSpear')
    void human.orderMoveTo([8, 16])
    expect(hunter.preyId).toBeUndefined()
    expect(human.lastAction).toBeUndefined()

    other.tick()
    expect(second.preyId).toBe(prey.id)
    expect(game.projectiles.shots).toHaveLength(0)
})

test('a restored game resolves duplicate deer assignments before either hunter releases a spear', () => {
    const { game, player, hut, human, hunter, deer } = fixture()
    const other = game.spawnActor(HumanActor, player, [11, 16])!
    hut.recruitment.equip(other)
    const second = other.profession as HunterProfession
    const prey = deer()
    hunter.preyId = second.preyId = prey.id

    const loaded = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    loaded.tick()
    const hunters = [human, other].map(
        (actor) => loaded.getActorById(actor.id) as HumanActor,
    )
    expect(hunters.filter((actor) => actor.lastAction?.kind === 'aimSpear')).toHaveLength(
        1,
    )
    expect(
        hunters.filter(
            (actor) => (actor.profession as HunterProfession).preyId === prey.id,
        ),
    ).toHaveLength(1)
    expect(loaded.projectiles.shots).toHaveLength(0)
})

test('one hunter harvests a carcass and leaves it empty for others', () => {
    const { game, player, hut, human, hunter, deer } = fixture()
    const other = game.spawnActor(HumanActor, player, [11, 16])!
    hut.recruitment.equip(other)
    const second = other.profession as HunterProfession
    const prey = deer()
    spyOn(Math, 'random').mockReturnValue(0)
    throwSpear(human)
    other.tick()
    expect(second.preyId).toBeUndefined()
    game.tick()
    expect(hunter.carriedMeat).toBe(0)
    tickUntil(game, () => hunter.carriedMeat === 20)
    expect(second.carriedMeat).toBe(0)
    expect(game.corpses.get(prey.id)?.meat).toBe(0)
    tickUntil(game, () => hut.meatStock === 20)
    for (let i = 0; i < 30; i++) game.tick()
    expect(second.carriedMeat).toBe(0)
    expect(hut.meatStock).toBe(20)
})

test('bodies are removed from play, survive a save, and expire without returning to play', () => {
    const { game, player, human, deer } = fixture()
    const prey = deer()
    player.selectActors([human])
    human.hit(human.hp)
    prey.hit(prey.hp)
    expect(player.selectedActors).toHaveLength(0)
    expect(game.getActorById(human.id)).toBeUndefined()
    expect(game.getActorById(prey.id)).toBeUndefined()
    game.tick(30_000)

    const restored = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    expect(restored.corpses.get(human.id)?.ageMs).toBe(30_000)
    expect(restored.corpses.get(prey.id)?.meat).toBe(20)
    expect(restored.findActorsByType(ActorType.Human, false)).toHaveLength(0)
    restored.tick(corpseLifetimeMs - 30_001)
    expect(restored.corpses.size).toBe(2)
    restored.tick(1)
    expect(restored.corpses.size).toBe(0)
})

test('full storage accepts only available space and retains the remainder until space opens', () => {
    const { game, hut, human, hunter } = fixture()
    hut.collectMeat(495)
    hunter.carriedMeat = 20
    human.position = hut.getDeliveryPosition()
    human.tick()
    expect(hut.meatStock).toBe(500)
    expect(hunter.carriedMeat).toBe(15)
    for (let i = 0; i < 20; i++) human.tick()
    expect(hunter.carriedMeat).toBe(15)
    hut.meatStock = 480
    tickUntil(game, () => hunter.carriedMeat === 0)
    expect(hut.meatStock).toBe(495)
})

test('reroutes to a reachable owned hut after removal, never delivering to an enemy hut', () => {
    const { game, player, hut, hunter } = fixture()
    const enemyHut = game.spawnActor(HunterHutActor, new HumanPlayer(), [22, 10])!
    const replacement = game.spawnActor(HunterHutActor, player, [35, 10])!
    hunter.carriedMeat = 20
    game.removeActor(hut)
    tickUntil(game, () => replacement.meatStock === 20)
    expect(enemyHut.meatStock).toBe(0)
    expect(hunter.hutId).toBe(replacement.id)
})

test('waits with its load when no hut exists and resumes when one is placed', () => {
    const { game, player, hut, hunter } = fixture()
    hunter.carriedMeat = 30
    game.removeActor(hut)
    for (let i = 0; i < 20; i++) game.tick()
    expect(hunter.carriedMeat).toBe(30)
    const replacement = game.spawnActor(HunterHutActor, player, [10, 10])!
    tickUntil(game, () => replacement.meatStock === 30)
})

test('skips unreachable prey and replans after terrain changes', () => {
    const { game, human, hunter, deer, hut } = fixture()
    spyOn(Math, 'random').mockReturnValue(0)
    game.world.setMultipleTiles((set) => {
        for (let y = 0; y < 40; y++) set([20, y], new WallTile())
    })
    const blocked = deer()
    blocked.position = [22, 16]
    human.tick()
    expect(hunter.preyId).toBeUndefined()
    const reachable = deer()
    reachable.hp = 1
    tickUntil(game, () => hut.meatStock === 20)
    expect(blocked.hp).toBe(blocked.maxHp)
    game.world.setMultipleTiles((set) => set([20, 20], new Tile()))
    blocked.hp = 1
    tickUntil(game, () => hut.meatStock === 40)
})

test('explicit movement wins over hunting and obsolete targets give no reward', () => {
    const { game, human, hunter, deer } = fixture()
    const prey = deer()
    human.path = [
        { x: 9, y: 16 },
        { x: 8, y: 16 },
    ]
    human.tick()
    expect(human.position).toEqual([9, 16])
    expect(prey.hp).toBe(prey.maxHp)
    human.cancelPath()
    hunter.preyId = prey.id
    game.removeActor(prey)
    human.tick()
    expect(hunter.carriedMeat).toBe(0)
    expect(hunter.preyId).toBeUndefined()
})

test('save/load preserves stored meat, assignment, carried meat and equipment; old huts default to zero', () => {
    const { game, hut, human, hunter } = fixture()
    hut.collectMeat(40)
    hunter.carriedMeat = 30
    const loaded = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    const loadedHuman = loaded.getActorById(human.id) as HumanActor
    const loadedHunter = loadedHuman.profession as HunterProfession
    const loadedHut = loaded.getActorById(hut.id) as HunterHutActor
    expect(loadedHunter.hutId).toBe(hut.id)
    expect(loadedHunter.carriedMeat).toBe(30)
    expect(loadedHuman.getEquippedItem('Hands')).toBe('spear')
    expect(loadedHut.meatStock).toBe(40)
    tickUntil(loaded, () => loadedHut.meatStock === 70)
    const { meatStock, ...legacy } = hut.toJSON()
    loadedHut.fromJSON(legacy)
    expect(loadedHut.meatStock).toBe(0)
    expect(loaded.findActorsByType(ActorType.HunterHut)).toHaveLength(1)
})

test('unreachable assigned hut falls back to another hut, and terrain changes invalidate a delivery route', () => {
    const { game, player, hut, human, hunter } = fixture()
    const other = game.spawnActor(HunterHutActor, player, [35, 10])!
    hunter.carriedMeat = 20
    human.position = [30, 20]
    human.tick()
    game.world.setMultipleTiles((set) => {
        for (let y = 0; y < 40; y++) set([20, y], new WallTile())
    })
    tickUntil(game, () => other.meatStock === 20)
    expect(hut.meatStock).toBe(0)
})

test('hunters wait when all huts are full and resume after space becomes available', () => {
    const { game, hut, human, hunter, deer } = fixture()
    hut.collectMeat(hut.meatCapacity)
    const prey = deer()
    prey.hp = 1
    human.tick()
    expect(prey.hp).toBe(1)
    expect(hunter.preyId).toBeUndefined()
    hut.meatStock = 0
    spyOn(Math, 'random').mockReturnValue(0)
    tickUntil(game, () => hut.meatStock === 20)
})

test('restores the clock and starts new hunts only during daytime', () => {
    const { game, hunter, deer } = fixture()
    const prey = deer()
    game.setTimeOfDay(23 * 60 + 30)
    game.tick(120_000)
    expect(game.timeOfDay).toBe(30)
    expect(hunter.preyId).toBeUndefined()

    const save = game.toJSON()
    expect(Game.fromJSON(save).timeOfDay).toBe(30)
    delete save.timeOfDay
    expect(Game.fromJSON(save).timeOfDay).toBe(8 * 60)

    game.setTimeOfDay(6 * 60)
    game.tick()
    expect(hunter.preyId).toBe(prey.id)
})

test('meals use one meat per living human from their own stores', () => {
    const { game, player, hut } = fixture()
    const hall = game.spawnActor(GuildhallActor, player, [25, 25])!
    hall.traits = []
    game.spawnActor(HumanActor, player, [11, 16])!
    const dead = game.spawnActor(HumanActor, player, [12, 16])!
    dead.hp = 0
    dead.hpRegen = 0
    const otherHut = game.spawnActor(HunterHutActor, new HumanPlayer(), [40, 10])!
    otherHut.collectMeat(5)
    hut.collectMeat(3)
    hall.meatStock = 2

    game.setTimeOfDay(7 * 60 + 59)
    game.tick(2_000)
    expect(hut.meatStock).toBe(1)
    expect(hall.meatStock).toBe(2)
    game.tick()
    expect(hut.meatStock).toBe(1)

    game.setTimeOfDay(11 * 60 + 59)
    game.tick(2_000)
    expect(hut.meatStock).toBe(0)
    expect(hall.meatStock).toBe(1)

    hall.collectMeat(4)
    game.tick(20 * 60 * 2_000)
    expect(hall.meatStock).toBe(1)

    game.setTimeOfDay(11 * 60 + 59)
    expect(hall.meatStock).toBe(1)
    game.tick(2_000)
    expect(hall.meatStock).toBe(0)
    expect(otherHut.meatStock).toBe(5)
})
