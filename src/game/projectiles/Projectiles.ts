import { config } from '+config'
import { type Actor } from '+game/core/Actor'

export interface FlightPoint {
    x: number
    y: number
    z: number
}

interface Shot {
    origin: FlightPoint
    aim: FlightPoint
    landing: FlightPoint
    target?: Actor
    // A ground impact can be intercepted by a unit standing on the landing tile.
    onImpact: (target?: Actor) => boolean
}

export interface Projectile {
    origin: FlightPoint
    aim: FlightPoint
    landing: FlightPoint
    target?: Actor
    duration: number
    arc: number
    launchedAt: number
    landed: boolean
}

export const landedLifetime = 1.8
const projectileSpeed = 24 // Tiles per second.
const minimumFlightTime = 0.16

export class Projectiles {
    private time = 0
    private lastTick = 0
    private readonly active: (Projectile & { onImpact?: Shot['onImpact'] })[] = []

    public get shots(): readonly Projectile[] {
        return this.active
    }

    public renderTime(running: boolean) {
        const elapsed = running
            ? Math.min(performance.now() - this.lastTick, config.core.tickTime)
            : 0
        return this.time + elapsed / 1000
    }

    public launch({ origin, aim, landing, target, onImpact }: Shot) {
        const distance = Math.hypot(aim.x - origin.x, aim.z - origin.z)
        this.active.push({
            origin,
            aim,
            landing,
            target,
            duration: Math.max(minimumFlightTime, distance / projectileSpeed),
            arc: Math.max(0.42, distance * 0.13),
            launchedAt: this.time,
            landed: false,
            onImpact,
        })
    }

    public tick(deltaMs: number, isLive: (actor: Actor) => boolean) {
        this.lastTick = performance.now()
        this.time += Math.max(0, deltaMs) / 1000
        let remaining = 0
        for (const projectile of this.active) {
            const age = this.time - projectile.launchedAt
            if (age >= projectile.duration && !projectile.landed) {
                const target = projectile.target
                const hit = target && isLive(target) ? target : undefined
                const onImpact = projectile.onImpact
                projectile.onImpact = undefined
                const intercepted = onImpact?.(hit)
                if (hit || intercepted) continue
                projectile.target = undefined
                projectile.landed = true
            }
            if (age < projectile.duration + landedLifetime) {
                this.active[remaining++] = projectile
            }
        }
        this.active.length = remaining
    }
}
