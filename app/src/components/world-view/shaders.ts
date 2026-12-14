export const CUBE_VERTEX = `#version 300 es
layout(location = 0) in vec3 aCorner;
layout(location = 1) in float aShade;
layout(location = 2) in vec3 aOffset;
layout(location = 3) in vec4 aColour;
uniform mat4 uViewProjection;
uniform vec3 uCorner;
uniform float uUnit;
uniform float uGap;
uniform vec3 uEye;
out vec4 vColour;
out float vDistance;
out vec3 vCorner;
void main() {
  vCorner = aCorner;
  vec3 local = (aCorner - 0.5) * uGap + 0.5;
  vec3 world = uCorner + (aOffset + local) * uUnit;
  gl_Position = uViewProjection * vec4(world, 1.0);
  vColour = vec4(aColour.rgb * aShade, aColour.a);
  vDistance = distance(world, uEye);
}`;

export const CUBE_FRAGMENT = `#version 300 es
precision highp float;
in vec4 vColour;
in float vDistance;
in vec3 vCorner;
uniform vec3 uBackground;
uniform vec3 uFog;
out vec4 outColour;
void main() {
  // On a face one coordinate is fixed at 0 or 1, so the middle of the three distances to a face's sides is the distance to the nearest edge.
  vec3 side = min(vCorner, 1.0 - vCorner);
  float edge = side.x + side.y + side.z - max(side.x, max(side.y, side.z)) - min(side.x, min(side.y, side.z));
  float outline = 1.0 - 0.38 * (1.0 - smoothstep(0.04, 0.09, edge));
  float fog = clamp((vDistance - uFog.x) / (uFog.y - uFog.x), 0.0, 1.0) * uFog.z;
  vec3 colour = mix(vColour.rgb * outline, uBackground, fog);
  outColour = vec4(colour * vColour.a, vColour.a);
}`;

export const GLOBE_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in float aCell;
layout(location = 2) in float aRim;
uniform mat4 uViewProjection;
uniform sampler2D uColours;
uniform int uWidth;
out vec4 vColour;
out float vRim;
void main() {
  int cell = int(aCell + 0.5);
  vColour = texelFetch(uColours, ivec2(cell % uWidth, cell / uWidth), 0);
  vRim = aRim;
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
}`;

export const GLOBE_FRAGMENT = `#version 300 es
precision highp float;
in vec4 vColour;
in float vRim;
uniform float uOutline;
out vec4 outColour;
void main() {
  float edge = smoothstep(0.86, 1.0, vRim) * uOutline;
  vec3 colour = vColour.a > 0.0 ? vColour.rgb : vec3(0.5);
  outColour = vec4(colour * (1.0 - edge), 1.0);
}`;

export const LINE_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec4 aColour;
uniform mat4 uViewProjection;
out vec4 vColour;
void main() {
  vColour = aColour;
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
}`;

export const LINE_FRAGMENT = `#version 300 es
precision highp float;
in vec4 vColour;
out vec4 outColour;
void main() {
  outColour = vec4(vColour.rgb * vColour.a, vColour.a);
}`;

export const POINT_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec4 aColour;
layout(location = 2) in float aSize;
uniform mat4 uViewProjection;
uniform float uPointPixels;
out vec4 vColour;
void main() {
  vColour = aColour;
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
  gl_PointSize = uPointPixels * (0.7 + 0.6 * aSize);
}`;

export const POINT_FRAGMENT = `#version 300 es
precision highp float;
in vec4 vColour;
uniform vec3 uOutline;
out vec4 outColour;
void main() {
  float radius = length(gl_PointCoord - vec2(0.5)) * 2.0;
  if (radius > 1.0) {
    discard;
  }
  vec3 colour = radius > 0.72 ? uOutline : vColour.rgb;
  outColour = vec4(colour, 1.0);
}`;

/** A linked WebGL2 program and cached uniform locations. */
export interface Shader {
  readonly program: WebGLProgram;
  readonly uniforms: Map<string, WebGLUniformLocation>;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (shader === null) {
    throw new Error("WebGL could not create a shader");
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    throw new Error(`a shader did not compile: ${gl.getShaderInfoLog(shader) ?? ""}`);
  }

  return shader;
}

/**
 * Compiles and links a WebGL2 vertex and fragment shader pair.
 * @param gl - WebGL2 context.
 * @param vertex - Vertex shader GLSL source.
 * @param fragment - Fragment shader GLSL source.
 * @returns Compiled shader wrapper.
 */
export function program(gl: WebGL2RenderingContext, vertex: string, fragment: string): Shader {
  const linked = gl.createProgram();
  gl.attachShader(linked, compile(gl, gl.VERTEX_SHADER, vertex));
  gl.attachShader(linked, compile(gl, gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(linked);
  if (gl.getProgramParameter(linked, gl.LINK_STATUS) !== true) {
    throw new Error(`a program did not link: ${gl.getProgramInfoLog(linked) ?? ""}`);
  }

  return { program: linked, uniforms: new Map() };
}

/**
 * Looks up and caches a uniform location in a linked program.
 * @param gl - WebGL2 context.
 * @param shader - Linked program wrapper.
 * @param name - Uniform identifier.
 * @returns Location object.
 */
export function uniform(
  gl: WebGL2RenderingContext,
  shader: Shader,
  name: string,
): WebGLUniformLocation {
  const known = shader.uniforms.get(name);
  if (known !== undefined) {
    return known;
  }
  const location = gl.getUniformLocation(shader.program, name);
  if (location === null) {
    throw new Error(`the program has no uniform ${name}`);
  }
  shader.uniforms.set(name, location);

  return location;
}
