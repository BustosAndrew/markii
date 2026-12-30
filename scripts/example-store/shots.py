"""Every picture in the example store.

    python shots.py <props folder> <output folder> [--draft] name [name…]

Needs Blender's Python module (`pip install bpy`) and, for the rooms, CC0 props and
textures from Poly Haven laid out as models/<id>/<id>.gltf and tex/<id>/{diff,rough,nor}.jpg.
"""
import math
import os
import sys
import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lamps as L  # noqa: E402
import scene as S  # noqa: E402

DRAFT = "--draft" in sys.argv
ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
PROPS, OUT, NAMES = ARGS[0], ARGS[1], ARGS[2:]


def start(w, h, samples, **kw):
    k = 0.4 if DRAFT else 1
    return S.reset(int(w * k), int(h * k), 40 if DRAFT else samples, **kw)


def prop(name, loc=(0, 0, 0), rot=0.0, scale=1.0):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(PROPS, "models", name, name + ".gltf"))
    new = [o for o in bpy.data.objects if o not in before]
    root = L.empty(name, None, loc, (0, 0, rot))
    root.scale = (scale,) * 3
    for o in new:
        if o.parent is None:
            o.parent = root
    return root


def wood(tex, scale=1.0, rough=1.0, rot=0.0, tint=None):
    name = f"{tex}-{scale}-{rot}-{tint}"
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    co, mp = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (scale,) * 3
    mp.inputs["Rotation"].default_value = (0, 0, rot)
    nt.links.new(co.outputs["Object"], mp.inputs["Vector"])

    def img(kind, data):
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(os.path.join(PROPS, "tex", tex, kind + ".jpg"))
        n.projection, n.projection_blend = "BOX", 0.1
        if data:
            n.image.colorspace_settings.name = "Non-Color"
        nt.links.new(mp.outputs["Vector"], n.inputs["Vector"])
        return n

    col = img("diff", False).outputs["Color"]
    if tint:
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
        mix.inputs["Factor"].default_value = 1
        nt.links.new(col, mix.inputs[6])
        mix.inputs[7].default_value = (*tint, 1)
        col = mix.outputs[2]
    nt.links.new(col, b.inputs["Base Color"])
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    mul.inputs[1].default_value = rough
    nt.links.new(img("rough", True).outputs["Color"], mul.inputs[0])
    nt.links.new(mul.outputs[0], b.inputs["Roughness"])
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nm.inputs["Strength"].default_value = 0.6
    nt.links.new(img("nor", True).outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
    return m


def flat(name, color, rough=0.7):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value, b.inputs["Roughness"].default_value = (*color, 1), rough
    return m


def books(loc, specs, rot=0.0):
    """A stack of cloth-bound books: (width, depth, thickness, colour, twist)."""
    z = loc[2]
    paper = flat("paper", (0.74, 0.67, 0.55), 0.9)
    for i, (w, d, t, c, tw) in enumerate(specs):
        g = L.empty("book", None, (loc[0], loc[1], z), (0, 0, rot + tw))
        cloth = flat(f"cloth-{i}-{c}", c, 0.85)
        for ob in (S.box("cover", (w, d, 0.0028), (0, 0, 0.0014), cloth, 0.0008), S.box("cover", (w, d, 0.0028), (0, 0, t - 0.0014), cloth, 0.0008),
                   S.box("spine", (w, 0.0030, t), (0, -d / 2 + 0.0015, t / 2), cloth, 0.0010), S.box("pages", (w - 0.008, d - 0.008, t - 0.005), (0, 0.001, t / 2), paper)):
            ob.parent = g
        z += t
    return z


# ---------- the shop: one plaster set, one window ----------

WALL = (0.82, 0.70, 0.56)
DAY = (0.56, "interior.exr", (1.0, 0.90, 0.78))
WARM = (1.0, 0.72, 0.50)
NIGHT = (0.10, "interior.exr", (0.74, 0.74, 1.0))

def plaster_set(wall_y=0.42, lit=True, at=(-0.30, 0.42, 0.36), panes=(2, 3), pane=(0.17, 0.15)):
    S.world(*DAY if lit else NIGHT)
    S.box("table", (12, 9, 0.1), (0, -4.0, -0.05), S.plaster("stone", (0.72, 0.62, 0.50), 0.8, 0.2, 40, 0.03))
    S.box("wall", (12, 0.1, 6), (0, wall_y + 0.05, 2.9), S.plaster(color=WALL))
    if lit:
        S.window_sun(strength=4.2, azimuth=-52, elevation=30, at=at, panes=panes, pane=pane, soft=0.42, dist=6.0)


CARD = (1200, 1500, 128)


def card(kind, finish, lit=True):
    start(*CARD, exposure=-0.25 if kind == "bulb" else 0.10 if lit else 0.6)
    if kind == "table":
        plaster_set(lit=lit)
        L.table(finish, 7 if lit else 16, (0.035, 0, 0))
        S.area((-1.0, -1.3, 1.2), (0, 0, 0.2), 0.7, 11 if lit else 1.1, WARM if not lit else (1, 1, 1))
        S.camera((0, -1.75, 0.33), (0, 0, 0.170), 82)
    elif kind == "go":
        plaster_set(lit=lit, at=(-0.20, 0.42, 0.24), pane=(0.13, 0.11))
        L.go(finish, 7)
        S.area((-1.0, -1.3, 1.0), (0, 0, 0.12), 0.6, 8 if lit else 0.8, WARM if not lit else (1, 1, 1))
        S.camera((0, -1.5, 0.27), (0, 0, 0.112), 110)
    elif kind == "dimmer":
        plaster_set(at=(-0.12, 0.42, 0.12), pane=(0.09, 0.07))
        L.dimmer(finish, rot=0.35)
        S.area((-0.7, -0.8, 0.7), (0, 0, 0.02), 0.4, 4)
        S.camera((0, -0.62, 0.36), (0, 0, 0.012), 118, focus=(0, -0.01, 0.036), fstop=7)
    elif kind == "bulb":
        plaster_set(lit=False)
        L.bulb((0.012, 0, 0.0135), (0, math.radians(82), math.radians(28)), 9)
        S.area((-0.8, -0.8, 0.9), (0, 0, 0.03), 0.5, 2.2, (0.75, 0.84, 1.0))
        S.camera((0.045, -0.75, 0.22), (0.045, 0, 0.040), 92, fstop=9)
    elif kind == "wall":
        S.world(*DAY if lit else NIGHT)
        S.box("wall", (8, 0.1, 6), (0, 0.05, 1), S.plaster(color=WALL))
        if lit:
            S.window_sun(strength=4.2, azimuth=-50, elevation=32, at=(-0.20, 0, 0.13), pane=(0.17, 0.15), soft=1.5)
        L.wall(finish, 7, (0.095, 0, 0))
        S.area((-1.0, -1.4, 1.2), (0, 0, 0.1), 0.7, 11 if lit else 1.1, WARM if not lit else (1, 1, 1))
        S.camera((0.10, -1.75, 0.10), (0, 0, 0.000), 82)
    elif kind == "pendant":
        S.world(*DAY)
        S.box("wall", (9, 0.1, 7), (0, 0.75, 1), S.plaster(color=WALL))
        S.window_sun(strength=4.2, azimuth=-52, elevation=30, at=(-0.42, 0.70, 0.12), pane=(0.27, 0.24), soft=1.5, dist=2.4)
        L.pendant(finish, 9, (0.02, 0, 0), 2.0)
        S.area((-1.6, -2.0, 1.4), (0, 0, 0.15), 1.0, 26)
        S.camera((0, -2.9, -0.02), (0, 0, 0.235), 82)
    elif kind == "floor":
        S.world(*DAY)
        S.box("floor", (9, 5, 0.1), (0, 0, -0.05), wood("oak_veneer_01", 0.7, 1.0))
        S.box("wall", (9, 0.1, 6), (0, 0.65, 2.9), S.plaster(color=WALL))
        S.box("skirting", (9, 0.016, 0.11), (0, 0.592, 0.055), flat("skirting", (0.74, 0.68, 0.60), 0.5), 0.003)
        S.window_sun(strength=4.2, azimuth=-48, elevation=30, at=(-0.42, 0.60, 0.98), pane=(0.36, 0.32), soft=1.2, dist=3.0)
        L.floor(finish, 16, (0.12, 0, 0))
        S.area((-2.2, -2.6, 2.4), (0, 0, 0.8), 1.4, 60)
        S.camera((0, -5.6, 1.05), (0, 0, 0.765), 100)


# ---------- the opening scene, at three times of day ----------

def hero(time):
    night = time == "night"
    start(2400, 1350, 200, view="AgX", look="AgX - Medium High Contrast", exposure={"sun": 0.62, "dusk": 0.45, "night": 0.85}[time])
    S.world({"sun": 0.30, "dusk": 0.16, "night": 0.05}[time], tint={"sun": (1, 0.86, 0.74), "dusk": (0.62, 0.52, 0.86), "night": (0.40, 0.52, 1.0)}[time])
    S.box("top", (7, 1.8, 0.045), (0, -0.55, -0.0225), wood("natural_walnut_veneer", 1.1, 0.8, math.pi / 2), 0.004)
    S.box("wall", (9, 0.1, 5), (0, 0.36, 1.6), S.plaster(color=(0.70, 0.56, 0.43), bump=0.45))
    if time == "sun":
        S.window_sun(strength=6.5, color=(1, 0.66, 0.36), azimuth=-58, elevation=20, at=(-0.30, 0.31, 0.44), panes=(3, 3), pane=(0.27, 0.19), bar=0.028, soft=1.2, dist=2.4)
    if time == "dusk":
        S.window_sun(strength=2.0, color=(1, 0.30, 0.16), azimuth=-62, elevation=9, at=(0.10, 0.31, 0.60), panes=(3, 3), pane=(0.27, 0.19), bar=0.028, soft=2.4, dist=2.4)
    S.area((-1.8, -1.6, 1.7), (0.3, 0, 0.2), 1.0, {"sun": 9, "dusk": 3.0, "night": 3.4}[time], {"sun": (1, 0.9, 0.8), "dusk": (0.6, 0.55, 1), "night": (1, 0.66, 0.42)}[time])
    top = books((0.125, -0.02, 0), [(0.235, 0.165, 0.030, (0.055, 0.070, 0.105), 0.05), (0.205, 0.145, 0.022, (0.50, 0.42, 0.30), -0.09)])
    prop("ceramic_vase_03", (0.76, 0.10, 0), 0.4, 0.95)
    prop("wooden_bowl_01", (0.15, -0.03, top), 0.2, 0.42)
    L.table("cherry", 30 if night else 0.0, (0.425, 0.02, 0), cord=True)
    if night:
        l = bpy.data.lights.new("pool", "SPOT")
        l.energy, l.color, l.spot_size, l.spot_blend, l.shadow_soft_size = 15, (1, 0.60, 0.30), math.radians(128), 0.8, 0.03
        o = bpy.data.objects.new("pool", l)
        bpy.context.scene.collection.objects.link(o)
        o.location = (0.425 - 0.115, 0.02, 0.262)
        o.rotation_euler = (0, math.radians(30), 0)
    S.camera((0.02, -2.15, 0.36), (0.02, 0, 0.285), 62)


# ---------- one colour at a time: the lamp on a set painted to match ----------

PAINT = {"cherry": (0.30, 0.010, 0.016), "olive": (0.125, 0.140, 0.040), "ink": (0.022, 0.036, 0.085)}


def tone(finish):
    start(1600, 1500, 144, exposure=0.5)
    S.world(0.40, tint=(1, 0.93, 0.86))
    paint = S.plaster("paint", PAINT[finish], 0.6, 0.12, 30, 0.02)
    S.box("table", (12, 9, 0.1), (0, -4.0, -0.05), paint)
    S.box("wall", (12, 0.1, 6), (0, 0.55, 2.9), paint)
    L.table(finish, 60, (0.035, 0, 0))
    lamp_spot((-0.08, 0, 0.245), 9, (-0.17, 0, 0), 125)
    S.area((-1.2, -1.3, 1.5), (0, 0, 0.2), 0.8, 17)
    S.area((1.4, 0.1, 0.9), (0, 0, 0.2), 0.4, 7, (1, 0.8, 0.62))
    S.camera((0, -1.9, 0.36), (0, 0, 0.178), 88)


# ---------- the lamp in pieces: one transparent picture per part, one camera ----------

PARTS = ("shade", "bulb", "joint", "arm", "base", "cord")


def part(name):
    start(1100, 1400, 128, transparent=True, exposure=0.1)
    S.world(1.0, tint=(1, 0.95, 0.90))
    L.table("cherry", 5, cord=True)
    keep = {"shade": ("shade-outer", "shade-lip", "shade-inner"), "bulb": ("shade-socket", "shade-bulb"),
            "joint": ("wheel", "wheel-cap", "pin", "stub"), "arm": ("arm", "collar", "foot-ring"), "base": ("base", "felt"), "cord": ("cord",)}[name]
    for o in bpy.data.objects:
        if o.type in ("MESH", "CURVE") and o.name.split(".")[0] not in keep:
            o.hide_render = True
    S.area((-1.0, -1.3, 1.2), (0, 0, 0.2), 0.7, 14)
    S.area((1.2, -0.6, 0.6), (0, 0, 0.2), 0.3, 5, (1, 0.85, 0.7))
    cam = S.camera((0.0, -2.0, 0.42), (0, 0, 0.18), 70)
    cam.data.type, cam.data.ortho_scale = "ORTHO", 0.62


# ---------- the joint, close enough to see the screw ----------

def fix(name):
    """One part on its own, filling a square."""
    part(name)
    s, cam = bpy.context.scene, bpy.context.scene.camera
    bpy.context.view_layer.update()
    seen = [cam.matrix_world.inverted() @ o.matrix_world @ Vector(c) for o in s.objects if o.type in ("MESH", "CURVE") and not o.hide_render for c in o.bound_box]
    lo, hi = [[f(p[i] for p in seen) for i in (0, 1)] for f in (min, max)]
    cam.location = cam.matrix_world @ Vector(((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, 0))
    cam.data.ortho_scale = max(hi[0] - lo[0], hi[1] - lo[1]) * 1.3
    s.render.resolution_x = s.render.resolution_y = 400 if DRAFT else 800


def care_joint():
    start(1500, 1500, 160, exposure=0.05)
    plaster_set(at=(-0.16, 0.42, 0.30), pane=(0.13, 0.11))
    L.table("cherry", 7, (0.035, 0, 0), cord=True)
    S.area((-0.8, -1.0, 0.9), (0, 0, 0.25), 0.5, 7)
    S.area((0.7, -0.5, 0.5), (0.03, 0, 0.27), 0.2, 1.6, (1, 0.86, 0.7))
    j = next(o for o in bpy.data.objects if o.name.split(".")[0] == "wheel")
    bpy.context.view_layer.update()
    at = j.matrix_world.translation
    S.camera((at.x + 0.10, -0.62, at.z + 0.07), (at.x - 0.030, 0, at.z - 0.012), 92, focus=(at.x, at.y - 0.012, at.z), fstop=5.6)


# ---------- rooms ----------

def night_room(exposure=0.6, world=0.07, wall=(0.46, 0.36, 0.27)):
    start(2000, 1250, 176, view="AgX", look="AgX - Medium High Contrast", exposure=exposure)
    S.world(world, tint=(0.45, 0.55, 1.0))
    return S.plaster(color=wall, bump=0.4)


def lamp_spot(loc, power, target=None, size=120):
    l = bpy.data.lights.new("spot", "SPOT")
    l.energy, l.color, l.spot_size, l.spot_blend, l.shadow_soft_size = power, (1, 0.62, 0.33), math.radians(size), 0.8, 0.04
    o = bpy.data.objects.new("spot", l)
    bpy.context.scene.collection.objects.link(o)
    o.location = loc
    if target:
        o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return o


def room_reading():
    w = night_room(wall=(0.115, 0.135, 0.050))
    S.box("floor", (12, 9, 0.1), (0, -3, -0.05), wood("oak_veneer_01", 0.7, 0.9, tint=(0.62, 0.50, 0.42)))
    S.box("wall", (12, 0.1, 5), (0, 0.75, 2.4), w)
    S.box("skirting", (12, 0.02, 0.13), (0, 0.69, 0.065), w, 0.003)
    prop("mid_century_lounge_chair", (-0.15, -0.10, 0), math.radians(24))
    prop("side_table_01", (0.86, 0.12, 0), 0.2)
    L.floor("cherry", 60, (0.62, 0.34, 0), 0.10, height=1.45)
    lamp_spot((0.42, 0.30, 1.36), 60, (0.0, 0.05, 0.3), 125)
    S.area((-3, -3.5, 2.6), (0, 0, 0.6), 1.5, 22, (0.62, 0.70, 1.0))
    S.camera((-0.10, -4.9, 1.10), (-0.10, 0, 0.82), 56)


def room_dining():
    w = night_room(wall=(0.42, 0.030, 0.028), world=0.12)
    S.box("floor", (12, 9, 0.1), (0, -3, -0.05), wood("oak_veneer_01", 0.7, 0.9, tint=(0.62, 0.50, 0.42)))
    S.box("wall", (12, 0.1, 5), (0, 1.15, 2.4), w)
    oak = wood("oak_veneer_01", 0.8, 0.8)
    L.disc("top", 0.66, 0.034, 0.010, oak).location.z = 0.706
    for i in range(3):
        a = math.radians(90 + 120 * i)
        L.rod("leg", (0.50 * math.cos(a), 0.50 * math.sin(a), 0), (0.30 * math.cos(a), 0.30 * math.sin(a), 0.71), 0.022, oak, None, 0.004)
    prop("wooden_stool_01", (-0.98, 0.12, 0), 0.4)
    prop("wooden_stool_01", (1.00, -0.05, 0), 1.3)
    prop("ceramic_vase_01", (0.30, 0.10, 0.74), 0.5, 0.75)
    prop("wooden_bowl_01", (-0.14, -0.10, 0.74), 0.9, 1.15)
    for x, f, z in ((-0.25, "ink", 1.36), (0.27, "olive", 1.54)):
        L.pendant(f, 34, (x, 0, z), 1.85, drop=2.2)
        lamp_spot((x, 0, z + 0.10), 70, (x, 0, 0), 135)
    lamp_spot((0, 0.55, 1.75), 26, (0, 1.2, 1.0), 150)
    S.area((-3, -3.5, 2.6), (0, 0, 1.0), 1.5, 60, (1, 0.80, 0.66))
    S.camera((0, -4.9, 1.32), (0, 0, 1.13), 60)


def room_bedside():
    w = night_room(wall=(0.060, 0.085, 0.150), world=0.10)
    S.box("wall", (12, 0.1, 5), (0, 0.45, 1.4), w)
    S.box("shelf", (1.15, 0.34, 0.036), (0.18, 0.23, 0.0), wood("natural_walnut_veneer", 1.1, 0.8, math.pi / 2), 0.003)
    top = books((-0.10, 0.20, 0.018), [(0.225, 0.155, 0.030, (0.34, 0.02, 0.02), 0.06), (0.20, 0.14, 0.022, (0.55, 0.45, 0.30), -0.10), (0.18, 0.13, 0.017, (0.10, 0.12, 0.04), 0.12)])
    prop("ceramic_vase_01", (0.55, 0.20, 0.018), 0.2, 0.55)
    L.wall("olive", 40, (0.30, 0.40, 0.46), 0)
    lamp_spot((0.10, 0.33, 0.50), 24, (0.0, 0.25, 0.0), 130).data.color = (1, 0.47, 0.18)
    S.area((-2, -2.6, 1.8), (0.1, 0.3, 0.3), 1.0, 16, (1, 0.82, 0.70))
    S.camera((0.05, -2.3, 0.42), (0.05, 0.3, 0.34), 56)


def letters():
    start(2400, 1000, 176, view="AgX", look="AgX - Medium High Contrast", exposure=0.6)
    S.world(0.05, tint=(0.45, 0.55, 1.0))
    S.box("top", (12, 9, 0.1), (0, -4.0, -0.05), S.plaster("stone", (0.10, 0.10, 0.12), 0.45, 0.15, 40, 0.03))
    S.box("wall", (12, 0.1, 5), (0, 0.70, 2.4), S.plaster(color=(0.13, 0.13, 0.16), bump=0.35))
    font = bpy.data.fonts.load(os.path.join(PROPS, "Outfit.ttf"))
    cu = bpy.data.curves.new("milo", "FONT")
    cu.body, cu.font, cu.size, cu.extrude, cu.bevel_depth, cu.bevel_resolution, cu.offset, cu.align_x, cu.space_character = "Milo", font, 0.50, 0.045, 0.006, 5, 0.004, "CENTER", 1.02
    t = bpy.data.objects.new("milo", cu)
    bpy.context.scene.collection.objects.link(t)
    t.location, t.rotation_euler = (-0.16, 0.12, 0.006), (math.pi / 2, 0, 0)
    cu.materials.append(L.enamel("cherry"))
    L.table("cherry", 30, (0.70, -0.16, 0), tilt=48)
    lamp_spot((0.50, -0.20, 0.30), 26, (-0.1, 0.08, 0.10), 150)
    lamp_spot((0.50, -0.45, 0.34), 10, (-0.45, 0.10, 0.16), 90)
    S.area((-1.8, -2.0, 1.6), (0, 0, 0.2), 1.0, 5, (0.70, 0.78, 1.0))
    S.camera((0.06, -2.6, 0.44), (0.06, 0, 0.235), 60)


SHOTS = {f"{k}-{f}": (lambda k=k, f=f: card(k, f)) for k in ("table", "floor", "wall", "pendant", "go") for f in L.FINISHES}
SHOTS |= {"dimmer": lambda: card("dimmer", "ink"), "bulb": lambda: card("bulb", None)}
SHOTS |= {f"{k}-night": (lambda k=k, f=f: card(k, f, False)) for k, f in (("table", "cherry"), ("wall", "ink"), ("go", "olive"))}
SHOTS |= {f"hero-{t}": (lambda t=t: hero(t)) for t in ("sun", "dusk", "night")}
SHOTS |= {f"tone-{f}": (lambda f=f: tone(f)) for f in L.FINISHES} | {f"part-{p}": (lambda p=p: part(p)) for p in PARTS}
SHOTS |= {"care-joint": care_joint} | {f"fix-{p}": (lambda p=p: fix(p)) for p in PARTS}
SHOTS |= {"room-reading": room_reading, "room-dining": room_dining, "room-bedside": room_bedside, "letters": letters}

def fade_out(path, color=(0x15, 0x16, 0x1B), start=0.70):
    """Ends the footer's picture in the footer's color. In the file, because the cart page leaves the stylesheet out."""
    import numpy as np
    from PIL import Image
    im = np.asarray(Image.open(path).convert("RGB")).astype("float32")
    k = np.clip((np.linspace(0, 1, im.shape[0]) - start) / (0.985 - start), 0, 1)
    k = (k * k * (3 - 2 * k))[:, None, None]
    Image.fromarray((im * (1 - k) + np.array(color) * k + 0.5).astype("uint8")).save(path)


if __name__ == "__main__":
    for n in NAMES:
        SHOTS[n]()
        S.render(os.path.join(OUT, n + ".png"))
        if n == "letters":
            fade_out(os.path.join(OUT, n + ".png"))
