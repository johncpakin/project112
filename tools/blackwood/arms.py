"""zombieForest gloves. Build in Blender with -b -t 4 --factory-startup --python-exit-code 1 -P tools/blackwood/arms.py
Add -- --proof /tmp/arms-proof to also render the exported skin in isolation.
The construction space is the game's coordinate system, in millimetres.
"""
from math import pi, sin, cos, sqrt
from pathlib import Path
from mathutils import Vector, Euler, Matrix
from mathutils.bvhtree import BVHTree
import bpy
import numpy as np
import sys

ROOT = Path(__file__).resolve().parents[2]
GLB = ROOT / 'public/models/blackwood/arms.glb'
BLEND = ROOT / 'assets/blackwood/arms.blend'
for path in (GLB, BLEND):
    path.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
scene = bpy.context.scene
V = Vector
X, Y, Z = V((1,0,0)), V((0,1,0)), V((0,0,1))
TAU = 2*pi
# Rest the glove diagonally. The palm, fingers and cuff turn together,
# while the elbow stays below the camera in the neutral pose.
LEFT_REST = Euler((.61, .19, -.28), 'ZXY').to_matrix()
GAME_TO_BLENDER = Matrix(((1,0,0),(0,0,-1),(0,1,0)))

def blender(p):
    return V((p[0], -p[2], p[1])) * .001

def shape(t, n):
    return abs(t)**n * (-1 if t < 0 else 1)

def sat(t):
    return min(1, max(0, t))

def color(rgb):
    return tuple(((int(rgb[i:i+2],16)/255+.055)/1.055)**2.4 for i in [0,2,4])

def norm_map(label, fabric):
    """Small seamless material tiles. The leather is dimpled, the cloth is a broken twill."""
    n = 256
    rng = np.random.default_rng(741 if fabric else 919)
    noise = rng.standard_normal((n,n))
    v,u = np.mgrid[0:n,0:n]
    if fabric:
        warp = np.sin(TAU*(u+0.16*noise)/4)
        weft = np.cos(TAU*(v+0.12*noise)/4)
        bias = .5 + .46*np.sin(TAU*(u-v)/16)
        field = (warp*bias + weft*(1-bias))*.16 + noise*.04
        field += .1*(np.cos(TAU*u/64)**20 + np.cos(TAU*v/64)**20)
    else:
        f = np.fft.fftfreq(n)
        freqs = f[:,None]**2 + f[None,:]**2
        soft = np.fft.ifft2(np.fft.fft2(noise)*np.exp(-freqs*48)).real
        field = .18*np.tanh(soft*4) + .04*noise
    def slope(i):
        return (np.roll(field,1,axis=i)-np.roll(field,-1,axis=i))*.5
    dx,dy = slope(1),slope(0)
    L = np.sqrt(1+dx*dx+dy*dy)
    im = bpy.data.images.new(label, width=n, height=n, alpha=False)
    im.colorspace_settings.name = 'Non-Color'
    data = np.stack((.5+.5*dx/L,.5+.5*dy/L,.5+.5/L,np.ones_like(L)),axis=-1)
    im.pixels.foreach_set(data.astype(np.float32).ravel())
    im.update()
    im.pack()
    return im

def fibre(label,fabric):
    """Seamless multi-scale flecks, worn yarn and wax streaks."""
    n=256
    rng=np.random.default_rng(844 if fabric else 317)
    y,x=np.mgrid[:n,:n]
    f=np.fft.fftfreq(n)
    def mottling(radius, stretch):
        spectrum = np.fft.fft2(rng.standard_normal((n,n)))
        field = np.fft.ifft2(spectrum*np.exp(-radius**2*(f[:,None]**2*stretch+f[None,:]**2))).real
        return field/field.std()
    tone=.90+mottling(27,1.3)*.04+mottling(9,1.1)*.035+mottling(2,1)*.041
    if fabric:
        tone+=np.cos(TAU*(x-y)/8)*.039 + np.sin(TAU*x/4)*.046 + np.cos(TAU*y/4)*.038
        tone-=.06*((y%64==2)|(x%64==1))
    else:
        tone+=mottling(3,9)*.023
        for _ in range(65):
            u,v = rng.integers(0,n,2)
            steps=np.arange(rng.integers(4,17))
            tone[(v+steps)%n,(u+(steps*rng.normal(0,.45)).astype(int))%n]+=rng.uniform(-.14,.21)
    im=bpy.data.images.new(label,width=n,height=n,alpha=False)
    rgba=np.stack([tone**.92,tone,tone**1.18,np.ones_like(tone)],axis=-1).astype(np.float32)
    im.pixels.foreach_set(np.clip(rgba,0,1).ravel())
    im.update()
    im.pack()
    return im

def material(name, rough, metal=0, fabric=None):
    m = bpy.data.materials.new(name)
    if m.node_tree is None: m.use_nodes = True
    m.use_backface_culling = True
    tree = m.node_tree
    shader = tree.nodes.get('Principled BSDF')
    shader.inputs['Roughness'].default_value = rough
    shader.inputs['Metallic'].default_value = metal
    paint = tree.nodes.new('ShaderNodeVertexColor')
    paint.layer_name = 'Patina'
    paint.location = (-480,370)
    tree.links.new(paint.outputs['Color'],shader.inputs['Base Color'])
    if fabric is not None:
        tint = tree.nodes.new('ShaderNodeMix')
        tint.data_type = 'RGBA'
        tint.blend_type = 'MULTIPLY'
        tint.inputs[0].default_value = 1
        tint.location=(-370,550)
        worn=tree.nodes.new('ShaderNodeTexImage')
        worn.image=fibre(name+' wear', fabric)
        worn.location=(-840,470)
        tree.links.new(worn.outputs['Color'],tint.inputs[6])
        tree.links.new(paint.outputs['Color'],tint.inputs[7])
        tree.links.new(tint.outputs[2],shader.inputs['Base Color'])
        tex = tree.nodes.new('ShaderNodeTexImage')
        tex.image = norm_map(name+' grain', fabric)
        tex.location = (-840,-80)
        normal = tree.nodes.new('ShaderNodeNormalMap')
        normal.location = (-490,-80)
        tree.links.new(tex.outputs['Color'],normal.inputs['Color'])
        tree.links.new(normal.outputs['Normal'],shader.inputs['Normal'])
    return m

mats = [material('Worn charcoal hide',.57,fabric=False),
        material('Waxed olive ripstop',.78,fabric=True),
        material('Brushed field bronze',.36,.57)]
HIDE, CLOTH, METAL = 0, 1, 2

class Skin:
    def __init__(self, side, origin):
        self.side = side
        self.origin = origin
        self.verts, self.paint, self.groups = [], [], []
        self.faces, self.slots, self.uvs = [], [], []
        self.joints = {}
        self.left = side == 'L'

    def hand(self, point):
        # The canonical palm is oriented for the right glove.
        x,y,z = point
        if self.left:
            # Sweep the heel back from the fixed finger contacts. The old
            # transverse palm met a rear-facing sleeve at a sharp angle.
            u = min(54, max(0, z-9))
            return V((-z*1.07 + .004*u*u, -x*1.08-3 - .0038*u*u, -y + .007*u*u))
        return V((x, y*.98 + z*.19, z*.98 - y*.19 + 5))

    def joint(self, name, base, tip, parent=None):
        self.joints[name] = (base,tip,parent)
        return name

    def vert(self,p,weight,rgb,shade):
        self.verts.append(blender(p))
        self.groups.append({weight: 1} if isinstance(weight,str) else weight)
        # Subtle lengthwise grime, softer on small details.
        t = 1+.036*sin(.32*p.x+.12*p.y)*cos(.23*p.z)+.055*cos(.068*p.z-.05*p.x)
        self.paint.append((*[sat(c*shade*t) for c in rgb],1))
        return len(self.verts)-1

    def face(self,idx,uvs,reverse,mat):
        self.faces.append(idx[::-1] if reverse else idx)
        self.slots.append(mat)
        self.uvs.extend(uvs[::-1] if reverse else uvs)

    def surface(self,rows,c,mat=HIDE,n=16,roundness=1,distort=None):
        """Sweep elliptical or soft rectangular rings. Supply a frame and skin weights per row."""
        rgb = color(c)
        pos,a,b,_,_,_,_ = rows[0]
        reverse = a.cross(b).dot(rows[-1][0]-pos) < 0
        scale = 1/(64 if mat==CLOTH else 58)
        ulen = sum(pi*(r[3]+r[4]) for r in rows)/len(rows)*scale
        vl = 0
        last = None
        for i,(p,a,b,rx,ry,w,shade) in enumerate(rows):
            ring = []
            for j in range(n):
                t = TAU*j/n
                offset = a*rx*shape(cos(t),roundness) + b*ry*shape(sin(t),roundness)
                q,l = (p+offset,1) if not distort else distort(i,t,p,offset)
                ring.append(self.vert(q,w,rgb,shade*l))
            if last is not None:
                v2 = vl + (p-rows[i-1][0]).length*scale
                for j in range(n):
                    k = (j+1)%n
                    u,u2 = ulen*j/n,ulen*(j+1)/n
                    self.face((last[j],last[k],ring[k],ring[j]),((u,vl),(u2,vl),(u2,v2),(u,v2)),reverse,mat)
                vl = v2
            else:
                self.face(ring,[(.5+.46*cos(TAU*j/n),.5+.46*sin(TAU*j/n)) for j in range(n)],not reverse,mat)
            last = ring
        self.face(last,[(.5+.46*cos(TAU*j/n),.5+.46*sin(TAU*j/n)) for j in range(n)],reverse,mat)

    def band(self,p,a,b,axis,profile,c,weight,mat=HIDE,n=24,roundness=1):
        self.surface([(p+axis*t,a,b,rx,ry,weight,v) for t,rx,ry,v in profile],c,mat,n,roundness)

    def slab(self,p,a,b,w,h,d,c,weight,mat=HIDE,n=16,roundness=.34):
        # Rounded and bevelled patch, with the positive face toward a x b.
        self.band(p,a,b,a.cross(b).normalized(),[(-.5*d,.93*w,.89*h,.61),(-.26*d,w,h,.9),(.22*d,w,h,1),(.48*d,.94*w,.9*h,1.13),(.51*d,.91*w,.86*h,1)],c,weight,mat,n,roundness)

    def tube(self,points,width,c,w,mat=HIDE,n=5):
        rows = []
        for i,p in enumerate(points):
            t = (points[min(len(points)-1,i+1)]-points[max(0,i-1)]).normalized()
            a = (t.cross(Y) if abs(t.y)<.90 else t.cross(Z)).normalized() if not rows else (a-t*t.dot(a)).normalized()
            rows.append((p,a,t.cross(a),width,width,w,1))
        self.surface(rows,c,mat,n)

    def patina(self,mesh):
        """Short-range cavity occlusion and warm thread wear, baked into the vertex layer."""
        tree = BVHTree.FromPolygons(self.verts,self.faces)
        samples=20
        # Same low-discrepancy hemisphere for every vertex, rotated into tangent space.
        samples_xyz=[]
        for j in range(samples):
            z = sqrt((j+.5)/samples)
            r = sqrt(1-z*z)
            samples_xyz.append((r*cos(j*2.39996),r*sin(j*2.39996),z))
        for i,v in enumerate(mesh.vertices):
            p = v.co
            normal = v.normal
            tangent = normal.orthogonal().normalized()
            bitangent = normal.cross(tangent)
            origin = p+normal*.00007
            occlusion=0
            for x,y,z in samples_xyz:
                ray = normal*z+tangent*x+bitangent*y
                d=tree.ray_cast(origin,ray,.021)[3]
                if d is not None:
                    occlusion+=(1-d/.021)**1.5
            rgb = self.paint[i]
            strength = max(.24,1-occlusion*1.24/samples)
            self.paint[i] = (*(strength*c for c in rgb[:3]),1)

    def build(self):
        id = self.side
        anchor = bpy.data.objects.new('Grip_'+id,None)
        scene.collection.objects.link(anchor)
        anchor.location = blender(self.origin)
        if self.left:
            anchor.rotation_mode = 'QUATERNION'
            anchor.rotation_quaternion = (GAME_TO_BLENDER @ LEFT_REST @ GAME_TO_BLENDER.transposed()).to_quaternion()
        anchor.empty_display_size = .035
        data = bpy.data.armatures.new('FieldRig_'+id)
        rig = bpy.data.objects.new(data.name,data)
        scene.collection.objects.link(rig)
        rig.parent = anchor
        rig.show_in_front = True
        rig.data.display_type = 'STICK'
        bpy.context.view_layer.objects.active = rig
        bpy.ops.object.mode_set(mode='EDIT')
        for name,(base,tip,parent) in self.joints.items():
            bone = data.edit_bones.new(name+'_'+id)
            bone.head, bone.tail = blender(base),blender(tip)
            if parent: bone.parent = data.edit_bones[parent+'_'+id]
        bpy.ops.object.mode_set(mode='OBJECT')

        mesh = bpy.data.meshes.new('Ranger_'+id)
        mesh.from_pydata(self.verts,[],self.faces)
        for m in mats: mesh.materials.append(m)
        mesh.polygons.foreach_set('material_index',self.slots)
        mesh.polygons.foreach_set('use_smooth',[True]*len(self.faces))
        uv = mesh.uv_layers.new(name='Grain')
        uv.data.foreach_set('uv', np.asarray(self.uvs,dtype=np.float32).ravel())
        mesh.update()
        self.patina(mesh)
        col = mesh.color_attributes.new(name='Patina',type='BYTE_COLOR',domain='POINT')
        col.data.foreach_set('color',np.asarray(self.paint,dtype=np.float32).ravel())
        mesh.color_attributes.active_color = col
        mesh.update()
        obj = bpy.data.objects.new('Ranger_'+id,mesh)
        scene.collection.objects.link(obj)
        obj.parent = rig
        groups = {name:obj.vertex_groups.new(name=name+'_'+id) for name in self.joints}
        for i,weights in enumerate(self.groups):
            for name,w in weights.items():
                if w>0: groups[name].add([i],w,'REPLACE')
        obj.modifiers.new('Pose','ARMATURE').object = rig
        print(id, 'arm',len(mesh.vertices),'vertices',len(mesh.loop_triangles),'triangles')

def mix(a,b,t):
    return {a:1-t,b:t}

def glove(s):
    H = s.hand
    palm = s.joint('Palm',H((29,-13,59)),H((26,0,-9)))
    # Tapered back, thumb saddle and reinforced palm, with contrasting elastic panels.
    layers = [
        (-22,28,  2,6,34,.49),(-18,29,  2,12,44,.65),(-10,29,  1,16,48,.88),
        (0,30,  0,17.4,50,1.0),(12,30, -1,18,49,1),(22,26, -3,20,47,.95),
        (32,20, -5,25,44,.88),(41,15, -8,29,41,.94),(50,15,-10,29,38,.81),
        (60,16,-12,28,35,.62),(72,17,-13,27,32,.58),(87,18,-14,21,24,.5)]
    if not s.left:
        # Extend the palm around the thumb saddle down to the wrist.
        layers[6:11] = [
            (32,18,-4,27,45,.88),(41,11,-4,33,42,.94),(50,10,-6,34,40,.81),
            (60,11,-8,33,36,.75),(72,14,-12,30,33,.64)]
    def handFrame(p,a):
        return (H(p+a)-H(p)).normalized()
    ha = handFrame(V((0,0,0)),X)
    hb = handFrame(V((0,0,0)),Y)
    s.surface([(H((x,y,z)),ha,hb,rx,ry,palm,v) for z,x,y,rx,ry,v in layers],'393B3A',n=32,roundness=.82)
    # A softly raised segmented ridge across the metacarpals.
    for i,(y,z,sz) in enumerate(((34,-4,10),(11,-8,11),(-12,-5,10.8),(-33,0,9.8))):
        q = H((45,y,z))
        t = handFrame(V((0,0,0)),Z)
        s.slab(q,hb,t,sz,17,7,'222525',palm,n=14,roundness=.65)
        s.slab(q+ha*3,hb,t,sz*.82,14,6,'50514B',palm,n=14,roundness=.68)
        for j in [-1,1]:
            s.tube([q+ha*6.2+t*(4*j)+hb*k for k in [-5,5]],.62,'23282A',palm)
    # Back-of-hand patch and close-spaced double welt.
    zaxis = handFrame(V((0,0,0)),Z)
    center = H((45,-3,25))
    s.slab(center,hb,zaxis,35,12,5,'212526',palm)
    s.slab(center+ha*2.4,hb,zaxis,32,10,3,'454841',palm,CLOTH)
    for d in [-1,1]:
        s.tube([center+ha*4+hb*k+zaxis*d*7 for k in [-27,27]],.5,'958D73',palm)
    for j in range(3):
        s.slab(center+ha*4.4+hb*(j*6-7),hb,zaxis,1.5,5,.75,'D1A763',palm,n=8)
    # Positions are knuckle centres followed by the two hinge points and the tip pad.
    for name,y,dz,scale,splay in (('Index',32.5,0,1.03,.018),('Middle',11,-2,1.08,-.015),('Ring',-10.7,-.8,1.04,-.025),('Little',-30.5,3,.94,-.018)):
        raw = [(30,y,-7+dz),(11,y+splay*25,-33+dz),(-17,y+splay*47,-29+dz),(-26,y+splay*65,-4+dz)]
        if name=='Little': raw[-1]=(-24,-32,-9)
        if name=='Ring': raw[-1]=(-24,-12,-1)
        if name=='Middle': raw[-1]=(-27,10,2)
        if s.left:
            raw = [(x*1.06,b,z*1.10) for x,b,z in raw]
            # Taper the last two digits and keep a full distal phalanx when
            # straightening the glove. A shortened tip used to fold into the pad.
            length = {'Index': .99, 'Middle': 1.035, 'Ring': .97, 'Little': .83}[name]
            raw[-1] = (-22, raw[-1][1], -10+dz)
            base = V(raw[0])
            raw = [base + (V(p)-base)*length for p in raw]
            scale *= .94
        else:
            # Carry the finger pads around the front corner of the grip.
            raw = [(x+dx,b,z+dz) for (x,b,z),dx,dz in zip(raw,[0,-2,-4,-4],[0,0,0,1])]
        finger(s,name,[H(p) for p in raw],hb,scale)
    thumb = [(13,5,47),(-15,15,37),(-28,28,20),(-33,33,-7)]
    if s.left: thumb=[(14,4,45),(-10,14,43),(-25,21,34),(-32,28,15)]
    finger(s,'Thumb',[H(p) for p in thumb],hb,1.22)
    # Trace two welts along the thumb saddle. Use the palm profile to
    # keep the stitches flush where the thumb curves into the wrist.
    for t in (2.75,2.825):
        pts = [H((x,y,z)) + ha*(rx+.3)*shape(cos(t),.82) + hb*(ry+.3)*shape(sin(t),.82)
               for z,x,y,rx,ry,v in layers[6:]]
        s.tube(pts,.55,'676355',palm,n=5)
    return H((16,-13,60))

def finger(s,name,knuckles,lateral,scale):
    # Continuous bend loops. The two rings either side of each hinge share weights.
    bones = []
    for i in range(3):
        bones.append(s.joint(f'{name}_{i+1:02}',knuckles[i],knuckles[i+1],bones[-1] if i else 'Palm'))
    def sample(t):
        i = max(0,min(2,int(t)))
        p0,p1 = knuckles[i],knuckles[i+1]
        d0 = (p1-knuckles[i-1])*.5 if i else p1-p0
        d1 = (knuckles[i+2]-p0)*.5 if i<2 else p1-p0
        x = t-i
        return p0 + d0*x + ((p1-p0)*3-d0*2-d1)*x*x+((p0-p1)*2+d0+d1)*x*x*x
    rows = []
    profile = [(-.35,8.5,.5),(-.16,10.3,.74),(0,11.5,1.03),(.24,11.2,1),(.48,10.7,.92),(.74,10.4,.83),(.86,10.3,.85),(1,10.5,1.04),(1.17,10.3,1), (1.28,9.8,.83),(1.45,9.6,.95),(1.7,9.5,.9),(1.83,9.2,.73),(2,9.7,1.06),(2.2,9.3,1), (2.42,9.4,.93),(2.64,9.25,1),(2.81,8.9,1),(2.94,7.6,1),(3.06,5.5,.99),(3.12,2.5,.8)]
    for t,r,shade in profile:
        tangent = (sample(t+.005)-sample(t-.005)).normalized()
        a = (lateral-tangent*lateral.dot(tangent)).normalized()
        b = tangent.cross(a)
        if s.left: b = -b
        if name=='Thumb': b = -b
        if t<.18: weight = mix('Palm',bones[0],sat((t+.20)/.38))
        elif t<1.5: weight = mix(bones[0],bones[1],sat((t-.78)/.44))
        else: weight = mix(bones[1],bones[2],sat((t-1.78)/.44))
        if not s.left and name == 'Thumb':
            # Reinforce the saddle where the thumb emerges from the palm.
            r *= 1 + .41 * sat((1.2 - t) / 1.2)
        rows.append((sample(t),a,b,r*scale,r*scale*1.058,weight,shade))
    s.surface(rows,'414341' if name!='Thumb' else '484946',n=12,roundness=.85)
    # Stitch rails run along the outer edge of each finger.
    for sign in [-1,1]:
        edge = [(p+a*(sign*.87*rx)+b*(.52*ry),a,b,.65,.65,w,l) for p,a,b,rx,ry,w,l in rows[2:-2]]
        s.surface(edge,'726D5E',n=4)
    for i,(lo,hi) in enumerate([(2,7),(8,13),(14,20)]):
        # Guard panel on the outside. Taper its ends at each flex line.
        strips=[]
        for j in range(lo,hi):
            p,a,b,rx,ry,w,shade = rows[j]
            shrink = .8 if j in (lo,hi-1) else 1
            strips.append((p+b*ry*.89,a,b,rx*.74*shrink,ry*.25*shrink,w,shade))
        s.surface(strips,'272A29' if i!=1 else '343737',n=8,roundness=.64)

def arm(s,wrist):
    # The sleeve rotates around the wrist independently of the palm.
    t = V((-.58,-.56,.88) if s.left else (.63,-.60,.91)).normalized()
    if s.left: t = LEFT_REST.transposed() @ t
    a = t.cross(Y).normalized()
    b = a.cross(t).normalized()
    if s.left:
        b = (b+a*.28).normalized()
        a = t.cross(b)
    w = s.joint('Sleeve',wrist,wrist+t*300,'Palm')
    def band(spec,c,mat=HIDE,n=28,roundness=.95):
        s.band(wrist,a,b,t,spec,c,w,mat,n,roundness)
    band([(-26,15,12,.66),(-15,20,18,.85),(-5,24,23,.91),(8,34,31,.93),
          (20,36,32,1),(32,35,32,.75),(60,34,31,.64),(102,40,35,.6)],
        '2F3333')
    # Cuff binding, rubber seal and cross-grain webbing closure.
    for start,r in [(8,35),(29,36)]:
        band([(start-2,r-1,r-4,.54),(start,r+1,r-2,.82),(start+1,r+2,r-1,1.1),
              (start+3,r+1,r-2,1),(start+4,r,r-3,.58)],'171D1D')
    band([(10,35,32,.8),(12,38,35,1),(26,38,35,.95),(29,36,33,.65)],'4A4B42',CLOTH)
    for i in [13,26]:
        band([(i-.6,38.15,35.1,.78),(i,38.6,35.5,1),(i+.6,38.1,35.1,.72)],'8E866B',CLOTH)
    band([(30,34,30,.63),(35,35,31,.96),(62,38,34,1),(77,38,35,.5)],'252C2B',CLOTH)
    # Olive canvas and an irregular sequence of overlapping compression folds.
    drape = [(57,38,36,.41),(63,42,39,.63),(69,45,41,.98),(73,46,42,1.04),
      (78,48,43,.98),(81,48,43,.93),(84,52,46,1.08),(88,53,46,.92),
      (95,51,45,.73),(104,49,43,.7),(110,51,46,.93),(118,55,48,1.01),
      (124,54,47,.94),(130,50,45,.69),(134,49,44,.65),(141,52,47,.75),
      (154,55,51,1.05),(169,56,52,1.04),(178,54,50,.87),(184,53,49,.75),
      (192,56,52,.95),(202,58,54,1),(222,58,55,.96),(240,60,54,.96),
      (257,59,53,.76),(269,63,56,1.1),(276,62,55,.83),(283,59,52,.73),
      (291,65,58,.98),(308,68,59,1.08),(326,66,58,.92),(342,61,55,.82),
      (366,60,54,.85),(410,60,53,.82),(512,59,54,.88),(580,58,50,.84)]
    def warp(i,angle,p,off):
        depth = drape[i][0]
        k = sat((depth-75)/50)
        shift = (2.2+k*7.5)*(sin(2*angle+depth*.028)+.51*cos(3*angle-depth*.014))
        ripple = sin(angle*5+depth*.014)+.6*sin(angle*8-depth*.02)+.35*cos(angle*11)
        # Localised diagonal creases with a raised hem either side.
        stretch = k*(cos(2*angle+depth*.021)*.5+.5)
        f = (depth*.13+4*sin(angle*2-depth*.019))
        crease = stretch * (max(0,cos(f))**3 - .6*max(0,cos(f-.8))**3)
        cuff = sat((depth-72)/9)
        return p + t*(shift*cuff) + off*(1 + cuff*(ripple*(.021+k*.023)-.086*crease)),1+ripple*.085-.23*crease
    s.surface([(wrist+t*u,a,b,rx,ry,w,v) for u,rx,ry,v in drape], '65654A', CLOTH,n=32,distort=warp)
    band([(56,39,35,.58),(60,44,40,.84),(67,49,45,1.14),(70,49,45,1),(72,48,44,.87),(73,45,41,.64)],'3E4437',CLOTH)
    for i in [61,64,67]:
        rad = 44+(i-60)*.75
        band([(i-.8,rad,rad-4,.8),(i,rad+1,rad-3,1),(i+.8,rad,rad-4,.72)],'74735B',CLOTH)
    for angle in [.53,2.72,4.88]:
        for delta,r,c in [(0,1.65,'393E33'),(.043,.58,'998F71')]:
            points = []
            for i,(u,rx,ry,v) in enumerate(drape):
                theta = angle+delta+.13*sin(u*.014)
                off = a*(rx*cos(theta))+b*(ry*sin(theta))
                points.append(warp(i,theta,wrist+t*u,off)[0])
            s.tube(points,r,c,w,CLOTH,n=4)
    if s.left:
        # A supinated palm puts the back of the wrist underneath.
        watch(s,wrist,-a,-b,t,w,band)
    else:
        band([(30,35,32,.7),(34,38,35,.94),(53,40,36,1),(57,38,33,.7)],'515548',CLOTH)
        for k in range(8):
            u = 34+k*2.7
            r = 38+.09*(u-34)
            band([(u-.8,r,r-3.4,.73),(u,r+.8,r-2.6,1),(u+.8,r,r-3.4,.83)],'777660',CLOTH,n=22)
        # Folded strap and a leather keeper over the glove cuff.
        p = wrist+t*19+b*35
        s.slab(p,a,t,17,9,5,'232928',w)
        s.slab(p+b*2.4,a,t,14,7,3,'504F40',w,CLOTH)
        for i in [-11,11]:
            s.tube([p+a*i+b*4+t*j for j in [-5,5]],.6,'A39879',w)
        # Embroidered peaked ridge on the hook-and-loop tab.
        for i,coords in enumerate([[(-8,3),(-2,-4.5),(4,3)],[(.7,0),(3.5,-3),(8,3)]]):
            s.tube([p+a*x+b*4.18+t*z for x,z in coords],.77,'DDB367',w,CLOTH,n=6)
        # Side flap on the field jacket, topstitched with small broken stitches.
        f = (b*.78+a*.63).normalized()
        g = (a*.78-b*.63).normalized()
        center = wrist+f*50+t*113
        s.slab(center,g,t,16,28,9,'3B4034',w,CLOTH,roundness=.4)
        s.slab(center+f*4,g,t,14.5,26,5,'5A5F46',w,CLOTH,roundness=.36)
        for side in [-1,1]:
            for j in range(-18,19,5):
                s.tube([center+g*(side*11.7)+f*6.6+t*k for k in (j,j+2.9)],.42,'988D67',w,CLOTH,n=4)
        button = center+f*7+t*12
        s.band(button,g,t,f,[(-1,7,7,.65),(.5,7,7,1),(1,6.6,6.6,1.2),(2.5,5.7,5.7,1)],'77664F',w,METAL,20)
        s.band(button,g,t,f,[(2.4,4,4,.86),(2.8,4,4,.94)],'3B3B35',w,METAL,18)

def watch(s,wrist,a,b,t,w,band):
    band([(29,35,32,.76),(32,38,35,.86),(54,39,36,1),(56,36,33,.7)],'222827')
    p = wrist+t*43+b*34
    # The circular inset is modelled down to the individual brass minute indices.
    def bezel(profile,c,mat=METAL,n=40):
        s.band(p,a,t,b,[(h,r,r,l) for h,r,l in profile],c,w,mat,n)
    s.slab(p,a,t,25,13,6,'323635',w,METAL)
    for q in [-1,1]:
        s.slab(p+a*(q*22)+b*2,a,t,4,13,6,'84745B',w,METAL,n=10)
    bezel([(-1,19,.46),(2,22,.93),(8,22,1),(10,21,1.08),(10.6,20,.8)],'696756')
    bezel([(10.5,20,.61),(11,20,1),(12,18,.93)],'212824')
    bezel([(12,17.4,.84),(12.6,17,1.1)],'AF986B')
    bezel([(12.65,16.2,1),(12.8,16,1)],'142824',METAL)
    face = p+b*13
    for i in range(12):
        u = i*pi/6
        line = a*sin(u)-t*cos(u)
        ortho = a*cos(u)+t*sin(u)
        s.slab(face+line*13.5,ortho,line,.68 if i%3==0 else .45,1.7 if i%3==0 else 1,.45,'EDDFB4',w,HIDE,n=8)
    for theta,length,width,c in [(-.97,8,1.2,'DBD6B6'),(.79,11,.77,'DDD3A6'),(2.51,12,.35,'E58043')]:
        line = a*sin(theta)-t*cos(theta)
        s.slab(face+b*.71+line*(length/2-1),a*cos(theta)+t*sin(theta),line,width,length/2+1,.4,c,w,HIDE,n=8)
    bezel([(13.76,1.55,.93),(14.25,1.2,1.12)],'AE9058',n=10)

for side,offset in [('R',(0,0,0)),('L',(0,35,-300))]:
    skin = Skin(side,V(offset))
    arm(skin,glove(skin))
    skin.build()

# The editable file opens framed from the camera side of the hands.
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        area.spaces.active.region_3d.view_distance = .75
        area.spaces.active.region_3d.view_rotation = blender((160,-180,-490)).to_track_quat('-Z','Y')
        area.spaces.active.region_3d.view_location = (0,.1,0)
        area.spaces.active.clip_start = .001
        area.spaces.active.shading.color_type = 'VERTEX'
        area.spaces.active.overlay.show_overlays = False
bpy.ops.wm.save_as_mainfile(filepath=str(BLEND), compress=True)
bpy.ops.export_scene.gltf(filepath=str(GLB),export_format='GLB',export_animations=False,
                          export_vertex_color='ACTIVE',export_tangents=False,export_yup=True,export_skins=True)

def proof(folder):
    # Re-import the same data the runtime reads.
    folder = Path(folder)
    folder.mkdir(exist_ok=True,parents=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(GLB))
    sc = bpy.context.scene
    sc.render.engine='CYCLES'
    sc.cycles.samples=5
    sc.cycles.use_denoising = True
    sc.render.resolution_x=1100
    sc.render.resolution_y=700
    sc.render.resolution_percentage=100
    sc.world=bpy.data.worlds.new('Studio')
    if sc.world.node_tree is None: sc.world.use_nodes=True
    sc.world.node_tree.nodes.get('Background').inputs[0].default_value = (.13,.16,.22,1)
    for p,power,col in [((-450,460,0),7,(1,.86,.70)),((200,350,-460),10,(.76,.83,1)),((200,200,300),3,(1,.97,.93))]:
        bpy.ops.object.light_add(type='AREA',location=blender(p))
        light = bpy.context.object
        light.rotation_euler = (blender((0,0,-120))-light.location).to_track_quat('-Z','Y').to_euler()
        light.data.energy = power
        light.data.size = .4
        light.data.color = col
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    cam.data.clip_start = .001
    sc.camera=cam
    for tag,loc,target,lens in [
        ('overview',(-160,160,380),(-30,-25,-130),34),
        ('left',(-254,192,23),(-49,19,-275),80),
        ('right',(-190,148,240),(0,-8,9),76),
        ('back',(280,152,-149),(18,0,6),70)]:
        cam.location = blender(loc)
        cam.rotation_euler = (blender(target)-cam.location).to_track_quat('-Z','Y').to_euler()
        cam.data.lens = lens
        sc.render.filepath=str(folder / (tag+'.png'))
        bpy.ops.render.render(write_still=True)
if '--proof' in sys.argv:
    proof(sys.argv[sys.argv.index('--proof')+1])
