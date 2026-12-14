import sceneStyle from "./scene-style.json" with { type: "json" };

/** A colour scheme the orbital and topopolis scenes are coloured for: their lines and sprites are drawn on the stage, which is dark or light, so each scheme has colours of its own that stand out from it. */
export type SceneScheme = "dark" | "light";

/**
 * The scene colours of a scheme, from `scene-style.json`.
 * @param scheme - The colour scheme.
 * @returns The orbital and topopolis colours, as red, green, blue and alpha bytes.
 */
export function sceneStyleOf(scheme: SceneScheme): (typeof sceneStyle)[SceneScheme] {
  return sceneStyle[scheme];
}

/** The orbits of the planets in astronomical units, which are the same in either scheme. */
export const PLANET_ORBITS_AU: readonly number[] = sceneStyle.planetOrbitsAu;
