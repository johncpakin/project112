"""Proof sheets for arms.py. Poses the skin with the runtime's own joint angles.

  ... -P tools/blackwood/arms.py -- --proof DIR [hand wrist roll motion reach]
"""
from math import radians, sin, cos, pi, atan2
from pathlib import Path
from mathutils import Matrix, Quaternion, Vector as V
import bpy
import numpy as np

DIGITS = ['Index','Middle','Ring','Little','Thumb']
SPREAD = [1,.25,-.45,-1.15]
# Curl, palm normal and finger axes of each glove, as in viewmodel/gloves.js.
AXES = {'L': (V((0,0,1)),V((0,1,0)),V((1,0,0))), 'R': (V((0,1,0)),V((-1,0,0)),V((0,0,-1)))}
INDEX = {'L': V((0,0,-1)), 'R': V((0,1,0))}
# Four fingers x three curls, fan, thumb swing, opposition and two bends.
SHAPES = {
 'grip': [0]*17,
 'flat': [-.6,-1.0,-1.0,-.6,-1.0,-1.0,-.6,-1.0,-1.0,-.6,-1.0,-1.0,.6,.25,.75,.35,.45],
 'relaxed': [-.42,-.62,-.5,-.36,-.55,-.45,-.3,-.5,-.4,-.24,-.42,-.36,.3,.2,.35,.1,.15],
 'fist': [.72,.5,.05,.74,.52,.05,.76,.52,.05,.78,.5,.05,-.2,-.15,-.35,-.25,-.35],
 'trigger': [-.5,-.35,-.35,.1,.05,0,.12,.05,0,.15,.05,0,0,-.1,-.25,-.05,-.1],
 'clamp': [-.32,-.62,-.35,-.3,-.6,-.32,-.28,-.56,-.3,-.24,-.5,-.28,.1,.05,-.1,.05,.05],
 'under': [-.38,-.55,-.4,-.3,-.45,-.3,-.24,-.4,-.25,-.2,-.35,-.2,0,-.35,.35,.1,.1],
 'mag': [-.35,-.65,-.6,.0,-.2,-.05,-.1,-.3,-.15,-.2,-.4,-.2,0,-.16,-.5,-.1,-.08],
 'hook': [-.1,.1,.1,-.05,.15,.1,0,.15,.1,.05,.15,.1,0,.1,.1,-.1,-.1],
}

def run(G, folder, names):
    folder = Path(folder); folder.mkdir(parents=True,exist_ok=True)
    names = names or ['hand','wrist','roll','motion','reach']
    scene = bpy.context.scene; rigs = G['rigs']; pose = G['pose']; blender = G['blender']
    scene.render.engine = 'CYCLES'; scene.cycles.samples = 14; scene.cycles.use_denoising = True
    scene.render.image_settings.file_format = 'PNG'
    scene.view_settings.view_transform = 'AgX'; scene.view_settings.exposure = .5
    scene.world = bpy.data.worlds.new('Studio')
    if scene.world.node_tree is None: scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get('Background'); bg.inputs[0].default_value = (.36,.40,.46,1); bg.inputs[1].default_value = .7
    for m in G['mats']:
        # The game culls back faces. Cycles only does if told to.
        t = m.node_tree; out = next(n for n in t.nodes if n.type=='OUTPUT_MATERIAL'); lit = out.inputs[0].links[0].from_socket
        geo,mix,clear = (t.nodes.new('ShaderNode'+k) for k in ('NewGeometry','MixShader','BsdfTransparent'))
        t.links.new(geo.outputs['Backfacing'],mix.inputs[0]); t.links.new(lit,mix.inputs[1]); t.links.new(clear.outputs[0],mix.inputs[2]); t.links.new(mix.outputs[0],out.inputs[0])
    root = bpy.data.objects.new('lights',None); scene.collection.objects.link(root)
    for p,e,c,s in (((-500,700,350),13,(1,.93,.82),.35),((700,300,-100),9,(.78,.88,1),.4),((0,-300,600),3,(1,1,1),.5)):
        bpy.ops.object.light_add(type='AREA',location=blender(p)); l = bpy.context.object
        l.rotation_euler = (-l.location).to_track_quat('-Z','Y').to_euler(); l.data.energy = e; l.data.color = c; l.data.size = s; l.parent = root
    bpy.ops.object.camera_add(); cam = bpy.context.object; cam.data.clip_start = .005; scene.camera = cam
    anchors = {s: bpy.data.objects['Grip_'+s] for s in 'LR'}
    for a in anchors.values(): a.rotation_mode = 'QUATERNION'
    C = G['GAME_TO_BLENDER']
    mm = Matrix.Diagonal((.001,.001,.001,1))
    rod = None

    def place(side,q,p):
        anchors[side].location = blender(p); anchors[side].rotation_quaternion = (C@q.to_matrix()@C.transposed()).to_quaternion()
    def show(*sides):
        for s in 'LR':
            for o in anchors[s].children_recursive: o.hide_render = s not in sides or o==rod
    def solve(side,shape,arm=None,roll=0,mix=None,direct=False):
        """arm: forearm direction in the glove frame. roll: radians the hand has turned past the elbow."""
        bones = rigs[side][1]; a = SHAPES[shape] if isinstance(shape,str) else shape
        world = {'Palm': bones['Palm'][2]}
        curl,normal,along = AXES[side]
        for d,name in enumerate(DIGITS):
            up_bind = up = bones['Palm'][2]
            for k in range(3):
                n = f'{name}_{k+1:02}'; bind = up_bind.inverted()@bones[n][2]
                inv = up_bind.to_3x3().inverted()
                q = Quaternion()
                if d<4:
                    q = Quaternion(inv@curl,a[d*3+k])
                    if k==0: q = Quaternion(inv@normal,.1*a[12]*SPREAD[d])@q
                elif k==0: q = Quaternion(inv@along,a[14])@Quaternion(inv@curl,a[13])
                else: q = Quaternion(inv@curl,a[14+k])
                local = Matrix.Translation(bind.translation)@q.to_matrix().to_4x4()@bind.to_3x3().to_4x4()
                world[n] = up@local; up = world[n]; up_bind = bones[n][2]
        S = bones['Sleeve'][1]           # The straight wrist is the design matrix.
        if arm is not None:
            y = S.to_3x3()@V((0,1,0)); turn = y.rotation_difference(arm.normalized()).to_matrix().to_4x4()
            S = Matrix.Translation(S.translation)@turn@S.to_3x3().to_4x4()
        world['Sleeve'] = S
        for (n,u),part in zip(G['TWIST'],(.5,1)):
            world[n] = S@Matrix.Translation((0,u,0))@Matrix.Rotation(-roll*part,4,'Y')
        pose(side,rigs[side][0],bones,world)
    def shoot(name,eye,at,lens,size=(560,520)):
        cam.location = blender(eye); cam.rotation_euler = (blender(at)-cam.location).to_track_quat('-Z','Y').to_euler(); cam.data.lens = lens
        scene.render.resolution_x,scene.render.resolution_y = size
        f = folder/f'_{name}.png'; scene.render.filepath = str(f); bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(str(f)); px = np.empty(size[0]*size[1]*4,np.float32); im.pixels.foreach_get(px); bpy.data.images.remove(im); f.unlink()
        return px.reshape(size[1],size[0],4)
    def sheet(name,cells,cols):
        h,w = cells[0].shape[:2]; rows = -(-len(cells)//cols); out = np.ones((rows*h,cols*w,4),np.float32)
        for i,c in enumerate(cells): r = rows-1-i//cols; out[r*h:(r+1)*h,(i%cols)*w:(i%cols+1)*w] = c
        im = bpy.data.images.new(name,width=cols*w,height=rows*h); im.pixels.foreach_set(out.ravel())
        im.filepath_raw = str(folder/(name+'.png')); im.file_format = 'PNG'; im.save(); G['log']('proof',name)

    upright = {'R': Matrix(((0,1,0),(0,0,-1),(-1,0,0))),   # Palm toward the lens side, fingers up.
               'L': Matrix(((0,0,-1),(1,0,0),(0,-1,0)))}
    def studio(side,spin=0):
        q = Matrix.Rotation(spin,3,'Y')@upright[side]; place(side,q.to_quaternion(),(0,0,0)); return q

    if 'hand' in names:
        cells = []
        for side,shape in (('R','relaxed'),('R','flat'),('R','fist'),('R','trigger'),('L','clamp'),('L','grip')):
            show(side); solve(side,shape)
            for spin in (0,pi):
                studio(side,spin)
                if shape=='clamp' and rod is None:
                    bpy.ops.mesh.primitive_cylinder_add(radius=.0275,depth=.26,vertices=64); rod = bpy.context.object
                    m = bpy.data.materials.new('rod'); m.diffuse_color = (.3,.2,.1,1); rod.data.materials.append(m)
                if rod:
                    rod.hide_render = shape!='clamp'; rod.parent = anchors[side]
                    rod.matrix_local = Matrix.Translation(blender((-2,2+14,0)))@(C.to_4x4()) if side=='L' else rod.matrix_local
                cells.append(shoot('h',(-120,70,560),(0,0,0),62))
        if rod: rod.hide_render = True
        sheet('hand',cells,4)
    if 'wrist' in names:
        cells = []
        for side in 'RL':
            show(side); S = rigs[side][1]['Sleeve'][1].to_3x3(); y = S@V((0,1,0)); x = S@V((1,0,0)); z = S@V((0,0,1))
            if side=='L': z = -z
            for axis,ang in ((x,0),(x,1.05),(x,-1.05),(z,.52),(z,-.52)):
                solve(side,'relaxed',Quaternion(axis,radians(0)+ang)@y)
                for spin in ((0,pi) if side=='R' else (pi/2,)):
                    studio(side,spin); cells.append(shoot('w',(-60,20,640),(0,-60,0),58,(420,480)))
        sheet('wrist',cells,5)
    if 'roll' in names:
        cells = []
        for side in 'RL':
            show(side)
            for deg in (-90,-45,0,45,90):
                r = radians(deg); solve(side,'relaxed',None,r)
                # Hold the elbow still and let the hand turn.
                q = studio(side); y = q@(rigs[side][1]['Sleeve'][1].to_3x3()@V((0,1,0)))
                place(side,Quaternion(y,r)@q.to_quaternion(),(0,120,0)); cells.append(shoot('r',(-120,0,900),(0,-60,0),58,(400,620)))
        sheet('roll',cells,5)

    # ---- the player's view, with fixed elbows ----
    def orient(side,f,n):
        f = V(f).normalized(); n = V(n); n = (n-f*n.dot(f)).normalized(); c = f.cross(n)
        s_f,s_n = AXES[side][2],AXES[side][1]; s_c = s_f.cross(s_n)
        A = Matrix((f,n,c)).transposed(); B = Matrix((s_f,s_n,s_c)).transposed()
        return (A@B.transposed()).to_quaternion()
    def reach(side,q,centre,shape,elbow):
        lead = AXES[side][2]*8
        p = V(centre)-q@lead; place(side,q,p)
        pivot = p+q@rigs[side][1]['Sleeve'][1].translation
        arm = (V(elbow)-pivot).normalized()
        S = rigs[side][1]['Sleeve'][1].to_3x3(); y = q@(S@V((0,1,0))); bend = y.angle(arm)
        # Roll is how far the thumb side has turned from straight up around the forearm.
        turned = y.rotation_difference(arm)@(q@(S@V((1,0,0))))
        up = V((0,1,0)); up = (up-arm*up.dot(arm)).normalized()
        roll = atan2(up.cross(turned).dot(arm),up.dot(turned))
        solve(side,shape,q.inverted()@arm,roll)
        return bend,roll
    EL,ER = (-360,-560,20),(340,-500,60)
    KEYS = [('under',(.8,.1,-.55),(.35,1,0),(10,-150,-560),EL),
            ('mag',(.12,.3,-.93),(1,0,.1),(20,-190,-430),(-440,-500,10)),
            ('hook',(.35,.45,-.85),(.1,1,.3),(40,-250,-390),EL),
            ('hook',(.88,.02,-.42),(-.05,-1,-.25),(70,-75,-430),(-470,-330,-60))]
    def key(t):
        i = min(len(KEYS)-2,int(t)); x = t-i; x = x*x*(3-2*x); a,b = KEYS[i],KEYS[i+1]
        q = orient('L',a[1],a[2]).slerp(orient('L',b[1],b[2]),x)
        mixv = lambda k: V(a[k]).lerp(V(b[k]),x)
        return q,mixv(3),[u+(w-u)*x for u,w in zip(SHAPES[a[0]],SHAPES[b[0]])],mixv(4)
    eye = ((0,0,0),(-10,-190,-500),30)
    if 'motion' in names:
        show('L'); cells = []; note = []
        for i in range(19):
            q,p,shape,el = key(i/6); bend,roll = reach('L',q,p,shape,el); note.append((round(i/6,2),round(bend*57.3),round(roll*57.3)))
            cells.append(shoot('m',*eye,(480,360)))
        print('t, bend, roll:',note)
        sheet('motion',cells,5)
    if 'reach' in names:
        cells = []
        show('L','R')
        gun = Matrix.Rotation(.14,3,'Y')@Matrix.Rotation(.05,3,'X')
        for label,f,n,c,shape,el,left in (
            ('pistol',(0,.04,-1),(-1,0,0),(100,-150,-420),'trigger',ER,((.25,-.1,-.96),(1,.1,.18),(72,-160,-440),'clamp',(-330,-560,40))),
            ('grip',gun@V((0,0,-1)),gun@V((-1,0,0)),(150,-190,-400),'trigger',ER,None),
            ('canted',gun@V((0,.1,-1)),gun@V((-.7,.7,0)),(130,-130,-400),'trigger',ER,None),
            ('under',*KEYS[0][1:4],'under',EL,None),('mag',*KEYS[1][1:4],'mag',KEYS[1][4],None),('over',*KEYS[3][1:4],'hook',KEYS[3][4],None)):
            side = 'L' if label in ('under','mag','over') else 'R'
            show(side,'L') if left else show(side)
            b = reach(side,orient(side,f,n),c,shape,el); print(label,'bend',round(b[0]*57.3),'roll',round(b[1]*57.3))
            if left: b = reach('L',orient('L',left[0],left[1]),left[2],left[3],left[4]); print('  off hand bend',round(b[0]*57.3),'roll',round(b[1]*57.3))
            cells.append(shoot('p',(0,0,0),(20,-215,-480) if side=='L' else (110,-215,-420),30,(640,480)))
        sheet('reach',cells,3)
