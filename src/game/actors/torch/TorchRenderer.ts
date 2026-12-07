import { config } from '+config'
import { ACTOR_MODEL_OBJECT3D_NAME } from '+game/const'
import { ActorRenderer } from '+game/renderer/lib/ActorRenderer'
import { ActorType } from '+game/types'
import { type Tile } from '+game/world/Tile'

import {
    CylinderGeometry,
    Group,
    Mesh,
    MeshStandardMaterial,
    OctahedronGeometry,
    PointLight,
} from 'three'

import { type TorchActor } from './TorchActor'

const FLAME_HEIGHT = 0.84
const FLAME_COLOR = 0xff982f

export class TorchRenderer extends ActorRenderer<TorchActor> {
    public actorType = ActorType.Torch

    private postGeometry = new CylinderGeometry(0.055, 0.075, 0.76, 6)
    private postMaterial = new MeshStandardMaterial({ color: 0x68452d })
    private flameGeometry = new OctahedronGeometry(1).scale(0.12, 0.16, 0.12)
    private flameMaterial = new MeshStandardMaterial({
        color: FLAME_COLOR,
        emissive: FLAME_COLOR,
        emissiveIntensity: 3,
    })

    public createActorModel(actor: TorchActor, tile: Tile) {
        const { group, interactionShape } = super.createActorModel(actor, tile)
        const tileSize = config.renderer.tileSize

        const model = new Group()
        model.name = ACTOR_MODEL_OBJECT3D_NAME
        model.scale.setScalar(tileSize)

        const post = new Mesh(this.postGeometry, this.postMaterial)
        post.position.y = 0.38
        const flame = new Mesh(this.flameGeometry, this.flameMaterial)
        flame.position.y = FLAME_HEIGHT
        model.add(post, flame)

        const light = new PointLight(FLAME_COLOR, 0.6, 6 * tileSize)
        light.position.y = FLAME_HEIGHT * tileSize
        group.add(model, light)

        return { group, interactionShape }
    }

    protected onRemoveActor(actor: TorchActor) {
        this.actorGroupMap
            .get(actor)
            ?.children.find((child) => child instanceof PointLight)
            ?.dispose()
        super.onRemoveActor(actor)
    }

    public destroy() {
        super.destroy()
        for (const actor of this.actorGroupMap.keys()) this.onRemoveActor(actor)
        this.postGeometry.dispose()
        this.postMaterial.dispose()
        this.flameGeometry.dispose()
        this.flameMaterial.dispose()
    }
}
