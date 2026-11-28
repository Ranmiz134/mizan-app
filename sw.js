const V='mizan-v4';const ASSETS=['./','./index.html','./manifest.webmanifest','./icon.svg','./sheets.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(ASSETS.map(a=>new Request(a,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
// network first (fresh code on every open), fall back to cache after 2.5s or offline
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET')return;
 const u=new URL(r.url);if(u.origin!==self.location.origin&&!r.url.includes('fonts.g'))return;
 e.respondWith((async()=>{const c=await caches.open(V);
  const net=fetch(r,{cache:'no-store'}).then(res=>{if(res&&res.ok)c.put(r,res.clone());return res});
  const hit=await c.match(r);
  if(!hit)return net;
  return Promise.race([net,new Promise(res=>setTimeout(()=>res(hit),2500))]).catch(()=>hit)})())});
