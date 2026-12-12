import { expect, test } from 'bun:test'
import {
    BoxGeometry,
    DoubleSide,
    Group,
    Mesh,
    MeshStandardMaterial,
    PlaneGeometry,
    Vector3,
} from 'three'

import { prepareBuildingLod } from './prepareBuildingLod'

test('distant windows keep their source shape and sit in front of the simplified facade', () => {
    const root = new Group()
    const near = new Group()
    near.name = 'near'
    near.position.set(1, 0, 0)
    const far = new Group()
    far.name = 'far'
    far.position.set(1, 0, 0.1)
    root.add(near, far)

    const window = new Mesh(
        new PlaneGeometry(0.5, 0.5),
        new MeshStandardMaterial({ name: 'Window', emissive: 0xffcc88 }),
    )
    window.geometry.computeBoundingSphere()
    near.add(window)
    const obsoleteWindow = window.clone()
    const roof = new MeshStandardMaterial({
        name: 'Roof',
        metalness: 0.4,
        side: DoubleSide,
    })
    const facade = new Mesh(new BoxGeometry(2, 2, 0.12), roof)
    far.add(obsoleteWindow, facade)

    prepareBuildingLod(root, 'near', ['far'])
    root.updateMatrixWorld(true)

    expect(obsoleteWindow.parent).toBeNull()
    expect(facade.material.flatShading).toBe(true)
    expect(facade.material.metalness).toBe(0)
    expect(roof.metalness).toBe(0.4)
    const [glass] = far.children.filter((piece) => piece !== facade) as (typeof window)[]
    expect(glass?.castShadow).toBe(false)
    expect(glass?.material.emissiveIntensity).toBeGreaterThan(
        window.material.emissiveIntensity,
    )
    const vertex = new Vector3().fromBufferAttribute(
        glass!.geometry.getAttribute('position'),
        0,
    )
    glass!.localToWorld(vertex)
    expect(vertex.x).toBeCloseTo(0.75)
    expect(vertex.z).toBeCloseTo(0.185)
    expect(glass!.geometry.boundingSphere?.center.z).toBeCloseTo(0.185)
})
