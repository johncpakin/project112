"""The zombieForest collection. Blender -b --factory-startup --python-exit-code 1 -P tools/blackwood/scatter.py
Original, solid, nonfunctional game props. All coordinates are artist space.
Editable ornaments retain their source shapes. The export bakes the paint and
combines by finish within the Body and Motion layers.
"""
from pathlib import Path
import bpy, bmesh, math, numpy as np
from mathutils import Vector, Euler
from math import pi, sin, cos, copysign
ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'public/models/blackwood'
SOURCE=ROOT/'assets/blackwood'
for d in (OUT,SOURCE): d.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version=0
scene=bpy.context.scene
paint_rng=np.random.default_rng(72)
rng=np.random.default_rng(344)
def texture(name,wood=False):
    n=512
    y,x=np.mgrid[:n,:n]*2*pi/n
    # Periodic layers, so the grain and scratches tile at the seams.
    def noise(a,b):
        u=rng.normal(size=(b,a))
        X=x*a/(2*pi); Y=y*b/(2*pi)
        i=X.astype(int); j=Y.astype(int); fx=X-i; fy=Y-j
        return sum(u[(j+dy)%b,(i+dx)%a]*(fx if dx else 1-fx)*(fy if dy else 1-fy) for dx in (0,1) for dy in (0,1))
    patina=noise(9,9)*.055+noise(43,43)*.03+noise(160,160)*.037
    grain=rng.normal(0,.026,(n,n))
    if wood:
        a=y*38+6*np.sin(x+2*np.sin(y))+1.5*np.sin(4*x+np.sin(y*3))+.28*noise(12,36)
        pore=(.5+.5*np.cos(a))**6
        f=.79+.068*np.sin(a)-.12*pore+.067*noise(10,200)+grain+patina*.64+.057*noise(4,19)
        gloss=.47+.097*pore-.5*patina+grain*.5
        f=np.clip(f,0,1)
        c=np.stack([f,f**1.07,f**1.16],axis=-1)
    else:
        stain=noise(8,8)*noise(24,24)
        f=.84+grain+.57*patina+.023*noise(8,360)
        gloss=.445-.74*patina-.021*stain+grain
        for j in range(470):
            t=rng.integers(3,37); u=rng.integers(0,n,2)
            v=np.arange(t)
            k=(u[0]+(v*rng.normal(0,.32)).astype(int))%n,(u[1]+v)%n
            score=np.sin((v+1)*pi/(t+1))*rng.uniform(-.09,.22)
            f[k]+=score
            gloss[k]-=score*.45
        c=np.stack([f+.018*stain,f,f-.022*stain],axis=-1)
    img=bpy.data.images.new(name,n,n,alpha=False)
    rgba=np.ones((n,n,4),np.float32)
    rgba[:,:,:3]=np.clip(c,0,1)
    img.pixels.foreach_set(rgba.ravel()); img.pack()
    # A shared finish map keeps directional dings visible under moving light.
    rough=bpy.data.images.new(name+' finish',n,n,alpha=False,is_data=True)
    rgba[:,:,:3]=1
    rgba[:,:,1]=np.clip(gloss,.22,.74)
    rough.pixels.foreach_set(rgba.ravel()); rough.pack()
    return img,rough
grain,grain_finish=texture('zombieForest • Ash',True)
wear,wear_finish=texture('zombieForest • Dapple')
def finish(name,metal,wood=False):
    m=bpy.data.materials.new(name)
    if not m.use_nodes:m.use_nodes=True
    nodes=m.node_tree.nodes; link=m.node_tree.links.new
    b=nodes.get('Principled BSDF')
    b.inputs['Metallic'].default_value=metal
    m.use_backface_culling=True
    tex=nodes.new('ShaderNodeTexImage');tex.image=grain if wood else wear; tex.location=(-640,240)
    tint=nodes.new('ShaderNodeMix');tint.data_type='RGBA';tint.blend_type='MULTIPLY';tint.location=(-315,240)
    tint.inputs[0].default_value=1
    pigment=nodes.new('ShaderNodeVertexColor');pigment.layer_name='Paint';pigment.location=(-640,500)
    link(pigment.outputs[0],tint.inputs[7])
    if metal>.5 or wood:
        gloss=nodes.new('ShaderNodeTexImage');gloss.image=grain_finish if wood else wear_finish
        gloss.location=(-640,-425)
        sep=nodes.new('ShaderNodeSeparateColor');sep.location=(-310,-425)
        link(gloss.outputs[0],sep.inputs[0]);link(sep.outputs['Green'],b.inputs['Roughness'])
    else:
        b.inputs['Roughness'].default_value=.62
    link(tex.outputs[0],tint.inputs[6]);link(tint.outputs[2],b.inputs['Base Color'])
    if wood or metal>.5:
        # Tiled grain and scattered wear break up the studio highlights.
        relief=nodes.new('ShaderNodeTexImage')
        relief.image=grain_relief if wood else oxide_relief
        relief.location=(-625,-120)
        normal=nodes.new('ShaderNodeNormalMap');normal.location=(-310,-110)
        link(relief.outputs[0],normal.inputs['Color']);link(normal.outputs[0],b.inputs['Normal'])
    return m

def normal_tile(src,label,strength):
    n=src.size[0]
    a=np.array(src.pixels[:],np.float32).reshape(n,n,4)
    h=a[:,:,0].copy()
    a[:,:,0]=(np.roll(h,1,1)-np.roll(h,-1,1))*strength
    a[:,:,1]=(np.roll(h,1,0)-np.roll(h,-1,0))*strength
    a[:,:,2]=1
    vec=a[:,:,:3]
    vec[:]=.5+.5*vec/np.linalg.norm(vec,axis=2,keepdims=True)
    img=bpy.data.images.new(label,n,n,alpha=False)
    img.colorspace_settings.name='Non-Color'
    img.pixels.foreach_set(a.ravel());img.pack()
    return img
grain_relief=normal_tile(grain,'Ash pores',.43)
oxide_relief=normal_tile(wear,'Oxide grain',.25)
iron=finish('Parker grey',.64)
ash=finish('Black walnut',.02,True)
paint=finish('Satin resin',.16)
def color(mat,rgb):
    return mat,tuple((int(rgb[i:i+2],16)/255)**2.2 for i in (0,2,4))+(1,)

blue=color(iron,'58606a')
dark=color(iron,'31363a')
silver=color(iron,'999b93')
brass=color(iron,'c39659')
wood=color(ash,'955b38')
walnut=color(ash,'75452e')
rubber=color(paint,'2b2b2a')
green=color(paint,'626650')
amber=color(paint,'e29638')
black=color(paint,'111417')
ivory=color(paint,'b9b5a0')
def mesh(name,v,f,m,bevel=0,smooth=False):
    g=bpy.data.meshes.new(name);g.from_pydata(v,[],f);g.update()
    bm=bmesh.new();bm.from_mesh(g)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces));bm.to_mesh(g);bm.free()
    mat,c=m
    g.materials.append(mat)
    # A second slot lets the evaluated bevels carry edge polish into the GLB.
    if bevel:g.materials.append(mat)
    layer=g.color_attributes.new(name='Paint',type='BYTE_COLOR',domain='CORNER')
    for datum in layer.data:datum.color=c
    ob=bpy.data.objects.new(name,g);group.objects.link(ob)
    if name in motion_names:ob['motion']=True
    uv=g.uv_layers.new()
    for p in g.polygons:
        p.use_smooth=smooth
        normal=p.normal
        axis=max(range(3),key=lambda a:abs(normal[a]))
        for l in p.loop_indices:
            x,y,z=g.vertices[g.loops[l].vertex_index].co
            uv.data[l].uv=((x if axis==1 else y)*2.5,(x if axis==2 else z)*5)
    if bevel:
        mod=ob.modifiers.new('Soft edge','BEVEL');mod.width=bevel
        mod.segments=3 if bevel>=.0018 else 2 if bevel>=.00085 else 1
        mod.material=1;mod.limit_method='ANGLE';mod.angle_limit=.45;mod.harden_normals=True
        ob.modifiers.new('Weighted highlights','WEIGHTED_NORMAL')
    return ob
def loft(name,m,rings,n=20,power=.52,b=.001):
    # Stations (length, height, half-width, half-height[, offset])
    def q(a): return copysign(abs(a)**power,a)
    v=[]
    for y,z,w,h,*o in rings:
        for i in range(n):
            t=(i+.5)*2*pi/n
            v.append(((o[0] if o else 0)+w*q(cos(t)),y,z+h*q(sin(t))))
    f=[list(range(n)),list(range(len(v)-n,len(v)))]
    for j in range(0,len(v)-n,n):
        for i in range(n):
            k=(i+1)%n;f.append((j+i,j+k,j+n+k,j+n+i))
    ob=mesh(name,v,f,m,b,True)
    ob.data.polygons[0].use_smooth=ob.data.polygons[1].use_smooth=False
    return ob
def block(name,m,x,y,z,w,d,h,b=.001,r=(0,0,0)):
    rot=Euler(r).to_matrix()
    v=[rot@Vector((i*w/2,j*d/2,k*h/2))+Vector((x,y,z)) for k in (-1,1) for j in (-1,1) for i in (-1,1)]
    mesh(name,v,[(0,1,3,2),(4,5,7,6),(0,4,5,1),(2,6,7,3),(0,2,6,4),(1,3,7,5)],m,b)
def tube(name,m,x,ya,yb,z,r,n=24):
    return loft(name,m,[(ya,z,r,r,x),(yb,z,r,r,x)],n,1,min(.00065,r*.1,abs(yb-ya)*.24))
def disc(m,s,y,z,r,x,slot=True,tag=''):
    v=[(s*(x+j*.0016),y+cos(i*pi/8)*r,z+sin(i*pi/8)*r) for j in (0,1) for i in range(16)]
    mesh(tag+'Inlay',v,[list(range(16)),list(range(16,32))]+[(i,(i+1)%16,16+(i+1)%16,16+i) for i in range(16)],m,.00027)
    if slot: block(tag+'Score',dark,s*(x+.0017),y,z,.0005,r*1.25,.001,.00015,(.5,0,0))
def piping(s,x,points,m,width=.001):
    for a,b in zip(points,points[1:]):
        y,z=a;u,v=b
        block('Pinstripe',m,x*s,(y+u)/2,(z+v)/2,width,math.hypot(u-y,v-z)+width*.25,width,0,(math.atan2(v-z,u-y),0,0))
def hold(m):
    loft('Palm',m,[(-.047,-.050,.017,.014),(-.035,-.041,.020,.026),(-.018,-.023,.019,.043),(.007,.008,.018,.054),(.024,.031,.017,.030),(.044,.044,.019,.016)],24,.81,.003)
    for s in [-1,1]:
        disc(brass if m==walnut else dark,s,-.012,-.013,.004,.0185)
        piping(s,.015,[(.023,.014),(.075,.014),(.086,.024),(.088,.048)],dark,.004)
        piping(s,.015,[(.023,.014),(.014,.025),(.011,.042)],dark,.004)
        piping(s,.002,[(.038,.047),(.041,.034),(.036,.028)],silver,.003)
def heel(m,classic=False):
    loft('Shoulder',m,[(-.312,.004,.023,.061),(-.272,.012,.025,.056),(-.175,.031,.023,.045),(-.126,.037,.021,.036),(-.080,.038,.019,.024),(-.026,.045,.017,.021),(.025,.053,.020,.027)],24,.77,.003)
    for y,d,w,h,mat in [(-.330,.017,.024,.062,rubber),(-.313,.004,.024,.061,brass if classic else blue),(-.305,.002,.024,.061,rubber)]:
        loft('Heel wrap',mat,[(y,.004,w,h),(y+d,.004,w,h)],20,.76,.001)
    for s in [-1,1]:
        for i in range(9):
            block('Tread',black,.023*s,-.321,-.035+i*.009,.003,.009,.002,.0005)
        disc(brass if classic else dark,s,-.249,.025,.006,.024)
    for i in range(6):
        y=-.195+.007*i
        loft('Wound leather',walnut if classic else rubber,[(y,.028,.0248,.049-i*.00036),(y+.0066,.028,.0248,.0488-i*.00036)],20,.78,.00055)
def badge(s,x,y,z,mat):
    # Original three peaks emblem and a trail blaze
    piping(s,x,[(y-.014,z-.003),(y-.008,z+.004),(y-.002,z-.003),(y+.006,z+.007),(y+.014,z-.003)],mat,.00145)
    piping(s,x,[(y-.012,z-.006),(y+.014,z-.006)],mat,.00085)
def twin():
    hold(walnut);heel(wood,True)
    loft('Saddle',silver,[(-.053,.054,.018,.017),(-.02,.061,.026,.027),(.013,.063,.036,.028),(.097,.063,.036,.028),(.115,.061,.034,.028)],20,.48,.002)
    for s in [-1,1]:
        loft('Parallel silhouette',blue,[(.117,.075,.018,.018,s*.018),(.188,.075,.017,.017,s*.017),(.55,.075,.015,.015,s*.015),(.73,.075,.015,.015,s*.015)],32,1)
        tube('Medallion',silver,s*.018,.116,.124,.075,.01855)
        tube('Medallion',dark,s*.018,.1155,.1165,.075,.0153)
        tube('Medallion',black,s*.018,.1152,.116,.075,.013)
        tube('End wrap',dark,s*.015,.719,.734,.075,.0157)
        tube('Cap',black,s*.015,.733,.735,.075,.012)
        for a in [.135,.151,.48,.698]: tube('Band',brass if a in (.151,.698) else dark,s*(.0176 if a<.2 else .0153),a,a+.003,.075,.01845 if a<.2 else .0161)
        block('Escutcheon',dark,s*.0358,.052,.063,.004,.087,.037,.0019)
        for r in [.014,.088]: disc(brass,s,r,.063,.0035,.0377)
        badge(s,.0384,.051,.063,brass)
        for sign in [-1,1]:
            piping(s,.0382,[(.012,.063+sign*.008),(.023,.063+sign*.015),(.082,.063+sign*.015),(.092,.063+sign*.008)],brass,.0008)
        for i in range(11):
            y=.235+i*.009
            block('Checkering',walnut,s*.029,y,.043,.001,.0015,.017,.0003,(.41,0,0))
        disc(brass,s,.191,.042,.004,.0285,tag='Wood ')
        disc(dark,s,.108,.045,.008,.034,False)
        disc(brass,s,.108,.045,.005,.0356)

    block('Spine',dark,0,.419,.084,.011,.606,.016)
    for j in range(11):block('Flute',blue,0,.120+j*.009,.092,.012,.003,.002,.0005)
    loft('Ash shell',wood,[(.123,.050,.02,.014),(.16,.048,.029,.019),(.23,.047,.03,.022),(.33,.047,.03,.022),(.376,.05,.028,.018),(.39,.055,.015,.006)],24,.63,.002)
    block('Brass ridge',brass,0,.715,.094,.005,.013,.006,.0019)
    tube('Catch',dark,0,-.039,.061,.085,.008)
    block('Keeper',brass,.002,-.029,.092,.013,.047,.005,.002,(.05,.03,-.15))
    for j in range(4):
        block('Flourish',dark,.00065+.0006*j,-.038+j*.004,.094,.009,.0014,.002,.0003,(0,0,-.15))
    return (.29,.048,.735,.075,.103)
def pump():
    hold(rubber);heel(walnut)
    loft('Hump',blue,[(-.052,.055,.018,.022),(-.025,.058,.024,.032),(.004,.061,.026,.037),(.139,.061,.026,.037),(.16,.062,.024,.033),(.19,.07,.021,.022)],20,.46,.002)
    tube('Long contour',blue,0,.162,.682,.076,.016)
    tube('Lower shadow',dark,0,.162,.559,.041,.015)
    tube('Plug',blue,0,.554,.577,.041,.0164)
    for j in range(4):tube('Groove',black,0,.556+.004*j,.558+.004*j,.041,.0167)
    for j in [.183,.53,.666]:
        tube('Brass wear',silver,0,j,j+.003,.076,.0174)
    loft('Ring',dark,[(.511,.058,.019,.038),(.523,.058,.019,.038)],20,.7,.001)
    loft('Carved amber',wood,[(.229,.042,.021,.017),(.237,.042,.028,.024),(.263,.042,.029,.024),(.42,.042,.029,.024),(.431,.042,.026,.023),(.439,.042,.020,.018)],24,.60,.002)
    for j in range(14):
        y=.25+.012*j
        loft('Finger reed',walnut,[(y,.042,.030,.025),(y+.0037,.042,.030,.025)],20,.61,.00075)
    for s in [-1,1]:
        block('Relief',dark,.026*s,.086,.061,.002,.104,.036,.00085)
        block('Plate',blue,.027*s,.087,.061,.0018,.094,.028,.00075)
        badge(s,.0282,.081,.061,silver)
        for j in [.009,.047,.124,.151]:disc(silver,s,j,.053,.0038,.0275)
        for j in range(5):block('Slash',silver,s*.0263,.003+j*.004,.079,.001,.0012,.009,.00025,(-.55,0,0))
    block('Rib',dark,0,.384,.093,.009,.572,.005)
    for i in range(9):block('Spacer',blue,0,.217+.048*i,.091,.009,.014,.005)
    block('Orange paint',amber,0,.65,.098,.005,.016,.006)
    tube('Finish',dark,0,.681,.686,.076,.017)
    tube('Shadow',black,0,.685,.687,.076,.012)
    # Crown inlay and two faded ochre bars.
    block('Wash',dark,0,.055,.098,.018,.095,.0013,.00045)
    for i in range(2):
        block('Rescue slash',amber,0,.015+i*.007,.0987,.014,.003,.0006,.00012,(0,0,.2))
    for i in range(8):
        block('Knurl',blue,0,.043+i*.006,.0987,.012,.003,.001,.00025)
    for s in [-1,1]:
        block('Seam',dark,.023*s,.063,.090,.001,.132,.0014,.00035)
        block('Lip',silver,.023*s,.061,.089,.001,.121,.0006,.00018)
        for i in range(6):
            block('Stamp',ivory,s*.0262,.041+.003*i,.084,.0008,.0015,.003 if i%3 else .002,.00012)
    return (.326,.042,.687,.076,.105)
def auto():
    hold(rubber)
    loft('Olive comb',green,[(-.286,.01,.022,.056),(-.255,.022,.024,.055),(-.157,.038,.026,.042),(-.12,.047,.027,.035),(-.086,.052,.024,.029),(-.039,.052,.024,.028)],16,.48,.002)
    loft('Heel',rubber,[(-.305,.01,.023,.058),(-.286,.01,.023,.058)],16,.48,.002)
    block('Upper cheek',dark,0,-.181,.075,.044,.134,.021,.007,(.045,0,0))
    loft('Upper shell',blue,[(-.081,.057,.026,.031),(-.03,.059,.031,.044),(.153,.059,.031,.044),(.202,.063,.027,.034)],16,.34,.002)
    loft('Olive shroud',green,[(.167,.065,.026,.031),(.21,.067,.032,.035),(.43,.067,.031,.035),(.459,.069,.027,.031)],16,.46,.002)
    tube('Long contour',dark,0,.42,.596,.077,.018)
    tube('Lower shadow',blue,0,.434,.519,.043,.017)
    tube('Leading edge',blue,0,.575,.624,.077,.021)
    tube('Paint ring',amber,0,.589,.595,.077,.0215)
    tube('Inset',black,0,.623,.625,.077,.015)
    block('Heel block',dark,0,.118,.012,.052,.094,.051,.004,(.16,0,0))
    block('Belly',green,0,.12,-.027,.047,.078,.146,.009,(.16,0,0))
    block('Bumper',dark,0,.132,-.097,.052,.084,.015,.003,(.16,0,0))
    for s in [-1,1]:
        block('Plate',green,.031*s,.039,.06,.006,.184,.05,.0026)
        block('Index',dark,.034*s,.066,.064,.003,.103,.025,.0014)
        badge(s,.036,.056,.065,amber)
        for j in [-.036,.004,.124,.159,.198,.394,.435]:disc(silver,s,j,.055,.004,.033)
        for j in range(10):
            y=.222+j*.02
            block('Vent shadow',black,s*.0314,y,.077,.002,.014,.021,.00095,(-.28,0,0))
            block('Lip',blue,s*.032,y-.005,.078,.003,.002,.02,.00085,(-.28,0,0))
        for j in range(5):
            block('Belly reed',dark,s*.024,.112+.003*j,-.014-.014*j,.002,.056,.005,.0008,(.16,0,0))
        for j in range(2):block('Blaze',amber,s*.034,-.027+.01*j,.069,.001,.004,.024,.0004,(-.22,0,0))
        disc(black,s,-.145,.046,.009,.025)
        disc(silver,s,-.145,.046,.005,.026)
        block('Shoulder patch',dark,s*.024,-.227,.011,.003,.064,.027,.0013,(.14,0,0))
        badge(s,.026,-.227,.011,amber)
    loft('Overmold',rubber,[(.221,.032,.023,.014),(.251,.032,.032,.023),(.363,.032,.032,.023),(.407,.034,.022,.014)],16,.63,.003)
    for j in range(11):
        block('Pad',dark,0,.258+j*.01,.022,.062,.006,.018,.0025)
    for s in [-1,1]:
        block('Panel bevel',dark,s*.03,.061,.091,.003,.15,.007,.001)
        for j in range(7):
            block('Wear',ivory,s*.0317,.01+.003*j,.091,.0006,.0012,.002+j%3*.0006,.00015)
        block('Panel',dark,s*.0237,.136,-.080,.0014,.025,.009,.00055,(.16,0,0))
        for j in range(3):
            block('Panel stamp',ivory,s*.0244,.130+.004*j,-.080+.0007*j,.0006,.002,.004,.00015,(.16,0,0))
    block('Top rail',dark,0,.19,.101,.02,.49,.007,.002)
    for j in range(34):block('Reed',blue,0,-.045+.014*j,.106,.024,.007,.006,.001)
    for s in [-1,1]:
        block('Fin',blue,s*.012,.027,.116,.005,.038,.026,.0016)
        block('Paint',amber,s*.012,.007,.123,.003,.001,.004,.00045)
    block('Marker',amber,0,.421,.115,.004,.016,.015,.001)
    return (.306,.036,.625,.077,.126)

# Artist-defined rigid islands. Group membership is assigned before Blender
# adds numeric suffixes, keeping the export independent of creation order.
motion_names={'Parallel silhouette','End wrap','Cap','Medallion','Band','Spine',
              'Flute','Ash shell','Brass ridge','Checkering','Wood Inlay','Wood Score',
              'Carved amber','Finger reed','Belly','Bumper','Belly reed','Panel','Panel stamp'}

def polish(geo):
    if len(geo.materials)<2:return
    layer=geo.color_attributes['Paint'].data
    amount=.11 if geo.materials[0]==iron else .015
    k=amount*paint_rng.uniform(.16,1)**2
    for face in geo.polygons:
        if face.material_index!=1:continue
        face.material_index=0
        for l in face.loop_indices:
            c=layer[l].color
            layer[l].color=tuple(v*(1-k)+k*.47 for v in c[:3])+(1,)
    geo.materials.pop(index=1)

def empty(name,p,collection):
    o=bpy.data.objects.new(name,None);collection.objects.link(o);o.location=p
    o.empty_display_size=.02
    return o
def export(id,group,points):
    # Evaluate all modifiers and consolidate geometry in the exported scene only.
    bpy.context.view_layer.update()
    dep=bpy.context.evaluated_depsgraph_get()
    bake=bpy.data.collections.new('Export');scene.collection.children.link(bake)
    bpy.ops.object.select_all(action='DESELECT')
    root=empty(id,(0,0,0),bake)
    for name,pt in points.items():empty(name,pt,bake).parent=root
    parts={'Body':[], 'Motion':[]}
    for ob in group.objects:
        if ob.type!='MESH':continue
        geo=bpy.data.meshes.new_from_object(ob.evaluated_get(dep))
        polish(geo)
        cp=bpy.data.objects.new('Finish',geo);bake.objects.link(cp)
        parts['Motion' if ob.get('motion') else 'Body'].append(cp)
    for name,objects in parts.items():
        bpy.ops.object.select_all(action='DESELECT')
        for cp in objects:cp.select_set(True)
        first=objects[0]
        bpy.context.view_layer.objects.active=first
        bpy.ops.object.join()
        first.parent=root;first.name=name
    for ob in bake.objects:ob.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(OUT/(id+'.glb')),export_format='GLB',use_selection=True,
        export_animations=False,export_cameras=False,export_lights=False,export_image_format='JPEG',export_image_quality=87,export_extras=False)
    for ob in list(bake.objects):bpy.data.objects.remove(ob,do_unlink=True)
    bpy.data.collections.remove(bake)

for i,(id,build) in enumerate([('double',twin),('pump',pump),('auto',auto)]):
    group=bpy.data.collections.new(id);scene.collection.children.link(group)
    hand,h,tip,t,aim=build()
    points={'Grip_R':(0,0,0),'Grip_L':(0,hand,h),'Tip':(0,tip,t),'Aim':(0,.012,aim)}
    export(id,group,points)
    parent=empty(id+' • source',(0,0,0),group)
    for k,p in points.items():empty(id+'_'+k,p,group)
    for ob in group.objects:
        if ob!=parent:ob.parent=parent
    parent.location.x=(i-1)*.31
bpy.ops.wm.save_as_mainfile(filepath=str(SOURCE/'scatter.blend'),compress=True)
