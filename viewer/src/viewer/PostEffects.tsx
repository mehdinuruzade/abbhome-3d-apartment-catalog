import { useEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  DepthTexture, HalfFloatType, MathUtils, LinearSRGBColorSpace, ShaderMaterial, UnsignedIntType, WebGLRenderTarget,
} from "three";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";

// Screen-space ambient occlusion (GTAO) and SMAA antialiasing, without washing
// out the sky. The scene is drawn into a half-float target flagged as an XR
// target, which makes three tone-map each material as it would on screen: so
// the sky dome, deliberately not tone-mapped, stays as it is (a final tone-
// mapping pass would wash it out, as the bloom pass once did). AO then darkens
// the image in linear light from the scene's own depth (so cut-away towers
// cast none), one pass encodes to sRGB, and SMAA smooths the edges onto the screen.

const ENCODE = new ShaderMaterial({
  uniforms: { tDiffuse: { value: null } },
  vertexShader: /* glsl */ `varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main() { gl_FragColor = sRGBTransferOETF(texture2D(tDiffuse, vUv)); }`,
  depthTest: false,
  depthWrite: false,
});

const AO_SCALE = 0.5;    // AO is soft: half resolution is plenty, and a quarter of the cost

/** `ao`: false inside an apartment (dollhouse, walk), where half-resolution
 *  AO from depth rings every near edge with a light halo; antialiasing stays. */
export function PostEffects({ ao: withAo = true }: { ao?: boolean }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);

  const pipeline = useMemo(() => {
    const depth = new DepthTexture(1, 1);
    depth.type = UnsignedIntType;
    const scene3d = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthTexture: depth, colorSpace: LinearSRGBColorSpace });
    // Tone mapping and colour conversion per material, as on screen (see above).
    (scene3d as WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    const shaded = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
    const encoded = new WebGLRenderTarget(1, 1);
    const ao = new GTAOPass(scene, camera, 1, 1);
    ao.setGBuffer(depth);                 // the scene's own depth; normals from it
    ao.updateGtaoMaterial({ radius: 4.5, distanceExponent: 1.2, thickness: 4, scale: 1.5, samples: 16 });
    ao.updatePdMaterial({ radius: 6, rings: 2, samples: 12 });
    ao.blendIntensity = 0.85;
    const smaa = new SMAAPass(1, 1);
    smaa.renderToScreen = true;
    const quad = new FullScreenQuad(ENCODE);
    const out = { scene3d, shaded, encoded, ao, smaa, quad };
    if (import.meta.env.DEV) Object.assign(window, { __fx: out });   // for tuning in the console
    return out;
  }, [scene, camera]);

  useEffect(() => {
    const w = Math.round(size.width * dpr), h = Math.round(size.height * dpr);
    const { scene3d, shaded, encoded, ao, smaa } = pipeline;
    scene3d.setSize(w, h);
    shaded.setSize(w, h);
    encoded.setSize(w, h);
    ao.setSize(Math.round(w * AO_SCALE), Math.round(h * AO_SCALE));
    // Its own normal target goes unused (normals come from our depth): keep it tiny.
    (ao as unknown as { normalRenderTarget: WebGLRenderTarget }).normalRenderTarget.setSize(1, 1);
    smaa.setSize(w, h);
  }, [pipeline, size, dpr]);

  useEffect(() => () => {
    const { scene3d, shaded, encoded, ao, smaa, quad } = pipeline;
    scene3d.dispose(); shaded.dispose(); encoded.dispose(); ao.dispose(); smaa.dispose(); quad.dispose();
  }, [pipeline]);

  // Priority 1: R3F hands rendering over to this.
  useFrame(({ controls }) => {
    const { scene3d, shaded, encoded, ao, smaa, quad } = pipeline;
    ao.camera = camera;
    // The AO's reach follows the viewing distance: a few metres over the
    // complex, under a metre inside a room (else whole walls go grey).
    const distance = (controls as { distance?: number } | null)?.distance ?? 60;
    const reach = distance < 0.5 ? 0.6 : MathUtils.clamp(distance * 0.05, 0.8, 4.5);
    (ao as unknown as { gtaoMaterial: ShaderMaterial }).gtaoMaterial.uniforms.radius.value = reach;
    gl.setRenderTarget(scene3d);
    gl.render(scene, camera);
    if (withAo) ao.render(gl, shaded, scene3d, 0, false);
    ENCODE.uniforms.tDiffuse.value = withAo ? shaded.texture : scene3d.texture;
    gl.setRenderTarget(encoded);
    quad.render(gl);
    smaa.render(gl, null as unknown as WebGLRenderTarget, encoded, 0, false);
    gl.setRenderTarget(null);
  }, 1);
  return null;
}
