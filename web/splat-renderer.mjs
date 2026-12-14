// Small WebGL2 anisotropic Gaussian renderer. Covariance is decoded offline from
// SPZ scale/rotation; perspective Jacobian projects it to a screen-space ellipse.
// Depth sorting + premultiplied alpha; no runtime/CDN library dependency.
const vs=`#version 300 es
precision highp float;
in vec2 corner; in vec3 center; in vec3 diagonal; in vec3 offDiagonal; in vec4 rgba;
uniform mat4 matrix; uniform vec2 viewport; uniform float footprintScale;
out vec2 kernel; out vec4 color;
void main(){
  vec4 p=matrix*vec4(center,1.0);kernel=corner*3.0;color=rgba;
  if(p.w<0.08||p.z < -p.w||p.z>p.w){gl_Position=vec4(2,2,2,1);return;}
  vec3 rowX=vec3(matrix[0][0],matrix[1][0],matrix[2][0]);
  vec3 rowY=vec3(matrix[0][1],matrix[1][1],matrix[2][1]);
  vec3 rowW=vec3(matrix[0][3],matrix[1][3],matrix[2][3]);
  vec3 jx=(rowX*p.w-rowW*p.x)/(p.w*p.w)*viewport.x*.5;
  vec3 jy=(rowY*p.w-rowW*p.y)/(p.w*p.w)*viewport.y*.5;
  mat3 cov=mat3(diagonal.x,offDiagonal.x,offDiagonal.y,offDiagonal.x,diagonal.y,offDiagonal.z,offDiagonal.y,offDiagonal.z,diagonal.z)*footprintScale*footprintScale;
  float a=dot(jx,cov*jx)+.3,b=dot(jx,cov*jy),d=dot(jy,cov*jy)+.3;
  float mid=(a+d)*.5,disc=sqrt(max(0.0,(a-d)*(a-d)*.25+b*b));
  float cap=pow(min(viewport.x,viewport.y)*.18,2.0);
  vec2 major=abs(b)>.00001?normalize(vec2(b,mid+disc-a)):(a>=d?vec2(1,0):vec2(0,1));
  vec2 minor=vec2(-major.y,major.x);
  vec2 shift=major*kernel.x*sqrt(clamp(mid+disc,.3,cap))+minor*kernel.y*sqrt(clamp(mid-disc,.3,cap));
  gl_Position=vec4((p.xy/p.w+shift*2.0/viewport)*p.w,p.z,p.w);
}`;
const fs=`#version 300 es
precision highp float;in vec2 kernel;in vec4 color;out vec4 pixel;
void main(){float power=dot(kernel,kernel);if(power>9.0)discard;float a=min(.98,color.a*exp(-.5*power));if(a<.0039)discard;pixel=vec4(color.rgb*a,a);}`;
function shader(gl,source,type){const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;}
export function createSplatRenderer(gl){
  const program=gl.createProgram(),vertex=shader(gl,vs,gl.VERTEX_SHADER),fragment=shader(gl,fs,gl.FRAGMENT_SHADER);
  gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.deleteShader(vertex);gl.deleteShader(fragment);
  const vao=gl.createVertexArray();gl.bindVertexArray(vao);
  const quad=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,quad);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,1,1,-1,-1,1,1,-1,1]),gl.STATIC_DRAW);
  const attribute=(name,n,type,normalized,stride,offset,divisor)=>{const loc=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,n,type,normalized,stride,offset);gl.vertexAttribDivisor(loc,divisor);};
  attribute('corner',2,gl.FLOAT,false,8,0,0);
  const instances=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,instances);
  attribute('center',3,gl.FLOAT,false,40,0,1);attribute('diagonal',3,gl.FLOAT,false,40,12,1);attribute('offDiagonal',3,gl.FLOAT,false,40,24,1);attribute('rgba',4,gl.UNSIGNED_BYTE,true,40,36,1);
  const matrixLocation=gl.getUniformLocation(program,'matrix'),viewportLocation=gl.getUniformLocation(program,'viewport'),footprintLocation=gl.getUniformLocation(program,'footprintScale');
  let current,words,sorted,buckets,counts,lastMatrix,lastStride,lastCount=0;const bins=1024;
  return function draw(scan,matrix,width,height,budget=Infinity){
    if(current!==scan){current=scan;words=new Uint32Array(scan.render.buffer,scan.render.byteOffset);sorted=new Uint32Array(words.length);buckets=new Uint16Array(scan.meta.points);counts=new Uint32Array(bins);lastMatrix=null;}
    const stride=Math.max(1,Math.ceil(scan.meta.points/budget));
    const reuse=lastMatrix&&lastStride===stride&&matrix.every((v,i)=>v===lastMatrix[i]);
    let count=lastCount;
    gl.useProgram(program);gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,instances);
    if(!reuse){
    counts.fill(0);const floats=scan.floats;
    for(let i=0;i<scan.meta.points;i+=stride){
      const j=i*10,x=floats[j],y=floats[j+1],z=floats[j+2];
      const w=matrix[3]*x+matrix[7]*y+matrix[11]*z+matrix[15];
      const px=matrix[0]*x+matrix[4]*y+matrix[8]*z+matrix[12],py=matrix[1]*x+matrix[5]*y+matrix[9]*z+matrix[13];
      if(w<.08||Math.abs(px)>w*1.3||Math.abs(py)>w*1.3){buckets[i]=65535;continue;}
      const bucket=Math.min(bins-1,Math.max(0,bins-1-Math.floor(w/60*bins)));buckets[i]=bucket;counts[bucket]++;
    }
    count=0;for(let i=0;i<bins;i++){const n=counts[i];counts[i]=count;count+=n;}
    for(let i=0;i<scan.meta.points;i+=stride){const b=buckets[i];if(b===65535)continue;const j=counts[b]++*10;for(let c=0;c<10;c++)sorted[j+c]=words[i*10+c];}
    gl.bufferData(gl.ARRAY_BUFFER,sorted.subarray(0,count*10),gl.DYNAMIC_DRAW);
    lastMatrix=new Float32Array(matrix);lastStride=stride;lastCount=count;
    }
    gl.uniformMatrix4fv(matrixLocation,false,matrix);gl.uniform2f(viewportLocation,width,height);
    gl.uniform1f(footprintLocation,Math.sqrt(stride));
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
    gl.drawArraysInstanced(gl.TRIANGLES,0,6,count);
    gl.depthMask(true);gl.disable(gl.BLEND);
  };
}
