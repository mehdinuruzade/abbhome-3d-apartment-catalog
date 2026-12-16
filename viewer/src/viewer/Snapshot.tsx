import { useFrame, useThree } from "@react-three/fiber";
import { snapshotRequest } from "./shared";

// A picture of the scene as it is on screen, for the brochure. The canvas
// keeps no copy of what it drew, so the picture is taken in the frame itself:
// the scene is drawn once more straight to the screen (without the
// post-processing) and read back as a JPEG. takeSnapshot() (in shared.tsx,
// free of three.js) asks for it.

export { takeSnapshot } from "./shared";

export function Snapshot() {
  const invalidate = useThree((s) => s.invalidate);
  snapshotRequest.redraw = invalidate;
  useFrame(({ gl, scene, camera }) => {
    if (!snapshotRequest.wanted) return;
    const done = snapshotRequest.wanted;
    snapshotRequest.wanted = null;
    gl.setRenderTarget(null);
    gl.render(scene, camera);
    try {
      done(gl.domElement.toDataURL("image/jpeg", 0.82));
    } catch {
      done(null);
    }
  });
  return null;
}
