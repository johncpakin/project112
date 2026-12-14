"""Original zombieForest game art. Run from the project root with Blender in background mode.
Only the exterior shells and the game's four visual locators are authored here.
Use -- --proof /tmp/blackwood to render individual close and overview images.
"""
from pathlib import Path
from math import sin, cos, pi
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
import bpy
import bmesh
import numpy as np
import random
import sys
import json
import struct

BASE = Path(__file__).resolve().parents[2]
SRC = BASE / 'assets/blackwood'
DEST = BASE / 'public/models/blackwood'
SRC.mkdir(parents=True, exist_ok=True)
DEST.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
scene = bpy.context.scene
args = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
s = .001                         # sculpting grid to scene scale
rng = random.Random(1801)
nr = np.random.default_rng(42)
xaxis, yaxis, zaxis = Vector((1,0,0)),Vector((0,1,0)),Vector((0,0,1))

# Tileable procedural pigments. Combine fine wear, long brushed grain and cloudy
# variation at several scales. Each exported pack contains its own packed maps.
def tile(nx,ny,xx,yy):
    v=nr.random((ny,nx),dtype=np.float32)-.5
    x,y=xx*nx,yy*ny
    u,w=x%1,y%1
    u=u*u*(3-2*u)
    w=w*w*(3-2*w)
    a,b=np.floor(x).astype(int)%nx,np.floor(y).astype(int)%ny
    return (v[b,a]*(1-u)+v[b,(a+1)%nx]*u)*(1-w)+(v[(b+1)%ny,a]*(1-u)+v[(b+1)%ny,(a+1)%nx]*u)*w


def image(name, pixels, data=False):
    h,w=pixels.shape[:2]
    img=bpy.data.images.new('BLK • '+name,width=w,height=h,alpha=False,is_data=data)
    rgba=np.ones((h,w,4),dtype=np.float32)
    rgba[:,:,:3]=np.clip(pixels,0,1)
    img.pixels.foreach_set(rgba.ravel())
    img.update()
    img.pack()
    return img


def texture(kind,n):
    y,x=np.mgrid[:n,:n].astype(np.float32)/n
    noise=lambda a,b: tile(a,b,x,y)
    dust=nr.random((n,n),dtype=np.float32)-.5
    cloud=noise(4,5)*.28+noise(9,8)*.18+noise(27,24)*.14+noise(65,58)*.12
    pits=nr.random((n,n),dtype=np.float32)>.998
    if kind=='walnut':
        # Slightly meandering fibres, with finite pores and irregular sap lines.
        # A small hue drift keeps the long edges from looking striped.
        wave=y+.056*noise(3,4)+.018*noise(7,11)+.003*noise(19,25)
        coarse=tile(5,16,x,wave)
        fine=tile(19,292,x,wave)
        curl=tile(8,46,x,wave)
        veins=(.5+.5*np.cos(2*pi*43*wave+11*coarse+3*curl))**5
        pores=np.maximum(0,tile(81,411,x,wave)-.22)*.66
        value=np.clip(.75+cloud*.42+coarse*.17+fine*.20+curl*.14-.088*veins-pores+dust*.082,.18,1)
        rgb=np.stack([value+coarse*.035,value**1.09,value**1.18],axis=2)
        r=.525-cloud*.42+fine*.16+.042*veins+pores*.7+dust*.12
    elif kind=='cloth':
        herring=np.cos(x*2*pi*92+np.sin(y*2*pi*13)*4)*np.cos(y*2*pi*156)
        value=.74+cloud*.8+dust*.25+herring*.06+noise(128,240)*.12
        rgb=np.stack([value]*3,axis=2)
        r=.74-cloud*.4+dust*.15+herring*.09
    else:
        score=np.zeros((n,n),dtype=np.float32)
        for _ in range(930):
            X,Y=nr.integers(n,size=2)
            angle=nr.random()*pi if _%4 else nr.random()*.08
            t=np.arange(nr.exponential(6)+2)
            i=(Y+t*np.sin(angle)).astype(int)%n
            j=(X+t*np.cos(angle)).astype(int)%n
            score[i,j]=np.maximum(score[i,j],nr.uniform(.09,.36)*np.sin(pi*(t+1)/(t.size+1)))
        stains=noise(16,17)*noise(7,11)
        raw=noise(7,320)
        value=.712+cloud*.56+stains*.16+raw*.12+dust*.10+score+pits*.15
        rgb=np.stack([value+stains*.22,value,value-stains*.19],axis=2)
        # Polished and matte patches pick up the moving forest lights differently.
        r=.427-cloud*.56-stains*.38+raw*.11+dust*.106-score*.38+noise(23,54)*.08
    return image(kind+' | pigment',rgb), image(kind+' | finish', np.stack([np.ones_like(r),r,np.ones_like(r)],axis=2), True)


maps={k:texture(k,n) for k,n in [('iron',768),('walnut',768),('cloth',384)]}


def material(name,texture_id,metal):
    mat=bpy.data.materials.new('Blackwood / '+name)
    if not mat.node_tree: mat.use_nodes=True
    mat.use_backface_culling=True
    nodes=mat.node_tree.nodes
    connect=mat.node_tree.links.new
    bs=nodes.get('Principled BSDF')
    bs.location=(60,230)
    bs.inputs['Metallic'].default_value=metal
    c=nodes.new('ShaderNodeVertexColor')
    c.layer_name='Paint'
    c.location=(-670,190)
    mix=nodes.new('ShaderNodeMixRGB')
    mix.blend_type='MULTIPLY'
    mix.inputs[0].default_value=1
    mix.location=(-250,280)
    tx=nodes.new('ShaderNodeTexImage')
    tx.image=maps[texture_id][0]
    tx.location=(-680,520)
    connect(tx.outputs['Color'],mix.inputs[1])
    connect(c.outputs['Color'],mix.inputs[2])
    connect(mix.outputs[0],bs.inputs['Base Color'])
    rm=nodes.new('ShaderNodeTexImage')
    rm.image=maps[texture_id][1]
    rm.location=(-690,-50)
    sep=nodes.new('ShaderNodeSeparateColor')
    sep.location=(-290,-40)
    connect(rm.outputs['Color'],sep.inputs[0])
    connect(sep.outputs['Green'],bs.inputs['Roughness'])
    return mat


materials=[material('Blued steel','iron',.69),material('Enamel','iron',.26),material('Walnut','walnut',.015),material('Canvas','cloth',.02)]
# RGB pigments in artist's palette. Pigment and bevel highlights bake into vertex colours.
def tint(index,rgb):
    return (index,Vector(tuple((int(rgb[i:i+2],16)/255)**2.2 for i in (0,2,4))))
iron=tint(0,'606b73')
blued=tint(0,'475462')
steel=tint(0,'899392')
pewter=tint(0,'818c8e')
deep=tint(0,'303943')
rim=tint(0,'b0bab8')
shadow=tint(1,'111619')
onyx=tint(1,'333941')
rubber=tint(3,'42474c')
brass=tint(0,'c28c4e')
gold=tint(1,'c59850')
cream=tint(1,'dbcdb1')
oxide=tint(1,'ae4d28')
red=tint(1,'f25638')
olive=tint(1,'6b705b')
moss=tint(1,'495346')
earth=tint(1,'988368')
leather=tint(3,'7c5033')
wrap=tint(3,'998560')
teak=tint(2,'b2754a')
nut=tint(2,'764c37')
oak=tint(2,'915f44')
glass=tint(0,'227983')
objects=[]
collection=None

# Art-space islands. Each moves around the same origin as its static shell.
# Keep the artist names in the .blend and combine by material only within islands.
motion_art={
    'ak': {'Ember | arc','Fluting','Boot','Ochre binding'},
    'm4a1': {'Ridge | lower fin','Embossed detail','Soft foot','Paint band'},
    'garand': {'Top inset','Inset highlight','Channel','Inset fillet','Inset engraving'},
    'sniper': {'Nightglass | fin','Fin foot','Scalloped grooves'},
}

# Profiles use a shared local coordinate space (+Y forward, Z up). The exported
# shell combines sub-objects by material, but the .blend keeps the named pieces.
def shell(name,verts,faces,paint,bevel=0,segments=2,rotation=None,pivot=None):
    mat,col=paint
    bm=bmesh.new()
    if rotation:
        p=Vector(pivot)
        verts=[p+rotation@(Vector(v)-p) for v in verts]
    vv=[bm.verts.new(Vector(v)*s) for v in verts]
    for face in faces:
        bm.faces.new([vv[i] for i in face])
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.normal_update()
    bevel_faces=set()
    if bevel:
        edges=[e for e in bm.edges if e.is_manifold and e.calc_face_angle()>.59]
        if edges:
            result=bmesh.ops.bevel(bm,geom=edges,offset=bevel*s,segments=segments,
                affect='EDGES',profile=.5,clamp_overlap=True)
            bevel_faces=set(result['faces'])
            bm.normal_update()
    uv=bm.loops.layers.uv.new('Grain')
    vc=bm.loops.layers.float_color.new('Paint')
    normals=[]
    offsetu,offsetv=rng.random(),rng.random()
    scale=.32 if mat==2 else .26 if mat==0 else .20
    for f in bm.faces:
        f.smooth=True
        n=f.normal
        axis=max(range(3),key=lambda i: abs(n[i]))
        u,v=((1,2),(0,2),(1,0))[axis]
        wear=(rng.random()**2)*(.125 if mat==0 else .032) if f in bevel_faces else 0
        if col.length<.018: wear *= .08
        c=col.lerp(Vector((.52,.52,.48)),wear)
        for loop in f.loops:
            vert=loop.vert
            p=vert.co
            loop[uv].uv=(p[u]/scale+offsetu,p[v]/scale+offsetv)
            loop[vc]=(*c,1)
            norm=Vector((0,0,0))
            for a in vert.link_faces:
                if a.normal.dot(n)>.61:
                    norm+=a.normal*a.calc_area()**.7
            normals.append(norm.normalized())
    mesh=bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    mesh.color_attributes.active_color=mesh.color_attributes["Paint"]
    mesh.normals_split_custom_set(normals)
    mesh.materials.append(materials[mat])
    obj=bpy.data.objects.new(name,mesh)
    if name in motion_art[collection.name.lower()]:
        obj['moving_art']=True
    collection.objects.link(obj)
    objects.append(obj)
    return obj


def prism(name,points,axis,centre,width,paint,b=0,seg=2,rot=None,piv=None):
    verts=[]
    for a in [centre-width*.5,centre+width*.5]:
        for u,v in points:
            verts.append(((a,u,v),(u,a,v),(u,v,a))[axis])
    n=len(points)
    faces=[list(range(n)),list(range(n,2*n))]
    faces.extend((i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n))
    return shell(name,verts,faces,paint,b,seg,rot,piv)


def side(name,pts,w,paint,b=1,x=0,seg=2):
    return prism(name,pts,0,x,w,paint,b,seg)


def block(name,x,y,z,w,l,h,paint,b=1,tilt=0,seg=2):
    r=Matrix.Rotation(tilt,3,'X') if tilt else None
    return prism(name,[(y-l/2,z-h/2),(y+l/2,z-h/2),(y+l/2,z+h/2),(y-l/2,z+h/2)],0,x,w,paint,b,seg,r,(x,y,z))


def ring(name,x,y,z,r,l,paint,axis=1,n=16,b=.35,squash=1,angle=0):
    pos=(x,y,z)
    u,v=((y,z),(x,z),(x,y))[axis]
    pts=[(u+r*cos(2*pi*i/n+angle),v+r*squash*sin(2*pi*i/n+angle)) for i in range(n)]
    return prism(name,pts,axis,pos[axis],l,paint,b,1)


def sweep(name,profiles,paint,b=0):
    # Hardwood profiles have a round-over. Armour and fabric retain crisp facets.
    verts=[]
    rounded=paint[0]==2
    for y,w,low,high,corner in profiles:
        r=w*.5
        k=min(corner*1.43,r-.25,(high-low)*.5-.25) if rounded else corner
        if rounded:
            for j,(cx,cz) in enumerate([(r-k,low+k),(r-k,high-k),(-r+k,high-k),(-r+k,low+k)]):
                for i in range(5):
                    a=(j-1+i/4)*pi/2
                    verts.append((cx+k*cos(a),y,cz+k*sin(a)))
        else:
            verts.extend([(x,y,z) for x,z in [(-r+k,low),(r-k,low),(r,low+k),(r,high-k),(r-k,high),(-r+k,high),(-r,high-k),(-r,low+k)]])
    m=len(verts)
    stride=20 if rounded else 8
    faces=[list(range(stride)),list(range(m-stride,m))]
    for i in range(0,m-stride,stride):
        faces.extend((i+j,i+(j+1)%stride,i+stride+(j+1)%stride,i+stride+j) for j in range(stride))
    return shell(name,verts,faces,paint,b)


def stroke(name,a,b,r,paint,n=7):
    a,b=Vector(a),Vector(b)
    axis=(a-b).normalized()
    u=axis.orthogonal().normalized()
    v=axis.cross(u)
    pts=[p+r*(cos(2*pi*i/n)*u+sin(2*pi*i/n)*v) for p in [a,b] for i in range(n)]
    quads=[(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)]
    return shell(name,pts,[list(range(n)),list(range(n,2*n)),*quads],paint)


def boss(x,y,z,r=4):
    sign=-1 if x<0 else 1
    ring('Recess',x,y,z,r,1.3,deep,0,12)
    ring('Inset cap',x+sign*.8,y,z,r*.72,1.8,steel,0,10)
    ring('Rosette',x+sign*1.8,y,z,r*.36,.4,shadow,0,6,0,angle=y)


def badge(x,y,z,r=7):
    # Blackwood trail mark, a pair of split chevrons
    for j in range(2):
        pts=[(y+r*u,z+r*(v-.88*j)) for u,v in [(-.82,0),(0,.82),(.82,0),(.82,-.47),(0,.35),(-.82,-.47)]]
        side('Split pine emblem',pts,.5,gold,.05,x,1)


def tally(x,y,z,count):
    for i in range(count):
        block('Paint strokes',x,y+4*i,z,.45,1.3,7+rng.uniform(-.5,1.3),cream,.10,-.28+rng.uniform(-.1,.1),1)


def handle(paint,style):
    side('Contoured palm', [(-22,44),(19,47),(25,25),(16,13),(10,-27),(14,-47),(6,-53),(-27,-52),(-31,-42),(-20,-6),(-16,23),(-27,34)],32,paint,4,seg=3)
    side('Heel',[(-31,-47),(13,-47),(15,-55),(-31,-56)],34,deep,1.8)
    for ss in [-1,1]:
        side('Palm inlay',[(-13,19),(11,18),(5,-39),(-23,-39)],1.8,style,.7,ss*16)
        for i in range(9):
            block('Embossed ridges',ss*17,1.5-i,-35+5.9*i,1.6,19,1.6,deep,.5,.16)
        boss(ss*17,-1,22,3)
    # Small negative-space graphic under the body.
    side('Scallop rim',[(14,13),(51,9),(64,18),(69,36),(64,38),(60,22),(50,15),(14,18)],15,iron,1.2)
    side('Curved tab',[(25,38),(33,38),(30,28),(34,20),(28,22),(24,28)],7,deep,1)


def tip(y0,y1,z,paint=iron,rad=11):
    ring('Forward line',0,(y0+y1)/2,z,rad,y1-y0,paint,1,20,.8)
    ring('Nose bevel',0,y1-25,z,rad+2,19,blued,1,20,1.1)
    ring('Catchlight',0,y1-33,z,rad+2.3,1.4,steel,1,20,.25)
    ring('Closed front',0,y1-.28,z,rad*.72,1.1,shadow,1,20,.25)


def stamp(y,z,w=18):
    block('Caution foil',0,y,z,w,15,.4,deep,.1)
    for i in range(3):
        block('Ochre index',0,y+4.7*i-4.7,z+.29,w-(2 if i else 8),1.7,.3,gold,0)


def crest(y,z,far=False):
    # Contrasting enamel highlights at the leading and trailing ridge.
    w=10 if far else 14
    block('Index base',0,y,z+3,w*2+3,15,6,deep,1.4)
    for ss in [-1,1]:
        x=ss*(w-2)
        block('Index ears',x,y,z+9,5,12,11,iron,1.4)
        ring('Amber point',x,y-6.1,z+11,1.3,.8,cream,n=8,b=0)
    if far:
        block('Index tooth',0,y,z+9,3,6,10,deep,.45)
        block('Index highlight',0,y-3.3,z+12,2,.7,4,gold,.1)


def loc(left,end,aim):
    return {'Grip_R':(0,0,0), 'Grip_L':(0,*left), 'Tip':(0,*end),'Aim':(0,*aim)}


def ak():
    # Ember. Warm, upswept walnut balanced by a dimpled blued upper ridge.
    sweep('Ember | crescent walnut',[
        (-286,45,-23,87,8),(-254,48,-7,89,9),(-153,40,26,87,9),(-91,35,35,75,9),(-57,38,42,79,6),(-34,39,41,76,5)],oak,3)
    sweep('Heel pad',[(-296,47,-24,87,8),(-285,47,-23,88,8)],rubber,1.3)
    sweep('Laminate',[(-284,46,-22,88,8),(-281,46,-21,88,8)],deep,.5)
    sweep('Collar',[(-62,41,35,81,6),(-25,42,34,81,6)],deep,2)
    for ss in [-1,1]:
        boss(ss*21,-46,59,5)
        side('Recessed grain',[(-247,22),(-136,47),(-111,58),(-253,53)],2,nut,.75,ss*21)
    for i in range(7):
        y=-212+i*6
        blend=i/6
        sweep('Waxed cord',[(y,48-blend*3,3+blend*11,91,8),(y+5.8,48-blend*3,4+blend*11,91,8)],wrap if i!=4 else leather,1.1)
    handle(nut,leather)
    sweep('Core',[(-39,46,36,83,4),(7,47,34,84,4),(178,47,34,84,4),(209,43,47,82,5)],blued,1.9)
    sweep('Arched spine',[(-42,38,70,91,8),(-29,43,70,99,10),(148,42,70,99,10),(164,38,72,96,8)],iron,2.4)
    block('Crown',0,-29,89,24,18,15,deep,2.4)
    for i,y in enumerate((6,39,72,105)):
        sweep('Raised folds',[(y,44,80,101,9),(y+4,44,80,101,9)],steel if i==2 else iron,.8)
    for ss in [-1,1]:
        x=ss*24
        side('Pressed line',[(-21,41),(135,41),(147,51),(3,48)],2.4,deep,.8,x)
        side('Inlaid track',[(66,59),(79,72),(141,72),(149,63),(145,58)],1.4,deep,.5,x)
        side('Inlaid track | inner',[(72,61),(81,69),(139,69),(144,62)],1.9,blued,.6,x)
        for y,z in [(-27,63),(-10,47),(17,54),(56,67),(159,51),(190,65)]:
            boss(x,y,z,3.8)
        badge(ss*24.35,37,62)
        tally(ss*24.35,95,53,4)
        block('Cheek',ss*22,10,77,5,78,4,pewter,1)
    # Broad curved ornamental mass with fluted flanks.
    pts=[(68,42),(143,42),(149,-7),(163,-44),(205,-112),(145,-147),(103,-67),(78,-2)]
    side('Ember | arc',pts,32,deep,3)
    for ss in [-1,1]:
        for i in range(3):
            u=i*18
            side('Fluting',[(79+u,22),(84+u,22),(97+u,-31),(150+u,-133+u*.59),(144+u,-136+u*.59),(91+u,-34)],3,blued,.9,ss*16)
    side('Boot',[(139,-143),(201,-110),(207,-118),(144,-152)],35,iron,1.4)
    for i in range(3):
        side('Ochre binding',[(107+i*4,-67-i*8),(163+i*4,-41-i*8),(167+i*4,-49-i*8),(111+i*4,-75-i*8)],38,
             tint(0,'998560') if i==2 else tint(0,'d5a759'),.75)
    sweep('Ember | palm swell',[(195,37,39,77,4),(219,48,34,75,9),(241,49,39,74,9),(345,46,40,75,8),(357,38,46,74,7)],teak,2.7)
    ring('Upper shroud',0,322,85,13,236,deep)
    sweep('Ember | upper walnut',[(223,34,76,96,6),(237,38,76,99,8),(334,35,77,98,7),(344,33,78,95,6)],oak,2)
    for ss in [-1,1]:
        side('Carve',[(230,48),(330,49),(338,54),(327,59),(236,58)],2,nut,.7,ss*23)
        for i in range(4):
            block('Air shadow',ss*20,238+i*28,74,7,17,8,shadow,2.5)
    for y in [209,350]:
        sweep('Oxide strap',[(y-6,49,38,98,9),(y+6,49,38,98,9)],blued,1.3)
    block('Spine tab',0,179,96,27,60,10,deep,1.7)
    for i in range(7):
        block('Graduations',0,163+i*6,101.25,13 if i%2 else 22,1,.6,cream,.15)
    crest(157,101)
    side('Arch',[(395,62),(436,92),(449,92),(452,57)],23,iron,3)
    tip(341,639,60)
    ring('Enamel ring',0,438,60,17,23,deep)
    side('Ember | fin',[(526,55),(536,76),(547,79),(548,100),(565,100),(565,57)],17,blued,2.3)
    crest(556,100,True)
    ring('Stripe',0,599,60,12,6,oxide)
    # A narrow enamel witness plate visible from the camera side.
    block('Enamel lozenge',-24.8,-4,58,1.2,27,10,deep,.5)
    for i in range(6):
        block('Lettering',-25.4,-14+i*3.3,58,.4,1.4,5 if i%3 else 3,cream,.07)
    return loc((297,65),(639,60),(153,117))


def tread(y,z,count,width=35,pitch=10):
    block('Top ribbon',0,y+pitch*(count-1)*.5,z,width-9,pitch*count,6,deep,1.1)
    for i in range(count):
        block('Chamfered ridge',0,y+pitch*i,z+3,width,pitch*.62,5,iron,.9,0,1)


def m4a1():
    # Ridge. Angular rear silhouette, ceramic sand and charcoal, diamond rhythm.
    ring('Ridge | neck',0,-129,69,18,213,deep,1,20)
    for i in range(5):
        ring('Neck rings',0,-45-i*4,69,22,2.8,iron,1,20,.5)
    side('Ridge | fin',[(-291,-12),(-248,-7),(-158,43),(-130,69),(-139,89),(-286,89)],43,olive,3)
    side('Heel', [(-301,-13),(-289,-13),(-284,90),(-296,90)],47,rubber,2)
    for ss in [-1,1]:
        x=ss*22
        side('Heel inlay',[(-274,4),(-249,10),(-177,47),(-277,47)],3,moss,1,x)
        side('Triangular aperture',[(-262,17),(-221,39),(-261,38)],2.2,shadow,.8,ss*24)
        side('Slash',[(-228,20),(-218,24),(-165,47),(-164,53)],5,deep,1,ss*19)
        boss(ss*22,-164,67,5)
        block('Cloth grip',ss*23,-220,65,7,105,24,moss,3)
        for i in range(4):
            block('Rubber gusset',ss*27,-263+7*i,65,2,3,17,onyx,.6,.3)
    sweep('Comb',[(-282,50,68,94,7),(-161,49,67,94,8),(-137,46,67,92,7)],rubber,2)
    handle(moss,onyx)
    side('Ridge | lower',[(-40,48),(-29,31),(60,31),(65,16),(151,26),(165,68),(-40,76)],46,blued,3)
    sweep('Ridge | spine',[(-44,41,63,97,8),(-18,48,58,98,11),(125,46,59,98,8),(174,42,61,95,7)],iron,1.9)
    for ss in [-1,1]:
        x=ss*24
        side('Bead',[(-27,38),(35,38),(43,45),(76,45),(124,52),(128,60),(-32,60)],2.8,deep,.75,x)
        block('Sole',ss*26,54,58,3,147,4,steel,.9)
        side('Ear',[(-25,68),(-6,84),(15,82),(18,68)],4,blued,1,x)
        block('Track',x,84,75,3,86,15,deep,2)
        block('Track margin',ss*25,84,73,2.1,71,8,pewter,1.7)
        block('Latch detail',ss*28,47,71,9,17,17,blued,2)
        for k in range(4):block('Knurl',ss*32,40+k*4,71,2.5,1.5,12,iron,.35)
        for y,z in [(-15,48),(25,47),(59,52),(81,34),(143,49),(158,73)]:
            boss(ss*25,y,z,4.5)
        badge(ss*25,115,39,6)
        block('Gate',ss*22,-30,81,16,13,11,deep,2)
        tally(ss*26,73,50,5)
    side('Ridge | lower fin',[(72,21),(143,31),(159,-58),(179,-120),(113,-136),(90,-64)],33,moss,3.1)
    for ss in [-1,1]:
        for k in range(3):
            yy=83+19*k
            side('Embossed detail',[(yy,12),(yy+8,15),(yy+23,-64),(yy+42,-122+k*4),(yy+33,-124+k*4),(yy+14,-66)],3,olive,.85,ss*16)
    block('Soft foot',0,146,-129,38,75,12,onyx,2,.24)
    block('Paint band',0,128,-67,37,69,13,earth,1,.23)
    side('Upper collar',[(154,51),(186,47),(213,63),(210,91),(154,90)],48,deep,2.8)
    for i in range(3):
        ring('Jacket',0,180+i*7,71,27,5,iron,1,12,.7)
    sweep('Ridge | lattice',[(195,46,43,94,9),(203,51,43,97,11),(447,51,43,97,11),(453,46,45,95,9)],olive,1.4)
    for ss in [-1,1]:
        for i in range(9):
            y=214+27*i
            side('Vented inlay',[(y-10,66),(y-5,61),(y+10,61),(y+10,74),(y+4,79),(y-10,79)],1.7,shadow,.6,ss*25)
            block('Slope',ss*25.8,y,62,1.2,12,1,iron,.25)
            for zz in [51,89]:
                block('Lattice pores',ss*22,y,zz,6,15,5,deep,1.7)
        for y in [201,444]:
            boss(ss*26,y,70,4.2)
    for i in range(5):
        y=331+10*i
        sweep('Grip wrap',[(y,54,41,98,11),(y+9,54,41,98,11)],wrap if i!=1 else earth,1)
    tread(-27,99,18,33,11)
    tread(208,99,22,32,11)
    crest(-12,105)
    crest(432,105,True)
    stamp(95,105)
    tip(437,589,69,deep,11.5)
    ring('Collar',0,455,69,19,25,blued,1,12,.8)
    ring('Tip detail',0,541,69,14,9,steel)
    for ss in [-1,1]:
        for i in range(2):
            block('Survey paint',ss*26.9,-183+i*7,64,1.4,3,15,gold,.35,.20)
    return loc((307,69),(589,69),(-14,121))


def garand():
    # Timber. A continuous hand-rubbed varnished silhouette, darkened at both ends.
    sweep('Timber | comb',[
        (-299,44,-22,82,8),(-286,47,-20,85,9),(-185,46,-5,85,11),(-128,44,10,78,11),
        (-93,40,21,57,11),(-62,37,26,55,10),(-9,35,29,65,8),(12,37,27,77,7),
        (57,48,24,77,8),(135,52,24,74,7),(181,50,33,74,8),(221,49,43,76,9),
        (335,42,46,76,8),(465,38,50,75,8),(565,35,54,74,8)],nut,2)
    sweep('Reinforced heel',[(-310,46,-23,82,8),(-300,46,-23,83,8)],iron,1.6)
    sweep('Heel stripe',[(-300,47,-22,83,8),(-296,47,-21,84,8)],brass,.6)
    side('Timber | carved neck',[(-89,38),(-52,18),(-28,-22),(-24,-43),(-1,-41),(12,14),(20,48),(-13,46)],34,nut,5,seg=3)
    for ss in [-1,1]:
        side('Milled grip',[(-41,19),(-24,-13),(-21,-30),(-9,-28),(3,18)],1.9,leather,.6,ss*17)
        side('Pale grain',[(-249,13),(-190,19),(-147,36),(-177,35),(-256,26)],2.3,oak,.7,ss*22)
        boss(ss*22,-268,39,5)
        ring('Pine badge',ss*23,-195,46,13,2.2,brass,0,24)
        ring('Enamel face',ss*24,-195,46,10,1.4,deep,0,24)
        badge(ss*25,-195,48,7)
    for i in range(3):
        y=-266+i*12
        sweep('Leather band',[(y,51,-20+i*2,89,11),(y+11,51,-18+i*2,89,11)],leather,1.8)
        for ss in [-1,1]:
            for z in range(-1,72,8):
                block('Wax stitch',ss*25.6,y+5,z,.8,5,1.3,wrap,.3)
    side('Timber | scallop',[(7,11),(18,-2),(55,-2),(66,14),(71,14),(59,-8),(15,-8),(6,3)],14,blued,1.9)
    side('Curved tab',[(22,29),(31,26),(25,15),(32,6),(25,8),(20,17)],7,deep,1)
    side('Rocker',[(12,15),(73,12),(132,16),(149,33),(81,30),(19,31)],33,blued,2.5)
    sweep('Timber | scalloped ridge',[(-48,25,52,64,4),(-24,33,56,88,7),(5,44,57,97,7),(60,44,65,95,8),(155,45,64,92,7),(178,40,65,89,7)],blued,2)
    ring('Silvered arch',0,92,83,14,127,steel,1,24,.8,.92)
    # One solid silver inlay reads as a single shape from the player's camera.
    sweep('Top inset',[(47,22,91,97,2),(54,31,90,100,4),(122,31,90,100,4),
                       (134,29,90,97,3)],steel,1)
    block('Inset fillet',0,91,100,17,63,1.3,deep,.45)
    block('Inset highlight',0,90,100.7,13,57,1,pewter,.35)
    for i in range(4):
        block('Inset engraving',0,68+4*i,101.3,13,1.6,.4,blued,.1)
    for ss in [-1,1]:
        block('Channel',ss*16,92,94,5,82,8,iron,1.4)
        side('Vein',[(17,71),(32,64),(118,65),(155,70),(155,74),(75,71)],3.2,oak,.8,ss*24)
        boss(ss*24,54,49,4.3)
        boss(ss*25,138,53,4.3)
        tally(ss*25.5,84,51,6)
        block('Rail inset',ss*22,88,81,2.3,102,7,deep,1.2)
        block('Rail gleam',ss*23,83,80,2,77,2.5,pewter,.8)
    block('Crowned saddle',0,5,97,40,34,13,iron,3)
    side('Rear facet',[(-16,77),(-13,89),(3,98),(15,98),(29,85)],35,deep,2)
    crest(2,102)
    for ss in [-1,1]:
        ring('Worn ding',ss*22,4,94,13,7,deep,0,20,.6)
        ring('Banding',ss*26,4,94,12,3,pewter,0,20,.4)
        ring('Copper hub',ss*28,4,94,7,3,brass,0,12)
        for k in range(14):
            angle=k*2*pi/14
            block('Hand forged',ss*26,4+11.9*cos(angle),94+11.9*sin(angle),4.7,2.5,2.6,iron,.36,angle)
    sweep('Timber | upper grain',[(170,42,73,92,7),(189,45,73,99,8),(256,43,73,95,8),(360,39,73,94,9),(528,35,72,89,8),(570,30,71,86,7)],oak,2.4)
    for i,(y,w,z,h) in enumerate([(176,54,33,97),(322,47,44,97),(474,42,49,93),(558,39,51,92)]):
        sweep('Forged binding',[(y-6,w,z,h,8),(y+6,w,z,h,8)],iron,1.4)
        sweep('Binding heel',[(y+2,w+1,z-.5,h+.5,8),(y+5,w+1,z-.5,h+.5,8)],brass if i==1 else deep,.5)
        for ss in (-1,1):
            boss(ss*w*.5,y,66,3.5)
    ring('Underlip',0,585,59,11,91,deep,n=20)
    tip(535,684,74,iron,10)
    ring('Weather cap',0,622,65,19,16,blued,n=16)
    side('Scalloped point',[(595,74),(603,97),(616,101),(627,84)],24,deep,1.5)
    crest(610,101,True)
    for ss in [-1,1]:
        side('Cheek band', [(-8,73),(6,62),(32,62),(32,66),(7,77)],2.1,deep,.65,ss*22)
        boss(ss*23,9,69,3.6)
    return loc((293,69),(684,74),(-2,118))


def night_glass():
    # A single softly domed painted reflection graded from the dark forest floor
    # to sky blue. It responds to scene light even when zoom rendering is off.
    count=56
    radii=[3,8,13,16,18,19.5,20]
    vertices=[(0,-118,146)]
    faces=[]
    for j,r in enumerate(radii):
        start=len(vertices)
        for i in range(count):
            a=i*2*pi/count
            vertices.append((r*cos(a),-118+2.4*(r/20)**2,146+r*sin(a)))
            v=start+i
            w=start+(i+1)%count
            faces.append((0,v,w) if not j else (v-count,v,w,w-count))
    faces.append(list(range(start,len(vertices))))
    lens=shell('Night sky',vertices,faces,glass)
    paint=lens.data.color_attributes['Paint'].data
    for loop in lens.data.loops:
        x,_,z=vertices[loop.vertex_index]
        u,v=x/20,(z-146)/20
        d=(u*u+v*v)**.5
        sky=max(0,.26+.45*v-.13*u)
        rim=max(0,1-abs(d-.93)*18)
        gloss=max(0,1-((u+.45)**2+(v-.54)**2*2)*4)**2
        shade=(1-.84*d**3)
        paint[loop.index].color=(.013+gloss*.17+.03*rim,
                                 (.039+.29*sky+gloss*.34)*shade+.11*rim,
                                 (.082+.36*sky+gloss*.34)*shade+.12*rim,1)


def sniper():
    # Nightglass. Low field-green shell with a large cool optic, offset ochre indices.
    sweep('Nightglass | cowl',[(-311,49,-25,74,6),(-248,49,-9,72,7),(-199,41,30,70,7),(-88,39,40,70,7),(-53,43,36,70,5),(-19,50,37,78,6)],moss,2.6)
    block('Heel cushion',0,-310,26,51,18,107,rubber,4)
    for k in range(6):
        block('Layered pad',0,-315,5+k*11,53,7,6,onyx,1.3)
    side('Nightglass | cheek rest',[(-272,64),(-128,62),(-105,74),(-132,91),(-256,91),(-282,85)],49,onyx,4)
    sweep('Cheek foam',[(-284,48,76,91,5),(-253,53,79,103,9),(-123,54,79,103,9),(-99,50,76,94,6)],rubber,2.7)
    for ss in [-1,1]:
        side('Rear hollow',[(-292,6),(-272,8),(-230,43),(-290,44)],3,deep,.9,ss*24)
        ring('Sunken boss',ss*25,-272,30,10,3,olive,0,16)
        boss(ss*27,-272,30,6)
        block('Cheek seam',ss*26,-186,84,4,122,4,deep,1)
        for i in range(14):
            block('Saddle stitch',ss*28,-242+i*8,85,1.3,4,1.4,earth,.3)
    handle(onyx,rubber)
    side('Beak',[(-34,54),(-172,43),(-155,27),(-34,18),(-6,42)],31,moss,3)
    side('Nightglass | angular body',[(-57,38),(-31,30),(62,30),(69,18),(156,18),(179,39),(364,45),(402,56),(383,81),(-42,84)],54,olive,3.8)
    ring('Machined crown',0,91,84,21,280,blued,1,24,1)
    ring('Rear cap',0,-48,84,20,20,deep,1,20,1)
    ring('Amber seal',0,-57,84,18,3,brass)
    ring('Recessed face',0,-60,84,13,4,shadow)
    side('Nightglass | fin',[(72,23),(148,22),(151,-56),(76,-61)],39,blued,3.5)
    block('Fin foot',0,113,-59,42,82,11,deep,2,.06)
    for ss in [-1,1]:
        for i in range(3):
            block('Scalloped grooves',ss*20,93+i*18,-24,2.2,11,49,deep,1.1)
        for y,z in [(-28,59),(32,62),(79,49),(144,49),(203,57),(366,65)]:
            boss(ss*27,y,z,5.7)
        side('Nameplate',[(-11,51),(8,51),(16,59),(16,70),(-11,70)],1.8,deep,.5,ss*27.5)
        badge(ss*29,3,62,6)
        tally(ss*28.3,95,52,4)
        block('Stepped lip',ss*26,101,75,5,204,8,moss,1.2)
        for i in range(6):
            y=221+21*i
            block('Recess',ss*27,y,61,2,11,20,deep,.9,-.57)
            block('Rim',ss*28.1,y-4,62,1.6,1.5,17,earth,.25,-.57)
        for i in range(3):
            block('Recognition',ss*27.5,164+8*i,57,2.4,5,18,gold,.65,.29)
    sweep('End cover',[(341,55,43,83,9),(355,56,43,83,9),(367,55,43,83,9)],rubber,1.5)
    tread(-17,107,18,39,12)
    tip(208,734,81,iron,14)
    ring('Flute',0,448,81,17,176,deep,1,16,1)
    for i in range(10):
        a=i*pi/5
        ring('Ribbed highlight',sin(a)*16,461,81+cos(a)*16,1.7,139,iron,1,6,.25)
    ring('Shade',0,684,81,21,96,blued,1,20,1)
    ring('Shade band',0,650,81,22,9,steel)
    for i in range(5):
        ring('Shade bevel',0,688+i*8,81,22,4,deep,1,20,.65)
    # Glass is painted geometry. The in-game overlay takes over during zoom.
    for y in [16,146]:
        side('Saddle',[(y-20,112),(y+20,112),(y+14,141),(y-14,141)],40,deep,2.6)
        for ss in [-1,1]:
            boss(ss*21,y,122,6)
        ring('Optic band',0,y,146,24,23,deep,1,24,.8)
        ring('Optic lip',0,y-8,146,24.8,3,iron,1,24,.55)
        block('Yoke',0,y,148,54,19,7,iron,1.4)
    ring('Bridge',0,77,146,18,223,blued,1,32,1)
    for y,l,r1,r2,paint in [(-78,68,30,30,onyx),(-34,25,29,19,iron),(192,28,19,25,iron),(223,45,29,32,blued),(264,51,33,33,deep)]:
        n=32
        verts=[(cos(i*2*pi/n)*r,yy,146+sin(i*2*pi/n)*r) for yy,r in [(y-l/2,r1),(y+l/2,r2)] for i in range(n)]
        faces=[list(range(n)),list(range(n,n*2))]+[(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]
        shell('Bell',verts,faces,paint,1)
    for y,r,paint in [(-112,32,rubber),(-102,31,iron),(-89,31,brass),(-55,31,iron),(-44,29,deep),(240,33,iron),(247,34,gold),(283,34,blued)]:
        ring('Scope ring',0,y,146,r,5,paint,1,32,.75)
    ring('Optic recess',0,-114,146,27,1.9,shadow,n=40)
    ring('Iris',0,-115,146,22,1,blued,n=40)
    night_glass()
    for i in range(32):
        a=i*2*pi/32
        ring('Eyepiece knurl',30*cos(a),-72,146+30*sin(a),1.6,24,iron,1,6,.3)
    ring('Crown axle',0,80,146,25,44,iron,1,24)
    for a in (0,2):
        xyz=(-26,80,146) if a==0 else (0,80,172)
        x,y,z=xyz
        ring('Dial',x,y,z,19,20,deep,a,24,.8)
        ring('Face',x-10 if not a else x,y,z if not a else z+10,17,2,iron,a,24)
        ring('Dial dot',x-11 if not a else x,y,z if not a else z+11,9,2,deep,a,16)
        for i in range(18):
            r=i*pi/9
            X,Y=19*cos(r),19*sin(r)
            ring('Etch',x if not a else x+X,y+Y,z+X if not a else z,1.4,13,gold if i==4 else blued,a,6,.22)
    return loc((303,64),(734,81),(-118,146))


def validate(name,anchors):
    data=(DEST/(name+'.glb')).read_bytes()
    size=struct.unpack_from('<I',data,12)[0]
    gltf=json.loads(data[20:20+size])
    nodes={node['name']:node for node in gltf['nodes']}
    for key,(x,y,z) in anchors.items():
        pt=nodes[key].get('translation',(0,0,0))
        assert (Vector(pt)-Vector((x,z,-y))*s).length<1e-6, (name,key,pt)
    assert not gltf.get('skins') and not gltf.get('animations')
    motion=nodes['Motion']
    assert 'mesh' in motion and not {'translation','rotation','scale','matrix'}.intersection(motion)
    assert len(gltf['meshes'])==2
    prims=[p for mesh in gltf['meshes'] for p in mesh['primitives']]
    # Use vertex pigment for small contrast details, avoiding extra draw calls.
    assert len(prims)<=5 and len(gltf['meshes'][motion['mesh']]['primitives'])==1
    ntri=sum(gltf['accessors'][p['indices']]['count']//3 for p in prims)
    assert ntri<45000
    for prim in prims:
        a=prim['attributes']
        assert 'COLOR_0' in a and 'COLOR_1' not in a and 'TEXCOORD_0' in a and 'NORMAL' in a
    print(f'{name} verified, {ntri} triangles, {len(prims)} primitives, {len(data)} bytes')


def contact_shadows(parts):
    # Bake short-range occlusion into existing vertex paint, independently within
    # each animation group. Moving artwork never leaves a phantom shadow behind.
    points=[]
    triangles=[]
    for obj in parts:
        mesh=obj.data
        offset=len(points)
        points.extend(v.co.copy() for v in mesh.vertices)
        triangles.extend([offset+i for i in tri.vertices] for tri in mesh.loop_triangles)
    tree=BVHTree.FromPolygons(points,triangles,all_triangles=True)
    rays=[]
    for i in range(30):
        z=2*(i+.5)/30-1
        radius=(1-z*z)**.5
        rays.append(Vector((radius*cos(i*2.39996),radius*sin(i*2.39996),z)))
    for obj in parts:
        mesh=obj.data
        factors=[]
        for vert in mesh.vertices:
            normal=vert.normal
            origin=vert.co+normal*.00022
            occlusion=0
            for direction in rays:
                cosine=direction.dot(normal)
                if cosine<=.07:
                    continue
                dist=tree.ray_cast(origin,direction,.021)[3]
                if dist is not None:
                    occlusion+=cosine*(1-dist/.021)
            factors.append(max(.43,1-.075*occlusion))
        paint=mesh.color_attributes['Paint'].data
        for loop in mesh.loops:
            f=factors[loop.vertex_index]
            v=paint[loop.index]
            r,g,b,_=v.color
            v.color=(f*r,f*g,f*b,1)


def model(name,build,k):
    global collection
    objects.clear()
    collection=bpy.data.collections.new(name.upper())
    scene.collection.children.link(collection)
    anchors=build()
    root=bpy.data.objects.new(name,None)
    collection.objects.link(root)
    root.empty_display_size=.05
    islands=[]
    for moving in (False,True):
        bpy.ops.object.select_all(action='DESELECT')
        copies=[]
        parts=[obj for obj in objects if bool(obj.get('moving_art'))==moving]
        contact_shadows(parts)
        for obj in parts:
            tmp=obj.copy()
            tmp.data=obj.data.copy()
            scene.collection.objects.link(tmp)
            tmp.select_set(True)
            copies.append(tmp)
        bpy.context.view_layer.objects.active=copies[0]
        bpy.ops.object.join()
        combined=bpy.context.active_object
        combined.name='Motion' if moving else name+' | Field finish'
        combined.parent=root
        islands.append(combined)
    for island in islands:
        island.select_set(True)
    root.select_set(True)
    empties=[]
    for key,xyz in anchors.items():
        marker=bpy.data.objects.new(key,None)
        marker.empty_display_size=.014
        marker.empty_display_type='PLAIN_AXES'
        marker.location=Vector(xyz)*s
        collection.objects.link(marker)
        marker.parent=root
        marker.select_set(True)
        empties.append(marker)
    bpy.ops.export_scene.gltf(filepath=str(DEST/(name+'.glb')),export_format='GLB',
        export_vertex_color='NAME',export_vertex_color_name='Paint',export_all_vertex_colors=False,export_image_format='JPEG',export_image_quality=86,
        use_selection=True,export_animations=False,export_yup=True,export_extras=False)
    validate(name,anchors)
    for island in islands:
        mesh=island.data
        bpy.data.objects.remove(island,do_unlink=True)
        bpy.data.meshes.remove(mesh)
    for o in empties:
        o.name=name+' / '+o.name
    motion=bpy.data.objects.new(name+' / Motion',None)
    motion.empty_display_size=.025
    collection.objects.link(motion)
    motion.parent=root
    for o in [*objects,*empties]:
        o.parent=motion if o.get('moving_art') else root
    root.location.x=(k-1.5)*.26
    return root


models={'ak':ak,'m4a1':m4a1,'garand':garand,'sniper':sniper}
roots=[model(name,build,k) for k,(name,build) in enumerate(models.items())]
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.wm.save_as_mainfile(filepath=str(SRC/'long.blend'),compress=True)

if '--proof' in args:
    out=Path(args[args.index('--proof')+1])
    out.mkdir(exist_ok=True,parents=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene=bpy.context.scene
    scene.render.engine='CYCLES'
    scene.cycles.samples=8
    scene.cycles.use_denoising=True
    scene.cycles.max_bounces=3
    scene.render.resolution_x=930
    scene.render.resolution_y=520
    scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG'
    scene.world=bpy.data.worlds.new('World')
    scene.world.color=(.14,.16,.19)
    scene.view_settings.view_transform='AgX'
    scene.view_settings.look='AgX - Medium High Contrast'
    cam=bpy.data.cameras.new('Eye')
    eye=bpy.data.objects.new('Eye',cam)
    scene.collection.objects.link(eye)
    scene.camera=eye
    cam.clip_start=.001
    for i,(x,y,z,power,size,c) in enumerate([(-.43,-.1,.6,12,.75,(1,.89,.72)),(.18,.52,.53,14,.6,(.78,.9,1)),(.4,-.6,.18,8,.6,(1,.96,.9)),(-.7,.06,-.08,3,.45,(.72,.8,1))]):
        light=bpy.data.lights.new('Softbox',type='AREA');light.energy=power;light.color=c;light.shape='DISK';light.size=size
        o=bpy.data.objects.new('Softbox',light);scene.collection.objects.link(o);o.location=(x,y,z)
        o.rotation_euler=(Vector((0,.17,.05))-o.location).to_track_quat('-Z','Y').to_euler()
    for name in models:
        bpy.ops.import_scene.gltf(filepath=str(DEST/f'{name}.glb'))
        for k,(pos,target,focal) in enumerate([((-.93,-.1,.38),(0,.145,.018),31),((-.16,-.38,.16),(0,.025,.064),34)]):
            eye.location=pos
            eye.rotation_euler=(Vector(target)-Vector(pos)).to_track_quat('-Z','Y').to_euler()
            cam.lens=focal
            scene.render.filepath=str(out/f'{name}{k}.png')
            bpy.ops.render.render(write_still=True)
        for obj in list(bpy.data.objects):
            if obj.type in {'EMPTY','MESH'}: bpy.data.objects.remove(obj,do_unlink=True)
