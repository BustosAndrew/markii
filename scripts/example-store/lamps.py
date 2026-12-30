"""The Milo lamp family, modelled in code. Metres, +Z up, the camera looks along +Y."""
import math
import bpy
import bmesh
from mathutils import Matrix, Vector

FINISHES = {
    "cherry": (0.235, 0.0052, 0.0100),
    "olive": (0.083, 0.098, 0.022),
    "ink": (0.0135, 0.0225, 0.055),
}


# ---------- materials ----------

def _mat(name):
    m = bpy.data.materials.get(name)
    if m:
        return m, None
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    return m, m.node_tree


def _set(bsdf, **kw):
    for k, v in kw.items():
        bsdf.inputs[k.replace("_", " ")].default_value = v


def _bump(nt, bsdf, scale, strength, distance=0.001, detail=4.0):
    tex = nt.nodes.new("ShaderNodeTexNoise")
    tex.inputs["Scale"].default_value = scale
    tex.inputs["Detail"].default_value = detail
    coord = nt.nodes.new("ShaderNodeTexCoord")
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = strength
    bump.inputs["Distance"].default_value = distance
    nt.links.new(coord.outputs["Object"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])


def enamel(finish):
    m, nt = _mat(f"enamel-{finish}")
    if nt:
        b = nt.nodes["Principled BSDF"]
        _set(b, Base_Color=(*FINISHES[finish], 1), Roughness=0.3, Coat_Weight=1.0, Coat_Roughness=0.06, Coat_IOR=1.55)
        _bump(nt, b, 240, 0.05, 0.0004, 2)
    return m


def brass():
    m, nt = _mat("brass")
    if nt:
        b = nt.nodes["Principled BSDF"]
        _set(b, Base_Color=(0.62, 0.37, 0.12, 1), Metallic=1.0, Roughness=0.27)
        _bump(nt, b, 900, 0.06, 0.0003, 2)
    return m


def cream():
    m, nt = _mat("cream")
    if nt:
        _set(nt.nodes["Principled BSDF"], Base_Color=(0.83, 0.76, 0.62, 1), Roughness=0.45)
    return m


def black(name="black", rough=0.6):
    m, nt = _mat(name)
    if nt:
        b = nt.nodes["Principled BSDF"]
        _set(b, Base_Color=(0.012, 0.012, 0.014, 1), Roughness=rough)
        _bump(nt, b, 1500, 0.5, 0.0006, 1)
    return m


def glow(name, strength, color=(1.0, 0.62, 0.30)):
    m, nt = _mat(name)
    if nt:
        b = nt.nodes["Principled BSDF"]
        _set(b, Base_Color=(1, 0.95, 0.88, 1), Roughness=0.25, Emission_Color=(*color, 1), Emission_Strength=strength)
    m.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = strength
    return m


def glass():
    m, nt = _mat("glass")
    if nt:
        _set(nt.nodes["Principled BSDF"], Base_Color=(1, 0.97, 0.92, 1), Roughness=0.0, IOR=1.46, Transmission_Weight=1.0)
    return m


# ---------- geometry ----------

def _obj(name, mesh, mat, parent=None):
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(ob)
    if mat:
        ob.data.materials.append(mat)
    if parent:
        ob.parent = parent
    return ob


def empty(name, parent=None, loc=(0, 0, 0), rot=(0, 0, 0)):
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.location, e.rotation_euler = loc, rot
    e.parent = parent
    return e


def lathe(name, profile, mat, parent=None, segs=192, sharp=32):
    """Spins (radius, z) points round Z. A radius of 0 closes the end."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r < 1e-7:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / segs), r * math.sin(2 * math.pi * i / segs), z)) for i in range(segs)])
    for a, b in zip(rings, rings[1:]):
        for i in range(segs):
            j = (i + 1) % segs
            quad = [a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)]]
            seen = []
            for v in quad:
                if v not in seen:
                    seen.append(v)
            if len(seen) > 2:
                bm.faces.new(seen)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(sharp):
            e.smooth = False
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return _obj(name, me, mat, parent)


def round_profile(r, h, bevel, z0=0.0, steps=6):
    """A solid disc or rod with rounded edges, as a lathe profile."""
    pts = [(0, z0)]
    for i in range(steps + 1):
        a = math.pi / 2 * i / steps
        pts.append((r - bevel + bevel * math.sin(a), z0 + bevel - bevel * math.cos(a)))
    for i in range(steps + 1):
        a = math.pi / 2 * i / steps
        pts.append((r - bevel + bevel * math.cos(a), z0 + h - bevel + bevel * math.sin(a)))
    pts.append((0, z0 + h))
    return pts


def disc(name, r, h, bevel, mat, parent=None, **kw):
    return lathe(name, round_profile(r, h, bevel), mat, parent, **kw)


def knurled(name, r, h, mat, parent=None, teeth=64, depth=0.0007):
    """A brass thumbwheel: fine vertical ridges between two smooth lips."""
    bm = bmesh.new()
    n = teeth * 4
    rows = []
    prof = [(r - 0.0022, 0, 0), (r - 0.0004, 0.0012, 0), (r - 0.0004, 0.0024, 0), (r, 0.0028, 1), (r, h - 0.0028, 1), (r - 0.0004, h - 0.0024, 0), (r - 0.0004, h - 0.0012, 0), (r - 0.0022, h, 0)]
    for rad, z, k in prof:
        rows.append([bm.verts.new(((rad - k * depth * (0.5 + 0.5 * math.cos(2 * math.pi * i / 4))) * math.cos(2 * math.pi * i / n), (rad - k * depth * (0.5 + 0.5 * math.cos(2 * math.pi * i / 4))) * math.sin(2 * math.pi * i / n), z)) for i in range(n)])
    for a, b in zip(rows, rows[1:]):
        for i in range(n):
            bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
    bm.faces.new(list(reversed(rows[0])))
    bm.faces.new(rows[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return _obj(name, me, mat, parent)


def tube(name, pts, r, mat, parent=None, res=24):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution, cu.resolution_u = "3D", r, 8, res
    cu.use_fill_caps = True
    sp = cu.splines.new("BEZIER")
    sp.bezier_points.add(len(pts) - 1)
    for p, co in zip(sp.bezier_points, pts):
        p.co = co
        p.handle_left_type = p.handle_right_type = "AUTO"
    return _obj(name, cu, mat, parent)


def rod(name, a, b, r, mat, parent=None, bevel=0.0008):
    a, b = Vector(a), Vector(b)
    ob = disc(name, r, (b - a).length, bevel, mat, parent, segs=64)
    ob.matrix_local = Matrix.Translation(a) @ (b - a).to_track_quat("Z", "Y").to_matrix().to_4x4()
    return ob


# ---------- the shade: every lamp in the family wears it ----------

SHADE_LEN = 0.179


def _shade_curve(inner=False):
    t = 0.0012 if inner else 0.0
    pts = [(0.0, 0.0 + t), (0.0315 - t, 0.0 + t), (0.0345 - t, 0.0009 + t), (0.0357 - t, 0.0034 + t), (0.0360 - t, 0.0440), (0.0366 - t, 0.0452), (0.0374 - t, 0.0464)]
    n = 26
    for i in range(1, n + 1):
        u = i / n
        pts.append((0.0374 + (0.0790 - 0.0374) * (0.72 * u + 0.28 * math.sin(u * math.pi / 2)) - t, 0.0464 + (SHADE_LEN - 0.0464) * u))
    return pts


def shade(parent, finish, power, s=1.0, bulb=True, name="shade"):
    """Hangs along -Z from its cap at the parent's origin. Returns the group."""
    g = empty(name, parent)
    g.scale = (s, s, -s)
    outer = lathe(f"{name}-outer", _shade_curve(), enamel(finish), g)
    end = _shade_curve()[-1]
    lathe(f"{name}-lip", [(end[0] - 0.0012, end[1] - 0.0002), (end[0] - 0.0013, end[1] + 0.0009), (end[0] - 0.0004, end[1] + 0.0014), (end[0] + 0.0006, end[1] + 0.0009), (end[0] + 0.0002, end[1] - 0.0010)], enamel(finish), g)
    lathe(f"{name}-inner", _shade_curve(True), cream(), g)
    if bulb:
        lathe(f"{name}-socket", round_profile(0.017, 0.045, 0.002, 0.012), black("socket", 0.4), g)
        pts = [(0.0125, 0.057), (0.0135, 0.066)]
        for i in range(1, 25):
            a = math.pi * (0.22 + 0.78 * i / 24)
            pts.append((0.0285 * math.sin(a), 0.0985 - 0.0285 * math.cos(a)))
        pts[-1] = (0, pts[-1][1])
        lathe(f"{name}-bulb", pts, glow(f"glow-{power:g}", power), g)
    return g, outer


# ---------- the lamps ----------

def knuckle(parent, loc, side=-1):
    """The brass joint. `side` is which way the stub to the shade points, along X."""
    g = empty("knuckle", parent, loc)
    b = brass()
    w = knurled("wheel", 0.0165, 0.017, b, g)
    w.matrix_local = Matrix.Translation((0, 0.0085, 0)) @ Matrix.Rotation(math.pi / 2, 4, "X")
    cap = disc("wheel-cap", 0.0108, 0.0022, 0.0009, b, g, segs=96)
    cap.matrix_local = Matrix.Translation((0, -0.0080, 0)) @ Matrix.Rotation(math.pi / 2, 4, "X")
    pin = disc("pin", 0.0036, 0.0016, 0.0006, b, g, segs=48)
    pin.matrix_local = Matrix.Translation((0, -0.0100, 0)) @ Matrix.Rotation(math.pi / 2, 4, "X")
    return g


def head(parent, joint, tilt, finish, power, s=1.0, k=1.0):
    """Joint, stub and shade. `tilt` in degrees: how far the mouth swings to -X."""
    b = brass()
    g = knuckle(parent, joint)
    g.scale = (k, k, k)
    a = math.radians(tilt)
    axis = Vector((-math.sin(a), 0, -math.cos(a)))   # cap to mouth
    out = Vector((-math.cos(a), 0, math.sin(a)))     # joint to shade
    reach = 0.0375 * s + 0.027 * k
    centre = Vector(joint) + out * reach
    for r, a0, a1 in ((0.0075, 0.010, 0.034), (0.0108, 0.0165, 0.0215), (0.0112, 0.0245, 0.031)):
        rod("stub", Vector(joint) + out * a0 * k, Vector(joint) + out * a1 * k, r * k, b, parent)
    top = centre - axis * 0.036 * s
    h = empty("head", parent, top, (0, a, 0))
    shade(h, finish, power, s)
    return g, h


def arm(parent, foot, top, finish, r=0.0074, k=1.0):
    foot, top = Vector(foot), Vector(top)
    d = (top - foot).normalized()
    rod("arm", foot, top - d * 0.030 * k, r, enamel(finish), parent)
    rod("collar", top - d * 0.031 * k, top - d * 0.003 * k, r + 0.0012, brass(), parent)
    rod("foot-ring", foot, foot + d * 0.004, r + 0.0022, enamel(finish), parent, bevel=0.0012)


def table(finish="cherry", power=6.0, loc=(0, 0, 0), rot=0.0, cord=True, tilt=30):
    g = empty("milo-table", None, loc, (0, 0, rot))
    disc("base", 0.095, 0.0245, 0.0045, enamel(finish), g)
    disc("felt", 0.090, 0.0015, 0.0004, black(), g).location.z = -0.0012
    arm(g, (0.062, 0, 0.0235), (0.014, 0, 0.292), finish)
    head(g, (0.012, 0, 0.300), tilt, finish, power)
    if cord:
        tube("cord", [(0.090, 0.012, 0.012), (0.125, 0.018, 0.009), (0.20, 0.03, 0.0032), (0.34, 0.02, 0.0032), (0.62, 0.10, 0.0032)], 0.0032, black("cord"), g)
    return g


def floor(finish="olive", power=14.0, loc=(0, 0, 0), rot=0.0, height=1.36, tilt=34):
    g = empty("milo-floor", None, loc, (0, 0, rot))
    disc("base", 0.142, 0.026, 0.005, enamel(finish), g)
    arm(g, (0.075, 0, 0.025), (0.052, 0, height), finish, r=0.0088, k=1.25)
    head(g, (0.050, 0, height + 0.010), tilt, finish, power, s=1.42, k=1.3)
    tube("cord", [(0.136, 0.014, 0.012), (0.19, 0.03, 0.006), (0.30, 0.10, 0.004), (0.62, 0.16, 0.004), (1.1, 0.40, 0.004)], 0.0036, black("cord"), g)
    return g


def wall(finish="ink", power=6.0, loc=(0, 0, 0), rot=0.0, tilt=24):
    """Mounted on a wall behind it (its back at y=0), arm reaching to the left and out."""
    g = empty("milo-wall", None, loc, (0, 0, rot))
    e, b = enamel(finish), brass()
    plate = disc("plate", 0.058, 0.018, 0.0045, e, g)
    plate.matrix_local = Matrix.Rotation(math.pi / 2, 4, "X")
    rod("post", (0, -0.016, 0), (0, -0.052, 0), 0.0092, b, g)
    boss = disc("boss", 0.0135, 0.020, 0.0025, b, g, segs=96)
    boss.matrix_local = Matrix.Translation((0, -0.050, 0)) @ Matrix.Rotation(math.pi / 2, 4, "X")
    j = Vector((-0.115, -0.062, 0.128))
    d = (j - Vector((0, -0.062, 0))).normalized()
    rod("arm", Vector((0, -0.062, 0)) + d * 0.010, j - d * 0.026, 0.0062, e, g)
    rod("collar", j - d * 0.030, j - d * 0.010, 0.0074, b, g)
    head(g, tuple(j), tilt, finish, power, s=0.92)
    pull = [(0.0, -0.030, -0.052), (0.0, -0.030, -0.15), (0.0, -0.030, -0.205)]
    tube("pull", pull, 0.0011, b, g)
    lathe("pull-weight", round_profile(0.0055, 0.020, 0.002), b, g, segs=64).location = (0, -0.030, -0.225)
    return g


def pendant(finish="cherry", power=16.0, loc=(0, 0, 0), s=2.0, drop=1.4):
    """`loc` is the middle of the mouth."""
    g = empty("milo-pendant", None, (loc[0], loc[1], loc[2] + SHADE_LEN * s))
    b = brass()
    shade(g, finish, power, s)
    lathe("grip-base", round_profile(0.019, 0.008, 0.002), b, g, segs=96).location.z = -0.001
    knurled("grip", 0.0125, 0.026, b, g, teeth=48).location.z = 0.006
    lathe("grip-top", [(0.0105, 0.031), (0.0085, 0.040), (0.0045, 0.046), (0.0036, 0.047), (0, 0.047)], b, g, segs=96)
    tube("cord", [(0, 0, 0.04), (0, 0, drop / 2), (0, 0, drop)], 0.0034, black("cord"), g)
    return g


def go(finish="olive", power=5.0, loc=(0, 0, 0), rot=0.0):
    """The cordless one: a low dome on a short brass stem."""
    g = empty("milo-go", None, loc, (0, 0, rot))
    e, b = enamel(finish), brass()
    disc("base", 0.058, 0.032, 0.006, e, g)
    rod("stem", (0, 0, 0.031), (0, 0, 0.165), 0.0062, b, g)
    lathe("stem-ring", round_profile(0.0115, 0.006, 0.0018, 0.031), b, g, segs=96)
    lathe("diffuser", round_profile(0.030, 0.034, 0.010, 0.142), glow(f"go-{power:g}", power), g)
    R, H, z0 = 0.092, 0.062, 0.158
    prof = [(R * math.sin(math.pi / 2 * i / 40), z0 + H * math.cos(math.pi / 2 * i / 40)) for i in range(41)]
    lathe("dome", prof, e, g)
    lathe("dome-lip", [(R, z0), (R + 0.0004, z0 - 0.0008), (R - 0.0006, z0 - 0.0016), (R - 0.0016, z0 - 0.0008), (R - 0.0014, z0 + 0.0006)], e, g)
    lathe("dome-inner", [((R - 0.0014) * math.sin(math.pi / 2 * i / 40), z0 + (H - 0.0014) * math.cos(math.pi / 2 * i / 40)) for i in range(41)], cream(), g)
    lathe("finial", round_profile(0.0085, 0.007, 0.002, z0 + H - 0.001), b, g, segs=96)
    return g


def bulb(loc=(0, 0, 0), rot=(0, 0, 0), power=60.0):
    """A clear globe with a coiled warm filament."""
    g = empty("milo-bulb", None, loc, rot)
    b = brass()
    n = 40
    outer = [(0.0132, 0.026), (0.0136, 0.032)] + [(0.0400 * math.sin(math.pi * (0.13 + 0.87 * i / n)), 0.0765 - 0.0400 * math.cos(math.pi * (0.13 + 0.87 * i / n))) for i in range(n + 1)]
    outer[-1] = (0, outer[-1][1])
    inner = [(max(r - 0.0009, 0), z if r else z - 0.0009) for r, z in outer]
    lathe("globe", outer + list(reversed(inner)), glass(), g)
    thread = [(0.0, 0.0), (0.004, 0.0), (0.0055, 0.002), (0.0118, 0.004)]
    for i in range(41):
        z = 0.004 + 0.020 * i / 40
        thread.append((0.0126 + 0.0007 * math.sin(2 * math.pi * i / 8), z))
    thread += [(0.0136, 0.025), (0.0136, 0.0275), (0.012, 0.028), (0, 0.028)]
    lathe("cap", thread, b, g, segs=128)
    rod("stalk", (0, 0, 0.028), (0, 0, 0.055), 0.0022, glass(), g)
    fil = [(0.0135 * math.cos(t * 0.62) * (0.55 + 0.45 * math.sin(math.pi * t / 60)), 0.0135 * math.sin(t * 0.62) * (0.55 + 0.45 * math.sin(math.pi * t / 60)), 0.058 + 0.036 * t / 60) for t in range(61)]
    tube("filament", fil, 0.00030, glow("filament", power, (1.0, 0.48, 0.14)), g, res=6)
    for s in (-1, 1):
        rod("wire", (0.001 * s, 0, 0.052), (0.0070 * s, 0, 0.060 if s < 0 else 0.093), 0.00035, b, g, bevel=0.0001)
    return g


def dimmer(finish="ink", loc=(0, 0, 0), rot=0.0):
    """An enamel puck on the cord with a knurled brass dial."""
    g = empty("milo-dimmer", None, loc, (0, 0, rot))
    e, b = enamel(finish), brass()
    disc("puck", 0.036, 0.019, 0.005, e, g)
    ring = lathe("ring", round_profile(0.0235, 0.0025, 0.0008, 0.0185), b, g)
    knurled("dial", 0.0205, 0.017, b, g, teeth=72, depth=0.0009).location.z = 0.0205
    lathe("dial-top", round_profile(0.0182, 0.0016, 0.0007, 0.0370), b, g, segs=128)
    rod("mark", (0, 0.007, 0.0388), (0, 0.0165, 0.0388), 0.0007, black("mark"), g, bevel=0.0002)
    c = black("cord")
    tube("cord-a", [(0.034, 0, 0.009), (0.07, 0.004, 0.0045), (0.14, -0.03, 0.0034), (0.24, 0.04, 0.0034), (0.42, 0.10, 0.0034)], 0.0033, c, g)
    tube("cord-b", [(-0.034, 0, 0.009), (-0.07, 0.006, 0.0045), (-0.13, 0.045, 0.0034), (-0.25, 0.03, 0.0034), (-0.42, 0.13, 0.0034)], 0.0033, c, g)
    return g
