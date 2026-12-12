import { config } from '+config'
import { type BuildingActor } from '+game/core/BuildingActor'
import { InstancedBuildingRenderer } from '+game/renderer/lib/InstancedBuildingRenderer'
import { type Position } from '+game/types'
import { rotationIndexToDeg } from '+helpers/math'

import { Matrix4, Vector3 } from 'three'

import { type WallPiece } from './wallLinkModels'
import { findWallLinks, ownsWallLink, type WallLink, wallTileKey } from './wallLinks'

export abstract class ConnectedWallRenderer<
    TActor extends BuildingActor,
> extends InstancedBuildingRenderer<TActor, string> {
    private walls = new Map<string, TActor>()
    private links = new Map<
        TActor,
        {
            revision: number
            tileRevision: number
            rotation: number
            state: string
            links: WallLink[]
        }
    >()
    private revision = 0

    protected abstract linkPieces(link: WallLink): WallPiece[]

    public destroy() {
        this.walls.clear()
        this.links.clear()
        super.destroy()
    }

    protected onAddActor(actor: TActor) {
        super.onAddActor(actor)
        this.walls.set(wallTileKey(actor.position), actor)
        this.revision++
    }

    protected onRemoveActor(actor: TActor) {
        super.onRemoveActor(actor)
        this.walls.delete(wallTileKey(actor.position))
        this.links.delete(actor)
        this.revision++
    }

    protected getModelState(actor: TActor) {
        const cached = this.links.get(actor)
        const { tileRevision } = this.game.world
        if (
            cached?.revision === this.revision &&
            cached.tileRevision === tileRevision &&
            cached.rotation === actor.rotation
        ) {
            return cached.state
        }

        const heightAt = (position: Position) => this.game.world.getTile(position).height
        const links = findWallLinks(
            actor.position,
            heightAt(actor.position),
            (position) => {
                const neighbor = this.walls.get(wallTileKey(position))
                return neighbor?.player === actor.player ? heightAt(position) : undefined
            },
            (position) => ownsWallLink(actor.position, position),
        )
        const state = [
            actor.rotation,
            ...links.map(({ dx, dz, rise }) => [dx, dz, rise]),
        ].join('|')
        this.links.set(actor, {
            revision: this.revision,
            tileRevision,
            rotation: actor.rotation,
            state,
            links,
        })
        return state
    }

    protected getActorPrimitives(
        actor: TActor,
        level: number,
        state: string | undefined,
    ) {
        const ts = config.renderer.tileSize
        const local = new Matrix4()
            .makeRotationY(-rotationIndexToDeg(actor.rotation))
            .scale(new Vector3(ts, ts, ts))
        return [
            ...super.getActorPrimitives(actor, level, state),
            ...this.links.get(actor)!.links.flatMap((link) =>
                this.linkPieces(link).map(({ mesh, matrix }) => ({
                    mesh,
                    matrix: matrix.premultiply(local),
                })),
            ),
        ]
    }
}
