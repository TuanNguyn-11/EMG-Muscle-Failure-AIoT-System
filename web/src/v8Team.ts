// The monitor iframe and the team app share an origin. Only the parent owns the Firebase account.
import { onDisconnect, onValue, ref, remove, serverTimestamp, set, type Unsubscribe } from 'firebase/database';
import { db } from './firebase';
import { getUser } from './session';

type Metric = number | null;
type Rep = Record<string, string | number | boolean | null>;
type Live = {session:string; mode:string; active:boolean; failed:boolean; created:string; duration:number;
  angle:Metric; features:Record<string,Metric>; reps:Rep[]; stage:string; quality:Record<string,number|boolean>};
type Saved = { startedAt:number; duration:number; repCount:number; validCount:number; quality:Live['quality']; reps?:Rep[] };

const byId = <T extends HTMLElement>(id:string) => document.getElementById(id) as T;
const selector = byId<HTMLSelectElement>('monitor-source');
const share = byId<HTMLInputElement>('v8-share');
const save = byId<HTMLButtonElement>('v8-save');
const status = byId('v8-cloud-status');
let frame: HTMLIFrameElement | undefined;
let owner: string | undefined;
let latest: Live | undefined;
let ownedSession = '';
let published = '';
let writingLive = false;
let lastSend = 0;
let saving = false;
let savedId = '';
let teamLoaded = false;
let connected = false;
onValue(ref(db,'.info/connected'), snap => {connected = snap.val() === true;});

function controls() {
  const own = !!latest && latest.mode === 'live' && latest.session === ownedSession && !!owner;
  share.disabled = !own || !latest?.active;
  save.disabled = !own || !!latest?.active || !!latest?.failed || !latest?.created || saving || savedId === ownedSession;
  selector.disabled = selector.value === 'v8' ? !!latest?.active : byId<HTMLButtonElement>('fake').disabled;
  byId('source-note').textContent = selector.disabled ? 'Kết thúc phiên trước khi đổi nguồn.' : '';
}
async function clearLive() {
  const path = published;
  published = '';
  if (path) {
    try {
      const node = ref(db,path);
      await remove(node);
      await onDisconnect(node).cancel();
    } catch { /* onDisconnect also removes the entry if the network was lost */ }
  }
}
async function publish(s: Live) {
  if (writingLive || !connected || !owner || Date.now()-lastSend < 2000) return;
  const path = 'users/' + owner + '/v8Live/' + s.session;
  writingLive = true;
  lastSend = Date.now();
  try {
    if (published !== path) {
      await onDisconnect(ref(db,path)).remove();
      if (!share.checked || !latest?.active || latest.session !== s.session || owner !== getUser()?.uid) return;
      published = path;
    }
    await set(ref(db,path), {at:serverTimestamp(), duration:s.duration, reps:s.reps.length, angle:s.angle,
      rms:s.features.RMS, mav:s.features.MAV, mnf:s.features.MNF, mdf:s.features.MDF});
  } catch {
    status.textContent = 'Không chia sẻ được chỉ số. Kiểm tra kết nối Firebase.';
  } finally { writingLive = false; }
}
share.onchange = () => {
  status.textContent = share.checked ? 'Chia sẻ khi có kết nối Firebase. HLV xem tại Lịch sử của học viên.' : '';
  if (!share.checked) void clearLive();
};
save.onclick = async () => {
  const s = latest, uid = getUser()?.uid;
  if (save.disabled || !s || !uid || uid !== owner || ownedSession !== s.session) return;
  if (!connected) {status.textContent='Chưa kết nối Firebase. Hãy thử lưu lại khi có mạng.';return;}
  saving = true; controls(); status.textContent = 'Đang lưu phiên lên Firebase…';
  try {
    const record: Saved = {startedAt:Date.parse(s.created), duration:s.duration, repCount:s.reps.length,
      validCount:s.reps.filter(r => r.Valid === true).length, quality:s.quality, reps:s.reps};
    await set(ref(db,'users/' + uid + '/v8Sessions/' + s.session),record);
    if (uid === owner && s.session === latest?.session) {
      savedId = s.session;
      status.textContent = 'Đã lưu kết quả từng rep vào Lịch sử.';
    }
  } catch { if (uid === owner) status.textContent = 'Lưu thất bại. Dữ liệu vẫn ở máy thu, có thể thử lại.'; }
  finally { saving = false; controls(); }
};

window.addEventListener('message', e => {
  if (!frame || e.source !== frame.contentWindow || e.origin !== location.origin || e.data?.source !== 'emg-v8') return;
  const msg = e.data;
  if (msg.type === 'height') {
    if (Number.isFinite(msg.height)) frame.style.height = Math.min(Math.max(msg.height,600),100000) + 'px';
    return;
  }
  if (msg.type === 'started' && owner) {
    ownedSession = msg.mode === 'live' ? msg.session : '';
    sessionStorage.setItem('v8.session.'+owner,ownedSession);
    share.checked = false; savedId = ''; status.textContent = ''; void clearLive();
  } else if (msg.type === 'offline') {
    latest = undefined; share.checked = false; void clearLive();
  } else if (msg.type === 'state') {
    latest = msg as Live;
    if (latest.active && latest.mode === 'live' && latest.session === ownedSession && share.checked) void publish(latest);
    else if (!latest.active || latest.session !== ownedSession) {share.checked = false; void clearLive();}
  }
  controls();
});

function source() {
  const v8 = selector.value === 'v8';
  document.body.dataset.monitorSource = selector.value;
  byId('v8-host').hidden = !v8;
  byId('team-host').hidden = v8;
  if (v8 && !frame) {
    frame = document.createElement('iframe');
    frame.title = 'Đo EMG và chuyển động khuỷu tay v8';
    frame.src = './v8.html?embedded';
    byId('v8-slot').replaceChildren(frame);
  }
  if (!v8 && !teamLoaded) {
    teamLoaded = true;
    void import('./live').catch(() => {teamLoaded=false; byId('source-note').textContent='Chưa tải được màn hình Firebase.';});
  }
  controls();
}
selector.onchange = () => {
  const fake = byId<HTMLButtonElement>('fake');
  if (selector.value === 'v8' && fake.hasAttribute('data-on') && !fake.disabled) fake.click();
  source();
};
new MutationObserver(controls).observe(byId('fake'),{attributes:true,attributeFilter:['disabled']});

export function showMonitor(visible:boolean, uid?:string) {
  if (uid !== owner) {
    void clearLive();
    frame?.remove(); frame = undefined; latest = undefined; savedId = ''; share.checked = false;
    owner = uid; selector.value='v8'; status.textContent='';
    ownedSession = uid ? sessionStorage.getItem('v8.session.' + uid) ?? '' : '';
  }
  if (visible && uid) source();
}

const fmt = (n:unknown) => typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('vi-VN',{maximumFractionDigits:2}) : '—';
const columns = [['Rep','Rep'],['ROMDeg','ROM (°)'],['AscentSec','Gập (s)'],['DescentSec','Duỗi (s)'],
  ['RMS','RMS (ADC)'],['MAV','MAV (ADC)'],['MNF','MNF (Hz)'],['MDF','MDF (Hz)'],['ROMStatus','Biên độ'],
  ['Assessment','Đánh giá'],['Evidence','Bằng chứng'],['Reasons','Chất lượng'],['ModelLevel','Mô hình']] as const;
function historyItem(s:Saved) {
  const item=document.createElement('details'), title=document.createElement('summary');
  title.textContent=new Date(s.startedAt).toLocaleString('vi-VN')+' · '+fmt(s.duration)+' s · '+s.repCount+' rep · '+s.validCount+' rep có EMG hợp lệ';
  item.append(title);
  const rows = Object.values(s.reps ?? {});
  if (rows.length) {
    const div=document.createElement('div'), table=document.createElement('table');
    div.className='scroll';
    const head=table.createTHead().insertRow();
    for (const [,label] of columns) {const h=document.createElement('th');h.textContent=label;head.append(h);}
    const body=table.createTBody();
    for (const rep of rows) {
      const tr=body.insertRow();
      for(const [key] of columns) {
        const v=rep[key];
        tr.insertCell().textContent=typeof v==='number'?fmt(v):String(v??'—');
      }
    }
    div.append(table); item.append(div);
  }
  return item;
}

type Shared = {at:number;duration:number;angle?:number;rms?:number;mav?:number;mnf?:number;mdf?:number;reps:number};
let historyOwner: string | undefined;
let unsub: Unsubscribe[]=[];
let shared: Shared[]=[];
let shareError = false;
let timer: number | undefined;
function renderShared() {
  const rows=shared.filter(s => Math.abs(Date.now()-s.at)<15000);
  byId('v8-live-read').textContent = shareError ? 'Không đọc được trạng thái chia sẻ.' : rows.length ? rows.map(s =>
    'Đang đo · '+fmt(s.duration)+' s · '+fmt(s.angle)+'° · RMS '+fmt(s.rms)+' ADC · MAV '+fmt(s.mav)+' ADC · MNF '+fmt(s.mnf)+' Hz · MDF '+fmt(s.mdf)+' Hz · '+s.reps+' rep').join(' | ') : 'Chưa có phiên đang chia sẻ trực tiếp.';
}
export function showV8History(uid?:string) {
  if(uid===historyOwner) return;
  unsub.forEach(stop=>stop());unsub=[];window.clearInterval(timer);
  historyOwner=uid;shared=[];shareError=false;
  const list=byId('v8-history-list');list.replaceChildren();renderShared();
  if (!uid) return;
  list.textContent='Đang tải phiên v8…';
  unsub.push(onValue(ref(db,'users/'+uid+'/v8Sessions'),snap=>{
    const records=Object.values((snap.val()??{}) as Record<string,Saved>).sort((a,b)=>b.startedAt-a.startedAt);
    list.replaceChildren(...records.map(historyItem));
    if(!records.length)list.textContent='Chưa có phiên v8 đã lưu.';
  },()=>{list.textContent='Không đọc được lịch sử v8 của tài khoản này.';}));
  unsub.push(onValue(ref(db,'users/'+uid+'/v8Live'),snap=>{
    shared=Object.values(snap.val()??{});renderShared();
  },()=>{shareError=true;shared=[];renderShared();}));
  timer=window.setInterval(renderShared,5000);
}
