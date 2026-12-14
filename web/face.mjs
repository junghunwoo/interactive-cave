import { readHeadMesh } from './head-data.mjs';

// A real human head scan, rendered as a neutral anatomical study with fitted glasses.
// Lee Perry-Smith / Infinite-Realities, CC BY3.0; attribution is displayed in the UI.
export function createFaceRenderer(canvas) {
  const gl=canvas.getContext('webgl2',{antialias:true,alpha:false});
  if(!gl)throw Error('얼굴 화면에 WebGL 2가 필요합니다.');
  const vs=`#version 300 es
    in vec3 position; in vec3 normal;
    uniform vec4 rotation; uniform float aspect; uniform vec2 camera;
    out vec3 viewNormal;
    vec3 turn(vec3 p){
      p+=2.0*cross(rotation.xyz,cross(rotation.xyz,p)+rotation.w*p);
      float c=cos(camera.x),s=sin(camera.x);p=vec3(c*p.x+s*p.z,p.y,-s*p.x+c*p.z);
      c=cos(camera.y);s=sin(camera.y);return vec3(p.x,c*p.y-s*p.z,s*p.y+c*p.z);
    }
    void main(){vec3 p=turn(position);float z=p.z+6.0;
      gl_Position=vec4(p.x*2.9/aspect,p.y*2.9,(z-0.2)*1.01,z);
      viewNormal=turn(normal);
    }`;
  const fs=`#version 300 es
    precision highp float;
    in vec3 viewNormal; uniform vec3 material; uniform float opacity; uniform bool unlit;
    out vec4 outColor;
    void main(){
      vec3 n=normalize(viewNormal);
      float key=max(0.0,dot(n,normalize(vec3(-0.5,0.7,-1.0))));
      float fill=max(0.0,dot(n,normalize(vec3(0.7,0.1,-0.5))));
      float shade=unlit?1.0:0.42+0.48*key+0.10*fill;
      outColor=vec4(material*shade,opacity);
    }`;
  const program=gl.createProgram();
  for(const [kind,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
    const shader=gl.createShader(kind);gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  const mesh=readHeadMesh();
  const pLoc=gl.getAttribLocation(program,'position'),nLoc=gl.getAttribLocation(program,'normal');
  const qLoc=gl.getUniformLocation(program,'rotation'),aLoc=gl.getUniformLocation(program,'aspect'),camLoc=gl.getUniformLocation(program,'camera');
  const matLoc=gl.getUniformLocation(program,'material'),alphaLoc=gl.getUniformLocation(program,'opacity'),unlitLoc=gl.getUniformLocation(program,'unlit');
  function geometry(positions,normals,indices){
    const vao=gl.createVertexArray();gl.bindVertexArray(vao);
    for(const [location,data] of [[pLoc,positions],[nLoc,normals]]){
      const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
      gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,3,gl.FLOAT,false,0,0);
    }
    const index=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices),gl.STATIC_DRAW);
    return {vao,count:indices.length};
  }
  const head=geometry(mesh.positions,mesh.normals,mesh.indices);
  const wire=geometry(mesh.positions,mesh.normals,mesh.edges);
  const gp=[],gn=[],gi=[];
  const sub=(a,b)=>a.map((v,i)=>v-b[i]);
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const normalize=a=>{const n=Math.hypot(...a);return a.map(v=>v/n);};
  function tube(path,radius=.012,closed=false){
    const start=gp.length/3,sides=8;
    for(let i=0;i<path.length;i++){
      const tangent=normalize(sub(path[closed?(i+1)%path.length:Math.min(i+1,path.length-1)],path[closed?(i-1+path.length)%path.length:Math.max(0,i-1)]));
      const u=normalize(cross(tangent,Math.abs(tangent[1])<.9?[0,1,0]:[0,0,1])),v=cross(tangent,u);
      for(let s=0;s<sides;s++){
        const t=2*Math.PI*s/sides,n=u.map((x,j)=>x*Math.cos(t)+v[j]*Math.sin(t));
        gp.push(...path[i].map((x,j)=>x+n[j]*radius));gn.push(...n);
      }
    }
    for(let i=0;i<(closed?path.length:path.length-1);i++)for(let s=0;s<sides;s++){
      const a=start+i*sides+s,b=start+i*sides+(s+1)%sides,c=start+((i+1)%path.length)*sides+(s+1)%sides,d=start+((i+1)%path.length)*sides+s;
      gi.push(a,b,c,a,c,d);
    }
  }
  for(const sign of [-1,1]){
    const lens=Array.from({length:72},(_,i)=>{
      const t=2*Math.PI*i/72,x=sign*.37+.30*Math.cos(t),y=.22+.205*Math.sin(t);
      return [x,y,-1.23+.19*(x/.73)**2];
    });
    tube(lens,.014,true);
    tube([[sign*.67,.23,-1.07],[sign*.84,.24,-.77],[sign*.96,.22,-.20],[sign*.94,.15,.15]],.012);
  }
  tube([[-.07,.23,-1.23],[-.04,.29,-1.26],[0,.31,-1.27],[.04,.29,-1.26],[.07,.23,-1.23]],.013);
  const glasses=geometry(gp,gn,gi);
  let view='iso',showWire=true;
  function drawPart(part,mode,color,alpha=1,unlit=false){
    gl.bindVertexArray(part.vao);gl.uniform3fv(matLoc,color);gl.uniform1f(alphaLoc,alpha);gl.uniform1i(unlitLoc,unlit?1:0);
    gl.drawElements(mode,part.count,gl.UNSIGNED_SHORT,0);
  }
  function draw(q){
    const rect=canvas.getBoundingClientRect(),ratio=Math.min(devicePixelRatio,1.5),w=Math.round(rect.width*ratio),h=Math.round(rect.height*ratio);if(!w||!h)return;
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    gl.viewport(0,0,w,h);gl.clearColor(.925,.94,.94,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.disable(gl.BLEND);gl.useProgram(program);
    gl.uniform4fv(qLoc,q);gl.uniform1f(aLoc,w/h);gl.uniform2f(camLoc,view==='front'?0:view==='side'?-Math.PI/2:.55,view==='iso'?-.04:0);
    gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(1,1);drawPart(head,gl.TRIANGLES,[.88,.90,.90]);gl.disable(gl.POLYGON_OFFSET_FILL);
    if(showWire){gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);drawPart(wire,gl.LINES,[.18,.25,.26],.24,true);gl.depthMask(true);gl.disable(gl.BLEND);}
    drawPart(glasses,gl.TRIANGLES,[.13,.25,.24]);
  }
  return {draw,setView(value){view=value;},setWire(value){showWire=value;}};
}
