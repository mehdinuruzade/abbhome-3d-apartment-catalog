import { useFrame } from "@react-three/fiber";

// A picture of the scene as it is on screen, for the brochure. The canvas
// keeps no copy of what it drew, so the picture is taken in the frame itself:
// the scene is drawn once more straight to the screen (without the
// post-processing) and read back as a JPEG.

let wanted: ((url: string | null) => void) | null = null;

/** The current view as a JPEG data URL (null if the scene isn't running). */
export function takeSnapshot(): Promise<string | null> {
  return new Promise((resolve) => {
    wanted = resolve;
    setTimeout(() => {
      if (wanted === resolve) {
        wanted = null;
        resolve(null);
      }
    }, 3000);
  });
}

export function Snapshot() {
  useFrame(({ gl, scene, camera }) => {
    if (!wanted) return;
    const done = wanted;
    wanted = null;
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
