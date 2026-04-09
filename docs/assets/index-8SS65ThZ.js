(function(){const t=document.createElement("link").relList;if(t&&t.supports&&t.supports("modulepreload"))return;for(const i of document.querySelectorAll('link[rel="modulepreload"]'))n(i);new MutationObserver(i=>{for(const a of i)if(a.type==="childList")for(const r of a.addedNodes)r.tagName==="LINK"&&r.rel==="modulepreload"&&n(r)}).observe(document,{childList:!0,subtree:!0});function o(i){const a={};return i.integrity&&(a.integrity=i.integrity),i.referrerPolicy&&(a.referrerPolicy=i.referrerPolicy),i.crossOrigin==="use-credentials"?a.credentials="include":i.crossOrigin==="anonymous"?a.credentials="omit":a.credentials="same-origin",a}function n(i){if(i.ep)return;i.ep=!0;const a=o(i);fetch(i.href,a)}})();const be=`
struct Uniforms {
  mvp        : mat4x4<f32>,  // Model-View-Projection: transforma vértices a clip space
  model      : mat4x4<f32>,  // Model matrix: objeto → espacio de mundo
  normalMat  : mat4x4<f32>,  // transpose(inverse(model)): transforma normales correctamente bajo escala

  lightPos   : vec3<f32>,    // Posición de la luz en espacio de mundo
  _p0        : f32,          // padding (alineación GPU de 16 bytes)

  lightColor : vec3<f32>,    // Color RGB de la luz
  _p1        : f32,

  ambient    : f32,          // Ka — coeficiente de luz ambiental
  diffuse    : f32,          // Kd — coeficiente de luz difusa
  specular   : f32,          // Ks — coeficiente especular
  shininess  : f32,          // n  — exponente especular (qué tan concentrado es el brillo)

  camPos     : vec3<f32>,    // Posición de la cámara en espacio de mundo
  model_id   : u32,          // Modo de renderizado activo

  objectColor : vec3<f32>,   // Color base del objeto (del color picker del GUI)
  time        : f32,         // Tiempo en segundos (no usado actualmente)
};

@group(0) @binding(0) var<uniform> u : Uniforms;
@group(0) @binding(1) var texSampler : sampler;          // Configuración de muestreo de textura
@group(0) @binding(2) var texImage   : texture_2d<f32>;  


struct VSIn {
  @location(0) position : vec3<f32>,  // Posición del vértice (espacio objeto)
  @location(1) normal   : vec3<f32>,  // Normal del vértice (espacio objeto)
  @location(2) uv       : vec2<f32>,  // Coordenadas de textura UV
};

struct VSOut {
  @builtin(position) clipPos : vec4<f32>,  // Posición final en clip space 
  @location(0) worldPos      : vec3<f32>,  // Posición en espacio de mundo 
  @location(1) worldNormal   : vec3<f32>,  // Normal en espacio de mundo 
  @location(2) uv            : vec2<f32>,  // UV interpolada 
  @location(3) gouraudColor  : vec3<f32>,  
  @location(4) bary          : vec3<f32>,  // Coordenadas baricéntricas 
};


fn coreLighting(N: vec3<f32>, pos: vec3<f32>, baseColor: vec3<f32>) -> vec3<f32> {
  let L = normalize(u.lightPos - pos);  // dirección al foco de luz
  let V = normalize(u.camPos   - pos);  // dirección a la cámara

  
  let ambientC = u.ambient * u.lightColor;

  
  let NdotL    = max(dot(N, L), 0.0);
  let diffuseC = u.diffuse * NdotL * u.lightColor;

  
  var specularC = vec3<f32>(0.0);
  if NdotL > 0.0 {
    let R     = reflect(-L, N);           
    let RdotV = max(dot(R, V), 0.0);
    specularC = u.specular * pow(RdotV, u.shininess) * u.lightColor;
  }

  return (ambientC + diffuseC + specularC) * baseColor;
}


fn flatShading(fragWorldPos: vec3<f32>) -> vec3<f32> {
  let faceN = normalize(cross(dpdx(fragWorldPos), dpdy(fragWorldPos)));
  return coreLighting(faceN, fragWorldPos, u.objectColor);
}


fn gouraudLighting(N: vec3<f32>, vertWorldPos: vec3<f32>) -> vec3<f32> {
  return coreLighting(N, vertWorldPos, u.objectColor);
}


fn phongLighting(N: vec3<f32>, fragWorldPos: vec3<f32>) -> vec3<f32> {
  return coreLighting(N, fragWorldPos, u.objectColor);
}


fn blinnPhongLighting(N: vec3<f32>, fragWorldPos: vec3<f32>) -> vec3<f32> {
  let L = normalize(u.lightPos - fragWorldPos);
  let V = normalize(u.camPos   - fragWorldPos);
  let H = normalize(L + V);  // half-vector: la única diferencia respecto a Phong

  let ambientC = u.ambient * u.lightColor;
  let NdotL    = max(dot(N, L), 0.0);
  let diffuseC = u.diffuse * NdotL * u.lightColor;

  var specularC = vec3<f32>(0.0);
  if NdotL > 0.0 {
    let NdotH = max(dot(N, H), 0.0);  // ángulo entre normal y half-vector
    specularC = u.specular * pow(NdotH, u.shininess) * u.lightColor;
  }

  return (ambientC + diffuseC + specularC) * u.objectColor;
}


fn normalsMode(N: vec3<f32>) -> vec3<f32> {
  return N * 0.5 + 0.5;
}


fn wireframeMode(bary: vec3<f32>) -> vec3<f32> {
  let d = min(min(bary.x, bary.y), bary.z);  // 0 = en un borde, >0 = interior
  let t = smoothstep(0.0, 0.02, d);           // transición suave para antialiasing
  return mix(vec3<f32>(0.0), vec3<f32>(1.0), t);  // negro en bordes, blanco en interior
}


fn textureMode(N: vec3<f32>, fragWorldPos: vec3<f32>, uv: vec2<f32>) -> vec3<f32> {
  // textureSample hace interpolación bilineal automáticamente
  let texColor = textureSample(texImage, texSampler, uv).rgb;
  return coreLighting(N, fragWorldPos, texColor);
}


@vertex
fn vs_main(
  input: VSIn,
  @builtin(vertex_index) vi: u32,  // índice global del vértice (para bary coords)
) -> VSOut {
  var out: VSOut;

  // Transformar posición y normal al espacio de mundo
  let worldPos4    = u.model     * vec4<f32>(input.position, 1.0);
  let worldNormal4 = u.normalMat * vec4<f32>(input.normal,   0.0);

  out.clipPos     = u.mvp * vec4<f32>(input.position, 1.0);  // posición final clip space
  out.worldPos    = worldPos4.xyz;
  out.worldNormal = normalize(worldNormal4.xyz);  // TAREA 3: normal transformada con normalMat
  out.uv          = input.uv;

  
  switch vi % 3u {
    case 0u  { out.bary = vec3<f32>(1.0, 0.0, 0.0); }
    case 1u  { out.bary = vec3<f32>(0.0, 1.0, 0.0); }
    default  { out.bary = vec3<f32>(0.0, 0.0, 1.0); }
  }

  // El color se guarda en gouraudColor y la GPU lo interpola al fragment shader.
  if u.model_id == 1u {
    out.gouraudColor = gouraudLighting(out.worldNormal, out.worldPos);
  } else {
    out.gouraudColor = vec3<f32>(0.0);
  }

  return out;
}


@fragment
fn fs_main(input: VSOut) -> @location(0) vec4<f32> {
  var color: vec3<f32>;

  // worldNormal viene interpolada baricéntricamente por la GPU desde los vértices
  let N = normalize(input.worldNormal);

  switch u.model_id {
    case 0u  { color = flatShading(input.worldPos); }
    case 1u  { color = input.gouraudColor; }           // ya calculado en vs_main
    case 2u  { color = phongLighting(N, input.worldPos); }
    case 3u  { color = blinnPhongLighting(N, input.worldPos); }
    case 4u  { color = normalsMode(N); }               // TAREA 6
    case 5u  { color = wireframeMode(input.bary); }    // TAREA 10
    case 6u  { color = textureMode(N, input.worldPos, input.uv); }  // TAREA 9
    default  { color = blinnPhongLighting(N, input.worldPos); }
  }

  return vec4<f32>(color, 1.0);
}
`,f={add(e,t){return[e[0]+t[0],e[1]+t[1],e[2]+t[2]]},sub(e,t){return[e[0]-t[0],e[1]-t[1],e[2]-t[2]]},scale(e,t){return[e[0]*t,e[1]*t,e[2]*t]},dot(e,t){return e[0]*t[0]+e[1]*t[1]+e[2]*t[2]},cross(e,t){return[e[1]*t[2]-e[2]*t[1],e[2]*t[0]-e[0]*t[2],e[0]*t[1]-e[1]*t[0]]},normalize(e){const t=Math.hypot(e[0],e[1],e[2])||1;return[e[0]/t,e[1]/t,e[2]/t]}},L={identity(){const e=new Float32Array(16);return e[0]=1,e[5]=1,e[10]=1,e[15]=1,e},multiply(e,t){const o=new Float32Array(16);for(let n=0;n<4;n++)for(let i=0;i<4;i++)o[n*4+i]=e[0+i]*t[n*4+0]+e[4+i]*t[n*4+1]+e[8+i]*t[n*4+2]+e[12+i]*t[n*4+3];return o},transpose(e){const t=new Float32Array(16);for(let o=0;o<4;o++)for(let n=0;n<4;n++)t[n*4+o]=e[o*4+n];return t},invert(e){const t=new Float32Array(16),o=e[0],n=e[1],i=e[2],a=e[3],r=e[4],s=e[5],l=e[6],d=e[7],M=e[8],y=e[9],g=e[10],C=e[11],E=e[12],c=e[13],v=e[14],u=e[15],m=o*s-n*r,h=o*l-i*r,b=o*d-a*r,w=n*l-i*s,P=n*d-a*s,N=i*d-a*l,F=M*c-y*E,T=M*v-g*E,j=M*u-C*E,O=y*v-g*c,V=y*u-C*c,X=g*u-C*v;let S=m*X-h*V+b*O+w*j-P*T+N*F;return S?(S=1/S,t[0]=(s*X-l*V+d*O)*S,t[1]=(l*j-r*X-d*T)*S,t[2]=(r*V-s*j+d*F)*S,t[3]=(s*T-r*O-l*F)*S,t[4]=(i*V-n*X-a*O)*S,t[5]=(o*X-i*j+a*T)*S,t[6]=(n*j-o*V-a*F)*S,t[7]=(o*O-n*T+i*F)*S,t[8]=(c*N-v*P+u*w)*S,t[9]=(v*b-E*N-u*h)*S,t[10]=(E*P-c*b+u*m)*S,t[11]=(c*h-E*w-v*m)*S,t[12]=(g*P-y*N-C*w)*S,t[13]=(M*N-g*b+C*h)*S,t[14]=(y*b-M*P-C*m)*S,t[15]=(M*w-y*h+g*m)*S,t):L.identity()},normalMatrix(e){return L.transpose(L.invert(e))},translation(e,t,o){const n=L.identity();return n[12]=e,n[13]=t,n[14]=o,n},scaling(e,t,o){const n=L.identity();return n[0]=e,n[5]=t,n[10]=o,n},rotationX(e){const t=Math.cos(e),o=Math.sin(e),n=L.identity();return n[5]=t,n[6]=o,n[9]=-o,n[10]=t,n},rotationY(e){const t=Math.cos(e),o=Math.sin(e),n=L.identity();return n[0]=t,n[2]=-o,n[8]=o,n[10]=t,n},rotationZ(e){const t=Math.cos(e),o=Math.sin(e),n=L.identity();return n[0]=t,n[1]=o,n[4]=-o,n[5]=t,n},perspective(e,t,o,n){const i=1/Math.tan(e/2),a=new Float32Array(16);return a[0]=i/t,a[5]=i,a[10]=n/(o-n),a[11]=-1,a[14]=n*o/(o-n),a},lookAt(e,t,o){const n=f.normalize(f.sub(e,t)),i=f.normalize(f.cross(o,n)),a=f.cross(n,i),r=new Float32Array(16);return r[0]=i[0],r[4]=i[1],r[8]=i[2],r[12]=-f.dot(i,e),r[1]=a[0],r[5]=a[1],r[9]=a[2],r[13]=-f.dot(a,e),r[2]=n[0],r[6]=n[1],r[10]=n[2],r[14]=-f.dot(n,e),r[3]=0,r[7]=0,r[11]=0,r[15]=1,r}};class ye{position=[0,.8,6];yaw=-Math.PI/2;pitch=0;moveSpeed=3.5;turnSpeed=1.9;clampPitch(){const t=Math.PI/2-.01;this.pitch>t&&(this.pitch=t),this.pitch<-t&&(this.pitch=-t)}getForward(){const t=Math.cos(this.pitch);return f.normalize([Math.cos(this.yaw)*t,Math.sin(this.pitch),Math.sin(this.yaw)*t])}getViewMatrix(){const t=this.getForward(),o=f.add(this.position,t);return L.lookAt(this.position,o,[0,1,0])}update(t,o){t.has("ArrowLeft")&&(this.yaw-=this.turnSpeed*o),t.has("ArrowRight")&&(this.yaw+=this.turnSpeed*o),t.has("ArrowUp")&&(this.pitch+=this.turnSpeed*o),t.has("ArrowDown")&&(this.pitch-=this.turnSpeed*o),this.clampPitch();const n=this.getForward(),i=f.normalize(f.cross(n,[0,1,0])),a=[0,1,0],r=this.moveSpeed*o;t.has("w")&&(this.position=f.add(this.position,f.scale(n,r))),t.has("s")&&(this.position=f.add(this.position,f.scale(n,-r))),t.has("a")&&(this.position=f.add(this.position,f.scale(i,-r))),t.has("d")&&(this.position=f.add(this.position,f.scale(i,r))),t.has("q")&&(this.position=f.add(this.position,f.scale(a,-r))),t.has("e")&&(this.position=f.add(this.position,f.scale(a,r)))}}const p={modelId:0,ambient:.12,diffuse:.75,specular:.6,shininess:32,lightX:3,lightY:4,lightZ:3,autoRotLight:!0,objectColor:"#4a9eff",lightColor:"#ffffff"};function ne(e){const t=parseInt(e.slice(1),16);return[(t>>16&255)/255,(t>>8&255)/255,(t&255)/255]}const xe={0:"Flat: face normal derived from dpdx/dpdy — one colour per triangle, hard faceted edges.",1:"Gouraud: lighting computed per vertex in vs_main, interpolated across the face. Implement gouraudLighting() in shader.wgsl.",2:"Phong: smooth normals interpolated per pixel, full lighting in fs_main. Implement phongLighting() in shader.wgsl.",3:"Blinn-Phong: like Phong but uses half-vector H=normalize(L+V) for specular. Implement blinnPhongLighting() in shader.wgsl."};function we(e,t){document.getElementById("lightX").value=e.toFixed(1),document.getElementById("lightX-val").textContent=e.toFixed(1),document.getElementById("lightZ").value=t.toFixed(1),document.getElementById("lightZ-val").textContent=t.toFixed(1)}function G(e,t,o,n,i,a){return`
  <div class="slider-row">
    <span class="slider-label">${t}</span>
    <input type="range" id="${e}" min="${o}" max="${n}" step="${i}" value="${a}">
    <span class="slider-val" id="${e}-val">${a}</span>
  </div>`}function Pe(e){const t=document.createElement("div");t.id="gui",t.innerHTML=`
<div class="gui-panel">
  <div class="gui-title">Lighting Assignment</div>

  <div class="gui-section">
    <div class="gui-label">Shading Model</div>
    <div class="model-btns">
      <button class="model-btn active" data-id="0">Flat</button>
      <button class="model-btn" data-id="1">Gouraud</button>
      <button class="model-btn" data-id="2">Phong</button>
      <button class="model-btn" data-id="3">Blinn-Phong</button>
    </div>
    <div class="model-desc" id="model-desc"></div>
  </div>

  <div class="gui-section">
    <div class="gui-label">Geometry</div>
    <div class="model-btns">
      <button class="shape-btn active" data-shape="cube">Cube</button>
      <button class="shape-btn" data-shape="sphere">Sphere</button>
    </div>
    <div class="model-desc" id="shape-desc">Cube is provided. Implement generateSphere() in main.ts.</div>
  </div>

  <div class="gui-section">
    <div class="gui-label">Material</div>
    ${G("ambient","Ambient (Ka)",0,1,.01,p.ambient)}
    ${G("diffuse","Diffuse (Kd)",0,1,.01,p.diffuse)}
    ${G("specular","Specular (Ks)",0,1,.01,p.specular)}
    ${G("shininess","Shininess (n)",1,256,1,p.shininess)}
  </div>

  <div class="gui-section">
    <div class="gui-label">Light</div>
    ${G("lightX","X",-8,8,.1,p.lightX)}
    ${G("lightY","Y",-8,8,.1,p.lightY)}
    ${G("lightZ","Z",-8,8,.1,p.lightZ)}
    <label class="checkbox-row">
      <input type="checkbox" id="autoRotLight" checked> Auto-rotate light
    </label>
  </div>

  <div class="gui-section">
    <div class="gui-label">Colors</div>
    <div class="color-row"><span>Object</span><input type="color" id="objectColor" value="${p.objectColor}"></div>
    <div class="color-row"><span>Light</span><input type="color" id="lightColor"  value="${p.lightColor}"></div>
  </div>

  <div class="gui-hint">WASD/QE move · Arrows look</div>
</div>`,document.body.appendChild(t);function o(){document.getElementById("model-desc").textContent=xe[p.modelId]}o(),document.querySelectorAll(".model-btn").forEach(n=>{n.addEventListener("click",()=>{p.modelId=Number(n.dataset.id),document.querySelectorAll(".model-btn").forEach(i=>i.classList.remove("active")),n.classList.add("active"),o()})}),document.querySelectorAll(".shape-btn").forEach(n=>{n.addEventListener("click",()=>{const i=n.dataset.shape;document.querySelectorAll(".shape-btn").forEach(a=>a.classList.remove("active")),n.classList.add("active"),document.getElementById("shape-desc").textContent=i==="sphere"?"Implement generateSphere() in main.ts to see the sphere.":"Cube is provided as a reference.",e(i)})}),["ambient","diffuse","specular","shininess","lightX","lightY","lightZ"].forEach(n=>{const i=document.getElementById(n),a=document.getElementById(`${n}-val`);i.addEventListener("input",()=>{p[n]=parseFloat(i.value),a.textContent=i.value})}),document.getElementById("autoRotLight").addEventListener("change",n=>{p.autoRotLight=n.target.checked}),document.getElementById("objectColor").addEventListener("input",n=>{p.objectColor=n.target.value}),document.getElementById("lightColor").addEventListener("input",n=>{p.lightColor=n.target.value})}function Me(e){const t=[],o=[],n=[];for(const c of e.split(/\r?\n/)){const v=c.trim();if(!v||v.startsWith("#"))continue;const u=v.split(/\s+/);switch(u[0]){case"v":{t.push([parseFloat(u[1])||0,parseFloat(u[2])||0,parseFloat(u[3])||0]);break}case"vt":{o.push([parseFloat(u[1])||0,parseFloat(u[2])||0]);break}case"f":{const m=u.slice(1).map(h=>{const b=h.split("/"),w=(parseInt(b[0])||1)-1,P=b[1]&&b[1]!==""?parseInt(b[1])-1:-1;return{pi:w,ui:P}});for(let h=1;h<m.length-1;h++)n.push([m[0],m[h],m[h+1]]);break}}}if(t.length===0)throw new Error("OBJ has no vertex positions");let i=1/0,a=1/0,r=1/0,s=-1/0,l=-1/0,d=-1/0;for(const[c,v,u]of t)c<i&&(i=c),c>s&&(s=c),v<a&&(a=v),v>l&&(l=v),u<r&&(r=u),u>d&&(d=u);const M=[(i+s)/2,(a+l)/2,(r+d)/2],y=Math.max((s-i)/2,(l-a)/2,(d-r)/2,.001),g=t.map(()=>[0,0,0]);for(const[c,v,u]of n){const m=t[c.pi],h=t[v.pi],b=t[u.pi];if(!m||!h||!b)continue;const w=f.sub(h,m),P=f.sub(b,m),N=f.cross(w,P);if(!(Math.hypot(...N)<1e-10))for(const F of[c,v,u]){const T=g[F.pi];T[0]+=N[0],T[1]+=N[1],T[2]+=N[2]}}const C=g.map((c,v)=>{const u=Math.hypot(c[0],c[1],c[2]);if(u<1e-10)return[0,1,0];const m=c[0]/u,h=c[1]/u,b=c[2]/u,w=t[v],P=f.sub(w,M);return m*P[0]+h*P[1]+b*P[2]>=0?[m,h,b]:[-m,-h,-b]}),E=[];for(const[c,v,u]of n)for(const m of[c,v,u]){const h=t[m.pi];if(!h)continue;const b=C[m.pi];let w=0,P=0;if(m.ui>=0&&m.ui<o.length)[w,P]=o[m.ui],P=1-P;else{const N=f.normalize(f.sub(h,M));w=.5+Math.atan2(N[2],N[0])/(2*Math.PI),P=.5-Math.asin(Math.max(-1,Math.min(1,N[1])))/Math.PI}E.push(h[0],h[1],h[2],b[0],b[1],b[2],w,P)}if(E.length===0)throw new Error("OBJ produced no renderable triangles");return{vertices:new Float32Array(E),bbox:{min:[i,a,r],max:[s,l,d],center:M,radius:y}}}if(!navigator.gpu)throw new Error("WebGPU not supported");const A=document.querySelector("#gfx-main");if(!A)throw new Error("Canvas #gfx-main not found");const re=await navigator.gpu.requestAdapter();if(!re)throw new Error("No GPU adapter found");const I=await re.requestDevice(),ae=A.getContext("webgpu"),se=navigator.gpu.getPreferredCanvasFormat();let H=null;function le(){A.width=Math.max(1,Math.floor(window.innerWidth*devicePixelRatio)),A.height=Math.max(1,Math.floor(window.innerHeight*devicePixelRatio)),ae.configure({device:I,format:se,alphaMode:"premultiplied"}),H?.destroy(),H=I.createTexture({size:[A.width,A.height],format:"depth24plus",usage:GPUTextureUsage.RENDER_ATTACHMENT})}le();window.addEventListener("resize",le);function ce(){const e=[{n:[0,0,1],verts:[[-1,-1,1,0,1],[1,-1,1,1,1],[1,1,1,1,0],[-1,-1,1,0,1],[1,1,1,1,0],[-1,1,1,0,0]]},{n:[0,0,-1],verts:[[1,-1,-1,0,1],[-1,-1,-1,1,1],[-1,1,-1,1,0],[1,-1,-1,0,1],[-1,1,-1,1,0],[1,1,-1,0,0]]},{n:[-1,0,0],verts:[[-1,-1,-1,0,1],[-1,-1,1,1,1],[-1,1,1,1,0],[-1,-1,-1,0,1],[-1,1,1,1,0],[-1,1,-1,0,0]]},{n:[1,0,0],verts:[[1,-1,1,0,1],[1,-1,-1,1,1],[1,1,-1,1,0],[1,-1,1,0,1],[1,1,-1,1,0],[1,1,1,0,0]]},{n:[0,1,0],verts:[[-1,1,1,0,1],[1,1,1,1,1],[1,1,-1,1,0],[-1,1,1,0,1],[1,1,-1,1,0],[-1,1,-1,0,0]]},{n:[0,-1,0],verts:[[-1,-1,-1,0,1],[1,-1,-1,1,1],[1,-1,1,1,0],[-1,-1,-1,0,1],[1,-1,1,1,0],[-1,-1,1,0,0]]}],t=[];for(const o of e)for(const n of o.verts)t.push(n[0],n[1],n[2],...o.n,n[3],n[4]);return new Float32Array(t)}function Le(e,t){const o=[],n=[],i=[];for(let r=0;r<=e;r++){const s=r/e*Math.PI,l=Math.cos(s),d=Math.sin(s),M=r/e;for(let y=0;y<=t;y++){const g=y/t*2*Math.PI,C=d*Math.cos(g),E=d*Math.sin(g),c=y/t;o.push([C,l,E]),n.push([C,l,E]),i.push([c,M])}}const a=[];for(let r=0;r<e;r++)for(let s=0;s<t;s++){const l=r*(t+1)+s,d=l+1,M=(r+1)*(t+1)+s,y=M+1;for(const g of[l,M,d,d,M,y]){const C=o[g],E=n[g],c=i[g];a.push(C[0],C[1],C[2],E[0],E[1],E[2],c[0],c[1])}}return new Float32Array(a)}let J="cube",Y=[0,0,0],D=1;function Q(e){const t=I.createBuffer({size:e.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});return I.queue.writeBuffer(t,0,e),{buf:t,count:e.length/8}}let{buf:_,count:ee}=Q(ce());function Ce(){const e=I.createTexture({size:[1,1],format:"rgba8unorm",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});return I.queue.writeTexture({texture:e},new Uint8Array([255,255,255,255]),{bytesPerRow:4},[1,1]),e}let k=Ce();const Ee=I.createSampler({magFilter:"linear",minFilter:"linear",mipmapFilter:"linear",addressModeU:"repeat",addressModeV:"clamp-to-edge"});async function Se(e){const t=await createImageBitmap(e,{colorSpaceConversion:"none"}),o=I.createTexture({size:[t.width,t.height],format:"rgba8unorm",usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT});return I.queue.copyExternalImageToTexture({source:t},{texture:o},[t.width,t.height]),o}const de=288,ue=I.createBuffer({size:de,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),te=new ArrayBuffer(de),x=new Float32Array(te),Ie=new Uint32Array(te),oe=I.createShaderModule({label:"Lighting Shader",code:be}),fe=I.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{type:"uniform"}},{binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"filtering"}},{binding:2,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"float"}}]}),Ne=I.createRenderPipeline({label:"Lighting Pipeline",layout:I.createPipelineLayout({bindGroupLayouts:[fe]}),vertex:{module:oe,entryPoint:"vs_main",buffers:[{arrayStride:32,attributes:[{shaderLocation:0,offset:0,format:"float32x3"},{shaderLocation:1,offset:12,format:"float32x3"},{shaderLocation:2,offset:24,format:"float32x2"}]}]},fragment:{module:oe,entryPoint:"fs_main",targets:[{format:se}]},primitive:{topology:"triangle-list",cullMode:"back"},depthStencil:{format:"depth24plus",depthWriteEnabled:!0,depthCompare:"less"}});function pe(){return I.createBindGroup({layout:fe,entries:[{binding:0,resource:{buffer:ue}},{binding:1,resource:Ee},{binding:2,resource:k.createView()}]})}let he=pe();function Ae(){const e=document.querySelector(".gui-panel");if(!e)return;const t=e.querySelector(".gui-section:nth-child(2)");if(t){const r=document.createElement("div");r.style.marginTop="8px",r.innerHTML=`
      <div class="gui-label" style="margin-bottom:4px;">Load OBJ Model</div>
      <input type="file" id="obj-file" accept=".obj"
             style="font-size:11px;color:#a0bce0;">
      <div id="obj-info" style="font-size:10px;color:#668;margin-top:4px;"></div>`,t.appendChild(r)}const o=document.createElement("div");o.className="gui-section",o.innerHTML=`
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
    </div>`,e.appendChild(o);const n={4:"Normal buffer: world-space normals as RGB (R=X G=Y B=Z).",5:"Wireframe: black edges on white fill. Hidden surfaces removed by z-buffer.",6:"Texture: spherical UV + Phong shading. Upload an image below."},i=document.getElementById("extra-desc"),a=document.getElementById("tex-upload-row");document.querySelectorAll(".extra-btn").forEach(r=>{r.addEventListener("click",()=>{const s=Number(r.dataset.id);p.modelId===s?(p.modelId=0,document.querySelectorAll(".extra-btn").forEach(l=>l.classList.remove("active")),document.querySelectorAll(".model-btn").forEach(l=>l.classList.toggle("active",Number(l.dataset.id)===0)),i.textContent="",a.style.display="none"):(p.modelId=s,document.querySelectorAll(".model-btn,.extra-btn").forEach(l=>l.classList.remove("active")),r.classList.add("active"),i.textContent=n[s]??"",a.style.display=s===6?"block":"none")})}),document.getElementById("tex-file").addEventListener("change",async r=>{const s=r.target.files?.[0];s&&(k.destroy(),k=await Se(s),he=pe())}),document.getElementById("obj-file").addEventListener("change",async r=>{const s=r.target.files?.[0];if(!s)return;const l=await s.text();try{const d=Me(l);Y=[-d.bbox.center[0],-d.bbox.center[1],-d.bbox.center[2]],D=d.bbox.radius>0?1/d.bbox.radius:1,B=0,W=0,z=3.5,_.destroy(),{buf:_,count:ee}=Q(d.vertices),J="obj",document.querySelectorAll(".shape-btn").forEach(g=>g.classList.remove("active"));const M=d.vertices.length/8/3,y=d.bbox;document.getElementById("obj-info").textContent=`${M.toLocaleString()} triangles · bbox [${y.min.map(g=>g.toFixed(2))}] → [${y.max.map(g=>g.toFixed(2))}]`}catch(d){document.getElementById("obj-info").textContent=`Error: ${d}`}})}Pe(e=>{J=e,Y=[0,0,0],D=1,_.destroy();const t=e==="cube"?ce():Le(64,64);({buf:_,count:ee}=Q(t))});Ae();const U=new ye;U.position=[0,0,5];const $=new Set;window.addEventListener("keydown",e=>$.add(e.key));window.addEventListener("keyup",e=>$.delete(e.key));let B=0,W=0,Z=!1,q={x:0,y:0},z=5;const me=1.5,ge=20;A.addEventListener("mousedown",e=>{Z=!0,q={x:e.clientX,y:e.clientY},e.preventDefault()});A.addEventListener("mouseup",()=>{Z=!1});A.addEventListener("mouseleave",()=>{Z=!1});A.addEventListener("mousemove",e=>{if(!Z)return;const t=e.clientX-q.x,o=e.clientY-q.y;q={x:e.clientX,y:e.clientY},W+=t*.005,B+=o*.005,B=Math.max(-Math.PI/2+.01,Math.min(Math.PI/2-.01,B))});A.addEventListener("wheel",e=>{e.preventDefault(),z+=e.deltaY*.01,z=Math.max(me,Math.min(ge,z))},{passive:!1});let R=null,K=0;A.addEventListener("touchstart",e=>{e.touches.length===1?R={x:e.touches[0].clientX,y:e.touches[0].clientY}:e.touches.length===2&&(K=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY)),e.preventDefault()},{passive:!1});A.addEventListener("touchmove",e=>{if(e.touches.length===1&&R){const t=e.touches[0].clientX-R.x,o=e.touches[0].clientY-R.y;R={x:e.touches[0].clientX,y:e.touches[0].clientY},W+=t*.005,B+=o*.005,B=Math.max(-Math.PI/2+.01,Math.min(Math.PI/2-.01,B))}else if(e.touches.length===2){const t=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);z-=(t-K)*.02,z=Math.max(me,Math.min(ge,z)),K=t}e.preventDefault()},{passive:!1});A.addEventListener("touchend",()=>{R=null});let ie=performance.now();const Te=performance.now();function ve(e){const t=Math.min(.033,(e-ie)/1e3);ie=e;const o=(e-Te)/1e3;U.update($,t),$.size===0&&(U.position=[0,0,z],U.yaw=-Math.PI/2,U.pitch=0);const n=A.width/A.height,i=L.perspective(60*Math.PI/180,n,.1,100),a=U.getViewMatrix(),r=L.rotationY(W),s=L.rotationX(B);let l=L.multiply(r,s);if(J==="obj"){const P=L.scaling(D,D,D),N=L.translation(Y[0],Y[1],Y[2]);l=L.multiply(l,L.multiply(P,N))}const d=L.normalMatrix(l),M=L.multiply(L.multiply(i,a),l);let y=p.lightX,g=p.lightY,C=p.lightZ;p.autoRotLight&&(y=Math.cos(o*.8)*4.5,C=Math.sin(o*.8)*4.5,we(y,C));const[E,c,v]=ne(p.objectColor),[u,m,h]=ne(p.lightColor);x.set(M,0),x.set(l,16),x.set(d,32),x[48]=y,x[49]=g,x[50]=C,x[51]=0,x[52]=u,x[53]=m,x[54]=h,x[55]=0,x[56]=p.ambient,x[57]=p.diffuse,x[58]=p.specular,x[59]=p.shininess,x[60]=U.position[0],x[61]=U.position[1],x[62]=U.position[2],Ie[63]=p.modelId,x[64]=E,x[65]=c,x[66]=v,x[67]=o,I.queue.writeBuffer(ue,0,te);const b=I.createCommandEncoder(),w=b.beginRenderPass({colorAttachments:[{view:ae.getCurrentTexture().createView(),clearValue:{r:.08,g:.08,b:.12,a:1},loadOp:"clear",storeOp:"store"}],depthStencilAttachment:{view:H.createView(),depthClearValue:1,depthLoadOp:"clear",depthStoreOp:"store"}});w.setPipeline(Ne),w.setBindGroup(0,he),w.setVertexBuffer(0,_),w.draw(ee),w.end(),I.queue.submit([b.finish()]),requestAnimationFrame(ve)}requestAnimationFrame(ve);
