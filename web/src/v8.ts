import './styles.css';
import {MotionFeedback} from './motionFeedback';
import {Analysis} from './v8Analysis';
import {Arm3D} from './scene/arm3d';
import {StreamChart} from './charts';
const el=(id:string)=>document.getElementById(id)!;
const value=(id:string)=>(el(id) as HTMLInputElement).value;
const disable=(id:string,off:boolean)=>{(el(id) as HTMLButtonElement).disabled=off};
const fmt=(n:unknown)=>typeof n==='number'?n.toLocaleString('vi-VN',{maximumFractionDigits:2}):n==null?'—':String(n);
const keys=['Rep','ROMDeg','PeakDeg','AscentSec','DescentSec','MeanAscentVelocityDegSec','PeakRMS','RMS','MAV','MNF','MDF','ROMStatus','Valid','Assessment','Evidence','Reasons','ModelLevel'];
for(const s of ['Rep','ROM °','Đỉnh °','Gập (s)','Duỗi (s)','Tốc độ gập °/s','RMS đỉnh','RMS','MAV','MNF Hz','MDF Hz','Biên độ','EMG hợp lệ','Đánh giá','Bằng chứng','Lý do','Mức AI']){
 const th=document.createElement('th');th.textContent=s;el('columns').append(th);
}
const plots=['raw','filtered'].map((id)=>new StreamChart(el(id),{color:'--color-emg',showX:true,yRange:(lo,hi)=>[Math.min(lo,0),Math.max(hi,1)]}));
const analysis=new Analysis();
let live=false;
let rig:Arm3D | undefined;
try{rig=new Arm3D(el('rig'),true)}catch{el('rig').textContent='WebGL chưa khả dụng trên trình duyệt này.'}
const feedback = new MotionFeedback();
if (rig) rig.onRenderedAngle = (t,a) => feedback.frame(t,a);
const embedded = window.parent !== window && location.search === '?embedded';
function tellTeam(type: string, data: object) {
  if (embedded) window.parent.postMessage({ source: 'emg-v8', type, ...data }, location.origin);
}
if (embedded) {
  document.querySelector<HTMLElement>('.app-header')!.hidden = true;
  const lab = document.querySelector<HTMLElement>('main.lab')!;
  new ResizeObserver(() => tellTeam('height', { height: Math.ceil(lab.getBoundingClientRect().height) + 4 })).observe(lab);
}
const local = location.hostname === '127.0.0.1' && !import.meta.env.DEV && location.protocol === 'http:';
const bridge = local ? location.origin : 'http://127.0.0.1:8765';
let connected = false;
let active = false;
let currentSession = '';
let currentFolder = '';
let starting = false;
el('bridge-guide').textContent = 'Trên máy cắm CH340, mở terminal ở thư mục dự án và chạy lệnh bên dưới. Nếu trình duyệt hỏi quyền truy cập mạng cục bộ, hãy cho phép trang của nhóm.';
el('bridge-cmd').textContent = String.raw`.\.venv\Scripts\python.exe device\web_server.py` +
  (local ? '' : ' --allow-origin ' + location.origin);

async function api(endpoint: string, body?: object) {
  const response = await fetch(bridge + '/api/' + endpoint, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(12000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || response.statusText);
  return data;
}
function disconnected() {
  connected = live = active = false;
  feedback.reset();
  el('bridge-status').textContent = 'Chưa kết nối được dịch vụ trên máy này.';
  el('state').textContent = 'Chưa có dữ liệu mới. Kiểm tra terminal, tên miền cho phép và quyền mạng cục bộ, rồi kết nối lại.';
  for (const id of ['start','ports','emg','stop','quick','borg','tpose','lower','forward','reset']) disable(id,true);
  disable('connect',false);
  el('download').hidden = true;
  rig?.setPose(null);
  tellTeam('offline', {});
}
async function ports() {
  const ports: string[] = await api('ports');
  const select = el('port') as HTMLSelectElement;
  const selected = select.value;
  select.replaceChildren(...ports.map(s => new Option(s, s)));
  if (ports.includes(selected)) select.value = selected;
  if (!ports.length) select.append(new Option('Chưa thấy cổng', ''));
  disable('start', !connected || active || starting || (value('mode') === 'live' && !select.value));
}
async function connect() {
  disable('connect',true);
  el('bridge-status').textContent = 'Đang kết nối…';
  try {
    const health = await api('health');
    if (health.protocol !== 'emg-team-v8' || health.version !== 1) throw new Error('Sai phiên bản dịch vụ.');
    await ports();
    connected = true;
    el('err').textContent = '';
    el('bridge-status').textContent = 'Đã kết nối dịch vụ đo trên máy này';
    el('state').textContent = 'Sẵn sàng';
    finalSession = null;
    disable('ports',false);
  } catch (error) { disconnected(); el('err').textContent = String(error); }
}
async function command(name: string, body: object = {}) {
  const feedback = el(['tpose','lower','forward','quick','reset'].includes(name) ? 'ack' : 'err');
  if (name === 'start') { starting = true; disable('start',true); }
  try {
    feedback.textContent = '';
    const result = await api(name, name === 'start' ? body : { ...body, session: currentSession });
    feedback.textContent = result.message ?? '';
    if (name === 'start') {
      currentSession = result.session;
      finalSession = null;
      el('download').hidden = true;
      tellTeam('started',{session:result.session, mode:value('mode')});
    }
  } catch (error) { feedback.textContent = error instanceof Error ? error.message : String(error); }
  finally { starting = false; }
}
el('connect').onclick = connect;
disable('connect',false);
el('ports').onclick = () => void ports().catch(error => {el('err').textContent = String(error)});
el('start').onclick = () => command('start', {mode:value('mode'),port:value('port'),subject:value('subject'),
  load:value('load') === '' ? null : Number(value('load'))});
el('emg').onclick=()=>command('emg');
el('stop').onclick=()=>command('stop');el('quick').onclick=()=>command('quick');el('borg').onclick=()=>command('borg',{score:Number(value('score'))});
const steps=['tpose','lower','forward'] as const;
for(const cmd of [...steps,'reset'])el(cmd).onclick=()=>command(cmd);
function calibration(state:string){
 steps.forEach((cmd,i)=>disable(cmd,!live||state!=='STEP'+(i+1)));
 disable('reset',!live);
}
const guidance:Record<string,string>={
 STALE:'Chưa có cặp IMU mới và hợp lệ. Kiểm tra trạng thái bắp tay và cẳng tay.',
 BIAS:'Giữ yên để hai MPU ổn định.',
 STEP1:'Bước 1 · Dang tay phải ngang vai sang bên ở tư thế chữ T, duỗi khuỷu, giữ yên rồi bấm 1.',
 STEP2:'Bước 2 · Từ tư thế chữ T, hạ cả tay thẳng sang bên về phía hông. Giữ khuỷu duỗi, đợi tay đứng yên rồi bấm 2.',
 STEP3:'Bước 3 · Trở lại T-pose, đưa cả tay thẳng ra trước ngang vai, lòng bàn tay úp, giữ yên rồi bấm 3.'};
async function pose() {
  try {
    if (!connected || !active || document.hidden) return;
    const sent = performance.now();
    const session = currentSession;
    const p = await api('pose');
    if (!active || currentSession !== session || document.hidden) return;
    if (p.state === 'LIVE' && p.session === session && Number.isFinite(p.imu_angle)) {
      feedback.sample(p, sent, performance.now());
    } else feedback.reset();
    rig?.setPose(p.state === 'LIVE' ? [p.upper, p.fore] : null);
    calibration(p.state);
    el('pose').textContent = guidance[p.state] ?? (p.state ? p.state + ' · ' + p.message : '');
    const angles = el('lower-angles');
    angles.hidden = !p.lower_angles && !p.reference_hint;
    if (p.reference_hint) angles.textContent = p.reference_hint;
    if (p.lower_angles) {
      const [upper, fore] = p.lower_angles;
      angles.textContent = `Bắp tay ${Math.round(upper)}° · Cẳng tay ${Math.round(fore)}° so với tư thế chữ T. Khoảng nhận 25–75°, lệch nhau tối đa 15°.`;
    }
  } catch {
    feedback.reset();
    rig?.setPose(null);
    calibration('');
    el('lower-angles').hidden = true;
    el('pose').textContent = 'Mất kết nối dịch vụ đo.';
  } finally {
    setTimeout(pose, connected && active && !document.hidden ? 40 : 300);
  }
}
const metrics=['Thời gian (s)','Góc khuỷu (°)','RMS (ADC)','MAV (ADC)','MDF (Hz)','MNF (Hz)','Số rep'];
const numbers=metrics.map(s=>{const d=document.createElement('div');d.append(s);const b=document.createElement('strong');b.textContent='—';d.append(b);el('stats').append(d);return b});
let lastTrace:number[][]=[[],[],[]], lastTime=1;
function drawTrace(){
 const span=value('range')==='recent'?10:lastTime;
 plots.forEach((plot,i)=>plot.draw([lastTrace[0]!,lastTrace[i+1]!],lastTime,span));
}
el('range').onchange=drawTrace;
let finalSession:string|null=null;
async function refresh(){
 try{if(!connected)return; const s=await api('state?'+analysis.query()+'&final='+encodeURIComponent(finalSession??''));if(s.unchanged)return;
 active=Boolean(s.active);currentSession=s.session??'';currentFolder=s.folder??'';
 live=active&&s.mode==='live'&&Boolean(s.preparing);
 disable('emg',!s.emgReady);
 disable('start',active||starting||(value('mode')==='live'&&!value('port')));
 if(!active){feedback.reset();calibration('');el('pose').textContent='';el('lower-angles').hidden=true;rig?.setPose(null);}
 tellTeam('state',{session:currentSession,mode:s.mode,active,failed:!!s.error,created:s.created,
   duration:s.time,angle:s.angle,features:s.features,reps:s.reps,quality:s.quality,stage:s.stage});
 disable('stop',!s.active);disable('quick',!live);disable('borg',!s.active||s.mode!=='live'||!s.reps?.at(-1)?.Valid);
 if(!s.mode){el('state').textContent='Sẵn sàng';el('download').hidden=true;}
 if(s.mode){
 el('state').textContent=(s.mode==='demo'?'MÔ PHỎNG':'ESP32')+' · '+(s.error||(!s.active?'Đã kết thúc':s.stage+' · '+s.message));
 if(s.active || finalSession!==s.session){
 const angle=analysis.update(s),span=Math.max(1,s.time??1);
 [s.time,angle,s.features.RMS,s.features.MAV,s.features.MDF,s.features.MNF,s.reps.length].forEach((v,i)=>numbers[i]!.textContent=fmt(v));
 lastTrace=s.trace;lastTime=span;drawTrace();
 el('detail').replaceChildren(...Object.entries(s.features).map(([key,val])=>{
   const cell=document.createElement('div');cell.append(key);
   const n=document.createElement('strong');n.textContent=fmt(val);cell.append(n);return cell;
 }));
 finalSession=s.active?null:s.session;
 }
 el('reps').replaceChildren(...s.reps.map((r:Record<string,unknown>)=>{const tr=document.createElement('tr');for(const k of keys){const td=tr.insertCell();td.textContent=fmt(r[k])}return tr}));
 el('download').hidden=s.active||!s.folder;
 el('final-card').hidden = !s.summary;
 if (s.summary) {
   const m = s.summary;
   el('final-reps').textContent = 'Rep đã đếm '+fmt(m.counted_reps)+' · Có EMG hợp lệ '+fmt(m.usable_emg_reps)+
     ' · Đủ điều kiện so sánh xu hướng '+fmt(m.trend_eligible_reps)+' · Rep đầu có xu hướng RMS tăng cùng MDF giảm '+fmt(m.first_combined_trend_rep)+
     ' · Số mẫu EMG '+fmt(m.samples)+' · Tần số phân tích '+fmt(m.analysis_fs)+' Hz';
   const fit = s.rmsFit;
   const labels: Record<string,string> = {no_valid_reps:'chưa có rep hợp lệ', short_valid_run:'chuỗi rep hợp lệ quá ngắn',
     insufficient_frames:'chưa đủ khung EMG', insufficient_windows:'chưa đủ cửa sổ RMS', bad_emg:'dữ liệu EMG gián đoạn hoặc kém chất lượng',
     parallel_lines:'hai đường gần song song', outside_observed_interval:'giao điểm ngoài khoảng đo'};
   el('final-rms').textContent = 'Phân tích RMS hồi cứu · '+(fit?.status==='retrospective_candidate'
     ? 'Giao điểm ước lượng '+fmt(fit.intersection_sec)+' s trong khoảng rep '+fit.rep_range.join('–')
     : labels[fit?.status] ?? 'chưa có kết quả');
 }
 el('imu').textContent=s.orientations.map((r:(number|boolean)[]|null,i:number)=>
   (i?'Cẳng tay':'Bắp tay')+' · Roll / Pitch / Yaw (°) '+(r&&r[4]?r.slice(1,4).map(fmt).join(' / '):'—')).join('　|　');
 el('rating').textContent=s.rating;el('quality').textContent='Mẫu IMU hợp lệ (bắp tay / cẳng tay) '+s.imu.join(' / ')+' · Gói IMU thiếu '+s.imuMissing.join(' / ')+' · Mẫu FIFO bỏ qua '+s.imuDiscarded.join(' / ')+' · Mẫu EMG thiếu '+s.quality.MissingSamples+' · CRC lỗi '+s.quality.BadCRC;
 el('saved').textContent=s.folder?'Thư mục phiên đo trên máy thu · '+s.folder:'';
 }}catch(error){disconnected();el('err').textContent=String(error)}finally{setTimeout(refresh,450)}
}
el('download').onclick = async () => {
  const session = currentSession, folder = currentFolder;
  try {
    const result = await fetch(bridge + '/api/results?session=' + encodeURIComponent(session), { credentials:'omit' });
    if (!result.ok) throw new Error((await result.json()).error || result.statusText);
    const url = URL.createObjectURL(await result.blob());
    const link = document.createElement('a');
    link.href = url; link.download = folder + '.zip'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch(error) { el('err').textContent = String(error); }
};
el('mode').onchange = el('port').onchange = () => disable('start', !connected || active || (value('mode')==='live'&&!value('port')));
if (local) void connect();
void pose();
void refresh();
