// Cuts the singer out of a battle photo, as a sticker with a coloured outline. Runs on this
// device with Google's MediaPipe selfie model (public/cutout), so photos aren't uploaded.
const CACHE = "tono-cutout-v1";
const at = (f) => new URL("cutout/" + f, document.baseURI).href;

// the engine is about 4 MB: keep it on the phone after the first time
async function file(name) {
  const url = at(name);
  const c = window.caches ? await caches.open(CACHE).catch(() => null) : null;
  const hit = c && (await c.match(url));
  if (hit) return hit.arrayBuffer();
  const r = await fetch(url);
  if (!r.ok) throw new Error("missing " + name);
  if (c) c.put(url, r.clone()).catch(() => {});
  return r.arrayBuffer();
}
async function unzip(buf) {
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf; // the server already unpacked it
  const s = new Blob([buf])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Response(s).arrayBuffer();
}

let cutter = null;
function load() {
  if (!cutter)
    cutter = (async () => {
      const [{ ImageSegmenter }, zipped, model] = await Promise.all([
        import("@mediapipe/tasks-vision"),
        file("vision.wasm.gz"),
        file("selfie.tflite"),
      ]);
      const wasm = URL.createObjectURL(
        new Blob([await unzip(zipped)], { type: "application/wasm" }),
      );
      try {
        return await ImageSegmenter.createFromOptions(
          {
            wasmLoaderPath: at("vision_wasm_internal.js"),
            wasmBinaryPath: wasm,
          },
          {
            baseOptions: {
              modelAssetBuffer: new Uint8Array(model),
              delegate: "CPU",
            },
            runningMode: "IMAGE",
            outputConfidenceMasks: true,
            outputCategoryMask: false,
          },
        );
      } finally {
        URL.revokeObjectURL(wasm);
      }
    })().catch((e) => {
      cutter = null; // try again next time
      throw e;
    });
  return cutter;
}

// the separate areas of a small on/off picture -> { id: per pixel, sizes: [pixels] }
function areas(on, w, h) {
  const id = new Int32Array(w * h).fill(-1),
    sizes = [],
    stack = [];
  for (let s = 0; s < on.length; s++) {
    if (!on[s] || id[s] >= 0) continue;
    const n = sizes.length;
    let size = 0;
    id[s] = n;
    stack.push(s);
    while (stack.length) {
      const p = stack.pop(),
        x = p % w;
      size++;
      const go = (q) => {
        if (on[q] && id[q] < 0) {
          id[q] = n;
          stack.push(q);
        }
      };
      if (x > 0) go(p - 1);
      if (x < w - 1) go(p + 1);
      if (p >= w) go(p - w);
      if (p < w * (h - 1)) go(p + w);
    }
    sizes.push(size);
  }
  return { id, sizes };
}

// how many "not sure" pixels are allowed, compared with the person's size. Lower is stricter:
// more photos end up framed. Clean cutouts measure about 0.03 to 0.21.
const FUZZY_MAX = 0.23;
const DARK = 38; // average brightness (0-255) below this is too dark to be a sticker

const N = 128; // the checks run on a picture this wide

// How good is this cutout? mask: 0-1 per pixel ("how sure is it that this is the person").
// -> { grade: "good" | "ok" | "bad", score, keep: which small pixels belong to the person, w, h }
// It can't see a mistake the model is sure about, like a chair it took for a person.
export function checkMask(mask, mw, mh) {
  const w = N,
    h = Math.max(1, Math.round((N * mh) / mw));
  const small = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      small[y * w + x] =
        mask[
          Math.min(mh - 1, Math.floor(((y + 0.5) * mh) / h)) * mw +
            Math.min(mw - 1, Math.floor(((x + 0.5) * mw) / w))
        ];
  const { id, sizes } = areas(
    small.map((v) => (v > 0.5 ? 1 : 0)),
    w,
    h,
  );
  const total = sizes.reduce((a, b) => a + b, 0),
    big = Math.max(0, ...sizes);
  // the person, plus any piece that's big enough to be a raised hand or a second singer
  const keep = new Uint8Array(w * h);
  let kept = 0,
    unsure = 0,
    top = 0,
    bottom = 0;
  for (let i = 0; i < keep.length; i++) {
    if (small[i] > 0.15 && small[i] < 0.85) unsure++;
    if (id[i] < 0 || sizes[id[i]] < big * 0.12) continue;
    keep[i] = 1;
    kept++;
    if (i < w) top++;
    if (i >= w * (h - 1)) bottom++;
  }
  // small gaps inside the person are mistakes, not background
  const gaps = areas(
    keep.map((v) => (v ? 0 : 1)),
    w,
    h,
  );
  for (let i = 0; i < keep.length; i++)
    if (gaps.id[i] >= 0 && gaps.sizes[gaps.id[i]] < kept * 0.02) keep[i] = 2;
  const cover = kept / (w * h),
    fuzzy = kept ? unsure / kept : 1,
    bits = total ? 1 - big / total : 1,
    headCut = top / w; // how much of the top edge is person: a cut-off head
  let grade = "ok";
  if (cover < 0.05 || cover > 0.88 || fuzzy > FUZZY_MAX || bits > 0.35)
    grade = "bad";
  else if (
    cover > 0.1 &&
    cover < 0.72 &&
    fuzzy < 0.12 &&
    bits < 0.08 &&
    headCut < 0.06 &&
    bottom / w > 0.1
  )
    grade = "good";
  const score =
    1 -
    fuzzy -
    bits -
    headCut * 2 -
    Math.abs(cover - 0.4) * 0.4 -
    (bottom ? 0 : 0.1);
  return { grade, score, keep, w, h, cover, fuzzy, bits, headCut };
}

const canvas = (w, h) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};

// photo: Blob → { grade, score, blob, w, h } (blob is null when the cutout is bad)
export async function cutOut(photo, color) {
  const seg = await load();
  const img = await createImageBitmap(photo);
  const W = img.width,
    H = img.height;
  const src = canvas(W, H);
  src.getContext("2d").drawImage(img, 0, 0);
  img.close();
  const res = seg.segment(src);
  const m = res.confidenceMasks[0];
  const mask = m.getAsFloat32Array().slice(),
    mw = m.width,
    mh = m.height;
  res.close();
  const chk = checkMask(mask, mw, mh);
  const { cover, fuzzy, bits, headCut } = chk;
  const out = {
    grade: chk.grade,
    score: chk.score,
    blob: null,
    cover,
    fuzzy,
    bits,
    headCut,
    cropped: headCut > 0.1,
  };
  if (chk.grade === "bad") return out;

  // see-through picture of just the person, with a slightly soft edge
  const cut = canvas(mw, mh),
    cg = cut.getContext("2d");
  const px = cg.createImageData(mw, mh);
  let x0 = mw,
    x1 = 0,
    y0 = mh,
    y1 = 0;
  for (let y = 0; y < mh; y++) {
    const ky = Math.min(chk.h - 1, Math.floor((y * chk.h) / mh));
    for (let x = 0; x < mw; x++) {
      const kx = Math.min(chk.w - 1, Math.floor((x * chk.w) / mw));
      const i = y * mw + x;
      // a kept spot or one right beside it (the check is coarser than the edge)
      let k = 0,
        inside = true;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const qx = kx + dx,
            qy = ky + dy;
          if (qx < 0 || qy < 0 || qx >= chk.w || qy >= chk.h) continue;
          const on = chk.keep[qy * chk.w + qx];
          if (on) k = 1;
          else inside = false;
        }
      // well inside the person is always solid; only the edge is soft
      const a =
        k && inside ? 1 : k * Math.max(0, Math.min(1, (mask[i] - 0.4) / 0.3));
      if (!a) continue;
      px.data[4 * i + 3] = a * 255;
      if (a > 0.5) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  cg.putImageData(px, 0, 0);
  const sx = W / mw,
    sy = H / mh;
  const person = canvas(W, H),
    pg = person.getContext("2d");
  pg.imageSmoothingQuality = "high";
  pg.drawImage(cut, 0, 0, W, H);
  // the same shape in one colour, for the outline
  const shape = canvas(W, H),
    sg = shape.getContext("2d");
  sg.drawImage(person, 0, 0);
  sg.globalCompositeOperation = "source-in";
  sg.fillStyle = color;
  sg.fillRect(0, 0, W, H);
  pg.globalCompositeOperation = "source-in";
  pg.drawImage(src, 0, 0);

  // too dark to make out
  const tiny = canvas(48, 48),
    tg = tiny.getContext("2d");
  tg.drawImage(person, 0, 0, 48, 48);
  const td = tg.getImageData(0, 0, 48, 48).data;
  let light = 0,
    n = 0;
  for (let i = 0; i < td.length; i += 4) {
    if (td[i + 3] < 200) continue;
    light += 0.3 * td[i] + 0.59 * td[i + 1] + 0.11 * td[i + 2];
    n++;
  }
  out.light = n ? light / n : 0;
  if (out.light < DARK) return { ...out, grade: "bad" };
  if (out.light < 70) out.score -= 0.2;

  const bx = x0 * sx,
    by = y0 * sy,
    bw = (x1 - x0 + 1) * sx,
    bh = (y1 - y0 + 1) * sy;
  const line = Math.max(4, Math.round(Math.max(bw, bh) * 0.016)),
    pad = line + 2;
  // flat at the bottom when the photo cuts them off there, so they can stand on an edge
  const flat = y1 >= mh - 3;
  const o = canvas(
      Math.round(bw + pad * 2),
      Math.round(bh + pad + (flat ? 0 : pad)),
    ),
    og = o.getContext("2d");
  for (let k = 0; k < 24; k++) {
    const t = (k / 24) * Math.PI * 2;
    og.drawImage(
      shape,
      pad - bx + Math.cos(t) * line,
      pad - by + Math.sin(t) * line,
    );
  }
  og.drawImage(person, pad - bx, pad - by);
  // WebP is far smaller; phones that can't make it give a PNG instead
  out.blob = await new Promise((r) => o.toBlob(r, "image/webp", 0.88));
  out.w = o.width;
  out.h = o.height;
  if (!out.blob) out.grade = "bad";
  return out;
}
