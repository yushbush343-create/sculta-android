"""Optional host benchmarks. Run in Blender or with MaterialX installed separately."""
import json
import statistics
import time

try:
    import bpy
except ImportError:
    bpy = None
    import MaterialX as mx

def measure(build):
    samples = []
    for trial in range(12):
        start = time.perf_counter()
        count = build()
        samples.append((time.perf_counter() - start) * 1000)
        assert count == 23
    print(json.dumps(dict(reference=version, math_nodes=24, links=count,
                          median_ms=round(statistics.median(samples[1:]), 4))))

if bpy:
    version = 'Blender ' + bpy.app.version_string
    def shader():
        material = bpy.data.materials.new('Math24')
        try:
            material.use_nodes = True
            tree = material.node_tree
            tree.nodes.clear()
            prev = None
            for i in range(24):
                node = tree.nodes.new('ShaderNodeMath')
                node.operation = 'ADD' if i % 2 else 'MULTIPLY'
                node.inputs[0].default_value = .25
                node.inputs[1].default_value = .01 if i % 2 else .9
                if prev:
                    tree.links.new(prev.outputs[0], node.inputs[0])
                prev = node
            assert all(link.is_valid for link in tree.links)
            return len(tree.links)
        finally:
            bpy.data.materials.remove(material)
else:
    version = 'MaterialX ' + mx.getVersionString()
    library = mx.createDocument()
    mx.loadLibraries(mx.getDefaultDataLibraryFolders(), mx.getDefaultDataSearchPath(), library)
    def shader():
        doc = mx.createDocument()
        doc.setDataLibrary(library)
        graph = doc.addNodeGraph('Math24')
        prev = None
        for i in range(24):
            node = graph.addNode('add' if i % 2 else 'multiply', 'op'+str(i), 'float')
            if prev is None:
                node.setInputValue('in1', .25)
            else:
                node.setConnectedNode('in1', prev)
            node.setInputValue('in2', .01 if i % 2 else .9)
            prev = node
        graph.addOutput('out','float').setConnectedNode(prev)
        ok, msg = doc.validate()
        assert ok, msg
        return sum(n.getConnectedNode('in1') is not None for n in graph.getNodes())

measure(shader)
