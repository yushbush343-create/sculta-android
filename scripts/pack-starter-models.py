"""Bake chosen KayKit (CC0) glTF models into the app's ready-made model library.

python3 -I scripts/pack-starter-models.py <folder holding the KayKit clones> app/src/main/assets/models
Each model becomes one static mesh; models from one pack share its colour pictures.
Thumbnails come from scripts/starter-model-thumbs.py afterwards.
"""
import json, math, struct, sys
from pathlib import Path

# pack: (clone folder, [(file stem, name, category)])
PACKS = {
    'furniture': ('Furniture-Bits', [
        ('armchair', 'Armchair', 'Furniture'), ('couch', 'Couch', 'Furniture'), ('bed_double_A', 'Double bed', 'Furniture'),
        ('chair_A', 'Chair', 'Furniture'), ('table_medium', 'Table', 'Furniture'), ('cabinet_medium', 'Cabinet', 'Furniture'),
        ('shelf_A_big', 'Wall shelf', 'Furniture'), ('lamp_standing', 'Floor lamp', 'Furniture'), ('lamp_table', 'Table lamp', 'Furniture'),
        ('cactus_medium_A', 'Potted cactus', 'Furniture')]),
    'kitchen': ('Restaurant-Bits', [
        ('fridge_A', 'Fridge', 'Kitchen and food'), ('oven', 'Oven', 'Kitchen and food'), ('pot_A_stew', 'Pot of stew', 'Kitchen and food'),
        ('food_burger', 'Burger', 'Kitchen and food'), ('food_dinner', 'Dinner plate', 'Kitchen and food')]),
    'dungeon': ('Dungeon-Remastered', [
        ('barrel_large', 'Barrel', 'Dungeon'), ('keg', 'Keg', 'Dungeon'), ('crates_stacked', 'Stacked crates', 'Dungeon'),
        ('chest_gold', 'Treasure chest', 'Dungeon'), ('coin_stack_large', 'Coin pile', 'Dungeon'), ('candle_triple', 'Three candles', 'Dungeon'),
        ('torch_mounted', 'Wall torch', 'Dungeon'), ('table_long', 'Long table', 'Dungeon'), ('pillar_decorated', 'Stone pillar', 'Dungeon'),
        ('bottle_A_green', 'Green bottle', 'Dungeon')]),
    'adventurers': ('Character-Pack-Adventures', [
        ('sword_1handed', 'Sword', 'Weapons and gear'), ('axe_2handed', 'Battle axe', 'Weapons and gear'), ('shield_round', 'Round shield', 'Weapons and gear'),
        ('staff', 'Magic staff', 'Weapons and gear'), ('spellbook_open', 'Open spellbook', 'Weapons and gear'), ('crossbow_1handed', 'Crossbow', 'Weapons and gear')]),
    'city': ('City-Builder-Bits', [
        ('building_A', 'Small building', 'City'), ('building_D', 'Tall building', 'City'), ('car_sedan', 'Car', 'City'), ('car_taxi', 'Taxi', 'City'),
        ('streetlight', 'Street light', 'City'), ('trafficlight_A', 'Traffic light', 'City'), ('firehydrant', 'Fire hydrant', 'City'), ('bench', 'Park bench', 'City')]),
    'medieval': ('Medieval-Hexagon-Pack', [
        ('building_castle_blue', 'Castle', 'Village and nature'), ('building_home_A_blue', 'Cottage', 'Village and nature'),
        ('building_windmill_blue', 'Windmill', 'Village and nature'), ('building_well_blue', 'Well', 'Village and nature'), ('tent', 'Canopy', 'Village and nature'),
        ('tree_single_A', 'Tree', 'Village and nature'), ('trees_A_large', 'Group of trees', 'Village and nature'), ('rock_single_C', 'Rock', 'Village and nature')]),
    'halloween': ('Halloween-Bits', [
        ('pumpkin_orange_jackolantern', 'Jack-o-lantern', 'Spooky'), ('lantern_standing', 'Lantern', 'Spooky'), ('gravestone', 'Gravestone', 'Spooky'),
        ('coffin', 'Coffin', 'Spooky'), ('tree_dead_medium', 'Dead tree', 'Spooky'), ('skull', 'Skull', 'Spooky')]),
    'space': ('Space-Base-Bits', [
        ('lander_A', 'Lander', 'Space'), ('spacetruck', 'Space truck', 'Space'), ('basemodule_A', 'Base module', 'Space'),
        ('solarpanel', 'Solar panel', 'Space'), ('windturbine_tall', 'Wind turbine', 'Space')]),
}
TYPES = {5121: ('B', 1), 5123: ('H', 2), 5125: ('I', 4), 5126: ('f', 4)}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}


def load(path):
    data = path.read_bytes()
    if data[:4] == b'glTF':
        size = struct.unpack('<I', data[12:16])[0]
        return json.loads(data[20:20 + size]), [data[28 + size:]]
    doc = json.loads(data)
    return doc, [(path.parent / b['uri']).read_bytes() for b in doc['buffers']]


def view(doc, buffers, index):
    v = doc['bufferViews'][index]
    start = v.get('byteOffset', 0)
    return buffers[v['buffer']][start:start + v['byteLength']], v.get('byteStride')


def read(doc, buffers, index):
    a = doc['accessors'][index]
    assert 'sparse' not in a
    code, size = TYPES[a['componentType']]
    width = WIDTH[a['type']]
    data, stride = view(doc, buffers, a['bufferView'])
    scale = {5121: 255, 5123: 65535}.get(a['componentType'], 1) if a.get('normalized') else 1
    rows = [struct.unpack_from(f'<{width}{code}', data, a.get('byteOffset', 0) + i * (stride or width * size)) for i in range(a['count'])]
    return [tuple(x / scale for x in r) for r in rows] if scale > 1 else rows


def matrix(node):
    if 'matrix' in node:
        m = node['matrix']
        return [[m[c * 4 + r] for c in range(4)] for r in range(4)]
    x, y, z, w = node.get('rotation', (0, 0, 0, 1))
    s, t = node.get('scale', (1, 1, 1)), node.get('translation', (0, 0, 0))
    r = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
         [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
         [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
    return [[r[i][j] * s[j] for j in range(3)] + [t[i]] for i in range(3)] + [[0, 0, 0, 1]]


def mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def bake(doc, buffers):
    points, normals, uvs, indices = [], [], [], []
    def visit(index, parent):
        node = doc['nodes'][index]
        assert 'skin' not in node
        m = mul(parent, matrix(node))
        if 'mesh' in node:
            c = [[m[(i + 1) % 3][(j + 1) % 3] * m[(i + 2) % 3][(j + 2) % 3] - m[(i + 1) % 3][(j + 2) % 3] * m[(i + 2) % 3][(j + 1) % 3]
                  for j in range(3)] for i in range(3)]  # cofactors: correct for normals under uneven scale
            mirrored = sum(m[0][j] * c[0][j] for j in range(3)) < 0
            for p in doc['meshes'][node['mesh']]['primitives']:
                assert p.get('mode', 4) == 4
                base, at = len(points), p['attributes']
                for v in read(doc, buffers, at['POSITION']):
                    points.append(tuple(sum(m[i][j] * v[j] for j in range(3)) + m[i][3] for i in range(3)))
                for v in read(doc, buffers, at['NORMAL']):
                    n = [sum(c[i][j] * v[j] for j in range(3)) for i in range(3)]
                    size = math.hypot(*n) or 1
                    normals.append(tuple((-x if mirrored else x) / size for x in n))
                uvs.extend(read(doc, buffers, at['TEXCOORD_0']))
                tri = [base + i[0] for i in read(doc, buffers, p['indices'])]
                if mirrored:
                    for i in range(0, len(tri), 3):
                        tri[i + 1], tri[i + 2] = tri[i + 2], tri[i + 1]
                indices.extend(tri)
        for child in node.get('children', []):
            visit(child, m)
    for root in doc['scenes'][doc.get('scene', 0)]['nodes']:
        visit(root, [[float(i == j) for j in range(4)] for i in range(4)])
    assert len(points) == len(normals) == len(uvs) < 65536
    return points, normals, uvs, indices


def write(path, name, picture, points, normals, uvs, indices):
    low, high = ([f(p[i] for p in points) for i in range(3)] for f in (min, max))
    shift = (-(low[0] + high[0]) / 2, -low[1], -(low[2] + high[2]) / 2)  # stand on the ground at the origin
    points = [struct.unpack('<3f', struct.pack('<3f', *(p[i] + shift[i] for i in range(3)))) for p in points]
    chunks = [b''.join(struct.pack('<3f', *p) for p in points), b''.join(struct.pack('<3f', *n) for n in normals),
              b''.join(struct.pack('<2f', *t) for t in uvs), struct.pack(f'<{len(indices)}H', *indices)]
    views, offset = [], 0
    for i, chunk in enumerate(chunks):
        views.append({'buffer': 0, 'byteOffset': offset, 'byteLength': len(chunk), 'target': 34963 if i == 3 else 34962})
        offset += len(chunk)
    binary = b''.join(chunks)
    binary += b'\0' * (-len(binary) % 4)
    count = len(points)
    doc = {'asset': {'version': '2.0', 'generator': 'Sculta starter models', 'copyright': 'Kay Lousberg (KayKit), CC0 1.0'},
           'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'name': name, 'mesh': 0}],
           'meshes': [{'name': name, 'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1, 'TEXCOORD_0': 2}, 'indices': 3, 'material': 0}]}],
           'materials': [{'name': name, 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0, 'roughnessFactor': .8}}],
           'textures': [{'source': 0, 'sampler': 0}], 'samplers': [{'magFilter': 9729, 'minFilter': 9987}], 'images': [{'uri': picture}],
           'accessors': [
               {'bufferView': 0, 'componentType': 5126, 'count': count, 'type': 'VEC3', 'min': [min(p[i] for p in points) for i in range(3)], 'max': [max(p[i] for p in points) for i in range(3)]},
               {'bufferView': 1, 'componentType': 5126, 'count': count, 'type': 'VEC3'}, {'bufferView': 2, 'componentType': 5126, 'count': count, 'type': 'VEC2'},
               {'bufferView': 3, 'componentType': 5123, 'count': len(indices), 'type': 'SCALAR'}],
           'bufferViews': views, 'buffers': [{'byteLength': len(binary)}]}
    text = json.dumps(doc, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    path.write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(text) + len(binary)) + struct.pack('<I4s', len(text), b'JSON') + text
                     + struct.pack('<I4s', len(binary), b'BIN\0') + binary)


def main(source, out):
    out.mkdir(parents=True, exist_ok=True)
    catalogue = []
    for pack, (folder, models) in PACKS.items():
        pictures = {}
        for stem, name, category in models:
            path = sorted(p for ext in ('.gltf.glb', '.glb', '.gltf') for p in (source / folder / 'addons').rglob(stem + ext))[0]
            doc, buffers = load(path)
            assert len(doc['images']) == 1 and all('baseColorTexture' in m['pbrMetallicRoughness'] and
                m['pbrMetallicRoughness'].get('baseColorFactor', [1] * 4) == [1] * 4 for m in doc['materials']), path
            image = doc['images'][0]
            data = (path.parent / image['uri']).read_bytes() if 'uri' in image else view(doc, buffers, image['bufferView'])[0]
            picture = pictures.setdefault(data, f'{pack}-{len(pictures) + 1}.png')
            (out / picture).write_bytes(data)
            baked = bake(doc, buffers)
            slug = pack + '-' + name.lower().replace(' ', '-')
            write(out / (slug + '.glb'), name, picture, *baked)
            catalogue.append({'id': slug, 'name': name, 'category': category, 'pack': pack, 'triangles': len(baked[3]) // 3})
    (out / 'catalogue.json').write_text(json.dumps(catalogue, indent=1) + '\n')
    print(len(catalogue), 'models', sum(p.stat().st_size for p in out.iterdir()) // 1024, 'KiB')


main(Path(sys.argv[1]), Path(sys.argv[2]))
