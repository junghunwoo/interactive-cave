"""Convert the attributed Lee Perry-Smith head scan into an offline, embedded mesh.
Source: three.js r180 examples, CC BY3.0; see web/assets/lee-perry-smith/.
No textures, biometric reconstruction or networking at runtime.
"""
from pathlib import Path
import struct,json,math,base64,hashlib,collections
ROOT=Path(__file__).resolve().parents[1]
source=ROOT/'web/assets/lee-perry-smith/LeePerrySmith.glb';raw=source.read_bytes()
assert struct.unpack_from('<I',raw)[0]==0x46546C67
size=struct.unpack_from('<I',raw,12)[0];doc=json.loads(raw[20:20+size]);binary=20+size+8
def accessor(i,fmt,components):
    a=doc['accessors'][i];v=doc['bufferViews'][a['bufferView']];start=binary+v.get('byteOffset',0)+a.get('byteOffset',0);stride=v.get('byteStride',struct.calcsize(fmt)*components)
    return [struct.unpack_from('<'+fmt*components,raw,start+n*stride) for n in range(a['count'])]
positions=accessor(1,'f',3);normals=accessor(2,'f',3);indices=[x[0] for x in accessor(0,'H',1)]
crop=-1.65;scale=3.1/(3.9725468158721924-crop);center_y=(3.9725468158721924+crop)/2;center_z=.25
triangles=[];intersections={}
def intersection(a,b):
    key=tuple(sorted((a,b)))
    if key not in intersections:
        p,q=positions[a],positions[b];t=(crop-p[1])/(q[1]-p[1])
        point=[p[i]+t*(q[i]-p[i]) for i in range(3)];point[1]=crop
        n=[normals[a][i]+t*(normals[b][i]-normals[a][i]) for i in range(3)];length=math.sqrt(sum(x*x for x in n))
        intersections[key]=len(positions);positions.append(point);normals.append([x/length for x in n])
    return intersections[key]
for start in range(0,len(indices),3):
    tri=indices[start:start+3];polygon=[]
    for a,b in zip(tri,tri[1:]+tri[:1]):
        inside=positions[a][1]>=crop;next_inside=positions[b][1]>=crop
        if inside:polygon.append(a)
        if inside!=next_inside:polygon.append(intersection(a,b))
    for i in range(1,len(polygon)-1):triangles.append([polygon[0],polygon[i],polygon[i+1]])
# A planar neck base avoids a jagged cropped-scan silhouette when viewed or rotated.
ring=list(intersections.values())
if ring:
    center=[sum(positions[i][axis] for i in ring)/len(ring) for axis in range(3)]
    ring.sort(key=lambda i:math.atan2(positions[i][2]-center[2],positions[i][0]-center[0]))
    cap_center=len(positions);positions.append(center);normals.append([0,-1,0]);cap=[]
    for i in ring:cap.append(len(positions));positions.append(list(positions[i]));normals.append([0,-1,0])
    for i in range(len(cap)):triangles.append([cap_center,cap[i],cap[(i+1)%len(cap)]])
used=sorted({i for tri in triangles for i in tri});mapping={n:i for i,n in enumerate(used)}
points=[[-positions[i][0]*scale,(positions[i][1]-center_y)*scale,-(positions[i][2]-center_z)*scale] for i in used]
norms=[[-normals[i][0],normals[i][1],-normals[i][2]] for i in used]
triangles=[[mapping[i] for i in t] for t in triangles]
edge_faces=collections.defaultdict(list);longest=[]
for ti,t in enumerate(triangles):
    es=[tuple(sorted((t[i],t[(i+1)%3]))) for i in range(3)]
    longest.append(max(es,key=lambda e:sum((points[e[0]][i]-points[e[1]][i])**2 for i in range(3))))
    for e in es:edge_faces[e].append(ti)
# Remove mutual longest diagonals of adjacent triangles to recover cleaner quad-like wires.
edges=[e for e,fs in edge_faces.items() if not(len(fs)==2 and longest[fs[0]]==e==longest[fs[1]])]
def pack(values,fmt):return base64.b64encode(struct.pack('<'+fmt*len(values),*values)).decode()
quantized=[round(x*10000) for p in points for x in p];assert max(map(abs,quantized))<32768
qnorm=[max(-32767,min(32767,round(x*32767))) for n in norms for x in n]
data={'vertices':len(points),'triangles':len(triangles),'wire_edges':len(edges),
      'positions':pack(quantized,'h'),'normals':pack(qnorm,'h'),'indices':pack([i for t in triangles for i in t],'H'),'edges':pack([i for e in edges for i in e],'H')}
code='''// Infinite, 3D Head Scan by Lee Perry-Smith / Infinite-Realities.
// CC BY3.0. Derived from three.js r180; cropped, rotated, quantized; no textures.
// See assets/lee-perry-smith/ATTRIBUTION.md and original license.
const packed = '''+json.dumps(data,separators=(',',':'))+''';
export function readHeadMesh(){
  const decode=(s,signed)=>{const b=Uint8Array.from(atob(s),c=>c.charCodeAt(0)),d=new DataView(b.buffer),out=[];
    for(let i=0;i<b.length;i+=2)out.push(signed?d.getInt16(i,true):d.getUint16(i,true));return out;};
  return {positions:decode(packed.positions,true).map(x=>x/10000),normals:decode(packed.normals,true).map(x=>x/32767),
    indices:decode(packed.indices,false),edges:decode(packed.edges,false)};
}
'''
(ROOT/'web/head-data.mjs').write_text(code,encoding='utf-8')
report={k:v for k,v in data.items() if k not in ['positions','normals','indices','edges']}
report.update({'original_glb_sha256':hashlib.sha256(raw).hexdigest(),'position_scale':scale,'crop_original_y':crop,'head_forward':'-Z','embedded_offline':True})
(ROOT/'web/assets/lee-perry-smith/CONVERSION.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
print(json.dumps(report))
