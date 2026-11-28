self.addEventListener("install",e=>e.waitUntil(self.skipWaiting()));
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("push",e=>{let p={};try{p=e.data?.json()||{}}catch{}e.waitUntil(self.registration.showNotification(p.title||"Αποθήκη",{body:p.body||"",tag:p.tag||"apothiki",data:{url:new URL("./",self.registration.scope).href}}))});
self.addEventListener("notificationclick",e=>{e.notification.close();e.waitUntil((async()=>{const url=new URL("./",self.registration.scope).href;const cs=await self.clients.matchAll({type:"window",includeUncontrolled:true});const c=cs.find(c=>c.url.startsWith(url));if(c){await c.navigate(url);await c.focus()}else await self.clients.openWindow(url)})())});
