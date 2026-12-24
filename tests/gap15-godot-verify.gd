extends SceneTree
# Independent import; no renderer or device-performance claim.
func _initialize():
	var args = OS.get_cmdline_user_args()
	if args.size() != 2:
		quit(2)
		return
	var doc = GLTFDocument.new()
	var state = GLTFState.new()
	if doc.append_from_file(args[1], state) != OK:
		quit(1)
		return
	var scene = doc.generate_scene(state)
	if not scene:
		quit(1)
		return
	root.add_child(scene)
	var report = {"meshes":0,"triangles":0,"bones":0,"animations":0,"materials":[],"maps":0}
	visit(scene,report)
	print("GAP15_GODOT ",JSON.stringify(report))
	var ok = report.meshes == 2 and report.materials.has("Copper")
	if args[0]=="rig":
		ok = ok and report.bones == 2 and report.animations >= 2 and report.materials.has("Paint") and report.triangles == 236
	elif args[0]=="pbr":
		ok = ok and report.maps >= 3
	elif args[0]=="usd":
		ok = ok and report.triangles == 4
	elif args[0]=="usd-textured":
		ok = ok and report.triangles == 4 and report.maps == 2
	else:
		ok = false
	scene.queue_free()
	quit(0 if ok else 1)

func visit(node,report):
	if node is MeshInstance3D:
		report.meshes += 1
		for i in node.mesh.get_surface_count():
			var arrays = node.mesh.surface_get_arrays(i)
			var index = arrays[Mesh.ARRAY_INDEX]
			report.triangles += int((index.size() if index else arrays[Mesh.ARRAY_VERTEX].size()) / 3)
			var mat = node.mesh.surface_get_material(i)
			if mat:
				if not report.materials.has(mat.resource_name):
					report.materials.append(mat.resource_name)
				if mat is StandardMaterial3D:
					for tex in [mat.albedo_texture,mat.normal_texture,mat.roughness_texture]:
						if tex:
							report.maps += 1
	if node is Skeleton3D: report.bones += node.get_bone_count()
	if node is AnimationPlayer: report.animations += node.get_animation_list().size()
	for child in node.get_children(): visit(child,report)
