"""Three captures, atomic commit, explicit validation messages. No blocking wait."""
import math
from . import arm_math as qm

def forward_angles(ref, current, side):
    d = qm.unit(qm.mul(current, qm.inv(ref)))
    if d[0] < 0:
        d = tuple(-v for v in d)
    length = qm.norm(d[1:])
    angle = math.degrees(2 * math.atan2(length, d[0]))
    sign = 1 if side == 'R' else -1
    tilt = math.degrees(math.acos(max(-1., min(1., sign*d[3]/length)))) if length > 1e-9 else 0.
    return angle, tilt


class Calibration:
    def __init__(self):
        self.side='R';self.swap=False;self.revision=0;self.reset()
    def reset(self):self.refs=None;self.maps=None;self.pending=None;self.lower_pair=None;self.revision+=1
    def stable(self,history,now):
        # A time window supports the actual 20..50 Hz DMP stream.
        # Preserve movement, freshness and gap checks; do not require 20 samples in 0.7 s.
        frames=[f for f in history if now-1.0<=f[0]<=now]
        if not frames:
            raise ValueError('Chưa có dữ liệu đồng bộ từ hai IMU.')
        span=frames[-1][0]-frames[0][0]
        if now-frames[-1][0]>.15:
            raise ValueError('Mẫu IMU đã cũ hơn 150 ms. Chờ dữ liệu mới rồi thử lại.')
        if len(frames)<10 or span<.75:
            raise ValueError('Giữ yên khoảng 1 giây rồi bấm lại. Mới có %d mẫu trong %.2f s, cần ít nhất 10 mẫu và 0,75 s.'%(len(frames),span))
        gap=max(b[0]-a[0] for a,b in zip(frames,frames[1:]))
        if gap>.12:
            raise ValueError('Dữ liệu IMU bị ngắt %.0f ms. Giữ yên và thử lại.'%(gap*1000))
        out=[]
        for i in ((2,1) if self.swap else (1,2)):
            qs=[f[i] for f in frames];q=qm.mean(qs)
            spread=math.degrees(max(qm.distance(q,v) for v in qs))
            if spread>3:raise ValueError('IMU %s còn dịch chuyển (%.1f°). Giữ yên thêm 1 giây.'%('0x68' if i==1 else '0x69',spread))
            # Check orientation rate and measured DMP FIFO acceleration magnitude.
            if any(f[3+i-1]>8 or abs(f[5+i-1]-1)>.12 for f in frames):
                raise ValueError('IMU %s chưa ổn định. Giữ yên thêm 1 giây.'%('0x68' if i==1 else '0x69'))
            out.append(q)
        return out
    def capture(self,command,history,now,side,swap):
        if side not in ('L','R') or type(swap) is not bool:raise ValueError('Cau hinh khong hop le')
        if command=='reset':self.reset();return 'Da reset. Bat dau Step 1.'
        if command=='tpose':
            old=self.swap;self.swap=swap
            try:pair=self.stable(history,now)
            except Exception:self.swap=old;raise
            self.side=side;self.refs=pair;self.maps=None;self.pending=None;self.lower_pair=None;self.revision+=1
            return 'Đã lưu Bước 1. Hạ cả tay thẳng sang bên, giữ yên rồi bấm Bước 2.'
        if command=='lower':
            if self.refs is None:raise ValueError('Can Step 1 truoc.')
            if side!=self.side or swap!=self.swap:raise ValueError('Cau hinh tay da doi; thuc hien Step 1 lai.')
            pair=self.stable(history,now)
            values = []
            for label, ref, current in zip(('Bắp tay', 'Cẳng tay'), self.refs, pair):
                try:
                    values.append(qm.heading(ref, current, side))
                except ValueError as error:
                    raise ValueError(f'{label} · {error}') from error
            if abs(values[0][1]-values[1][1])>15:
                raise ValueError('Bắp tay %.1f° · Cẳng tay %.1f°. Duỗi khuỷu, giữ bàn tay và cẳng tay cùng hướng với bắp tay khi hạ.'%(values[0][1],values[1][1]))
            # Commit only after both sensors pass: a rejected capture preserves Step 1.
            self.pending=[v[0] for v in values];self.lower_pair=pair;self.maps=None;self.revision+=1
            return 'Đã lưu Bước 2 (%.1f° / %.1f°). Trở lại T-pose rồi đưa cả tay thẳng ra trước ngang vai, lòng bàn tay úp.'%(values[0][1],values[1][1])
        if command=='forward':
            if self.pending is None:raise ValueError('Can Step 1 va Step 2 truoc.')
            if side!=self.side or swap!=self.swap:raise ValueError('Cau hinh tay da doi; thuc hien Step 1 lai.')
            pair=self.stable(history,now)
            angles=[]
            for i,(q,r) in enumerate(zip(pair,self.refs)):
                d=qm.unit(qm.mul(q,qm.inv(r)))
                if d[0]<0:d=tuple(-x for x in d)
                angle=math.degrees(2*math.acos(max(-1,min(1,d[0]))))
                if not 70<=angle<=110:raise ValueError('Step 3 MPU %d: %.1f do, can 70..110 do; dua tay thang ra truoc ngang vai.'%(i,angle))
                axis=qm.unit(d[1:]);sign=1 if side=='R' else -1
                # T-pose -> forward with palm DOWN is a turn about vertical.
                if axis[2]*sign<math.cos(math.radians(8)):
                    raise ValueError('Step 3 sai truc/chieu. Tro lai T-pose, dua ca tay ra TRUOC; long ban tay up, khong gap khuyu/xoan tay.')
                angles.append(angle)
            if abs(angles[0]-angles[1])>10:raise ValueError('Step 3 hai doan lech goc >10 do; giu khuyu thang.')
            self.maps=list(self.pending);self.revision+=1
            return 'Step 3 OK: LIVE. Thu tro lai T-pose de kiem tra moc, roi thu Biceps Curl.'
        raise ValueError('Lenh khong ho tro')
    def rotations(self,pair):
        if self.swap:pair=pair[::-1]
        return [qm.delta(q,r,c) for q,r,c in zip(pair,self.refs,self.maps)]
