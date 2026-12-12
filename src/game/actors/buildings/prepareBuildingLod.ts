import {
    type BufferGeometry,
    type Group,
    Matrix3,
    Matrix4,
    Mesh,
    MeshStandardMaterial,
    type Object3D,
    Raycaster,
    Vector3,
} from 'three'

type Surface = Mesh<BufferGeometry, MeshStandardMaterial>

const isWindow = (material: MeshStandardMaterial) => material.name === 'Window'

function surfaceMeshes(level: Object3D) {
    const meshes: Surface[] = []
    level.traverse((object) => {
        if (object instanceof Mesh && object.material instanceof MeshStandardMaterial) {
            meshes.push(object)
        }
    })
    return meshes
}

function placeWindow(window: Surface, far: Object3D, facades: Surface[]) {
    const material = window.material.clone()
    material.emissiveIntensity *= 1.65
    const geometry = window.geometry.clone()
    const position = geometry.getAttribute('position')
    const normal = geometry.getAttribute('normal')
    const normalMatrix = new Matrix3().getNormalMatrix(window.matrixWorld)
    const worldToWindow = new Matrix4().copy(window.matrixWorld).invert()
    const worldPoint = new Vector3()
    const outward = new Vector3()
    const facadeNormal = new Vector3()
    const facadeNormalMatrix = new Matrix3()
    // The simplified shell may sit slightly forward of the original glass.
    const ray = new Raycaster(undefined, undefined, 0, 0.4)
    for (let i = 0; i < position.count; i++) {
        worldPoint.fromBufferAttribute(position, i).applyMatrix4(window.matrixWorld)
        outward.fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix)
        ray.set(worldPoint, outward)
        const facade = ray
            .intersectObjects(facades, false)
            .findLast(({ face, object }) => {
                if (!face) return false
                facadeNormalMatrix.getNormalMatrix(object.matrixWorld)
                return (
                    facadeNormal
                        .copy(face.normal)
                        .applyNormalMatrix(facadeNormalMatrix)
                        .dot(outward) > 0.7
                )
            })
        worldPoint.addScaledVector(outward, (facade?.distance ?? 0) + 0.025)
        worldPoint.applyMatrix4(worldToWindow)
        position.setXYZ(i, worldPoint.x, worldPoint.y, worldPoint.z)
    }
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    const glass = new Mesh(geometry, material)
    glass.matrixAutoUpdate = false
    glass.matrix.copy(far.matrixWorld).invert().multiply(window.matrixWorld)
    far.add(glass)
}

export function prepareBuildingLod(root: Group, nearName: string, farNames: string[]) {
    const near = root.getObjectByName(nearName)
    if (!near) return root

    root.updateMatrixWorld(true)
    const windows = surfaceMeshes(near).filter(({ material }) => isWindow(material))
    const matte = new Map<MeshStandardMaterial, MeshStandardMaterial>()
    for (const name of farNames) {
        const far = root.getObjectByName(name)
        if (!far) continue
        const facades: Surface[] = []
        for (const mesh of surfaceMeshes(far)) {
            const source = mesh.material
            if (isWindow(source) && windows.length) {
                mesh.removeFromParent()
                continue
            }
            let material = matte.get(source)
            if (!material) {
                material = source.clone()
                // Decimated GLTF indices still point at the source's smooth normals.
                material.flatShading = true
                if (/^(Roof|stone\.textured)/.test(material.name)) {
                    material.metalness = 0
                    material.roughness = 0.88
                }
                matte.set(source, material)
            }
            mesh.material = material
            facades.push(mesh)
        }
        for (const window of windows) placeWindow(window, far, facades)
    }
    return root
}
