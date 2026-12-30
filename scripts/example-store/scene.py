"""Cycles set-up, the plaster set and its window light. Shared by every picture."""
import math
import os
import bpy
from mathutils import Vector


def reset(w, h, samples=96, view="Khronos PBR Neutral", look="None", exposure=0.0, transparent=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    p = bpy.context.preferences.addons["cycles"].preferences
    p.compute_device_type = "OPTIX"
    p.get_devices()
    for d in p.devices:
        d.use = d.type == "OPTIX"
    c = s.cycles
    c.device, c.samples, c.use_adaptive_sampling, c.adaptive_threshold = "GPU", samples, True, 0.012
    c.use_denoising, c.denoiser = True, "OPENIMAGEDENOISE"
    c.max_bounces, c.diffuse_bounces, c.glossy_bounces, c.transmission_bounces = 12, 6, 6, 12
    c.sample_clamp_indirect = 8
    c.caustics_reflective = c.caustics_refractive = False
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = w, h, 100
    s.render.film_transparent = transparent
    s.view_settings.view_transform, s.view_settings.look, s.view_settings.exposure = view, look, exposure
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA" if transparent else "RGB"
    return s


def world(strength=0.35, hdri="interior.exr", tint=None, rot=0.0):
    w = bpy.data.worlds.new("world")
    bpy.context.scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes["Background"]
    bg.inputs["Strength"].default_value = strength
    if hdri:
        base = bpy.utils.resource_path("LOCAL")
        env = nt.nodes.new("ShaderNodeTexEnvironment")
        env.image = bpy.data.images.load(os.path.join(base, "datafiles", "studiolights", "world", hdri))
        co, mp = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Rotation"].default_value = (0, 0, rot)
        nt.links.new(co.outputs["Generated"], mp.inputs["Vector"])
        nt.links.new(mp.outputs["Vector"], env.inputs["Vector"])
        out = env.outputs["Color"]
        if tint:
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            nt.links.new(out, mix.inputs[6])
            mix.inputs[7].default_value = (*tint, 1)
            out = mix.outputs[2]
        nt.links.new(out, bg.inputs["Color"])
    elif tint:
        bg.inputs["Color"].default_value = (*tint, 1)
    return w


def camera(loc, target, lens=70, focus=None, fstop=None, shift=(0, 0)):
    cam = bpy.data.cameras.new("cam")
    ob = bpy.data.objects.new("cam", cam)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    cam.lens, cam.shift_x, cam.shift_y, cam.clip_start = lens, *shift, 0.01
    if fstop:
        cam.dof.use_dof, cam.dof.aperture_fstop = True, fstop
        cam.dof.focus_distance = (Vector(focus or target) - Vector(loc)).length
    bpy.context.scene.camera = ob
    return ob


def area(loc, target, size, power, color=(1, 1, 1), size_y=None, visible=False):
    l = bpy.data.lights.new("area", "AREA")
    l.energy, l.color, l.size = power, color, size
    if size_y:
        l.shape, l.size_y = "RECTANGLE", size_y
    ob = bpy.data.objects.new("area", l)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    ob.visible_camera = visible
    return ob


def plaster(name="plaster", color=(0.72, 0.63, 0.53), rough=0.92, bump=0.35, scale=9.0, mottled=0.06):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = rough
    b.inputs["Specular IOR Level"].default_value = 0.25
    co = nt.nodes.new("ShaderNodeTexCoord")
    big, fine = nt.nodes.new("ShaderNodeTexNoise"), nt.nodes.new("ShaderNodeTexNoise")
    big.inputs["Scale"].default_value, big.inputs["Detail"].default_value = scale * 0.35, 6
    fine.inputs["Scale"].default_value, fine.inputs["Detail"].default_value, fine.inputs["Roughness"].default_value = scale * 6, 12, 0.65
    for t in (big, fine):
        nt.links.new(co.outputs["Object"], t.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    lo, hi = [tuple(max(0, c * (1 + k)) for c in color) for k in (-mottled, mottled)]
    ramp.color_ramp.elements[0].color, ramp.color_ramp.elements[0].position = (*lo, 1), 0.35
    ramp.color_ramp.elements[1].color, ramp.color_ramp.elements[1].position = (*hi, 1), 0.65
    nt.links.new(big.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], b.inputs["Base Color"])
    bn = nt.nodes.new("ShaderNodeBump")
    bn.inputs["Strength"].default_value, bn.inputs["Distance"].default_value = bump, 0.004
    nt.links.new(fine.outputs["Fac"], bn.inputs["Height"])
    nt.links.new(bn.outputs["Normal"], b.inputs["Normal"])
    return m


def box(name, size, loc, mat, bevel=0.0, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    ob = bpy.context.object
    ob.name, ob.scale = name, size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        mod = ob.modifiers.new("bevel", "BEVEL")
        mod.width, mod.segments = bevel, 4
    if mat:
        ob.data.materials.append(mat)
    return ob


def window_sun(strength=5.0, color=(1.0, 0.80, 0.58), azimuth=-38, elevation=33, at=(0, 0.6, 0.3), panes=(2, 3), pane=(0.20, 0.17), bar=0.022, soft=0.9, dist=1.6):
    """Low sun through a window frame, throwing its panes on the wall around `at`."""
    az, el = math.radians(azimuth), math.radians(elevation)
    d = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))  # towards the sun
    l = bpy.data.lights.new("sun", "SUN")
    l.energy, l.color, l.angle = strength, color, math.radians(soft)
    s = bpy.data.objects.new("sun", l)
    bpy.context.scene.collection.objects.link(s)
    s.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
    c = Vector(at) + d * dist
    mat = bpy.data.materials.new("gobo")
    mat.use_nodes = True
    mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0, 0, 0, 1)
    cols, rows = panes
    W, H = cols * pane[0] + (cols + 1) * bar, rows * pane[1] + (rows + 1) * bar
    parts = [((3.0, H), (-(W / 2 + 1.5), 0)), ((3.0, H), (W / 2 + 1.5, 0)), ((W + 6, 3.0), (0, H / 2 + 1.5)), ((W + 6, 3.0), (0, -(H / 2 + 1.5)))]
    parts += [((bar, H), (-W / 2 + bar / 2 + i * (pane[0] + bar), 0)) for i in range(cols + 1)]
    parts += [((W, bar), (0, -H / 2 + bar / 2 + i * (pane[1] + bar))) for i in range(rows + 1)]
    for (w, h), (x, z) in parts:
        ob = box("gobo", (w, 0.01, h), (c.x + x, c.y, c.z + z), mat)
        for a in ("visible_camera", "visible_diffuse", "visible_glossy", "visible_transmission"):
            setattr(ob, a, False)
    return s


def render(path):
    bpy.context.scene.render.filepath = os.path.abspath(path)
    bpy.ops.render.render(write_still=True)
    print("WROTE", path, flush=True)
