/**
 * Page script, as text since the checks are compiled without the DOM's types: the colour helpers the contrast checks share, to be placed at the head of a script that runs in the page. Its functions are `rgba` (a CSS colour as four numbers, resolved by a canvas, so any colour syntax the browser reads works), `ratio` (the WCAG contrast of two colours), `behind` (the colour an element is drawn over: its ancestors' backgrounds blended down to the first opaque one, the page's canvas white where none is) and `drawn` (the colour a foreground is seen as on a background, by its alpha).
 */
export const CONTRAST_HELPERS = `
const probe = document.createElement("canvas");
probe.width = 1; probe.height = 1;
const probeContext = probe.getContext("2d", { willReadFrequently: true });
const rgba = (css) => {
  probeContext.clearRect(0, 0, 1, 1);
  probeContext.fillStyle = "#000";
  probeContext.fillStyle = css;
  probeContext.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probeContext.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
};
const channel = (value) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
const behind = (element) => {
  const layers = [];
  for (let holder = element; holder !== null; holder = holder.parentElement) {
    const colour = rgba(getComputedStyle(holder).backgroundColor);
    if (colour[3] > 0) { layers.push(colour); if (colour[3] === 1) break; }
  }
  return layers.reduceRight((under, layer) => [...over(layer, under), 1], [255, 255, 255, 1]);
};
const drawn = (foreground, background) => foreground[3] === 1 ? foreground : [...over(foreground, background), 1];
`;
