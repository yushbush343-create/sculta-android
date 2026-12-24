extends SceneTree
# Independent Godot import of actual Alembic-baked GLB. Verifies blend-shape
# runtime playback in a second engine (not merely file metadata).
func _initialize():
	call_deferred("verify")

func verify():
	var args = OS.get_cmdline_user_args()
	if args.size() != 1:
		quit(2)
		return
	var doc = GLTFDocument.new()
	var state = GLTFState.new()
	if doc.append_from_file(args[0], state) != OK:
		printerr("GLTFDocument rejected cache")
		quit(1)
		return
	var built = doc.generate_scene(state)
	if built == null:
		quit(1)
		return
	root.add_child(built)
	var mesh = find_mesh(built)
	var player = find_player(built)
	if mesh == null or player == null or mesh.get_blend_shape_count() != 4:
		printerr("Missing expected cache mesh/player")
		quit(1)
		return
	var animations = player.get_animation_list()
	if animations.size() != 1:
		printerr("Expected single baked clip")
		quit(1)
		return
	var animation = player.get_animation(animations[0])
	var triangles = 0
	for i in mesh.mesh.get_surface_count():
		var arrays = mesh.mesh.surface_get_arrays(i)
		var index = arrays[Mesh.ARRAY_INDEX]
		triangles += int((index.size() if index else arrays[Mesh.ARRAY_VERTEX].size()) / 3)
	if triangles != 32 or abs(animation.length - 4.0/24.0) > 0.00001:
		printerr("Wrong topology or time range: ", triangles, " ", animation.length)
		quit(1)
		return
	player.play(animations[0])
	var report = []
	for frame in range(5):
		player.seek(frame / 24.0, true)
		var weights = []
		for i in range(4):
			var value = mesh.get_blend_shape_value(i)
			weights.append(value)
			var expected = 1.0 if frame == i+1 else 0.0
			if abs(value-expected) > 0.0001:
				printerr("Wrong frame ", frame, " shape ", i, ": ", value)
				quit(1)
				return
		report.append(weights)
	print("GAP15_ABC_GODOT ", JSON.stringify({"triangles":triangles,"duration":animation.length,"shapeWeights":report}))
	quit(0)

func find_mesh(node: Node) -> MeshInstance3D:
	if node is MeshInstance3D:
		return node
	for child in node.get_children():
		var result = find_mesh(child)
		if result != null:
			return result
	return null

func find_player(node: Node) -> AnimationPlayer:
	if node is AnimationPlayer:
		return node
	for child in node.get_children():
		var result = find_player(child)
		if result != null:
			return result
	return null
