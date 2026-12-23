"""Every CC0 piece that ships with the human generator: where it comes from and how it is prepared.

Left out: shoes05 and shoes06, whose textures show real brand marks, and every community piece whose own file header does not also say CC0.

sys/  = official makehuman_system_assets_cc0 pack. more/ = community packs; the node number is its page on makehumancommunity.org.
"""
up = lambda n, lo, hi, p: lo > -1.5 and hi > 3
low = lambda n, lo, hi, p: hi < 3
C = 'sys/clothes/'
S = lambda f: f'{C}{f}/{f}'
# id: file, gender it was modelled on, options
#   keep: which connected pieces to take, tris: budget, thick: cloth thickness in decimetres, tex: longest side in pixels,
#   tint: True when the cloth can take any colour, hide: how far under the cloth skin may be dropped
WEAR = {
    # hair
    'hair-crop': ('sys/hair/short02/short02', 'male', dict(kind='hair', label='Short crop')),
    'hair-side': ('sys/hair/short03/short03', 'male', dict(kind='hair', label='Side part')),
    'hair-quiff': ('sys/hair/short04/short04', 'male', dict(kind='hair', label='Quiff', tex=512)),
    'hair-pixie': ('sys/hair/short01/short01', 'female', dict(kind='hair', label='Pixie', tex=512)),
    'hair-bob': ('sys/hair/bob01/bob01', 'female', dict(kind='hair', label='Bob', tris=4600)),
    'hair-wavybob': ('sys/hair/bob02/bob02', 'female', dict(kind='hair', label='Wavy bob')),
    'hair-ponytail': ('sys/hair/ponytail01/ponytail01', 'female', dict(kind='hair', label='Ponytail', tex=512)),
    'hair-braid': ('sys/hair/braid01/braid01', 'female', dict(kind='hair', label='Braid', tris=4200)),
    'hair-long': ('sys/hair/long01/long01', 'female', dict(kind='hair', label='Long')),
    'hair-afro': ('sys/hair/afro01/afro01', 'male', dict(kind='hair', label='Afro', tex=512)),
    'hair-messy': ('more/hair/cortu_short_messy_hair/cortu_short_messy_hair', 'male', dict(kind='hair', label='Messy', node=2809)),
    'hair-bangs': ('more/hair/cortu_straight_bangs/cortu_straight_bangs', 'female', dict(kind='hair', label='Straight with bangs', node=2810)),
    'hair-shaggy': ('more/hair/cortu_shaggy_green_hair/cortu_shaggy_green_hair', 'female', dict(kind='hair', label='Shaggy', node=2811)),
    'hair-combed': ('more/hair/culturalibre_hair_05/culturalibre_hair_05', 'male', dict(kind='hair', label='Combed back', node=2445, tris=4000)),
    'hair-thick': ('more/hair/culturalibre_hair_06/culturalibre_hair_06', 'female', dict(kind='hair', label='Thick', node=2479, tris=5200)),
    # tops
    'tee': (S('male_casualsuit04'), 'male', dict(kind='top', label='T-shirt', keep=up, tint=True, clean=[(.5, .2, .66, .6, -.41)])),
    'tucked-tee': ('more/clothes/toigo_basic_tucked_t-shirt/toigo_basic_tucked_t-shirt', 'female', dict(kind='top', label='Tucked T-shirt', node=1203, tris=1900, tint=True)),
    'striped-shirt': (S('male_casualsuit03'), 'male', dict(kind='top', label='Striped shirt', keep=up)),
    'sweater': ('more/clothes/toigo_fisherman_sweater/toigo_fisherman_sweater', 'female', dict(kind='top', label='Knit sweater', node=1187, tris=2600, tint=True)),
    'jacket': (S('male_casualsuit05'), 'male', dict(kind='top', label='Field jacket', keep=up, tris=3600)),
    'suit-jacket': (S('male_elegantsuit01'), 'male', dict(kind='top', label='Suit jacket', keep=up, tris=3800)),
    'blouse': (S('female_elegantsuit01'), 'female', dict(kind='top', label='Blouse', keep=up, tris=2600)),
    'crop-top': (S('female_sportsuit01'), 'female', dict(kind='top', label='Sports top', keep=up, tint=True)),
    # bottoms
    'jeans': (S('male_casualsuit04'), 'male', dict(kind='bottom', label='Jeans', keep=low, clean=[(.63, .015, .725, .08)])),
    'slim-jeans': (S('female_casualsuit01'), 'female', dict(kind='bottom', label='Slim jeans', keep=low, clean=[(.63, .015, .725, .08)])),
    'shorts': (S('female_casualsuit02'), 'female', dict(kind='bottom', label='Shorts', keep=low, tris=1700, brass=[(.92, 0, 1, .11)])),
    'skirt': (S('female_elegantsuit01'), 'female', dict(kind='bottom', label='Skirt', keep=low, tint=True, hide=.35)),
    'suit-trousers': (S('male_elegantsuit01'), 'male', dict(kind='bottom', label='Suit trousers', keep=low, tris=1900)),
    'wool-trousers': ('more/clothes/toigo_wool_pants/toigo_wool_pants', 'female', dict(kind='bottom', label='Wool trousers', node=1194, tint=True)),
    'leggings': (S('female_sportsuit01'), 'female', dict(kind='bottom', label='Leggings', keep=low, tint=True)),
    # one piece
    'overalls': (S('male_worksuit01'), 'male', dict(kind='dress', label='Work overalls', tris=4400)),
    'shift-dress': ('more/clothes/toigo_shift_dress/toigo_shift_dress', 'female', dict(kind='dress', label='Shift dress', node=1724, tris=2600, tint=True, paper=True, hide=.35)),
    'halter-dress': ('more/clothes/toigo_halter_dress_knee_length/toigo_halter_dress_knee_length', 'female', dict(kind='dress', label='Halter dress', node=1853, tris=2800, tint=True, paper=True, soft=.35, tex=512, hide=.35)),
    # shoes and hats
    'leather-brown': (C + 'shoes01/shoes01', 'female', dict(kind='shoes', label='Brown leather shoes')),
    'leather-black': (C + 'shoes04/shoes04', 'male', dict(kind='shoes', label='Black leather shoes')),
    'trainers': (C + 'shoes02/shoes02', 'female', dict(kind='shoes', label='Trainers', tint=True)),
    'trainers-worn': (C + 'shoes02/shoes02', 'female', dict(kind='shoes', label='Worn leather trainers')),
    'fedora': (C + 'fedora01/fedora01', 'male', dict(kind='hat', label='Fedora')),
    'fedora-cocked': (C + 'fedora_cocked/fedora_cocked', 'male', dict(kind='hat', label='Cocked fedora')),
}
# Teeth, tongue, eyebrows and eyelashes. Always fitted, never removed.
FACEWEAR = {
    'mouth': ('sys/teeth/teeth_base/teeth_base', 'male', dict(kind='mouth', label='Teeth, gums and tongue', tris=2200, join='sys/tongue/tongue01/tongue01')),
    **{f'brow-{n}': (f'sys/eyebrows/eyebrow{n:03}/eyebrow{n:03}', 'female' if n % 2 else 'male', dict(kind='brow', label=f'Brows {n}')) for n in range(1, 13)},
    **{f'lash-{n}': (f'sys/eyelashes/eyelashes0{n}/eyelashes0{n}', 'female', dict(kind='lash', label=f'Lashes {n}')) for n in range(1, 5)},
}
