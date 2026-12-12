"""Rebuild house-lod.glb with: blender -b --python scripts/bake-house-lod.py."""

from array import array
from collections import deque
from pathlib import Path

import bmesh
import bpy


MODELS = Path(__file__).resolve().parents[1] / "src/game/actors/buildings/house/models"


def select(*objects, active):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = active


def isolate_material(obj, source_material, name):
    copy = obj.copy()
    copy.data = obj.data.copy()
    copy.name = name
    bpy.context.collection.objects.link(copy)
    mesh = bmesh.new()
    mesh.from_mesh(copy.data)
    material_index = copy.data.materials.find(source_material)
    bmesh.ops.delete(
        mesh,
        geom=[face for face in mesh.faces if face.material_index != material_index],
        context="FACES",
    )
    for face in mesh.faces:
        face.material_index = 0
    mesh.to_mesh(copy.data)
    mesh.free()
    material = copy.data.materials[material_index]
    copy.data.materials.clear()
    copy.data.materials.append(material)
    return copy


def fill_unbaked_pixels(image):
    """Extend the nearest baked color into ray misses and atlas padding."""
    width, height = image.size
    pixels = array("f", [0.0]) * (width * height * 4)
    image.pixels.foreach_get(pixels)
    filled = bytearray(width * height)
    queue = deque()
    for i in range(len(filled)):
        offset = i * 4
        if pixels[offset + 3] > 0.5 and max(pixels[offset : offset + 3]) > 0.004:
            filled[i] = 1
            queue.append(i)
    if not queue:
        raise RuntimeError(f"No source color baked into {image.name}")

    while queue:
        i = queue.popleft()
        x, y = i % width, i // width
        for neighbor in (
            i - 1 if x else i,
            i + 1 if x < width - 1 else i,
            i - width if y else i,
            i + width if y < height - 1 else i,
        ):
            if filled[neighbor]:
                continue
            filled[neighbor] = 1
            pixels[neighbor * 4 : neighbor * 4 + 4] = pixels[i * 4 : i * 4 + 4]
            queue.append(neighbor)
    image.pixels.foreach_set(pixels)
    image.update()


def bake(source, target, name, size):
    select(target, active=target)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(island_margin=0.035)
    bpy.ops.object.mode_set(mode="OBJECT")

    material = target.data.materials[0].copy()
    material.name = name
    target.data.materials[0] = material
    nodes = material.node_tree.nodes
    bsdf = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (1, 1, 1, 1)
    bsdf.inputs["Metallic"].default_value = 0
    bsdf.inputs["Roughness"].default_value = 0.88

    image = bpy.data.images.new(name, size, size, alpha=True)
    texture = nodes.new("ShaderNodeTexImage")
    texture.image = image
    nodes.active = texture

    select(source, target, active=target)
    bpy.ops.object.bake(
        type="DIFFUSE",
        pass_filter={"COLOR"},
        use_selected_to_active=True,
        cage_extrusion=0.35,
        max_ray_distance=1.0,
        margin=8,
        margin_type="EXTEND",
    )
    fill_unbaked_pixels(image)
    image.pack()
    material.node_tree.links.new(texture.outputs["Color"], bsdf.inputs["Base Color"])


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(MODELS / "house.gltf"))
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 1

    near = bpy.data.objects["lod1"]
    sources = {
        "wood": isolate_material(near, "wood.001", "wood_source"),
        "roof": isolate_material(near, "Roof", "roof_source"),
    }
    lods = []
    for level in ("lod2", "lod3"):
        original = bpy.data.objects[level]
        surfaces = []
        for surface, original_material in (("wood", "wood"), ("roof", "Roof.002")):
            target = isolate_material(original, original_material, f"{level}_{surface}")
            bake(sources[surface], target, f"{level}_{surface}", 256)
            surfaces.append(target)
        bpy.data.objects.remove(original, do_unlink=True)
        select(*surfaces, active=surfaces[0])
        bpy.ops.object.join()
        surfaces[0].name = level
        lods.append(surfaces[0])

    select(*lods, active=lods[0])
    bpy.ops.export_scene.gltf(
        filepath=str(MODELS / "house-lod.glb"),
        export_format="GLB",
        use_selection=True,
    )


if __name__ == "__main__":
    main()
