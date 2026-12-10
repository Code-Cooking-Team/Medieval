import type { ConstructionSiteActor } from '+game/actors/buildings/construction/ConstructionSiteActor'
import { hasWoodStorage, isHumanActor } from '+game/actors/helpers'
import type { ItemId } from '+game/actors/units/human/equipment'
import { PICKUP_TICKS } from '+game/const'
import type { WoodStorageBuilding } from '+game/core/WoodStorageBuilding'
import { ActorType, type Path, type Position } from '+game/types'

import { shuffle } from 'lodash'

import { Profession, type ProfessionJSON } from './Profession'
import { ProfessionType } from './types'

const carryCapacity = 150
const woodPerTick = 2
const retryTicks = 4

type Job = {
    site?: ConstructionSiteActor
    camp?: WoodStorageBuilding
    work?: { position: Position; target: Position }
    path: Path
    tileRevision: number
    handlingTicks?: number
}

export class BuilderProfession extends Profession {
    public type = ProfessionType.Builder
    public readonly defaultHeldItem: ItemId = 'hammer'
    public queue: string[] = []
    public carriedWood = 0

    private activeSiteId?: string
    private job?: Job
    private retryIn = 0

    public enqueue(siteId: string) {
        this.queue.push(siteId)
        this.retryIn = 0
        if (!this.job?.site) this.cancelJob()
    }

    public removeSite(siteId: string) {
        this.queue = this.queue.filter((id) => id !== siteId)
        if (this.activeSiteId === siteId) this.activeSiteId = undefined
        if (this.job?.site?.id === siteId) this.cancelJob()
        this.retryIn = 0
    }

    public isWalking() {
        return !!this.job?.path.length
    }

    public get isBuilding() {
        const job = this.job
        return !!job?.site && !job.camp && job.path.length === 0
    }

    public reset() {
        super.reset()
        this.cancelJob()
        this.retryIn = 0
    }

    public onMoveOrder() {
        this.cancelJob()
    }

    private cancelJob() {
        this.job = undefined
        this.actor.cancelResourceAction()
    }

    public async tick() {
        super.tick()

        if (this.actor.isFindingPath || this.actor.hasPath()) {
            this.cancelJob()
            if (!this.actor.isFindingPath) this.actor.move()
            return
        }

        if (this.retryIn > 0) {
            this.retryIn--
            return
        }

        if (this.job && !this.isCurrent(this.job)) this.cancelJob()
        if (this.actor.surface) {
            this.cancelJob()
            return
        }
        const job = (this.job ??= this.planJob())
        if (!job) {
            if (this.queue.length || this.carriedWood) this.retryIn = retryTicks
            return
        }

        const step = job.path.shift()
        if (step) {
            if (!this.actor.moveStep(step)) this.job = undefined
            return
        }

        const { site, camp, work } = job
        if (site && work) {
            const delivered = site.deliver(this, Math.min(this.carriedWood, woodPerTick))
            this.carriedWood -= delivered
            if (delivered > 0) this.actor.recordAction('build', work.target)
            if (!this.carriedWood) this.job = undefined
            return
        }

        if (camp) {
            if (job.handlingTicks === undefined) {
                job.handlingTicks = PICKUP_TICKS
                this.actor.recordAction(site ? 'pickup' : 'dropWood', camp.position)
                return
            }
            if (--job.handlingTicks > 0) return
            if (site) {
                const amount = Math.min(
                    carryCapacity - this.carriedWood,
                    site.remainingWood,
                )
                this.carriedWood += camp.withdrawWood(amount)
            } else {
                this.carriedWood -= camp.collectTree(this.carriedWood)
            }
        }
        this.cancelJob()
    }

    private planJob(): Job | undefined {
        const sites = this.queue
            .map((id) => this.game.getActorById(id))
            .filter(
                (actor): actor is ConstructionSiteActor =>
                    actor?.type === ActorType.ConstructionSite && !actor.isDead(),
            )
            .filter((site) => site.isAssignedTo(this) && site.remainingWood > 0)
        this.queue = sites.map(({ id }) => id)
        if (!sites.length && !this.carriedWood) return

        const tileRevision = this.game.world.tileRevision
        const activeSite = sites.find((site) => site.id === this.activeSiteId)
        const candidates = activeSite
            ? [activeSite, ...sites.filter((site) => site !== activeSite)]
            : sites
        const occupied = new Set<string>()
        for (const actor of this.game.actors) {
            if (actor === this.actor || actor.isDead() || !isHumanActor(actor)) continue
            const profession = actor.profession
            if (profession instanceof BuilderProfession && profession.job?.work) {
                occupied.add(profession.job.work.position.join(','))
            }
        }
        const siteRoute = this.game.pf.findRoute(
            this.actor.position,
            candidates.flatMap((site) => {
                const spots = shuffle(this.game.getConstructionWorkSpots(site))
                // Prefer unoccupied spots while still allowing work at a narrow site.
                return [
                    ...spots.filter(({ position }) => !occupied.has(position.join(','))),
                    ...spots.filter(({ position }) => occupied.has(position.join(','))),
                ].map((work) => ({ target: { site, work }, positions: [work.position] }))
            }),
        )
        const site = siteRoute?.target.site
        this.activeSiteId = site?.id
        if (siteRoute && this.carriedWood > 0) {
            return { ...siteRoute.target, path: siteRoute.path, tileRevision }
        }
        if (sites.length && !siteRoute) return

        const camps = this.game.actors
            .filter(hasWoodStorage)
            .filter(
                (camp) =>
                    camp.player === this.actor.player &&
                    !camp.isDead() &&
                    (siteRoute ? camp.woodStock > 0 : camp.getFreeWoodStorage() > 0),
            )
        const campRoute = this.game.pf.findRoute(
            this.actor.position,
            camps.map((camp) => ({
                target: camp,
                positions: camp.getDeliveryPositions(),
            })),
            false,
        )
        if (!campRoute) return
        const camp = campRoute.target
        const deliveryRoute = this.game.pf.findRoute(
            this.actor.position,
            shuffle(camp.getDeliveryPositions()).map((position) => ({
                target: camp,
                positions: [position],
            })),
        )
        return {
            site,
            camp,
            path: deliveryRoute?.path ?? campRoute.path,
            tileRevision,
        }
    }

    private isCurrent({ site, camp, tileRevision }: Job) {
        if (tileRevision !== this.game.world.tileRevision) return false
        if (site && (!site.isAssignedTo(this) || site.remainingWood <= 0)) {
            return false
        }
        if (!camp) return true
        return (
            this.game.getActorById(camp.id) === camp &&
            !camp.isDead() &&
            (site ? camp.woodStock > 0 : camp.getFreeWoodStorage() > 0)
        )
    }

    public toJSON(): BuilderProfessionJSON {
        return {
            ...super.toJSON(),
            queue: [...this.queue],
            carriedWood: this.carriedWood,
            activeSiteId: this.activeSiteId,
        }
    }

    public fromJSON(json: BuilderProfessionJSON) {
        super.fromJSON(json)
        this.queue = [...json.queue]
    }
}

interface BuilderProfessionJSON extends ProfessionJSON {
    queue: string[]
    carriedWood: number
    activeSiteId?: string
}
