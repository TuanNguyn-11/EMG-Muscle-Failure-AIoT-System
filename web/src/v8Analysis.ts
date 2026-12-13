import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';

type Value = number | null;
type Row = [number, ...Value[]];
type Columns = [number[], ...Value[][]];
type Mark = {t:number;y:number;shape:'peak'|'bottom'|'rms'};
const ink = ['#1976d2','#ce791d'];
const el = (id:string)=>document.getElementById(id)!;

function makeChart(id:string, labels:string[], yLabel:string, spectral=false){
  const node=el(id);
  let end=1, target:number|undefined, marks:Mark[]=[];
  const u=new uPlot({
    width:node.clientWidth||480,height:205,
    series:[{},...labels.map((label,i)=>({label,stroke:ink[i],width:1.6,spanGaps:false,points:{show:false}}))],
    scales:{x:{time:false,range:()=>spectral?[20,450]:[0,end]}},
    axes:[{label:spectral?'Tần số (Hz)':'Thời gian (s)',labelSize:18,size:32},{label:yLabel,labelSize:18,size:52}],
    hooks:{draw:[p=>{
      const ctx=p.ctx;ctx.save();
      const {left,top,width,height}=p.bbox;ctx.beginPath();ctx.rect(left,top,width,height);ctx.clip();
      if(target!==undefined){
        const y=p.valToPos(target,'y',true);
        ctx.strokeStyle='#9aabbc';ctx.setLineDash([5,5]);ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(left+width,y);ctx.stroke();
      }
      ctx.setLineDash([]);
      for(const m of marks){
        const x=p.valToPos(m.t,'x',true),y=p.valToPos(m.y,'y',true),r=4*devicePixelRatio;
        ctx.fillStyle=m.shape==='bottom'?'#853d71':'#304c72';ctx.beginPath();
        if(m.shape==='rms') ctx.arc(x,y,r,0,2*Math.PI);
        else {const d=m.shape==='peak'?1:-1;ctx.moveTo(x,y-d*r);ctx.lineTo(x+r,y+d*r);ctx.lineTo(x-r,y+d*r);ctx.closePath()}
        ctx.fill();
      }
      ctx.restore();
    }]},
  },labels.length===2?[[],[],[]]:[[],[]],node);
  new ResizeObserver(()=>u.setSize({width:node.clientWidth||480,height:205})).observe(node);
  return (data:uPlot.AlignedData,time:number,points:Mark[]=[],reference?:number)=>{
    end=Math.max(1,time);marks=points;target=reference;u.setData(data);
    if(id==='angle')u.setScale('y',{min:-20,max:200});
  };
}

function drawWaterfall(rows:[number,number[]][], now:number, hop:number, frequencies:number[]){
  const canvas=el('waterfall') as HTMLCanvasElement;
  const ctx=canvas.getContext('2d')!;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  if(!rows.length||!frequencies.length){el('scale').textContent='';return}
  const end=Math.max(1,now),start=Math.max(0,end-60);
  const max=Math.max(...rows.map(r=>Math.max(...r[1]))),min=max-60;
  const left=48,top=8,width=580,height=151;
  const dh=height/frequencies.length;
  for(const [t,bins] of rows){
    const x=left+(t-start)/(end-start)*width;
    if(x<left||x>=left+width)continue;
    bins.forEach((v,i)=>{
      const k=Math.max(0,Math.min(1,(v-min)/60));
      ctx.fillStyle='hsl('+(235-200*k)+' 75% '+(15+45*k)+'%)';
      ctx.fillRect(x,top+height-(i+1)*dh,Math.min(left+width-x,Math.max(1,hop/(end-start)*width)),Math.ceil(dh));
    });
  }
  ctx.font='14px sans-serif';ctx.fillStyle='#35475d';
  ctx.fillText(Math.round(frequencies.at(-1)!)+' Hz',0,18);ctx.fillText(Math.round(frequencies[0]!)+' Hz',0,158);
  ctx.fillText(start.toFixed(1)+' s',left,181);ctx.fillText(end.toFixed(1)+' s',width-4,181);
  el('scale').textContent='Màu lạnh → nóng: '+min.toFixed(0)+' đến '+max.toFixed(0)+' dB (tham chiếu 1 ADC²/Hz).';
}

export class Analysis {
  private angle=makeChart('angle',['Khuỷu','Lệch bắp tay'],'Độ');
  private amplitude=makeChart('amplitude',['RMS','MAV'],'ADC');
  private frequency=makeChart('frequency',['MNF','MDF'],'Hz');
  private psd=makeChart('psd',['PSD Welch'],'ADC²/Hz',true);
  private angles:Columns=[[],[],[]];
  private trends:Columns=[[],[],[],[],[]];
  private spectra:[number,number[]][]=[];
  private session='';
  private angleTime=-1;
  private featureTime=-1;
  query(){return new URLSearchParams({session:this.session,angle:String(this.angleTime),feature:String(this.featureTime)}).toString()}
  update(s:{session:string;trajectory:[number,Value,Value,boolean][];trends:Row[];waterfall:[number,number[]][];spectrum:[number[],number[]];reps:Record<string,number|null>[];time:number;hop:number;gap:number;target:number;window:Value}){
    if(this.session!==s.session){
      this.angles=[[],[],[]];this.trends=[[],[],[],[],[]];this.spectra=[];
      this.angleTime=this.featureTime=-1;this.session=s.session;
    }
    const append=(data:Columns,row:Row)=>{
      data[0].push(row[0]);for(let i=1;i<data.length;i++) (data[i] as Value[]).push(row[i]??null);
    };
    for(const [t,a,b,ok] of s.trajectory){
      if(this.angleTime>=0&&t-this.angleTime>s.gap)append(this.angles,[(this.angleTime+t)/2,null,null]);
      append(this.angles,[t,ok?a:null,ok?b:null]);this.angleTime=t;
    }
    for(const r of s.trends){
      if(this.featureTime>=0&&r[0]-this.featureTime>1.6*s.hop)append(this.trends,[(this.featureTime+r[0])/2,null,null,null,null]);
      append(this.trends,r);this.featureTime=r[0];
    }
    this.spectra=this.spectra.concat(s.waterfall).filter(r=>r[0]>=s.time-60);
    const marks:Mark[]=[],peaks:Mark[]=[];
    for(const r of s.reps){
      if(r.PeakSec!=null&&r.PeakDeg!=null)marks.push({t:r.PeakSec,y:r.PeakDeg,shape:'peak'});
      if(r.EndSec!=null&&r.EndDeg!=null)marks.push({t:r.EndSec,y:r.EndDeg,shape:'bottom'});
      if(r.PeakRMSSec!=null&&r.PeakRMS!=null)peaks.push({t:r.PeakRMSSec,y:r.PeakRMS,shape:'rms'});
    }
    this.angle(this.angles,s.time,marks,s.target);
    this.amplitude([this.trends[0],this.trends[1]!,this.trends[2]!],s.time,peaks);
    this.frequency([this.trends[0],this.trends[3]!,this.trends[4]!],s.time);
    this.psd(s.spectrum,s.time);
    drawWaterfall(this.spectra,s.time,s.hop,s.spectrum[0]);
    el('window').textContent=s.window==null?'Chờ cửa sổ EMG đầu tiên':'Cửa sổ kết thúc ở '+s.window.toFixed(2)+' s';
    return this.angles[1]?.at(-1)??null;
  }
}
