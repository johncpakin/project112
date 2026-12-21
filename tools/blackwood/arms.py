"""zombieForest gloves and sleeves, sculpted entirely in script.

  Blender -b -t 4 --factory-startup --python-exit-code 1 -P tools/blackwood/arms.py -- [--proof DIR [name ...]]

1. sculpt   One right hand as a signed distance field in a relaxed "design" pose,
            with the fingers fanned so nothing fuses. Quadriflow gives it quads.
2. dress    Guards, cuff, watch and patches are laid onto that skin by ray and
            borrow its weights, so they cannot float off or sink in.
3. drape    The sleeve is a cloth tube, longer than the arm, left to buckle.
4. bake     Creases, seams, stitches, grain and wear go into one leather atlas.
5. rig      The skin is bound in the design pose. The nodes are exported in the
            grip pose the runtime expects, so straight and closed fingers are
            both only half a bend away from the sculpt.

Hand space, in millimetres: +x back of the hand, +y thumb side, +z elbow.
"""
from math import pi, sin, cos, sqrt, radians
from pathlib import Path
from mathutils import Vector, Euler, Matrix, Quaternion
from mathutils.bvhtree import BVHTree
import bpy
import bmesh
import json
import struct
import numpy as np
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
GLB = ROOT / 'public/models/blackwood/arms.glb'
BLEND = ROOT / 'assets/blackwood/arms.blend'
for path in (GLB, BLEND):
    path.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
scene = bpy.context.scene
V = Vector
TAU = 2*pi
T0 = time.time()
def log(*a): print(f'[{time.time()-T0:5.1f}s]', *a, flush=True)

HIDE, CLOTH, METAL = 0, 1, 2
ATLAS = 1024
STRIP = 88          # Pixels at the foot of the atlas kept for flat swatches.
DIGITS = ['Index', 'Middle', 'Ring', 'Little', 'Thumb']

# ---------------------------------------------------------------- skeleton ----
# Glove frames. The left is a mirror image, with its own grip orientation.
_k = sqrt(.98**2+.19**2)
ISO = {'R': (Matrix(((1,0,0),(0,.98/_k,.19/_k),(0,-.19/_k,.98/_k))), V((0,0,5))),
       'L': (Matrix(((0,0,-1),(-1,0,0),(0,-1,0))), V((0,-3,0)))}
ORIGIN = {'R': V((0,0,0)), 'L': V((0,35,-300))}
LEFT_REST = Euler((.61,.19,-.28),'ZXY').to_matrix()
GAME_TO_BLENDER = Matrix(((1,0,0),(0,0,-1),(0,1,0)))
def to_glove(side, p): return ISO[side][0] @ V(p) + ISO[side][1]

# Knuckle, two hinges and fingertip of every digit in the exported grip pose.
GRIP = {
 'R': {'Index': [(29.6,32.4,-7),(9,32.9,-33.6),(-21,33.3,-29.8),(-29.5,34.5,-4)],
       'Middle':[(31.2,11,-9.6),(9,10.6,-36.8),(-22,10.3,-32.8),(-31,9.6,-5)],
       'Ring':  [(30,-10.7,-7.8),(8.8,-11.3,-34.8),(-21.4,-11.9,-30.8),(-29,-12.2,-3)],
       'Little':[(28,-30.4,-3.4),(8.4,-30.9,-29.2),(-20.4,-31.3,-25.6),(-28,-31.5,-3)],
       'Thumb': [(13,5,46.9),(-15,15,36.9),(-28,28,20),(-33,33,-9)]},
 'L': {'Index': [(33.6,32.5,-8.2),(12.8,32.9,-37.6),(-18.4,33.3,-33.4),(-24,33.3,-5)],
       'Middle':[(34.8,11,-10.8),(11.8,10.6,-42.6),(-21.7,10.3,-37.8),(-27,10,-8)],
       'Ring':  [(34,-10.7,-9.2),(13,-11.3,-38.6),(-17.8,-11.8,-34.2),(-23,-12,-5)],
       'Little':[(31.6,-30.5,-4.4),(14,-30.9,-28.8),(-11.6,-31.2,-25),(-16,-32,-1)],
       'Thumb': [(18,0,45),(-8,9.6,41),(-25.6,19.6,32),(-34,31,8)]},
}
PALM = {'R': (V((29,-13,58.9)),V((26,-1.7,-14))), 'L': (V((40.8,-30.5,53.1)),V((36,-1,-14)))}
# The wrist turns inside the carpals, just behind the heel of the palm.
WRIST = V((16,-4,62))
FOREARM = V((.05,-.05,1)).normalized()
FORE_LAT = (V((0,1,0))-FOREARM*FOREARM.y).normalized()
FORE_BACK = FORE_LAT.cross(FOREARM).normalized()
TWIST = [('Forearm_Mid',105),('Forearm_Elbow',215)]     # Roll helpers, mm behind the wrist.
# The exported forearm direction, kept from the first version of the rig.
_t = LEFT_REST.transposed() @ V((-.58,-.56,.88)).normalized()
REST_ARM = {'R': V((.63,-.60,.91)).normalized(), 'L': _t}

def yrot(v, a): return Quaternion((0,1,0),a) @ v
def design_chains():
    out = {}
    for name in DIGITS[:4]:
        j = [V(p) for p in GRIP['R'][name]]
        fan = radians({'Index':7.5,'Middle':2.2,'Ring':-3.2,'Little':-9.5}[name])
        pts, angle = [j[0]], 0
        for k,bend in enumerate((24,38,33)):
            angle += radians(bend)
            d = Quaternion((1,0,0),fan) @ yrot(V((0,0,-1)),angle)
            pts.append(pts[-1]+d*(j[k+1]-j[k]).length)
        out[name] = pts
    j = [V(p) for p in GRIP['R']['Thumb']]
    dirs = [(j[k+1]-j[k]).normalized() for k in range(3)]
    dirs = [yrot(dirs[0],0),yrot(dirs[1],.16),yrot(dirs[2],.34)]
    turn = Quaternion((0,0,-1),.42) @ Quaternion((0,1,0),.16)
    pts = [j[0]]
    for k in range(3): pts.append(pts[-1]+(turn@dirs[k])*(j[k+1]-j[k]).length)
    out['Thumb'] = pts
    return out
DESIGN = {'R': design_chains()}
# The left sculpt is the same skin, stretched bone by bone to its own lengths.
DESIGN['L'] = {}
for name,pts in DESIGN['R'].items():
    j = [V(p) for p in GRIP['L'][name]]
    q = [j[0]]
    for k in range(3): q.append(q[-1]+(pts[k+1]-pts[k]).normalized()*(j[k+1]-j[k]).length)
    DESIGN['L'][name] = q

def frame(d, lat, at):
    """Bone matrix: y along the bone, x toward the thumb side."""
    y = d.normalized()
    x = (lat-y*lat.dot(y)).normalized()
    z = x.cross(y)
    return Matrix(((x.x,y.x,z.x,at.x),(x.y,y.y,z.y,at.y),(x.z,y.z,z.z,at.z),(0,0,0,1)))

def skeleton(side):
    """name -> (parent, design matrix, exported matrix, length) in the glove frame."""
    R = ISO[side][0]
    lat = R @ V((0,1,0))
    g = lambda p: to_glove(side,p)
    out = {}
    a,b = PALM[side]
    m = frame(g(b)-g(a),lat,g(a))
    out['Palm'] = (None,m,m,(b-a).length)
    for name in DIGITS:
        D,B = DESIGN[side][name],[V(p) for p in GRIP[side][name]]
        for k in range(3):
            out[f'{name}_{k+1:02}'] = (f'{name}_{k:02}' if k else 'Palm',
                frame(g(D[k+1])-g(D[k]),lat,g(D[k])), frame(g(B[k+1])-g(B[k]),lat,g(B[k])), (B[k+1]-B[k]).length)
    straight = (R @ FOREARM).normalized()
    d = frame(straight,R @ FORE_LAT,g(WRIST))
    swing = straight.rotation_difference(REST_ARM[side]).to_matrix().to_4x4()
    b = Matrix.Translation(g(WRIST)) @ swing @ Matrix.Translation(-g(WRIST)) @ d
    out['Sleeve'] = ('Palm',d,b,TWIST[0][1])
    for name,u in TWIST:
        off = Matrix.Translation((0,u,0))
        out[name] = ('Sleeve',d@off,b@off,80)
    return out
BONES = [*(f'{n}_{k:02}' for n in DIGITS for k in (1,2,3)),'Palm','Sleeve',*(n for n,_ in TWIST)]
ID = {n:i for i,n in enumerate(BONES)}

# ------------------------------------------------------------------ sculpt ----
A3 = lambda v: np.asarray(v,dtype=np.float32)
def ss(a,b,x):
    t = np.clip((x-a)/(b-a),0,1)
    return t*t*(3-2*t)
def smin(a,b,k):
    h = np.clip(.5+.5*(b-a)/k,0,1)
    return b+(a-b)*h-k*h*(1-h)
def cone(P,a,b,ra,rb):
    a,b = A3(a),A3(b)
    ab = b-a
    t = np.clip((P-a)@ab/(ab@ab),0,1)
    return np.linalg.norm(P-a-t[...,None]*ab,axis=-1)-(ra+(rb-ra)*t)
def blob(P,c,r,axes=None):
    q = P-A3(c)
    if axes is not None: q = q@A3(axes).T
    r = A3(r)
    k0 = np.linalg.norm(q/r,axis=-1)
    k1 = np.linalg.norm(q/(r*r),axis=-1)+1e-9
    return k0*(k0-1)/k1
RADII = {'Index':(11.0,10.2,9.1,7.9),'Middle':(11.3,10.4,9.3,8.1),'Ring':(10.9,9.9,8.9,7.8),'Little':(10.1,8.9,8.0,7.0),
         'Thumb':(15,12.4,11.2,9.0)}
def dorsal(name,k):
    p = DESIGN['R'][name]
    d = (p[k+1]-p[k]).normalized()
    if name=='Thumb':
        # The thumbnail faces away from the fingers and up toward the thumb side.
        n = V((.45,.62,.64))
        return (n-d*n.dot(d)).normalized()
    y = V((0,1,0))
    y = (y-d*y.dot(d)).normalized()
    return d.cross(y).normalized()

def parts(P):
    """Distances to the palm, each digit and the wrist, before blending."""
    D = DESIGN['R']
    W = np.array(WRIST)
    palm = None
    for name,y,x in (('Index',12,0),('Middle',3.5,1.5),('Ring',-5.5,1),('Little',-13.5,-1)):
        root = V((WRIST.x+4+x,WRIST.y+y,WRIST.z-12))
        c = cone(P,root,D[name][0]-V((1.2,0,0)),15.5,13.2)
        palm = c if palm is None else smin(palm,c,11)
    # Pads under the knuckles, heel of the thumb and little-finger edge.
    for name in DIGITS[:4]:
        palm = smin(palm,blob(P,D[name][0]+V((-10.5,0,6)),(9,10.5,11)),8)
    palm = smin(palm,blob(P,(7,-25,34),(16,14.5,29)),13)
    palm = smin(palm,blob(P,(5,14,39),(18.5,16.5,24)),14)
    # A cupped centre.
    palm = -smin(-palm,blob(P,(-13,0,20),(15.5,15,26)),9)
    wrist_u = (P-W)@A3(FOREARM)
    b,l = (P-W)@A3(FORE_BACK),(P-W)@A3(FORE_LAT)
    q = np.stack((b/20.2,l/28.2),-1)
    k0 = np.linalg.norm(q,axis=-1)
    wrist = k0*(k0-1)/(np.linalg.norm(np.stack((b/20.2**2,l/28.2**2),-1),axis=-1)+1e-9)
    wrist = np.maximum(wrist,-(wrist_u+18))
    digits = []
    for name in DIGITS:
        p,r = D[name],RADII[name]
        d = None
        for k in range(3):
            a,b_ = p[k],p[k+1]
            dirn = (b_-a).normalized()
            if k==2: b_ = b_-dirn*(r[3]-2.6)
            c = cone(P,a,b_,r[k],r[k+1])
            d = c if d is None else smin(d,c,3)
            # Soft pad on the gripping side, a little knuckle on the other.
            up = dorsal(name,k)
            mid = a.lerp(b_,.55)-up*(2.4 if k<2 else 2.0)
            axes = (up,dirn.cross(up),dirn)
            L = (b_-a).length
            if not (name=='Thumb' and k==0):
                d = smin(d,blob(P,mid,(r[k+1]*.95,r[k+1]*1.02,L*.46),axes),4)
            if k: d = smin(d,blob(P,a+up*2.2,(r[k]*.93,r[k]*.95,7.5),axes),5)
        digits.append(d)
    return palm,wrist,digits

def sdf(P, full=False):
    palm,wrist,digits = parts(P)
    D = DESIGN['R']
    body = smin(palm,wrist,17)
    fingers = digits[0]
    for d in digits[1:4]: fingers = smin(fingers,d,2.6)
    # Webbing: a low saddle between neighbouring fingers.
    for a,b in zip(DIGITS[:3],DIGITS[1:4]):
        da,db = (D[a][1]-D[a][0]).normalized(),(D[b][1]-D[b][0]).normalized()
        web = cone(P,D[a][0]+da*9-V((3,0,0)),D[b][0]+db*9-V((3,0,0)),7.2,7.2)
        fingers = smin(fingers,web,5)
    body = smin(body,fingers,6.5)
    thumb = digits[4]
    saddle = cone(P,D['Thumb'][1].lerp(D['Thumb'][0],.45)+V((3,4,-5)),D['Index'][0]+V((-6,-2,13)),8.5,8)
    thumb = smin(thumb,saddle,12)
    d = np.maximum(smin(body,thumb,9),(P-np.array(WRIST,np.float32))@A3(FOREARM)-31)
    return (d,palm,wrist,digits) if full else d

def surface_nets(lo,hi,h):
    axes = [np.arange(a,b+h,h,dtype=np.float32) for a,b in zip(lo,hi)]
    shape = tuple(len(a) for a in axes)
    F = np.empty(shape,np.float32)
    for i0 in range(0,shape[0],12):
        g = np.stack(np.meshgrid(axes[0][i0:i0+12],axes[1],axes[2],indexing='ij'),-1)
        F[i0:i0+12] = sdf(g)
    S = F<0
    cells = np.zeros(tuple(s-1 for s in shape),np.int8)
    corners = [(i,j,k) for i in (0,1) for j in (0,1) for k in (0,1)]
    view = lambda A,c: A[c[0]:shape[0]-1+c[0],c[1]:shape[1]-1+c[1],c[2]:shape[2]-1+c[2]]
    for c in corners: cells += view(S,c)
    active = (cells>0)&(cells<8)
    acc = np.zeros((active.sum(),3),np.float64); cnt = np.zeros(active.sum())
    for a in corners:
        for ax in range(3):
            if a[ax]: continue
            b = tuple(1 if i==ax else a[i] for i in range(3))
            fa,fb = view(F,a)[active],view(F,b)[active]
            hit = (fa<0)!=(fb<0)
            t = np.where(hit,fa/(np.where(hit,fa-fb,1)),0)
            p = np.tile(np.array(a,float),(len(fa),1)); p[:,ax] = t
            acc[hit] += p[hit]; cnt[hit] += 1
    idx = -np.ones(active.shape,np.int64); idx[active] = np.arange(active.sum())
    verts = (np.argwhere(active)+acc/cnt[:,None])*h+np.array(lo)
    quads = []
    for ax in range(3):
        u,v = (ax+1)%3,(ax+2)%3
        sl = [slice(1,-1)]*3; sl[ax] = slice(0,-1)
        sl2 = [slice(1,-1)]*3; sl2[ax] = slice(1,None)
        A,B = S[tuple(sl)],S[tuple(sl2)]
        for flip,mask in ((False,A&~B),(True,B&~A)):
            e = np.argwhere(mask); e[:,u]+=1; e[:,v]+=1
            def cell(du,dv):
                q = e.copy(); q[:,u]-=du; q[:,v]-=dv
                return idx[q[:,0],q[:,1],q[:,2]]
            q = np.stack((cell(1,1),cell(0,1),cell(0,0),cell(1,0)),1)
            quads.append(q[:,::-1] if flip else q)
    return verts,np.concatenate(quads)

def project(P,steps=3):
    P = P.astype(np.float32)
    e = .25
    for _ in range(steps):
        d = sdf(P)
        g = np.stack([sdf(P+A3(o)*e)-sdf(P-A3(o)*e) for o in np.eye(3)],-1)
        g /= np.linalg.norm(g,axis=-1,keepdims=True)+1e-9
        P = P-g*np.clip(d,-2,2)[:,None]
    return P,g

def sculpt(faces=4120):
    lo,hi = (-68,-62,-92),(58,86,WRIST.z+38)
    # A cell that two sheets share makes a fused edge. Nudge the grid until none do.
    for h in (1.25,1.22,1.28,1.19,1.31,1.16,1.13,1.1):
        v,q = surface_nets(lo,hi,h)
        e = np.sort(np.concatenate([q[:,[i,(i+1)%4]] for i in range(4)]),axis=1)
        if np.unique(e,axis=0,return_counts=True)[1].max()==2: break
    log('field',len(v),'vertices at',h,'mm')
    mesh = bpy.data.meshes.new('sculpt'); mesh.from_pydata(v.tolist(),[],q.tolist()); mesh.update()
    obj = bpy.data.objects.new('sculpt',mesh); scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    # Quadriflow needs one closed surface.
    bm = bmesh.new(); bm.from_mesh(mesh)
    bmesh.ops.triangulate(bm,faces=bm.faces); bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    bm.to_mesh(mesh); bm.free()
    # Now and then a seed collapses to nothing or to NaN. Take the first sound one.
    source = obj.data
    for seed in range(3,20):
        obj.data = source.copy()
        bpy.ops.object.quadriflow_remesh(mode='FACES',target_faces=faces,seed=seed,use_mesh_symmetry=False)
        P = np.array([v.co for v in obj.data.vertices])
        size = np.ptp(P,axis=0) if len(P) else np.zeros(3)
        log('quadriflow seed',seed,len(obj.data.polygons),'faces',size.round())
        if np.isfinite(size).all() and size[2]>150 and len(obj.data.polygons)<faces*1.5: break
    else: raise RuntimeError('Quadriflow found no usable mesh')
    bm = bmesh.new(); bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    bm.verts.ensure_lookup_table()
    P = np.array([v.co for v in bm.verts])
    keep = (P-np.array(WRIST))@np.array(FOREARM)<27
    P[keep] = project(P[keep])[0]
    for vert,p in zip(bm.verts,P): vert.co = p
    # Even out the quads, then settle back onto the sculpt.
    for _ in range(2):
        bmesh.ops.smooth_vert(bm,verts=[v for v,k in zip(bm.verts,keep) if k],factor=.4,use_axis_x=True,use_axis_y=True,use_axis_z=True)
    P = np.array([v.co for v in bm.verts]); P[keep] = project(P[keep])[0]
    for vert,p in zip(bm.verts,P): vert.co = p
    bmesh.ops.delete(bm,geom=[v for v,k in zip(bm.verts,keep) if not k],context='VERTS')
    bm.verts.index_update()
    P = np.array([v.co for v in bm.verts]); F = [[v.index for v in f.verts] for f in bm.faces]
    bm.free(); bpy.data.objects.remove(obj)
    return P,F

# ----------------------------------------------------------------- weights ----
def forearm_weights(u):
    """Bend blends over the carpals. Roll fades in down the forearm."""
    u = np.asarray(u,float)
    W = np.zeros((*u.shape,len(BONES)))
    wrist = ss(-20,17,u)
    a,b = ss(38,TWIST[0][1]+22,u),ss(TWIST[0][1]+8,TWIST[1][1]+18,u)
    W[...,ID['Palm']] = 1-wrist
    W[...,ID['Sleeve']] = wrist*(1-a)
    W[...,ID['Forearm_Mid']] = wrist*a*(1-b)
    W[...,ID['Forearm_Elbow']] = wrist*a*b
    return W

def edges_of(F):
    e = np.array([(f[i],f[(i+1)%len(f)]) for f in F for i in range(len(f))])
    e.sort(axis=1)
    return np.unique(e,axis=0)
def relax(values,E,n,keep=0.5,fixed=None):
    count = np.bincount(E.ravel(),minlength=len(values))[:,None]
    for _ in range(n):
        s = np.zeros_like(values)
        np.add.at(s,E[:,0],values[E[:,1]]); np.add.at(s,E[:,1],values[E[:,0]])
        new = values*keep+(1-keep)*s/np.maximum(count,1)
        if fixed is not None: new = np.where(fixed[:,None],values,new)
        values = new
    return values

def hand_weights(P,F):
    D = DESIGN['R']
    _,palm,wrist,digits = sdf(P,True)
    dig = np.stack(digits,-1)
    body = np.minimum(palm,wrist)
    share = np.exp(-(dig[:,:4]-dig[:,:4].min(1,keepdims=True))/1.3); share /= share.sum(1,keepdims=True)
    W = forearm_weights((P-np.array(WRIST))@np.array(FOREARM))
    chains = np.zeros((len(P),5,3)); grip = np.zeros((len(P),5))
    for i,name in enumerate(DIGITS):
        p = [np.array(q) for q in D[name]]
        d = [(p[k+1]-p[k])/np.linalg.norm(p[k+1]-p[k]) for k in range(3)]
        hinge = []
        for k in (1,2):
            n = d[k-1]+d[k]; n /= np.linalg.norm(n)
            hinge.append(ss(-7.5,7.5,(P-p[k])@n))
        chains[:,i,0] = 1-hinge[0]; chains[:,i,1] = hinge[0]*(1-hinge[1]); chains[:,i,2] = hinge[0]*hinge[1]
        if name!='Thumb':
            n = d[0]+np.array((0,0,-1.)); n /= np.linalg.norm(n)
            grip[:,i] = ss(-9,11,(P-p[0])@n)*share[:,i]
        else:
            s = (P-p[0])@d[0]
            away = np.minimum(dig[:,:4].min(1),body+ss(14,30,s)*9)
            grip[:,i] = ss(-1,25,s)*ss(-9,8,away-dig[:,4])
    t = grip[:,4:5]
    grip[:,:4] *= 1-t
    rest = 1-grip.sum(1,keepdims=True)
    W *= rest
    for i in range(5):
        for k in range(3): W[:,ID[f'{DIGITS[i]}_{k+1:02}']] += grip[:,i]*chains[:,i,k]
    E = edges_of(F)
    # Skin around the thumb saddle slides more than skin on the fingers.
    near = np.exp(-np.linalg.norm(P-np.array(D['Thumb'][1].lerp(D['Index'][0],.4)),axis=1)**2/26**2)
    a = relax(W,E,3); b = relax(a,E,14)
    return limit(a+(b-a)*near[:,None])

def limit(W,n=4):
    order = np.argsort(-W,axis=1)[:,n:]
    W = W.copy(); np.put_along_axis(W,order,0,1)
    W[W<.004] = 0
    return W/W.sum(1,keepdims=True)

# ------------------------------------------------------------------- parts ----
class Part:
    """Everything one hand wears, gathered in hand space."""
    def __init__(self):
        self.P,self.W,self.C = [],[],[]
        self.faces,self.slots,self.uvs = [],[],[]
        self.n = 0
    def add(self,P,F,W,color,mat,uv):
        P = np.asarray(P,float)
        self.P.append(P); self.W.append(W); self.C.append(np.broadcast_to(np.asarray(color,float),(len(P),3)).copy())
        self.faces += [[i+self.n for i in f] for f in F]
        self.slots += [mat]*len(F); self.uvs += uv
        self.n += len(P)
        return self

def linear(h): return np.array([((int(h[i:i+2],16)/255+.055)/1.055)**2.4 for i in (0,2,4)])
SWATCH = ['1F2022','322F2B','8A7A55','151617','14231F','D9783E','E6DAB4','D2A75C']
RUBBER,LEATHER,THREAD,NYLON,DIAL,ORANGE,CREAM,GOLD = range(8)
PXMM = 3.6
def swatch_uv(i,x,y):
    """A few millimetres of flat material from the foot of the atlas."""
    cx,cy = (i+.5)*ATLAS/8,STRIP/2
    return ((cx+np.clip(x*PXMM,-56,56))/ATLAS,(cy+np.clip(y*PXMM,-36,36))/ATLAS)

class Body:
    def __init__(self,P,F,W):
        self.P,self.F,self.W = P,F,W
        self.tree = BVHTree.FromPolygons([V(p) for p in P],F)
        self.tris = [(f[0],f[1],f[2]) for f in F]
    def cast(self,p,d,reach=14):
        hit = self.tree.ray_cast(V(p)+V(d)*reach,-V(d),reach*3)
        return hit if hit[0] is not None else self.tree.find_nearest(V(p))
    def weigh(self,p,i=None):
        q,_,i,_ = self.tree.find_nearest(V(p))
        f = self.F[i]
        d = np.linalg.norm(self.P[f]-np.array(q),axis=1)
        w = 1/(d+.05)**2
        return (self.W[f]*w[:,None]).sum(0)/w.sum()

def grid_faces(nu,nv,wrap=False,flip=False):
    F = []
    for j in range(nv-1):
        for i in range(nu if wrap else nu-1):
            k = (i+1)%nu
            f = [j*nu+i,j*nu+k,(j+1)*nu+k,(j+1)*nu+i]
            F.append(f[::-1] if flip else f)
    return F

def pad(part,body,centre,out,along,w,l,height,swatch,n=(9,11),power=.55,segments=None,rim=-.8,mat=HIDE,color=(1,1,1),taper=0,bow=0):
    """A raised panel poured onto the skin. Its rim sinks below the surface."""
    out = V(out).normalized(); along = V(along); along = (along-out*along.dot(out)).normalized()
    side = along.cross(out)
    nu,nv = n
    P,C,W,uv = [],[],[],[]
    # Rows bunch at the edge so the bevel stays crisp.
    axis = lambda m: np.concatenate(([-1,-.9],np.linspace(-.78,.78,m-4),[.9,1]))
    for b in axis(nv):
        for a in axis(nu):
            # Square to rounded rectangle.
            m = max(abs(a),abs(b)); r = (abs(a)**(2/power)+abs(b)**(2/power))**(power/2)
            k = m/r if r>0 else 1
            x,y = a*k*w*(1-taper*b),b*k*l
            p = V(centre)+side*x+along*(y+bow*a*a)
            hit,nrm,_,_ = body.cast(p,out)
            edge = 1-m
            h = rim if edge<.01 else height*(.55 if edge<.15 else 1)
            shade = .8 if edge<.01 else 1.12 if edge<.15 else 1
            if segments and edge>.15:
                g = max(np.exp(-((b-s)/.055)**2) for s in segments)
                h -= height*.62*g; shade *= 1-.5*g
            q = hit+(nrm*.5+out*.5).normalized()*h
            P.append(q); C.append(np.array(color)*shade); W.append(body.weigh(hit)); uv.append((x,y))
    F = grid_faces(nu,nv,flip=False)
    luv = []
    for f in F: luv += [swatch_uv(swatch,*uv[i]) if mat==HIDE else (uv[i][0]/64+.3,uv[i][1]/64+.4) for i in f]
    part.add(P,F,np.array(W),np.array(C),mat,luv)

def arm_point(u,theta,rb,rl):
    return WRIST+FOREARM*u+FORE_BACK*(cos(theta)*rb)+FORE_LAT*(sin(theta)*rl)

def ring(part,spec,color,mat,n=40,swatch=NYLON,weights=None,wave=None,hug=None):
    """Oval bands around the wrist: (u, back radius, side radius, shade)."""
    P,C,U,uv = [],[],[],[]
    for u,rb,rl,shade in spec:
        for i in range(n):
            t = TAU*i/n
            k = wave(u,t) if wave else 0
            if hug:
                # Sit on the skin itself where the heel of the hand flares out.
                o = arm_point(u,t,rb,rl)-(WRIST+FOREARM*u); c = WRIST+FOREARM*u
                h = hug.cast(c+o,o.normalized(),12)[0]
                k = max(0,(h-c).length+rb-20.4-o.length)
            P.append(arm_point(u,t,rb+k,rl+k)); C.append(np.array(color)*shade*(1+.05*k)); U.append(u); uv.append((t*28,u))
    F = grid_faces(n,len(spec),True)
    luv = []
    for f in F:
        for c,i in enumerate(f):
            x,y = uv[i]
            if c in (1,2) and i%n==0: x += TAU*28
            luv.append(swatch_uv(swatch,(x%30)-15,(y%16)-8) if mat==HIDE else (x*3/176,y/64))
    part.add(P,F,forearm_weights(np.array(U)) if weights is None else np.tile(weights,(len(P),1)),np.array(C),mat,luv)

def rigid(name):
    w = np.zeros(len(BONES)); w[ID[name]] = 1
    return w
def outward(F,a,b,axis): return F if a.cross(b).dot(axis)>0 else [f[::-1] for f in F]
def lathe(part,c,a,b,axis,spec,color,mat,n,swatch=NYLON,w=None):
    P = [c+axis*h+a*(r*cos(TAU*i/n))+b*(r*sin(TAU*i/n)) for h,r,_ in spec for i in range(n)]
    C = [np.array(color)*s for _,_,s in spec for i in range(n)]
    F = outward(grid_faces(n,len(spec),True)+[[(len(spec)-1)*n+i for i in range(n)]],a,b,axis)
    luv = [swatch_uv(swatch,(P[i]-c).dot(a),(P[i]-c).dot(b)) for f in F for i in f]
    part.add(P,F,np.tile(rigid('Sleeve') if w is None else w,(len(P),1)),np.array(C),mat,luv)
def block(part,c,a,b,axis,w,l,h,color,mat,swatch=NYLON,n=12,round_=.42,weights=None):
    f = lambda t: abs(t)**round_*(1 if t>=0 else -1)
    spec = [(-h,1,.6),(h*.6,1,.95),(h,.86,1.15)]
    P = [c+axis*z+a*(w*k*f(cos(TAU*i/n)))+b*(l*k*f(sin(TAU*i/n))) for z,k,_ in spec for i in range(n)]
    C = [np.array(color)*s for *_,s in spec for i in range(n)]
    F = outward(grid_faces(n,3,True)+[[2*n+i for i in range(n)]],a,b,axis)
    luv = [swatch_uv(swatch,(P[i]-c).dot(a),(P[i]-c).dot(b)) for f_ in F for i in f_]
    part.add(P,F,np.tile(rigid('Sleeve') if weights is None else weights,(len(P),1)),np.array(C),mat,luv)

def tube(part,points,normals,r,color,mat,weigh,swatch=THREAD,n=4):
    P,W = [],[]
    for i,p in enumerate(points):
        t = (points[min(len(points)-1,i+1)]-points[max(0,i-1)]).normalized()
        a = t.cross(normals[i]).normalized(); b = a.cross(t)
        for j in range(n): P.append(p+a*(r*cos(TAU*(j+.5)/n))+b*(r*sin(TAU*(j+.5)/n)))
        W += [weigh(p)]*n
    F = grid_faces(n,len(points),True,True)
    luv = [swatch_uv(swatch,(i%n)*.4,(i//n)%16-8) if mat==HIDE else (.31+.004*(i%n),(i//n)*.06) for f in F for i in f]
    part.add(P,F,np.array(W),np.array(color)*1.0,mat,luv)

# ------------------------------------------------------------------ sleeve ----
HEM = 45
def arm_radii(u):
    """Jacketed forearm: oval at the wrist, rounder and thicker by the elbow."""
    us = [30,45,60,90,130,175,220,270,340,560]
    rb = [24.5,25.5,26.6,30,35.5,41,45.5,49,52,54]
    rl = [32,33,33.8,36.5,41,45.5,49,51.5,54,56]
    return np.interp(u,us,rb),np.interp(u,us,rl)

def drape(n=48, push=28, frames=60):
    """Slide the cuff of a long tube up the arm and let the cloth crumple behind it."""
    S = .01                         # One simulated metre is ten real centimetres.
    top = HEM+13
    # Where each row would end up if the slack were taken in smoothly near the cuff.
    ends = [top]
    while ends[-1]<560: ends.append(ends[-1]+5+max(0,ends[-1]-190)*.045)
    ends = np.array(ends)
    rows = ends-push*np.exp(-(ends-top)/62)
    def tube_points(z):
        P = []
        for j,u in enumerate(ends):
            rb,rl = arm_radii(u)
            e = 3.6*ss(top,top+30,u)
            for i in range(n):
                t = TAU*i/n
                wob = .8*sin(2*t+u*.09)+.7*sin(3*t-u*.13+1)+.6*sin(t+u*.17)+.35*sin(5*t+u*.21)
                P.append((cos(t)*(rb+e+wob*ss(top,top+22,u)),sin(t)*(rl+e+wob*ss(top,top+22,u)),z[j]))
        return np.array(P)
    long,short = tube_points(rows),tube_points(ends)
    F = grid_faces(n,len(rows),True)
    mesh = bpy.data.meshes.new('drape'); mesh.from_pydata((long*S).tolist(),[],F)
    cloth = bpy.data.objects.new('drape',mesh); scene.collection.objects.link(cloth)
    cloth.shape_key_add(name='Basis'); key = cloth.shape_key_add(name='Pushed')
    key.data.foreach_set('co',(short*S).astype(np.float32).ravel())
    key.value = 0; key.keyframe_insert('value',frame=2)
    key.value = 1; key.keyframe_insert('value',frame=frames-14)
    pin = cloth.vertex_groups.new(name='pin')
    pin.add([i for i in range(n)]+[i for i in range((len(rows)-2)*n,len(rows)*n)],1,'REPLACE')
    us = np.linspace(-20,575,70)
    A = np.array([(cos(TAU*i/36)*(arm_radii(u)[0]-4.5),sin(TAU*i/36)*(arm_radii(u)[1]-4.5),u) for u in us for i in range(36)])
    am = bpy.data.meshes.new('arm'); am.from_pydata((A*S).tolist(),[],grid_faces(36,len(us),True))
    arm = bpy.data.objects.new('arm',am); scene.collection.objects.link(arm)
    arm.modifiers.new('hit','COLLISION'); arm.collision.thickness_outer = .01; arm.collision.cloth_friction = 1
    scene.gravity = (-1.6,-1.0,0)
    m = cloth.modifiers.new('cloth','CLOTH'); s = m.settings
    s.quality = 9; s.mass = .3; s.air_damping = 2
    s.tension_stiffness = 40; s.compression_stiffness = 40; s.shear_stiffness = 12; s.bending_stiffness = 3
    s.tension_damping = s.compression_damping = s.shear_damping = 8; s.bending_damping = 1
    s.vertex_group_mass = 'pin'; s.pin_stiffness = 1
    m.collision_settings.distance_min = .012; m.collision_settings.collision_quality = 3; m.collision_settings.use_self_collision = False
    m.point_cache.frame_start = 1; m.point_cache.frame_end = frames
    scene.frame_start,scene.frame_end = 1,frames
    for f in range(1,frames+1): scene.frame_set(f)
    out = np.empty(len(mesh.vertices)*3,np.float32)
    ev = cloth.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    ev.vertices.foreach_get('co',out)
    P = out.reshape(-1,3).astype(float)/S
    scene.frame_set(1)
    bpy.data.objects.remove(cloth); bpy.data.objects.remove(arm)
    P = relax(P,edges_of(F),1,.7)
    move = np.linalg.norm(P-short,axis=1)
    log('drape moved',move.mean().round(2),'mm, most',move.max().round(1))
    return P,F,n,rows

def local(q): return WRIST+FORE_BACK*float(q[0])+FORE_LAT*float(q[1])+FOREARM*float(q[2])

OLIVE = linear('505240')
def sleeve(part,cloth):
    P,F,n,rows = cloth
    # Folded hem with two rows of stitching, a little wider than the cuff.
    rb,rl = arm_radii(HEM)
    b2,l2 = arm_radii(HEM+13)
    def hem(u,d): k = (u-HEM)/13; return (u,rb+(b2-rb)*k+d,rl+(l2-rl)*k+d)
    spec = [(*hem(HEM+16,-2.6),.25),(*hem(HEM+3,-2.4),.4),(*hem(HEM+.2,-1.6),.75),(*hem(HEM-.6,-.2),1.12),(*hem(HEM+.4,1.1),1.18),
            (*hem(HEM+3,1.5),1.02),(*hem(HEM+10,1.6),1),(*hem(HEM+12.4,1.2),.95),(*hem(HEM+13.2,.2),.62),(*hem(HEM+15,-2.2),.4)]
    ring(part,spec,OLIVE*.93,CLOTH,n)
    for u in (HEM+2.6,HEM+10.4):
        _,b,l = hem(u,1.75)
        ring(part,[(u-.45,b-.5,l-.5,.8),(u,b,l,1.15),(u+.45,b-.5,l-.5,.8)],linear('8F875F'),CLOTH,n)
    pts = [local(p) for p in P]
    # Cloth lightens on the ridges of its folds and holds dirt in the valleys.
    E = edges_of(F); smooth = relax(P.copy(),E,14)
    mid = np.stack((np.zeros(len(P)),np.zeros(len(P)),P[:,2]),1)
    ridge = np.linalg.norm(P-mid,axis=1)-np.linalg.norm(smooth-mid,axis=1)
    C = OLIVE[None]*(1+np.clip(ridge*.085,-.3,.2))[:,None]
    uv = []
    for f in F:
        for c,i in enumerate(f):
            x = i%n+(n if c in (1,2) and i%n==0 else 0)
            uv.append((x/n*4,rows[i//n]/64))
    part.add(pts,F,forearm_weights(P[:,2]),C,CLOTH,uv)
    body = Body(np.array(pts),F,forearm_weights(P[:,2]))
    # Flat-felled seams down the sleeve.
    for theta in (2.5,5.35):
        line,nrm = [],[]
        for u in np.concatenate((np.linspace(HEM+13.5,230,64),np.linspace(240,440,16))):
            o = arm_point(u,theta+.05*sin(u*.02),1,1)-(WRIST+FOREARM*u); o.normalize()
            h = body.cast(WRIST+FOREARM*u+o*46,o,60)
            line.append(h[0]+h[1]*.45); nrm.append(h[1])
        for d,r,c in ((0,.95,OLIVE*.92),(1.8,.34,linear('958C66'))):
            pts = [p+nn.cross(FOREARM).normalized()*d for p,nn in zip(line,nrm)]
            if d: pts = [h[0]+h[1]*.15 for h in (body.cast(p,nn,8) for p,nn in zip(pts,nrm))]
            tube(part,pts,nrm,r,c,CLOTH,body.weigh,n=3 if d else 4)
    return body

# --------------------------------------------------------------- the glove ----
def dress(part,body,side):
    D = DESIGN['R']
    for i,name in enumerate(DIGITS[:4]):
        s = {'Index':1,'Middle':1.03,'Ring':.98,'Little':.88}[name]
        p = D[name]; up0 = dorsal(name,0); d0 = (p[1]-p[0]).normalized()
        n0 = (up0+V((1,0,0))).normalized()
        # The big knuckle guard is split so it can hinge with the fist.
        pad(part,body,p[0]-V((0,0,-1))*1+n0*10,n0,d0+V((0,0,-1)),9.0*s,10.8*s,2.7,RUBBER,(9,14),.62,segments=(-.36,.30),taper=.05)
        for k,(at,l,w) in enumerate(((.60,8.6,6.7),(.52,7.4,6.1))):
            up = dorsal(name,k); d = (p[k+1]-p[k]).normalized()
            pad(part,body,p[k].lerp(p[k+1],at)+up*8,up,d,w*s,l*s,1.5,RUBBER,(7,9),.6,segments=(.0,) if k==0 else None,taper=.08)
        up = dorsal(name,2); d = (p[3]-p[2]).normalized()
        pad(part,body,p[2].lerp(p[3],.60)+up*7,up,d,5.6*s,6.6*s,1.0,LEATHER,(7,8),.8,taper=.16)
    p = D['Thumb']
    for k,at,w,l in ((1,.5,7.2,8.2),(2,.56,6.6,8)):
        up = dorsal('Thumb',k)
        pad(part,body,p[k].lerp(p[k+1],at)+up*9,up,p[k+1]-p[k],w,l,1.4,RUBBER,(7,9),.6,segments=(0,) if k==1 else None,taper=.1)
    # Back of the hand: one soft plate with a webbing tab.
    pad(part,body,V((36,-.5,22)),V((1,0,0)),V((0,-.03,1)),25,8.2,1.7,RUBBER,(15,8),.45,bow=1.2)
    pad(part,body,V((36,-.5,22)),V((1,0,0)),V((0,-.03,1)),20.5,5.2,2.6,LEATHER,(13,7),.45,rim=.9,bow=1)
    for j in range(3):
        pad(part,body,V((36,-7+j*6.4,22)),V((1,0,0)),V((0,.5,1)),.9,3.8,3.2,GOLD,(5,6),.5,rim=2)
    # Glove cuff: bound edge, ribbed neoprene and a turned lip inside the sleeve.
    def rib(u,t): return .34*cos(26*t)*float(ss(12,17,u)*(1-ss(46,50,u)))
    ring(part,[(4.5,19,27,.6),(6,20.6,28.6,.9),(7.6,21.7,29.7,1.15),(9.4,21.7,29.7,1.05),(10.8,20.8,28.8,.6)],[1.0]*3,HIDE,44,LEATHER,hug=body)
    ring(part,[(10.4,20.4,28.4,.55),(12,21,29,.85),(17,21.2,29.1,1),(24,21.4,29.3,1),(31,21.6,29.6,1),(38,21.9,30,.9),(46,22.2,30.2,.6),(56,22,30,.3)],
         [1.5]*3,HIDE,52,NYLON,wave=rib)

def strap(part):
    """Closure over the inside of the wrist, with a stitched pull."""
    ring(part,[(18,21.0,29.0,.5),(18.8,22.6,30.6,1.05),(23,22.9,30.9,1),(31,23.1,31.1,1),(35.2,22.9,30.9,1.05),(36,21.4,29.4,.5)],[1.0]*3,HIDE,44,LEATHER)
    for u in (20.4,33.6):
        ring(part,[(u-.4,22.7,30.7,.9),(u,23.35,31.35,1.1),(u+.4,22.7,30.7,.9)],[1.0]*3,HIDE,44,THREAD)
    n = (FORE_BACK*.86+FORE_LAT*.5).normalized(); a = FOREARM.cross(n).normalized()
    c = WRIST+FOREARM*27+FORE_BACK*20.6+FORE_LAT*13.5
    block(part,c+n*.6,a,FOREARM,n,10.5,7.2,1.8,[1.0]*3,HIDE,RUBBER,16)
    block(part,c+n*2.2,a,FOREARM,n,7.6,4.6,.9,[1.1]*3,HIDE,LEATHER,16)

def patch(part,body):
    """Ridge emblem on the outside of the right sleeve, sewn to the cloth."""
    out = (FORE_BACK*.9-FORE_LAT*.1).normalized(); c = WRIST+FOREARM*112+out*38
    across = FOREARM.cross(out).normalized()
    pad(part,body,c,out,FOREARM,20.5,15,1.7,0,(11,13),.3,rim=-.3,mat=CLOTH,color=linear('262D31'))
    pad(part,body,c,out,FOREARM,18.2,12.7,2.1,0,(9,11),.3,rim=1.2,mat=CLOTH,color=linear('323B40'))
    for line in ([(-13,4),(-4,-7),(1,-.5),(4.5,-4.5),(12,4)],[(-13,7.6),(13,7.6)]):
        pts = [np.array(line[i])+(np.array(line[i+1])-line[i])*t for i in range(len(line)-1) for t in (0,.33,.67)]+[np.array(line[-1])]
        hits = [body.cast(c+across*float(x)+FOREARM*float(y),out) for x,y in pts]
        tube(part,[h[0]+h[1]*2.3 for h in hits],[h[1] for h in hits],.8,linear('DDB367'),CLOTH,body.weigh)

def watch(part):
    ring(part,[(16,21.2,29.2,.6),(17,22.4,30.4,1.1),(20,22.8,30.8,1),(31,23,31,1),(34,22.6,30.6,1.1),(35,21.4,29.4,.6)],[1.1]*3,HIDE,44,NYLON)
    b,a,t = FORE_BACK,FORE_LAT,FOREARM
    p = WRIST+t*25.5+b*21.6
    steel,brass = linear('6E6B5B'),linear('A98F60')
    block(part,p+b*1.2,a,t,b,21,9,2.6,steel*.7,METAL,n=16)
    lathe(part,p,a,-t,b,[(-1,16.4,.45),(1.2,18,.9),(6.6,18,1),(8.2,17.2,1.15),(8.8,16.2,.8)],steel,METAL,36)
    lathe(part,p,a,-t,b,[(8.6,16.4,.6),(9.4,16,1),(9.8,14.7,.9),(9.0,14.2,.5)],linear('1D211F')*1.4,METAL,36)
    lathe(part,p,a,-t,b,[(8.9,14.3,1),(9.0,14.2,1)],[1.4]*3,HIDE,28,DIAL)
    lathe(part,p-a*17.6+b*3.8,b,t,-a,[(0,1.7,.7),(2.2,1.9,1),(2.8,1.4,1.2)],brass,METAL,10)
    face = p+b*9.1
    for i in range(12):
        l = a*sin(i*pi/6)-t*cos(i*pi/6); o = a*cos(i*pi/6)+t*sin(i*pi/6)
        block(part,face+l*11.8,o,l,b,.62 if i%3 else .95,1.0 if i%3 else 1.7,.25,[1.0]*3,HIDE,CREAM,6)
    for ang,length,w,s in ((-.97,7,.95,CREAM),(.79,10,.7,CREAM),(2.51,11,.32,ORANGE)):
        l = a*sin(ang)-t*cos(ang)
        block(part,face+b*.5+l*(length/2-1),a*cos(ang)+t*sin(ang),l,b,w,length/2+1,.22,[1.0]*3,HIDE,s,6)
    lathe(part,face+b*.6,a,-t,b,[(0,1.3,.9),(.5,1,1.2)],brass,METAL,8)

# ------------------------------------------------------------------- atlas ----
def unwrap(P,F,W):
    """Two islands, back and palm, that meet along the side seams of the fingers."""
    score = np.zeros(len(P)); up = np.zeros((len(BONES),3))
    for name in DIGITS:
        for k in range(3): up[ID[f'{name}_{k+1:02}']] = dorsal(name,k)
    up[ID['Palm']] = (1,0,0); up[ID['Sleeve']] = FORE_BACK
    up[ID['Thumb_01']] = V((.62,.62,.3)).normalized()
    D = DESIGN['R']
    for b in range(len(BONES)):
        w = W[:,b]
        if not w.any(): continue
        if b<15:
            c,k = DIGITS[b//3],b%3
            a = np.array(D[c][k]); d = np.array((D[c][k+1]-D[c][k]).normalized())
            q = a+((P-a)@d)[:,None]*d
        elif BONES[b]=='Palm':
            t = np.clip((WRIST.z-P[:,2])/71,0,1); q = np.stack((WRIST.x-1+t*12.5-3,P[:,1],P[:,2]),1)
        else: q = np.array(WRIST)+((P-np.array(WRIST))@np.array(FOREARM))[:,None]*np.array(FOREARM)
        score += w*((P-q)@up[b])
    score = relax(score[:,None],edges_of(F),3)[:,0]
    bm = bmesh.new()
    vs = [bm.verts.new(p) for p in P]
    fs = [bm.faces.new([vs[i] for i in f]) for f in F]
    bm.verts.index_update(); bm.faces.index_update()
    top = np.array([np.mean(score[f])>0 for f in F])
    # Drop stray islands so each half is a single sheet.
    for want in (True,False,True):
        seen = -np.ones(len(F),int); groups = []
        for f in bm.faces:
            if seen[f.index]>=0 or top[f.index]!=want: continue
            stack,g = [f],[]; seen[f.index] = len(groups)
            while stack:
                q = stack.pop(); g.append(q.index)
                for e in q.edges:
                    for o in e.link_faces:
                        if seen[o.index]<0 and top[o.index]==want: seen[o.index] = len(groups); stack.append(o)
            groups.append(g)
        groups.sort(key=len)
        for g in groups[:-1]: top[g] = not want
    for e in bm.edges:
        l = e.link_faces
        e.seam = bool(len(l)==2 and top[l[0].index]!=top[l[1].index])
    mesh = bpy.data.meshes.new('uv'); bm.to_mesh(mesh); bm.free()
    obj = bpy.data.objects.new('uv',mesh); scene.collection.objects.link(obj)
    bpy.ops.object.select_all(action='DESELECT'); obj.select_set(True); bpy.context.view_layer.objects.active = obj
    mesh.uv_layers.new(name='Grain')
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.unwrap(method='MINIMUM_STRETCH',iterations=60,margin=.02)
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.empty(len(mesh.loops)*2,np.float32); mesh.uv_layers.active.data.foreach_get('uv',uv); uv = uv.reshape(-1,2).astype(float)
    loops = np.array([l.vertex_index for l in mesh.loops]); start = np.array([p.loop_start for p in mesh.polygons]); size = np.array([p.loop_total for p in mesh.polygons])
    bpy.data.objects.remove(obj)
    face_of = np.repeat(np.arange(len(F)),size)
    scale = []
    out = uv.copy()
    for half,(want,x0) in enumerate(((True,0),(False,ATLAS/2))):
        sel = top[face_of]==want
        q,p = uv[sel],P[loops[sel]]
        # Point the fingers up the atlas and restore real millimetres.
        A = np.c_[q-q.mean(0)]; z = -(p[:,2]-p[:,2].mean()); y = p[:,1]-p[:,1].mean()
        g = np.linalg.lstsq(A,z,rcond=None)[0]; ang = np.arctan2(g[0],g[1])
        q = A@np.array(((cos(ang),sin(ang)),(-sin(ang),cos(ang))))
        if (np.linalg.lstsq(q,z,rcond=None)[0][1])<0: q = -q
        area3 = area2 = 0
        full = np.zeros_like(uv); full[sel] = q
        for i in np.nonzero(top==want)[0]:
            s,m = start[i],size[i]; a,b,c,d = P[loops[s]],P[loops[s+1]],P[loops[s+2]],P[loops[s+m-1]]
            area3 += np.linalg.norm(np.cross(b-a,c-a))/2+(np.linalg.norm(np.cross(c-a,d-a))/2 if m>3 else 0)
            t = full[s:s+m]; area2 += abs(np.sum(t[:,0]*np.roll(t[:,1],-1)-t[:,1]*np.roll(t[:,0],-1)))/2
        out[sel] = q*sqrt(area3/area2); scale.append((sel,x0))
    spans = [np.ptp(out[s],axis=0) for s,_ in scale]
    px = min((ATLAS-24)/sum(s[0] for s in spans),(ATLAS-STRIP-10)/max(s[1] for s in spans))
    x0 = 6
    for (sel,_),span in zip(scale,spans):
        q = out[sel]; q = (q-q.min(0))*px
        out[sel] = (q+[x0,STRIP+5])/ATLAS; x0 += span[0]*px+12
    log('atlas',round(px,2),'px per mm, islands',[s.round().tolist() for s in spans])
    return out,top,px

def raster(P,F,uv):
    """World position under every texel."""
    pos = np.zeros((ATLAS,ATLAS,3),np.float32); hit = np.zeros((ATLAS,ATLAS),bool)
    s = 0
    for f in F:
        for tri in ((0,1,2),(0,2,3))[:len(f)-2]:
            t = uv[[s+k for k in tri]]*ATLAS-.5; p = P[[f[k] for k in tri]]
            x0,y0 = np.floor(t.min(0)).astype(int); x1,y1 = np.ceil(t.max(0)).astype(int)
            x,y = np.meshgrid(np.arange(x0,x1+1),np.arange(y0,y1+1))
            d = (t[1,1]-t[2,1])*(t[0,0]-t[2,0])+(t[2,0]-t[1,0])*(t[0,1]-t[2,1])
            if abs(d)<1e-9: continue
            a = ((t[1,1]-t[2,1])*(x-t[2,0])+(t[2,0]-t[1,0])*(y-t[2,1]))/d
            b = ((t[2,1]-t[0,1])*(x-t[2,0])+(t[0,0]-t[2,0])*(y-t[2,1]))/d
            c = 1-a-b
            m = (a>=-.02)&(b>=-.02)&(c>=-.02)
            pos[y[m],x[m]] = a[m][:,None]*p[0]+b[m][:,None]*p[1]+c[m][:,None]*p[2]; hit[y[m],x[m]] = True
        s += len(f)
    return pos,hit

def spread(img,hit,n=10):
    img,hit = img.copy(),hit.copy()
    for _ in range(n):
        for ax,d in ((0,1),(0,-1),(1,1),(1,-1)):
            h2 = np.roll(hit,d,ax); m = h2&~hit
            img[m] = np.roll(img,d,ax)[m]; hit |= m
    return img

def noise2(n,freq,seed,stretch=(1,1)):
    f = np.fft.fftfreq(n)*n
    r = np.sqrt((f[:,None]*stretch[1])**2+(f[None,:]*stretch[0])**2)
    g = np.fft.ifft2(np.fft.fft2(np.random.default_rng(seed).standard_normal((n,n)))*np.exp(-((r-freq)/(freq*.45))**2)).real
    return g/g.std()

def image(label,rgb,data=False):
    im = bpy.data.images.new(label,width=rgb.shape[1],height=rgb.shape[0],alpha=False)
    if data: im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.concatenate((np.clip(rgb,0,1),np.ones((*rgb.shape[:2],1))),-1).astype(np.float32).ravel())
    im.update(); im.pack()
    return im
def srgb(c): c = np.clip(c,0,1); return np.where(c<.0031308,c*12.92,1.055*c**(1/2.4)-.055)
def normals(h,px):
    """Height in millimetres to a tangent-space normal map."""
    dx = (np.roll(h,-1,1)-np.roll(h,1,1))*.5*px; dy = (np.roll(h,-1,0)-np.roll(h,1,0))*.5*px
    n = np.stack((-dx,-dy,np.ones_like(h)),-1)
    return n/np.linalg.norm(n,axis=-1,keepdims=True)*.5+.5

def leather(P,F,uv,px):
    pos,hit = raster(P,F,uv)
    pos = spread(pos,hit)
    grain = np.tanh(noise2(ATLAS,170,1)*.8)*.06+noise2(ATLAS,80,2)*.035
    height = grain.copy(); tone = 1+.05*noise2(ATLAS,9,3)+.04*noise2(ATLAS,30,4)+.045*np.tanh(noise2(ATLAS,150,1))
    rough = np.full(height.shape,.62)+.04*noise2(ATLAS,20,5)
    base = np.tile(linear('2C2B29'),(ATLAS,ATLAS,1))
    q = pos.reshape(-1,3); D = DESIGN['R']
    _,palm,wrist,digits = sdf(q,True)
    dig = np.stack(digits,-1); who = dig.argmin(1); lone = ss(-1,3,palm-dig.min(1))
    H,Tn,Rg,St,Wr = (np.zeros(len(q)) for _ in range(5))
    Pm = np.zeros(len(q))
    ny = noise2(ATLAS,14,7).ravel(); nx = noise2(ATLAS,26,8).ravel()
    for i,name in enumerate(DIGITS):
        p = [np.array(v) for v in D[name]]
        m0 = who==i
        run = 0
        for k in range(3):
            d = p[k+1]-p[k]; L = np.linalg.norm(d); d /= L
            s = (q-p[k])@d
            mask = m0&(s>(-1e9 if k==0 else 0))&(s<=(1e9 if k==2 else L))
            up = np.array(dorsal(name,k)); lat = np.cross(d,up)
            r = q-p[k]-s[:,None]*d
            phi = np.arctan2(r@lat,r@up); rad = np.linalg.norm(r,axis=1)
            under = ss(.15,-.5,np.cos(phi)); over = ss(.35,.8,np.cos(phi))
            fade = lone*mask
            # Folds where the glove bends: deep on the pad side, fine on the knuckle.
            for j,at in ((k,0),(k+1,L)):
                if j in (0,3): continue
                for o,deep in ((-2.6,.28),(0,.5),(2.4,.3)):
                    line = np.exp(-((s-at-o-ny*.35)/.62)**2)
                    H -= fade*under*line*deep; Tn -= fade*under*line*.22
                for o in (-5,-2.6,-.4,1.9,4.2):
                    line = np.exp(-((s-at-o-nx*.45-.05*(phi*4)**2)/.5)**2)
                    H -= fade*over*line*.17; Tn -= fade*over*line*.1
                Wr += fade*over*np.exp(-((s-at)/5)**2)*.7
            if k==2: Wr += fade*under*ss(L*.35,L*.7,s)*.5; Pm = np.maximum(Pm,fade*under*ss(1,3,s))
            elif name!='Thumb' or k>0: Pm = np.maximum(Pm,fade*under*ss(3.2,5,s)*ss(3.2,5,L-s)*.8)
            # Side seams with a row of saddle stitch.
            for sign in (-1,1):
                off = (sign*phi-1.62)*rad
                H -= fade*np.exp(-(off/.45)**2)*.5; Tn -= fade*np.exp(-(off/.6)**2)*.35
                off2 = off+2.1; dash = ss(.30,.40,np.abs(((s+run)/3.3)%1-.5))
                st = fade*(1-dash)*np.exp(-(off2/.42)**4)*(ss(2,6,s+run))
                H += st*.24; St = np.maximum(St,st)
            run += L
    # Lines of the palm and the creases that fan out from the thumb.
    x,y,z = q[:,0],q[:,1],q[:,2]
    face = ss(22,13,x)*ss(-2,2,dig[:,:4].min(1)-palm)
    def crease(points,w,deep):
        pts = np.array(points,float); best = np.full(len(q),1e9)
        for a,b in zip(pts[:-1],pts[1:]):
            t = np.clip(((y-a[0])*(b[0]-a[0])+(z-a[1])*(b[1]-a[1]))/((b-a)@(b-a)),0,1)
            best = np.minimum(best,np.hypot(y-a[0]-t*(b[0]-a[0]),z-a[1]-t*(b[1]-a[1])))
        line = np.exp(-((best+ny*.18)/w)**2)*face
        return line*deep
    for pts,w,deep in (([(36,8),(22,12),(12,24),(6,40),(5,56)],1.0,.6),([(34,6),(16,9),(-6,17),(-24,27)],.8,.42),([(-40,7),(-20,4),(0,3),(14,-2)],.8,.45),
                       ([(16,30),(28,36)],.6,.25),([(11,38),(24,46)],.6,.22),([(-14,30),(-10,48)],.55,.2)):
        c = crease(pts,w,1); H -= c*deep; Tn -= c*.25
    # Gathered leather over the turning part of the wrist.
    rel = q-np.array(WRIST); u = rel@np.array(FOREARM)
    at_wrist = ss(-26,-12,u)*(1-ss(4,8,u))*(1-.75*ss(6,-6,dig[:,4]))
    fold = np.sin(u*1.05+ny*.9+.8*np.sin(np.arctan2(rel@np.array(FORE_LAT),rel@np.array(FORE_BACK))*3))
    H += at_wrist*np.tanh(fold*1.6)*.2; Tn += at_wrist*np.minimum(fold,0)*.13
    # A tougher patch across the palm and heel, outlined in thread.
    inset = np.maximum(np.maximum(-(y+40),y-(27-ss(20,50,z)*9)),np.maximum(-(z-9),z-52))
    patch_ = face*ss(.5,-.5,inset)
    seam = face*np.exp(-(inset/.5)**2); H += patch_*.22-seam*.4; Tn -= seam*.3
    dash = ss(.30,.40,np.abs(((y+z)/3.3)%1-.5)); st = face*(1-dash)*np.exp(-((inset+2)/.42)**4)
    H += st*.24; St = np.maximum(St,st)
    Pm = np.maximum(Pm,patch_)
    # Two darts up the back of the hand between the tendons.
    back = ss(27,33,x)*ss(-2,2,dig[:,:4].min(1)-palm)
    for c0,c1 in ((21.5,11),(-20.5,-15)):
        off = y-(c0+(c1-c0)*np.clip((z-4)/44,0,1)); zone = back*ss(4,8,z)*ss(50,46,z)
        H -= zone*np.exp(-(off/.5)**2)*.45; Tn -= zone*np.exp(-(off/.6)**2)*.3
        for e in (-1.9,1.9):
            dash = ss(.30,.40,np.abs((z/3.3)%1-.5)); st = zone*(1-dash)*np.exp(-((off-e)/.42)**4); H += st*.24; St = np.maximum(St,st)
    # Loose, broad wrinkling everywhere that is not a pad.
    H += .17*np.tanh(noise2(ATLAS,24,11,(1,2.2)).ravel())*(1-Pm*.7)
    sh = (ATLAS,ATLAS)
    Pm,St,Wr,Tn,H = (a.reshape(sh) for a in (Pm,St,Wr,Tn,H))
    base = base+(linear('3A322A')-base)*Pm[...,None]
    base = base+(linear('5E584C')-base)*np.clip(Wr*(.32+.2*noise2(ATLAS,50,12)),0,.6)[...,None]
    base = base*np.clip(tone+Tn,.35,1.4)[...,None]
    base = base+(linear(SWATCH[THREAD])*.8-base)*np.clip(St,0,1)[...,None]
    rough = np.clip(rough+Pm*.1-Wr*.12-Tn*.3+St*.2,.35,.95)
    height = height+H
    # Swatches.
    sw = slice(0,STRIP)
    base[sw] = 0; height[sw] = grain[sw]; rough[sw] = .55
    for i,c in enumerate(SWATCH):
        a = slice(i*ATLAS//8,(i+1)*ATLAS//8)
        base[sw,a] = linear(c)*np.clip(tone[sw,a],.7,1.3)[...,None]
        height[sw,a] = grain[sw,a]*(1 if i==LEATHER else .5)
        rough[sw,a] = [.5,.56,.85,.8,.3,.5,.5,.8][i]
    small = rough.reshape(ATLAS//2,2,ATLAS//2,2).mean((1,3))
    orm = np.stack((np.ones_like(small),small,np.zeros_like(small)),-1)
    return image('Field glove',srgb(base)),image('Field glove normal',normals(height,px),True),image('Field glove roughness',orm,True)

def twill():
    """Ripstop, 64 mm to a tile."""
    n = 512; rng = np.random.default_rng(741)
    v,u = np.mgrid[:n,:n]
    noise = rng.standard_normal((n,n))
    weave = np.sin(TAU*(u-v)/8)*(.6+.4*np.sin(TAU*u/4))
    ripu,ripv = np.cos(TAU*u/64)**24,np.cos(TAU*v/64)**24
    h = weave*.035+.05*np.maximum(ripu,ripv)+noise2(n,60,5)*.018+noise*.012+noise2(n,8,6)*.05
    tone = .9+.045*weave-.05*np.maximum(ripu,ripv)+.022*noise2(n,5,8)+.03*noise2(n,24,9)+.03*noise
    return image('Ripstop',srgb(np.clip(np.stack((tone**.95,tone,tone**1.12),-1),0,1))),image('Ripstop normal',normals(h,n/64),True)

def material(name,rough,metal=0,color=None,normal=None,orm=None):
    m = bpy.data.materials.new(name)
    if m.node_tree is None: m.use_nodes = True
    m.use_backface_culling = True
    t = m.node_tree; bsdf = t.nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = rough; bsdf.inputs['Metallic'].default_value = metal
    paint = t.nodes.new('ShaderNodeVertexColor'); paint.layer_name = 'Patina'
    out = paint.outputs['Color']
    def tex(im):
        n = t.nodes.new('ShaderNodeTexImage'); n.image = im
        return n.outputs['Color']
    if color:
        mul = t.nodes.new('ShaderNodeMix'); mul.data_type = 'RGBA'; mul.blend_type = 'MULTIPLY'; mul.inputs[0].default_value = 1
        t.links.new(tex(color),mul.inputs[6]); t.links.new(out,mul.inputs[7]); out = mul.outputs[2]
    t.links.new(out,bsdf.inputs['Base Color'])
    if normal:
        n = t.nodes.new('ShaderNodeNormalMap'); t.links.new(tex(normal),n.inputs['Color']); t.links.new(n.outputs['Normal'],bsdf.inputs['Normal'])
    if orm:
        s = t.nodes.new('ShaderNodeSeparateColor'); t.links.new(tex(orm),s.inputs['Color']); t.links.new(s.outputs['Green'],bsdf.inputs['Roughness'])
    return m

# ---------------------------------------------------------------- assembly ----
def occlusion(P,F,N,samples=22,reach=20):
    tree = BVHTree.FromPolygons([V(p) for p in P],F)
    rays = []
    for j in range(samples):
        z = sqrt((j+.5)/samples); r = sqrt(1-z*z); rays.append((r*cos(j*2.39996),r*sin(j*2.39996),z))
    out = np.ones(len(P))
    for i,(p,n) in enumerate(zip(P,N)):
        n = V(n)
        if n.length<.1: continue
        t = n.orthogonal().normalized(); b = n.cross(t); o = V(p)+n*.12; s = 0
        for x,y,z in rays:
            d = tree.ray_cast(o,n*z+t*x+b*y,reach)[3]
            if d is not None: s += (1-d/reach)**1.5
        out[i] = max(.3,1-s*1.15/samples)
    return out

def blender(p): return V((p[0],-p[2],p[1]))*.001
TO_B = GAME_TO_BLENDER.to_4x4()
def bone_matrix(m):
    m = m.copy(); m.translation = m.translation*.001
    return TO_B @ m

def assemble(side,part,mats):
    P = np.concatenate(part.P); W = limit(np.concatenate(part.W)); C = np.concatenate(part.C)
    # Fit the shared sculpt to this hand's own bone lengths.
    if side=='L':
        out = np.zeros_like(P)
        for b,name in enumerate(BONES):
            w = W[:,b:b+1]
            if b<15:
                c,k = name.split('_')[0],int(name[-1])-1
                a,a2 = DESIGN['R'][c],DESIGN['L'][c]; d = np.array((a[k+1]-a[k]).normalized())
                r = (a2[k+1]-a2[k]).length/(a[k+1]-a[k]).length
                q = P-np.array(a[k]); out += w*(np.array(a2[k])+q+(q@d)[:,None]*d*(r-1))
            else: out += w*P
        P = out
    R,t = np.array(ISO[side][0]),np.array(ISO[side][1])
    G = P@R.T+t
    faces = part.faces; uvs = part.uvs
    if side=='L':
        k = 0; flipped = []
        for f in faces: flipped += uvs[k:k+len(f)][::-1]; k += len(f)
        uvs = flipped; faces = [f[::-1] for f in faces]
    anchor = bpy.data.objects.new('Grip_'+side,None); scene.collection.objects.link(anchor)
    anchor.location = blender(ORIGIN[side]); anchor.empty_display_size = .035
    if side=='L':
        anchor.rotation_mode = 'QUATERNION'
        anchor.rotation_quaternion = (GAME_TO_BLENDER @ LEFT_REST @ GAME_TO_BLENDER.transposed()).to_quaternion()
    data = bpy.data.armatures.new('FieldRig_'+side); rig = bpy.data.objects.new(data.name,data); scene.collection.objects.link(rig)
    rig.parent = anchor; data.display_type = 'STICK'; rig.show_in_front = True
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    bones = skeleton(side)
    for name,(parent,design,_,length) in bones.items():
        b = data.edit_bones.new(name+'_'+side); b.head = (0,0,0); b.tail = (0,length*.001,0)
        b.matrix = bone_matrix(design)
        if parent: b.parent = data.edit_bones[parent+'_'+side]
    bpy.ops.object.mode_set(mode='OBJECT')
    mesh = bpy.data.meshes.new('Ranger_'+side)
    mesh.from_pydata([blender(p) for p in G],[],faces)
    for m in mats: mesh.materials.append(m)
    mesh.polygons.foreach_set('material_index',part.slots); mesh.polygons.foreach_set('use_smooth',[True]*len(faces))
    mesh.uv_layers.new(name='Grain').data.foreach_set('uv',np.asarray(uvs,np.float32).ravel())
    mesh.update()
    N = np.empty(len(P)*3,np.float32); mesh.vertices.foreach_get('normal',N); N = N.reshape(-1,3)
    ao = occlusion(np.array([v.co for v in mesh.vertices])*1000,faces,N)
    col = mesh.color_attributes.new(name='Patina',type='FLOAT_COLOR',domain='POINT')
    col.data.foreach_set('color',np.concatenate((np.clip(C*ao[:,None],0,1),np.ones((len(P),1))),1).astype(np.float32).ravel())
    mesh.color_attributes.active_color = col
    obj = bpy.data.objects.new('Ranger_'+side,mesh); scene.collection.objects.link(obj); obj.parent = rig
    groups = [obj.vertex_groups.new(name=n+'_'+side) for n in BONES]
    for i,row in enumerate(W):
        for b in np.nonzero(row)[0]: groups[b].add([i],float(row[b]),'REPLACE')
    obj.modifiers.new('Pose','ARMATURE').object = rig
    mesh.calc_loop_triangles()
    log(side,len(P),'vertices',len(mesh.loop_triangles),'triangles')
    return rig,bones

def pose(side,rig,bones,world):
    """Set pose bones from glove-frame matrices."""
    for name,(parent,*_) in bones.items():
        pb = rig.pose.bones[name+'_'+side]; rest = pb.bone.matrix_local; want = bone_matrix(world[name])
        if parent:
            up = rig.pose.bones[parent+'_'+side].bone.matrix_local
            pb.matrix_basis = (up.inverted()@rest).inverted() @ bone_matrix(world[parent]).inverted() @ want
        else: pb.matrix_basis = rest.inverted() @ want

P,F = sculpt()
W = hand_weights(P,F)
body = Body(P,F,W)
uv,top,px = unwrap(P,F,W)
maps = leather(P,F,uv,px)
log('leather baked')
mats = [material('Worn charcoal hide',.57,0,*maps),material('Waxed olive ripstop',.86,0,*twill()),material('Brushed field bronze',.36,.57)]
cloth = drape()
rigs = {}
for side in 'RL':
    part = Part()
    part.add(P,F,W,(1,1,1),HIDE,[tuple(q) for q in uv])
    dress(part,body,side)
    jacket = sleeve(part,cloth)
    if side=='L': watch(part)
    else: strap(part); patch(part,jacket)
    rig,bones = assemble(side,part,mats)
    pose(side,rig,bones,{n:b[2] for n,b in bones.items()})
    rigs[side] = (rig,bones)
bpy.context.view_layer.update()
for area in bpy.context.screen.areas if bpy.context.screen else []:
    if area.type=='VIEW_3D':
        r = area.spaces.active; r.region_3d.view_distance = .75; r.region_3d.view_location = (0,.1,0); r.clip_start = .001
bpy.ops.wm.save_as_mainfile(filepath=str(BLEND),compress=True)
bpy.ops.export_scene.gltf(filepath=str(GLB),export_format='GLB',export_animations=False,export_vertex_color='ACTIVE',export_tangents=False,
    export_yup=True,export_skins=True,export_rest_position_armature=False,export_image_format='JPEG',export_image_quality=88,export_influence_nb=4)

def exact(path):
    """Joint rotations leave Blender as rounded floats. Make them unit length again."""
    raw = path.read_bytes(); n = struct.unpack('<I',raw[12:16])[0]; doc = json.loads(raw[20:20+n])
    for node in doc['nodes']:
        if 'rotation' in node:
            k = sqrt(sum(c*c for c in node['rotation'])); node['rotation'] = [c/k for c in node['rotation']]
    head = json.dumps(doc,separators=(',',':')).encode(); head += b' '*(-len(head)%4); rest = raw[20+n:]
    path.write_bytes(b'glTF'+struct.pack('<IIII',2,20+len(head)+len(rest),len(head),0x4E4F534A)+head+rest)
exact(GLB)
log('exported',round(GLB.stat().st_size/1e6,2),'MB')

# ------------------------------------------------------------------ proofs ----
if '--proof' in sys.argv:
    sys.path.insert(0,str(Path(__file__).parent))
    import arms_proof
    args = sys.argv[sys.argv.index('--proof')+1:]
    arms_proof.run(globals(),args[0],args[1:])
