// Turns the opening picture: Earth spins east, and the clouds drift and change.
// Same camera and light as design/night.mjs, so the picture underneath fits exactly.
// 1. The picture. 2. The moving Earth with small maps, once the page has loaded.
// 3. Maps twice as sharp. 4. NASA's finest city lights over Europe. The maps come from design/earth.mjs.
// Without WebGL 2, with reduced motion or with data saving, the picture simply stays.
(() => {
  const opening = document.getElementById("opening");
  const view = opening?.querySelector(".view");
  if (!view || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  // Anything that moves by itself needs a way to stop it.
  let paused = false;
  let wake = () => {};
  const button = document.createElement("button");
  button.type = "button";
  button.className = "motion";
  const label = () => button.setAttribute("aria-label", paused ? "Play the animation" : "Pause the animation");
  button.addEventListener("click", () => {
    paused = !paused;
    opening.classList.toggle("is-paused", paused);
    label();
    wake();
  });
  label();
  opening.append(button);

  if (navigator.connection?.saveData) return;
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });

  async function start() {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      depth: false,
      failIfMajorPerformanceCaveat: true,
      powerPreference: "low-power",
    });
    if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 8192) return;

    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, corners], [gl.FRAGMENT_SHADER, globe]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    const at = Object.fromEntries(["crop", "size", "turn", "time", "sharp", "west", "near"].map((name) => [name, gl.getUniformLocation(program, name)]));

    const finest = gl.getExtension("EXT_texture_filter_anisotropic");
    let units = 0;
    const map = (name, width, height) => {
      const unit = units++;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texStorage2D(gl.TEXTURE_2D, 8, gl.R8, width, height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (finest && /lights|europe/.test(name)) gl.texParameteri(gl.TEXTURE_2D, finest.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      gl.uniform1i(gl.getUniformLocation(program, name.replace("-", "_")), unit);
      return (x, image) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, 0, gl.RED, gl.UNSIGNED_BYTE, image);
        gl.generateMipmap(gl.TEXTURE_2D);
        image.close();
      };
    };
    const plain = { colorSpaceConversion: "none", premultiplyAlpha: "none" };
    const picture = async (name) => {
      const answer = await fetch(`/assets/${name}.webp`);
      if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
      return createImageBitmap(await answer.blob(), plain);
    };

    // Earth is cut into eight strips of 45 degrees, counted eastward from the date line. New ones are fetched as
    // they come into view in the west, and the count goes below zero once Earth has turned far enough.
    const strips = (name, size, around) => {
      const put = [["lights", 2, 2], ["land", 1, 1], ["clouds", 1, 1]].map(([part, width, height]) =>
        map(name + part, size * width * around, size * height * 1.5));
      const asked = new Map();
      return (index) => {
        if (!asked.has(index)) asked.set(index, (async () => {
          const image = await picture(`${name || "earth-"}${((index % 8) + 8) % 8}`);
          const high = size * 1.5;
          const parts = await Promise.all([[0, 0, size * 2, high * 2], [0, high * 2, size, high], [size, high * 2, size, high]]
            .map((part) => createImageBitmap(image, ...part, plain)));
          image.close();
          const slot = ((index % around) + around) % around;
          for (const [i, part] of parts.entries()) {
            await new Promise(requestAnimationFrame);
            put[i](slot * part.width, part);
          }
        })().catch((error) => {
          setTimeout(() => asked.delete(index), 5000); // then try again
          throw error;
        }));
        return asked.get(index);
      };
    };
    // The westernmost strip in sight. A phone shows less of the west, so it starts with one strip less.
    const west = (turn) => Math.floor(((view.offsetHeight > view.offsetWidth ? 136 : 119.5) - turn) / 45);
    const inView = (turn) => [3, 2, 1, 0].map((i) => west(turn) + i).filter((index) => index < 5);

    for (const name of ["sharp-lights", "sharp-land", "sharp-clouds", "europe"]) gl.uniform1i(gl.getUniformLocation(program, name.replace("-", "_")), 0);
    const basic = strips("", 512, 8);
    try {
      await Promise.all(inView(0).map(basic));
    } catch {
      return;
    }

    // Better maps, one after the other, and only once the Earth has been turning in sight for a moment.
    const shown = { sharp: 0, near: 0 }, wanted = { sharp: 0, near: 0 };
    let sharp, edge = 5;
    const improve = async () => {
      if (/2g|3g/.test(navigator.connection?.effectiveType)) return;
      const load = strips("sharp-", 1024, 4);
      const first = inView(turned());
      await Promise.all(first.map(load));
      edge = Math.min(...first);
      wanted.sharp = 1;
      // From here on, strips are fetched one by one, never skipping any: each takes the place of the one half a turn east.
      sharp = (index) => {
        const next = edge - 1;
        if (index <= next) load(next).then(() => { edge = Math.min(edge, next); }, () => {});
      };
      const europe = map("europe", 4096, 2514);
      europe(0, await picture("europe"));
      wanted.near = 1;
    };

    let detail = 1;
    const size = () => {
      const { offsetWidth: width, offsetHeight: height } = view;
      if (!width) return;
      const scale = detail * Math.min(devicePixelRatio, 2, Math.sqrt(4.5e6 / (width * height)));
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(at.size, canvas.width, canvas.height);
      // The same crops of the picture as in design/picture.mjs.
      if (height > width) gl.uniform4f(at.crop, 1664, 0, 2304, 3840);
      else gl.uniform4f(at.crop, 0, 1280, 4096, 2560);
    };

    let frame = 0, last = 0, time = 0, visible = true, improving = false;
    let pace = .033; // seconds from picture to picture, on average
    const turned = () => .12 * (time - 2 * (1 - Math.exp(-time / 2))); // degrees, with a gentle start
    const draw = (now) => {
      frame = 0;
      const fading = shown.sharp < wanted.sharp || shown.near < wanted.near;
      if ((paused && !fading) || !visible || gl.isContextLost()) {
        last = 0;
        return;
      }
      frame = requestAnimationFrame(draw);
      if (last && now - last < 30) return; // 30 pictures a second are plenty at this speed
      const step = last ? Math.min(.1, (now - last) / 1000) : 0;
      last = now;
      if (!paused) time += step;
      // Slow graphics get a little less detail instead of a jerky page.
      pace += ((step || pace) - pace) * .03;
      if (pace > .05 && detail > .5) {
        detail -= .2;
        pace = .033;
        size();
      }
      const turn = turned();
      basic(west(turn)).catch(() => {});
      sharp?.(west(turn));
      if (time > 2 && !improving) {
        improving = true;
        improve().catch(() => {}).then(() => wake());
      }
      for (const name of ["sharp", "near"]) {
        if (shown[name] < wanted[name]) shown[name] = Math.min(1, shown[name] + step / 3);
        gl.uniform1f(at[name], shown[name] ** 2 * (3 - 2 * shown[name]));
      }
      gl.uniform1f(at.turn, turn);
      gl.uniform1f(at.time, time % 5400);
      gl.uniform1f(at.west, edge / 8);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    wake = () => { if (!frame) frame = requestAnimationFrame(draw); };

    size();
    new ResizeObserver(() => { size(); wake(); }).observe(view);
    new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); }).observe(view);
    canvas.addEventListener("webglcontextlost", () => canvas.remove());
    view.querySelector("picture").after(canvas);
    wake();
    requestAnimationFrame(() => requestAnimationFrame(() => canvas.classList.add("is-ready")));
  }

  const corners = `#version 300 es
    void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0, 1); }`;

  const globe = `#version 300 es
    precision highp float;
    uniform sampler2D lights, land, clouds, sharp_lights, sharp_land, sharp_clouds, europe;
    uniform vec4 crop;
    uniform vec2 size;
    uniform float turn, time, sharp, west, near;
    out vec4 color;
    const float PI = 3.14159265, K = .4, SIDE = .9165151, LAT = .1134464, LON = 21. / 360., ROLL = -.1047198;

    // The sharp maps hold half of Earth at a time, so they repeat twice as often.
    float better(float x) { return sharp * smoothstep(west, west + .003, x); }
    // Reads only the maps that show. dx and dy say how fine the map has to be here.
    float read(sampler2D basic, sampler2D fine, vec2 uv, vec2 dx, vec2 dy) {
      const vec2 twice = vec2(2, 1);
      float w = better(uv.x);
      float a = w < 1. ? textureGrad(basic, uv, dx, dy).r : 0.;
      return w > 0. ? mix(a, textureGrad(fine, uv * twice, dx * twice, dy * twice).r, w) : a;
    }
    // How thick the clouds are, and how bright they look.
    vec2 cloud(vec2 uv, vec2 dx, vec2 dy) {
      float c = read(clouds, sharp_clouds, uv, dx, dy);
      return vec2(c, c * (.75 + c - read(clouds, sharp_clouds, uv + vec2(.00021, .000373), dx, dy)));
    }

    void main() {
      float zoom = crop.z / size.x;
      vec2 at = crop.xy + vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) * zoom - .5;
      vec2 d = vec2(at.x * .390625 - 1510., 2145. - (at.y - 1280.) * .390625) / 1850.;
      float rr = dot(d, d);

      float bend = (1. - SIDE) * rr, scale = 2. / (1. + SIDE + bend);
      float ahead = 1. - bend * scale, inc = sqrt(max(0., 1. - rr * scale * scale));
      vec2 side = mat2(cos(ROLL), sin(ROLL), -sin(ROLL), cos(ROLL)) * d * scale * (ahead - K * inc);
      float up = inc * ahead + K * rr * scale * scale;
      float latitude = asin(clamp(side.y * cos(LAT) + up * sin(LAT), -1., 1.));
      vec2 uv = vec2(.5 + LON - turn / 360. + atan(side.x, up * cos(LAT) - side.y * sin(LAT)) / (2. * PI),
        ((.5 - latitude / PI) * 4096. - 352.) / 1536.);
      vec2 dx = dFdx(uv), dy = dFdy(uv);
      color = vec4(0);
      if (rr > 1.) return; // the sky is in the picture underneath

      // Westerlies carry the clouds east, trade winds carry them west. Two skies take turns, so they never stretch.
      float wind = sin(PI * 1.5 * min(1., abs(latitude) * 180. / PI / 75.) - PI / 2.) * 13.5 / 360.;
      float one = fract(time / 90. + .5), two = fract(time / 90.);
      vec2 sky = mix(cloud(uv - vec2(wind * (two - .5) + 12. / 360., 0), dx, dy), cloud(uv - vec2(wind * (one - .5), 0), dx, dy), 1. - abs(2. * one - 1.));

      // Europe: 12 west to 32 east, 62 to 35 north
      vec2 near_uv = vec2(fract(uv.x - 168. / 360.) * 360. / 44., (62. - latitude * 180. / PI) / 27.);
      vec2 inside = smoothstep(0., .03, near_uv) * smoothstep(0., .03, 1. - near_uv);
      vec2 finer = vec2(360. / 44., 1536. / 4096. * 180. / 27.);
      float closer = near * inside.x * inside.y;
      float lamps = closer < 1. ? read(lights, sharp_lights, uv, dx, dy) : 0.;
      if (closer > 0.) lamps = mix(lamps, textureGrad(europe, near_uv, dx * finer, dy * finer).r, closer);

      vec2 texels = vec2(8192, 1536);
      float level = .5 * log2(max(dot(dx * texels, dx * texels), dot(dy * texels, dy * texels)));
      float dots = max(0., lamps - .019), towns = max(0., textureLod(lights, uv, max(1., level)).r - .015);
      float halo = max(0., textureLod(lights, uv, max(3., level)).r - .012), haze = max(0., textureLod(lights, uv, 5.).r - .013);

      float shine = (1. - .46 * sky.x) * smoothstep(0., 1., inc * 9.);
      float bright = shine * 1.81 * pow(max(0., 1.65 * dots - .65 * towns), .83);
      float gold = shine * (.71 * towns + 2.36 * halo + 1.1 * haze);
      float relief = max(0., sky.y + read(land, sharp_land, uv, dx, dy) * .74);
      float day = .19 + .8 * smoothstep(0., 1., (d.x + .88) / .94);
      float air = exp(-inc * 5.8) * day, rim = exp(-inc * 22.) * day, mist = exp(-inc * 1.7) * day;
      vec3 c = vec3(2, 7, 16) + relief * vec3(27, 49, 83) + mist * vec3(14, 30, 63) + air * vec3(22, 110, 207)
        + rim * vec3(178, 144, 125) + bright * vec3(262, 178, 74) + gold * vec3(255, 104, 18) + vec3(0, 0, 132. * dots * dots);
      c += fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 1.6 - .8;

      float shown = clamp((1. - sqrt(rr)) * 1850. / (.390625 * zoom), 0., 1.);
      color = vec4(clamp(c / 255., 0., 1.) * shown, shown);
    }`;
})();
