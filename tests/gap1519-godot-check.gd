extends SceneTree
# Run with: godot --headless --path EMPTY_PROJECT --script /path/to/gap1519-godot-check.gd -- path.glb
func _initialize():
	var arguments = OS.get_cmdline_user_args()
	if arguments.size() != 1:
		printerr("Expected one GLB path.")
		quit(2)
		return
	var doc = GLTFDocument.new()
	var state = GLTFState.new()
	var err = doc.append_from_file(arguments[0], state)
	if err != OK:
		printerr("GLTFDocument append: ", err)
		quit(1)
		return
	var scene = doc.generate_scene(state)
	if not scene:
		printerr("Missing imported scene.")
		quit(1)
		return
	root.add_child(scene)
	var counts = {"meshes":0, "bones":0, "materials":[], "animations":0}
	count_scene(scene, counts)
	print("GAP1519_GODOT ", JSON.stringify(counts))
	var ok = counts.meshes >= 2 and counts.bones == 2 and counts.animations >= 1 and counts.materials.has("Ochre") and counts.materials.has("Teal")
	quit(0 if ok else 1)

func count_scene(node, counts):
	if node is MeshInstance3D:
		counts.meshes += 1
		for i in node.mesh.get_surface_count():
			var material = node.mesh.surface_get_material(i)
			if material and not counts.materials.has(material.resource_name):
				counts.materials.append(material.resource_name)
	if node is Skeleton3D:
		counts.bones = maxi(counts.bones,node.get_bone_count())
	if node is AnimationPlayer:
		counts.animations += node.get_animation_list().size()
	for child in node.get_children():
		count_scene(child,counts)
