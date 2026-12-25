/* Driver for the pinned SprongMotion runtime: model prompt seconds seed out.bvh. Build: docs/gap14-learned-motion.md. */
#include <stdio.h>
#include <stdlib.h>
#include "sprongmotion.h"

int main(int argc, char **argv) {
    if (argc != 6) return 2;
    sm_model model = sm_load_model(argv[1]);
    sm_motion motion = sm_generate_motion(model, argv[2], strtof(argv[3], 0), atoi(argv[4]));
    const bool ok = sm_export_motion_bvh(motion, argv[5]);
    if (ok) printf("%d %d %s\n", motion.frame_count, motion.fps, sm_get_build_info());
    else fprintf(stderr, "%s\n", sm_get_error());
    sm_unload_motion(motion);
    sm_unload_model(model);
    return !ok;
}
