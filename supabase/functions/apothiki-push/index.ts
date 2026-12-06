import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const URL_BASE = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
if(!URL_BASE || !SERVICE_KEY) throw new Error("Missing Supabase service configuration");
const db=createClient(URL_BASE,SERVICE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const ORIGIN="https://seemsfunny21.github.io";
const HEADERS={"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Methods":"GET, POST, OPTIONS",
 "Access-Control-Allow-Headers":"content-type,x-predictions-session","Cache-Control":"no-store","Vary":"Origin"};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BASE64=/^[A-Za-z0-9_-]+$/;
const reply=(obj:unknown,status=200)=>new Response(JSON.stringify(obj),{status,headers:{...HEADERS,"Content-Type":"application/json; charset=utf-8"}});
const error=(message:string,status=400)=>reply({ok:false,error:message},status);

async function secret(name:string):Promise<Record<string,any>|null>{
 const {data,error}=await db.from("douleia_push_secrets").select("value").eq("name",name).maybeSingle();
 if(error)throw error;return data?.value||null;
}
let vapidPromise:Promise<Record<string,any>>|null=null;
function vapid(){
 if(!vapidPromise)vapidPromise=(async()=>{
  let item=await secret("vapid");
  if(!item){
   const keys=await webpush.generateVapidKeys({extractable:true});
   const exported=await webpush.exportVapidKeys(keys);
   const publicKey=await webpush.exportApplicationServerKey(keys);
   const {error}=await db.from("douleia_push_secrets").upsert(
     {name:"vapid",value:{exported,publicKey}},{onConflict:"name",ignoreDuplicates:true});
   if(error)throw error;
   item=await secret("vapid");
  }
  if(!item?.publicKey || !item?.exported)throw new Error("VAPID not available");
  return item;
 })().catch(e=>{vapidPromise=null;throw e});
 return vapidPromise;
}
let serverPromise:Promise<webpush.ApplicationServer>|null=null;
function server(){
 if(!serverPromise)serverPromise=(async()=>{
  const keys=await vapid();
  const imported=await webpush.importVapidKeys(keys.exported as webpush.ExportedVapidKeys);
  return webpush.ApplicationServer.new({contactInformation:"https://seemsfunny21.github.io/Apothiki/",vapidKeys:imported});
 })().catch(e=>{serverPromise=null;throw e});
 return serverPromise;
}
type Device={endpoint:string,subscription:any,device_id:string,token_hash:string,enabled:boolean,last_test_at:string|null};
async function sha256(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))))
 .map(x=>x.toString(16).padStart(2,"0")).join("");}
function credentials(id:unknown,token:unknown){
 return typeof id==="string"&&UUID.test(id)&&typeof token==="string"&&token.length>=35&&token.length<=200&&BASE64.test(token);
}
function validSubscription(s:any){
 if(!s || typeof s.endpoint!=="string" || s.endpoint.length>1600)return false;
 let url:URL;
 try{url=new URL(s.endpoint);}catch{return false;}
 const host=url.hostname.toLowerCase();
 if(url.protocol!=="https:" || url.username || url.password || url.port ||
    !(host==="fcm.googleapis.com"||host.endsWith(".push.apple.com")||host.endsWith(".push.services.mozilla.com")))return false;
 return !!s.keys && typeof s.keys.p256dh==="string" && BASE64.test(s.keys.p256dh) &&
  s.keys.p256dh.length>=60 && s.keys.p256dh.length<=150 &&
  typeof s.keys.auth==="string" && BASE64.test(s.keys.auth) &&
  s.keys.auth.length>=10 && s.keys.auth.length<=100;
}
async function verified(id:any,token:any):Promise<Device|null>{
 if(!credentials(id,token))return null;
 const {data,error}=await db.from("apothiki_push_devices").select("*").eq("device_id",id).maybeSingle();
 if(error)throw error;
 return data && data.token_hash===await sha256(token)?data:null;
}
async function send(device:Device,payload:Record<string,unknown>){
 const s=await server();
 await s.subscribe({endpoint:device.endpoint,keys:device.subscription.keys})
  .pushTextMessage(JSON.stringify(payload),{ttl:3600,urgency:webpush.Urgency.High});
}
function status(error:unknown){const e=error as {response?:{status?:number},status?:number};return Number(e?.response?.status||e?.status||0);}

const APP="https://seemsfunny21.github.io/Apothiki/";
const categories=["freezer","other","chill","dry"];
const validTime=(t:any)=>typeof t==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
async function settings(){const r=await db.from("apothiki_push_settings").select("enabled,times").eq("id",1).single();if(r.error)throw r.error;return r.data;}
function pending(s:any,date:string,day:number){
 if(!s||day<1||day>5)return 0;
 const d=s.days?.[date];const rev=(s.weeklyHistory||[]).filter((x:any)=>x.from<=date).sort((a:any,b:any)=>b.from.localeCompare(a.from))[0];
 const routes=d?.routes??(rev?(rev.week?.[day]||[]).filter((x:any)=>x.enabled).map((x:any)=>x.name):["Α","Β","Γ","Δ",...(s.plans?.[s.season]?.[day]||[])]);
 const done=(k:string,r:string)=>!!d?.entries?.[k]?.[r]?.length||d?.skipped?.[k]?.[r]===true;
 let n=0;for(const r of new Set<string>(routes))if(!d?.inactiveRoutes?.includes(r))for(const k of categories)if(!done(k,r))n++;
 for(const k of ["orders","receiving","putaway",...(day===3?["ioniki"]:[]),...(day<=4?["creta"]:[])])if(!done(k,"@job"))n++;
 return n;
}
async function sendNativeFcm(cronToken:string,payload:Record<string,unknown>){
 const response=await fetch("https://zrbmsziipzabnniqcpav.supabase.co/functions/v1/voltes-fcm",{
  method:"POST",headers:{"Content-Type":"application/json","x-douleia-cron-secret":cronToken},
  body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)
 });
 const result=await response.json().catch(()=>({}));
 if(!response.ok||result.ok!==true)throw new Error("Native FCM dispatch failed ("+response.status+"): "+String(result.error||"unknown"));
 return result;
}
async function dispatch(cronToken:string){
 const now=new Date(),parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Athens",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now),get=(k:string)=>parts.find(x=>x.type===k)?.value||"";
 const date=get("year")+"-"+get("month")+"-"+get("day"),time=get("hour")+":"+get("minute"),day=new Date(date+"T12:00:00Z").getUTCDay();
 if(day<1||day>5)return reply({ok:true,reason:"weekend"});
 const cfg=await settings();if(!cfg.enabled||!cfg.times.includes(time))return reply({ok:true,reason:"not_due"});
 const snapshot=await db.rpc("warehouse_cloud_read");if(snapshot.error)throw snapshot.error;
 const count=pending(snapshot.data?.snapshot,date,day);if(!count)return reply({ok:true,reason:"complete_or_uninitialized"});
 const r=await db.from("apothiki_push_devices").select("*").eq("enabled",true).limit(150);if(r.error)throw r.error;
 let delivered=0,failed=0;
 for(const device of r.data||[]){
  const claim=await db.from("apothiki_push_deliveries").insert({service_date:date,slot:time,device_id:device.device_id});
  if(claim.error?.code==="23505")continue;if(claim.error)throw claim.error;
  try{await send(device,{title:"🔔 Αποθήκη · Εκκρεμείς καταχωρίσεις",body:"Υπάρχουν "+count+" εκκρεμείς καταχωρίσεις. Μην ξεχάσεις να δηλώσεις ποιοι μάζεψαν τα δρομολόγια.",tag:"apothiki-"+date+"-"+time,url:APP});delivered++;}
  catch(e){failed++;if([404,410].includes(status(e)))await db.from("apothiki_push_devices").update({enabled:false}).eq("device_id",device.device_id);console.error("Warehouse push failed",status(e));}
 }
 let nativeSent=0,nativeFailed=0;
  try{
   const native=await sendNativeFcm(cronToken,{action:"sendApothiki",deliveryKey:date+"-"+time,
    title:"🔔 Αποθήκη · Εκκρεμείς καταχωρίσεις",
    body:"Υπάρχουν "+count+" εκκρεμείς καταχωρίσεις. Μην ξεχάσεις να δηλώσεις ποιοι μάζεψαν τα δρομολόγια."});
   nativeSent=Number(native.sent||0);
   nativeFailed=Number(native.failed||0);
  }catch(e){nativeFailed++;console.error("Apothiki native FCM failed",String(e).slice(0,250));}
  return reply({ok:true,pending:count,delivered,failed,nativeSent,nativeFailed});
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:HEADERS});
 if(req.headers.get("Origin")&&req.headers.get("Origin")!==ORIGIN)return error("Origin not allowed",403);
 if(req.method!=="POST")return error("Method not allowed",405);
 try{
 const raw=await req.text();if(raw.length>12000)return error("Request too large",413);let b:any;try{b=JSON.parse(raw)}catch{return error("Invalid JSON")}
 if(b.action==="dispatch"){const c=await secret("cron");if(!c?.token||req.headers.get("X-Douleia-Cron-Secret")!==c.token)return error("Forbidden",403);return await dispatch(c.token);}
 const token=req.headers.get("x-predictions-session")||"";
 if(!/^[a-f0-9]{64}$/.test(token))return error("Χρειάζεται σύνδεση.",401);
 const access=await fetch("https://zrbmsziipzabnniqcpav.supabase.co/functions/v1/predictions-account",{method:"POST",headers:{"Content-Type":"application/json","x-predictions-session":token},body:JSON.stringify({action:"work_access"}),signal:AbortSignal.timeout(8000)});
 if(!access.ok)return error("Η σύνδεση δεν είναι ενεργή.",403);const user=await access.json();if(user.approved!==true)return error("Χρειάζεται έγκριση.",403);
 if(b.action==="key")return reply({ok:true,publicKey:(await vapid()).publicKey});
 if(b.action==="settings"||b.action==="save_settings"){
  if(user.is_admin!==true)return error("Μόνο ο Admin.",403);
  if(b.action==="save_settings"){
   if(typeof b.enabled!=="boolean"||!Array.isArray(b.times)||b.times.length>24||!b.times.every(validTime)||new Set(b.times).size!==b.times.length)return error("Μη έγκυρες ώρες.");
   const r=await db.from("apothiki_push_settings").update({enabled:b.enabled,times:b.times.sort()}).eq("id",1);if(r.error)throw r.error;
  }return reply({ok:true,...await settings()});
 }
 if(!credentials(b.deviceId,b.token))return error("Μη έγκυρη συσκευή.");
 const device=await verified(b.deviceId,b.token);
 if(b.action==="status")return reply({ok:true,enabled:!!device?.enabled&&device.endpoint===b.endpoint});
 if(b.action==="register"){
  if(!validSubscription(b.subscription))return error("Μη έγκυρη συνδρομή.");
  const old=await db.from("apothiki_push_devices").select("device_id").eq("device_id",b.deviceId).maybeSingle();if(old.error)throw old.error;
  if(old.data&&!device)return error("Device credentials rejected",403);
  if(!old.data){const c=await db.from("apothiki_push_devices").select("*",{head:true,count:"exact"}).eq("enabled",true);if(c.error)throw c.error;if((c.count||0)>=150)return error("Device limit reached",429);}
  const row={device_id:b.deviceId,token_hash:await sha256(b.token),endpoint:b.subscription.endpoint,subscription:b.subscription,enabled:true};
  const r=device?await db.from("apothiki_push_devices").update(row).eq("device_id",b.deviceId):await db.from("apothiki_push_devices").insert(row);if(r.error)throw r.error;
  return reply({ok:true,enabled:true});
 }
 if(!device)return error("Device credentials rejected",403);
 if(b.action==="disable"){const r=await db.from("apothiki_push_devices").update({enabled:false}).eq("device_id",device.device_id);if(r.error)throw r.error;return reply({ok:true});}
 if(b.action==="test"){if(!device.enabled)return error("Οι ειδοποιήσεις είναι ανενεργές.",403);if(device.last_test_at&&Date.now()-Date.parse(device.last_test_at)<45000)return error("Περίμενε πριν από νέα δοκιμή.",429);const r=await db.from("apothiki_push_devices").update({last_test_at:new Date().toISOString()}).eq("device_id",device.device_id);if(r.error)throw r.error;await send(device,{title:"🔔 Αποθήκη · Push ενεργό",body:"Οι ειδοποιήσεις εκκρεμών καταχωρίσεων είναι ενεργές.",tag:"apothiki-test",url:APP});return reply({ok:true});}
 return error("Άγνωστη ενέργεια.",404);
 }catch(e){console.error("Warehouse push handler",String(e));return error("Προσωρινό σφάλμα server.",500);}
});
