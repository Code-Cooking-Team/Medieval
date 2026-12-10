import type { HunterHutActor } from '+game/actors/buildings/hunterHut/HunterHutActor'
import { DeerActor } from '+game/actors/units/deer/DeerActor'
import { type HumanActor } from '+game/actors/units/human/HumanActor'
import { PICKUP_TICKS } from '+game/const'
import { type Actor } from '+game/core/Actor'
import { type Corpse, corpseFallMs } from '+game/core/Corpse'
import { MAX_STEP_HEIGHT } from '+game/core/StandingSurfaces'
import { WalkableActor } from '+game/core/WalkableActor'
import { ActorType, type Path, type Position } from '+game/types'
import { distanceBetweenPoints, isSamePosition } from '+helpers/math'

import { Profession, type ProfessionJSON } from './Profession'
import { ProfessionType } from './types'

const spearRange = 18
const throwDistance = (2 * spearRange) / 3
const spearImpactStartleRange = 6
export const spearWindupTicks = 2

const pointBlankHitChance = 0.92
const maxRangeHitChance = 0.3

const heightBonusPerTile = 0.12
const maxHeightBonus = 0.32

function hitChance(distance: number, heightAdvantage: number) {
    const rangeFraction = distance / spearRange
    const baseChance =
        pointBlankHitChance + (maxRangeHitChance - pointBlankHitChance) * rangeFraction
    const heightBonus = Math.max(
        -maxHeightBonus,
        Math.min(maxHeightBonus, heightAdvantage * heightBonusPerTile),
    )
    return Math.max(0.05, Math.min(0.95, baseChance + heightBonus))
}
const retryTicks = 8
const harvestOffsets: Position[] = [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
]

type Route = { targetId: string; destination: Position; path: Path; revision: number }

export class HunterProfession extends Profession {
    public type = ProfessionType.Hunter
    public readonly defaultHeldItem = 'spear'
    public readonly controlsCombat = true
    public hutId?: string
    public preyId?: string
    public carriedMeat = 0
    private corpseId?: string
    private pickupTicks?: number
    private route?: Route
    private retryIn = 0
    private inFlight = false
    private preparingThrow?: { target: Actor; ticks: number }
    private checkRestoredPrey = false

    public setHut(hut: HunterHutActor) {
        this.hutId = hut.id
        this.actor.target = undefined
        this.actor.cancelPath()
        this.onMoveOrder()
    }

    public onMoveOrder() {
        this.preyId = undefined
        this.reset()
    }

    public reset() {
        super.reset()
        this.route = undefined
        this.retryIn = 0
        this.cancelThrow()
        this.cancelHarvest()
    }

    public getAttackDamage() {
        return 10
    }

    public async tick() {
        super.tick()
        if (this.actor.isDead()) return

        // Retaliation interrupts both hunting and delivery without discarding meat.
        if (this.actor.target) {
            this.preyId = undefined
            this.cancelHarvest()
            this.retryIn = 0
            const target = this.actor.target
            if (this.isLive(target)) this.pursue(target)
            else {
                this.actor.target = undefined
                this.cancelThrow()
            }
            return
        }

        // Explicit movement orders take precedence over autonomous work.
        if (this.actor.isFindingPath || this.actor.hasPath()) {
            this.onMoveOrder()
            if (!this.actor.isFindingPath) this.actor.move()
            return
        }
        if (this.actor.surface) {
            this.onMoveOrder()
            return
        }
        if (this.retryIn-- > 0) return

        if (this.carriedMeat > 0) {
            this.preyId = undefined
            this.cancelThrow()
            this.cancelHarvest()
            this.deliver()
            return
        }
        if (!this.huts().some((hut) => hut.getFreeMeatStorage() > 0)) {
            this.preyId = undefined
            this.route = undefined
            this.cancelThrow()
            this.cancelHarvest()
            this.retryIn = retryTicks
            return
        }

        let prey = this.preyId ? this.game.getActorById(this.preyId) : undefined
        if (
            !this.inFlight &&
            (this.corpseId || !prey || prey.isDead()) &&
            this.harvest()
        ) {
            this.preyId = undefined
            this.cancelThrow()
            return
        }
        const restoredReservations =
            this.checkRestoredPrey && prey ? this.reservedPrey() : undefined
        const restoredConflict = prey && restoredReservations?.has(prey.id)
        this.checkRestoredPrey = false
        if (!prey || !this.isLive(prey) || restoredConflict) {
            this.preyId = undefined
            this.cancelThrow()
            if (this.game.isNight) return
            const reserved = restoredReservations ?? this.reservedPrey()
            const route = this.game.pf.findRoute(
                this.actor.position,
                this.game
                    .findActorsByType(ActorType.Deer)
                    .filter((deer) => !reserved.has(deer.id))
                    .map((deer) => ({ target: deer, positions: [deer.position] })),
                false,
            )
            if (!route) {
                this.route = undefined
                this.retryIn = retryTicks
                return
            }
            prey = route.target
            this.preyId = prey.id
            this.setRoute(prey, prey.position, route.path)
        }
        this.pursue(prey)
    }

    private isLive(actor: Actor) {
        return !actor.isDead() && this.game.getActorById(actor.id) === actor
    }

    private reservedPrey() {
        const reserved = new Set<string>()
        for (const actor of this.game.findActorsByType(ActorType.Human) as HumanActor[]) {
            const job = actor.profession
            if (
                job instanceof HunterProfession &&
                job !== this &&
                job.preyId &&
                !actor.target
            ) {
                reserved.add(job.preyId)
            }
        }
        return reserved
    }

    private huts() {
        return this.game
            .findActorsByType(ActorType.HunterHut)
            .filter(
                (actor): actor is HunterHutActor =>
                    actor.player === this.actor.player && this.isLive(actor),
            )
    }

    private pursue(target: Actor) {
        if (this.inFlight) return
        const distance = distanceBetweenPoints(this.actor.position, target.position)
        const preparation = this.preparingThrow
        if (preparation) {
            if (preparation.target === target && distance <= spearRange) {
                if (--preparation.ticks === 0) {
                    this.preparingThrow = undefined
                    this.throwSpear(target, distance)
                }
                return
            }
            this.cancelThrow()
        }
        if (this.prepareThrow(target, distance)) return

        if (!this.routeIsCurrent(target, target.position)) {
            const route = this.game.pf.findRoute(this.actor.position, [
                { target, positions: [target.position] },
            ])
            if (!route) {
                this.preyId = undefined
                this.actor.target = undefined
                this.route = undefined
                this.retryIn = retryTicks
                return
            }
            this.setRoute(target, target.position, route.path)
        }
        // Like other humans, hunters take one movement step per tick.
        if (this.moveAlongRoute()) this.prepareThrow(target)
    }

    private prepareThrow(
        target: Actor,
        distance = distanceBetweenPoints(this.actor.position, target.position),
    ) {
        if (distance > throwDistance) return false

        this.route = undefined
        this.actor.cancelPath()
        this.preparingThrow = { target, ticks: spearWindupTicks }
        this.actor.recordAction('aimSpear', target.position)
        return true
    }

    private cancelThrow() {
        this.preparingThrow = undefined
        if (this.actor.lastAction?.kind === 'aimSpear') this.actor.lastAction = undefined
    }

    private throwSpear(target: Actor, distance: number) {
        const [x, z] = this.actor.position
        const [targetX, targetZ] = target.position
        const shooterHeight = this.standingHeight(this.actor)
        const targetHeight = this.standingHeight(target)
        const hit = Math.random() < hitChance(distance, shooterHeight - targetHeight)
        const landing = hit ? target.position : this.missPosition(target.position, x, z)
        const ground = this.game.world.getTile(landing).height
        const origin = { x, y: shooterHeight + 1.15, z }
        const aim = hit
            ? { x: targetX, y: targetHeight + 0.72, z: targetZ }
            : { x: landing[0], y: ground - 0.08, z: landing[1] }
        const damage = this.actor.getAttackDamage()

        this.actor.recordAction('throw', target.position)
        this.inFlight = true
        this.game.projectiles.launch({
            origin,
            aim,
            landing: { x: landing[0], y: ground - 0.08, z: landing[1] },
            target: hit ? target : undefined,
            onImpact: (aimedTarget) => {
                this.inFlight = false
                const victim = aimedTarget ?? this.resolveGroundImpact(landing)
                if (!victim) return false

                const friendlyFire = !aimedTarget && victim.player === this.actor.player
                this.applySpearHit(victim, damage, friendlyFire ? undefined : this.actor)
                return true
            },
        })
    }

    private resolveGroundImpact(landing: Position) {
        const nearby = this.game.findActorsByPosition(landing, spearImpactStartleRange)
        const victim = nearby.find(
            (actor) =>
                actor instanceof WalkableActor &&
                actor !== this.actor &&
                !actor.surface &&
                isSamePosition(actor.position, landing),
        )
        for (const actor of nearby) {
            if (actor !== victim && actor instanceof DeerActor) actor.startle(landing)
        }
        return victim
    }

    private applySpearHit(victim: Actor, damage: number, attacker?: Actor) {
        const dealt = victim.hit(
            victim.type === ActorType.Deer ? victim.hp : damage,
            attacker,
        )
        if (dealt <= 0 || !victim.isDead() || this.actor.profession !== this) return

        if (!this.actor.isDead() && this.game.corpses.get(victim.id)?.meat) {
            this.corpseId = victim.id
            this.retryIn = 0
        }
        if (this.preyId === victim.id) this.preyId = undefined
        if (this.actor.target === victim) this.actor.target = undefined
    }

    private harvest() {
        let corpse = this.corpseId ? this.game.corpses.get(this.corpseId) : undefined
        if (!corpse?.meat) {
            this.cancelHarvest()
            if (!this.game.corpses.size) return false
        } else if (
            this.route &&
            this.routeIsCurrent(corpse.actor, this.route.destination)
        ) {
            return this.harvestAlongRoute(corpse)
        }
        this.pickupTicks = undefined
        this.actor.cancelResourceAction()
        const carcasses = Array.from(this.game.corpses.values()).filter(
            (item) => item.meat > 0,
        )
        if (!carcasses.length) return false
        const reserved = new Set<string>()
        for (const actor of this.game.findActorsByType(ActorType.Human) as HumanActor[]) {
            const job = actor.profession
            if (job instanceof HunterProfession && job !== this && job.corpseId)
                reserved.add(job.corpseId)
        }
        const available = carcasses.filter(({ actor }) => !reserved.has(actor.id))
        const ordered = corpse?.meat
            ? [corpse, ...available.filter((item) => item !== corpse)]
            : available
        const route = this.game.pf.findRoute(
            this.actor.position,
            ordered.map((item) => ({
                target: item,
                positions: harvestOffsets
                    .map(([dx, dy]): Position => [
                        item.actor.position[0] + dx,
                        item.actor.position[1] + dy,
                    ])
                    .filter((position) => {
                        const tile = this.game.world.hasTile(position)
                        return (
                            tile && Math.abs(tile.height - item.height) <= MAX_STEP_HEIGHT
                        )
                    }),
            })),
        )
        if (!route) {
            this.cancelHarvest()
            return false
        }
        corpse = route.target
        if (corpse.actor.id !== this.corpseId) this.cancelHarvest()
        this.corpseId = corpse.actor.id
        const last = route.path.at(-1)
        this.setRoute(
            corpse.actor,
            last ? [last.x, last.y] : this.actor.position,
            route.path,
        )
        return this.harvestAlongRoute(corpse)
    }

    private harvestAlongRoute(corpse: Corpse) {
        const route = this.route!
        if (!isSamePosition(this.actor.position, route.destination)) {
            if (this.moveAlongRoute()) return true
            this.cancelHarvest()
            return false
        }
        if (corpse.ageMs < corpseFallMs) return true
        if (this.pickupTicks === undefined) {
            this.pickupTicks = PICKUP_TICKS
            this.actor.recordAction('pickup', corpse.actor.position)
            return true
        }
        if (--this.pickupTicks > 0) return true

        this.carriedMeat += corpse.meat
        corpse.meat = 0
        this.cancelHarvest()
        return true
    }

    private cancelHarvest() {
        if (this.corpseId && this.route?.targetId === this.corpseId)
            this.route = undefined
        this.corpseId = undefined
        this.pickupTicks = undefined
        this.actor.cancelResourceAction()
    }

    private standingHeight(actor: Actor) {
        const height = this.game.world.getTile(actor.position).height
        return actor instanceof WalkableActor && actor.surface
            ? (this.game.pf.surfaces.height(actor.standingPosition) ?? height)
            : height
    }

    private missPosition(target: Position, x: number, z: number): Position {
        const dx = target[0] - x
        const dz = target[1] - z
        const distance = Math.hypot(dx, dz)
        const spread = 1.5 + distance * 0.08
        const offsetX = distance ? Math.round((-dz / distance) * spread) : 0
        const offsetZ = distance
            ? Math.round((dx / distance) * spread)
            : Math.round(spread)
        const side = Math.random() < 0.5 ? -1 : 1
        for (const sign of [side, -side]) {
            const landing: Position = [
                target[0] + sign * offsetX,
                target[1] + sign * offsetZ,
            ]
            if (this.game.world.hasTile(landing)) return landing
        }
        return target
    }

    private deliver() {
        const huts = this.huts().filter((hut) => hut.getFreeMeatStorage() > 0)
        const assigned = huts.find((hut) => hut.id === this.hutId)
        const candidates = assigned
            ? [assigned, ...huts.filter((hut) => hut !== assigned)]
            : huts
        let hut = candidates.find((hut) => hut.id === this.route?.targetId)
        if (!hut || !this.routeIsCurrent(hut, hut.getDeliveryPosition())) {
            const route = this.game.pf.findRoute(
                this.actor.position,
                candidates.map((hut) => ({
                    target: hut,
                    positions: [hut.getDeliveryPosition()],
                })),
            )
            if (!route) {
                this.route = undefined
                this.retryIn = retryTicks
                return
            }
            hut = route.target
            this.hutId = hut.id
            this.setRoute(hut, hut.getDeliveryPosition(), route.path)
        }
        if (isSamePosition(this.actor.position, hut.getDeliveryPosition())) {
            this.carriedMeat -= hut.collectMeat(this.carriedMeat)
            this.route = undefined
        } else this.moveAlongRoute()
    }

    private setRoute(target: Actor, destination: Position, path: Path) {
        this.route = {
            targetId: target.id,
            destination: [...destination],
            path,
            revision: this.game.world.tileRevision,
        }
    }

    private routeIsCurrent(target: Actor, destination: Position) {
        const route = this.route
        return (
            route &&
            route.targetId === target.id &&
            route.revision === this.game.world.tileRevision &&
            isSamePosition(route.destination, destination)
        )
    }

    private moveAlongRoute() {
        const next = this.route?.path.shift()
        if (!next) {
            this.route = undefined
            return false
        }
        if (!this.actor.moveStep(next)) {
            this.route = undefined
            return false
        }
        return true
    }

    public toJSON(): HunterProfessionJSON {
        return {
            ...super.toJSON(),
            hutId: this.hutId,
            preyId: this.preyId,
            carriedMeat: this.carriedMeat,
        }
    }

    public fromJSON({ hutId, preyId, carriedMeat, ...json }: HunterProfessionJSON) {
        super.fromJSON(json)
        this.hutId = hutId
        this.preyId = preyId
        this.checkRestoredPrey = preyId !== undefined
        this.carriedMeat = Math.max(0, carriedMeat ?? 0)
        this.reset()
    }
}

interface HunterProfessionJSON extends ProfessionJSON {
    hutId?: string
    preyId?: string
    carriedMeat?: number
}
