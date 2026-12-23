// Read two 64-track clips and sample them using ozz's default runtime encoding.
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <iostream>
#include <vector>
#include "ozz/animation/offline/animation_builder.h"
#include "ozz/animation/offline/raw_animation.h"
#include "ozz/animation/runtime/animation.h"
#include "ozz/animation/runtime/sampling_job.h"
#include "ozz/base/maths/soa_transform.h"

using namespace ozz::animation;
using Clock = std::chrono::steady_clock;

int main() {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);
  offline::RawAnimation raw[2];
  for (auto& clip : raw) {
    clip.duration = 4.f;
    clip.tracks.resize(64);
    for (auto& track : clip.tracks) {
      for (int i = 0; i < 65; ++i) {
        float t, x, y, z, a, b, c, d, u, v, w;
        if (!(std::cin >> t >> x >> y >> z >> a >> b >> c >> d >> u >> v >> w)) return 1;
        track.translations.push_back({t, {x, y, z}});
        track.rotations.push_back({t, {a, b, c, d}});
        track.scales.push_back({t, {u, v, w}});
      }
    }
    if (!clip.Validate()) return 2;
  }
  const auto start = Clock::now();
  offline::AnimationBuilder build;
  auto base = build(raw[0]), overlay = build(raw[1]);
  if (!base || !overlay) return 3;
  SamplingJob::Context contexts[2];
  SamplingJob jobs[2];
  ozz::math::SoaTransform poses[2][16];
  for (int i = 0; i < 2; ++i) {
    contexts[i].Resize(64);
    jobs[i].animation = i ? overlay.get() : base.get();
    jobs[i].context = &contexts[i];
    jobs[i].output = ozz::make_span(poses[i]);
  }
  const auto elapsed = [](Clock::time_point t) {
    return std::chrono::duration<double, std::milli>(Clock::now() - t).count();
  };
  std::cerr << "setupMs=" << elapsed(start) << " clipBytes=" << base->size() + overlay->size();
  std::vector<double> timings;
  for (int round = 0; round <= 10; ++round) {
    const auto begin = Clock::now();
    for (int frame = 0; frame <= 256; ++frame) {
      for (int i = 0; i < 2; ++i) {
        jobs[i].ratio = frame / 256.f;
        if (!jobs[i].Run()) return 4;
        if (round != 10) continue;  // Separate untimed output pass.
        for (const auto& pose : poses[i]) {
          const auto& p = pose.translation;
          const auto& q = pose.rotation;
          const auto& s = pose.scale;
          for (auto channel : {p.x,p.y,p.z,q.x,q.y,q.z,q.w,s.x,s.y,s.z}) {
            float lanes[4];
            ozz::math::StorePtrU(channel, lanes);
            if (std::fwrite(lanes, sizeof(float), 4, stdout) != 4) return 5;
          }
        }
      }
    }
    if (round >= 3 && round < 10) timings.push_back(elapsed(begin));
  }
  std::sort(timings.begin(), timings.end());
  std::cerr << " medianSweepMs=" << timings[3] << '\n';
}
