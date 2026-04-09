/// <reference types="@webgpu/types" />



import "./style.css";
import shaderCode from "./shader.wgsl?raw";
import { Camera } from "./camera";
import { mat4 } from "./math";
import type { Vec3 } from "./math";
import { gui, hexToRgb, initGUI, updateLightDisplay } from "./gui";
import { parseOBJ } from "./obj-loader";

if (!navigator.gpu) throw new Error("WebGPU not supported");
const canvas  = document.querySelector("#gfx-main") as HTMLCanvasElement;
if (!canvas) throw new Error("Canvas #gfx-main not found");
const adapter = await navigator.gpu.requestAdapter();
if (!adapter) throw new Error("No GPU adapter found");
const device  = await adapter.requestDevice();
const context = canvas.getContext("webgpu")!;
const format  = navigator.gpu.getPreferredCanvasFormat();

//Depth texture para z-buffer 
let depthTexture: GPUTexture | null = null;

function resize() {
  canvas.width  = Math.max(1, Math.floor(window.innerWidth  * devicePixelRatio));
  canvas.height = Math.max(1, Math.floor(window.innerHeight * devicePixelRatio));
  context.configure({ device, format, alphaMode: "premultiplied" });
  depthTexture?.destroy();
  depthTexture = device.createTexture({
    size: [canvas.width, canvas.height],
    format: "depth24plus",
    usage: GPUTextureUsage.RENDER_ATTACHMENT,
  });
}
resize();
window.addEventListener("resize", resize);

function generateCube(): Float32Array {
  const faces: Array<{ n: Vec3; verts: number[][] }> = [
    { n: [ 0,  0,  1], verts: [[-1,-1, 1,0,1],[1,-1, 1,1,1],[1, 1, 1,1,0],[-1,-1, 1,0,1],[1, 1, 1,1,0],[-1, 1, 1,0,0]] },
    { n: [ 0,  0, -1], verts: [[ 1,-1,-1,0,1],[-1,-1,-1,1,1],[-1, 1,-1,1,0],[1,-1,-1,0,1],[-1, 1,-1,1,0],[1, 1,-1,0,0]] },
    { n: [-1,  0,  0], verts: [[-1,-1,-1,0,1],[-1,-1, 1,1,1],[-1, 1, 1,1,0],[-1,-1,-1,0,1],[-1, 1, 1,1,0],[-1, 1,-1,0,0]] },
    { n: [ 1,  0,  0], verts: [[ 1,-1, 1,0,1],[ 1,-1,-1,1,1],[ 1, 1,-1,1,0],[1,-1, 1,0,1],[1, 1,-1,1,0],[1, 1, 1,0,0]] },
    { n: [ 0,  1,  0], verts: [[-1, 1, 1,0,1],[ 1, 1, 1,1,1],[ 1, 1,-1,1,0],[-1, 1, 1,0,1],[1, 1,-1,1,0],[-1, 1,-1,0,0]] },
    { n: [ 0, -1,  0], verts: [[-1,-1,-1,0,1],[ 1,-1,-1,1,1],[ 1,-1, 1,1,0],[-1,-1,-1,0,1],[1,-1, 1,1,0],[-1,-1, 1,0,0]] },
  ];
  const data: number[] = [];
  for (const face of faces)
    for (const v of face.verts)
      data.push(v[0], v[1], v[2], ...face.n, v[3], v[4]);
  return new Float32Array(data);
}

function generateSphere(stacks: number, slices: number): Float32Array {
  const positions: Vec3[]            = [];
  const normals:   Vec3[]            = [];
  const uvs:       [number,number][] = [];

  for (let i = 0; i <= stacks; i++) {
    const phi = (i / stacks) * Math.PI;
    const y = Math.cos(phi), r = Math.sin(phi);
    const v = i / stacks;

    for (let j = 0; j <= slices; j++) {
      const theta = (j / slices) * 2 * Math.PI;
      const x = r * Math.cos(theta), z = r * Math.sin(theta);
      const u = j / slices;

      positions.push([x, y, z]);
      normals.push([x, y, z]); 
      uvs.push([u, v]);
    }
  }

  //lista plana de triángulos
  const data: number[] = [];
  for (let i = 0; i < stacks; i++) {
    for (let j = 0; j < slices; j++) {
      const tl = i*(slices+1)+j, tr = tl+1;
      const bl = (i+1)*(slices+1)+j, br = bl+1;
      for (const idx of [tl,bl,tr, tr,bl,br]) {
        const p=positions[idx], n=normals[idx], uv=uvs[idx];
        data.push(p[0],p[1],p[2], n[0],n[1],n[2], uv[0],uv[1]);
      }
    }
  }
  return new Float32Array(data);
}


let activeShape: "cube" | "sphere" | "obj" = "cube";
let objOffset: Vec3 = [0, 0, 0]; //centrar el bounding box en el origen
let objScale:  number = 1.0; //escala uniforme para que el objeto quepa en el frustum

function buildVertexBuffer(data: Float32Array): { buf: GPUBuffer; count: number } {
  const buf = device.createBuffer({
    size:  data.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(buf, 0, data);
  return { buf, count: data.length / 8 };
}

let { buf: vertexBuffer, count: vertexCount } = buildVertexBuffer(generateCube());


function createWhiteTexture(): GPUTexture {
  const tex = device.createTexture({ size:[1,1], format:"rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({texture:tex}, new Uint8Array([255,255,255,255]), {bytesPerRow:4}, [1,1]);
  return tex;
}
let gpuTexture: GPUTexture = createWhiteTexture();

const texSampler = device.createSampler({
  magFilter:"linear", minFilter:"linear", mipmapFilter:"linear",
  addressModeU:"repeat", addressModeV:"clamp-to-edge",
});

async function loadTextureFromFile(file: File): Promise<GPUTexture> {
  const bmp = await createImageBitmap(file, { colorSpaceConversion:"none" });
  const tex = device.createTexture({ size:[bmp.width,bmp.height], format:"rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  device.queue.copyExternalImageToTexture({ source:bmp }, { texture:tex }, [bmp.width,bmp.height]);
  return tex;
}

const UNIFORM_SIZE = 288;
const uniformBuffer = device.createBuffer({
  size: UNIFORM_SIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
});
const uArrayBuf = new ArrayBuffer(UNIFORM_SIZE);
const uData = new Float32Array(uArrayBuf);
const uData32 = new Uint32Array(uArrayBuf);  


const shader = device.createShaderModule({ label:"Lighting Shader", code:shaderCode });

const bindGroupLayout = device.createBindGroupLayout({ entries:[
  { binding:0, visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT, buffer:{type:"uniform"} },
  { binding:1, visibility:GPUShaderStage.FRAGMENT, sampler:{type:"filtering"} },
  { binding:2, visibility:GPUShaderStage.FRAGMENT, texture:{sampleType:"float"} },
]});

const pipeline = device.createRenderPipeline({
  label: "Lighting Pipeline",
  layout: device.createPipelineLayout({ bindGroupLayouts:[bindGroupLayout] }),
  vertex: { module:shader, entryPoint:"vs_main", buffers:[{
    arrayStride: 8*4,  
    attributes:[
      { shaderLocation:0, offset:0,     format:"float32x3" }, 
      { shaderLocation:1, offset:3*4,   format:"float32x3" }, 
      { shaderLocation:2, offset:6*4,   format:"float32x2" }, 
    ],
  }]},
  fragment: { module:shader, entryPoint:"fs_main", targets:[{format}] },
  primitive: { topology:"triangle-list", cullMode:"back" },
  depthStencil: { format:"depth24plus", depthWriteEnabled:true, depthCompare:"less" },
});

function makeBindGroup(): GPUBindGroup {
  return device.createBindGroup({ layout:bindGroupLayout, entries:[
    { binding:0, resource:{ buffer:uniformBuffer } },
    { binding:1, resource:texSampler },
    { binding:2, resource:gpuTexture.createView() },
  ]});
}
let bindGroup = makeBindGroup();

function buildExtraGUI() {
  const panel = document.querySelector(".gui-panel") as HTMLElement;
  if (!panel) return;

  const shapeSection = panel.querySelector(".gui-section:nth-child(2)");
  if (shapeSection) {
    const objRow = document.createElement("div");
    objRow.style.marginTop = "8px";
    objRow.innerHTML = `
      <div class="gui-label" style="margin-bottom:4px;">Load OBJ Model</div>
      <input type="file" id="obj-file" accept=".obj"
             style="font-size:11px;color:#a0bce0;">
      <div id="obj-info" style="font-size:10px;color:#668;margin-top:4px;"></div>`;
    shapeSection.appendChild(objRow);
  }

  const sec = document.createElement("div");
  sec.className = "gui-section";
  sec.innerHTML = `
    <div class="gui-label">Render Mode</div>
    <div class="model-btns">
      <button class="extra-btn" data-id="4">Normals</button>
      <button class="extra-btn" data-id="5">Wireframe</button>
      <button class="extra-btn" data-id="6">Texture</button>
    </div>
    <div class="model-desc" id="extra-desc"></div>
    <div id="tex-upload-row" style="display:none;margin-top:8px;">
      <label style="font-size:11px;color:#8899bb;">Texture image</label><br>
      <input type="file" id="tex-file" accept="image/*"
             style="font-size:11px;color:#a0bce0;margin-top:4px;">
    </div>`;
  panel.appendChild(sec);

  const descs: Record<number,string> = {
    4: "Normal buffer: world-space normals as RGB (R=X G=Y B=Z).",
    5: "Wireframe: black edges on white fill. Hidden surfaces removed by z-buffer.",
    6: "Texture: spherical UV + Phong shading. Upload an image below.",
  };
  const extraDesc = document.getElementById("extra-desc")!;
  const texRow    = document.getElementById("tex-upload-row") as HTMLElement;

  document.querySelectorAll<HTMLButtonElement>(".extra-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.id);
      if (gui.modelId === id) {
        gui.modelId = 0;
        document.querySelectorAll(".extra-btn").forEach(b => b.classList.remove("active"));
        document.querySelectorAll<HTMLButtonElement>(".model-btn").forEach(b =>
          b.classList.toggle("active", Number(b.dataset.id) === 0));
        extraDesc.textContent = "";
        texRow.style.display  = "none";
      } else {
        gui.modelId = id;
        document.querySelectorAll(".model-btn,.extra-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        extraDesc.textContent = descs[id] ?? "";
        texRow.style.display  = id === 6 ? "block" : "none";
      }
    });
  });

  (document.getElementById("tex-file") as HTMLInputElement)
    .addEventListener("change", async e => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      gpuTexture.destroy();
      gpuTexture = await loadTextureFromFile(file);
      bindGroup  = makeBindGroup();  
    });

  (document.getElementById("obj-file") as HTMLInputElement)
    .addEventListener("change", async e => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      const text = await file.text();
      try {
        const mesh = parseOBJ(text);  

        objOffset = [
          -mesh.bbox.center[0],
          -mesh.bbox.center[1],
          -mesh.bbox.center[2],
        ];
        objScale = mesh.bbox.radius > 0 ? 1.0 / mesh.bbox.radius : 1.0;

        // Resetear arcball para ver el frente del modelo nuevo
        arcballX = 0;
        arcballY = 0;
        zoomDist = 3.5;

        vertexBuffer.destroy();
        ({ buf: vertexBuffer, count: vertexCount } = buildVertexBuffer(mesh.vertices));
        activeShape = "obj";

        document.querySelectorAll(".shape-btn").forEach(b => b.classList.remove("active"));

        const triCount = mesh.vertices.length / 8 / 3;
        const bb = mesh.bbox;
        document.getElementById("obj-info")!.textContent =
          `${triCount.toLocaleString()} triangles · ` +
          `bbox [${bb.min.map(v=>v.toFixed(2))}] → [${bb.max.map(v=>v.toFixed(2))}]`;

      } catch (err) {
        document.getElementById("obj-info")!.textContent = `Error: ${err}`;
      }
    });
}

initGUI(shape => {
  activeShape = shape;
  objOffset   = [0, 0, 0];
  objScale    = 1.0;
  vertexBuffer.destroy();
  const data = shape === "cube" ? generateCube() : generateSphere(64, 64);
  ({ buf: vertexBuffer, count: vertexCount } = buildVertexBuffer(data));
});
buildExtraGUI();


const camera = new Camera();
camera.position = [0, 0, 5];

const keys = new Set<string>();
window.addEventListener("keydown", e => keys.add(e.key));
window.addEventListener("keyup",   e => keys.delete(e.key));

let arcballX   = 0.0;  
let arcballY   = 0.0;  
let isDragging = false;
let lastMouse  = { x: 0, y: 0 };

let zoomDist   = 5.0;
const ZOOM_MIN = 1.5;   
const ZOOM_MAX = 20.0;  

canvas.addEventListener("mousedown", e => {
  isDragging = true;
  lastMouse  = { x: e.clientX, y: e.clientY };
  e.preventDefault();
});
canvas.addEventListener("mouseup",    () => { isDragging = false; });
canvas.addEventListener("mouseleave", () => { isDragging = false; });
canvas.addEventListener("mousemove",  e => {
  if (!isDragging) return;
  const dx = e.clientX - lastMouse.x;
  const dy = e.clientY - lastMouse.y;
  lastMouse = { x: e.clientX, y: e.clientY };
  arcballY += dx * 0.005; 
  arcballX += dy * 0.005;
  // Clamp de pitch para evitar que el objeto se voltee
  arcballX = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, arcballX));
});

canvas.addEventListener("wheel", e => {
  e.preventDefault();
  zoomDist += e.deltaY * 0.01;
  zoomDist  = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoomDist));
}, { passive: false });

let lastTouch: { x: number; y: number } | null = null;
let lastPinchDist = 0;
canvas.addEventListener("touchstart", e => {
  if (e.touches.length === 1) lastTouch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  else if (e.touches.length === 2) lastPinchDist = Math.hypot(
    e.touches[0].clientX - e.touches[1].clientX,
    e.touches[0].clientY - e.touches[1].clientY);
  e.preventDefault();
}, { passive: false });
canvas.addEventListener("touchmove", e => {
  if (e.touches.length === 1 && lastTouch) {
    const dx = e.touches[0].clientX - lastTouch.x;
    const dy = e.touches[0].clientY - lastTouch.y;
    lastTouch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    arcballY += dx * 0.005;
    arcballX += dy * 0.005;
    arcballX = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, arcballX));
  } else if (e.touches.length === 2) {
    const dist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY);
    zoomDist -= (dist - lastPinchDist) * 0.02;
    zoomDist  = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoomDist));
    lastPinchDist = dist;
  }
  e.preventDefault();
}, { passive: false });
canvas.addEventListener("touchend", () => { lastTouch = null; });


let lastTime    = performance.now();
const startTime = performance.now();

function frame(now: number) {
  const dt = Math.min(0.033, (now - lastTime) / 1000); 
  lastTime = now;
  const t  = (now - startTime) / 1000;  

  camera.update(keys, dt);
  if (keys.size === 0) {
    camera.position = [0, 0, zoomDist];
    camera.yaw   = -Math.PI / 2;
    camera.pitch = 0;
  }

  const aspect = canvas.width / canvas.height;
  const proj   = mat4.perspective((60 * Math.PI) / 180, aspect, 0.1, 100);
  const view   = camera.getViewMatrix();

  const rotY = mat4.rotationY(arcballY);
  const rotX = mat4.rotationX(arcballX);
  let model  = mat4.multiply(rotY, rotX);


  if (activeShape === "obj") {
    const scaleMat = mat4.scaling(objScale, objScale, objScale);
    const transMat = mat4.translation(objOffset[0], objOffset[1], objOffset[2]);
    model = mat4.multiply(model, mat4.multiply(scaleMat, transMat));
  }

  const normM = mat4.normalMatrix(model);
  const mvp   = mat4.multiply(mat4.multiply(proj, view), model);

  let lx = gui.lightX, ly = gui.lightY, lz = gui.lightZ;
  if (gui.autoRotLight) {
    lx = Math.cos(t * 0.8) * 4.5;
    lz = Math.sin(t * 0.8) * 4.5;
    updateLightDisplay(lx, lz);
  }

  const [or, og, ob] = hexToRgb(gui.objectColor);
  const [lr, lg, lb] = hexToRgb(gui.lightColor);

  uData.set(mvp,   0);   // MVP matrix
  uData.set(model, 16);  // Model matrix
  uData.set(normM, 32);  // Normal matrix
  uData[48] = lx;           uData[49] = ly;          uData[50] = lz;  uData[51] = 0;
  uData[52] = lr;           uData[53] = lg;           uData[54] = lb;  uData[55] = 0;
  uData[56] = gui.ambient;  uData[57] = gui.diffuse;  uData[58] = gui.specular; uData[59] = gui.shininess;
  uData[60] = camera.position[0]; uData[61] = camera.position[1]; uData[62] = camera.position[2];
  uData32[63] = gui.modelId; // u32: modo de shading activo
  uData[64] = or; uData[65] = og; uData[66] = ob;
  uData[67] = t;
  device.queue.writeBuffer(uniformBuffer, 0, uArrayBuf);


  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [{
      view: context.getCurrentTexture().createView(),
      clearValue: { r: 0.08, g: 0.08, b: 0.12, a: 1 },  
      loadOp: "clear", storeOp: "store",
    }],
    depthStencilAttachment: {
      view: depthTexture!.createView(),
      depthClearValue: 1,         
      depthLoadOp: "clear", depthStoreOp: "store",
    },
  });

  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindGroup);
  pass.setVertexBuffer(0, vertexBuffer);
  pass.draw(vertexCount);
  pass.end();

  device.queue.submit([encoder.finish()]);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
