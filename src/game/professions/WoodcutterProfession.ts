import { config } from '+config'
import { type TreeActor } from '+game/actors/flora/tree/TreeActor'
import { hasWoodStorage } from '+game/actors/helpers'
import { type HumanActor } from '+game/actors/units/human/HumanActor'
import { PICKUP_TICKS } from '+game/const'
import { type Actor } from '+game/core/Actor'
import { MachineInterpreter } from '+game/core/machine/Machine'
import type { WoodStorageBuilding } from '+game/core/WoodStorageBuilding'
import { type Game } from '+game/Game'
import { ActorType, type Position } from '+game/types'
import { distanceBetweenPoints, isSamePosition } from '+helpers/math'

import { shuffle } from 'lodash'
import {
    Mesh,
    MeshStandardMaterial,
    NotEqualDepth,
    type Object3D,
    SphereGeometry,
} from 'three'

import { woodcutterMachine } from './machines/woodcutterMachine'
import { Profession, type ProfessionJSON } from './Profession'
import { ProfessionType } from './types'

export class WoodcutterProfession extends Profession {
    public type = ProfessionType.Woodcutter
    public readonly defaultHeldItem = 'hatchet'
    public selectImportance = 4

    public treeId?: string
    public campId?: string
    private collectedTreeHP = 0
    private unloadTicks?: number
    private movingByOrder = false
    private workPosition?: Position
    private checkRestoredTree = false

    protected material = new MeshStandardMaterial({ color: config.woodcutter.color })
    protected geometry = new SphereGeometry(0.5, 5, 5)

    private actions = {
        move: this.move.bind(this),
        findTree: this.findTree.bind(this),
        chopTree: this.chopTree.bind(this),
        findCamp: this.findCamp.bind(this),
        gatherWood: this.gatherWood.bind(this),
    }

    private guards = {
        hasPath: this.hasPath.bind(this),
        isEmpty: this.isEmpty.bind(this),
        isFull: this.isFull.bind(this),
        campFull: this.campFull.bind(this),
        waitingAtFullCamp: () => this.nearCamp() && this.campFull(),
        readyToUnload: () => this.hasWood && this.nearCamp(),
        nearTree: this.nearTree.bind(this),
        nearCamp: this.nearCamp.bind(this),
    }

    private machine = new MachineInterpreter(woodcutterMachine, this.actions, this.guards)

    constructor(
        public game: Game,
        public actor: HumanActor,
    ) {
        super(game, actor)
    }

    public get hasWood(): boolean {
        return this.collectedTreeHP > 0
    }

    public get isChopping(): boolean {
        const state = this.machine.currentState
        // The machine visits WoodNeeded between successive swings at the same tree.
        return (
            (state === 'ChoppingTree' || state === 'WoodNeeded') &&
            !this.actor.target &&
            !this.hasPath() &&
            !this.isFull() &&
            this.getCamp() !== undefined &&
            !this.campFull() &&
            this.nearTree()
        )
    }

    public getAttackDamage(): number {
        return config.woodcutter.attackDamage
    }

    public async tick() {
        super.tick()
        const camp = this.getCamp()
        if (
            this.unloadTicks !== undefined &&
            (!camp ||
                !camp.getFreeWoodStorage() ||
                this.actor.isFindingPath ||
                this.hasPath() ||
                !this.nearCamp())
        )
            this.cancelUnload()
        const tree = this.getTree()
        if (
            !tree ||
            !camp ||
            (this.checkRestoredTree && this.reservedTrees().has(tree.id))
        ) {
            this.treeId = undefined
        }
        this.checkRestoredTree = false

        if (this.movingByOrder) {
            if (this.actor.isFindingPath || this.hasPath()) {
                this.move()
                return
            }
            this.movingByOrder = false
            this.workPosition = [...this.actor.position]
            if (camp) this.treeId = this.findAvailableTree()?.id
            this.machine.setState('Idle')
        }
        if (!camp) {
            this.move()
            return
        }
        await this.machine.send('TICK')
    }

    public onMoveOrder() {
        this.cancelUnload()
        this.actor.cancelPath()
        this.treeId = undefined
        this.movingByOrder = true
    }

    public orderWorkOn(target: Actor) {
        if (
            target.type !== ActorType.Tree ||
            target.isDead() ||
            this.game.getActorById(target.id) !== target ||
            !this.getCamp() ||
            this.reservedTrees().has(target.id)
        )
            return false

        this.cancelUnload()
        this.movingByOrder = false
        this.workPosition = [...target.position]
        this.treeId = target.id
        this.checkRestoredTree = false
        this.machine.setState(this.isFull() ? 'HaveWood' : 'WoodNeeded')
        return true
    }

    public reset() {
        super.reset()
        this.cancelUnload()
        this.machine.reset()
    }

    public setCamp(camp: WoodStorageBuilding) {
        if (this.campId === camp.id) return
        this.cancelUnload()
        this.campId = camp.id
        this.movingByOrder = false
        this.actor.cancelPath()
        this.actor.target = undefined
        this.machine.setState(this.hasWood ? 'HaveWood' : 'Idle')
    }

    public getModel(): Object3D {
        const group = super.getModel()

        this.material.depthFunc = NotEqualDepth

        const actorModel = new Mesh(this.geometry, this.material)
        actorModel.renderOrder = 1
        actorModel.castShadow = true
        actorModel.receiveShadow = true
        actorModel.scale.y = 2
        actorModel.scale.z = 0.5
        actorModel.position.y = 0.5

        group.add(actorModel)

        return group
    }

    public toJSON(): WoodcutterProfessionJSON {
        const json = super.toJSON()
        return {
            ...json,
            collectedTreeHP: this.collectedTreeHP,
            machineState: this.machine.currentState,
            treeId: this.treeId,
            campId: this.campId,
            movingByOrder: this.movingByOrder,
            workPosition: this.workPosition,
        }
    }

    public fromJSON({
        machineState,
        collectedTreeHP,
        treeId,
        campId,
        movingByOrder = false,
        workPosition,
        ...json
    }: WoodcutterProfessionJSON) {
        super.fromJSON(json)
        this.cancelUnload()

        this.machine.setState(machineState)

        Object.assign(this, {
            collectedTreeHP,
            treeId,
            campId,
            movingByOrder,
            workPosition,
        })
        // Older saves can have several workers assigned to the same tree.
        this.checkRestoredTree = treeId !== undefined
    }

    private getTree() {
        if (!this.treeId) return
        const tree = this.game.getActorById(this.treeId)
        if (tree?.type === ActorType.Tree && !tree.isDead()) return tree as TreeActor
    }

    private getCamp() {
        if (!this.campId) return
        const camp = this.game.getActorById(this.campId)
        if (camp && hasWoodStorage(camp) && !camp.isDead()) return camp
    }

    /*
     * Actions
     */

    private move() {
        this.actor.move()
    }

    private findTree() {
        const tree = this.getTree() ?? this.findAvailableTree()
        if (!tree) return
        this.treeId = tree.id
        if (this.isWithinChoppingRange(tree)) return

        return this.actor.setPathTo(tree.position, false, true)
    }

    private reservedTrees() {
        const reserved = new Set<string>()
        for (const actor of this.game.findActorsByType(ActorType.Human) as HumanActor[]) {
            const job = actor.profession
            if (
                job instanceof WoodcutterProfession &&
                job !== this &&
                job.treeId &&
                job.getCamp()
            ) {
                reserved.add(job.treeId)
            }
        }
        return reserved
    }

    private findAvailableTree() {
        const reserved = this.reservedTrees()
        const origin = this.workPosition ?? this.actor.position
        let closest: TreeActor | undefined
        let closestDistance = Infinity
        for (const tree of this.game.findActorsByType(ActorType.Tree) as TreeActor[]) {
            if (reserved.has(tree.id)) continue
            const distance = distanceBetweenPoints(origin, tree.position)
            if (distance < closestDistance) {
                closest = tree
                closestDistance = distance
            }
        }
        return closest
    }

    private chopTree() {
        const tree = this.getTree()
        if (!tree || !this.isWithinChoppingRange(tree)) return

        this.actor.recordAction('chop', tree.position)
        const damage = Math.round(config.woodcutter.choppingDamage * Math.random())
        this.collectedTreeHP += tree.hit(damage)
    }

    private async findCamp() {
        const camp = this.getCamp()
        if (!camp) return
        for (const position of shuffle(camp.getDeliveryPositions())) {
            if (await this.actor.setPathTo(position, false)) return
            if (
                this.movingByOrder ||
                this.machine.currentState !== 'HaveWood' ||
                this.actor.target ||
                this.actor.profession !== this ||
                this.actor.isDead() ||
                this.getCamp() !== camp
            )
                return
        }
    }

    private gatherWood() {
        const camp = this.getCamp()
        if (!camp) return
        if (this.unloadTicks === undefined) {
            this.unloadTicks = PICKUP_TICKS
            this.actor.recordAction('dropWood', camp.position)
            return
        }
        if (this.unloadTicks > 0 && --this.unloadTicks > 0) return

        const amount = Math.min(this.collectedTreeHP, config.woodcutter.gatheringSpeed)
        this.collectedTreeHP -= camp.collectTree(amount)
        if (!this.hasWood || !camp.getFreeWoodStorage()) this.cancelUnload()
    }

    private cancelUnload() {
        this.unloadTicks = undefined
        this.actor.cancelResourceAction()
    }

    private hasPath() {
        return this.actor.hasPath()
    }

    /*
     * Guards
     */

    private isEmpty() {
        return !this.hasWood
    }

    private isFull() {
        return this.collectedTreeHP >= config.woodcutter.capacity
    }

    private campFull() {
        return this.getCamp()?.getFreeWoodStorage() === 0
    }

    private nearTree() {
        const tree = this.getTree()
        return tree !== undefined && this.isWithinChoppingRange(tree)
    }

    private isWithinChoppingRange(tree: TreeActor) {
        return (
            !tree.isDead() &&
            distanceBetweenPoints(this.actor.position, tree.position) <= 1.7
        )
    }

    private nearCamp() {
        const camp = this.getCamp()
        return (
            !this.actor.surface &&
            !!camp
                ?.getDeliveryPositions()
                .some(
                    (position) =>
                        isSamePosition(position, this.actor.position) &&
                        this.game.pf.canStandOnGround(position),
                )
        )
    }
}

interface WoodcutterProfessionJSON extends ProfessionJSON {
    collectedTreeHP: number
    machineState: string
    treeId?: string
    campId?: string
    movingByOrder?: boolean
    workPosition?: Position
}
