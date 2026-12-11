import { config } from '+config/config'
import { PICKUP_TICKS } from '+game/const'
import { type Actor } from '+game/core/Actor'
import { BuildingActor } from '+game/core/BuildingActor'
import { WalkableActor, type WalkableActorJSON } from '+game/core/WalkableActor'
import { professionByType } from '+game/professions'
import { type Profession, type ProfessionJSON } from '+game/professions/Profession'
import { ProfessionType } from '+game/professions/types'
import { ActorType, type PathStep, type Position } from '+game/types'
import { addPosition, distanceBetweenPoints } from '+helpers/math'
import { random } from '+helpers/random'

import { type Equipment, type EquipmentSlot, type ItemId, items } from './equipment'

type HumanAction =
    'attack' | 'chop' | 'build' | 'aimSpear' | 'throw' | 'pickup' | 'dropWood'

function matchesStep(a: PathStep, b: PathStep) {
    return a.x === b.x && a.y === b.y && a.surface === b.surface
}

export class HumanActor extends WalkableActor {
    public type = ActorType.Human
    public maxHp = config.human.hp
    private equipment: Equipment = { Hands: null, Armor: null }
    public lastAction?: { kind: HumanAction; origin: Position; target: Position }
    public profession?: Profession
    public target?: Actor
    public home?: BuildingActor
    private recruitmentOrder?: { buildingId: string; pickupTicks?: number }

    public tick(): void {
        super.tick()
        if (this.updateRecruitment()) return

        if (this.profession?.controlsCombat) {
            void this.profession.tick()
        } else if (this.target) {
            this.cancelProfession()
            this.fight()
        } else if (this.profession) {
            this.profession.tick()
        } else {
            this.walkAround()
        }
    }

    public override death() {
        this.cancelRecruitment()
        super.death()
    }

    public orderProfessionFrom(building: BuildingActor) {
        if (!building.canAssignWorker(this) || !building.recruitment) return false
        if (this.recruitmentOrder?.buildingId === building.id) return true
        this.profession?.onMoveOrder?.()
        this.cancelResourceAction()
        this.target = undefined
        this.cancelPath()
        this.recruitmentOrder = { buildingId: building.id }
        return true
    }

    private cancelRecruitment() {
        if (!this.recruitmentOrder) return
        this.recruitmentOrder = undefined
        this.cancelResourceAction()
        this.cancelPath()
    }

    private updateRecruitment() {
        const order = this.recruitmentOrder
        if (!order) return false
        const building = this.game.getActorById(order.buildingId)
        if (!(building instanceof BuildingActor) || !building.canAssignWorker(this)) {
            this.cancelRecruitment()
            return false
        }
        const recruitment = building.recruitment
        const destination = recruitment?.destination()
        if (
            !recruitment ||
            !destination ||
            (!destination.surface &&
                !this.game.pf.canStandOnGround([destination.x, destination.y]))
        ) {
            this.cancelRecruitment()
            return false
        }

        if (matchesStep(this.standingPosition, destination)) {
            if (order.pickupTicks === undefined) {
                order.pickupTicks = PICKUP_TICKS
                // Face the doorway from the entrance step or landing.
                this.recordAction('pickup', building.position)
            } else if (--order.pickupTicks === 0) {
                this.cancelRecruitment()
                recruitment.equip(this)
            }
            return true
        }

        if (order.pickupTicks !== undefined) {
            order.pickupTicks = undefined
            this.cancelResourceAction()
        }
        const end = this.path.at(-1)
        if (end && !matchesStep(end, destination)) this.cancelPath()
        if (this.hasPath()) this.move()
        if (
            !this.hasPath() &&
            !this.isFindingPath &&
            !matchesStep(this.standingPosition, destination)
        ) {
            void super.setPathTo(destination).then((path) => {
                if (!path && this.recruitmentOrder === order) this.cancelRecruitment()
            })
        }
        return true
    }

    public recordAction(kind: HumanAction, target: Position) {
        // Keep the strike direction available even if the hit removes the target.
        this.lastAction = {
            kind,
            origin: [...this.position],
            target: [...target],
        }
    }

    public cancelResourceAction() {
        if (this.lastAction?.kind === 'pickup' || this.lastAction?.kind === 'dropWood')
            this.lastAction = undefined
    }

    public setHome(home: BuildingActor) {
        this.home = home
    }

    public setProfession(profession: Profession, savedEquipment?: Equipment) {
        this.cancelRecruitment()
        if (
            this.profession &&
            (this.profession.type === ProfessionType.Builder ||
                profession.type === ProfessionType.Builder)
        ) {
            this.cancelPath()
        }
        if (this.profession !== profession) {
            this.cancelResourceAction()
            if (this.lastAction?.kind === 'aimSpear') this.lastAction = undefined
        }
        this.profession = profession
        this.selectImportance = profession.selectImportance
        this.equip(
            'Hands',
            savedEquipment ? savedEquipment.Hands : profession.defaultHeldItem,
        )
        this.equip('Armor', savedEquipment?.Armor ?? profession.defaultArmor)
        this.game.emitter.emit('professionChanged', this)
    }

    public getEquippedItem(slot: EquipmentSlot) {
        return this.equipment[slot]
    }

    public equip(slot: EquipmentSlot, id: ItemId | null) {
        if (id !== null && items[id]?.slot !== slot) return

        const previous = this.equipment[slot]
        if (previous === id) return
        this.equipment[slot] = id

        if (slot === 'Armor') {
            const healthChange =
                (id ? items[id].healthBonus : 0) -
                (previous ? items[previous].healthBonus : 0)
            this.maxHp += healthChange
            if (this.hp > 0)
                this.hp = Math.max(1, Math.min(this.hp + healthChange, this.maxHp))
        }
        this.game.emitter.emit('equipmentChanged', this)
    }

    public setTarget(target: Actor) {
        this.cancelRecruitment()
        this.target = target
    }

    public hitBy(actor?: Actor) {
        super.hitBy(actor)
        if (actor && !this.target) {
            this.setTarget(actor)
        }
    }

    public getAttackDamage(): number {
        let damage = config.human.attackDamage
        if (this.profession) {
            const professionDamage = this.profession.getAttackDamage()
            damage += professionDamage
        }
        const heldItem = this.equipment.Hands
        return damage + (heldItem ? items[heldItem].damageBonus : 0)
    }

    public orderWorkOn(target: Actor) {
        if (this.isDead() || !this.profession?.orderWorkOn?.(target)) return false
        this.cancelRecruitment()
        this.cancelPath()
        this.cancelResourceAction()
        this.target = undefined
        return true
    }

    public orderMoveTo(position: Position | PathStep) {
        this.cancelRecruitment()
        this.cancelResourceAction()
        this.profession?.onMoveOrder?.()
        return super.orderMoveTo(position)
    }

    public setPathTo(position: Position | PathStep, cancelTarget = true, clip = false) {
        if (cancelTarget) {
            this.target = undefined
        }
        return super.setPathTo(position, clip)
    }

    public getSelectedImportance(): number {
        if (this.profession) {
            return this.profession.selectImportance
        }
        return super.getSelectedImportance()
    }

    public toJSON(): HumanActorJSON {
        const json = super.toJSON()

        return {
            ...json,
            equipment: { ...this.equipment },
            profession: this.profession?.toJSON(),
            recruitmentBuildingId: this.recruitmentOrder?.buildingId,
        }
    }

    public fromJSON({
        profession,
        equipment,
        recruitmentBuildingId,
        ...json
    }: HumanActorJSON) {
        super.fromJSON(json)
        const armor = equipment?.Armor
        // Saved current and maximum HP already include the equipped armor.
        this.equipment = {
            Hands: null,
            Armor: armor && items[armor]?.slot === 'Armor' ? armor : null,
        }

        if (profession) {
            const Profession = professionByType[profession.type]

            const instance = new Profession(this.game, this)
            instance.fromJSON(profession)

            this.setProfession(instance, equipment)
        } else if (equipment) {
            this.equip('Hands', equipment.Hands)
        }
        this.recruitmentOrder = recruitmentBuildingId
            ? { buildingId: recruitmentBuildingId }
            : undefined
    }

    private cancelProfession() {
        if (!this.profession || this.profession.isPristine) return
        this.profession.reset()
    }

    private walkAround() {
        this.move()
        if (this.hasPath() || this.isFindingPath || this.surface) return
        if (this.game.isNight || Math.random() > config.human.randomWalkChance) return
        if (!this.home) return

        const dis = config.human.walkAroundHomeDistance
        const vector = [random(dis, -dis, true), random(dis, -dis, true)] as Position
        const position = addPosition(this.home.position, vector)

        if (this.game.world.hasTile(position)) {
            this.setPathTo(position)
        }
    }

    private fight() {
        if (!this.target) return

        this.move()

        const distance = distanceBetweenPoints(this.position, this.target.position)
        if (distance < config.human.attackDistance) {
            this.cancelPath()
            const damage = this.getAttackDamage()
            this.recordAction('attack', this.target.position)
            this.target.hit(damage, this)
            if (this.target.isDead()) {
                this.target = undefined
            }
        } else {
            if (this.hasPath() || this.isFindingPath || this.surface) return
            this.setPathTo(this.target.position, false, true)
        }
    }
}

export interface HumanActorJSON extends WalkableActorJSON {
    equipment?: Equipment
    profession?: ProfessionJSON
    recruitmentBuildingId?: string
}
