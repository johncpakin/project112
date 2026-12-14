"""Generate the original zombieForest compact game props and an editable art library.

Blender -b --factory-startup --python-exit-code 1 -P tools/blackwood/compact.py
Optional arguments after --: --preview <output folder> --only <prop id>
The generator uses arbitrary art coordinates in a shared first-person pose space.
"""
from pathlib import Path
import argparse
import json
import sys
from math import pi, sin, cos, radians

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import numpy as np

HERE = Path(__file__).resolve().parents[2]
MODELS = HERE / 'public' / 'models' / 'blackwood'
LIB = HERE / 'assets' / 'blackwood'
S = .001
V = Vector
args = argparse.ArgumentParser()
args.add_argument('--preview', type=Path)
args.add_argument('--only', choices=['pistol','uzi','mp5','p90','ember'])
args.add_argument('--draft', action='store_true', help='renders only, do not overwrite the asset library')
opt = args.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
if opt.only and not opt.preview:
    args.error('Use --only with --preview. Build all five to publish the master library.')
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.world = bpy.data.worlds.new('Starlight')
scene.world.color = (.21, .25, .30)

# Custom, tileable surface scans synthesized entirely here. Shared across all
# finishes. Pigment, burnishing and shadow falloff live in the vertex colours.
def build_surface():
    rng = np.random.default_rng(5423)
    N = 512
    Y,X = np.mgrid[:N,:N]
    def noise(nx,ny):
        t = rng.standard_normal((ny,nx))
        x,y = X*nx/N, Y*ny/N
        i,j=x.astype(int), y.astype(int)
        u,v=x-i, y-j
        u=u*u*(3-2*u); v=v*v*(3-2*v)
        return (1-v)*((1-u)*t[j,i]+u*t[j,(i+1)%nx]) + v*((1-u)*t[(j+1)%ny,i]+u*t[(j+1)%ny,(i+1)%nx])
    patina = .44*noise(7,6)+.34*noise(17,20)+.27*noise(35,35)+.15*noise(111,109)
    brush = noise(512,10)*.4 + noise(512,30)*.3
    grain = noise(N,N)
    cuts = np.zeros((N,N))
    for n in range(790):
        ang = rng.uniform(-pi,pi)
        length = rng.uniform(1,5) + rng.exponential(5.5)
        t = np.arange(0,length,.5)
        u = (rng.uniform(0,N) + t*sin(ang)).astype(int)%N
        v = (rng.uniform(0,N) + t*cos(ang)).astype(int)%N
        cuts[v,u] = rng.uniform(.1,.8) * rng.uniform(.24,1,len(u))
    grit = (grain>2.25) * np.maximum(0,noise(18,15)+.4)
    # Low-contrast milling grain and patches of satin finish, with the colour
    # kept quieter than the highlight so marks catch light during motion.
    satin = noise(63,5)*.53 + noise(210,19)*.36
    lum = .84 + patina*.056 + grain*.017 + brush*.018 + satin*.018 + cuts*.35 - grit*.055
    rough = np.clip(.425 - patina*.077 + brush*.026 + satin*.035 + grain*.042 - cuts*.34 + grit*.08,.19,.8)
    bumps = grain*.028 + brush*.021 - cuts*.24 - grit*.048
    def diff(a,axis): return np.roll(a,1,axis)-np.roll(a,-1,axis)
    nx,ny = diff(bumps,1),diff(bumps,0)
    nz = np.sqrt(np.maximum(.01,1-nx**2-ny**2))
    def save(name,channels,colour=False):
        pic = bpy.data.images.new(name,N,N,alpha=False,float_buffer=False)
        if not colour: pic.colorspace_settings.name = 'Non-Color'
        pixels = np.stack([np.broadcast_to(c,(N,N)) for c in (*channels,1)],-1)
        pic.pixels.foreach_set(np.clip(pixels,0,1).astype(np.float32).ravel())
        pic.update()
        pic.pack()
        return pic
    return (save('BWC carbon fleck',(lum,lum,lum),True),
            save('BWC roughness',(1,rough,.68)),
            save('BWC leather tooth',(.5+.5*nx,.5+.5*ny,.5+.5*nz)))
albedo, mr, grain = build_surface()

def finish(name, metal, rough, depth):
    m = bpy.data.materials.new(name)
    m.use_backface_culling=True
    tree = m.node_tree
    shader = tree.nodes.get('Principled BSDF')
    shader.inputs['Roughness'].default_value=rough
    shader.inputs['Metallic'].default_value=metal
    def node(id,x,y):
        n=tree.nodes.new(id); n.location=(x,y); return n
    def link(a,b): tree.links.new(a,b)
    def texture(img,y):
        t=node('ShaderNodeTexImage',-1020,y);t.image=img
        return t.outputs['Color']
    col=node('ShaderNodeVertexColor',-1010,640);col.layer_name='Surface'
    mix=node('ShaderNodeMixRGB',-500,360);mix.blend_type='MULTIPLY'
    mix.inputs[0].default_value=1
    link(col.outputs['Color'],mix.inputs[1]);link(texture(albedo,370),mix.inputs[2])
    link(mix.outputs[0],shader.inputs['Base Color'])
    if metal>.6:
        sep=node('ShaderNodeSeparateColor',-485,-30)
        link(texture(mr,20),sep.inputs[0])
        link(sep.outputs['Green'],shader.inputs['Roughness'])
        link(sep.outputs['Blue'],shader.inputs['Metallic'])
    bump=node('ShaderNodeNormalMap',-475,-360)
    bump.inputs['Strength'].default_value=depth
    link(texture(grain,-350),bump.inputs['Color'])
    link(bump.outputs['Normal'],shader.inputs['Normal'])
    return m

mats=[finish('BW • oil-blued steel',.68,.43,.55),finish('BW • canvas resin',.09,.55,1.35),
      finish('BW • ink and paint',.19,.39,.19),finish('BW • waxed strap',.01,.78,1.35)]
luminous=finish('BW • phosphor glass',.25,.26,.12)
shader=luminous.node_tree.nodes.get('Principled BSDF')
shader.inputs['Emission Color'].default_value=(.015,.32,.70,1.)
shader.inputs['Emission Strength'].default_value=1.38
mats.append(luminous)
cyan=(4,'57dbff')
# Colour swatches, encoded sRGB, multiplied by the shared surface image.
iron=(0,'596168'); base=(0,'41474a'); charcoal=(0,'343a3d'); dark=(1,'15191c')
tin=(0,'818a8b'); edge=(0,'a4a59c'); brass=(0,'bd8745'); copper=(0,'8d5b3c')
slate=(1,'4f5657'); rubber=(1,'353839'); walnut=(1,'765041'); earth=(1,'625c49')
olive=(1,'686c54'); sage=(1,'84846a'); pine=(1,'444c3e'); blue=(1,'3f505b')
ochre=(2,'d8943e'); ivory=(2,'cdcbb8'); red=(2,'bd4d32'); glow=(2,'c3dfb3')
leather=(3,'926642'); ash=(3,'877c63'); soot=(3,'393934')
def linear(c):
    return np.power(np.array(list(bytes.fromhex(c[1])))/255.,2.2)

# Build separate, named pieces with editable bevels. Evaluate and combine a
# duplicate for glTF, preserving the individual parts in the artist scene.
def piece(name,points,faces,colour,bevel=0,seg=2):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(x*S for x in p) for p in points],[],faces)
    bm=bmesh.new();bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces[:])
    bm.to_mesh(mesh);bm.free()
    mesh.materials.append(mats[colour[0]])
    mesh.materials.append(mats[colour[0]])
    obj=bpy.data.objects.new(name,mesh);library.objects.link(obj)
    obj.parent=root
    mesh.color_attributes.new('Surface','BYTE_COLOR','CORNER')
    for el in mesh.color_attributes[0].data:el.color=(*linear(colour),1)
    uv=mesh.uv_layers.new(name='Weathering')
    for face in mesh.polygons:
        axis=max(range(3), key=lambda j:abs(face.normal[j]))
        for li in face.loop_indices:
            p=mesh.vertices[mesh.loops[li].vertex_index].co
            uv.data[li].uv=[p[i]*4.5 for i in range(3) if i!=axis]
    if bevel:
        mod=obj.modifiers.new('Soft edge','BEVEL')
        mod.width=bevel*S;mod.segments=seg;mod.limit_method='ANGLE'
        mod.angle_limit=radians(24);mod.material=1
        mod.use_clamp_overlap=True
    parts.append((obj,colour))
    return obj

def loft(name,rings,colour,bevel=0,seg=2):
    N=len(rings[0]); count=len(rings)
    faces=[list(range(N)),list(range((count-1)*N,count*N))]
    for b in range(0,(count-1)*N,N):
        for i in range(N):
            j=(i+1)%N
            faces.append((b+i,b+j,b+j+N,b+i+N))
    return piece(name,sum(rings,[]),faces,colour,bevel,seg)

def side(name,outline,w,c,b=0,x=0,seg=2):
    return loft(name,[[(u,y,z) for y,z in outline] for u in (x-w*.5,x+w*.5)],c,b,seg)
def end(name,outline,y0,y1,c,b=0):
    return loft(name,[[(x,y,z) for x,z in outline] for y in (y0,y1)],c,b)
def box(name,x,y,z,w,d,h,c,b=0,seg=2):
    return side(name,[(y-d/2,z-h/2),(y-d/2,z+h/2),(y+d/2,z+h/2),(y+d/2,z-h/2)],w,c,b,x,seg)
def hull(name,stations,c,b=0,seg=2):
    # longitudinally varying chamfered cross section
    rings=[]
    for y,w,lo,hi,r in stations:
        a=w*.5
        rings.append([(x,y,z) for x,z in [(-a+r,lo),(a-r,lo),(a,lo+r),(a,hi-r),(a-r,hi),(-a+r,hi),(-a,hi-r),(-a,lo+r)]])
    return loft(name,rings,c,b,seg)
def disc(name,axis,x,y,z,r,d,c,b=0,n=20):
    center=V((x,y,z));along=V(axis).normalized()
    u=along.orthogonal().normalized();v=along.cross(u)
    rings=[]
    for off in [-d/2,d/2]:
        rings.append([center + off*along + r*(u*cos(i*2*pi/n)+v*sin(i*2*pi/n)) for i in range(n)])
    return loft(name,rings,c,b)
def long(y0,y1,z,r,c,b=0,n=24,x=0):
    return disc("Band",(0,1,0),x,(y0+y1)*.5,z,r,y1-y0,c,b,n)
def bolt(x,y,z,r=3.4,ax=(1,0,0),co=tin):
    a=V(ax) * (-1 if x<0 and ax[0] else 1); pos=V((x,y,z))
    disc('Recess',a,*pos,r*1.22,.9,dark,0,12)
    disc('Cap',a,*(pos+a*.52),r,1.2,co,.26,12)
    disc('Stamp',a,*(pos+a*1.2),r*.54,.23,charcoal,0,6)
def sidepins(w,centres,r=3.4):
    for sign in (-1,1):
        for y,z in centres:bolt(sign*w/2,y,z,r)
def arch(name,x,y,z,rad,thickness,depth,c,n=20):
    rings=[]
    for j in range(n+1):
        t=(j/n)*pi
        rings.append([(x+r*cos(t),y+s,z+r*sin(t)) for r,s in [(rad,-depth/2),(rad+thickness,-depth/2),(rad+thickness,depth/2),(rad,depth/2)]])
    return loft(name,rings,c,.48)
def shield(y,z,span=15,high=10,co=iron):
    for s in (-1,1):
        side('Shield',[(y-7,z),(y-7,z+high),(y+3,z+high+2),(y+6,z)],4,co,.9,s*span)
        box('Ceramic dot',s*span,y-7.3,z+high*.7,2.3,.5,2.8,glow,.2)
    box('Bridge',0,y,z,span*2+3,14,4,co,.65)

def emblem(x,y,z,k=1,co=ivory):
    # A stamped fir tree with a broken ground line.
    for dz,sz in [(3,3),(0,4),(-3,5)]:
        side('Fir • stencil',[(y-sz*k,z+dz*k),(y+sz*k,z+dz*k),(y,z+(dz+5)*k)],.18,co,0,x)
    box('Fir • trunk',x,y,z-4*k,.18,1.7*k,3*k,co)

glyphs={
 'B':['110','101','110','101','110'], 'W':['101','101','101','111','101'],
 '0':['111','101','101','101','111'], '1':['010','110','010','010','111'],
 '2':['111','001','111','100','111'], '4':['101','101','111','001','001'],
 '5':['111','100','111','001','111'], '7':['111','001','010','010','010'],
 '8':['111','101','111','101','111'], '9':['111','101','111','001','111'],
 '3':['111','001','111','001','111'], '-':['000','000','111','000','000'],
 '6':['111','100','111','101','111']
}
def stamp(x,y,z,msg,k=1.1,co=ivory):
    for idx,ch in enumerate(msg):
        for j,line in enumerate(glyphs[ch]):
            i=0
            while i<3:
                if line[i]=='0':i+=1;continue
                start=i
                while i<3 and line[i]=='1':i+=1
                u = idx*4+(start+i)*.5
                if x < 0: u = len(msg)*4 - 1 - u
                box('Marking',x,y+k*u,z+k*(2-j),.22,(i-start)*k,k*.99,co)
def tick(x,y,z,h,c,w=3,lean=2):
    side('Paint slash',[(y,z),(y+w,z),(y+w+lean,z+h),(y+lean,z+h)],.25,c,0,x)

def strap(y,z,w,h,depth,co=leather):
    for i in range(3):
        x1=y+(i-1)*depth*.78
        hull('Overlapping cloth',[(x1-depth*.5,w+i*.95,z-h*.5-i*.4,z+h*.5+i*.4,6),(x1+depth*.5,w+1+i*.95,z-h*.5-.5-i*.4,z+h*.5+.5+i*.4,6)],co,.64)
        for sign in (-1,1):
            box('Selvage',sign*(w+i*.95+1)*.5,x1+.38*depth,z,.55,1.25,h-14,soot,.2)
    for j in range(4):
        tick(-(w+2.8)*.5,y+depth*.65-2,z-9+j*4,1.3,ash,4,.35)
    # Waxed thread running around the fold. These are small, raised colour
    # accents sharing the cloth draw call, visible at the edge of the frame.
    for i in range(3):
        for j in range(7):
            x=-17.7+j*5.9
            box('Waxed thread',x,y+(i-1)*depth*.78+2.3,z+h*.5+i*.4+.29,
                3.6,1,.57,ash if co==soot else leather)

def handle(rear=-30,front=25,co=rubber,cuff=base):
    side('Grip',[(rear-14,-61),(rear-12,-45),(rear+8,29),(rear+2,42),(front+8,42),(front+6,24),(front-13,-52),(front-7,-61)],35,co,4.2,seg=3)
    side('Heel',[(rear-16,-65),(rear-15,-54),(front-12,-52),(front-5,-57),(front-6,-65)],39,cuff,2.2)
    for s in (-1,1):
        side('Palm pad',[(rear-10,-48),(rear+9,26),(front+1,26),(front-16,-47)],2.8,slate,1.1,s*17.45)
        for j in range(10):
            a=-44+j*6.2
            y=rear-8+j*1.59
            side('Grip tread',[(y,a),(y+25,a+4),(y+27,a+6),(y+1,a+2)],1.15,co,.35,s*18.9)
        bolt(s*18.9,7,20,2.6)

def loopguard(y,z,depth,co=base):
    side('Guard',[(y,z),(y+depth-12,z),(y+depth-5,z+4),(y+depth,z+32),(y+depth-7,z+32),(y+depth-10,z+11),(y+depth-14,z+7),(y,z+7)],19,co,1.65)
    side('Tab',[(y+18,z+38),(y+27,z+38),(y+25,z+25),(y+27,z+17),(y+34,z+12),(y+29,z+12),(y+21,z+16),(y+18,z+23)],8,iron,1.05)

def moving_from(first):
    # Mark by authoring range so repeated decorative strokes, type and
    # Blender's numbering of duplicate object names all work together.
    moving.update(obj for obj,_ in parts[first:])

def pistol():
    handle(-26,22,walnut)
    for j in range(12):
        y=-35+j*1.48
        z=-37+j*5.38
        box('Leather piping',0,y,z,26,3.8,1.75,(1,'614438'),.72)
    loopguard(18,1,65)
    side('Lower shell',[(-60,43),(-61,52),(-45,56),(139,56),(145,34),(138,29),(57,29),(47,34),(-29,34),(-40,42)],36,pine,2.8,seg=3)
    hull('Slide seam',[(-54,35,49,57,2),(147,35,49,57,2)],dark,.9)
    start=len(parts)
    hull('Shouldered cowl',[(-55,32,54,76,4),(-49,39,53,84,7),(100,39,53,84,7),(142,37,53,81,6),(148,32,54,78,4)],iron,1.15,3)
    hull('Burnished spine',[(-49,18,82,85,1),(110,18,82,85,1),(139,16,79,82,1)],charcoal,.5)
    moving_from(start)
    for s in [-1,1]:
        first=len(parts)
        for start,n in [(-47,8),(84,6)]:
            for i in range(n):
                y=start+i*4.5
                side('Flute',[(y,56),(y+2.4,56),(y+6.4,76),(y+4,76)],1.1,base,.32,19.6*s)
                tick(20.2*s,y+.25,56.4,18.8,tin,.36,3.75)
        side('Inlaid label',[(-6,62),(1,58),(64,58),(78,71),(73,74),(4,74)],.8,base,.25,s*19.52)
        moving_from(first)
        for i in range(4):
            side('Scallop',[(98+i*10,33),(104+i*10,33),(107+i*10,38),(100+i*10,38)],.9,dark,.28,18.15*s)
        box('Lower guide',s*18.4,110,42,1.8,58,3,iron,.65)
        box('Safety panel',s*19.1,-15,45,5,39,9,base,1.9)
        for j in range(6):
            box('Hatching',s*21.7,-28+j*3.35,45,1,1.55,7,tin,.4)
        disc('Indicator',(1,0,0),s*18.5,11,46,2,1.8,red,.32)
        bolt(s*18.3,51,39,3)
        first=len(parts)
        for i in range(3):
            tick(s*19.7,116+i*5,60,15,ochre if i<2 else charcoal,2,3.8)
        moving_from(first)
    start=len(parts)
    emblem(-20,10,66,.87,ochre);stamp(-20.02,20,66,'041-97',1.42,tin)
    end('Tail plate',[(-11,57),(-11,73),(-8,77),(8,77),(11,73),(11,57)],-56,-54,charcoal,.65)
    for i in range(5):
        box('Tail hatch',0,-56.2,59+i*3,18,1,1.75,base,.38)
    box('Rear amber stripe',0,-56.6,74,11,.7,1.5,ochre,.23)
    shield(-39,85,10,7,base)
    box('Fore bead',0,127,84,5,11,6,base,.6)
    box('Colour tip',0,121,86,2.8,1,3,ochre,.32)
    hull('Satin strip',[(7,14,84,85.7, .65),(18,18,84,86.4,.8),(52,18,84,86.4,.8),(58,14,84,85.7,.65)],base,.38)
    for x in (-7.3,7.3):
        box('Panel trim',x,35,86.4,.77,32,.56,tin,.16)
    for j in range(5):
        box('Panel hatching',0,19+j*4,86.4,10,1.8,.66,charcoal,.24)
    moving_from(start)
    long(145,156,67,10,charcoal,.9)
    long(155,156.6,67,8.4,dark,.45)
    long(141,147,43,7.8,base,.9)
    start=len(parts)
    for i in range(4):
        box('Stamped top',0,-17+i*5,85,15,3,1.25,base,.4)
    for i in range(2):
        box('Spine marking',0,74+5*i,85,16.6,2.1,.58,ochre,.22)
    moving_from(start)
    box('Rank pad',0,-61.25,47,17,1.2,5.5,charcoal,.45)
    for x in [-4.5,0,4.5]:
        box('Rescue bars',x,-61.9,47,2.6,.6,3.5,ivory,.17)
    return (0,49,-11),(0,156,67),(0,-39,95)

def uzi():
    handle(-26,24,slate,iron)
    loopguard(16,-4,76)
    start=len(parts)
    hull('Box heel',[(-31,33,-126,-55,3),(8,33,-126,-55,3)],base,1.4)
    box('Heel pad',0,-11,-126,37,44,9,charcoal,1.25)
    box('Brass cuff',0,-11,-119,34,40,4,brass,.75)
    for s in [-1,1]:
        for y in (-23,-4):
            box('Stamp rib',s*16.7,y,-93,1.6,5,54,iron,.72)
    moving_from(start)
    hull('Frame',[(-107,49,34,96,5),(-102,58,30,101,5),(191,58,30,101,5),(203,54,39,96,6)],base,1.5,3)
    hull('Upper hood',[(-96,56,83,100,3),(-86,61,84,107,6),(181,61,84,107,6),(196,54,84,99,4)],iron,1.4)
    box('Cap groove',0,41,107,28,214,2.2,dark,1)
    box('Cap inset',0,41,107.7,18,196,2,base,.8)
    for i in range(21):
        box('Spine serration',0,-47+i*8.25,108.7,8.5,3,1.35,iron,.48)
    hull('Offset handle',[(8,26,107,116,2),(14,35,107,119,3),(37,35,107,119,3),(42,26,107,116,2)],base,1.3)
    for k in range(5):box('Scored back',0,16+k*4,119,28,1.65,1.1,tin,.38)
    for s in (-1,1):
        x=s*29
        box('Seam',x,8,81,1.55,206,2,dark,.48)
        side('Reinforcing swage',[(-94,42),(-94,57),(-89,62),(-9,62),(-3,55),(-3,41)],3,iron,1,x)
        box('Far lip',s*30.4,-51,51,1,72,8,base,.45)
        box('Lower track',s*29.5,0,35,2.5,178,4,tin,.75)
        box('Lug',s*31,36,56,4,67,23,charcoal,1.75)
        for i in range(9):box('Vent stamp',s*33,18+i*5.5,55,1.9,3,14,base,.55)
        bolt(s*30,-87,72,4.6)
        bolt(s*30,-11,72,3.3)
        bolt(s*30,81,54,6.4)
        bolt(s*33,9,58,3.1)
        for i in range(2):tick(s*30.7,-77+i*7,88,11,ochre,4,3)
    stamp(-29.28,-70,71,'120-7',1.44,tin)
    emblem(-29.25,-23,72,.9,ochre)
    hull('Oiled forest grip',[(95,55,25,77,6),(100,64,17,78,8),(188,64,17,78,8),(200,56,23,78,8)],walnut,2.2,3)
    for y in [108+8.8*i for i in range(10)]:
        hull('Hand worn ribs',[(y,69,13,74,10),(y+4.8,69,13,74,10)],earth,1.5)
    for s in (-1,1):
        bolt(s*32.4,102,43,3);bolt(s*32.4,194,43,3)
    # Curved silhouette at the rear, capped with a rescue-orange chevron.
    hull('Rear spine',[(-132,47,41,91,5),(-104,54,39,95,5)],charcoal,2.4)
    for s in (-1,1):
        side('Side fold',[(-129,34),(-101,29),(-77,19),(-33,17),(-31,27),(-79,31),(-116,59)],8,iron,2,s*18)
        disc('Round end',(1,0,0),24*s,-119,60,15,7,base,.85)
        bolt(s*28,-119,60,7)
    for j in range(4):box('Back ribs',0,-132,53+6*j,36,3,3,base,.85)
    end('Chev',[(-13,84),(0,77),(13,84),(13,87),(0,80),(-13,87)],-133,-132,ochre)
    for y in [-68,162]:
        shield(y,108,19,18,iron)
        for s in (-1,1):
            bolt(s*21.5,y,119,3)
        box('Crowned pin',0,y,114,4,6,12,charcoal,.55)
    long(194,220,70,23,iron,1.9)
    long(211,228,70,20,charcoal,.8)
    long(227,282,70,12.5,iron,.9)
    for y in (232,240,269):
        long(y,y+4,70,14,base,.6)
    long(280,286,70,12.9,charcoal,.75)
    long(285,286.3,70,10.8,dark,.45)
    for x in [-17,17]:
        bolt(x,-131.85,64,2.54,(0,-1,0),iron)
    for y in [-11,-5]:
        box('Spine marking',0,y,109.8,20,2,.6,ochre,.18)
    return (0,152,42),(0,286,70),(0,-69,129)

def mp5():
    handle(-29,22,rubber)
    loopguard(18,-2,76,charcoal)
    side('Pistol shroud',[(-74,31),(-79,49),(-32,67),(107,57),(109,30),(59,24),(43,30),(-5,30),(-21,21),(-41,33)],42,blue,3,seg=3)
    hull('Pressing',[(-117,41,36,81,4),(-99,51,35,86,6),(147,51,35,86,6),(162,46,43,82,6)],base,1.9)
    long(-114,160,81,22,iron,1.4,28)
    long(-115,-97,81,23.4,charcoal,1.4)
    long(111,317,92,13,base,1.2)
    for s in (-1,1):
        x=s*25.5
        side('Strake',[(-94,57),(-89,65),(132,65),(134,58)],3.9,iron,1,x)
        box('Pressed edge',x,11,43,2.4,187,4.4,iron,.78)
        side('Shoulder detail',[(-92,75),(-75,70),(51,70),(59,79),(-70,79)],2,base,.65,22*s)
        box('Rounded inset',x,71,51,2,45,8,charcoal,.9)
        disc('Thumb coin',(1,0,0),x,-26,47,11.5,5,base,.84)
        side('Lever',[(-29,50),(-22,42),(9,30),(12,35),(-19,52)],5,iron,1,28*s)
        bolt(31*s,-26,47,4)
        for i in range(3):
            disc('Paint',(1,0,0),26*s,-42+i*9,59,2.1,2,red if i==0 else ivory,.38,12)
        bolt(x,138,53,5)
        bolt(x,-81,50,3.8)
    stamp(-25.7,9,51,'257-62',1.28,tin)
    emblem(-26.9,105,50,.96,ochre)
    # Swept lower arc and panel embossing.
    start=len(parts)
    side('Swept insert',[(77,38),(128,38),(139,-32),(155,-88),(178,-135),(145,-153),(120,-111),(97,-43)],30,iron,1.9)
    side('Lower border',[(140,-148),(177,-130),(184,-140),(146,-160)],34,charcoal,1.6)
    for s in (-1,1):
        side('Arc inlay',[(93,16),(113,16),(126,-40),(145,-96),(164,-131),(154,-137),(131,-104),(110,-46)],2,base,.75,s*15)
        for j in range(4): disc('Spot',(1,0,0),s*16.25,108+j*6+j*j*3,-10-31*j,2.5,1.25,charcoal,.4,10)
        side('Copper swipe',[(144,-138),(172,-124),(169,-118),(141,-132)],1.3,brass,.4,s*15.25)
    moving_from(start)
    # Soft raised enamel border follows the upper curve in first person.
    for s in (-1,1):
        for j in range(2):
            box('Enamel dash',s*5.4,-10+j*6.2,102.25,6.9,2.7,1.34,brass,.45)
    hull('Tail collar',[(-161,56,26,92,9),(-148,59,23,99,12),(-106,54,28,100,8)],charcoal,2.7,3)
    hull('Tail',[(-233,46,2,75,9),(-195,49,12,83,11),(-148,54,29,92,8)],blue,2.1)
    strap(-200,46,51,71,12,ash)
    for s in (-1,1):
        bolt(30*s,-131,52,6)
        side('Tail seam',[(-180,32),(-159,45),(-149,45),(-160,36)],1.5,base,.5,s*25)
    box('Tail finish',0,-235,38,46,9,73,rubber,3)
    for i in range(8):box('Tail grip',0,-240,12+7*i,38,2,3,slate,.7)
    hull('Tapered cradle',[(145,50,30,76,8),(161,60,21,77,10),(259,60,24,78,12),(299,52,32,79,10),(314,50,37,77,8)],blue,2.4,3)
    for s in (-1,1):
        side('Rubber pad',[(163,32),(167,63),(255,66),(262,53),(251,32)],2,slate,1,s*30.3)
        for k in range(11):
            tick(31.45*s,168+7.4*k,38,19,dark,3.9,5)
        for j in range(6):
            box('Cooling line',s*11.9,185+18*j,94,1.4,13,6,dark,.65)
        for j in range(3):tick(30.25*s,160+8*j,67,7,ochre,4,1)
        bolt(s*27,296,56,5)
    disc('Raised button',(1,0,0),-21,169,92,6,27,tin,.55)
    side('Index',[(143,89),(158,81),(174,84),(175,101),(158,101)],14,rubber,2,-35)
    long(300,340,57,18,iron,1.2)
    long(332,406,57,11.2,base,1.2)
    long(373,416,57,16.8,iron,.9)
    for k in range(3):
        long(384+10*k,389+10*k,57,17.8,charcoal,.65)
    long(415,416.5,57,13.7,dark,.65)
    box('Fore post',0,316,83,20,17,42,iron,2)
    arch('Half moon',0,316,104,14,4,13,iron)
    for x in [-16,16]:box('Post ear',x,316,98,4.2,12,12,iron,.78)
    box('Inlay',0,315,106,3.3,6,17,base,.45)
    box('Glimmer',0,311,111,3,2,4,ochre,.36)
    box('Bridge pad',0,-67,101,33,52,10,base,1.45)
    disc('Coin',(0,0,1),0,-70,110,17,12,iron,1.33)
    disc('Dial',(0,0,1),0,-70,117,14,5,charcoal,1.25)
    for i in range(16):
        t=i*pi/8
        disc('Coin rib',(0,0,1),16.6*cos(t),-70+16.6*sin(t),110,1.7,9,tin,.32,8)
    box('Stripe',0,-81,119.7,3,6,1,ivory,.27)
    disc('Setting ring',(0,0,1),0,-70,119.7,9,1.8,iron,.68)
    bolt(0,-70,120.6,4.4,(0,0,1),base)
    for i in range(9):
        a=i*pi/8+.32
        disc('Index paint',(0,0,1),11.8*cos(a),-70+11.8*sin(a),119.7,.81,.4,ivory,0,8)
    for y in (-126,-133):
        box('Shoulder marking',0,y,99.24,26,4,.62,ochre,.23)
    box('Tape code',0,-199,83.58,22,12,1.9,soot,.68)
    for x in (-8,-6,-3,1,3,6):
        box('Tape bars',x,-199,84.61,1.2,8,.36,ivory,.11)
    for x in (-13,13): bolt(x,-241.23,32,3.5,(0,-1,0),base)
    return (0,227,47),(0,416,57),(0,-69,124)

def ember():
    # Glacial arc pistol. Ceramic outriggers frame the luminous glass spine.
    shell=(1,'bab9a7'); cold=(0,'506677'); flare=(2,'db692f')
    handle(-28,24,rubber,base)
    loopguard(17,-3,79,charcoal)
    hull('Lower shell',[(-65,39,39,56,6),(-46,47,28,61,7),(100,49,27,57,7),(147,42,20,54,7),(175,36,33,54,6)],cold,1.65)
    hull('Shock gasket',[(-62,36,50,70,4),(165,40,48,74,6)],dark,1.25)
    hull('Star iron',[(-74,47,47,85,9),(-59,53,52,95,9),(-7,55,53,95,9),
        (16,47,57,89,6),(90,47,57,89,6),(120,52,54,98,8),(162,52,47,95,8),(181,41,43,83,8)],charcoal,1.95)
    hull('Lumen window',[(11,43,75,88,5),(117,43,75,88,5)],cyan,.85)
    hull('Glass spine',[(0,24,86,95,3),(96,24,86,95,3),(118,22,86,91,2)],cold,1.1)
    box('Inked reveal',0,51,95,10,76,1.6,dark,.68)
    for i in range(9):
        box('Status diode',0,22+7*i,95.9,6,4,.58,cyan if i<6 else slate,.23)
    for s in [-1,1]:
        x=s*26
        side('Ivory ear',[(-75,81),(-66,91),(-49,99),(-13,99),(9,89),(-9,62),(-24,54),(-62,54),(-73,61)],8.6,shell,2.05,x,3)
        side('Ivory lip',[(81,58),(100,84),(127,99),(157,96),(179,83),(168,55),(140,46),(105,47)],8,shell,1.98,x,3)
        side('Divider',[(-17,54),(-9,48),(95,46),(99,52),(87,59),(18,59),(5,69),(-7,67)],8,iron,1.15,s*23)
        side('Groove',[(0,71),(15,62),(91,62),(100,76),(96,86),(20,85)],3,base,.92,x*.90)
        side('Blue well',[(10,72),(17,66),(85,66),(91,72),(96,80),(19,80)],1.2,cyan,.44,s*25)
        for i in range(7):
            y=16+10*i
            side('Arc rib',[(y,63),(y+6,63),(y+18,88),(y+11,88)],6,iron,1.05,s*26)
        for i in range(4):
            y=-66+6*i
            side('Recess',[(y,66),(y+3,66),(y+10,84),(y+7,84)],1.35,base,.44,s*30.3)
        for i in range(3):
            tick(s*30.42,105+i*6,58,25,flare if i==0 else dark,4,12)
        side('Lower edge',[(86,30),(94,23),(148,19),(158,30),(151,38),(100,38)],4,rubber,1.15,s*22)
        for j in range(5):
            box('Arc rib',s*24.1,104+j*9,30,1.5,5.2,11,iron,.57)
        bolt(30*s,-29,74,7,(1,0,0),base)
        bolt(30*s,145,64,5,(1,0,0),base)
        bolt(24*s,-17,40,4.5)
        # Side vanes frame the upper spine.
        side('Bridge vanes',[(-54,88),(-47,104),(-8,104),(11,93),(12,88)],10,cold,1.9,s*16.8)
        box('Wing lamp',s*16.8,-50.2,99,5.1,4.4,3.4,cyan,.75)
        side('Hip strip',[(-27,-43),(-19,-50),(-6,-50),(-2,-44),(-4,-41)],3,flare,.55,s*18)
    stamp(-27.27,9,53,'88-02',1.2,ivory)
    emblem(-30.35,144,82,1.16,dark)
    # Recessed rear display with an amber reserve dot and a blue chevron.
    start=len(parts)
    hull('Display surround',[(-75,36,64,88,6),(-37,36,64,88,6)],base,1.3)
    end('Hood',[(-22,82),(-15,95),(15,95),(22,82),(22,60),(15,54),(-15,54),(-22,60)],-78,-60,cold,1.95)
    end('Screen seat',[(-18,81),(-11,91),(11,91),(18,81),(18,63),(12,59),(-12,59),(-18,63)],-79,-76,base,.77)
    end('Dark glass',[(-15,80),(-10,87),(10,87),(15,80),(15,66),(10,63),(-10,63),(-15,66)],-79.7,-78,(0,'161e25'),.62)
    for j in range(3):
        z=69+5*j
        end('Signal',[(-10,z),(0,z-3.2),(10,z),(10,z+2.35),(0,z-.85),(-10,z+2.35)],-80,-79.5,cyan if j!=0 else cold,.16)
    box('Glint',0,-80,84,9,.75,2,(0,'eb863e'),.26)
    for j in range(5):
        box('Shrug',0,-44+j*7,95,22,4.6,4,iron,.86)
    for sign in (-1,1):
        box('Gloss edge',sign*16.65,-79.45,73,1.35,1,10,iron,.4)
    moving_from(start)
    hull('Nose mask',[(165,35,37,85,7),(182,37,40,84,6),(186,34,46,79,7)],base,1.42)
    long(177,190,65,14.8,iron,1.55)
    long(189,191,65,12,dark,.7)
    long(190.6,191.7,65,6.7,cyan,.4)
    return (0,49,-11),(0,192,65),(0,-52,106)


def p90():
    # Rounded resin chassis with two negative-space crescents and amber spine.
    rear=[(-225,-19),(-228,8),(-224,48),(-212,68),(-174,73),(-40,70),(-12,48),(-21,34),(-79,29),(-106,13),(-114,-19),(-105,-32),(-65,-76),(-97,-76),(-158,-37),(-192,-35),(-209,-42)]
    side('Sculpted heel',rear,59,olive,6.4,seg=4)
    side('Rubber end',[(-230,-39),(-242,-29),(-242,53),(-235,71),(-213,70),(-222,49),(-222,-15),(-211,-32)],62,rubber,4.2,seg=3)
    for i in range(9):box('Soft fin',0,-242,51-i*9,46,3,4.4,slate,1)
    side('Annular bridge',[(-85,-75),(-47,-82),(9,-80),(92,-68),(154,-48),(191,-18),(203,19),(205,63),(158,65),(162,23),(158,-11),(136,-32),(102,-46),(7,-62),(-62,-60),(-100,-33)],39,olive,5.8,seg=4)
    side('Palm ridge',[(-46,-66),(-29,-11),(-21,30),(-54,33),(-42,62),(45,54),(26,32),(14,18),(6,-31),(14,-69)],42,pine,6.9,seg=4)
    side('Centre bow',[(29,32),(50,34),(76,25),(91,-8),(123,-36),(129,-43),(111,-50),(83,-31),(65,-1),(53,9),(31,14)],30,olive,4,seg=3)
    side('Tab',[(21,25),(38,22),(35,9),(36,1),(46,-8),(44,-12),(31,-7),(24,6)],13,iron,1.5)
    side('Nose',[(-77,44),(-42,69),(201,67),(227,47),(224,26),(213,17),(174,14),(109,23),(76,27),(21,31),(-49,31)],56,olive,4.25,seg=3)
    # A forward hand fitting with a broad undercut.
    hull('Front palm',[(117,40,-35,27,9),(134,48,-43,30,10),(153,51,-35,35,10),(181,48,-18,34,11),(186,42,12,28,6)],pine,2.45,3)
    for s in (-1,1):
        side('Inset comb',[(-217,-17),(-218,40),(-210,54),(-78,54),(-107,29),(-132,7),(-148,-18)],1.9,pine,1,s*29.7)
        side('Moulding',[(-206,-4),(-205,42),(-197,46),(-118,46),(-166,4)],1.3,olive,.58,s*30.7)
        side('Rear stride',[(-225,51),(-192,57),(-37,57),(-30,67),(-210,64)],1.5,sage,.7,s*29.55)
        for k in range(5):tick(31.55*s,-197+8*k,10,23,pine,3.7,9)
        bolt(31*s,-207,22,6.5)
        bolt(31*s,-129,32,4.6)
        bolt(28*s,33,45,5.8)
        bolt(28*s,183,33,6)
        for j in range(4):
            tick(28.36*s,92+12*j,36,17,pine,8,6)
        tick(28.52*s,155,31,25,ochre,9,9)
        tick(28.52*s,169,34,22,ivory,3,9)
        for k in range(5):
            side('Palm fluting',[(135,-26+k*8),(149,-23+k*8),(155,-20+k*8),(136,-22+k*8)],1.45,slate,.44,s*24)
        bolt(s*19.5,-63,-69,4)
        bolt(s*19.5,92,-57,4)
    emblem(-31.51,-144,36,1.16,ochre);stamp(-28.45,44,48,'90-017',1.45)
    hull('Long reveal',[(-205,44,66,77,4),(-179,53,65,79,4),(162,51,65,79,4),(202,39,65,76,4)],base,1)
    start=len(parts)
    hull('Amber strip',[(-186,39,73,81,3),(-176,45,71,90,6),(69,45,71,90,6),(98,42,72,85,6)],copper,1.35)
    for i in range(25):
        y=-166+i*9.45
        long(y,y+4.5,88,3.6,brass,.46,8,-10)
        long(y+1.2,y+5.7,88,3.6,brass,.46,8,10)
        for s in (-1,1):
            tick(22.64*s,y,77,6,brass,4,1)
    for x in [-18,0,18]:box('Spline',x,-49,90,3,247,3.7,base,.83)
    for y in (-178,-86,52):hull('Binding',[(y-3,47.5,73,94,5),(y+3,47.5,73,94,5)],iron,.85)
    moving_from(start)
    # A swept see-through bridge. Fiducials sit outside the central sightline.
    for s in (-1,1):
        side('Bridge tail',[(-3,70),(13,70),(50,119),(30,119)],7,base,1.45,s*26)
        side('Bridge fore',[(119,117),(146,117),(197,73),(172,71)],7,iron,1.55,s*25)
        for i in range(2):
            tick(29.6*s,18+i*5,94,13,ochre,3,9)
        bolt(29*s,153,97,4)
        side('Bridge edge',[(22,117),(143,117),(154,104),(19,104)],5,iron,1.5,s*26.5)
    hull('Canopy',[(19,54,109,119,4),(33,59,109,122,4),(144,56,109,122,4),(154,47,109,119,4)],base,1.45)
    for i in range(11):
        box('Crown flute',0,37+9.6*i,122,43,5.2,4.9,iron,1.12)
    shield(36,124,18,8,iron)
    long(210,260,43,16,iron,1.45)
    for y in (228,240,251):long(y,y+6,43,18,base,.8)
    long(259,260.8,43,13,dark,.45)
    box('Tail cap',0,-231,71,40,10,2.2,slate,.8)
    for x in [-14,14]:
        bolt(x,-231,72.3,2.52,(0,0,1),iron)
    for y in (-202,-197):
        box('Tail stripe',0,y,77.15,20,2.5,.9,ochre,.29)
    for i in range(2):
        box('Scale mark',0,21,114+i*2.9,18-7*i,2,1,ochre,.3)
    return (0,148,5),(0,261,43),(0,35,136)

def empty(name,p=(0,0,0),parent=None):
    o=bpy.data.objects.new(name,None);library.objects.link(o)
    o.empty_display_type='PLAIN_AXES';o.empty_display_size=.012
    o.location=V(p)*S;o.parent=parent
    return o

def shade_crevices(mesh,pigments):
    # Short-range occlusion baked per island, never projected onto the other
    # animated mesh. No AO maps or extra shading work needed at runtime.
    tree=BVHTree.FromPolygons([v.co for v in mesh.vertices],[p.vertices for p in mesh.polygons])
    directions=[V((cos(a)*r,sin(a)*r,z)) for z,r,n in ((.88,.475,4),(.46,.888,8))
                for a in [2*pi*(j+.21)/n for j in range(n)]]
    shades=[]
    for v in mesh.vertices:
        normal=v.normal
        origin=v.co+normal*.00016
        orient=normal.to_track_quat('Z','Y')
        shadow=0.
        for d in directions:
            dist=tree.ray_cast(origin,orient@d,.009)[3]
            if dist is not None:shadow+=1-dist/.009
        shades.append(1.-shadow*.47/len(directions))
    idx=np.array([l.vertex_index for l in mesh.loops])
    pigments[:,:3]*=np.asarray(shades)[idx,None]

def merge(id,subset):
    # Bake edge burnish into glTF vertex colours. One primitive per finish,
    # including painted type and the fine crest.
    bpy.context.view_layer.update()
    graph=bpy.context.evaluated_depsgraph_get()
    points=[];faces=[];mat_ids=[];pigments=[];uvs=[]
    for obj,c in subset:
        ev=obj.evaluated_get(graph)
        m=ev.to_mesh()
        offset=len(points)
        pts=[v.co.copy() for v in m.vertices]
        points+=pts
        col=linear(c)
        for f in m.polygons:
            faces.append([offset+i for i in f.vertices]);mat_ids.append(c[0])
            axis=max(range(3),key=lambda n:abs(f.normal[n]))
            for k in f.vertices:
                p=pts[k]
                uv=[p[i]*4.5 for i in range(3) if i!=axis]
                uvs.append(uv)
                # Worn high edges and accumulated dirt on low planes.
                weight=.96+.08*f.normal.z
                wear=0
                if f.material_index:
                    wear=.55+.19*sin(p.y*294+p.z*164)+.22*cos(p.y*429+p.x*244+p.z*351)
                    weight+=(.34 if c[0]==0 else .14)*wear
                # Break up dark painted edges with a small amount of bare alloy.
                polished=.044*wear**2 if c[0]==0 else 0
                pigments.append([*np.clip(col*weight+polished,0,1),1])
        ev.to_mesh_clear()
    mesh=bpy.data.meshes.new(id+' • combined')
    mesh.from_pydata(points,[],faces);mesh.update()
    for material in mats:mesh.materials.append(material)
    mesh.polygons.foreach_set('material_index',mat_ids)
    uv=mesh.uv_layers.new(name='Weathering')
    uv.data.foreach_set('uv',np.asarray(uvs,dtype=np.float32).ravel())
    vcol=mesh.color_attributes.new('Surface','BYTE_COLOR','CORNER')
    pigments=np.asarray(pigments,dtype=np.float32)
    shade_crevices(mesh,pigments)
    vcol.data.foreach_set('color',pigments.ravel())
    mesh.polygons.foreach_set('use_smooth', [True]*len(faces))
    mesh.set_sharp_from_angle(angle=radians(52))
    combined=bpy.data.objects.new(id,mesh);library.objects.link(combined)
    combined.parent=root
    mod=combined.modifiers.new('Face-weighted shading','WEIGHTED_NORMAL')
    mod.keep_sharp=True;mod.weight=45
    mesh.calc_loop_triangles()
    print('ART',id,len(subset),'parts',len(mesh.loop_triangles),'triangles',flush=True)
    return combined

def export(id,combined,anchors):
    bpy.ops.object.select_all(action='DESELECT')
    for item in (root,*combined,*anchors):item.select_set(True)
    bpy.context.view_layer.objects.active=root
    bpy.ops.export_scene.gltf(filepath=str(MODELS/(id+'.glb')),export_format='GLB',
        export_apply=True,export_vertex_color='ACTIVE',export_texcoords=True,
        export_animations=False,export_yup=True,use_selection=True,
        export_copyright='zombieForest • original prop artwork')

    # Check the packed runtime file itself so accidental exporter changes fail
    # on the build machine instead of leaving hand nodes missing in the game.
    buf=(MODELS/(id+'.glb')).read_bytes()
    assert buf[:4]==b'glTF' and int.from_bytes(buf[8:12],'little')==len(buf)
    data=json.loads(buf[20:20+int.from_bytes(buf[12:16],'little')])
    nodes={nd['name']:nd for nd in data['nodes']}
    assert {'Grip_R','Grip_L','Aim','Tip'} <= {data['nodes'][i]['name'] for i in nodes[id]['children']}
    assert nodes['Grip_R'].get('translation',[0,0,0])==[0,0,0]
    assert 'Motion' in nodes and 'mesh' in nodes['Motion']
    assert not {'translation','scale','rotation','matrix'}.intersection(nodes['Motion'])
    prims=[p for m in data['meshes'] for p in m['primitives']]
    assert 2<=len(prims)<=6 and len(data['meshes'])==2
    assert all({'NORMAL','POSITION','TEXCOORD_0','COLOR_0'} <= set(p['attributes']) for p in prims)
    assert sum(data['accessors'][p['indices']]['count'] for p in prims)<35000*3
    assert len(data['images'])==3 and all('bufferView' in img for img in data['images'])
    if id=='ember':
        assert any(max(m.get('emissiveFactor',[0]))>.1 for m in data['materials'])

def preview(id,combined,path):
    paths=path.resolve()
    paths.mkdir(parents=True,exist_ok=True)
    cam=bpy.data.cameras.new('Quality check');cam.clip_start=.005
    camera=bpy.data.objects.new('Camera',cam);scene.collection.objects.link(camera)
    scene.camera=camera
    def aim(obj,p,to):
        obj.location=p;obj.rotation_euler=(V(to)-V(p)).to_track_quat('-Z','Y').to_euler()
    lamps=[]
    for n,(xyz,colour,power,size) in enumerate([
        ((-.46,-.5,.72),(1,.91,.82),9,.62),((.3,.32,.47),(.69,.8,1),9,.36),
        ((-.35,.55,.15),(.89,.88,.75),3,.26),((.14,-.36,-.04),(.75,.86,1),1.5,.3)]):
        d=bpy.data.lights.new('Key','AREA');d.energy=power;d.shape='DISK';d.size=size;d.color=colour
        light=bpy.data.objects.new('Lamp',d)
        scene.collection.objects.link(light);aim(light,xyz,(0,0,.04));lamps.append(light)
    scene.render.engine='CYCLES';scene.cycles.samples=6;scene.cycles.use_denoising=True
    scene.cycles.max_bounces=3
    scene.render.resolution_percentage=100
    scene.render.resolution_x=1120;scene.render.resolution_y=710
    scene.render.film_transparent=True
    scene.view_settings.view_transform='AgX'
    min_y=min(v.co.y for obj in combined for v in obj.data.vertices)
    max_y=max(v.co.y for obj in combined for v in obj.data.vertices)
    ymid=(min_y+max_y)/2
    for tag,xyz,at in [('left',(-.75,ymid-.44,.29 if id!='uzi' else .25),(0,ymid,.01 if id!='uzi' else -.008)),('back',(-.16,-.38,.16),(0,.025,.058))]:
        if tag=='left':cam.type='ORTHO';cam.ortho_scale=max(.47,(max_y-min_y)*1.18)
        else:cam.type='PERSP';cam.lens=34
        aim(camera,xyz,at)
        scene.render.filepath=str(paths/(id+'-'+tag+'.png'))
        bpy.ops.render.render(write_still=True)
    for o in lamps+[camera]:bpy.data.objects.remove(o,do_unlink=True)

MODELS.mkdir(parents=True,exist_ok=True);LIB.mkdir(parents=True,exist_ok=True)
collections=[]
for id,design in [('pistol',pistol),('uzi',uzi),('mp5',mp5),('p90',p90),('ember',ember)]:
    if opt.only and id!=opt.only:continue
    parts=[];moving=set()
    library=bpy.data.collections.new(id.upper()+' • studio')
    scene.collection.children.link(library)
    root=empty(id)
    left,tip,aim=design()
    anchors=[empty(name,p,root) for name,p in [('Grip_R',(0,0,0)),('Grip_L',left),('Tip',tip),('Aim',aim)]]
    combined=[merge(id+' • silhouette',[(o,c) for o,c in parts if o not in moving]),
              merge('Motion',[(o,c) for o,c in parts if o in moving])]
    for o,c in parts:o.hide_render=True
    if not opt.draft and not opt.only:export(id,combined,anchors)
    if opt.preview:preview(id,combined,opt.preview)
    for obj in combined:bpy.data.objects.remove(obj,do_unlink=True)
    control=empty(id+'_Motion',parent=root)
    for obj in moving:obj.parent=control
    for o,c in parts:o.hide_render=False
    for a in anchors:a.name=id+'_'+a.name
    library.hide_render=True
    collections.append((library,root))
for i,(library,root) in enumerate(collections):
    root.location.x=(i-2)*.28
    library.hide_render=False
bpy.ops.object.select_all(action='DESELECT')
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        v=area.spaces.active
        v.shading.color_type='VERTEX'
        v.overlay.show_extras=False
        v.region_3d.view_distance=1.45
        v.clip_start=.001
if not opt.draft and not opt.only:
    bpy.ops.wm.save_as_mainfile(filepath=str(LIB/'compact.blend'),compress=True)
