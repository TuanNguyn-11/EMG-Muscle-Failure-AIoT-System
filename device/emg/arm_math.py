"""Right-handed quaternions (w,x,y,z), sensor -> world. No numpy required."""
import math

IDENTITY = (1., 0., 0., 0.)
def dot(a,b): return sum(x*y for x,y in zip(a,b))
def norm(v): return math.sqrt(dot(v,v))
def unit(v):
    n=norm(v)
    if n<1e-9 or not math.isfinite(n): raise ValueError('Zero/invalid vector')
    return tuple(x/n for x in v)
def cross(a,b): return (a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0])
def inv(q): return (q[0],-q[1],-q[2],-q[3])
def mul(a,b):
    w,x,y,z=a; v,i,j,k=b
    return (w*v-x*i-y*j-z*k,w*i+x*v+y*k-z*j,w*j-x*k+y*v+z*i,w*k+x*j-y*i+z*v)
def rotate(q,v): return mul(mul(q,(0.,*v)),inv(q))[1:]
def axis_angle(axis,angle):
    a=unit(axis); s=math.sin(angle/2)
    return (math.cos(angle/2),*(x*s for x in a))
def distance(a,b): return 2*math.acos(max(0.,min(1.,abs(dot(unit(a),unit(b))))))
def mean(qs):
    ref=qs[0]; out=[0.]*4
    for q in qs:
        s=1 if dot(q,ref)>=0 else -1
        out=[x+s*y for x,y in zip(out,q)]
    return unit(out)
def lowering_tilt(ref, lower):
    """Shortest horizontal-axis rotation matching the measured gravity change."""
    relative = unit(mul(lower, inv(ref)))
    up = (0., 0., 1.)
    # Express the final vertical in the T-pose frame. A yaw about world Z
    # at the end of the movement cancels because it leaves vertical unchanged.
    vertical = rotate(inv(relative), up)
    axis = cross(vertical, up)
    degrees = math.degrees(math.atan2(norm(axis), vertical[2]))
    return axis, degrees


def heading(ref, lower, side):
    axis, degrees = lowering_tilt(ref, lower)
    if not 25 <= degrees <= 75:
        raise ValueError('Góc nghiêng %.1f°, cần 25–75° so với T-pose.' % degrees)
    yaw = (math.pi/2 if side=='L' else -math.pi/2) - math.atan2(axis[1], axis[0])
    return axis_angle((0,0,1), yaw), degrees


def delta(q,ref,mapping): return unit(mul(mul(mapping,mul(q,inv(ref))),inv(mapping)))

