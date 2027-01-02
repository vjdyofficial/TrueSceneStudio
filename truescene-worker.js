// TrueScene Studio — render worker (WebGL2 on OffscreenCanvas)
// Messages in:  {type:'init',canvas} {type:'image',bitmap} {type:'params',params}
//               {type:'softProof',enabled,profile}
//               {type:'lmcEffects',effects} {type:'exportCube',size} {type:'exportImage',mime}
// Messages out: {type:'cube',text} {type:'image',blob} {type:'error',message}
let gl,
  cv,
  ext,
  img = null,
  imgFloat = false,
  maskTex = null,
  subjectMaskTex = null,
  lutTex,
  lutN = 2,
  lutOn = false,
  hasMask = false,
  hasSubjectMask = false,
  SRC = null,
  queue = Promise.resolve(),
  imgTex,
  curveTex,
  T = {},
  prog = {},
  proofOn = false,
  proofProfile = "srgb",
  proofRT = null,
  contextLost = false,
  dirty = false;
let S = 1, // working scale (1 = full quality)
  imgW = 0,
  imgH = 0,
  idleT = 0,
  PREVIEW_MAX = 1600,
  MASK_PREVIEW_MAX = 800; // longest side while brush painting
const D = {
  exposure: 0,
  rawIsoComp: 0,
  rawShutterComp: 0,
  rawGrayReducer: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  brightness: 0,
  temp: 0,
  tint: 0,
  wbMode: "as-shot",
  wbGain: [1, 1, 1],
  vibrance: 0,
  saturation: 0,
  hdrScape: 0,
  hdrBlend: 0.5,
  hdrDetail: 0.5,
  sharpen: 0,
  sharpenEdges: 0,
  structure: 0,
  noise: 0,
  noiseColor: 0.5,
  gBlend: 0.5,
  gBal: 0,
  colorFilters: [],
  colorFilterData: [],
  colorFilterAmount: 0.65,
  colorFilterTolerance: 24,
  glow: 0,
  bloom: 0,
  halation: 0,
  texture: 0,
  grain: 0,
  crop: null,
  redEyes: [],
  pix: 0,
  drama: 0,
  dramaClarity: 0.6,
  dramaDesat: 0.3,
  fog: 0,
  fogHeight: 1.3,
  fogPatch: 0.3,
  dx: 0,
  dxMode: 0,
  mb: 0,
  mbOn: false,
  mbMode: 0,
  mbMaskMode: 0,
  mbAngle: 0,
  mbSize: 0.5,
  mbX: 0.5,
  mbY: 0.5,
  fov: 0,
  fovOn: false,
  relightOn: false,
  relightMode: 1,
  relightMethod: 0,
  relightCenterX: 0.5,
  relightCenterY: 0.5,
  relightX: 0.5,
  relightY: 0.5,
  relightX2: 0.28,
  relightY2: 0.5,
  relightX3: 0.72,
  relightY3: 0.5,
  ...Object.fromEntries(
    Array.from({ length: 4 }, (_, index) => {
      const n = index + 1;
      const warmth = [0.5, 0, 1, 0.5][index];
      return [
        [`relight${n}Strength`, 0],
        [`relight${n}Radius`, 0.4],
        [`relight${n}Softness`, 0.5],
        [`relight${n}Warm`, warmth],
        [`relight${n}Hue`, 0],
        [`relight${n}Sat`, 1],
        [`relight${n}Opacity`, 1],
      ];
    }).flat(),
  ),
  maskExp: 0,
  maskCon: 0,
  maskSat: 0,
  maskTemp: 0,
  maskShow: false,
  subjectMaskOn: false,
  subjectNear: 0,
  subjectFar: 1,
  subjectSens: 0.5,
  subjectMaskFeather: 0.25,
  subjectMaskShow: false,
  subjectExp: 0,
  subjectCon: 0,
  subjectSat: 0,
  subjectTemp: 0,
  backgroundExp: 0,
  backgroundCon: 0,
  backgroundSat: 0,
  backgroundTemp: 0,
  gradMaskOn: false,
  ...Object.fromEntries(
    Array.from({ length: 4 }, (_, index) => {
      const n = index + 1,
        p = `grad${n}`;
      return [
        [`${p}On`, n === 1],
        [`${p}Invert`, false],
        [`${p}Show`, false],
        [`${p}Shape`, 0],
        [`${p}X1`, 0.2],
        [`${p}Y1`, 0.5],
        [`${p}X2`, 0.8],
        [`${p}Y2`, 0.5],
        [`${p}Exp`, 0],
        [`${p}Con`, 0],
        [`${p}Sat`, 0],
        [`${p}Temp`, 0],
      ].map(([key, value]) => [key, value]);
    }).flat(),
  ),
  duo: 0,
  duoBal: 0,
  duoCon: 0,
  duoShadow: "#1b1f5e",
  duoHigh: "#ffd27a",
  vignette: 0,
  dehaze: 0,
  glowSize: 0.5,
  texSize: 0.5,
  dehSize: 0.5,
  grainSize: 0,
  vigSize: 0.25,
  vigFeather: 0.75,
  vigRound: 0,
  bloomSize: 0.5,
  bloomRange: 0.7,
  bloomSoft: 0.3,
  hal: 0,
  halSize: 0.4,
  halHardness: 0.5,
  halGrainless: 1,
  halSrc: 0.75,
  halDst: 0.5,
  halShift: 0,
  halHue: 10,
  ca: 0,
  caFall: 2,
  caBal: 0,
  caAna: 0,
  points: [],
  picks: [],
  dof: 0,
  dofFeather: 0.25,
  dofBokeh: 0.3,
  dofShowMask: false,
  dofSens: 0.5,
  dofGrow: 0,
  dofNear: 0,
  dofFar: 1,
  lens: 0,
  lensOn: false,
  lensMode: 1,
  lensSize: 0.15,
  lensTrans: 0.25,
  lensAngle: 0,
  lensRatio: 1.5,
  lensBokeh: 0.3,
  lensX: 0.5,
  lensY: 0.5,
  lensDepthPoints: [],
  lensShow: false,
  bloomOn: false,
  halOn: false,
  caOn: false,
  dofOn: false, // effects are off by default
  lutAmt: 1,
  vertical: 0,
  horizontal: 0,
  perspX: 0,
  perspY: 0,
  perspZ: 0,
  skew: 0,
  rotate: 0,
  scale: 1,
  curves: {
    mode: "rgb",
    enabled: { rgb: true, cmyk: false, lab: false },
    rgb: {
      master: [[0, 0], [1, 1]],
      lum: [[0, 0], [1, 1]],
      r: [[0, 0], [1, 1]],
      g: [[0, 0], [1, 1]],
      b: [[0, 0], [1, 1]],
    },
    cmyk: {
      c: [[0, 0], [1, 1]],
      m: [[0, 0], [1, 1]],
      y: [[0, 0], [1, 1]],
      k: [[0, 0], [1, 1]],
    },
    lab: {
      l: [[0, 0], [1, 1]],
      a: [[0, 0], [1, 1]],
      b: [[0, 0], [1, 1]],
    },
  },
};
const P = structuredClone(D);

// LMC's supported color controls are rendered in a separate post-process pass.
let LMC = {
  enabled: false,
  strength: 1,
  params: {},
};

// ---- Soft-proof color math (approximate, matrix based) ----
// The working image is assumed to be sRGB.  Output profiles are converted
// through XYZ (D65); ProPhoto's D50 white is Bradford-adapted to D65 so the
// round trip is neutral for in-gamut colors.  No ICC LUTs, black-point
// compensation or CMYK proofing are attempted here.
// Every listed output gamut contains sRGB, so a fully in-gamut sRGB image
// proofs (almost) unchanged by design: this pass only does real work on
// colors that would leave the chosen output gamut.
const D65 = [0.95047, 1, 1.08883],
  D50 = [0.96422, 1, 0.82521];
const SRGB_PRIMARIES = [
  [0.64, 0.33],
  [0.3, 0.6],
  [0.15, 0.06],
];
const mulM3 = (A, B) => {
  const C = new Array(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      C[r * 3 + c] =
        A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
  return C;
};
const mulMV3 = (A, v) => [
  A[0] * v[0] + A[1] * v[1] + A[2] * v[2],
  A[3] * v[0] + A[4] * v[1] + A[5] * v[2],
  A[6] * v[0] + A[7] * v[1] + A[8] * v[2],
];
function invM3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) + b * (f * g - d * i) + c * (d * h - e * g);
  const s = 1 / det;
  return [
    (e * i - f * h) * s,
    (c * h - b * i) * s,
    (b * f - c * e) * s,
    (f * g - d * i) * s,
    (a * i - c * g) * s,
    (c * d - a * f) * s,
    (d * h - e * g) * s,
    (b * g - a * h) * s,
    (a * e - b * d) * s,
  ];
}
function rgbToXYZ(primaries, white) {
  const [[xr, yr], [xg, yg], [xb, yb]] = primaries;
  const X = [xr / yr, xg / yg, xb / yb],
    Y = [1, 1, 1],
    Z = [(1 - xr - yr) / yr, (1 - xg - yg) / yg, (1 - xb - yb) / yb];
  const M = [X[0], X[1], X[2], Y[0], Y[1], Y[2], Z[0], Z[1], Z[2]];
  const S = mulMV3(invM3(M), white);
  return [
    X[0] * S[0],
    X[1] * S[1],
    X[2] * S[2],
    Y[0] * S[0],
    Y[1] * S[1],
    Y[2] * S[2],
    Z[0] * S[0],
    Z[1] * S[1],
    Z[2] * S[2],
  ];
}
const BRADFORD = [
  0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296,
];
function adaptWhite(from, to) {
  const cs = mulMV3(BRADFORD, from),
    cd = mulMV3(BRADFORD, to);
  const D = [cd[0] / cs[0], 0, 0, 0, cd[1] / cs[1], 0, 0, 0, cd[2] / cs[2]];
  return mulM3(invM3(BRADFORD), mulM3(D, BRADFORD));
}
const SRC_TO_XYZ = rgbToXYZ(SRGB_PRIMARIES, D65),
  XYZ_TO_SRC = invM3(SRC_TO_XYZ);
function outputProfile(primaries, white, tf, gamma = 1) {
  const native = rgbToXYZ(primaries, white),
    dstToXYZ = white === D50 ? mulM3(adaptWhite(D50, D65), native) : native;
  return { dstToXYZ, xyzToDst: invM3(dstToXYZ), tf, gamma };
}
const PROOF_PROFILES = {
  srgb: outputProfile(SRGB_PRIMARIES, D65, 0),
  adobe: outputProfile(
    [
      [0.64, 0.33],
      [0.21, 0.71],
      [0.15, 0.06],
    ],
    D65,
    2,
    563 / 256, // Adobe RGB (1998) gamma 2.19921875
  ),
  p3: outputProfile(
    [
      [0.68, 0.32],
      [0.265, 0.69],
      [0.15, 0.06],
    ],
    D65,
    0, // Display P3 uses the sRGB transfer function
  ),
  rec2020: outputProfile(
    [
      [0.708, 0.292],
      [0.17, 0.797],
      [0.131, 0.046],
    ],
    D65,
    1, // 10-bit BT.2020 OETF (same curve family as Rec.709)
  ),
  rec709: outputProfile(SRGB_PRIMARIES, D65, 1),
  prophoto: outputProfile(
    [
      [0.734699, 0.265301],
      [0.159597, 0.840403],
      [0.036598, 0.000105],
    ],
    D50,
    3,
    1.8,
  ),
};
function proofUniforms() {
  const p = PROOF_PROFILES[proofProfile] || PROOF_PROFILES.srgb;
  return {
    uSrcToXYZ: SRC_TO_XYZ,
    uXYZToSrc: XYZ_TO_SRC,
    uXYZToDst: p.xyzToDst,
    uDstToXYZ: p.dstToXYZ,
    uDstTF: p.tf,
    uDstGamma: p.gamma,
    uDstInvGamma: 1 / p.gamma,
  };
}

const VS = `#version 300 es
in vec2 p;out vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0,1);}`;
const HEAD = `#version 300 es
precision highp float;in vec2 v;out vec4 o;
float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
`;
const BEFORE = `uniform sampler2D uSrc;uniform vec4 uCrop,uOutputCrop;uniform mat3 uH;uniform vec2 uRes;uniform float uFov;
void main(){
 vec2 frameV=uOutputCrop.xy+v*uOutputCrop.zw;
 vec3 q=uH*vec3(frameV*2.-1.,1.);vec2 uv=q.xy/q.z*.5+.5;
 vec2 aspect=vec2(uRes.x/uRes.y,1.),fovRadial=(uv-.5)*aspect/max(length(vec2(uRes.x/uRes.y,1.))*.5,1e-5);
 uv=.5+(fovRadial/(1.+clamp(uFov,-1.,1.)*.3*dot(fovRadial,fovRadial)))*max(length(vec2(uRes.x/uRes.y,1.))*.5,1e-5)/aspect;
 if(any(lessThan(uv,vec2(0)))||any(greaterThan(uv,vec2(1)))){o=vec4(0,0,0,1);return;}
 o=texture(uSrc,uCrop.xy+uv*(1.-uCrop.zw));
}`;
const COPY = `uniform sampler2D uSrc;void main(){o=texture(uSrc,v);}`;
// Color pass: everything that goes into a .cube export
const COLOR = `uniform sampler2D uImg,uCurve;uniform vec4 uCrop;
uniform float uExp,uCon,uHi,uSh,uWh,uBl,uBri,uTemp,uTint,uVib,uSat,uBlend,uBal,uRawExp,uRawHi,uRawSh,uRawGray,uRawOn;
uniform vec3 uCurveEnabled;
uniform vec3 uWb;
uniform highp sampler3D uLut;uniform float uLutN,uLutAmt;
uniform vec4 uColorFilters[5];uniform float uColorFilterCount,uColorFilterAmount,uColorFilterTolerance;
uniform vec3 uHsl[8],uGS,uGM,uGH,uGG,uPkA[8];uniform vec4 uGL,uPk[8];
vec3 rgb2hsv(vec3 c){vec4 K=vec4(0.,-1./3.,2./3.,-1.);vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));
vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r));float d=q.x-min(q.w,q.y);
return vec3(abs(q.z+(q.w-q.y)/(6.*d+1e-10)),d/(q.x+1e-10),q.x);}
vec3 hsv2rgb(vec3 c){vec3 p=abs(fract(c.xxx+vec3(1.,2./3.,1./3.))*6.-3.);return c.z*mix(vec3(1.),clamp(p-1.,0.,1.),c.y);}
vec4 C(float x,float row){return texture(uCurve,vec2(x*.99609+.00195,row));}
vec3 linearRgb(vec3 c){return mix(c/12.92,pow(max((c+.055)/1.055,vec3(0.)),vec3(2.4)),step(vec3(.04045),c));}
vec3 encodedRgb(vec3 c){return mix(12.92*c,1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,step(vec3(.0031308),c));}
float labF(float x){return x>.00885645168?pow(x,1./3.):7.787037*x+16./116.;}
float labInv(float x){float c=x*x*x;return c>.00885645168?c:(x-16./116.)/7.787037;}
vec3 rgbToLab(vec3 rgb){
 vec3 c=linearRgb(clamp(rgb,0.,1.));
 vec3 xyz=vec3(dot(c,vec3(.4124564,.3575761,.1804375)),dot(c,vec3(.2126729,.7151522,.072175)),dot(c,vec3(.0193339,.119192,.9503041)));
 vec3 f=vec3(labF(xyz.x/.95047),labF(xyz.y),labF(xyz.z/1.08883));
 return vec3((116.*f.y-16.)/100.,.5+(500.*(f.x-f.y))/256.,.5+(200.*(f.y-f.z))/256.);
}
vec3 labToRgb(vec3 lab){
 float L=lab.x*100.,a=(lab.y-.5)*256.,b=(lab.z-.5)*256.;
 float fy=(L+16.)/116.,fx=fy+a/500.,fz=fy-b/200.;
 vec3 xyz=vec3(.95047*labInv(fx),labInv(fy),1.08883*labInv(fz));
 vec3 c=vec3(dot(xyz,vec3(3.2404542,-1.5371385,-.4985314)),dot(xyz,vec3(-.969266,1.8760108,.041556)),dot(xyz,vec3(.0556434,-.2040259,1.0572252)));
 return clamp(encodedRgb(c),0.,1.);
}
vec4 rgbToCmyk(vec3 rgb){
 float k=1.-max(max(rgb.r,rgb.g),rgb.b),denom=1.-k;
 vec3 cmy=denom>1e-5?(vec3(1.)-rgb-k)/denom:vec3(0.);
 return vec4(clamp(cmy,0.,1.),clamp(k,0.,1.));
}
vec3 cmykToRgb(vec4 cmyk){return clamp((1.-cmyk.rgb)*(1.-cmyk.a),0.,1.);}
const float HC[8]=float[8](0.,.0833,.1667,.3333,.5,.6667,.75,.8333); // red..magenta
void main(){
 vec3 source=texture(uImg,uCrop.xy+v*(1.-uCrop.zw)).rgb;
 // White balance is applied to the untouched source before creative color edits.
 source*=uWb;
 // RAW compensation is gated by the 16-bit RAW source texture.
 if(uRawOn>.5){
  source*=exp2(uRawExp);
  float rawLum=max(luma(source),0.);
  float highlightMask=smoothstep(.35,1.0,rawLum);
  float recover=max(0.,uRawHi), lift=max(0.,-uRawHi);
  source=mix(source,source/(1.+max(source-vec3(.35),vec3(0.))*recover*2.),highlightMask);
  source=mix(source,source*(1.+max(source-vec3(.35),vec3(0.))*lift),highlightMask);
  // RAW Shadow Compensation
  float rawShadowMask = 1.0 - smoothstep(0.015, 0.45, rawLum);
  source *= exp2(uRawSh * rawShadowMask);
  float rawGrayMask = max(rawShadowMask, highlightMask);
  float rawSourceLuma = luma(source);
  source = vec3(rawSourceLuma) + (source - vec3(rawSourceLuma)) * (1.0 + uRawGray * rawGrayMask);
 }
 vec3 c=pow(max(source,vec3(0.)),vec3(2.2));
 c*=vec3(1.+.25*uTemp+.05*uTint,1.-.15*uTint,1.-.25*uTemp+.05*uTint)*exp2(uExp);
 c=pow(max(c,0.),vec3(1./2.2));
 c=pow(max(c,0.),vec3(exp2(-uBri*.7)));
 c=(c-.5)*(1.+uCon)+.5;

float L = clamp(luma(c), 0.0, 1.0);

// Smooth tonal selection masks
float shadowMask = 1.0 - smoothstep(0.05, 0.65, L);
float highlightMask = smoothstep(0.35, 0.95, L);

float blackMask = 1.0 - smoothstep(0.0, 0.30, L);
float whiteMask = smoothstep(0.70, 1.0, L);

// Combine tonal adjustments as exposure stops
float tonalStops =
    uSh * 0.7 * shadowMask +
    uHi * 0.7 * highlightMask +
    uBl * 0.4 * blackMask +
    uWh * 0.4 * whiteMask;

// Proportional RGB scaling preserves color relationships
c *= exp2(tonalStops);

 vec3 h=rgb2hsv(clamp(c,0.,1.)),a=vec3(0);float ws=0.;
 for(int i=0;i<8;i++){float d=abs(h.x-HC[i]);d=min(d,1.-d);float w=max(0.,1.-d/.17);a+=uHsl[i]*w;ws+=w;}
 for(int i=0;i<8;i++){float d=abs(h.x-uPk[i].x);d=min(d,1.-d);float w=uPk[i].w*max(0.,1.-d/.06);a+=uPkA[i]*w;ws+=w;} // picked colors
 a=a/max(ws,1.)*smoothstep(0.,.15,h.y);
 h.x=fract(h.x+a.x*.0833);h.y=clamp(h.y*(1.+a.y),0.,1.);h.z*=1.+a.z*.5;
 c=hsv2rgb(h);L=luma(c);
 c=mix(vec3(L),c,(1.+uSat)*(1.+uVib*(1.-h.y)));
 float Lg=pow(clamp(L,0.,1.),exp2(-uBal)),bw=mix(.15,.85,uBlend);
 float s=1.-smoothstep(0.,bw,Lg),hi=smoothstep(1.-bw,1.,Lg),m=max(0.,1.-s-hi);
 c+=uGS*s+uGM*m+uGH*hi+uGG+(uGL.x*s+uGL.y*m+uGL.z*hi+uGL.w)*.2;
 c=clamp(c,0.,1.);
 for(int i=0;i<5;i++){
  if(float(i)<uColorFilterCount){
   vec4 presetColor=uColorFilters[i];
   vec3 sourceLab=rgbToLab(c),targetLab=rgbToLab(presetColor.rgb);
   vec3 delta=sourceLab-targetLab;
   delta.yz*=256.;
   delta.x*=100.;
   float distance=length(delta);
   float match=1.-smoothstep(uColorFilterTolerance*.55,uColorFilterTolerance,distance);
   float strength=match*uColorFilterAmount;
   if(strength>0.){
    vec3 matchedLab=vec3(sourceLab.x,mix(sourceLab.yz,targetLab.yz,strength));
    c=labToRgb(matchedLab);
    float matte=presetColor.a*strength;
    c=clamp(c*(1.-matte*.08)+vec3(.035*matte),0.,1.);
   }
  }
 }
 if(uCurveEnabled.x>.5){
  c=vec3(C(c.r,.125).a,C(c.g,.125).a,C(c.b,.125).a); // global curve
  float lum=luma(c);c=clamp(c+vec3(C(lum,.375).a-lum),0.,1.); // luminance curve
  c=vec3(C(c.r,.125).r,C(c.g,.125).g,C(c.b,.125).b); // R, G, B curves
 }
 if(uCurveEnabled.y>.5){
  vec4 cmyk=rgbToCmyk(c);
  cmyk=vec4(C(cmyk.r,.625).r,C(cmyk.g,.625).g,C(cmyk.b,.625).b,C(cmyk.a,.625).a);
  c=cmykToRgb(cmyk);
 }
 if(uCurveEnabled.z>.5){
  vec3 lab=rgbToLab(c);
  lab=vec3(C(lab.x,.875).r,C(lab.y,.875).g,C(lab.z,.875).b);
  c=labToRgb(lab);
 }
 c=mix(c,texture(uLut,c*((uLutN-1.)/uLutN)+.5/uLutN).rgb,uLutAmt); // loaded .cube
 o=vec4(c,1);}`;
const BLUR = `uniform sampler2D uSrc;uniform vec2 uDir;
void main(){vec3 s=texture(uSrc,v).rgb*.227;
 s+=(texture(uSrc,v+uDir*1.385).rgb+texture(uSrc,v-uDir*1.385).rgb)*.316;
 s+=(texture(uSrc,v+uDir*3.231).rgb+texture(uSrc,v-uDir*3.231).rgb)*.07;o=vec4(s,1);}`;
const NR = `uniform sampler2D uSrc;uniform vec2 uRes;uniform float uAmt,uCol;
void main(){vec3 c=texture(uSrc,v).rgb;float L=luma(c),al=0.,wl=0.,wc=0.;vec3 ac=vec3(0);
 for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec2 d=vec2(x,y)/uRes;float g=-float(x*x+y*y)/6.;
  float l=luma(texture(uSrc,v+d).rgb),a=(l-L)/(.02+.15*uAmt),w=exp(g-a*a);al+=l*w;wl+=w;       // brightness noise, keeps edges
  vec3 s=texture(uSrc,v+d*2.5).rgb;float sl=luma(s),b=(sl-L)/.2,k=exp(g-b*b);ac+=(s-sl)*k;wc+=k;} // color blotches
 o=vec4(mix(L,al/wl,uAmt)+mix(c-L,ac/wc,uCol*min(1.,uAmt*4.)),1);}`;
const EXTRACT = `uniform sampler2D uSrc;uniform float uLo,uSoft;uniform vec2 uPx;
void main(){vec3 c=(texture(uSrc,v+uPx*vec2(-1,-1)).rgb+texture(uSrc,v+uPx*vec2(1,-1)).rgb
 +texture(uSrc,v+uPx*vec2(-1,1)).rgb+texture(uSrc,v+uPx*vec2(1,1)).rgb)*.25;
 o=vec4(c*smoothstep(uLo-uSoft,uLo+uSoft+1e-3,luma(c)),1);}`;
const MASK = `uniform sampler2D uMask;uniform vec4 uDp[8],uCrop;uniform vec2 uRes;uniform float uThr,uFeather,uEdgeFeather,uGrow,uNear,uFar;
void main(){vec2 maskUV=uCrop.xy+v*(1.-uCrop.zw);float m=texture(uMask,maskUV).r;
 vec2 maskRes=vec2(textureSize(uMask,0)),aspect=vec2(maskRes.y/maskRes.x,1.);
 if(uEdgeFeather>0.){vec2 featherOffset=aspect*vec2(.02*uEdgeFeather);float softened=m;
  for(int i=0;i<8;i++){float a=float(i)*.785;softened+=texture(uMask,maskUV+featherOffset*vec2(cos(a),sin(a))).r;}
  m=mix(m,softened/9.,clamp(uEdgeFeather,0.,1.));}
 vec2 e=abs(uGrow)*.015*aspect;
 for(int i=0;i<8;i++){float a=float(i)*.785;float t=texture(uMask,maskUV+e*vec2(cos(a),sin(a))).r;m=uGrow>0.?max(m,t):uGrow<0.?min(m,t):m;}
 float a=1.-smoothstep(uThr-uFeather,uThr+uFeather+1e-3,m);
 for(int i=0;i<8;i++){if(uDp[i].w<=0.)continue;vec2 d=(v-uDp[i].xy)*vec2(uRes.x/uRes.y,1.); // w = range (radius)
  a=mix(a,uDp[i].z,1.-smoothstep(uDp[i].w*.6,uDp[i].w+1e-3,length(d)));}
 o=vec4(clamp((a-uNear)/max(uFar-uNear,.001),0.,1.),0,0,1);}`; // output: blur amount
// Lens blur shapes -> blur amount (0 sharp, 1 full): 0 linear band, 1 ellipse, 2 point depth
const LENS = `uniform sampler2D uDepthMask;uniform vec2 uRes,uC;uniform float uMode,uSize,uTrans,uAng,uRatio,uUseDepth;uniform vec4 uDp[8];
void main(){vec2 p=(v-uC)*vec2(uRes.x/uRes.y,1.);float c=cos(uAng),s=sin(uAng);p=vec2(c*p.x+s*p.y,-s*p.x+c*p.y);float a;
 if(uMode<.5) a=smoothstep(uSize,uSize+uTrans+1e-3,abs(p.y));
 else if(uMode<1.5) a=smoothstep(uSize,uSize+uTrans+1e-3,length(p*vec2(1./uRatio,1.)));
 else{float ws=625.,ds=625.;for(int i=0;i<8;i++){if(uDp[i].w<.5)continue;vec2 d=(v-uDp[i].xy)*vec2(uRes.x/uRes.y,1.);
  float w=1./(dot(d,d)+1e-4);w*=w;ws+=w;ds+=w*uDp[i].z;}a=ds/ws;}
 if(uUseDepth>.5)a*=texture(uDepthMask,v).r;
 o=vec4(a,0,0,1);}`;
// Depth of field: lens-style disc blur driven by a blur-amount texture.
// Today the amount comes from the AI subject mask; later a depth map can feed the same uMask.
const DOF = `uniform sampler2D uSrc,uMask;uniform vec2 uRes;uniform float uRad,uFeather,uBokeh,uShow,uDirect;uniform float uTaps;
float amt(vec2 p){float mask=texture(uMask,p).r;if(uDirect>.5)return mask;float feather=max(uFeather,.001);return smoothstep(.5-feather*.5,.5+feather*.5,mask);} // direct lens mask, or thresholded 0 subject / 1 background depth mask
void main(){float a=amt(v);
 if(uShow>.5){o=vec4(vec3(1.-a),1);return;}
 vec3 c=texture(uSrc,v).rgb;if(a<.01){o=vec4(c,1);return;}
 vec3 acc=vec3(0);float ws=0.;vec2 asp=vec2(uRes.y/uRes.x,1.);
 for(int i=0;i<int(uTaps);i++){float r=sqrt((float(i)+.5)/uTaps),t=float(i)*2.39996;
  vec2 p=v+vec2(cos(t),sin(t))*r*uRad*a*asp;vec3 s=texture(uSrc,p).rgb;
  float highlight=smoothstep(.65,.98,luma(s));
  float w=amt(p)*(1.+uBokeh*3.*highlight)+1e-4; // background-only taps; boost highlights only
  acc+=s*w;ws+=w;}
 o=vec4(mix(c,acc/ws,a),1);}`;
// Final pass: perspective, sharpen and shader effects (not in .cube)
let dxTex = null,
  dxAsp = 1; // double exposure image
let brushTex = null,
  blankTex = null; // painted mask, and an empty 1x1 fallback
const FX = `uniform sampler2D uSrc,uBlur,uBloomT,uHalT,uGlowT,uTexT,uDehT;uniform mat3 uH;uniform vec2 uRes;uniform vec4 uCrop,uOutputCrop;uniform float uFov;
uniform float uSharp,uEdge,uStructure,uGlow,uTex,uGrain,uVig,uVigRound,uDehaze,uBloom,uHal,uHalGL,uHalDst,uHalShift,uCA,uCAFall,uCABal,uCAAna,uGrainSz,uVigSz,uVigFe,uDuo,uDuoBal,uDuoCon,uHdrScape,uHdrBlend,uHdrDetail;uniform vec4 uRed[8];uniform sampler2D uDx;uniform float uPix,uDrama,uDramaCl,uDramaDe,uFog,uFogH,uFogPatch,uDxA,uDxMode,uDxAsp;uniform vec3 uDuoA,uDuoB;
uniform vec3 uHalCol;uniform vec4 uSel[8],uSelA[8]; // sel: x,y,radius,active  adj: bright,contrast,sat,structure
uniform sampler2D uBrush,uMbMask,uSubjectMask;uniform float uMbAmt,uMbMode,uMbMaskMode,uMbSamples,uMbAng,uMbSize,uRelOn,uRelMethod,uBrushOn,uMaskExp,uMaskCon,uMaskSat,uMaskTemp,uMaskShow,uSubjectMaskOn,uSubjectMaskShow,uSubjectExp,uSubjectCon,uSubjectSat,uSubjectTemp,uBackgroundExp,uBackgroundCon,uBackgroundSat,uBackgroundTemp;uniform vec4 uRel1,uRel2,uRel3,uRelAmbient;uniform vec3 uRel1Color,uRel2Color,uRel3Color,uRelAmbientColor;uniform vec2 uRelCenter,uRelP1,uRelP2,uRelP3;uniform vec4 uGradOn,uGradInvert,uGradShow,uGradShape,uGradP1,uGradP2,uGradP3,uGradP4,uGradA1,uGradA2,uGradA3,uGradA4;uniform vec2 uMbC;
float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
float gradientCoverage(vec2 uv,vec4 points,float shape,float invert,vec2 aspect){
 vec2 p=(uv-points.xy)*aspect,d=(points.zw-points.xy)*aspect;float dd=dot(d,d),t=0.;
 if(dd>1e-6){
  if(shape<.5)t=dot(p,d)/dd;
  else if(shape<1.5)t=length(p)/sqrt(dd);
  else if(shape<2.5)t=max(abs(p.x)/max(abs(d.x),1e-4),abs(p.y)/max(abs(d.y),1e-4));
  else t=abs(dot(p,d))/dd;
  float mask=1.-smoothstep(0.,1.,t);
  return invert>.5?1.-mask:mask;
 }
 return 0.;
}
vec3 adjustGradient(vec3 color,float mask,vec4 adjustment){
 vec3 adjusted=color*exp2(adjustment.x*2.);
 adjusted=(adjusted-.5)*(1.+adjustment.y)+.5;
 adjusted=mix(vec3(luma(adjusted)),adjusted,max(0.,1.+adjustment.z));
 adjusted*=vec3(1.+adjustment.w*.25,1.,1.-adjustment.w*.25);
 return mix(color,adjusted,mask);
}
vec3 rotateRelightHue(vec3 color,float angle){
 float c=cos(angle),s=sin(angle);
 mat3 yiq=mat3(.299,.596,.211,.587,-.274,-.523,.114,-.322,.312);
 mat3 inverseYiq=mat3(1.,1.,1.,.956,-.272,-1.106,.621,-.647,1.703);
 vec3 yiqColor=yiq*color;
 return inverseYiq*vec3(yiqColor.x,yiqColor.y*c-yiqColor.z*s,yiqColor.y*s+yiqColor.z*c);
}
vec3 relightColor(float warmth,float hue,float saturation){
 vec3 cool=vec3(.06,.18,1.),warm=vec3(1.,.08,.015);
 vec3 light=rotateRelightHue(mix(cool,warm,clamp(warmth,0.,1.)),hue*.01745329252);
 return mix(vec3(luma(light)),light,clamp(saturation,0.,1.));
}
float relightSpot(vec2 uv,vec2 center,vec2 aspect,float radius,float softness){
 float dist=length((uv-center)*aspect);
 float edge=max(radius*clamp(softness,0.,1.),.001);
 return 1.-smoothstep(max(0.,radius-edge),radius,dist);
}
float relightCenterField(vec2 uv,vec2 center,vec2 aspect,float radius,float softness){
 float frameRadius=length(vec2(aspect.x*.5,.5));
 float range=frameRadius*mix(.35,1.25,clamp(radius,0.,1.));
 float dist=length((uv-center)*aspect);
 float edge=max(range*clamp(softness,0.,1.),.001);
 return 1.-smoothstep(max(0.,range-edge),range,dist);
}
void main(){
 vec2 frameV=uOutputCrop.xy+v*uOutputCrop.zw;
 vec3 q=uH*vec3(frameV*2.-1.,1.);vec2 uv=q.xy/q.z*.5+.5;
 vec2 fovAspect=vec2(uRes.x/uRes.y,1.),fovRadial=(uv-.5)*fovAspect/max(length(vec2(uRes.x/uRes.y,1.))*.5,1e-5);
 uv=.5+(fovRadial/(1.+clamp(uFov,-1.,1.)*.3*dot(fovRadial,fovRadial)))*max(length(vec2(uRes.x/uRes.y,1.))*.5,1e-5)/fovAspect;
 if(any(lessThan(uv,vec2(0)))||any(greaterThan(uv,vec2(1)))){o=vec4(0,0,0,1);return;}
 vec2 px=1./uRes,r=uv-.5,asp=vec2(uRes.x/uRes.y,1.);
 float caFalloff=uCAFall<=.0001?1.:pow(clamp(length(r)*1.414,0.,1.),uCAFall);
 vec2 off=r*vec2(1.+uCAAna,1.-.5*uCAAna)*uCA*.015*caFalloff;   // UI falloff: 0 = less, 200 = normal, 400 = more edge falloff
 vec3 c=vec3(texture(uSrc,uv+off*(1.+uCABal)).r,texture(uSrc,uv).g,texture(uSrc,uv-off*(1.-uCABal)).b);
 vec3 n=texture(uSrc,uv+vec2(px.x,0)).rgb+texture(uSrc,uv-vec2(px.x,0)).rgb
       +texture(uSrc,uv+vec2(0,px.y)).rgb+texture(uSrc,uv-vec2(0,px.y)).rgb;
 vec3 b=texture(uBlur,uv).rgb;
 if(uSharp>=0.) c+=(c*4.-n)*uSharp; // sharpen
 else { float k=-uSharp; c=mix(c,mix((c+n)*.2,b,max(0.,k*2.-1.)),min(1.,k*2.)); } // blur: soft first, then wide
 if(uEdge>0.) c+=(c*4.-n)*uEdge*clamp(length(n*.25-c)*8.,0.,1.); // sharpen edges only
 if(uStructure>0.) c+=(c-b)*uStructure*1.5; // local contrast / structure
 c+=(c-texture(uTexT,uv).rgb)*uTex;
 vec3 dh=texture(uDehT,uv).rgb;float hz=uDehaze*min(dh.r,min(dh.g,dh.b))*.9;c=(c-hz)/max(1.-hz,.1);
 for(int i=0;i<8;i++){if(uSel[i].w<.5)continue;   // selective points: distance + color similarity
  vec3 pc=texture(uBlur,uSel[i].xy).rgb;
  float w=(1.-smoothstep(0.,uSel[i].z,distance(uv*asp,uSel[i].xy*asp)))*exp(-8.*dot(c-pc,c-pc));
  vec4 A=uSelA[i]*w;
  c=(c+A.x*.3-.5)*(1.+A.y)+.5;c=mix(vec3(luma(c)),c,1.+A.z);c+=(c-b)*A.w*1.5;}
 if(uMbAmt>0.){ // motion blur: linear, radial, zoom, spin
  vec2 ctr=(uv-uMbC)*asp,dir=normalize(ctr+vec2(1e-5,0.));
  vec2 lin=vec2(cos(uMbAng*3.14159/180.),sin(uMbAng*3.14159/180.));
  vec3 acc=c;float ws=1.;
  float taps=max(1.,uMbSamples);
  for(int i=1;i<=8;i++){if(float(i)>taps)break;float t=float(i)/taps;vec2 sp=uv;
   if(uMbMode<.5) sp=uv+lin*t*uMbAmt*(.2+uMbSize)*.12;
   else if(uMbMode<1.5) sp=uv+dir*t*uMbAmt*(.2+uMbSize)*.12/asp;
   else if(uMbMode<2.5) sp=uv+ctr*t*uMbAmt*(.3+uMbSize*1.5)/asp;
   else {float a=t*uMbAmt*1.5;sp=uMbC+vec2(cos(a)*ctr.x-sin(a)*ctr.y,sin(a)*ctr.x+cos(a)*ctr.y)/asp;}
   float w=1.-t*.75;acc+=texture(uSrc,sp).rgb*w;ws+=w;}
  vec3 blurred=acc/ws;
  if(uMbMaskMode>.5){
   float background=texture(uMbMask,uv).r;
   float selected=uMbMaskMode<1.5?background:1.-background;
   c=mix(c,blurred,selected);
  }else c=blurred;}
 if(uRelOn>.5){
  float a1=relightSpot(uv,uRelP1,asp,uRel1.y,uRel1.z);
  float a2=relightSpot(uv,uRelP2,asp,uRel2.y,uRel2.z);
  float a3=relightSpot(uv,uRelP3,asp,uRel3.y,uRel3.z);
  if(uRelMethod>.5){
   a1=.25+.75*max(a1,relightCenterField(uv,uRelCenter,asp,uRel1.y,uRel1.z));
   a2=.25+.75*max(a2,relightCenterField(uv,uRelCenter,asp,uRel2.y,uRel2.z));
   a3=.25+.75*max(a3,relightCenterField(uv,uRelCenter,asp,uRel3.y,uRel3.z));
  }
  vec3 light1=relightColor(uRel1.w,uRel1Color.x,uRel1Color.y);
  vec3 light2=relightColor(uRel2.w,uRel2Color.x,uRel2Color.y);
  vec3 light3=relightColor(uRel3.w,uRel3Color.x,uRel3Color.y);
  c+=light1*max(uRel1.x,0.)*a1*uRel1Color.z*1.2;c*=1.-max(-uRel1.x,0.)*a1*uRel1Color.z*.7;
  c+=light2*max(uRel2.x,0.)*a2*uRel2Color.z*1.2;c*=1.-max(-uRel2.x,0.)*a2*uRel2Color.z*.7;
  c+=light3*max(uRel3.x,0.)*a3*uRel3Color.z*1.2;c*=1.-max(-uRel3.x,0.)*a3*uRel3Color.z*.7;
  vec3 ambient=relightColor(uRelAmbient.w,uRelAmbientColor.x,uRelAmbientColor.y);
  float ambientAmount=.25+.75*relightCenterField(uv,uRelCenter,asp,uRelAmbient.y,uRelAmbient.z);
  c+=ambient*max(uRelAmbient.x,0.)*ambientAmount*uRelAmbientColor.z*.9;
  c*=1.-max(-uRelAmbient.x,0.)*ambientAmount*uRelAmbientColor.z*.7;
 }
 c+=texture(uBloomT,uv).rgb*uBloom*2.;
 float hd=1.-smoothstep(uHalDst-.15,uHalDst+.15,luma(c));   // tones that receive halation
 c+=uHalCol*(luma(texture(uHalT,uv).rgb)*hd+uHalShift*.1)*uHal*3.*mix(.4+1.2*hash(uv*uRes+7.),1.,uHalGL);
 c=1.-(1.-c)*(1.-texture(uGlowT,uv).rgb*uGlow*.5);
 for(int i=0;i<8;i++){if(uRed[i].z<=0.)continue;
  float m=1.-smoothstep(uRed[i].z*.7,uRed[i].z,distance(uv*asp,uRed[i].xy*asp));
  float other=(c.g+c.b)*.5,red=smoothstep(.02,.15,c.r-max(c.g,c.b)); // only reddish pixels
  c=mix(c,vec3(other)*(1.-.6*uRed[i].w),m*red);}
 if(uPix>0.){float s=1.+uPix*uRes.y*.05;c=texture(uSrc,(floor(uv*uRes/s)+.5)*s/uRes).rgb;} // block size follows photo height
 if(uDxA>0.){vec2 d=uv-.5;float k=asp.x/uDxAsp;if(k>1.)d.y/=k;else d.x*=k; // cover the photo
  vec3 e=texture(uDx,vec2(d.x+.5,.5-d.y)).rgb;
  vec3 m=uDxMode<.5?1.-(1.-c)*(1.-e):uDxMode<1.5?max(c,e):uDxMode<2.5?min(c,e):min(c+e,1.);c=mix(c,m,uDxA);}
 if(uDrama>0.){vec3 h=c+(texture(uSrc,uv).rgb-texture(uBlur,uv).rgb)*uDramaCl*2.;h=clamp(h,0.,1.);
  h=mix(h,h*h*(3.-2.*h),.8);h=mix(h,vec3(luma(h)),uDramaDe);c=mix(c,h,uDrama);}
 if(uFog>0.){float n=vnoise(uv*asp*4.)*.65+vnoise(uv*asp*11.)*.35;
  float f=uFog*(1.-smoothstep(uFogH-.3,uFogH+.3,uv.y))*(1.-uFogPatch*n);c=mix(c,vec3(.82,.85,.88),f);}
 if(uHdrScape>0.){
  vec3 tone=clamp(c,0.,1.);
  vec3 dark=tone/(1.+tone*.8);
  vec3 light=1.-(1.-tone)/(1.+(1.-tone)*.8);
  tone=mix(dark,light,clamp(uHdrBlend,0.,1.));
  tone=clamp(tone+(c-texture(uBlur,uv).rgb)*(.2+uHdrDetail*1.2),0.,1.);
  c=mix(c,tone,clamp(uHdrScape,0.,1.));
 }
 c=mix(c,mix(uDuoA,uDuoB,clamp((luma(c)-.5)*(1.+uDuoCon*2.)+.5+uDuoBal*.5,0.,1.)),uDuo);
 vec2 maskUv=uCrop.xy+uv*(1.-uCrop.zw);
 float brush=texture(uBrush,maskUv).r;
 if(uBrushOn>0.){ // Brush Mask adjustments remain independent
  vec3 mc=c*exp2(uMaskExp*2.);
  mc=(mc-.5)*(1.+uMaskCon)+.5;mc=mix(mc,vec3(luma(mc)),1.+uMaskSat);
  mc*=vec3(1.+uMaskTemp*.25,1.,1.-uMaskTemp*.25);
  c=mix(c,mc,brush);}
 if(uGradOn.x>.5){float m=gradientCoverage(uv,uGradP1,uGradShape.x,uGradInvert.x,asp);c=adjustGradient(c,m,uGradA1);if(uGradShow.x>.5)c=mix(c,vec3(.2,.8,.45),m*.6);}
 if(uGradOn.y>.5){float m=gradientCoverage(uv,uGradP2,uGradShape.y,uGradInvert.y,asp);c=adjustGradient(c,m,uGradA2);if(uGradShow.y>.5)c=mix(c,vec3(.45,.75,1.),m*.6);}
 if(uGradOn.z>.5){float m=gradientCoverage(uv,uGradP3,uGradShape.z,uGradInvert.z,asp);c=adjustGradient(c,m,uGradA3);if(uGradShow.z>.5)c=mix(c,vec3(1.,.65,.3),m*.6);}
 if(uGradOn.w>.5){float m=gradientCoverage(uv,uGradP4,uGradShape.w,uGradInvert.w,asp);c=adjustGradient(c,m,uGradA4);if(uGradShow.w>.5)c=mix(c,vec3(.85,.45,.95),m*.6);}
 if(uSubjectMaskOn>.5){
  float subject=1.-texture(uSubjectMask,uv).r;
  vec3 sm=c*exp2(uSubjectExp*2.);sm=(sm-.5)*(1.+uSubjectCon)+.5;
  sm=mix(vec3(luma(sm)),sm,max(0.,1.+uSubjectSat));sm*=vec3(1.+uSubjectTemp*.25,1.,1.-uSubjectTemp*.25);
  vec3 bm=c*exp2(uBackgroundExp*2.);bm=(bm-.5)*(1.+uBackgroundCon)+.5;
  bm=mix(vec3(luma(bm)),bm,max(0.,1.+uBackgroundSat));bm*=vec3(1.+uBackgroundTemp*.25,1.,1.-uBackgroundTemp*.25);
  c=mix(c,bm,1.-subject);c=mix(c,sm,subject);
  if(uSubjectMaskShow>.5)c=mix(c,vec3(.95,.45,.12),subject*.55);
 }
 if(uMaskShow>.5) c=mix(c,vec3(.2,.6,1.),brush*.6);
 float vigAspect=mix(1.,asp.x,clamp(uVigRound,0.,1.));
 float vigDistance=length(r*vec2(vigAspect,1.))*2./sqrt(vigAspect*vigAspect+1.);
 c*=max(0.,1.+uVig*smoothstep(uVigSz,uVigSz+uVigFe+1e-3,vigDistance));
 c+=(hash(floor(uv*uRes/uGrainSz))-.5)*uGrain*.15;
 o=vec4(clamp(c,0.,1.),1);}`;
// Best-effort screen-space preview; LMC's proprietary capture pipeline is not reproduced.
const LMC_FX = `uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uStrength,uSaturation,uRedGain,uGreenGain;
uniform float uSharpA,uSharpB,uSharpEdge,uLumaNoise,uLumaA,uLumaB,uChromaA,uChromaB;
uniform float uCg1,uCg2,uCg3,uCg4,uCg5,uCg6,uCg7,uCg8,uCg9,uCg10;
uniform float uCctSat,uCctRed,uCctGreen,uCctBlue;
uniform float uHue,uHueRed,uHueGreen,uHueBlue;
vec3 rgbToYcc(vec3 c){
  float y=dot(c,vec3(.2126,.7152,.0722));
  return vec3(y,(c.b-y)/1.8556,(c.r-y)/1.5748);
}
vec3 yccToRgb(vec3 c){
  float r=c.x+1.5748*c.z,b=c.x+1.8556*c.y;
  return vec3(r,(c.x-.2126*r-.0722*b)/.7152,b);
}
vec3 rgbToHsv(vec3 c){
  vec4 K=vec4(0.,-1./3.,2./3.,-1.);
  vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));
  vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r));
  float d=q.x-min(q.w,q.y),e=1e-10;
  return vec3(abs(q.z+(q.w-q.y)/(6.*d+e)),d/(q.x+e),q.x);
}
vec3 hsvToRgb(vec3 c){
  vec3 p=abs(fract(c.xxx+vec3(0.,2./3.,1./3.))*6.-3.);
  return c.z*mix(vec3(1.),clamp(p-1.,0.,1.),c.y);
}
float hueDistance(float a,float b){return abs(fract(a-b+.5)-.5);}
float hueBand(float h,float center){return 1.-smoothstep(.025,.11,hueDistance(h,center));}
// CG1-10 are approximated as hue-sector chroma gains; their proprietary mapping is unknown.
float cgGain(float h){
  float w1=hueBand(h,0.),w2=hueBand(h,.1),w3=hueBand(h,.2),w4=hueBand(h,.3),w5=hueBand(h,.4);
  float w6=hueBand(h,.5),w7=hueBand(h,.6),w8=hueBand(h,.7),w9=hueBand(h,.8),w10=hueBand(h,.9);
  float total=w1+w2+w3+w4+w5+w6+w7+w8+w9+w10;
  float adjustment=w1*(uCg1-1.)+w2*(uCg2-1.)+w3*(uCg3-1.)+w4*(uCg4-1.)+w5*(uCg5-1.)
    +w6*(uCg6-1.)+w7*(uCg7-1.)+w8*(uCg8-1.)+w9*(uCg9-1.)+w10*(uCg10-1.);
  return max(0.,1.+adjustment/max(total,1e-5));
}
void main(){
  vec3 original=texture(uSrc,v).rgb;
  vec3 center=rgbToYcc(original),sum=center,detailSum=center;
  float total=1.,detailTotal=1.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    if(x==0&&y==0)continue;
    vec2 offset=vec2(float(x),float(y))*uTexel;
    vec3 sampleYcc=rgbToYcc(texture(uSrc,clamp(v+offset,vec2(0.),vec2(1.))).rgb);
    float spatial=(x==0||y==0)?1.:.70710678;
    float weight=spatial*exp(-abs(sampleYcc.x-center.x)*24.);
    sum+=sampleYcc*weight;total+=weight;
    detailSum+=sampleYcc*spatial;detailTotal+=spatial;
  }
  vec3 average=sum/total,detailAverage=detailSum/detailTotal;
  float lumaDenoise=max(0.,(uLumaNoise-1.)*.45+(uLumaA-1.)*.3+(uLumaB-1.)*.25);
  float chromaDenoise=max(0.,(uChromaA-1.)*.5+(uChromaB-1.)*.5);
  float edge=smoothstep(.008,.06,abs(center.x-average.x));
  float lumaAmount=clamp(1.-exp(-lumaDenoise*1.1),0.,.97);
  float chromaAmount=clamp(1.-exp(-chromaDenoise*1.1),0.,.98);
  center.x=mix(center.x,average.x,lumaAmount*(1.-edge*.9));
  center.yz=mix(center.yz,average.yz,chromaAmount*(1.-edge*.5));
  float sharpAmount=clamp((uSharpA-1.)*.7+(uSharpB-1.)*.3+(uSharpEdge-1.)*.2,-1.,3.);
  float highpass=center.x-detailAverage.x;
  float detailMask=smoothstep(.04,.12,abs(highpass));
  center.x=clamp(center.x+clamp(highpass*sharpAmount*detailMask,-.08,.08),0.,1.);
  vec3 gains=vec3(max(uRedGain,0.),max(uGreenGain,0.),1.);
  // Normalize boosts before applying them so channel gains retain highlight headroom.
  gains/=max(1.,max(gains.r,max(gains.g,gains.b)));
  vec3 balanced=clamp(yccToRgb(center),0.,1.)*gains;
  vec3 hsv=rgbToHsv(max(balanced,vec3(0.)));
  float redMask=1.-smoothstep(.035,.18,hueDistance(hsv.x,0.));
  float greenMask=1.-smoothstep(.035,.18,hueDistance(hsv.x,1./3.));
  float blueMask=1.-smoothstep(.035,.18,hueDistance(hsv.x,2./3.));
  hsv.y=clamp(hsv.y*max(uSaturation,0.)*max(uCctSat,0.)
    *mix(1.,max(uCctRed,0.),redMask)
    *mix(1.,max(uCctGreen,0.),greenMask)
    *mix(1.,max(uCctBlue,0.),blueMask)
    *max(cgGain(hsv.x),0.),0.,1.);
  float hueShift=uHue+uHueRed*redMask+uHueGreen*greenMask+uHueBlue*blueMask;
  hsv.x=fract(hsv.x+hueShift/360.);
  vec3 processed=hsvToRgb(hsv);
  o=vec4(clamp(mix(original,processed,clamp(uStrength,0.,1.)),0.,1.),texture(uSrc,v).a);
}`;
// Soft proof: treat the rendered result as sRGB, convert to the output profile with
// relative colorimetric intent, clip to that profile's gamut, then convert back
// to the assumed sRGB display.  This is a preview-only pass; exports read the
// unproofed FX texture instead of the canvas.
const PROOF = `uniform sampler2D uSrc;
uniform mat3 uSrcToXYZ,uXYZToSrc,uXYZToDst,uDstToXYZ;
uniform float uDstTF,uDstGamma,uDstInvGamma;
vec3 srgbDecode(vec3 c){
  vec3 lo=c/12.92;
  vec3 hi=pow(max((c+.055)/1.055,0.),vec3(2.4));
  return mix(lo,hi,step(vec3(.04045),c));}
vec3 srgbEncode(vec3 c){
  c=max(c,0.);
  vec3 lo=c*12.92;
  vec3 hi=1.055*pow(c,vec3(1./2.4))-.055;
  return mix(lo,hi,step(vec3(.0031308),c));}
vec3 bt709Decode(vec3 c){
  vec3 lo=c/4.5;
  vec3 hi=pow(max((c+.099)/1.099,0.),vec3(1./.45));
  return mix(lo,hi,step(vec3(.081),c));}
vec3 bt709Encode(vec3 c){
  c=max(c,0.);
  vec3 lo=4.5*c;
  vec3 hi=1.099*pow(c,vec3(.45))-.099;
  return mix(lo,hi,step(vec3(.018),c));}
vec3 proPhotoDecode(vec3 c){
  vec3 lo=c/16.;
  vec3 hi=pow(max(c,0.),vec3(1.8));
  return mix(lo,hi,step(vec3(1./32.),c));}
vec3 proPhotoEncode(vec3 c){
  c=max(c,0.);
  vec3 lo=c*16.;
  vec3 hi=pow(c,vec3(1./1.8));
  return mix(lo,hi,step(vec3(1./512.),c));}
vec3 dstDecode(vec3 c){
  if(uDstTF<.5) return srgbDecode(c);
  if(uDstTF<1.5) return bt709Decode(c);
  if(uDstTF<2.5) return pow(max(c,0.),vec3(uDstGamma));
  return proPhotoDecode(c);}
vec3 dstEncode(vec3 c){
  if(uDstTF<.5) return srgbEncode(c);
  if(uDstTF<1.5) return bt709Encode(c);
  if(uDstTF<2.5) return pow(max(c,0.),vec3(uDstInvGamma));
  return proPhotoEncode(c);}
void main(){
  vec3 s=clamp(texture(uSrc,v).rgb,0.,1.);
  vec3 xyz=uSrcToXYZ*srgbDecode(s);       // sRGB -> XYZ (D65)
  vec3 d=uXYZToDst*xyz;                   // XYZ -> output linear RGB
  d=clamp(d,0.,1.);                       // relative colorimetric gamut clip
  vec3 e=dstEncode(d);                    // output profile encoding
  vec3 back=uDstToXYZ*dstDecode(e);       // output profile -> XYZ (D65)
  vec3 disp=uXYZToSrc*back;               // XYZ -> sRGB display
  o=vec4(srgbEncode(clamp(disp,0.,1.)),texture(uSrc,v).a);}`;
// Snapshot downsample: averages an 8x8 footprint so scope/histogram data is not
// point-sampled from a multi-megapixel unproofed texture.
const DOWN = `uniform sampler2D uSrc;uniform vec2 uSrcRes,uStep;
void main(){
  vec2 st=uStep;
  if(st.x<=1.01&&st.y<=1.01){o=vec4(texture(uSrc,v).rgb,1);return;}
  vec3 acc=vec3(0.);
  for(int y=0;y<8;y++)for(int x=0;x<8;x++){
    vec2 off=(vec2(float(x)+.5,float(y)+.5)/8.-.5)*st/uSrcRes;
    acc+=texture(uSrc,v+off).rgb;
  }
  o=vec4(acc/64.,1);}`;

function shader(t, s) {
  const x = gl.createShader(t);
  gl.shaderSource(x, s);
  gl.compileShader(x);
  if (!gl.getShaderParameter(x, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(x));
  return x;
}
function program(fs) {
  const p = gl.createProgram();
  gl.attachShader(p, shader(gl.VERTEX_SHADER, VS));
  gl.attachShader(p, shader(gl.FRAGMENT_SHADER, HEAD + fs));
  gl.bindAttribLocation(p, 0, "p");
  gl.linkProgram(p);
  const u = {};
  for (
    let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    i < n;
    i++
  ) {
    const a = gl.getActiveUniform(p, i);
    u[a.name.replace("[0]", "")] = gl.getUniformLocation(p, a.name);
  }
  return { p, u };
}
function texParams(f) {
  for (const [k, v] of [
    [gl.TEXTURE_MIN_FILTER, f],
    [gl.TEXTURE_MAG_FILTER, f],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ])
    gl.texParameteri(gl.TEXTURE_2D, k, v);
}
function target(w, h, byte = false) {
  // float render target when supported (no banding); byte = 8-bit display copy
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    byte ? gl.RGBA8 : ext ? gl.RGBA16F : gl.RGBA8,
    w,
    h,
    0,
    gl.RGBA,
    byte || !ext ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT,
    null,
  );
  texParams(gl.LINEAR);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    t,
    0,
  );
  return { t, fb, w, h };
}
function free(x) {
  if (x) {
    gl.deleteTexture(x.t);
    gl.deleteFramebuffer(x.fb);
  }
}
function freeProofRT() {
  if (proofRT) {
    free(proofRT);
    proofRT = null;
  }
}
function ensureProofRT() {
  // full-size 8-bit copy of the unproofed result; only allocated while
  // soft proofing is enabled, and rebuilt when the canvas size changes
  const w = cv.width,
    h = cv.height;
  if (!proofRT || proofRT.w !== w || proofRT.h !== h) {
    freeProofRT();
    proofRT = target(w, h, true);
  }
  return proofRT;
}
function readTarget(rt) {
  // RGBA8 render target -> top-down ImageData for createImageBitmap
  const w = rt.w,
    h = rt.h,
    px = new Uint8ClampedArray(w * h * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fb);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const row = new Uint8ClampedArray(w * 4);
  for (let y = 0; y < h >> 1; y++) {
    const a = y * w * 4,
      b = (h - 1 - y) * w * 4;
    row.set(px.subarray(a, a + w * 4));
    px.copyWithin(a, b, b + w * 4);
    px.set(row, b);
  }
  return new ImageData(px, w, h);
}
async function captureBitmap(size) {
  // Snapshots are the unproofed image used by exports, scopes and analysis.
  // When soft proofing is on, read from the unproofed FX texture instead of
  // the proofed display canvas.
  const s = size ? Math.min(1, size / Math.max(cv.width, cv.height)) : 1;
  const w = Math.max(1, Math.round(cv.width * s)),
    h = Math.max(1, Math.round(cv.height * s));
  if (!proofOn || !proofRT)
    return createImageBitmap(cv, {
      resizeWidth: w,
      resizeHeight: h,
      resizeQuality: "high",
    });
  if (w === proofRT.w && h === proofRT.h)
    return createImageBitmap(readTarget(proofRT));
  // progressive halves keep the downscale well filtered for scope/analysis
  // snapshots; each pass samples an 8x8 footprint of at most 2x2 pixels
  let src = proofRT,
    sw = proofRT.w,
    sh = proofRT.h,
    owned = false;
  while (sw > w * 2 || sh > h * 2) {
    const nw = Math.max(w, Math.ceil(sw / 2)),
      nh = Math.max(h, Math.ceil(sh / 2)),
      t2 = target(nw, nh, true);
    draw(
      prog.down,
      t2,
      { uSrc: src.t },
      { uSrcRes: [sw, sh], uStep: [sw / nw, sh / nh] },
    );
    if (owned) free(src);
    src = t2;
    sw = nw;
    sh = nh;
    owned = true;
  }
  let out = src;
  if (sw !== w || sh !== h) {
    out = target(w, h, true);
    draw(
      prog.down,
      out,
      { uSrc: src.t },
      { uSrcRes: [sw, sh], uStep: [sw / w, sh / h] },
    );
    if (owned) free(src);
    owned = true;
  }
  const data = readTarget(out);
  if (owned) free(out);
  return createImageBitmap(data);
}
async function captureBeforeBitmap(size) {
  const scale = size ? Math.min(1, size / Math.max(cv.width, cv.height)) : 1;
  const w = Math.max(1, Math.round(cv.width * scale)),
    h = Math.max(1, Math.round(cv.height * scale));
  const out = target(w, h, true);
  // Keep the original preview aligned with the edited preview's Perspective transform.
  draw(
    prog.before,
    out,
    { uSrc: imgTex },
    {
      uCrop: cropCut,
      uOutputCrop: outputCropUV(),
      uH: perspective(),
      uRes: [Math.max(1, Math.round(imgW * S)), Math.max(1, Math.round(imgH * S))],
      uFov: P.fovOn ? P.fov : 0,
    },
  );
  const bitmap = await createImageBitmap(readTarget(out));
  free(out);
  return bitmap;
}
function draw(pr, out, texs, uni) {
  gl.useProgram(pr.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null);
  gl.viewport(0, 0, out ? out.w : cv.width, out ? out.h : cv.height);
  let i = 0;
  for (const k in texs) {
    gl.activeTexture(gl.TEXTURE0 + i);
    const x = texs[k];
    gl.bindTexture(x.t3 ? gl.TEXTURE_3D : gl.TEXTURE_2D, x.t3 || x);
    gl.uniform1i(pr.u[k], i++);
  }
  for (const k in uni) {
    const l = pr.u[k],
      x = uni[k];
    if (l == null || x == null) continue;
    if (typeof x === "number") gl.uniform1f(l, x);
    else if (x.length === 9) gl.uniformMatrix3fv(l, true, x);
    else if (x.length === 2) gl.uniform2fv(l, x);
    else if (x.length === 4 || x.v4) gl.uniform4fv(l, x.v4 || x);
    else gl.uniform3fv(l, x);
  }
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function curve(pts) {
  // monotone cubic spline (Fritsch-Carlson): passes through every point, never overshoots -> 256 samples
  pts = [...pts].sort((a, b) => a[0] - b[0]);
  const n = pts.length,
    o = new Float32Array(256);
  if (n < 2) {
    for (let i = 0; i < 256; i++) o[i] = i / 255;
    return o;
  }
  const dx = [],
    s = [],
    m = new Array(n);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0];
    s[i] = dx[i] > 1e-6 ? (pts[i + 1][1] - pts[i][1]) / dx[i] : 0;
  }
  m[0] = s[0];
  m[n - 1] = s[n - 2];
  for (let i = 1; i < n - 1; i++)
    m[i] = s[i - 1] * s[i] <= 0 ? 0 : (s[i - 1] + s[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    // limit tangents so the curve stays monotone between points
    if (Math.abs(s[i]) < 1e-9) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / s[i],
      b = m[i + 1] / s[i],
      h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * s[i];
      m[i + 1] = t * b * s[i];
    }
  }
  for (let i = 0, j = 0; i < 256; i++) {
    const x = i / 255;
    while (j < n - 2 && x > pts[j + 1][0]) j++;
    const d = dx[j] || 1e-6,
      t = Math.min(Math.max((x - pts[j][0]) / d, 0), 1),
      t2 = t * t,
      t3 = t2 * t;
    const y =
      (2 * t3 - 3 * t2 + 1) * pts[j][1] +
      (t3 - 2 * t2 + t) * d * m[j] +
      (-2 * t3 + 3 * t2) * pts[j + 1][1] +
      (t3 - t2) * d * m[j + 1];
    o[i] = Math.min(1, Math.max(0, y));
  }
  return o;
}
function updateCurve() {
  const c = mergeCurveState(D.curves, P.curves);
  P.curves = c;
  const rgb = c.rgb,
    cmyk = c.cmyk,
    lab = c.lab,
    r = curve(rgb.r),
    g = curve(rgb.g),
    b = curve(rgb.b),
    a = curve(rgb.master),
    l = curve(rgb.lum),
    cyan = curve(cmyk.c),
    magenta = curve(cmyk.m),
    yellow = curve(cmyk.y),
    black = curve(cmyk.k),
    lightness = curve(lab.l),
    labA = curve(lab.a),
    labB = curve(lab.b),
    d = new Float32Array(4096);
  for (let i = 0; i < 256; i++) {
    d.set([r[i], g[i], b[i], a[i]], i * 4);
    d.set([l[i], l[i], l[i], l[i]], 1024 + i * 4);
    d.set([cyan[i], magenta[i], yellow[i], black[i]], 2048 + i * 4);
    d.set([lightness[i], labA[i], labB[i], 1], 3072 + i * 4);
  }
  gl.bindTexture(gl.TEXTURE_2D, curveTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 4, 0, gl.RGBA, gl.FLOAT, d);
}

function mergeCurveState(current, incoming) {
  const value = incoming && typeof incoming === "object" ? incoming : {};
  const hasSpaces = value.rgb || value.cmyk || value.lab;
  const legacyRgb = hasSpaces ? {} : value;
  const hasLegacyRgb = ["master", "lum", "r", "g", "b"].some((key) =>
    Array.isArray(legacyRgb[key]),
  );
  const rgbPatch = {};
  for (const key of ["master", "lum", "r", "g", "b"]) {
    const points = hasSpaces ? value.rgb?.[key] : legacyRgb[key];
    if (Array.isArray(points)) rgbPatch[key] = points;
  }
  const rgb = { ...current.rgb, ...rgbPatch };
  const cmyk = { ...current.cmyk };
  for (const key of ["c", "m", "y", "k"])
    if (Array.isArray(value.cmyk?.[key])) cmyk[key] = value.cmyk[key];
  const lab = { ...current.lab };
  for (const key of ["l", "a", "b"])
    if (Array.isArray(value.lab?.[key])) lab[key] = value.lab[key];
  const mode = ["rgb", "cmyk", "lab"].includes(value.mode)
    ? value.mode
    : hasLegacyRgb
      ? "rgb"
      : current.mode || "rgb";
  const enabled = {
    rgb: current.enabled?.rgb ?? current.mode === "rgb",
    cmyk: current.enabled?.cmyk ?? current.mode === "cmyk",
    lab: current.enabled?.lab ?? current.mode === "lab",
  };
  if (value.enabled && typeof value.enabled === "object") {
    for (const space of ["rgb", "cmyk", "lab"])
      if (typeof value.enabled[space] === "boolean")
        enabled[space] = value.enabled[space];
  } else if (["rgb", "cmyk", "lab"].includes(value.mode) || hasLegacyRgb) {
    enabled.rgb = mode === "rgb";
    enabled.cmyk = mode === "cmyk";
    enabled.lab = mode === "lab";
  }
  return {
    mode,
    enabled,
    rgb,
    cmyk,
    lab,
  };
}

const v4 = (arr, f) => ({
  v4: Array.from({ length: 8 }, (_, i) =>
    arr[i] ? f(arr[i]) : [0, 0, 0, 0],
  ).flat(),
});
const hueRGB = (h) =>
  [5, 3, 1].map((n) => {
    const k = (n + h / 60) % 6;
    return 1 - Math.max(0, Math.min(k, 4 - k, 1));
  });

function colorUniforms(includeRaw = true) {
  // uCrop = left, bottom, and the cut-off width and height (all zero = whole image)
  const pk = P.picks || [];
  const filterData = Array.isArray(P.colorFilterData) ? P.colorFilterData : [];
  const filterCount = Math.min(
    5,
    Array.isArray(P.colorFilters) ? P.colorFilters.length : 0,
    Math.floor(filterData.length / 4),
  );
  const filterAmount = Number(P.colorFilterAmount);
  const filterTolerance = Number(P.colorFilterTolerance);
  const hsl = [],
    G = {},
    R = ["S", "M", "H", "G"];
  for (let i = 0; i < 8; i++)
    for (const k of "hsl") hsl.push(P[`hsl${i}${k}`] || 0);
  for (const r of R) {
    const h = P[`g${r}h`] || 0,
      s = P[`g${r}s`] || 0;
    const c = [5, 3, 1].map((n) => {
      const k = (n + h / 60) % 6;
      return 1 - Math.max(0, Math.min(k, 4 - k, 1));
    });
    const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    G["uG" + r] = c.map((x) => (x - l) * s * 0.25);
  }
  return {
    uCrop: [0, 0, 0, 0],
    uExp: P.exposure,
    uCon: P.contrast,
    uHi: P.highlights,
    uSh: P.shadows,
    uWh: P.whites,
    uBl: P.blacks,
    uBri: P.brightness,
    uTemp: P.temp,
    uTint: P.tint,
    uWb: P.wbGain || [1, 1, 1],
    uVib: P.vibrance,
    uSat: P.saturation,
    uBlend: P.gBlend,
    uBal: P.gBal,
    uCurveEnabled: [
      P.curves?.enabled?.rgb ? 1 : 0,
      P.curves?.enabled?.cmyk ? 1 : 0,
      P.curves?.enabled?.lab ? 1 : 0,
    ],
    // ISO and shutter speed are changes in stops, so they add to the exposure compensation
    uRawExp: includeRaw ? (P.rawExposureComp || 0) + (P.rawIsoComp || 0) + (P.rawShutterComp || 0) : 0,
    uRawHi: includeRaw ? P.rawHighlightsComp || 0 : 0,
    uRawSh: includeRaw ? P.rawShadowComp || 0 : 0,
    uRawGray: includeRaw ? P.rawGrayReducer || 0 : 0,
    uRawOn: includeRaw && imgFloat ? 1 : 0,
    uHsl: hsl,
    ...G,
    uGL: R.map((r) => P[`g${r}l`] || 0),
    uLutN: lutN,
    uLutAmt: lutOn ? P.lutAmt : 0,
    uColorFilters: {
      v4: Array.from({ length: 5 }, (_, i) =>
        Array.from({ length: 4 }, (_, j) => {
          const value = Number(filterData[i * 4 + j]);
          return Number.isFinite(value) ? value : 0;
        }),
      ).flat(),
    },
    uColorFilterCount: filterCount,
    uColorFilterAmount: Number.isFinite(filterAmount)
      ? Math.max(0, Math.min(1, filterAmount))
      : 0,
    uColorFilterTolerance: Number.isFinite(filterTolerance)
      ? Math.max(4, Math.min(60, filterTolerance))
      : 24,
    uPk: v4(pk, (p) => [p.hue, 0, 0, 1]),
    uPkA: Array.from({ length: 8 }, (_, i) =>
      pk[i] ? [pk[i].h, pk[i].s, pk[i].l] : [0, 0, 0],
    ).flat(),
  };
}
function perspective() {
  // output -> source mapping (position, tilt, rotate, skew, scale)
  const a = imgW / imgH,
    r = (-(Number.isFinite(P.rotate) ? P.rotate : 0) * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r),
    scale = Number.isFinite(P.scale) && P.scale !== 0 ? P.scale : 1,
    z = 1 + (Number.isFinite(P.perspZ) ? P.perspZ : 0) * 0.5,
    k = 1 / (scale * (z > 0.05 ? z : 0.05)),
    shear = Number.isFinite(P.skew) ? P.skew * 0.5 : 0,
    tx = Number.isFinite(P.perspX) ? P.perspX : 0,
    ty = Number.isFinite(P.perspY) ? P.perspY : 0;
  const mul = (A, B) =>
    A.map((_, i) => {
      const y = (i / 3) | 0,
        x = i % 3;
      return (
        A[y * 3] * B[x] + A[y * 3 + 1] * B[3 + x] + A[y * 3 + 2] * B[6 + x]
      );
    });
  return [
    [1, 0, -tx, 0, 1, -ty, 0, 0, 1], // X / Y position (translation, not tilt)
    [1 / a, 0, 0, 0, 1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1, 0, P.horizontal * 0.5, P.vertical * 0.5, 1],
    [c * k, -s * k, 0, s * k, c * k, 0, 0, 0, 1],
    [1, shear, 0, 0, 1, 0, 0, 0, 1], // skew
    [a, 0, 0, 0, 1, 0, 0, 0, 1],
  ].reduce(mul);
}

function chain(a, b, lo, soft, size) {
  // extract source range -> repeated widening blur (smooth, no stepping)
  draw(
    prog.extract,
    a,
    { uSrc: SRC },
    { uLo: lo, uSoft: soft, uPx: [1.5 / T.full.w, 1.5 / T.full.h] },
  );
  for (let i = 0, n = 2 + Math.round(size * 4); i < n; i++) {
    const r = 1 + i * (0.5 + size * 1.5);
    draw(prog.blur, b, { uSrc: a.t }, { uDir: [r / b.w, 0] });
    draw(prog.blur, a, { uSrc: b.t }, { uDir: [0, r / b.h] });
  }
  return a.t;
}
function blurAt(k, size) {
  // widening blur chain on the current image; size 0..1 -> softer/wider
  const a = T[k + "1"],
    b = T[k + "2"],
    passes = 1 + Math.round(size * 3);
  let src = SRC;
  for (let i = 0; i < passes; i++) {
    const r = 1 + i * (1 + size * 2);
    draw(prog.blur, a, { uSrc: src }, { uDir: [r / a.w, 0] });
    draw(prog.blur, b, { uSrc: a.t }, { uDir: [0, r / b.h] });
    src = b.t;
  }
  return src;
}
function maskUniforms(
  near,
  far,
  sensitivity = P.dofSens,
  feather = P.dofFeather,
  grow = P.dofGrow,
  depthPoints = P.depthPoints,
  edgeFeather = 0,
) {
  return {
    uRes: [T.full.w, T.full.h],
    uThr: 1 - sensitivity,
    uFeather: feather * 0.5,
    uEdgeFeather: edgeFeather,
    uGrow: grow,
    uNear: near,
    uFar: far,
    uCrop: cropCut,
    uDp: v4(depthPoints || [], (p) => [p.x, 1 - p.y, p.depth, p.range || 0.2]),
  };
}
// small top-down depth map (before Near/Far) for the 3D preview
function depthMap() {
  if (!img || !hasMask) return;
  const w = 96,
    h = Math.max(2, Math.round((96 * T.full.h) / T.full.w)),
    t = target(w, h);
  draw(prog.mask, t, { uMask: maskTex }, maskUniforms(0, 1));
  const raw = ext ? new Float32Array(w * h * 4) : new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, ext ? gl.FLOAT : gl.UNSIGNED_BYTE, raw);
  free(t);
  const data = Uint8ClampedArray.from(raw, (x) => (ext ? x * 255 : x)),
    out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++)
    out.set(data.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  postMessage({ type: "depth", width: w, height: h, data: out }, [out.buffer]);
}
// draw the blur in strips so one huge GPU job cannot trip the driver watchdog
function drawBands(pr, out, texs, uni) {
  const size = Math.max(64, Math.floor(1500000 / out.w)); // about 1.5 MP per strip
  gl.enable(gl.SCISSOR_TEST);
  for (let y = 0; y < out.h; y += size) {
    gl.scissor(0, y, out.w, size);
    draw(pr, out, texs, { ...uni, uTaps: S < 1 ? 32 : 96 });
  }
  gl.disable(gl.SCISSOR_TEST);
  gl.flush(); // Submit the strips without blocking on GPU completion.
}
const rgb = (hex) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
function render() {
  dirty = false;
  lastRender = performance.now();
  if (!img) return;
  const proof = proofOn,
    out = proof ? ensureProofRT() : null;
  const on = (k) => (P[k + "On"] === false ? 0 : 1),
    pts = P.points || [];
  draw(
    prog.color,
    T.full,
    { uImg: imgTex, uCurve: curveTex, uLut: { t3: lutTex } },
    { ...colorUniforms(), uCrop: cropCut },
  );
  let base = T.full;
  const needMotionMask = P.mb > 0 && on("mb") && P.mbMaskMode > 0,
    lensActive = on("lens") && (P.lens || P.lensShow);
  if (hasMask && lensActive) {
    draw(
      prog.mask,
      T.subjectMask,
      { uMask: maskTex },
      maskUniforms(
        0,
        1,
        P.subjectSens,
        P.subjectMaskFeather,
        0,
        [],
        P.subjectMaskFeather,
      ),
    );
  }
  if (P.noise > 0) {
    draw(
      prog.nr,
      T.nr,
      { uSrc: T.full.t },
      { uRes: [T.full.w, T.full.h], uAmt: P.noise, uCol: P.noiseColor },
    );
    base = T.nr;
  }
  SRC = base.t;
  if (lensActive) {
    // Lens blur shares the lens engine with DoF and takes its place while on
    draw(
      prog.lens,
      T.m,
      { uDepthMask: hasMask ? T.subjectMask.t : blankTex },
      {
        uRes: [T.full.w, T.full.h],
        uC: [P.lensX, 1 - P.lensY],
        uMode: P.lensMode,
        uSize: P.lensSize,
        uTrans: P.lensTrans,
        uAng: ((P.lensMode < 0.5 ? 1 : -1) * (P.lensAngle * Math.PI)) / 180, // Linear and ellipse overlays use opposite angle conventions.
        uRatio: P.lensRatio,
        uDp: v4(P.lensDepthPoints || [], (p) => [p.x, 1 - p.y, p.depth, 1]),
        uUseDepth: hasMask ? 1 : 0,
      },
    );
    drawBands(
      prog.dof,
      T.dof,
      { uSrc: base.t, uMask: T.m.t },
      {
        uRes: [T.full.w, T.full.h],
        uRad: P.lens * 0.04,
        uFeather: 0,
        uDirect: 1, // Lens mask already contains its own Transition gradient.
        uBokeh: P.lensBokeh,
        uShow: P.lensShow ? 1 : 0,
      },
    );
    SRC = T.dof.t;
  } else if (hasMask && on("dof") && (P.dof || P.dofShowMask)) {
    draw(
      prog.mask,
      T.m,
      { uMask: maskTex },
      maskUniforms(
        P.dofNear,
        P.dofFar,
        P.dofSens,
        P.dofFeather,
        P.dofGrow,
        P.depthPoints,
        Math.min(1, P.subjectMaskFeather + P.dofFeather),
      ),
    );
    drawBands(
      prog.dof,
      T.dof,
      { uSrc: base.t, uMask: T.m.t },
      {
        uRes: [T.full.w, T.full.h],
        uRad: P.dof * 0.04,
        uFeather: P.dofFeather * 0.5,
        uDirect: 0,
        uBokeh: P.dofBokeh,
        uShow: P.dofShowMask ? 1 : 0,
      },
    );
    SRC = T.dof.t;
  }
  if (
    P.sharpen < 0 ||
    P.structure > 0 ||
    P.hdrScape > 0 ||
    P.drama > 0 ||
    (P.points || []).length
  ) {
    // only when sharpen-blur or selective points read this copy
    draw(prog.blur, T.q1, { uSrc: SRC }, { uDir: [3 / T.q1.w, 0] });
    draw(prog.blur, T.q2, { uSrc: T.q1.t }, { uDir: [0, 3 / T.q1.h] });
  }
  if (hasMask && needMotionMask) {
    draw(
      prog.mask,
      T.subjectMask,
      { uMask: maskTex },
      maskUniforms(
        P.subjectNear,
        P.subjectFar,
        P.subjectSens,
        P.subjectMaskFeather,
        0,
        [],
        P.subjectMaskFeather,
      ),
    );
  }
  if (hasSubjectMask && (P.subjectMaskOn || P.subjectMaskShow)) {
    draw(
      prog.mask,
      T.subjectAdjustMask,
      { uMask: subjectMaskTex },
      maskUniforms(
        P.subjectNear,
        P.subjectFar,
        P.subjectSens,
        P.subjectMaskFeather,
        0,
        [],
        P.subjectMaskFeather,
      ),
    );
  }
  const bloomT =
    on("bloom") && P.bloom
      ? chain(T.b1, T.b2, P.bloomRange, P.bloomSoft * 0.3, P.bloomSize)
      : T.b1.t;
  const halT =
    on("hal") && P.hal
      ? chain(T.h1, T.h2, P.halSrc, (1 - P.halHardness) * 0.3, P.halSize)
      : T.h1.t;
  const glowT = P.glow ? blurAt("gl", P.glowSize) : T.q2.t,
    texT = P.texture ? blurAt("tx", P.texSize) : T.q2.t,
    dehT = P.dehaze ? blurAt("dh", P.dehSize) : T.q2.t;
  const lmcTarget = LMC.enabled ? ensureLmcTarget() : out;
  draw(
    prog.fx,
    lmcTarget,
    {
      uSrc: SRC,
      uBlur: T.q2.t,
      uBloomT: bloomT,
      uHalT: halT,
      uGlowT: glowT,
      uTexT: texT,
      uDehT: dehT,
      uDx: dxTex || imgTex,
      uBrush: brushTex || blankTex,
      uMbMask: T.subjectMask.t,
      uSubjectMask: T.subjectAdjustMask.t,
    },
    {
      uH: perspective(),
      uCrop: cropCut,
      uOutputCrop: outputCropUV(),
      uRes: [T.full.w, T.full.h],
      uFov: P.fovOn ? P.fov : 0,
      uGrainSz: 1 + P.grainSize * 3,
      uVigSz: P.vigSize,
      uVigFe: P.vigFeather,
      uSharp: P.sharpen,
      uEdge: P.sharpenEdges,
      uStructure: P.structure,
      uGlow: P.glow,
      uTex: P.texture,
      uGrain: P.grain,
      uDuo: P.duo,
      uDuoBal: P.duoBal,
      uDuoCon: P.duoCon,
      uRed: v4(P.redEyes || [], (p) => [p.x, 1 - p.y, p.r, p.k]),
      uPix: P.pix,
      uDrama: P.drama,
      uDramaCl: P.dramaClarity,
      uDramaDe: P.dramaDesat,
      uFog: P.fog,
      uFogH: P.fogHeight,
      uFogPatch: P.fogPatch,
      uDxA: dxTex ? P.dx : 0,
      uDxMode: P.dxMode,
      uDxAsp: dxAsp,
      uMbAmt: P.mb * on("mb"),
      uMbMode: P.mbMode,
      uMbMaskMode: hasMask ? Number(P.mbMaskMode) || 0 : 0,
      uMbSamples: maskPainting ? 2 : 8,
      uMbAng: P.mbAngle,
      uMbSize: P.mbSize,
      uMbC: [P.mbX, 1 - P.mbY],
      uRelOn: P.relightOn ? 1 : 0,
      uRelMethod: P.relightMethod,
      uRelCenter: [P.relightCenterX, 1 - P.relightCenterY],
      uRelP1: [P.relightX, 1 - P.relightY],
      uRelP2: [P.relightX2, 1 - P.relightY2],
      uRelP3: [P.relightX3, 1 - P.relightY3],
      uRel1: [
        P.relight1Strength,
        P.relight1Radius,
        P.relight1Softness,
        P.relight1Warm,
      ],
      uRel2: [
        P.relight2Strength,
        P.relight2Radius,
        P.relight2Softness,
        P.relight2Warm,
      ],
      uRel3: [
        P.relight3Strength,
        P.relight3Radius,
        P.relight3Softness,
        P.relight3Warm,
      ],
      uRelAmbient: [
        P.relight4Strength,
        P.relight4Radius,
        P.relight4Softness,
        P.relight4Warm,
      ],
      uRel1Color: [P.relight1Hue, P.relight1Sat, P.relight1Opacity],
      uRel2Color: [P.relight2Hue, P.relight2Sat, P.relight2Opacity],
      uRel3Color: [P.relight3Hue, P.relight3Sat, P.relight3Opacity],
      uRelAmbientColor: [P.relight4Hue, P.relight4Sat, P.relight4Opacity],
      uSubjectMaskOn: hasSubjectMask && P.subjectMaskOn ? 1 : 0,
      uSubjectMaskShow: hasSubjectMask && P.subjectMaskShow ? 1 : 0,
      uSubjectExp: P.subjectExp,
      uSubjectCon: P.subjectCon,
      uSubjectSat: P.subjectSat,
      uSubjectTemp: P.subjectTemp,
      uBackgroundExp: P.backgroundExp,
      uBackgroundCon: P.backgroundCon,
      uBackgroundSat: P.backgroundSat,
      uBackgroundTemp: P.backgroundTemp,
      uBrushOn: brushTex ? 1 : 0,
      uMaskExp: P.maskExp,
      uMaskCon: P.maskCon,
      uMaskSat: P.maskSat,
      uMaskTemp: P.maskTemp,
      uMaskShow: P.maskShow ? 1 : 0,
      uGradOn: [1, 2, 3, 4].map((n) =>
        P.gradMaskOn && P[`grad${n}On`] ? 1 : 0,
      ),
      uGradInvert: [1, 2, 3, 4].map((n) => (P[`grad${n}Invert`] ? 1 : 0)),
      uGradShow: [1, 2, 3, 4].map((n) => (P[`grad${n}Show`] ? 1 : 0)),
      uGradShape: [1, 2, 3, 4].map((n) => P[`grad${n}Shape`]),
      uGradP1: [P.grad1X1, 1 - P.grad1Y1, P.grad1X2, 1 - P.grad1Y2],
      uGradP2: [P.grad2X1, 1 - P.grad2Y1, P.grad2X2, 1 - P.grad2Y2],
      uGradP3: [P.grad3X1, 1 - P.grad3Y1, P.grad3X2, 1 - P.grad3Y2],
      uGradP4: [P.grad4X1, 1 - P.grad4Y1, P.grad4X2, 1 - P.grad4Y2],
      uGradA1: [P.grad1Exp, P.grad1Con, P.grad1Sat, P.grad1Temp],
      uGradA2: [P.grad2Exp, P.grad2Con, P.grad2Sat, P.grad2Temp],
      uGradA3: [P.grad3Exp, P.grad3Con, P.grad3Sat, P.grad3Temp],
      uGradA4: [P.grad4Exp, P.grad4Con, P.grad4Sat, P.grad4Temp],
      uDuoA: rgb(P.duoShadow),
      uDuoB: rgb(P.duoHigh),
      uHdrScape: P.hdrScape,
      uHdrBlend: P.hdrBlend,
      uHdrDetail: P.hdrDetail,
      uVig: P.vignette,
      uVigRound: P.vigRound,
      uDehaze: P.dehaze,
      uBloom: P.bloom * on("bloom"),
      uHal: P.hal * on("hal"),
      uHalGL: P.halGrainless,
      uHalDst: P.halDst,
      uHalShift: P.halShift,
      uHalCol: hueRGB(P.halHue),
      uCA: P.ca * on("ca"),
      uCAFall: P.caFall,
      uCABal: P.caBal,
      uCAAna: P.caAna,
      uSel: v4(pts, (p) => [p.x, 1 - p.y, p.r || 0.15, 1]),
      uSelA: v4(pts, (p) => [
        p.brightness,
        p.contrast,
        p.saturation,
        p.structure,
      ]),
    },
  );
  if (LMC.enabled) {
    const p = LMC.params;
    draw(
      prog.lmc,
      out,
      { uSrc: lmcTarget.t },
      {
        uTexel: [1 / Math.max(cv.width, 1), 1 / Math.max(cv.height, 1)],
        uStrength: LMC.strength,
        uSaturation: p.saturation,
        uRedGain: p.redGain,
        uGreenGain: p.greenGain,
        uSharpA: p.sharpnessA,
        uSharpB: p.sharpnessB,
        uSharpEdge: p.sharpnessEdge,
        uLumaNoise: p.lumaNoise,
        uLumaA: p.lumaA,
        uLumaB: p.lumaB,
        uChromaA: p.chromaA,
        uChromaB: p.chromaB,
        uCg1: p.cg1,
        uCg2: p.cg2,
        uCg3: p.cg3,
        uCg4: p.cg4,
        uCg5: p.cg5,
        uCg6: p.cg6,
        uCg7: p.cg7,
        uCg8: p.cg8,
        uCg9: p.cg9,
        uCg10: p.cg10,
        uCctSat: p.cctSat,
        uCctRed: p.cctRed,
        uCctGreen: p.cctGreen,
        uCctBlue: p.cctBlue,
        uHue: p.hue,
        uHueRed: p.hueRed,
        uHueGreen: p.hueGreen,
        uHueBlue: p.hueBlue,
      },
    );
  }
  if (proof) draw(prog.proof, null, { uSrc: proofRT.t }, proofUniforms());
}
// Depth of field / lens blur are GPU heavy: render at most once per HEAVY_MS while they are on
let HEAVY_MS = 500;
let lastRender = 0,
  pendingT = 0;
const heavy = () =>
  (P.lensOn !== false && (P.lens > 0 || P.lensShow)) ||
  (P.dofOn !== false && hasMask && (P.dof > 0 || P.dofShowMask));
function request() {
  if (contextLost) return;
  const interactive = performance.now() <= interactiveMaskUntil;
  if (dirty && !interactive) return;
  if (!dirty) dirty = true;
  clearTimeout(pendingT);
  const wait =
    heavy() && S >= fullScale() && !interactive
      ? Math.max(0, HEAVY_MS - (performance.now() - lastRender))
      : 0;
  const run = () =>
    (self.requestAnimationFrame || setTimeout)(() => {
      if (!dirty) return; // a snapshot already drew this frame
      if (!img) {
        dirty = false;
        return;
      }
      try {
        postMessage({ type: "rendering" });
        render();
        postMessage({
          type: "rendered",
          width: outputDimensions()[0],
          height: outputDimensions()[1],
          sourceWidth: srcW,
          sourceHeight: srcH,
          // a clamped full render still counts as full for the UI
          previewScale: S >= fullScale() ? 1 : S,
        });
      } catch (e) {
        dirty = false;
        postMessage({ type: "error", message: e?.message || String(e) });
      }
    });
  pendingT = setTimeout(run, wait);
}

let interactiveMaskUntil = 0;
let maskPainting = false;
function setMask({ width: w, height: h, data, maskKind = "depth" }) {
  // Subject confidence is byte-packed to keep detection and brush uploads small.
  const f = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    f.set(data.subarray((h - 1 - y) * w, (h - y) * w), y * w);
  const isSubject = maskKind === "subject";
  let texture = isSubject ? subjectMaskTex : maskTex;
  if (!texture) texture = gl.createTexture();
  if (isSubject) subjectMaskTex = texture;
  else maskTex = texture;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, f);
  texParams(gl.LINEAR);
  if (isSubject) hasSubjectMask = true;
  else hasMask = true;
  interactiveMaskUntil = performance.now() + 120;
  request();
}
function setBrush({ width: w, height: h, data }) {
  // painted mask from the canvas alpha channel, flipped to WebGL row order
  const f = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      f[y * w + x] = data[((h - 1 - y) * w + x) * 4 + 3];
  if (!brushTex) brushTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, brushTex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, f);
  texParams(gl.LINEAR);
  editing();
}
function preview(size) {
  // small top-down copy of the original photo for the AI
  const s = Math.min(1, size / Math.max(srcW, srcH)),
    w = Math.max(1, Math.round(srcW * s)),
    h = Math.max(1, Math.round(srcH * s));
  const t = target(w, h);
  draw(prog.blur, t, { uSrc: imgTex }, { uDir: [0, 0] });
  let px;
  if (ext) {
    const f = new Float32Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, f);
    px = Uint8ClampedArray.from(f, (x) => x * 255);
  } else {
    px = new Uint8ClampedArray(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  }
  free(t);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    out.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  postMessage({ type: "preview", width: w, height: h, data: out }, [
    out.buffer,
  ]);
}
function aiEraseSource() {
  if (!img || !imgTex || !srcW || !srcH)
    throw new Error("Open an image before starting AI Erase.");
  const out = target(srcW, srcH, true);
  try {
    draw(prog.copy, out, { uSrc: imgTex }, {});
    return readTarget(out);
  } finally {
    free(out);
  }
}
function setLut(n, data) {
  // 3D LUT from a .cube file (R changes fastest)
  gl.bindTexture(gl.TEXTURE_3D, lutTex);
  gl.texImage3D(
    gl.TEXTURE_3D,
    0,
    gl.RGB16F,
    n,
    n,
    n,
    0,
    gl.RGB,
    gl.FLOAT,
    data,
  );
  for (const [k, v] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE],
  ])
    gl.texParameteri(gl.TEXTURE_3D, k, v);
  lutN = n;
}
function buildTargets() {
  // Keep the display canvas and intermediate buffers at the working scale.
  const W = Math.max(1, Math.round(imgW * S)),
    H = Math.max(1, Math.round(imgH * S));
  Object.values(T).forEach(free);
  const qw = Math.max(1, W >> 2),
    qh = Math.max(1, H >> 2);
  T = {
    full: target(W, H),
    dof: target(W, H),
    nr: target(W, H),
    subjectMask: target(W, H),
    subjectAdjustMask: target(W, H),
  };
  for (const k of [
    "q1",
    "q2",
    "b1",
    "b2",
    "h1",
    "h2",
    "m",
    "gl1",
    "gl2",
    "tx1",
    "tx2",
    "dh1",
    "dh2",
  ])
    T[k] = target(qw, qh);
}
function ensureLmcTarget() {
  const w = cv.width,
    h = cv.height;
  if (!T.lmc || T.lmc.w !== w || T.lmc.h !== h) {
    free(T.lmc);
    T.lmc = target(w, h);
  }
  return T.lmc;
}
function outputCrop() {
  if (!Array.isArray(P.crop) || P.crop.length !== 4) return [0, 0, 1, 1];
  const values = P.crop.map(Number);
  if (!values.every(Number.isFinite)) return [0, 0, 1, 1];
  const x = Math.max(0, Math.min(1, values[0]));
  const y = Math.max(0, Math.min(1, values[1]));
  const w = Math.max(0, Math.min(1 - x, values[2]));
  const h = Math.max(0, Math.min(1 - y, values[3]));
  return w > 0 && h > 0 ? [x, y, w, h] : [0, 0, 1, 1];
}
function outputDimensions(scale = 1) {
  const [, , w, h] = outputCrop();
  return [
    Math.max(1, Math.round(imgW * w * scale)),
    Math.max(1, Math.round(imgH * h * scale)),
  ];
}
function outputCropUV() {
  const [x, y, w, h] = outputCrop();
  return [x, 1 - y - h, w, h];
}
function reportDimensions() {
  const [width, height] = outputDimensions();
  postMessage({ type: "dimensions", width, height, sourceWidth: srcW, sourceHeight: srcH });
}
function applyCrop() {
  if (!img) return;
  const [w, h] = outputDimensions(S);
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  freeProofRT();
  free(T.lmc);
  T.lmc = null;
  reportDimensions();
}
// Full-quality render limit: longest side, aspect ratio preserved.
const MAX_SIDE = 8160;
let bufferLimit = 1, // lowered if WebGL gives a smaller buffer than requested
  clampSent = false;
const fullScale = () =>
  Math.min(bufferLimit, MAX_SIDE / Math.max(imgW, imgH, 1));
function setScale(k) {
  const full = k >= 1;
  k = Math.min(k, fullScale());
  if (!img || k === S) return;
  S = k;
  const [w, h] = outputDimensions(S);
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  if (full) {
    fitBuffer();
    warnClamp(); // once per opened file, with the final size
  }
  freeProofRT();
  buildTargets();
  request();
}
function fitBuffer() {
  const ratio = Math.min(
    gl.drawingBufferWidth / cv.width,
    gl.drawingBufferHeight / cv.height,
  );
  if (!(ratio > 0 && ratio < 1)) return;
  S *= ratio * 0.99;
  bufferLimit = S;
  const [w, h] = outputDimensions(S);
  cv.width = w;
  cv.height = h;
}
function warnClamp() {
  if (!img || clampSent || fullScale() >= 1) return;
  clampSent = true;
  const [width, height] = outputDimensions(fullScale());
  const [sourceWidth, sourceHeight] = outputDimensions();
  postMessage({ type: "clamp-warning", width, height, sourceWidth, sourceHeight });
}
// Crop the final composite while retaining full-frame coordinates throughout rendering.
let srcW = 1,
  srcH = 1;
const cropCut = [0, 0, 0, 0];
function resize(w, h) {
  srcW = w;
  srcH = h;
  // canvas + render targets for a new photo
  imgW = w;
  imgH = h;
  bufferLimit = 1;
  clampSent = false;
  S = Math.min(1, PREVIEW_MAX / Math.max(imgW, imgH));
  hasMask = false;
  hasSubjectMask = false;
  img = true;
  const [displayWidth, displayHeight] = outputDimensions(S);
  cv.width = displayWidth;
  cv.height = displayHeight;
  freeProofRT();
  buildTargets();
  reportDimensions();
  editing();
}
let holding = false; // true while a slider, wheel or curve is held down
function settle() {
  clearTimeout(idleT);
  if (!holding) idleT = setTimeout(() => setScale(1), heavy() ? 900 : 250);
}
function editing() {
  // a control moved: draw at working scale now, go back to full quality after 250 ms of rest
  setScale(
    imgW
      ? Math.min(
          1,
          (heavy() ? Math.min(1000, PREVIEW_MAX) : PREVIEW_MAX) /
            Math.max(imgW, imgH),
        )
      : 1,
  );
  clearTimeout(idleT);
  settle();
  request();
}
function setRaw({ width: w, height: h, channels: ch, max, data }) {
  // 16-bit RAW pixels -> half-float texture
  const s = Math.ceil(Math.max(w, h) / gl.getParameter(gl.MAX_TEXTURE_SIZE)),
    W = Math.floor(w / s),
    H = Math.floor(h / s);
  gl.deleteTexture(imgTex);
  imgTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, imgTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, W, H, 0, gl.RGBA, gl.FLOAT, null);
  texParams(gl.LINEAR);
  const rows = 128,
    buf = new Float32Array(W * rows * 4),
    k = 1 / max;
  for (let y0 = 0; y0 < H; y0 += rows) {
    const n = Math.min(rows, H - y0); // upload in strips to keep memory low
    for (let r = 0; r < n; r++) {
      const sy = (H - 1 - y0 - r) * s; // flip Y for WebGL
      for (let x = 0; x < W; x++) {
        const si = (sy * w + x * s) * ch,
          di = (r * W + x) * 4;
        buf[di] = data[si] * k;
        buf[di + 1] = data[si + 1] * k;
        buf[di + 2] = data[si + 2] * k;
        buf[di + 3] = 1;
      }
    }
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      y0,
      W,
      n,
      gl.RGBA,
      gl.FLOAT,
      buf.subarray(0, W * n * 4),
    );
  }
  imgFloat = true;
  resize(W, H);
}
async function setImage(bmp) {
  const max = gl.getParameter(gl.MAX_TEXTURE_SIZE),
    s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s),
    h = Math.round(bmp.height * s);
  const flipped = await createImageBitmap(bmp, {
    imageOrientation: "flipY",
    resizeWidth: w,
    resizeHeight: h,
    resizeQuality: "high",
  });
  bmp.close();
  imgFloat = false;
  gl.deleteTexture(imgTex);
  imgTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, imgTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, flipped);
  texParams(gl.LINEAR);
  flipped.close();
  resize(w, h);
}

function wbGainsFromRGB(rgb) {
  const linear = rgb.map((v) => Math.pow(Math.max(1e-4, Math.min(1, v)), 2.2));
  const target = Math.cbrt(linear[0] * linear[1] * linear[2]);
  const gains = linear.map((v) => target / Math.max(v, 1e-4));
  const green = Math.max(gains[1], 1e-4);
  return gains.map((v) => Math.max(0.25, Math.min(4, v / green)));
}
function readOriginalPixel(px, py) {
  if (imgFloat) {
    const pixel = new Float32Array(4);
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.FLOAT, pixel);
    return [pixel[0], pixel[1], pixel[2]];
  }
  const pixel = new Uint8Array(4);
  gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  return [pixel[0] / 255, pixel[1] / 255, pixel[2] / 255];
}
function sampleOriginalWhiteBalance(x, y) {
  if (!imgTex || !imgW || !imgH) return [1, 1, 1];
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    imgTex,
    0,
  );
  const px = Math.max(0, Math.min(imgW - 1, Math.floor(x * imgW)));
  const py = Math.max(0, Math.min(imgH - 1, Math.floor((1 - y) * imgH)));
  const left = Math.max(0, px - 2), bottom = Math.max(0, py - 2);
  const width = Math.min(imgW - left, 5), height = Math.min(imgH - bottom, 5);
  const pixels = imgFloat
    ? new Float32Array(width * height * 4)
    : new Uint8Array(width * height * 4);
  gl.readPixels(left, bottom, width, height, gl.RGBA, imgFloat ? gl.FLOAT : gl.UNSIGNED_BYTE, pixels);
  const scale = imgFloat ? 1 : 1 / 255;
  const rgb = [0, 0, 0];
  for (let i = 0; i < pixels.length; i += 4) {
    rgb[0] += pixels[i] * scale;
    rgb[1] += pixels[i + 1] * scale;
    rgb[2] += pixels[i + 2] * scale;
  }
  const count = width * height;
  rgb[0] /= count;
  rgb[1] /= count;
  rgb[2] /= count;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fb);
  return rgb;
}
function autoWhiteBalance() {
  if (!imgTex || !imgW || !imgH) return [1, 1, 1];
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    imgTex,
    0,
  );
  const sum = [0, 0, 0];
  let count = 0;
  // Sample a regular grid from the original source; ignore near-black and clipped pixels.
  for (let gy = 0; gy < 9; gy++)
    for (let gx = 0; gx < 9; gx++) {
      const x = Math.min(imgW - 1, Math.floor(((gx + 0.5) / 9) * imgW));
      const y = Math.min(imgH - 1, Math.floor(((gy + 0.5) / 9) * imgH));
      const rgb = readOriginalPixel(x, y);
      const mx = Math.max(...rgb),
        mn = Math.min(...rgb);
      if (mx < 0.025 || mx > 0.985 || mn <= 0) continue;
      const saturation = (mx - mn) / Math.max(mx, 1e-4);
      if (saturation > 0.88) continue;
      const linear = rgb.map((v) => Math.pow(Math.max(0, v), 2.2));
      for (let c = 0; c < 3; c++) sum[c] += linear[c];
      count++;
    }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fb);
  if (!count) return [1, 1, 1];
  const average = sum.map((v) => Math.pow(v / count, 1 / 2.2));
  return wbGainsFromRGB(average);
}

function exportCube(N = 33) {
  // color pass only: no sharpen, effects, depth of field or perspective
  const W = N * N,
    d = new Float32Array(W * N * 4);
  for (let g = 0; g < N; g++)
    for (let b = 0; b < N; b++)
      for (let r = 0; r < N; r++)
        d.set(
          [r / (N - 1), g / (N - 1), b / (N - 1), 1],
          (g * W + b * N + r) * 4,
        );
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, W, N, 0, gl.RGBA, gl.FLOAT, d);
  texParams(gl.NEAREST);
  const tg = target(W, N);
  draw(
    prog.color,
    tg,
    { uImg: t, uCurve: curveTex, uLut: { t3: lutTex } },
    colorUniforms(false),
  );
  let px;
  if (ext) {
    px = new Float32Array(W * N * 4);
    gl.readPixels(0, 0, W, N, gl.RGBA, gl.FLOAT, px);
  } else {
    const u = new Uint8Array(W * N * 4);
    gl.readPixels(0, 0, W, N, gl.RGBA, gl.UNSIGNED_BYTE, u);
    px = Float32Array.from(u, (x) => x / 255);
  }
  const lines = [`TITLE "TrueScene Studio"`, `LUT_3D_SIZE ${N}`];
  for (let b = 0; b < N; b++)
    for (let g = 0; g < N; g++)
      for (let r = 0; r < N; r++) {
        const i = (g * W + b * N + r) * 4;
        lines.push(
          `${px[i].toFixed(6)} ${px[i + 1].toFixed(6)} ${px[i + 2].toFixed(6)}`,
        );
      }
  gl.deleteTexture(t);
  free(tg);
  return lines.join("\n") + "\n";
}

const handle = async ({ data: m }) => {
  try {
    if (contextLost) return;
    if (m.type === "init") {
      cv = m.canvas;
      gl = cv.getContext("webgl2", {
        preserveDrawingBuffer: true,
        antialias: false,
      });
      if (!gl) throw new Error("WebGL2 is not available on this device.");
      let contextLossReported = false,
        restoreTimer;
      const reportUnrecoverable = () => {
        if (contextLossReported) return;
        contextLossReported = true;
        postMessage({ type: "webgl-fatal" });
      };
      cv.addEventListener("webglcontextlost", (event) => {
        event.preventDefault();
        contextLost = true;
        dirty = false;
        clearTimeout(pendingT);
        clearTimeout(idleT);
        postMessage({ type: "webgl-context-lost" });
        restoreTimer = setTimeout(reportUnrecoverable, 3000);
      });
      cv.addEventListener("webglcontextrestored", () => {
        clearTimeout(restoreTimer);
        reportUnrecoverable();
      });
      ext = gl.getExtension("EXT_color_buffer_float");
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 3, -1, -1, 3]),
        gl.STATIC_DRAW,
      );
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      prog = {
        before: program(BEFORE),
        copy: program(COPY),
        color: program(COLOR),
        blur: program(BLUR),
        nr: program(NR),
        fx: program(FX),
        lmc: program(LMC_FX),
        extract: program(EXTRACT),
        dof: program(DOF),
        mask: program(MASK),
        lens: program(LENS),
        proof: program(PROOF),
        down: program(DOWN),
      };
      curveTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, curveTex);
      texParams(gl.LINEAR);
      updateCurve();
      blankTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, blankTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R8,
        1,
        1,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        new Uint8Array([0]),
      );
      texParams(gl.LINEAR);
      lutTex = gl.createTexture();
      setLut(
        2,
        new Float32Array([
          0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1,
          1,
        ]),
      );
    } else if (m.type === "image") await setImage(m.bitmap);
    else if (m.type === "imageRaw") setRaw(m);
    else if (m.type === "preview") {
      if (img) preview(m.size || 512);
      else
        postMessage({
          type: "preview",
          error: "Open an image before detecting a subject.",
        });
    } else if (m.type === "aiEraseSource") {
      const source = aiEraseSource();
      postMessage(
        {
          type: "aiEraseSource",
          requestId: m.requestId,
          width: source.width,
          height: source.height,
          data: source.data,
        },
        [source.data.buffer],
      );
    } else if (m.type === "depthMap") depthMap();
    else if (m.type === "hold") {
      holding = m.on;
      if (!holding && S < 1) settle();
    } else if (m.type === "settings") {
      PREVIEW_MAX = m.previewMax;
      HEAVY_MS = m.interval;
    } else if (m.type === "softProof") {
      // preview-only: changing this never touches P (export parameters)
      const enabled = !!m.enabled,
        profile = Object.hasOwn(PROOF_PROFILES, m.profile) ? m.profile : "srgb";
      if (enabled !== proofOn || profile !== proofProfile) {
        proofOn = enabled;
        proofProfile = profile;
        if (proofOn && img) ensureProofRT();
        if (!proofOn) freeProofRT();
        request();
      }
    } else if (m.type === "mask") setMask(m);
    else if (m.type === "maskPainting") {
      maskPainting = !!m.active;
      clearTimeout(idleT);
      if (maskPainting && imgW) {
        setScale(Math.min(1, MASK_PREVIEW_MAX / Math.max(imgW, imgH)));
      } else if (!maskPainting) {
        setScale(1);
        request();
      }
    } else if (m.type === "brushMask") setBrush(m);
    else if (m.type === "reset") {
      for (const k in P) delete P[k];
      Object.assign(P, structuredClone(D));
      updateCurve();
      lutOn = false;
      request();
    } else if (m.type === "dx") {
      gl.deleteTexture(dxTex);
      dxTex = null;
      if (m.bitmap) {
        dxTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, dxTex);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA8,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          m.bitmap,
        );
        texParams(gl.LINEAR);
        dxAsp = m.bitmap.width / m.bitmap.height;
        m.bitmap.close();
      }
      request();
    } else if (m.type === "lut") {
      setLut(m.size, m.data);
      lutOn = true;
      request();
    } else if (m.type === "lutClear") {
      lutOn = false;
      request();
    } else if (m.type === "snapshot") {
      // rendered photo as an ImageBitmap (scopes, export preview, export)
      if (!img) {
        postMessage({ type: "snapshot", id: m.id, error: "No image is open." });
        return;
      }
      if (!m.size) {
        clearTimeout(idleT);
        setScale(1);
      } // export always uses full quality
      // A snapshot is also the export-queue synchronization point:
      // flush pending edits before returning pixels for the current image.
      if (dirty || (proofOn && !proofRT)) render();
      // Soft proofing is preview-only: snapshots come from the unproofed composite.
      const bitmap = await captureBitmap(m.size);
      const response = {
        type: "snapshot",
        id: m.id,
        bitmap,
        fullW: outputDimensions()[0],
        fullH: outputDimensions()[1],
      };
      const transfer = [bitmap];
      if (m.before) {
        response.beforeBitmap = await captureBeforeBitmap(m.size);
        transfer.push(response.beforeBitmap);
      }
      postMessage(response, transfer);
    } else if (m.type === "clear") {
      clearTimeout(idleT);
      maskPainting = false;
      img = null;
      hasMask = hasSubjectMask = false;
      imgW = imgH = 0;
      srcW = srcH = 1;
      freeProofRT();
      Object.values(T).forEach(free);
      T = {};
      if (imgTex) gl.deleteTexture(imgTex);
      if (maskTex) gl.deleteTexture(maskTex);
      if (subjectMaskTex) gl.deleteTexture(subjectMaskTex);
      if (brushTex) gl.deleteTexture(brushTex);
      imgTex = maskTex = subjectMaskTex = brushTex = null;
      if (cv.width !== 1) cv.width = 1;
      if (cv.height !== 1) cv.height = 1;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      postMessage({ type: "cleared" });
    } else if (m.type === "params") {
      const previousCurves = P.curves;
      Object.assign(P, m.params);
      if (m.params.curves) {
        P.curves = mergeCurveState(previousCurves, m.params.curves);
        updateCurve();
      }
      if (Object.hasOwn(m.params, "crop")) applyCrop();
      editing();
    } else if (m.type === "lmcEffects") {
      const effects = m.effects || {};
      const params = {};
      const limits = {
        saturation: [0, 4, 1],
        redGain: [0, 4, 1],
        greenGain: [0, 4, 1],
        sharpnessA: [0, 4, 1],
        sharpnessB: [0, 4, 1],
        sharpnessEdge: [0, 4, 1],
        lumaNoise: [0, 4, 1],
        lumaA: [0, 4, 1],
        lumaB: [0, 4, 1],
        chromaA: [0, 4, 1],
        chromaB: [0, 4, 1],
        cg1: [0, 4, 1],
        cg2: [0, 4, 1],
        cg3: [0, 4, 1],
        cg4: [0, 4, 1],
        cg5: [0, 4, 1],
        cg6: [0, 4, 1],
        cg7: [0, 4, 1],
        cg8: [0, 4, 1],
        cg9: [0, 4, 1],
        cg10: [0, 4, 1],
        cctSat: [0, 4, 1],
        cctRed: [0, 4, 1],
        cctGreen: [0, 4, 1],
        cctBlue: [0, 4, 1],
        hue: [-360, 360, 0],
        hueRed: [-360, 360, 0],
        hueGreen: [-360, 360, 0],
        hueBlue: [-360, 360, 0],
      };
      for (const [key, [min, max, fallback]] of Object.entries(limits)) {
        const value = Number(effects.params?.[key]);
        params[key] = Number.isFinite(value)
          ? Math.max(min, Math.min(max, value))
          : fallback;
      }
      LMC = {
        enabled: effects.enabled === true,
        strength: Math.max(
          0,
          Math.min(1, Number.isFinite(Number(effects.strength)) ? Number(effects.strength) : 1),
        ),
        params,
      };
      editing();
    } else if (m.type === "lmcReset") {
      LMC = {
        enabled: false,
        strength: 1,
        params: {},
      };
      editing();
    } else if (m.type === "autoWhiteBalance") {
      const gains = autoWhiteBalance();
      postMessage({ type: "whiteBalanceAuto", gains });
    } else if (m.type === "pickWhiteBalance") {
      const rgb = sampleOriginalWhiteBalance(m.x, m.y);
      postMessage({
        type: "whiteBalancePicked",
        requestId: m.requestId,
        x: m.x,
        y: m.y,
        rgb,
        gains: wbGainsFromRGB(rgb),
      });
    } else if (m.type === "pick") {
      // read the original pixel under (x, y), 0..1 from top-left
      const fb = gl.createFramebuffer(),
        p = new Uint8Array(4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        imgTex,
        0,
      );
      const px = Math.floor(m.x * imgW),
        py = Math.floor((1 - m.y) * imgH);
      if (imgFloat) {
        const f = new Float32Array(4);
        gl.readPixels(px, py, 1, 1, gl.RGBA, gl.FLOAT, f);
        f.forEach((v, i) => (p[i] = Math.min(1, v) * 255));
      } else gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p);
      gl.deleteFramebuffer(fb);
      const [r, g, b] = [p[0] / 255, p[1] / 255, p[2] / 255],
        mx = Math.max(r, g, b),
        d = mx - Math.min(r, g, b);
      const h = d
        ? mx === r
          ? ((g - b) / d + 6) % 6
          : mx === g
            ? (b - r) / d + 2
            : (r - g) / d + 4
        : 0;
      postMessage({ type: "picked", hue: h / 6, rgb: [p[0], p[1], p[2]] });
    } else if (m.type === "exportCube")
      postMessage({ type: "cube", text: exportCube(m.size || 33) });
    else if (m.type === "previewCube") {
      try {
        postMessage({
          type: "cubePreview",
          text: exportCube(Math.max(2, Math.min(33, m.size || 17))),
        });
      } catch (err) {
        postMessage({ type: "cubePreview", error: err.message || String(err) });
      }
    } else if (m.type === "exportImage") {
      setScale(1);
      render();
      let blob;
      if (proofOn) {
        // Exports bypass soft proofing but retain the LMC post-process.
        const bmp = await captureBitmap(0),
          c = new OffscreenCanvas(bmp.width, bmp.height),
          g = c.getContext("2d");
        g.drawImage(bmp, 0, 0);
        bmp.close();
        blob = await c.convertToBlob({
          type: m.mime || "image/jpeg",
          quality: 0.95,
        });
      } else
        blob = await cv.convertToBlob({
          type: m.mime || "image/jpeg",
          quality: 0.95,
        });
      postMessage({ type: "image", blob });
    }
  } catch (e) {
    postMessage({
      type: "error",
      message: e.message || String(e),
      requestId: m.requestId,
    });
  }
};
self.onmessage = (e) => {
  queue = queue.then(() => handle(e));
}; // keep messages in order
