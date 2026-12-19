import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import type CameraControls from "camera-controls";
import { Vector3 } from "three";
import type { Catalog } from "../catalog/catalog";
import type { Apartment } from "../catalog/types";
import { balconyOf, type InsideMode } from "./shared";
import { walkingPlan } from "./walk";

const keys = new Set(["KeyW", "KeyS", "KeyA", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

export function useKeyboardWalk(ref: RefObject<CameraControls>, catalog: Catalog, apt: Apartment | null,
  inside: InsideMode | null, onRoom: (room: number) => void, enabled: boolean) {
  const invalidate = useThree((s) => s.invalidate);
  const down = useRef(new Set<string>());
  const active = enabled && inside !== null && !!apt;
  const walking = active && inside !== "dollhouse";
  const plan = useMemo(() => walking && apt ? walkingPlan(catalog, apt) : null, [walking, catalog, apt]);
  const target = useMemo(() => new Vector3(), []);
  const direction = useMemo(() => new Vector3(), []);
  // A physical crossing changes the UI and URL but must not run a room shot.
  const crossed = useRef<InsideMode | null>(null);
  const mode = useRef(inside);
  mode.current = inside;

  useEffect(() => {
    if (!active || !apt) return;
    const held = down.current;
    const release = () => held.clear();
    const start = (e: KeyboardEvent) => {
      if (e.code === "Escape") release();
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || !keys.has(e.code)) return;
      const el = e.target;
      if (el instanceof HTMLElement && (el.isContentEditable || el.closest("input, textarea, select, [role=dialog], [role=menu]"))) return;
      e.preventDefault();
      if (e.repeat) return;
      held.add(e.code);
      if (mode.current === "dollhouse") {
        const hall = apt.rooms.findIndex((r) => r.kind === "hall");
        onRoom(Math.max(0, hall));
      }
      invalidate();
    };
    const stop = (e: KeyboardEvent) => {
      if (held.delete(e.code) && held.size) invalidate();
    };
    window.addEventListener("keydown", start);
    window.addEventListener("keyup", stop);
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", release);
    document.addEventListener("focusin", release);
    return () => {
      release();
      window.removeEventListener("keydown", start);
      window.removeEventListener("keyup", stop);
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", release);
      document.removeEventListener("focusin", release);
    };
  }, [active, apt, invalidate, onRoom]);

  // Before drei updates camera-controls at -1. Draw only while moving.
  useFrame(({ camera }, delta) => {
    const c = ref.current, held = down.current;
    if (!c || !plan || !apt || !held.size) return;
    const dt = Math.min(delta, 0.06);
    const turn = Number(held.has("ArrowLeft")) - Number(held.has("ArrowRight"));
    const forward = Number(held.has("KeyW") || held.has("ArrowUp")) - Number(held.has("KeyS") || held.has("ArrowDown"));
    const right = Number(held.has("KeyD")) - Number(held.has("KeyA"));
    if (turn) c.rotate(turn * 1.7 * dt, 0, false);
    if (!forward && !right) return;
    camera.getWorldDirection(direction);
    direction.y = 0;
    direction.normalize();
    const speed = 1.65 * dt / Math.hypot(forward, right);
    const { x, z } = camera.position;
    const [u, v] = plan.move(x, -z, (forward * direction.x - right * direction.z) * speed,
      (-forward * direction.z - right * direction.x) * speed);
    if (x === u && -z === v) return;
    c.getTarget(target);
    c.moveTo(target.x + (u - x), target.y, target.z - (v + z), false);
    const i = plan.roomAt(u, v);
    const here = inside === "balcony" ? balconyOf(apt) : inside;
    if (i >= 0 && i !== here && crossed.current === null) {
      crossed.current = apt.rooms[i].kind === "balcony" ? "balcony" : i;
      onRoom(i);
    }
  }, -2);
  return crossed;
}
