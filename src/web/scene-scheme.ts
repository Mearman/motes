import sceneStyle from "./scene-style.json" with { type: "json" };

/** A colour scheme the orbital and topopolis scenes are coloured for: their lines and sprites are drawn on the stage, which is dark or light, so each scheme has colours of its own that stand out from it. */
export type SceneScheme = "dark" | "light";

/** A colour as red, green, blue and alpha bytes. */
type Colour = number[];

/** The scene colours of a scheme. It is written out, not taken from the JSON file's type, so the package's declarations import no JSON: a strict NodeNext project refuses such an import without its attribute, which the compiler leaves out of a declaration. */
export interface SceneStyle {
  readonly orbital: {
    readonly colours: {
      readonly dock: Colour;
      readonly gapRing: Colour;
      readonly gasGiant: Colour;
      readonly minedGap: Colour;
      readonly orbitRing: Colour;
      readonly quinDead: Colour;
      readonly rocky: Colour;
      readonly sectorAlert: Colour;
      readonly sectorCalm: Colour;
      readonly signal: Colour;
      readonly star: Colour;
    };
    readonly strandColours: Colour[];
  };
  readonly topopolis: {
    readonly baffleDay: Colour;
    readonly baffleNight: Colour;
    readonly diaphragm: Colour;
    readonly riverNegative: Colour;
    readonly riverPositive: Colour;
    readonly stay: Colour;
  };
}

/**
 * The scene colours of a scheme, from `scene-style.json`.
 * @param scheme - The colour scheme.
 * @returns The orbital and topopolis colours, as red, green, blue and alpha bytes.
 */
export function sceneStyleOf(scheme: SceneScheme): SceneStyle {
  return sceneStyle[scheme];
}

/** The orbits of the planets in astronomical units, which are the same in either scheme. */
export const PLANET_ORBITS_AU: readonly number[] = sceneStyle.planetOrbitsAu;
