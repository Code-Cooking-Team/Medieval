import { config } from '+config'
import { ACTOR_MODEL_OBJECT3D_NAME, PICKUP_TICKS } from '+game/const'
import { BuilderProfession } from '+game/professions/BuilderProfession'
import { spearWindupTicks } from '+game/professions/HunterProfession'
import { type Profession } from '+game/professions/Profession'
import { ProfessionType } from '+game/professions/types'
import { WoodcutterProfession } from '+game/professions/WoodcutterProfession'
import { WalkableActorRenderer } from '+game/renderer/lib/WalkableActorRenderer'
import { ActorType, type ClockInfo } from '+game/types'
import { type Tile } from '+game/world/Tile'
import { changeColorLightnessSaturation, generateSimilarColor } from '+helpers/color'
import { isSamePosition } from '+helpers/math'
import { loadRawGLTF, updateScale } from '+helpers/three'

import {
    AdditiveAnimationBlendMode,
    type AnimationAction,
    AnimationClip,
    AnimationMixer,
    LoopOnce,
    LoopRepeat,
    type Material,
    MathUtils,
    Mesh,
    MeshStandardMaterial,
    type Object3D,
    PropertyBinding,
    Quaternion,
    QuaternionKeyframeTrack,
    SkinnedMesh,
    Texture,
    Vector3,
} from 'three'

import { bindCarryPose } from './carryPose'
import { type EquipmentSlot, type ItemId } from './equipment'
import { carriedLogModel, equipmentModels } from './equipmentModels'
import { type HumanActor } from './HumanActor'
import humanModelUrl from './models/human.gltf'
import { collapseClip, pickupClip } from './pickupAndFallClips'
import {
    humanMotionTransitionTime,
    prepareHumanAnimations,
} from './prepareHumanAnimations'

type EquipmentVisual = ItemId | 'carriedLog' | null

const motionTransitionTime = humanMotionTransitionTime

interface HumanLocomotion {
    mixer: AnimationMixer
    idle: AnimationAction
    walk: AnimationAction
    attack: AnimationAction
    aimSpear: AnimationAction
    throw: AnimationAction
    swordAttack?: AnimationAction
    chop: AnimationAction
    build: AnimationAction
    pickup: AnimationAction
    collapse: AnimationAction
    falling?: boolean
    lastAction: HumanActor['lastAction']
    handVisual: EquipmentVisual
    carryPose: ReturnType<typeof bindCarryPose>
    x: number
    z: number
    blend: number
    swingElapsed: number
}

function getMotionWeight(action: AnimationAction, entryWeight: number, looping = false) {
    if (!action.isRunning()) return 0
    if (looping) return entryWeight
    const remaining = (action.getClip().duration - action.time) / action.timeScale
    return Math.min(entryWeight, MathUtils.smoothstep(remaining, 0, motionTransitionTime))
}

// Placeholder clips share the same action slots as future captured animations.
function createSwingClip(name: string, axis: Vector3, times: number[], angles: number[]) {
    const arm = PropertyBinding.sanitizeNodeName('mixamorig:RightArm')
    const values = angles.flatMap((angle) =>
        new Quaternion().setFromAxisAngle(axis, angle).toArray(),
    )
    return new AnimationClip(
        name,
        times[times.length - 1],
        [new QuaternionKeyframeTrack(`${arm}.quaternion`, times, values)],
        AdditiveAnimationBlendMode,
    )
}

const attackClip = createSwingClip(
    'attack',
    new Vector3(0, 0, 1),
    [0, 0.06, 0.13, 0.24],
    [0, -0.55, 0.9, 0],
)
const spearAimClip = createSwingClip(
    'aimSpear',
    new Vector3(1, 0, 0),
    [0, 0.18, 0.4, 0.5],
    [0, -0.75, -1.75, -0.5],
)
const throwClip = createSwingClip(
    'throw',
    new Vector3(1, 0, 0),
    [0, 0.09, 0.28],
    [-0.5, 0.95, 0],
)
const buildClip = createSwingClip(
    'build',
    new Vector3(1, 0, 0),
    [0, 0.17, 0.25, 0.44],
    [0, -1.7, 0.65, 0],
)

const equipmentSlots: EquipmentSlot[] = ['Hands', 'Armor']

export class HumanRenderer extends WalkableActorRenderer<HumanActor> {
    public actorType = ActorType.Human
    private locomotion = new WeakMap<HumanActor, HumanLocomotion>()

    private attachments = new WeakMap<
        Object3D,
        Map<EquipmentSlot, { id: EquipmentVisual; model?: Object3D }>
    >()

    public destroy() {
        super.destroy()
        for (const actor of this.actorGroupMap.keys()) this.onRemoveActor(actor)
    }

    protected onRemoveActor(actor: HumanActor) {
        const model = this.getActorGroup(actor)?.getObjectByName(
            ACTOR_MODEL_OBJECT3D_NAME,
        )
        super.onRemoveActor(actor)
        const animation = this.locomotion.get(actor)
        if (animation) {
            const { mixer } = animation
            mixer.stopAllAction()
            mixer.uncacheRoot(mixer.getRoot())
            this.locomotion.delete(actor)
        }
        if (model) this.disposeHumanModel(model)
    }

    private disposeHumanModel(model: Object3D) {
        for (const { model: attachment } of this.attachments.get(model)?.values() ?? []) {
            attachment?.removeFromParent()
        }
        const materials = new Set<Material>()
        const textures = new Set<Texture>()
        model.traverse((object) => {
            if (!(object instanceof Mesh)) return
            object.geometry.dispose()
            if (object instanceof SkinnedMesh) object.skeleton.dispose()
            for (const material of Array.isArray(object.material)
                ? object.material
                : [object.material]) {
                materials.add(material)
                for (const value of Object.values(material)) {
                    if (value instanceof Texture) textures.add(value)
                }
            }
        })
        for (const material of materials) material.dispose()
        for (const texture of textures) texture.dispose()
    }

    protected override poseCorpse(actor: HumanActor, model: Object3D, progress: number) {
        const animation = this.locomotion.get(actor)
        if (animation) {
            if (!animation.falling) {
                animation.mixer.stopAllAction()
                animation.idle.reset().setEffectiveWeight(1).play()
                animation.collapse.reset().play()
                animation.falling = true
                animation.handVisual = null
                this.updateEquipment(actor, model)
            }
            animation.mixer.setTime(progress)
        }
        const retreat = MathUtils.smoothstep(progress, 0, 0.28)
        const fall = MathUtils.smoothstep(progress, 0.55, 0.96)
        model.position.set(0, 0.025 + 0.23 * fall, -0.48 * retreat + 0.1 * fall)
        model.position.multiplyScalar(config.renderer.tileSize)
        model.rotation.x = 1.54 * fall
        model.rotation.z = (actor.seed % 2 < 1 ? -0.14 : 0.14) * fall
    }

    public createActorModel(actor: HumanActor, tile: Tile) {
        const { group, interactionShape } = super.createActorModel(actor, tile)

        loadRawGLTF(humanModelUrl).then((gltf) => {
            if (this.getActorGroup(actor) !== group) {
                this.disposeHumanModel(gltf.scene)
                return
            }

            const [idleClip, walkClip, chopClip] = prepareHumanAnimations(gltf.animations)
            if (idleClip && walkClip) {
                const mixer = new AnimationMixer(gltf.scene)
                const idle = mixer.clipAction(idleClip).play()
                const walk = mixer.clipAction(walkClip).setEffectiveWeight(0).play()
                const attack = mixer.clipAction(attackClip).setLoop(LoopOnce, 1)
                const aimSpear = mixer.clipAction(spearAimClip).setLoop(LoopOnce, 1)
                aimSpear.clampWhenFinished = true
                const swordClip = AnimationClip.findByName(gltf.animations, 'swordAttack')
                const swordAttack = swordClip
                    ? mixer.clipAction(swordClip).setLoop(LoopOnce, 1)
                    : undefined
                const build = mixer
                    .clipAction(chopClip?.clone() ?? buildClip)
                    .setLoop(LoopOnce, 1)
                const chop = chopClip
                    ? mixer
                          .clipAction(chopClip)
                          .setLoop(LoopOnce, 1)
                          .setEffectiveTimeScale(1.15)
                    : build
                const collapse = mixer.clipAction(collapseClip).setLoop(LoopOnce, 1)
                collapse.clampWhenFinished = true
                mixer.update(0)

                const { x, z } = group.position
                this.locomotion.set(actor, {
                    mixer,
                    idle,
                    walk,
                    attack,
                    aimSpear,
                    throw: mixer.clipAction(throwClip).setLoop(LoopOnce, 1),
                    swordAttack,
                    chop,
                    build,
                    collapse,
                    pickup: mixer.clipAction(pickupClip).setLoop(LoopOnce, 1),
                    lastAction: actor.lastAction,
                    handVisual: actor.getEquippedItem('Hands'),
                    carryPose: bindCarryPose(gltf.scene),
                    x,
                    z,
                    blend: 0,
                    swingElapsed: 0,
                })
            }

            if (gltf.scene) {
                gltf.scene.name = ACTOR_MODEL_OBJECT3D_NAME

                updateScale(gltf.scene)

                const shirtModel = gltf.scene.getObjectByName('Cube001_1') as SkinnedMesh
                if (shirtModel && shirtModel.material) {
                    shirtModel.material = new MeshStandardMaterial({
                        color: changeColorLightnessSaturation(
                            generateSimilarColor(0x273021, 20),
                            false,
                            0.25,
                        ),
                        roughness: 1,
                        metalness: 0,
                    })
                }

                gltf.scene.position.y = 0.025 * config.renderer.tileSize

                group.add(gltf.scene)
            }
        })

        // This can be used to make humans visible behind buildings
        // this.material.depthFunc = NotEqualDepth

        return { group, interactionShape }
    }

    private swapToProfessionActorModel(actor: HumanActor) {
        const group = this.actorGroupMap.get(actor)!
        if (!actor.profession) return

        const shirtModel = group.getObjectByName('Cube001_1') as SkinnedMesh
        if (shirtModel && shirtModel.material) {
            if (actor.profession.type === ProfessionType.Woodcutter) {
                shirtModel.material = new MeshStandardMaterial({
                    color: changeColorLightnessSaturation(
                        generateSimilarColor(config.woodcutter.color, 6),
                        false,
                        0.25,
                    ),
                    roughness: 1,
                    metalness: 0,
                })
            }
            if (actor.profession.type === ProfessionType.Guardian) {
                shirtModel.material = new MeshStandardMaterial({
                    color: generateSimilarColor(0x999999, 10, true),
                    roughness: 0.1,
                    metalness: 0.9,
                })
            }
        }
    }

    public render(clockInfo: ClockInfo): void {
        super.render(clockInfo)
        this.updateProfession()
        for (const [actor, group] of this.actorGroupMap) {
            const model = group.getObjectByName(ACTOR_MODEL_OBJECT3D_NAME)
            if (model) this.updateEquipment(actor, model)
        }
    }

    protected getFacingTarget(actor: HumanActor) {
        const animation = this.locomotion.get(actor)
        const action = actor.lastAction
        if (!animation || !action || !isSamePosition(actor.position, action.origin))
            return

        const swing = this.getSwing(actor, animation, action.kind)
        if (
            action.kind === 'aimSpear' ||
            animation.lastAction !== action ||
            swing.isRunning()
        ) {
            return action.target
        }
    }

    private getSwing(
        actor: HumanActor,
        animation: HumanLocomotion,
        kind: NonNullable<HumanActor['lastAction']>['kind'],
    ) {
        const weapon = actor.getEquippedItem('Hands')
        if (
            kind === 'attack' &&
            (weapon === null || weapon === 'sword' || weapon === 'hatchet')
        ) {
            return animation.swordAttack ?? animation.attack
        }
        return kind === 'dropWood' ? animation.pickup : animation[kind]
    }

    protected updatePosition(clockInfo: ClockInfo) {
        super.updatePosition(clockInfo)
        const { deltaTime } = clockInfo
        if (deltaTime <= 0) return

        for (const [actor, { position }] of this.actorGroupMap) {
            const animation = this.locomotion.get(actor)
            if (!animation) continue

            const distance = Math.hypot(
                position.x - animation.x,
                position.z - animation.z,
            )
            animation.x = position.x
            animation.z = position.z

            const speed = distance / (deltaTime * config.renderer.tileSize)
            const targetBlend = MathUtils.smoothstep(speed, 0.08, 1.5)
            animation.blend = MathUtils.damp(animation.blend, targetBlend, 12, deltaTime)
            // Keep the stride advancing as the walk fades into idle.
            animation.walk.setEffectiveTimeScale(MathUtils.clamp(speed / 2, 0.5, 1.5))
            // Restore the mixer's last result before it evaluates the next frame.
            // The carry pose only replaces the right arm, so the legs still walk.
            if (animation.handVisual === 'carriedLog') {
                for (const { bone, animatedRotation } of animation.carryPose) {
                    bone.quaternion.copy(animatedRotation)
                }
            }
            const action = actor.lastAction
            const swing = action && this.getSwing(actor, animation, action.kind)
            const atOrigin = action && isSamePosition(actor.position, action.origin)
            const swordAttack = animation.swordAttack
            if (swordAttack && (!atOrigin || swing !== swordAttack)) swordAttack.stop()
            if (animation.lastAction !== action) {
                // Repeated simulation ticks can arrive before the visual swing finishes.
                const finishingSwing =
                    atOrigin &&
                    (action.kind !== 'attack' || swing === swordAttack) &&
                    animation.lastAction?.kind === action.kind &&
                    swing?.isRunning()
                animation.lastAction = action
                if (!finishingSwing) {
                    animation.attack.stop()
                    animation.aimSpear.stop()
                    animation.throw.stop()
                    swordAttack?.stop()
                    animation.chop.stop()
                    animation.build.stop()
                    animation.pickup.stop()
                    if (atOrigin) {
                        animation.swingElapsed = 0
                        if (action.kind === 'aimSpear') {
                            animation.aimSpear.setDuration(
                                (spearWindupTicks * config.core.tickTime) / 1000,
                            )
                        } else if (
                            action.kind === 'pickup' ||
                            action.kind === 'dropWood'
                        ) {
                            animation.pickup.setDuration(
                                (PICKUP_TICKS * config.core.tickTime) / 1000,
                            )
                        }
                        swing?.reset().play()
                    }
                }
            }
            if (!atOrigin) swing?.stop()
            const chop = animation.chop
            const keepChopping =
                atOrigin &&
                action.kind === 'chop' &&
                actor.profession instanceof WoodcutterProfession &&
                actor.profession.isChopping
            if (chop !== animation.build) {
                chop.setLoop(
                    keepChopping ? LoopRepeat : LoopOnce,
                    keepChopping ? Infinity : 1,
                )
            }
            const keepBuilding =
                atOrigin &&
                action.kind === 'build' &&
                actor.profession instanceof BuilderProfession &&
                actor.profession.isBuilding
            animation.build.setLoop(
                keepBuilding ? LoopRepeat : LoopOnce,
                keepBuilding ? Infinity : 1,
            )
            const entryWeight = MathUtils.smoothstep(
                animation.swingElapsed,
                0,
                motionTransitionTime,
            )
            const chopWeight =
                chop === animation.build
                    ? 0
                    : getMotionWeight(chop, entryWeight, keepChopping)
            if (chop !== animation.build) chop.setEffectiveWeight(chopWeight)
            const swordWeight = swordAttack
                ? getMotionWeight(swordAttack, entryWeight)
                : 0
            swordAttack?.setEffectiveWeight(swordWeight)
            const fullBodyBuild =
                animation.build.getClip().blendMode !== AdditiveAnimationBlendMode
            const buildWeight = fullBodyBuild
                ? getMotionWeight(animation.build, entryWeight, keepBuilding)
                : 0
            if (fullBodyBuild) animation.build.setEffectiveWeight(buildWeight)
            const locomotionWeight = 1 - Math.max(chopWeight, swordWeight, buildWeight)
            animation.idle.setEffectiveWeight((1 - animation.blend) * locomotionWeight)
            animation.walk.setEffectiveWeight(animation.blend * locomotionWeight)
            animation.mixer.update(deltaTime)
            animation.swingElapsed = Math.min(
                animation.swingElapsed + deltaTime,
                motionTransitionTime,
            )
            animation.handVisual = this.getHandVisual(actor, animation)
            if (animation.handVisual === 'carriedLog') {
                const carryWeight =
                    action?.kind === 'dropWood'
                        ? 1 - MathUtils.smoothstep(animation.pickup.time, 0, 0.45)
                        : 1
                for (const { bone, rotation, animatedRotation } of animation.carryPose) {
                    animatedRotation.copy(bone.quaternion)
                    bone.quaternion.slerp(rotation, carryWeight)
                }
            }
        }
    }

    private getHandVisual(
        actor: HumanActor,
        animation: HumanLocomotion,
    ): EquipmentVisual {
        const equipped = actor.getEquippedItem('Hands')
        if (animation.lastAction?.kind === 'dropWood')
            return animation.pickup.isRunning() && animation.pickup.time < 0.55
                ? 'carriedLog'
                : null
        if (animation.pickup.isRunning()) return null
        if (equipped === 'spear' && animation.throw.isRunning()) return null
        if (animation.attack.isRunning() || animation.swordAttack?.isRunning())
            return equipped
        if (animation.lastAction?.kind === 'build' && animation.build.isRunning())
            return 'hammer'
        if (animation.chop.isRunning()) return 'hatchet'

        const profession = actor.profession
        if (profession instanceof WoodcutterProfession) {
            if (profession.isChopping) return 'hatchet'
            if (profession.hasWood) return 'carriedLog'
        }
        if (profession instanceof BuilderProfession) {
            if (profession.isBuilding) return 'hammer'
            if (profession.carriedWood > 0) return 'carriedLog'
        }
        return equipped
    }

    private updateEquipment(actor: HumanActor, skeletonRoot: Object3D) {
        let attachments = this.attachments.get(skeletonRoot)
        if (!attachments) {
            attachments = new Map()
            this.attachments.set(skeletonRoot, attachments)
        }

        const animation = this.locomotion.get(actor)
        for (const slot of equipmentSlots) {
            const id =
                slot === 'Hands' && animation
                    ? animation.handVisual
                    : actor.getEquippedItem(slot)
            const previous = attachments.get(slot)
            if (previous?.id === id) continue
            previous?.model?.removeFromParent()

            const visual =
                id === 'carriedLog' ? carriedLogModel : id && equipmentModels[id]
            const bone =
                visual &&
                skeletonRoot.getObjectByName(
                    PropertyBinding.sanitizeNodeName(visual.bone),
                )
            if (id && visual && bone) {
                const model = visual.model.clone()
                model.name = id
                model.position.set(...visual.position)
                model.rotation.set(...visual.rotation)
                model.scale.set(...visual.scale)
                bone.add(model)
                attachments.set(slot, { id, model })
            } else {
                attachments.set(slot, { id })
            }
        }
    }

    private actorPreviousProfession = new WeakMap<HumanActor, Profession>()

    protected updateProfession() {
        this.actorGroupMap.forEach((group, actor) => {
            if (!actor.profession || !group.getObjectByName(ACTOR_MODEL_OBJECT3D_NAME))
                return
            if (this.actorPreviousProfession.get(actor) === actor.profession) return
            this.actorPreviousProfession.set(actor, actor.profession)
            this.swapToProfessionActorModel(actor)
        })
    }
}
