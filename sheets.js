/* Mizan: live two-way sync with the user's Google Sheet. No secrets here: the Client ID is public. */
(function(){
'use strict';
const CFG_KEY='mizan.cfg.v1';
const DEF={
  clientId:'405985610411-h5gl3jrdf5lpr5uj2htaggudlnvjkm1g.apps.googleusercontent.com',
  sheetId:'1vUh-oj9I_lLhLB0nlQSmK29Wnrr96ywRBACt-aH2Y9U' // the user's original sheet (approved 2026-11-28 17:01)
};
const SHEET_ORIG='1vUh-oj9I_lLhLB0nlQSmK29Wnrr96ywRBACt-aH2Y9U',SHEET_TEST='1lqXVJyiXYTBjYd-azNvkgmStjnSXYk3lHNoFjEiuNeM';
try{if(localStorage.getItem('mizan.sheetmig')!=='orig1'){const o=JSON.parse(localStorage.getItem(CFG_KEY)||'{}');delete o.sheetId;localStorage.setItem(CFG_KEY,JSON.stringify(o));localStorage.setItem('mizan.sheetmig','orig1');localStorage.removeItem('mizan.cache.v1')}}catch(e){}
const T1='בקרה שנתית',T2='מאזן';
const FY_YEAR=2026,FY_MONTH=5; // fiscal year May 2026 .. April 2027
const MNAMES=['מאי','יוני','יולי','אוגוסט','ספטמבר','אוקטובר','נובמבר','דצמבר','ינואר','פברואר','מרץ','אפריל'];
const SCOPE='https://www.googleapis.com/auth/spreadsheets';
const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.appdata';
const NOTE_OWNER='ranmizrahi134@gmail.com';
const ICONS={'הכנסות':'💰','ביטוחים':'🛡️','בריאות':'🩺','חשבונות':'🧾','רכב':'🚗','קניות':'🛒','הלוואות':'🏦','תקשורת':'📱','לימודים':'🎓','בילויים':'🍽️','חו"ל':'✈️','חדר כושר':'🏋️','טיפוח':'💈','ביגוד והנעלה':'👕','שונות':'🎁','ביט':'📲','מזומן ללא מעקב':'💵'};
const PAL=['#ef4444','#f97316','#f59e0b','#84cc16','#14b8a6','#0ea5e9','#6366f1','#a855f7','#ec4899','#64748b','#10b981','#e11d48','#eab308','#06b6d4'];
const ALIAS={'ספר':'תספורת'};

/* ---------- cell term helpers (a month cell is a running sum like =150+150-50) ---------- */
function parseCell(v){
  if(v===''||v==null)return{ok:true,terms:[],plain:true};
  if(typeof v==='number')return{ok:true,terms:[v],plain:true};
  const raw=String(v).trim();
  const s=raw.replace(/^=/,'').replace(/\s+/g,'');
  if(s==='')return{ok:true,terms:[],plain:true};
  if(!/^[+-]?\d+(\.\d+)?([+-]\d+(\.\d+)?)*$/.test(s))return{ok:false,raw};
  return{ok:true,terms:s.match(/[+-]?\d+(\.\d+)?/g).map(Number),plain:raw[0]!=='='};
}
function buildCell(terms,plain){
  if(!terms.length)return '';
  if(terms.length===1&&plain)return terms[0];
  return '='+terms.map((t,i)=>(t<0?'-'+(-t):(i?'+':'')+t)).join('');
}
const r2=x=>Math.round(x*100)/100;
const sumT=a=>r2(a.reduce((s,x)=>s+x,0));
function removeTerm(terms,x){const i=terms.lastIndexOf(x);if(i<0)return null;return terms.slice(0,i).concat(terms.slice(i+1))}
function replaceTerm(terms,a,b){const i=terms.lastIndexOf(a);if(i<0)return null;const t=terms.slice();t[i]=b;return t}
window.__cell={parseCell,buildCell,removeTerm,replaceTerm};

/* ---------- state ---------- */
let PENDING=false,SM=false,TOK=null,TOKDRIVE=false,TOKEXP=0,GIS=null,SNAP=null,CELLS={},LAY=null,BUSY=false,syncT=null,pollT=null,hiddenAt0=0;
const cfg=()=>{try{return Object.assign({},DEF,JSON.parse(localStorage.getItem(CFG_KEY)||'{}'))}catch(_){return{...DEF}}};
const saveCfg=c=>localStorage.setItem(CFG_KEY,JSON.stringify(c));
const A1=(sh,a)=>"'"+sh+"'!"+a;
const colL=i=>String.fromCharCode(65+i);
const lastDay=(y,m)=>new Date(y,m,0).getDate();
const monthCol=k=>{const[y,m]=k.split('-').map(Number);const i=(y-FY_YEAR)*12+(m-FY_MONTH);return(i<0||i>11)?-1:4+i};
const colMonth=c=>{const i=c-4;const m0=FY_MONTH-1+i;const y=FY_YEAR+Math.floor(m0/12);const m=m0%12+1;return y+'-'+String(m).padStart(2,'0')};
const monthEnd=k=>{const[y,m]=k.split('-').map(Number);return k+'-'+String(lastDay(y,m)).padStart(2,'0')};
const lab=(g,r,c)=>String((g[r]||[])[c]??'').trim();
const num=v=>typeof v==='number'?v:(parseFloat(v)||0);

/* ---------- Google auth + Sheets API ---------- */
function loadGIS(){
  if(window.google&&google.accounts&&google.accounts.oauth2)return Promise.resolve();
  if(GIS)return GIS;
  GIS=new Promise((res,rej)=>{const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;s.onload=res;s.onerror=()=>{GIS=null;rej(new Error('לא ניתן לטעון את Google'))};document.head.appendChild(s)});
  return GIS;
}
let tokClient=null,tokWait=null;
function requestToken(prompt){
  return new Promise((res,rej)=>{
    try{
      if(!tokClient)tokClient=google.accounts.oauth2.initTokenClient({client_id:cfg().clientId,scope:SCOPE+' '+DRIVE_SCOPE,include_granted_scopes:true,hint:NOTE_OWNER,callback:r=>{
        if(r&&r.access_token&&(r.scope||'').split(' ').includes(SCOPE)){TOK=r.access_token;TOKDRIVE=(r.scope||'').split(' ').includes(DRIVE_SCOPE);TOKEXP=Date.now()+((+r.expires_in||3600)-60)*1000;tokWait&&tokWait.res();tokWait=null}
        else{tokWait&&tokWait.rej(new Error((r&&r.error)||'ההתחברות נכשלה'));tokWait=null}},
        error_callback:e=>{tokWait&&tokWait.rej(new Error(e&&e.type||'ההתחברות בוטלה'));tokWait=null}});
      tokWait={res,rej};tokClient.requestAccessToken({prompt});
    }catch(e){rej(e)}
  });
}
function askReconnect(){ // needs a user tap so the popup is allowed
  return new Promise((res,rej)=>{
    const s=sheet(`<h2>התחברות מחדש</h2><div class="note">החיבור ל-Google פג. כדי לסנכרן הערות, אפשר לאשר ל-Google גישה לנתוני מאזן ב-Drive.</div><button class="btn" id="rc1">התחבר עם Google</button><button class="btn sec2" id="rc2">ביטול</button>`,s=>{
      $('#rc1').onclick=async()=>{try{await requestToken('');closeSheet();res()}catch(e){toast(e.message)}};
      $('#rc2').onclick=()=>{closeSheet();rej(new Error('בוטל'))};});
  });
}
async function ensureToken(){if(TOK&&Date.now()<TOKEXP)return;await loadGIS();await askReconnect()}
async function api(path,opt,retry){
  await ensureToken();
  const url='https://sheets.googleapis.com/v4/spreadsheets/'+cfg().sheetId+path;
  const r=await fetch(url,Object.assign({},opt,{headers:Object.assign({'Authorization':'Bearer '+TOK,'Content-Type':'application/json'},opt&&opt.headers)}));
  if(r.status===401&&!retry){TOK=null;return api(path,opt,true)}
  if(!r.ok){let m='';try{m=(await r.json()).error.message}catch(_){}
    throw new Error('Google '+r.status+(m?': '+m:''))}
  return r.json();
}
const enc=encodeURIComponent;
async function getRange(range,render){const j=await api('/values/'+enc(range)+'?valueRenderOption='+render);return j.values||[]}
async function putCell(range,val){return api('/values/'+enc(range)+'?valueInputOption=USER_ENTERED',{method:'PUT',body:JSON.stringify({range,majorDimension:'ROWS',values:[[val]]})})}

/* ---------- read the sheet into the app's data model ---------- */
function layout(F){
  const hdr=F.findIndex(r=>String((r||[])[4]??'').trim()==='מאי');
  if(hdr<0)throw new Error('מבנה הגיליון השתנה (לא נמצאה שורת החודשים)');
  MNAMES.forEach((m,i)=>{if(lab(F,hdr,4+i)!==m)throw new Error('מבנה הגיליון השתנה (עמודת החודש '+m+')')});
  const find=(from,re,col)=>{for(let r=from;r<F.length;r++)if(re.test(lab(F,r,col)))return r;return -1};
  const incHdr=find(hdr+1,/^הכנסות$/,1),incEnd=find(incHdr+1,/^סה.{0,2}כ הכנסות/,1);
  const expHdr=find(incEnd+1,/^הוצאות$/,1),expEnd=find(expHdr+1,/^סה.{0,2}כ הוצאות/,1);
  const savRow=find(expEnd+1,/^חיסכון/,1);
  if([incHdr,incEnd,expHdr,expEnd,savRow].some(x=>x<0))throw new Error('מבנה הגיליון השתנה (לא נמצאו כל הקטגוריות)');
  return{hdr,incHdr,incEnd,expHdr,expEnd,savRow};
}
const BUILD='2026-12-22.5';window.MIZAN_BUILD=BUILD;
const CACHE_KEY='mizan.cache.v1',LIVE_KEY='mizan.live.v1';
const SEEN_KEY='mizan.seen.v1';
let SEENMAP=null,SEENNEW=null,SEENCNT=null;
function seenStart(){try{SEENMAP=JSON.parse(localStorage.getItem(SEEN_KEY)||'null')}catch(e){SEENMAP=null}SEENNEW=SEENMAP===null;if(SEENMAP===null)SEENMAP={};SEENCNT={};SEENCUR={}}
let SEENCUR={};
function seenOf(r,c,amount){const b=r+':'+c+':'+amount;const n=SEENCNT[b]=(SEENCNT[b]||0)+1;const key=b+'#'+n;
  let ts=SEENMAP[key];if(ts===undefined){ts=SEENNEW?0:Date.now();}SEENCUR[key]=ts;return ts}
function dispOf(ts){if(!ts)return null;const d=new Date(ts);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
function seenEnd(){try{localStorage.setItem(SEEN_KEY,JSON.stringify(SEENCUR))}catch(e){}}
// Live notes are local only. Sheets has no transaction IDs, so retain each cell's
// term order and associate a note with its exact occurrence, not the amount alone.
const NOTES_KEY='mizan.txnotes.v1';
const noteKey=(row,col,labs)=>JSON.stringify([row,col,labs]);
const sameTerms=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
function noteStore(){return JSON.parse(localStorage.getItem(NOTES_KEY)||'{}')}
function cellNotes(store,key,terms){
  const saved=store[cfg().sheetId]?.[key];
  if(!saved)return terms.map(()=> '');
  if(sameTerms(saved.terms,terms))return terms.map((_,i)=>saved.notes[i]||'');
  // External edits: match only unique surviving amounts. Duplicate identities
  // cannot safely be inferred after the cell was changed outside the app.
  return terms.map(v=>{
    const j=saved.terms.indexOf(v);
    return j>=0&&saved.terms.lastIndexOf(v)===j&&terms.indexOf(v)===terms.lastIndexOf(v)?saved.notes[j]||'':'';
  });
}
function saveCellNotes(key,terms,notes){
  if(cloudStatus==='wrong-account')throw Error('Wrong Google account for Mizan notes');
  const sid=cfg().sheetId,prior=noteStore()[sid]||{};
  const previous=cellNotes({[sid]:readNoteGroup(sid,prior)},key,terms);
  queueNote(sid,key,terms,notes,previous,prior);
}
function saveVerifiedNotes(key,terms,notes){
  try{saveCellNotes(key,terms,notes);return true}
  catch(e){toast('הסכום נשמר, אבל לא ניתן לשמור את ההערה במכשיר הזה',6000);console.error(e);return false}
}
// Notes sync uses Drive appDataFolder, never Sheets. Keep a local outbox so a
// failed or offline Drive request can never undo the amount or lose a note.
const NOTE_CLOUD_KEY='mizan.notes.drive.v1';
const cloudState=()=>JSON.parse(localStorage.getItem(NOTE_CLOUD_KEY)||'{}');
const stateFor=(s,sid)=>s[sid]||(s[sid]={cells:{},seen:{},out:{},migrated:false});
const setCloudState=s=>localStorage.setItem(NOTE_CLOUD_KEY,JSON.stringify(s));
const newer=(a,b)=>a>b;
function recordRev(s){
  const max=Math.max(Date.now(),(+String(s.rev||'0').split(':')[0]||0)+1);
  return s.rev=String(max).padStart(16,'0')+':'+crypto.randomUUID();
}
function mergeRecord(a,b){
  if(!a)return b;
  // Match occurrence indices only when the complete numeric sequence agrees.
  // Otherwise use the newer sequence; retain no guessed duplicate links.
  if(!sameTerms(a.terms,b.terms))return newer(b.shape,a.shape)?b:a;
  return{terms:a.terms,shape:newer(b.shape,a.shape)?b.shape:a.shape,
    notes:a.notes.map((v,i)=>newer(b.notes[i][0],v[0])?b.notes[i]:v)};
}
function queueNote(sid,key,terms,notes,previous,prior){
  const s=cloudState(),g=stateFor(s,sid),r=recordRev(s),a=g.cells[key];
  const agree=!!a&&sameTerms(a.terms,terms),old=agree?a.notes:terms.map(()=>['','']);
  const rs=terms.map((_,i)=>{
    const n=notes[i]||'';
    if(!a&&!n&&!previous[i])return ['',''];
    return !agree||n!==(previous[i]||'')?[r,n]:old[i];
  });
  // Do not drop older local notes on the first edit before migration.
  if(!g.migrated)migrateNotes(s,g,prior);
  const entry={terms,shape:agree?a.shape:r,notes:rs};
  g.cells[key]=entry;g.out[r]={key,entry};setCloudState(s);cloudStatus='pending';
}
function migrateNotes(s,g,original){
  if(g.migrated)return;
  for(const [key,entry] of Object.entries(original||{})){
    if(!entry.notes.some(Boolean))continue;
    const prior=g.cells[key],terms=prior?.terms||entry.terms;
    if(prior&&!sameTerms(entry.terms,terms))continue; // preserve the older local copy, but do not guess
    const id=recordRev(s),rev='0000000000000000:'+id.split(':')[1];
    const item={terms,shape:prior?.shape||rev,notes:terms.map((_,i)=>[entry.notes[i]?rev:'',entry.notes[i]||''])};
    const merged=mergeRecord(prior,item);
    if(prior&&JSON.stringify(prior)===JSON.stringify(merged))continue;
    g.cells[key]=merged;g.out[id]={key,entry:item};
  }
  g.migrated=true;
}
function readNoteGroup(sid,base){
  try{
    if(cloudStatus==='wrong-account')return {};
    const g=cloudState()[sid];if(!g)return base;
    const view={...base};
    for(const [k,v] of Object.entries(g.cells))view[k]={terms:v.terms,notes:v.notes.map(n=>n[1])};
    return view;
  }catch(_){return base}
}
let cloudBusy=false,cloudStatus='idle',cloudOwnerToken=null;
const driveNow=()=>SM&&TOK&&TOKDRIVE&&Date.now()<TOKEXP;
const DRIVE_URL='https://www.googleapis.com/drive/v3',DRIVE_UPLOAD='https://www.googleapis.com/upload/drive/v3';
const NOTE_FILE='mizan-notes-v1';
async function driveJson(base,path,token,opt){
  const r=await fetch(base+path,{signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(12000):undefined,...opt,headers:{...opt?.headers,Authorization:'Bearer '+token}});
  if(!r.ok)throw new Error('Drive '+r.status);
  return await r.json();
}
function acceptNoteRecord(k,e){
  return typeof k==='string'&&/^\[\d+,\d+,/.test(k)&&k.length<1000&&e&&Array.isArray(e.terms)&&e.terms.every(Number.isFinite)&&
    typeof e.shape==='string'&&Array.isArray(e.notes)&&e.notes.length===e.terms.length&&
    e.notes.every(n=>Array.isArray(n)&&typeof n[0]==='string'&&typeof n[1]==='string');
}
async function noteCloud(){
  if(!driveNow()||cloudBusy)return false;
  const token=TOK,sid=cfg().sheetId;
  if(!/^[\w-]{20,}$/.test(sid))return false;
  const current=()=>SM&&TOK===token&&cfg().sheetId===sid;
  cloudBusy=true;
  try{
    let changed=false;
    if(cloudOwnerToken!==token){
      const a=await driveJson(DRIVE_URL,'/about?fields=user(emailAddress)',token);
      if(!current())return false;
      if((a.user?.emailAddress||'').toLowerCase()!==NOTE_OWNER){cloudStatus='wrong-account';return true}
      cloudOwnerToken=token;
    }
    const q="name = '"+NOTE_FILE+"' and appProperties has { key='sheet' and value='"+sid+"' }";
    let page='';
    do{
      const p=new URLSearchParams({spaces:'appDataFolder',q,pageSize:100,fields:'nextPageToken,files(id)'});
      if(page)p.set('pageToken',page);
      const list=await driveJson(DRIVE_URL,'/files?'+p,token);
      if(!current())return false;
      for(const f of list.files||[]){
        if(cloudState()[sid]?.seen[f.id])continue;
        const packet=await driveJson(DRIVE_URL,'/files/'+enc(f.id)+'?alt=media',token);
        if(!current())return false;
        if(packet?.v!==1||packet.sheet!==sid||!Array.isArray(packet.records))throw Error('Unknown notes format');
        const s=cloudState(),g=stateFor(s,sid);
        for(const {key,entry} of packet.records){
          if(!acceptNoteRecord(key,entry))continue;
          g.cells[key]=mergeRecord(Object.hasOwn(g.cells,key)?g.cells[key]:null,entry);
          for(const v of [entry.shape,...entry.notes.map(n=>n[0])])if(newer(v,s.rev||''))s.rev=v;
        }
        g.seen[f.id]=1;setCloudState(s);changed=true;
      }
      page=list.nextPageToken||'';
    }while(page);
    let s=cloudState(),g=stateFor(s,sid);
    if(!g.migrated){migrateNotes(s,g,noteStore()[sid]);setCloudState(s)}
    const ids=Object.keys(g.out);
    if(ids.length){
      const records=ids.map(id=>g.out[id]);
      const boundary='mizan_'+crypto.randomUUID();
      const metadata={name:NOTE_FILE,parents:['appDataFolder'],appProperties:{sheet:sid},mimeType:'application/json'};
      const packet={v:1,sheet:sid,records};
      const body='--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata)+
        '\r\n--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(packet)+'\r\n--'+boundary+'--\r\n';
      const saved=await driveJson(DRIVE_UPLOAD,'/files?uploadType=multipart&fields=id',token,{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});
      if(!current())return false;
      if(!saved.id)throw Error('Drive did not confirm notes');
      s=cloudState();g=stateFor(s,sid);
      for(const id of ids)delete g.out[id];g.seen[saved.id]=1;setCloudState(s);
    }
    cloudStatus=Object.keys(cloudState()[sid]?.out||{}).length?'pending':'ok';
    return changed;
  }catch(e){if(current()){cloudStatus='pending';console.warn('Note sync:',e.message)}return false}
  finally{cloudBusy=false}
}
function applyLatestNotes(){
  if(!SM||!DB||!SNAP||S.locked||BUSY||PENDING||document.querySelector('.sheet-bg'))return;
  const sid=cfg().sheetId;let group={};try{group=readNoteGroup(sid,noteStore()[sid]||{})}catch(_){}
  const view={[sid]:group};
  for(const model of [DB,SNAP]){
    const cats=new Map(model.categories.map(c=>[c.id,c.lab]));
    for(const t of model.transactions){
      const col=monthCol(t.transaction_date.slice(0,7)),p=CELLS[t.row+':'+col];
      if(!p)continue;
      const labs=t.type==='saving'?null:cats.get(t.category_id);
      const key=noteKey(t.row,col,t.readonly?[labs,p.raw]:labs);
      t.description=cellNotes(view,key,t.readonly?[t.amount]:p.terms)[t.ord]||'';
    }
  }
  render();
}
function kickNoteCloud(){void noteCloud().then(changed=>{if(changed)applyLatestNotes()}).catch(e=>console.warn('Note view:',e.message))}
function cloudLabel(){
  if(cloudStatus==='wrong-account')return 'הערות מסתנכרנות רק בחשבון Google של מאזן.';
  if(cloudStatus==='ok'&&TOKDRIVE&&Date.now()<TOKEXP)return 'הערות מסונכרנות בין מכשירים בחשבון Google שלך.';
  if(!TOKDRIVE||!TOK||Date.now()>=TOKEXP)return 'הערות נשמרות במכשיר. כדי לסנכרן, מתחברים ל-Google ומאשרים גישה לנתוני מאזן ב-Drive.';
  return 'הערות נשמרות במכשיר ויועלו כשיתאפשר הסנכרון.';
}

function build(F,U,F2,U2){
  seenStart();
  const L=layout(F);LAY=L;CELLS={};
  const sid=cfg().sheetId;let notes={};try{notes={[sid]:readNoteGroup(sid,noteStore()[sid]||{})}}catch(_){}
  const cats=[],txs=[];let gi=-1,grp='';const gcol={};
  const addCat=(r,name,group,type)=>{if(!(group in gcol))gcol[group]=PAL[Object.keys(gcol).length%PAL.length];
    cats.push({id:'r'+r,row:r,name,group,type,icon:ICONS[group]||ICONS[name]||'🏷️',color:type==='income'?(r%2?'#22c55e':'#16a34a'):gcol[group],lab:[lab(F,r,1),lab(F,r,2)]})};
  for(let r=L.incHdr+1;r<L.incEnd;r++){const n=lab(F,r,1);if(n)addCat(r,n,'הכנסות','income')}
  for(let r=L.expHdr+1;r<L.expEnd;r++){const b=lab(F,r,1),c=lab(F,r,2);if(b)grp=b;if(!b&&!c)continue;addCat(r,c||b,grp,'expense')}
  const cell=(r,c,type,catId,labs)=>{
    const f=(F[r]||[])[c],u=(U[r]||[])[c];const p=parseCell(f);CELLS[r+':'+c]=p;const k=colMonth(c);
    const desc=cellNotes(notes,noteKey(r,c,p.ok?labs:[labs,p.raw]),p.ok?p.terms:[num(u)]);
    const mk=(amount,j,ro)=>txs.push({id:r+':'+c+':'+j,ord:j,seen:seenOf(r,c,amount),disp:null,row:r,amount,transaction_date:monthEnd(k),category_id:catId,type,payment_method:'מהגיליון',description:p.ok?(desc[j]||''):(desc[0]||''),is_recurring:false,readonly:!!ro});
    if(p.ok){p.terms.forEach((t,j)=>{if(t!==0)mk(t,j)})}
    else{const v=num(u);if(v!==0)mk(v,0,true)}
  };
  cats.forEach(ct=>{for(let c=4;c<16;c++)cell(ct.row,c,ct.type,ct.id,ct.lab)});
  // accounts
  const hr=F2.findIndex(r=>(r||[]).some((x,i)=>i===12&&String(x).trim()==='ריכוז חסכונות'));
  const accounts=[];
  if(hr>=0)for(let r=hr+1;r<F2.length;r++){const nm=lab(F2,r,13);if(!nm)break;const bal=num((U2[r]||[])[12]);
    accounts.push({id:'a'+r,row:r,name:nm,institution:lab(F2,r,14),balance:bal,last_updated:'',kind:/^פנסיה/.test(nm)?'pension':'regular'})}
  // the sheet has no dates: remember per device when each balance last changed
  try{const K='mizan.accupd.v1';const m0=JSON.parse(localStorage.getItem(K)||'null');const nm={};const td=dispOf(Date.now());
    accounts.forEach(x=>{const p=m0&&m0[x.name];let d='';if(p){d=Math.abs((+p.bal)-x.balance)>0.005?td:(p.date||'')}
      x.last_updated=d;nm[x.name]={bal:x.balance,date:d}});
    localStorage.setItem(K,JSON.stringify(nm))}catch(e){}
  const more=accounts.find(a=>a.institution==='More')||accounts[0];
  // savings row
  for(let c=4;c<16;c++){const f=(F[L.savRow]||[])[c],u=(U[L.savRow]||[])[c];const p=parseCell(f);CELLS[L.savRow+':'+c]=p;const k=colMonth(c);
    const desc=cellNotes(notes,noteKey(L.savRow,c,p.ok?null:[null,p.raw]),p.ok?p.terms:[num(u)]);
    const mk=(amount,j,ro)=>txs.push({id:L.savRow+':'+c+':'+j,ord:j,seen:seenOf(L.savRow,c,amount),disp:null,row:L.savRow,amount,transaction_date:monthEnd(k),category_id:null,account_id:more&&more.id,type:'saving',payment_method:'מהגיליון',description:p.ok?(desc[j]||''):(desc[0]||''),is_recurring:false,readonly:!!ro});
    if(p.ok)p.terms.forEach((t,j)=>{if(t!==0)mk(t,j)});else{const v=num(u);if(v!==0)mk(v,0,true)}}
  // recurring (fixed list in the balance tab, cols E:H)
  const rec=[];let rg='';
  const hr2=F2.findIndex(r=>lab(F2,F2.indexOf(r),4)==='הוצאות קבועות');
  if(hr2>=0){const incCat=cats.find(c=>c.type==='income');
    for(let r=hr2+1;r<F2.length;r++){const nm=lab(F2,r,6);if(/^סה.{0,2}כ/.test(nm)||(!nm&&!lab(F2,r,4)))break;if(!nm)continue;
      const g=lab(F2,r,7);if(g)rg=g;const amount=num((U2[r]||[])[4]);const name=ALIAS[nm]||nm;
      let c=cats.find(x=>x.type==='expense'&&x.group===rg&&x.name===name)||cats.find(x=>x.type==='expense'&&x.name===name&&cats.filter(y=>y.type==='expense'&&y.name===name).length===1);
      rec.push({id:'q'+r,type:'expense',amount,category_id:c?c.id:null,payment_method:lab(F2,r,5)||'אשראי',description:nm,mode:'charge',unmapped:!c})}
    for(let r=2;r<hr2+3&&r<F2.length;r++){const nm=lab(F2,r,2),a=num((U2[r]||[])[1]);if(nm&&a&&incCat)rec.push({id:'qi'+r,type:'income',amount:a,category_id:incCat.id,payment_method:'העברה',description:nm+' - '+incCat.name,mode:'charge'})}
    for(let r=hr2+1;r<F2.length;r++){const nm=lab(F2,r,10),a=num((U2[r]||[])[9]);if(nm&&a&&more){rec.push({id:'qs'+r,type:'saving',amount:a,category_id:null,account_id:(accounts.find(x=>x.institution===nm)||more).id,payment_method:'העברה',description:'חיסכון חודשי - '+nm,mode:'charge'});break}}
  }
  txs.forEach(t=>{t.disp=dispOf(t.seen)});
  seenEnd();
  return{v:1,categories:cats,accounts,transactions:txs,recurring:rec,applied:{}};
}
async function loadSheet(guard){
  const j=await api('/values:batchGet?ranges='+enc(A1(T1,'A1:P60'))+'&ranges='+enc(A1(T2,'A1:Q40'))+'&valueRenderOption=FORMULA');
  const k=await api('/values:batchGet?ranges='+enc(A1(T1,'A1:P60'))+'&ranges='+enc(A1(T2,'A1:Q40'))+'&valueRenderOption=UNFORMATTED_VALUE');
  const g=(x,i)=>(x.valueRanges&&x.valueRanges[i]&&x.valueRanges[i].values)||[];
  if(guard&&PENDING)return false; // a local edit arrived while loading: keep it, sync first
  DB=build(g(j,0),g(k,0),g(j,1),g(k,1));
  SNAP=JSON.parse(JSON.stringify(DB));
  try{localStorage.setItem(CACHE_KEY,JSON.stringify({sid:cfg().sheetId,t:Date.now(),F:g(j,0),U:g(k,0),F2:g(j,1),U2:g(k,1)}))}catch(e){}
  kickNoteCloud();
  return true;
}

/* ---------- write: append/remove a term in the month cell, re-read, verify ---------- */
async function readCell(sh,addr){
  const [f,u]=await Promise.all([getRange(A1(sh,addr),'FORMULA'),getRange(A1(sh,addr),'UNFORMATTED_VALUE')]);
  return{f:(f[0]||[])[0],u:(u[0]||[])[0]};
}
async function mutateMonthCell(row,col,expectLab,fn){
  const addr=colL(col)+(row+1);
  const labs=await getRange(A1(T1,'B'+(row+1)+':C'+(row+1)),'FORMULA');
  const L0=String((labs[0]||[])[0]??'').trim(),L1=String((labs[0]||[])[1]??'').trim();
  if(expectLab&&(L0!==expectLab[0]||L1!==expectLab[1]))throw new Error('הגיליון השתנה (שורה '+(row+1)+'), רענן ונסה שוב');
  const cur=await readCell(T1,addr);const p=parseCell(cur.f);
  if(!p.ok)throw new Error('התא '+addr+' מכיל נוסחה מורכבת, ערוך אותו ישירות בגיליון');
  const before=num(cur.u);
  if(Math.abs(before-sumT(p.terms))>0.005)throw new Error('סכום התא '+addr+' לא תואם את הנוסחה');
  const key=noteKey(row,col,expectLab);
  const sid=cfg().sheetId;const notes=cellNotes({[sid]:readNoteGroup(sid,noteStore()[sid]||{})},key,p.terms);
  const hadNotes=notes.some(Boolean);
  let terms=fn(p.terms.slice(),notes);
  if(!terms)throw new Error('לא נמצא הסכום בתא '+addr+' (ייתכן שנערך בגיליון), רענן');
  if(p.terms.length===1&&p.terms[0]===0&&terms.length>1){terms.shift();notes.shift()}
  const raw=buildCell(terms,p.plain);
  const expected=r2(before+sumT(terms)-sumT(p.terms));
  await putCell(A1(T1,addr),raw);
  const aft=await readCell(T1,addr);
  if(Math.abs(num(aft.u)-expected)>0.005){
    try{await putCell(A1(T1,addr),cur.f===undefined?'':cur.f)}catch(_){}
    throw new Error('האימות נכשל בתא '+addr+' (המצופה '+expected+', בפועל '+num(aft.u)+'). התא שוחזר');
  }
  const verified=parseCell(aft.f);
  if(hadNotes||notes.some(Boolean)){
    if(!verified.ok||!sameTerms(verified.terms,terms))throw new Error('הסכום נקלט אך סדר התנועות השתנה; ההערה לא שויכה');
    return saveVerifiedNotes(key,terms,notes);
  }
  return true;
}
async function writeBalance(a){
  const addr='M'+(a.row+1);
  const nm=await getRange(A1(T2,'N'+(a.row+1)),'FORMULA');
  if(String((nm[0]||[])[0]??'').trim()!==a.name)throw new Error('הגיליון השתנה (חשבון '+a.name+'), רענן');
  const cur=await readCell(T2,addr);
  const isF=typeof cur.f==='string'&&cur.f[0]==='=';
  const simple=isF&&/^=\s*[+-]?\d+(\.\d+)?\s*$/.test(cur.f); // a constant written as =1560 (the user's style)
  if(isF&&!simple)throw new Error('יתרת '+a.name+' היא נוסחה מורכבת, ערוך אותה בגיליון');
  await putCell(A1(T2,addr),simple?'='+a.balance:a.balance);
  const aft=await readCell(T2,addr);
  if(Math.abs(num(aft.u)-a.balance)>0.005){try{await putCell(A1(T2,addr),cur.f===undefined?'':cur.f)}catch(_){}throw new Error('אימות היתרה נכשל, הערך שוחזר')}
}

/* ---------- diff local edits against the sheet snapshot and push them ---------- */
function planOps(){
  const A=SNAP,B=DB,ops=[],notes=[];
  const j=x=>JSON.stringify(x);
  if(j(A.categories)!==j(B.categories)||j(A.recurring)!==j(B.recurring)||A.accounts.length!==B.accounts.length||
     A.accounts.some((a,i)=>{const b=B.accounts[i];return !b||a.id!==b.id||a.name!==b.name||a.institution!==b.institution||a.kind!==b.kind}))
    return{structure:true};
  const ma=new Map(A.transactions.map(t=>[t.id,t])),mb=new Map(B.transactions.map(t=>[t.id,t]));
  const catOf=t=>t.type==='saving'?{row:LAY.savRow,lab:null}:B.categories.find(c=>c.id===t.category_id);
  const spot=t=>{const c=catOf(t);if(!c)throw new Error('בחר קטגוריה');const col=monthCol(t.transaction_date.slice(0,7));if(col<0)throw new Error('התאריך מחוץ לשנה בגיליון (מאי 2026 עד אפריל 2027)');return{row:c.row,col,lab:c.lab}};
  for(const [id,t] of ma){const n=mb.get(id);
    if(!n){if(t.readonly)return{readonly:true};ops.push({kind:'del',t});continue}
    if(t.amount!==n.amount||t.category_id!==n.category_id||t.type!==n.type||t.transaction_date.slice(0,7)!==n.transaction_date.slice(0,7)){
      if(t.readonly)return{readonly:true};ops.push({kind:'edit',o:t,n})}
    else if((t.description||'')!==(n.description||''))notes.push({t,n})}
  for(const [id,t] of mb)if(!ma.has(id))ops.push({kind:'add',t});
  const bal=B.accounts.filter((a,i)=>num(a.balance)!==num(A.accounts[i].balance));
  return{ops,bal,spot,notes};
}
function pushLocalNotes(pl){
  for(const {t,n} of pl.notes){
    const s=pl.spot(t),p=CELLS[s.row+':'+s.col];
    const terms=t.readonly?[t.amount]:p.terms;
    const key=noteKey(s.row,s.col,t.readonly?[s.lab,p.raw]:s.lab);
    const sid=cfg().sheetId;const notes=cellNotes({[sid]:readNoteGroup(sid,noteStore()[sid]||{})},key,terms);
    notes[t.ord]=n.description||'';saveCellNotes(key,terms,notes);
  }
}
async function pushOps(pl){
  let notesOK=true;
  const oldSpot=t=>{const c=t.type==='saving'?{row:LAY.savRow,lab:null}:SNAP.categories.find(c=>c.id===t.category_id);const col=monthCol(t.transaction_date.slice(0,7));return{row:c.row,col,lab:c.lab}};
  const atOld=(s,t,edit)=>(ts,ns)=>{
    const prev=CELLS[s.row+':'+s.col];
    if(!prev?.ok||!sameTerms(prev.terms,ts)||ts[t.ord]!==t.amount)throw new Error('התנועות בתא השתנו, רענן ונסה שוב');
    if(edit){ts[t.ord]=edit.amount;ns[t.ord]=edit.description||''}
    else{ts.splice(t.ord,1);ns.splice(t.ord,1)}
    return ts;
  };
  const append=t=>(ts,ns)=>{ts.push(t.amount);ns.push(t.description||'');return ts};
  for(const op of pl.ops){
    let ok;
    if(op.kind==='add'){const s=pl.spot(op.t);ok=await mutateMonthCell(s.row,s.col,s.lab,append(op.t))}
    else if(op.kind==='del'){const s=oldSpot(op.t);ok=await mutateMonthCell(s.row,s.col,s.lab,atOld(s,op.t))}
    else{const so=oldSpot(op.o),sn=pl.spot(op.n);
      if(so.row===sn.row&&so.col===sn.col)ok=await mutateMonthCell(so.row,so.col,so.lab,atOld(so,op.o,op.n));
      else{const removed=await mutateMonthCell(so.row,so.col,so.lab,atOld(so,op.o));ok=await mutateMonthCell(sn.row,sn.col,sn.lab,append(op.n));ok=ok&&removed}}
    notesOK=notesOK&&ok;
  }
  for(const a of pl.bal)await writeBalance(a);
  return notesOK;
}
function overlay(on,msg){let o=document.getElementById('syncov');
  if(!on){o&&o.remove();return}
  if(!o){o=document.createElement('div');o.id='syncov';o.style.cssText='position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:99;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:16px';document.body.appendChild(o)}
  o.textContent=msg||'מעדכן את הגיליון…'}
async function syncNow(){
  if(!SM||!DB)return;
  if(BUSY){clearTimeout(syncT);syncT=setTimeout(syncNow,400);return}
  PENDING=false;BUSY=true;overlay(true);
  try{
    const pl=planOps();
    if(pl.structure){toast('שינוי הקטגוריות, החשבונות והקבועות נעשה ישירות בגיליון')}
    else if(pl.readonly){toast('תנועה זו מבוססת על נוסחה מורכבת, ערוך אותה בגיליון')}
    else{
      if(pl.notes.length){
        try{pushLocalNotes(pl);toast('ההערה נשמרה');kickNoteCloud()}catch(e){
          for(const {t,n} of pl.notes)n.description=t.description;
          toast('לא ניתן לשמור את ההערה במכשיר הזה',6000);console.error(e);
        }
        if(!pl.ops.length&&!pl.bal.length){
          SNAP=JSON.parse(JSON.stringify(DB));BUSY=false;overlay(false);if(!S.locked)render();return;
        }
      }
      if(pl.ops.length||pl.bal.length){const ok=await pushOps(pl);kickNoteCloud();if(ok)toast('הגיליון עודכן ואומת ('+(pl.ops.length+pl.bal.length)+')')}
    }
  }catch(e){toast('לא נשמר בגיליון: '+e.message,6000);console.error(e)}
  try{await loadSheet()}catch(e){toast(e.message)}
  BUSY=false;overlay(false);if(!S.locked)render();
}
let armed=false;
function armSilent(){if(armed)return;armed=true;
  const h=()=>{document.removeEventListener('pointerdown',h,true);armed=false;if(TOK&&Date.now()<TOKEXP)return;
    if(!(window.google&&google.accounts&&google.accounts.oauth2)){loadGIS().catch(()=>{});return}
    requestToken('').then(()=>{staleBanner(false);refresh(true)}).catch(()=>{})};
  document.addEventListener('pointerdown',h,true)}
function staleBanner(on){let b=document.getElementById('stalebn');if(!on){b&&b.remove();return}if(b)return;
  b=document.createElement('button');b.id='stalebn';b.type='button';b.style.cssText='position:fixed;top:0;left:0;right:0;z-index:98;background:#f59e0b;color:#111;font-weight:700;padding:12px 16px;text-align:center;font-size:14px';
  b.textContent='מוצגים נתונים שמורים. הקש כאן לרענון מהגיליון';
  b.onclick=async()=>{try{await loadGIS();await requestToken('');staleBanner(false);refresh(true)}catch(e){toast(e.message||'ההתחברות נכשלה')}};document.body.appendChild(b)}
async function refresh(quiet){
  if(!SM||BUSY||PENDING||document.querySelector('.sheet-bg'))return;
  if(quiet&&!(TOK&&Date.now()<TOKEXP)){staleBanner(true);armSilent();return}
  BUSY=true;
  try{if(await loadSheet(true)&&!S.locked)render();staleBanner(false)}catch(e){if(!quiet)toast(e.message)}
  BUSY=false;
}

/* ---------- hook into the app ---------- */
const _persist=window.persist,_bump=window.bumpAcc,_renderLock=window.renderLock,_lockNow=window.lockNow,_settings=window.openSettings,_openBal=window.openBal;
window.persist=function(){if(!SM)return _persist();PENDING=true;clearTimeout(syncT);syncT=setTimeout(syncNow,60)};
window.bumpAcc=function(id,d){if(!SM)return _bump(id,d)};
window.lockNow=function(){if(SM){refresh(true);return}return _lockNow()};
window.recDone=function(r,k){
  if(!SM)return(DB.applied[k]||[]).includes(r.id);
  const col=monthCol(k);if(col<0)return false;
  const row=r.type==='saving'?LAY.savRow:(DB.categories.find(c=>c.id===r.category_id)||{}).row;
  if(row==null)return true; // unmapped item: cannot be applied from the app
  const p=CELLS[row+':'+col];return !!(p&&p.ok&&p.terms.includes(r.amount));
};
window.renderLock=function(){
  _renderLock();
  const box=document.querySelector('.lock');if(!box||document.getElementById('gbtn'))return;
  const b=document.createElement('button');b.className='btn';b.id='gbtn';b.type='button';b.style.cssText='margin-top:18px;background:#fff;color:#1f2937;border:1px solid #cbd5e1';
  b.textContent='כניסה עם Google (הגיליון החי)';
  const e=document.createElement('div');e.className='note';e.style.marginTop='8px';e.textContent='מחובר ישירות לגיליון "מאזן". שינויים בגיליון מופיעים באפליקציה ולהפך.';
  box.appendChild(b);box.appendChild(e);
  loadGIS().catch(()=>{});
  b.onclick=async()=>{
    if(!(window.google&&google.accounts&&google.accounts.oauth2)){toast('טוען את Google, נסה שוב בעוד רגע');loadGIS().catch(()=>{});return}
    try{b.disabled=true;b.textContent='מתחבר…';await requestToken('');SM=true;overlay(true,'טוען מהגיליון…');
      await loadSheet();try{localStorage.setItem(LIVE_KEY,'1')}catch(e){}S.locked=false;overlay(false);start();clearInterval(pollT);pollT=setInterval(()=>{if(!document.hidden)refresh(true)},60000)}
    catch(err){SM=false;overlay(false);b.disabled=false;b.textContent='כניסה עם Google (הגיליון החי)';toast(err.message||'ההתחברות נכשלה')}
  };
};
window.openSettings=function(){
  if(!SM)return _settings();
  const c=cfg();
  sheet(`<h2>הגדרות · גיליון חי</h2>
  <div class="note">מחובר לגיליון: <b>${c.sheetId===SHEET_TEST?'עותק בדיקה (TEST)':c.sheetId===SHEET_ORIG?'הגיליון המקורי':esc(c.sheetId.slice(0,10))+'…'}</b></div>
  <div class="note" style="direction:ltr;text-align:left">גרסה: ${BUILD}</div>
  <div class="note">${cloudLabel()}</div>
  <button class="btn sec2" id="g-ref">רענן מהגיליון עכשיו</button>
  <button class="btn sec2" id="g-open">פתח את הגיליון</button>
  <button class="btn sec2" id="g-exp">גיבוי: ייצוא לקובץ</button>
  <span class="lbl">גיליון אחר (קישור או מזהה)</span><input id="g-id" type="text" dir="ltr" placeholder="https://docs.google.com/spreadsheets/d/…">
  <button class="btn sec2" id="g-set">החלף גיליון</button>
  <button class="btn sec2" id="g-test">${c.sheetId===SHEET_TEST?'חזרה לגיליון המקורי':'מעבר לעותק הבדיקה (TEST)'}</button>
  <button class="btn danger" id="g-out">התנתקות</button>
  <div class="note" style="margin-top:14px">הוספה, עריכה ומחיקה של תנועות נכתבות לגיליון כחיבור או חיסור בתוך הנוסחה של החודש (כמו שאתה עושה ידנית), ואז נקראות מחדש ונבדקות. הערות לא נשלחות לגיליון. הסנכרון שלהן מתבצע בנפרד דרך Google Drive. שינויי קטגוריות, חשבונות וקבועות נעשים בגיליון עצמו.</div>`,s=>{
    $('#g-ref').onclick=()=>{closeSheet();refresh()};
    $('#g-open').onclick=()=>window.open('https://docs.google.com/spreadsheets/d/'+c.sheetId+'/edit','_blank');
    $('#g-exp').onclick=doExport;
    $('#g-test').onclick=async()=>{const old=cfg();const to=old.sheetId===SHEET_TEST?SHEET_ORIG:SHEET_TEST;saveCfg(Object.assign({},old,{sheetId:to}));closeSheet();overlay(true,'טוען…');
      try{await loadSheet();toast(to===SHEET_TEST?'עברת לעותק הבדיקה':'חזרת לגיליון המקורי')}catch(e){saveCfg(old);toast(e.message);try{await loadSheet()}catch(_){}}overlay(false);render()};
    $('#g-set').onclick=async()=>{const v=$('#g-id').value.trim();const m=v.match(/\/d\/([a-zA-Z0-9_-]{20,})/)||v.match(/^([a-zA-Z0-9_-]{30,})$/);if(!m){toast('קישור לא תקין');return}
      const old=cfg();saveCfg(Object.assign({},old,{sheetId:m[1]}));closeSheet();overlay(true,'טוען…');
      try{await loadSheet();toast('הוחלף גיליון')}catch(e){saveCfg(old);toast(e.message);try{await loadSheet()}catch(_){}}overlay(false);render()};
    $('#g-out').onclick=()=>{try{localStorage.removeItem(LIVE_KEY);localStorage.removeItem(CACHE_KEY)}catch(e){}SM=false;TOK=null;TOKDRIVE=false;cloudOwnerToken=null;cloudStatus='idle';clearInterval(pollT);DB=null;closeSheet();S.locked=true;renderLock()};
  });
};
document.addEventListener('visibilitychange',()=>{if(document.hidden)hiddenAt0=Date.now();else if(SM&&hiddenAt0&&Date.now()-hiddenAt0>8000)refresh(true)});
window.__sm={get on(){return SM},get insightScope(){return SM?cfg().sheetId:null},set token(t){TOK=t;TOKEXP=Date.now()+3e6},enter:async()=>{SM=true;await loadSheet();S.locked=false;start()},loadSheet,syncNow,build};
function instantStart(){
  try{
    if(localStorage.getItem(LIVE_KEY)!=='1')return false;
    const c=JSON.parse(localStorage.getItem(CACHE_KEY)||'null');
    if(!c||c.sid!==cfg().sheetId)return false;
    SM=true;DB=build(c.F,c.U,c.F2,c.U2);SNAP=JSON.parse(JSON.stringify(DB));
    S.locked=false;start();
    clearInterval(pollT);pollT=setInterval(()=>{if(!document.hidden)refresh(true)},60000);
    // background refresh: needs a Google token; ask for it silently on the first tap (no sign-in screen blocks the app)
    staleBanner(true);
    armSilent();loadGIS().catch(()=>{});
    return true;
  }catch(e){SM=false;DB=null;S.locked=true;return false}
}
if(!instantStart()&&S.locked)renderLock();
})();
