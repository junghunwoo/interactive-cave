"""Build the small Sasaek pilot from the supplied SPZ v3 (not the full campus).

Python 3 + numpy 2.4.6 + scipy 1.17.1. Run with --source and --output.
SPZ specification: https://github.com/nianticlabs/spz (MIT, see THIRD_PARTY_NOTICES).
No network, original overwrite, or board access. SH0 appearance only.
"""
import argparse, gzip, hashlib, json, struct
from pathlib import Path
import numpy as np
from scipy import ndimage

def decode(source):
    with gzip.open(source, 'rb') as f:
        magic,version,n,degree,bits,flags,_=struct.unpack('<III4B',f.read(16))
        if magic!=0x5053474e or version!=3 or flags!=0 or degree>3:
            raise ValueError('This reproducible pilot converter accepts the supplied legacy SPZ v3 only')
        p=np.frombuffer(f.read(n*9),np.uint8).reshape(n,3,3).astype(np.int32)
        p=p[:,:,0]+(p[:,:,1]<<8)+(p[:,:,2]<<16)
        p=((p^0x800000)-0x800000).astype(np.float32)/(1<<bits)
        alpha=np.frombuffer(f.read(n),np.uint8)
        color=np.frombuffer(f.read(n*3),np.uint8).reshape(n,3)
        scale=np.exp(np.frombuffer(f.read(n*3),np.uint8).reshape(n,3).astype(np.float32)/16-10)
        packed=np.frombuffer(f.read(n*4),'<u4').copy()
    rgb=np.clip((color.astype(np.float32)/255-.5)/.15*.28209479177387814+.5,0,1)
    return p,alpha,rgb,scale,packed

def quaternion(packed):
    largest=packed>>30; q=np.zeros((len(packed),4),np.float32)
    for component in range(3,-1,-1):
        used=largest!=component
        word=packed[used]&1023
        q[used,component]=(word&511)/511*np.sqrt(.5)*np.where(word&512,-1,1)
        packed[used]>>=10
    q[np.arange(len(q)),largest]=np.sqrt(np.maximum(0,1-(q*q).sum(axis=1)))
    return q

def build(source,output):
    output.mkdir(parents=True,exist_ok=True)
    p,a,rgb,s,packed=decode(source); original_count=len(p)
    # White/mosaic paving east of the blue fountain. Original RUB coordinate units.
    origin=np.array([18.,-2.015,0.],np.float32)
    p=p-origin
    # Preserve more roadside context and detail around the same spawn point.
    visual_half=[25.5,27.];visual_height=13.5;lod_cell=.035;point_budget=600000
    keep=(a>=40)&(np.abs(p[:,0])<visual_half[0])&(np.abs(p[:,2])<visual_half[1])&(p[:,1]>-.65)&(p[:,1]<visual_height)&(s.max(axis=1)<.7)
    ids=np.flatnonzero(keep)
    # Spatially stratified LOD: retain the most opaque splat in each LOD cell,
    # then a fixed seeded selection if necessary. Never depend on source ordering.
    grid=np.floor(p[ids]/lod_cell).astype(np.int32)
    key=(grid[:,0]+2000).astype(np.int64)*16000000+(grid[:,1]+2000)*4000+grid[:,2]+2000
    order=np.lexsort((-a[ids].astype(np.int16),key));sorted_key=key[order]
    ids=ids[order[np.r_[True,sorted_key[1:]!=sorted_key[:-1]]]]
    if len(ids)>point_budget:
        ids=np.sort(np.random.default_rng(20261215).choice(ids,point_budget,replace=False))
    q=quaternion(packed[ids].copy()); x,y,z,w=q.T
    R=np.empty((len(ids),3,3),np.float32)
    R[:,0,:]=np.stack([1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],axis=1)
    R[:,1,:]=np.stack([2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],axis=1)
    R[:,2,:]=np.stack([2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)],axis=1)
    cov=(R*np.minimum(s[ids],.5)[:,None,:]**2)@R.transpose(0,2,1)
    dtype=np.dtype([('position','<f4',3),('diag','<f4',3),('off','<f4',3),('color','u1',4)])
    data=np.empty(len(ids),dtype=dtype);data['position']=p[ids]
    data['diag']=np.diagonal(cov,axis1=1,axis2=2)
    data['off']=np.stack([cov[:,0,1],cov[:,0,2],cov[:,1,2]],axis=1)
    data['color']=np.column_stack([(rgb[ids]*255).round().astype(np.uint8),a[ids]])
    (output/'sasaek-pilot.gsbin').write_bytes(struct.pack('<4sIII',b'CGS1',len(ids),40,0)+data.tobytes())
    # Collision/depth proxy: high-opacity, bounded-size splats only. Require local
    # support and a connected patch. Do not treat a lone floater as a solid wall.
    cell=.16;low=np.array([-13.5,-.32,-13.5],np.float32);dims=np.array([171,34,171])
    index=np.floor((p-low)/cell).astype(np.int32)
    valid=(a>=110)&(s.max(axis=1)<.22)&(p[:,1]>.14)&np.all((index>=0)&(index<dims),axis=1)
    index=index[valid]; flat=np.ravel_multi_index(index.T,tuple(dims))
    counts=np.bincount(flat,minlength=int(np.prod(dims))).reshape(tuple(dims))
    support=ndimage.convolve(counts.astype(np.float32),np.ones((3,3,3)),mode='constant')
    solid=(counts>=2)&(support>=12)
    labels,n=ndimage.label(solid,structure=np.ones((3,3,3)))
    sizes=np.bincount(labels.ravel());solid &= sizes[labels]>=10
    solid=ndimage.binary_closing(solid,structure=ndimage.generate_binary_structure(3,1))
    # Signed distance gives continuous interpolation across voxel boundaries.
    sdf=(ndimage.distance_transform_edt(~solid)-ndimage.distance_transform_edt(solid))*cell
    sdf=np.clip(sdf,-3,3).astype('<f4')
    # JS/GL index order x + nx*(y + ny*z).
    sdf_bytes=sdf.transpose(2,1,0).copy().tobytes()
    (output/'sasaek-collision.bin').write_bytes(sdf_bytes)
    meta={'schema':'ipc.cave.splat-pilot.v1','source':'사색의광장.spz','creator':'준형 학생',
          'location':'교내 사색의 광장','originalBytes':source.stat().st_size,
          'originalSHA256':hashlib.sha256(source.read_bytes()).hexdigest(),'originalPoints':original_count,
          'points':len(ids),'appearance':f'anisotropic Gaussian, SH0 only, {lod_cell} scan-unit LOD',
          'originalOriginRUB':origin.tolist(),'units':'original scan units; metric scale unverified',
          'spawn':[0,0],'heading':-np.pi/2,'visualBounds':[[-visual_half[0],-.65,-visual_half[1]],[visual_half[0],visual_height,visual_half[1]]],
          'walkBounds':[[-7.5,-9],[5.25,9]],'walkSpanScaleFromV6':1.5,'lodCell':lod_cell,
          'grid':{'cell':cell,'low':low.tolist(),'dims':dims.tolist(),
          'solidCells':int(solid.sum()),'minOpacity':110/255,'maxSigma':.22,'minCellPoints':2,'minNeighborhoodPoints':12,'minComponentCells':10},
          'renderFile':'sasaek-pilot.gsbin','collisionFile':'sasaek-collision.bin'}
    for name in [meta['renderFile'],meta['collisionFile']]:
        meta[name]={'bytes':(output/name).stat().st_size,'sha256':hashlib.sha256((output/name).read_bytes()).hexdigest()}
    (output/'sasaek-pilot.json').write_text(json.dumps(meta,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
    print(json.dumps({'points':len(ids),'solidCells':int(solid.sum()),'outputBytes':sum(f.stat().st_size for f in output.iterdir())}))

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--source',type=Path,required=True);parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args();build(args.source,args.output)
