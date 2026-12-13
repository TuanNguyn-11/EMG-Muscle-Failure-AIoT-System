import uPlot from 'uplot';

type Point = [number, number];
type PoseSample = {
  imu_angle:number; device_time:number; host_ms:number; sample_ms:number;
  session:string; preparing:boolean; calibration:number; gaps:number;
};
const STEP = 20;
const WINDOW = 10000;

// Interpolate only between nearby measured points, never across missing data.
function at(points:Point[], t:number):number|null {
  let lo=0, hi=points.length;
  while (lo<hi) {
    const mid=(lo+hi)>>>1;
    if (points[mid]![0]<t) lo=mid+1; else hi=mid;
  }
  const b=points[lo], a=points[lo-1];
  if (b && b[0]===t) return b[1];
  if (!a || !b || b[0]-a[0]>160) return null;
  return a[1]+(b[1]-a[1])*(t-a[0])/(b[0]-a[0]);
}

// Match 2 s of motion. Reject weak movement and ambiguous matches.
export function estimateLag(imu:Point[], model:Point[], end:number):number|null {
  const input:number[]=[], output:number[]=[];
  for (let i=0;i<126;i++) {
    const t=end-(125-i)*STEP;
    const v=at(imu,t);
    if (v===null) return null;
    input.push(v);
    if (i>=25) {
      const w=at(model,t);
      if (w===null) return null;
      output.push(w);
    }
  }
  if (Math.max(...output)-Math.min(...output)<10) return null;
  const mean=output.reduce((a,b)=>a+b,0)/output.length;
  const scores:number[]=[];
  for (let delay=0;delay<=25;delay++) {
    const part=input.slice(25-delay,126-delay);
    if (Math.max(...part)-Math.min(...part)<10) {scores.push(-1);continue;}
    const avg=part.reduce((a,b)=>a+b,0)/part.length;
    let xx=0, yy=0, xy=0;
    part.forEach((v,i)=>{
      const x=v-avg,y=output[i]!-mean;
      xx+=x*x; yy+=y*y; xy+=x*y;
    });
    scores.push(xy/Math.sqrt(xx*yy));
  }
  const best=Math.max(...scores), index=scores.indexOf(best);
  if (best<0.9 || index===25 || scores.some((s,i)=>Math.abs(i-index)>=4 && best-s<0.008)) return null;
  return STEP*index;
}

function chart(id:string, labels:string[], unit:string, limit:number) {
  const node=document.getElementById(id)!;
  const plot=new uPlot({
    width:node.clientWidth||500,height:190,series:[{},...labels.map((label,i)=>({
      label,stroke:i?'#c26014':'#146ba0',width:2,points:{show:false},spanGaps:false
    }))],scales:{x:{time:false,range:(_p,lo,hi)=>[Math.max(0,hi-10),Math.max(10,hi)]},
                 y:{range:()=>[0,limit]}},
    axes:[{label:'Thời gian từ khi LIVE (s)'},{label:unit}],
  },labels.length===2?[[],[],[]]:[[],[]],node);
  new ResizeObserver(()=>plot.setSize({width:node.clientWidth||500,height:190})).observe(node);
  return plot;
}

export class MotionFeedback {
  private imu:Point[]=[];
  private model:Point[]=[];
  private lag:Array<[number,number|null]>=[];
  private key='';
  private start=0;
  private deviceTime=-1;
  private offset=0;
  private bestRtt=Infinity;
  private lastDraw=0;
  private lastLag=0;
  private readonly angles=chart('feedback-angle',['Hai MPU','Mô hình 3D'],'Góc (°)',180);
  private readonly delays=chart('feedback-lag',['Độ trễ ước lượng'],'Trễ (ms)',500);
  private readonly status=document.getElementById('feedback-status')!;

  reset() {
    if (!this.key) return;
    this.key=''; this.bestRtt=Infinity;this.deviceTime=-1;
    this.imu=[];this.model=[];this.lag=[];this.lastDraw=0;this.lastLag=0;
    this.angles.setData([[],[],[]]);this.delays.setData([[],[]]);
    this.status.textContent='Chờ IMU LIVE.';
  }

  sample(p:PoseSample,sent:number,received:number) {
    const key=[p.session,p.preparing,p.calibration,p.gaps].join('/');
    const last=this.imu.at(-1);
    if (key!==this.key || (last && received-last[0]>300)) this.reset();
    if (!this.key) {this.key=key;this.start=sent;}
    const rtt=received-sent;
    if (rtt>150) {this.reset();return;}
    if (rtt<this.bestRtt) {
      this.offset=(sent+received)/2-p.host_ms;
      this.bestRtt=rtt;
    }
    const t=p.sample_ms+this.offset;
    if (p.device_time!==this.deviceTime && (!this.imu.length || t>this.imu.at(-1)![0])) {
      this.imu.push([t,p.imu_angle]);
      this.deviceTime=p.device_time;
    }
    if (received-this.lastDraw>=160) this.draw(received);
  }

  frame(t:number,angle:number) {
    const last=this.imu.at(-1);
    if (last && t-last[0]<200 && Number.isFinite(angle)) this.model.push([t,angle]);
  }

  private draw(now:number) {
    this.lastDraw=now;
    for (const points of [this.imu,this.model,this.lag]) {
      while (points.length && points[0]![0]<now-WINDOW-200) points.shift();
    }
    const end=Math.min(this.imu.at(-1)?.[0]??0,this.model.at(-1)?.[0]??0);
    if (now-this.lastLag>=300) {
      this.lastLag=now;
      const lag=now-end<=180?estimateLag(this.imu,this.model,end):null;
      this.lag.push([now,lag]);
      this.status.textContent=lag===null?'Chưa đủ chuyển động hoặc dữ liệu để ước lượng.':
        'Độ trễ bám chuyển động ≈ '+lag+' ms';
    }
    const x:number[]=[],a:(number|null)[]=[],b:(number|null)[]=[];
    for(let t=Math.max(this.start,now-WINDOW);t<=now;t+=STEP) {
      x.push((t-this.start)/1000);a.push(at(this.imu,t));b.push(at(this.model,t));
    }
    this.angles.setData([x,a,b]);
    this.delays.setData([this.lag.map(p=>(p[0]-this.start)/1000),this.lag.map(p=>p[1])]);
  }
}
