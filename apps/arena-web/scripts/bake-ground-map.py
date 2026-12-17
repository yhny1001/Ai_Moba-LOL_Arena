"""Bake the Rift ground in sRGB and its linear roughness (G) / river depth (R) atlas."""

import json
import math
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / "apps/arena-web/public/assets/map"
SIZE = 2048
Y, X = (a.astype(np.float32) for a in np.ogrid[:SIZE, :SIZE])


class Atlas:
    def __init__(self):
        dump = """
          import { Matrix4, Vector3 } from 'three';
          import { RIFT_MAP_SPEC as map } from '../../packages/protocol/src/map-spec.ts';
          import { fromWorld, gateSites, riverFords, riverOutline, turfOutline, RiftIslandBuilder } from './src/stage/island.ts';
          const island = new RiftIslandBuilder(), groves = [];
          const transform = new Matrix4(), extent = new Vector3(), position = new Vector3(), scale = new Vector3();
          for (const mesh of island.root.children) {
            if (!mesh.isInstancedMesh || !mesh.geometry.name.startsWith('grove-')) continue;
            mesh.geometry.boundingBox.getSize(extent);
            for (let i = 0; i < mesh.count; i++) {
              mesh.getMatrixAt(i, transform);
              position.setFromMatrixPosition(transform);
              scale.setFromMatrixScale(transform);
              const radius = (extent.x * scale.x + extent.z * scale.z) * .25 * map.unitsPerMeter;
              groves.push({p: fromWorld(position.x, position.z), radius});
            }
          }
          island.dispose();
          process.stdout.write(JSON.stringify({map, gates: gateSites(), groves, fords: riverFords(), riverOutline, turfOutline}));
        """
        self.layout = json.loads(subprocess.check_output(
            ["node", "--conditions=development", "--import", "tsx", "--input-type=module", "-e", dump],
            cwd=ROOT / "apps/arena-web", text=True))
        self.map = self.layout["map"]
        self.scale = SIZE / self.map["width"]

    def pixel(self, p):
        # Pixel centres are half a texel in from the UV boundary. North is at the top.
        return (p["x"] * self.scale - .5, (1 - p["y"] / self.map["height"]) * SIZE - .5)

    def points(self, polygon):
        return [self.pixel(p) for p in polygon]


def mask():
    return Image.new("L", (SIZE, SIZE))


def coverage(image, blur=0):
    if blur:
        image = image.filter(ImageFilter.GaussianBlur(blur))
    return np.asarray(image, dtype=np.float32) / 255


def smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def blend(first, second, weight):
    start = np.asarray(first, dtype=np.float32)
    return start + (np.asarray(second, dtype=np.float32) - start) * weight[..., None]


def wash_field(rng, width, height):
    cells = rng.uniform(-1, 1, (height, width)).astype(np.float32)
    return np.asarray(Image.fromarray(cells).resize((SIZE, SIZE), Image.Resampling.BICUBIC))


def bounds(x0, y0, x1, y1, pad):
    return (slice(max(0, math.floor(y0 - pad)), min(SIZE, math.ceil(y1 + pad) + 1)),
            slice(max(0, math.floor(x0 - pad)), min(SIZE, math.ceil(x1 + pad) + 1)))


def segments(points, padding):
    """Project texel centres onto a polyline, with a local window for each segment."""
    arclength = 0
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy)
        if length == 0:
            continue
        region = bounds(min(ax, bx), min(ay, by), max(ax, bx), max(ay, by), padding)
        x, y = X[:, region[1]] - ax, Y[region[0], :] - ay
        along = np.clip((x * dx + y * dy) / length, 0, length)
        distance = np.hypot(x - along * dx / length, y - along * dy / length)
        yield region, distance, arclength + along, np.copysign(distance, dx * y - dy * x)
        arclength += length


def lane_coordinates(atlas):
    edge = np.full((SIZE, SIZE), SIZE, np.float32)
    along, across = np.zeros_like(edge), np.zeros_like(edge)
    for lane in atlas.map["lanes"].values():
        half = lane["width"] * atlas.scale / 2
        for region, distance, u, v in segments(atlas.points(lane["waypoints"]), half + 44):
            signed = distance - half
            nearer = signed < edge[region]
            np.copyto(along[region], u, where=nearer)
            np.copyto(across[region], v, where=nearer)
            np.minimum(edge[region], signed, out=edge[region])
    return edge, along, across


def bathymetry(atlas):
    outline = atlas.points(atlas.layout["riverOutline"])
    water = mask()
    ImageDraw.Draw(water).polygon(outline, fill=255)
    shelf = 640 * atlas.scale
    distance = np.full((SIZE, SIZE), shelf, np.float32)
    for region, d, _, _ in segments(outline + outline[:1], shelf):
        np.minimum(distance[region], d, out=distance[region])
    for ford in atlas.layout["fords"]:
        for p in ford["stones"]:
            x, y = atlas.pixel(p)
            region = bounds(x, y, x, y, shelf)
            d = np.hypot(X[:, region[1]] - x, Y[region[0], :] - y)
            np.minimum(distance[region], np.maximum(0, d - 10) * 1.25, out=distance[region])
    wet = coverage(water, .8)
    return wet, wet * smooth(0, shelf, distance)


def disk(draw, point, radius, fill=255):
    x, y = point
    draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=fill)


def contact_masks(atlas):
    rock, brush, feet = mask(), mask(), mask()
    for o in atlas.map["obstacles"]:
        points = atlas.points(o["polygon"])
        ImageDraw.Draw(rock).polygon(points, fill=255)
        ImageDraw.Draw(rock).line(points + points[:1], fill=255, width=9, joint="curve")
    for site in atlas.map["elementalSites"]:
        wall = site["wall"]
        ImageDraw.Draw(rock).line(atlas.points([wall["a"], wall["b"]]), fill=145,
                                  width=round(wall["width"] * atlas.scale))
        ImageDraw.Draw(brush).polygon(atlas.points(site["brush"]), fill=165)
    for patch in atlas.map["brushes"]:
        ImageDraw.Draw(brush).polygon(atlas.points(patch["polygon"]), fill=255)
    draw = ImageDraw.Draw(feet)
    for plant in atlas.layout["groves"]:
        # Soft subtle ambient grounding under canopies without harsh dark shadow blobs.
        radius = plant["radius"] * atlas.scale
        point = atlas.pixel(plant["p"])
        disk(draw, point, radius * .80, 40)
        disk(draw, point, radius * .43, 68)
    for s in atlas.map["structures"]:
        radius = {"turret": 310, "inhibitor": 325, "nexus": 650}[s["kind"]]
        disk(draw, atlas.pixel(s["position"]), radius * atlas.scale, 64)
    for gate in atlas.layout["gates"]:
        disk(draw, atlas.pixel(gate["p"]), 190 * atlas.scale, 56)
    return coverage(rock, 7), coverage(brush, 6), coverage(feet, 5.5)


def camp_tracks(atlas, blocked):
    paths = [np.array(atlas.points(lane["waypoints"])) for lane in atlas.map["lanes"].values()]
    wear = mask()
    draw = ImageDraw.Draw(wear)
    for camp in atlas.map["camps"]:
        start = np.array(atlas.pixel(camp["position"]))
        disk(draw, start, camp["leashRadius"] * atlas.scale * .56, 188)
        exits = []
        for path in paths:
            for a, b in zip(path, path[1:]):
                delta = b - a
                t = np.clip(np.dot(start - a, delta) / np.dot(delta, delta), 0, 1)
                exits.append(a + t * delta)
        for end in sorted(exits, key=lambda q: np.linalg.norm(q - start)):
            delta = end - start
            if np.linalg.norm(delta) > SIZE * .23:
                break
            t = np.linspace(0, 1, 64)[:, None]
            for bend in [.08, -.13, .21]:
                curve = start + t * delta + np.sin(t * np.pi) * bend * np.array([-delta[1], delta[0]])
                x, y = np.rint(curve).astype(int).T
                if blocked[y, x].any():
                    continue
                draw.line([tuple(p) for p in curve], fill=147, width=17, joint="curve")
                break
            else:
                continue
            break
    return coverage(wear, 5)


def pave(u, v, base, grain, fleck, rng):
    # Courses follow the lane tangent. Irregular cuts and clipped corners interrupt the stagger.
    chips = rng.uniform(-1, 1, (193, 193)).astype(np.float32)
    course = v + 1.25 * grain + .8 * np.sin(u * .029)
    row = np.floor(course / 17).astype(np.int32)
    run = u + (row % 2) * 18 + 4 * chips[row % 193, 0] + 1.8 * fleck
    col = np.floor(run / 36).astype(np.int32)

    def cut(column):
        return column * 36 + 4.5 * chips[row % 193, column % 193]

    col += (run >= cut(col + 1)).astype(np.int32) - (run < cut(col))
    cell = chips[row % 193, col % 193]
    x, y = run - cut(col), course % 17
    dx, dy = np.minimum(x, cut(col + 1) - run), np.minimum(y, 17 - y)
    seam = np.minimum(np.minimum(dx, dy), (dx + dy - 2.6 - cell) * .707)
    slab = smooth(.12, 1.65, seam)
    lit = (1 - smooth(.8, 3.4, np.minimum(x, y))) * slab
    nick = (cell > .48) * (1 - smooth(.3, 1.4, np.abs(x + y * .63 - 8))) * (1 - smooth(2, 9, y))
    tone = cell * 7 + grain * 3.5 + fleck * 1.8 + lit * 8 - (1 - slab) * 27 - nick * 9.5
    cool = chips[col % 193, row % 193]
    stone = base + tone[..., None] + cool[..., None] * np.array([-3.5, .35, 4.5], np.float32)
    return stone, 176 + 13 * cell + 42 * (1 - slab) + 6 * fleck


def meadow_marks(rng, grass, quiet, shoulder, rock, fleck):
    marks = Image.new("L", (SIZE, SIZE), 128)
    draw = ImageDraw.Draw(marks)
    for x, y in rng.integers(8, SIZE - 8, (43000, 2)):
        if not grass[y, x]:
            continue
        lean = int(3 + 3 * fleck[y, x])
        length = int(rng.integers(3, 8))
        tick_light, tick_dark = 146 + int(rng.integers(9)), 105 + int(rng.integers(10))
        ink = tick_light if rng.random() < .55 else tick_dark
        draw.polygon([(x, y), (x + lean, y - length), (x + 2, y - 1)], fill=ink)
        if rng.random() < .37:
            draw.line([(x + 3, y), (x + 5 + lean, y - length + 2)], fill=ink)
    for cx, cy in rng.integers(15, SIZE - 15, (2250, 2)):
        if not quiet[cy, cx]:
            continue
        for dx, dy in rng.normal(0, 5, (7, 2)).astype(int):
            x, y = cx + dx, cy + dy
            if 2 <= x < SIZE - 3 and 2 <= y < SIZE - 3 and grass[y, x]:
                draw.ellipse((x - 2, y - 1, x, y + 1), fill=115)
                draw.ellipse((x, y - 2, x + 2, y), fill=148)
                draw.point((x + 1, y + 1), fill=152)
    vegetation = (np.asarray(marks, dtype=np.float32) - 128) * grass
    marks = Image.new("L", (SIZE, SIZE), 128)
    draw = ImageDraw.Draw(marks)
    gravel = shoulder | (rock > .45)
    for x, y in rng.integers(3, SIZE - 3, (62000, 2)):
        if not gravel[y, x]:
            continue
        draw.ellipse((x - 2, y, x + 1, y + 2), fill=106)
        draw.line((x - 2, y, x, y - 1), fill=152)
    return vegetation + (np.asarray(marks, dtype=np.float32) - 128) * gravel


def radial_stones(rgb, rough, point, radius, tint, grain):
    x, y = point
    region = bounds(x, y, x, y, radius * 1.34)
    dx, dy = X[:, region[1]] - x, Y[region[0], :] - y
    r = np.hypot(dx, dy)
    turn = np.arctan2(dy, dx) / (2 * np.pi)
    local = rgb[region]
    local *= (1 - .17 * (1 - smooth(radius * 1.20, radius * 1.33, r)))[..., None]
    for i, (inner, outer, count) in enumerate([
        (0, .25, 1), (.25, .49, 10), (.49, .72, 16), (.72, .94, 22), (.94, 1.09, 28), (1.09, 1.22, 32)
    ]):
        angle = ((turn + .5) * count + i * .5) % count
        sector = np.floor(angle)
        joint = np.minimum(r - inner * radius, outer * radius - r)
        if count > 1:
            arc = np.minimum(angle % 1, 1 - angle % 1) * 2 * np.pi * r / count
            joint = np.minimum(joint, arc)
        bevel = smooth(.1, 2.3, joint)
        variation = 4.6 * np.sin(sector * 17.3 + i * 4.7) + 2.4 * grain[region]
        light = (1 - smooth(1, 3.5, outer * radius - r)) * bevel
        stone = np.array(tint, np.float32) + (variation + bevel * 15 - 11 + light * 6.8)[..., None]
        if i == 4:
            stone += ((sector % 7) == 0)[..., None] * np.array([12, 7, -2], np.float32)
        ring = (r >= inner * radius) & (r < outer * radius)
        local[ring] = stone[ring]
        rough[region][ring] = (180 + variation - 8 * bevel)[ring]


def bake():
    atlas = Atlas()
    rng = np.random.default_rng(0x52494654)
    broad, wash, grain, fleck = (wash_field(rng, x, y) for x, y in [(8, 7), (27, 32), (113, 83), (520, 390)])
    sun = .53 + broad * .39 + wash * .27 + grain * .13 + fleck * .052
    rgb = blend((72, 136, 76), (122, 182, 90), smooth(.04, .56, sun))
    rgb = blend(rgb, (148, 192, 104), smooth(.47, .98, sun))
    edge, along, across = lane_coordinates(atlas)
    water, depth = bathymetry(atlas)
    rock, brush, feet = contact_masks(atlas)

    # Camp clearings, track shoulders, exposed loam and a natural mossy lip at the cliff.
    paths = camp_tracks(atlas, (rock > .20) | (brush > .45) | (water > .08))
    wear = (1 - smooth(0, 20 + 8 * grain, np.abs(edge - 3))) + paths + .68 * rock
    rgb = blend(rgb, (150, 130, 94), np.clip(wear * (.55 + .26 * grain + .12 * fleck), 0, .83))
    rgb = blend(rgb, (74, 130, 72), brush * .44)
    lip = mask()
    outline = atlas.points(atlas.layout["turfOutline"])
    ImageDraw.Draw(lip).line(outline + outline[:1], fill=255, width=21, joint="curve")
    rgb = blend(rgb, (146, 174, 104), coverage(lip, 4) * .62)

    high = {}
    for side, base in atlas.map["bases"].items():
        highland = mask()
        ImageDraw.Draw(highland).polygon(atlas.points(base["highland"]["polygon"]), fill=255)
        high[side] = coverage(highland, 1.3)
    paving = np.maximum.reduce([1 - smooth(-1, 1, edge), high["blue"], high["red"]])
    base = blend((158, 154, 144), (142, 158, 176), high["blue"])
    base = blend(base, (176, 148, 144), high["red"])
    lane = edge <= 1
    stone, stone_rough = pave(np.where(lane, along, (X - Y) * .707),
                              np.where(lane, across, (X + Y) * .707), base, grain, fleck, rng)
    rgb = blend(rgb, stone, paving)
    rough = (231 + 6 * fleck) * (1 - paving) + stone_rough * paving
    curb = 1 - smooth(1, 4.6, np.abs(edge + 2))
    rgb = blend(rgb, (134, 130, 120), curb * (.76 + .13 * np.sin(along * .16)))

    bed = blend((64, 138, 148), (32, 92, 112), depth)
    bed += (2 * wash + 2.5 * grain + 1.5 * fleck)[..., None]
    bed = blend(bed, stone, (1 - smooth(-6, 2, edge)) * .50)
    rgb = blend(rgb, bed, water)
    for name, pit in atlas.map["pits"].items():
        tint = (134, 120, 146) if name == "baron" else (98, 146, 134)
        radial_stones(rgb, rough, atlas.pixel(pit["center"]), pit["radius"] * atlas.scale, tint, grain)
    for side, base in atlas.map["bases"].items():
        fountain = base["fountain"]
        tint = (120, 148, 174) if side == "blue" else (176, 128, 116)
        radial_stones(rgb, rough, atlas.pixel(fountain["center"]), fountain["radius"] * atlas.scale * 1.23, tint, grain)

    grass = (paving < .01) & (water < .01) & (edge > 5) & (rock < .40)
    # Exclude the entire apron, including the dry half of each pit.
    for pit in atlas.map["pits"].values():
        x, y = atlas.pixel(pit["center"])
        grass &= np.hypot(X - x, Y - y) > pit["radius"] * atlas.scale * 1.23 + 8
    quiet = grass & (edge > 38) & (wash < .12) & (feet < .1)
    dust = np.maximum(rock * .12, feet * .06) * (.58 + .36 * grain) * (1 - water)
    rgb = blend(rgb, (144, 124, 96), dust)
    marks = meadow_marks(rng, grass, quiet, (edge > 3) & (edge < 15) & (water < .01), rock, fleck)
    rgb += marks[..., None] * np.array([.72, .74, .46], np.float32)
    curb_ao = .13 * (1 - smooth(1, 9, np.abs(edge - 1))) * (1 - water)
    contact = np.maximum.reduce([rock * .22, brush * .18, feet * .08, curb_ao])
    rgb *= (1 - contact)[..., None]
    # Fine paper tooth survives close-ups without introducing directional noise into the control map.
    rgb += rng.normal(0, 1.4, (SIZE, SIZE)).astype(np.float32)[..., None]
    OUTPUT.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.clip(rgb, 0, 255).round().astype(np.uint8)).save(
        OUTPUT / "ground_albedo.webp", quality=88, method=6)
    control_size = (SIZE // 2, SIZE // 2)
    depth_band = Image.fromarray(np.rint(depth * 255).astype(np.uint8)).resize(control_size, Image.Resampling.BOX)
    rough_band = Image.fromarray(np.rint(rough).astype(np.uint8)).resize(control_size, Image.Resampling.BOX)
    rough_band = rough_band.point(lambda v: 4 * (v // 4))
    Image.merge("RGB", (depth_band, rough_band, depth_band)).save(
        OUTPUT / "ground_roughness.webp", lossless=True, method=6)


if __name__ == "__main__":
    bake()
