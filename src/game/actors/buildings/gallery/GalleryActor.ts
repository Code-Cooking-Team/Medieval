import { config } from '+config'
import { BuildingActor } from '+game/core/BuildingActor'
import { buildingSurfaceId } from '+game/core/buildingSurfaces'
import { InstancedBuildingRenderer } from '+game/renderer/lib/InstancedBuildingRenderer'
import { ActorType } from '+game/types'
import { rotationIndexToDeg } from '+helpers/math'

import { Matrix4, Vector3 } from 'three'

import { ownsWallLink, type WallLink } from '../walls/wallLinks'
import { galleryBlueprint, galleryStairsBlueprint } from './galleryBlueprints'
import { galleryLinkPieces } from './galleryJoins'

export class GalleryActor extends BuildingActor {
    public type = ActorType.Gallery
    public blueprint = galleryBlueprint
}

export class GalleryStairsActor extends BuildingActor {
    public type = ActorType.GalleryStairs
    public blueprint = galleryStairsBlueprint
}

export class GalleryRenderer extends InstancedBuildingRenderer<GalleryActor, string> {
    public actorType = ActorType.Gallery
    protected buildingModel = galleryBlueprint.buildingModel

    private revision = -1
    private connections = new Map<GalleryActor, { links: WallLink[]; state: string }>()

    protected getModelState(actor: GalleryActor) {
        const { surfaces } = this.game.pf
        if (this.revision !== surfaces.revision) {
            this.revision = surfaces.revision
            this.connections.clear()
        }
        const cached = this.connections.get(actor)
        if (cached) return cached.state

        const deck = surfaces.get(buildingSurfaceId(actor, 0))
        const links: WallLink[] = []
        if (deck) {
            for (const neighbor of surfaces.joinedSurfaces(deck)) {
                if (!ownsWallLink(deck.position, neighbor.position)) continue
                const dx = neighbor.position[0] - deck.position[0]
                const dz = neighbor.position[1] - deck.position[1]
                if (dx && dz) links.push({ dx, dz, rise: neighbor.height - deck.height })
            }
        }
        const state = links.map(({ dx, dz, rise }) => [dx, dz, rise].join(',')).join('|')
        this.connections.set(actor, { links, state })
        return state
    }

    protected getActorPrimitives(
        actor: GalleryActor,
        level: number,
        state: string | undefined,
    ) {
        const tileSize = config.renderer.tileSize
        const transform = new Matrix4()
            .makeRotationY(-rotationIndexToDeg(actor.rotation))
            .scale(new Vector3(tileSize, tileSize, tileSize))
        const links = this.connections.get(actor)!.links
        return [
            ...super.getActorPrimitives(actor, level, state),
            ...links.flatMap((link) =>
                galleryLinkPieces(link).map(({ mesh, matrix }) => ({
                    mesh,
                    matrix: matrix.premultiply(transform),
                })),
            ),
        ]
    }

    public destroy() {
        this.connections.clear()
        super.destroy()
    }
}

export class GalleryStairsRenderer extends InstancedBuildingRenderer<GalleryStairsActor> {
    public actorType = ActorType.GalleryStairs
    protected buildingModel = galleryStairsBlueprint.buildingModel
}
