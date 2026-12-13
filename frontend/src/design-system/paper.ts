import shader from './field-page.glsl?raw'
// Render a reusable noise tile once, never one WebGL context per card.
export function paper() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 384
  const gl = canvas.getContext('webgl', { antialias: false })
  if (!gl) return
  try {
    const program = gl.createProgram()!
    for (const [type, source] of [
      [gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'],
      [gl.FRAGMENT_SHADER, shader],
    ] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source)
      gl.compileShader(s)
      gl.attachShader(program, s)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const a = gl.getAttribLocation(program, 'p')
    gl.enableVertexAttribArray(a)
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)
    gl.uniform3f(gl.getUniformLocation(program, 'u_color'), 0.5, 0.5, 0.5)
    for (const [key, v] of Object.entries({ u_fibres: 0.11, u_mottle: 0.1, u_scale: 1.2 }))
      gl.uniform1f(gl.getUniformLocation(program, key), v)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    document.documentElement.style.setProperty('--grain', 'url(' + canvas.toDataURL() + ')')
  } finally {
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
