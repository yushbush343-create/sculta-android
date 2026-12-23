# Offline FBX animation import

Sculta now reads skeletal FBX on the device through the Motion capture panel (see [motion capture](gap6-mocap.md)). Use this desktop conversion for what that path does not cover, such as keeping the FBX's own mesh.

Use Blender 4.3.2 on a desktop to convert a trusted binary FBX to an animated GLB. Open the resulting GLB in Sculta. The script resets Blender’s current scene, so run it in a separate background process. Use a new output path.

```sh
blender --background --factory-startup --disable-autoexec --python-exit-code 1 \
  --python scripts/gap6-fbx.py -- input.fbx motion.glb
```

This workflow targets skeletal motion. It keeps the mesh and skin so the clip has a playback target, plus rigid attachments. It omits materials, textures, cameras and lights. It requires no network connection. Android does not run this script.

## Supported input

- Binary FBX versions 7100–7700 up to 128 MiB. Only version 7400 has been tested here. Blender must also be able to parse the file. Use trusted files because the size and signature checks do not sandbox Blender.
- One armature with 1–512 bones, a bound mesh and one Blender action containing pose channels. The converter rejects missing rigs, loose motion without a bound mesh, additional imported actions, and shape keys. Bake constraints before export. Blender may ignore features it does not import.
- The imported action must start at frame zero and end on an integer frame. Limits are 1–240 fps, one hour, 100,000 frame intervals and 750,000 bone samples. The exporter samples every scene frame at Blender’s imported rate. Subframe keys, tangents, original bone axes, names and influences may change. Check real clips after conversion.

## Reproduce the motion check

After preparing the app’s Three.js assets, run from the repository root.

```sh
work=$(mktemp -d)
node --input-type=module - "$work/Mira.fbx" <<'JS'
import './tests/human-base.mjs';
import { animateCharacter, createCharacter, rigCharacter } from './app/src/main/assets/js/character-workflow.mjs';
import { exportCharacterBinaryFbx } from './app/src/main/assets/js/character-workflow-export.mjs';
import { writeFileSync } from 'node:fs';
const mira = animateCharacter(rigCharacter(createCharacter({ name: 'Mira' })));
writeFileSync(process.argv[2], exportCharacterBinaryFbx(mira));
JS
blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
  -P tests/gap6-fbx-blender.py -- "$work/Mira.fbx"
```

The test independently imports the source FBX and converted GLB, checks the two-second wave and compares 18 bones at frames 0, 7, 18, 30, 49 and 60 at 30 fps. It compares world positions and world rotation changes relative to frame zero to allow different local bone axes. Tolerances are 0.0001 scene units and 0.002 radians. It also checks rejection of ASCII and legacy headers. This test does not measure vertex deformation, phone playback or Roblox Studio behavior.
