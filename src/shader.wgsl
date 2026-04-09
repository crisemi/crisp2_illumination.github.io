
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
