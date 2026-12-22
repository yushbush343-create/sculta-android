// Host-only benchmark driver. Link against the pinned xatlas source in docs/gap4.md.
#include "xatlas.h"
#include <chrono>
#include <iostream>
#include <vector>

int main() {
    xatlas::MeshDecl mesh;
    if (!(std::cin >> mesh.vertexCount >> mesh.indexCount)) return 1;
    std::vector<float> points(3 * mesh.vertexCount);
    std::vector<uint32_t> indices(mesh.indexCount);
    for (auto &x : points) if (!(std::cin >> x)) return 1;
    for (auto &i : indices) if (!(std::cin >> i)) return 1;
    mesh.vertexPositionData = points.data();
    mesh.vertexPositionStride = 3 * sizeof(float);
    mesh.indexData = indices.data();
    mesh.indexFormat = xatlas::IndexFormat::UInt32;
    xatlas::PackOptions pack;
    pack.padding = 2;
    pack.resolution = 512;
    auto start = std::chrono::steady_clock::now();
    auto atlas = xatlas::Create();
    if (xatlas::AddMesh(atlas, mesh) != xatlas::AddMeshError::Success) return 2;
    xatlas::Generate(atlas, {}, pack);
    auto elapsed = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now()-start);
    if (atlas->atlasCount != 1) return 3;
    auto &out = atlas->meshes[0];
    std::cout.precision(10);
    std::cout << atlas->width << ' ' << atlas->height << ' ' << out.chartCount << ' ' << elapsed.count();
    for (uint32_t i = 0; i < mesh.indexCount; ++i) {
        auto &v = out.vertexArray[out.indexArray[i]];
        if (v.xref != indices[i]) return 4;
        std::cout << ' ' << v.uv[0] / atlas->width << ' ' << v.uv[1] / atlas->height;
    }
    std::cout << '\n';
    xatlas::Destroy(atlas);
}
