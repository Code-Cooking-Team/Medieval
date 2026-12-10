import { config } from '+config'
import { ACTOR_MODEL_OBJECT3D_NAME } from '+game/const'
import { type Corpse, corpseFallMs } from '+game/core/Corpse'
import { type WalkableActor } from '+game/core/WalkableActor'
import { type ClockInfo, type Position } from '+game/types'
import { updateObjectPosition } from '+helpers/three'

import { type Camera, type Group, type Object3D, Quaternion, Vector3 } from 'three'

import { ActorRenderer } from './ActorRenderer'

export abstract class WalkableActorRenderer<
    TActor extends WalkableActor,
> extends ActorRenderer<TActor> {
    private readonly rotationUp = new Vector3(0, 1, 0)
    private readonly targetHeading = new Quaternion()

    private readonly fallen = new Map<
        TActor,
        { group: Group; progress: number; settled: boolean }
    >()

    public override init() {
        super.init()
        this.game.emitter.on('corpseRemoved', this.handleCorpseRemoved)
        for (const { actor } of this.game.corpses.values()) {
            if (actor.type !== this.actorType) continue
            this.onAddActor(actor as TActor)
            this.onActorRemoved(actor as TActor)
        }
    }

    public override destroy() {
        this.game.emitter.off('corpseRemoved', this.handleCorpseRemoved)
        for (const actor of this.fallen.keys()) this.removeCorpse(actor)
        super.destroy()
    }

    protected override getActorGroup(actor: TActor) {
        return super.getActorGroup(actor) ?? this.fallen.get(actor)?.group
    }

    protected override onActorRemoved(actor: TActor) {
        const corpse = this.game.corpses.get(actor.id)
        const group = this.actorGroupMap.get(actor)
        if (!corpse || !group) {
            super.onActorRemoved(actor)
            return
        }

        this.detachActorUI(actor, group)
        this.actorGroupMap.delete(actor)
        updateObjectPosition(group, actor.position, corpse.height)
        this.fallen.set(actor, {
            group,
            progress: Math.min(1, corpse.ageMs / corpseFallMs),
            settled: false,
        })
    }

    private handleCorpseRemoved = ({ data }: { data: Corpse }) => {
        this.removeCorpse(data.actor as TActor)
    }

    private removeCorpse(actor: TActor) {
        if (!this.fallen.has(actor)) return
        this.onRemoveActor(actor)
        this.fallen.delete(actor)
    }

    public override render(clockInfo: ClockInfo, camera?: Camera) {
        super.render(clockInfo, camera)
        for (const [actor, view] of this.fallen) {
            if (view.settled) continue
            view.progress = Math.min(
                1,
                view.progress + (clockInfo.deltaTime * 1000) / corpseFallMs,
            )
            const model = view.group.getObjectByName(ACTOR_MODEL_OBJECT3D_NAME)
            if (!model) continue
            this.poseCorpse(actor, model, view.progress)
            view.settled = view.progress === 1
        }
    }

    protected poseCorpse(_actor: TActor, _model: Object3D, _progress: number) {}

    protected updatePosition(clockInfo: ClockInfo) {
        this.updateRotation(clockInfo)
        this.actorGroupMap.forEach((group, actor) => {
            const speed = Math.min(
                clockInfo.deltaTime * config.walkableRenderer.movementSmoothness,
                1,
            )
            const [x, y] = actor.position
            const tile = this.game.world.getTile(actor.position)

            const tileX = x * config.renderer.tileSize
            const tileY = y * config.renderer.tileSize
            const height = actor.surface
                ? (this.game.pf.surfaces.height(actor.standingPosition) ?? tile.height)
                : tile.height
            const tileHeight = height * config.renderer.tileSize

            group.position.x += (tileX - group.position.x) * speed
            group.position.z += (tileY - group.position.z) * speed
            group.position.y += (tileHeight - group.position.y) * speed
        })
    }

    protected getFacingTarget(_actor: TActor): Position | undefined {
        return undefined
    }

    protected updateRotation({ deltaTime }: ClockInfo) {
        const tileSize = config.renderer.tileSize
        const step = deltaTime * config.walkableRenderer.rotationSmoothness

        for (const [actor, group] of this.actorGroupMap) {
            // A strike faces its target on the ground plane while the mesh settles into place.
            const target = this.getFacingTarget(actor)
            const [x, z] = target
                ? [
                      (target[0] - actor.position[0]) * tileSize,
                      (target[1] - actor.position[1]) * tileSize,
                  ]
                : [
                      actor.position[0] * tileSize - group.position.x,
                      actor.position[1] * tileSize - group.position.z,
                  ]
            if (Math.hypot(x, z) < tileSize * 0.025) continue

            this.targetHeading.setFromAxisAngle(this.rotationUp, Math.atan2(x, z))
            // Face the target before the swing starts, even after a full turn.
            if (target) group.quaternion.copy(this.targetHeading)
            else group.quaternion.rotateTowards(this.targetHeading, step)
        }
    }
}
