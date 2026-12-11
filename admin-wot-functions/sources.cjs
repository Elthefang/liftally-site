'use strict';
const {Problem,fail,canonicalPlan,key}=require('./domain.cjs');
const FACEBOOK_HOSTS=new Set(['facebook.com','www.facebook.com','m.facebook.com']);
const reelPath=/^\/(?:share\/r\/[A-Za-z0-9]+|reel\/\d+)\/?$/;
function sourceLink(value){
 let url;try{if(typeof value!=='string'||value.trim().length>2000)throw Error();url=new URL(value.trim());}catch{fail('invalid-source','Paste a valid WOT share link or Facebook Reel link.');}
 if(url.protocol!=='https:'||url.port||url.username||url.password)fail('invalid-source','Use an HTTPS WOT or Facebook Reel link.');
 if(url.hostname==='liftally.app'){
  const match=/^\/wot\/weekly-plan\/([A-Za-z0-9_-]{32})$/.exec(url.pathname);
  if(!match||url.search||url.hash)fail('invalid-wot-link','Use the original Liftally WOT share link without extra parameters.');
  return {kind:'wot',url:url.href,shareID:match[1]};
 }
 if(FACEBOOK_HOSTS.has(url.hostname)&&reelPath.test(url.pathname)){url.hash='';return {kind:'facebook',url:url.href};}
 fail('unsupported-source','Link reading currently supports Liftally WOT shares and Facebook Reels. Keep this link and paste the workout text below.');
}
function decodeEntities(text){
 const named={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' ',ndash:'–',mdash:'—',times:'×',hellip:'…',rsquo:'’',lsquo:'‘',rdquo:'”',ldquo:'“'};
 return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(all,key)=>{
  if(key[0]==='#'){const code=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):parseInt(key.slice(1),10);return code>0&&code<=0x10ffff&&!(code>=0xd800&&code<=0xdfff)?String.fromCodePoint(code):all;}
  return named[key.toLowerCase()]??all;
 });
}
function captionFromHTML(html){
 const candidates=[];
 // Parse only public text metadata. Do not evaluate scripts or embedded platform state.
 for(const match of html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)){
  const attributes={};
  for(const attr of match[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))attributes[attr[1].toLowerCase()]=decodeEntities(attr[2]??attr[3]??attr[4]??'');
  const name=(attributes.property||attributes.name||'').toLowerCase();
  if(['og:title','og:description','description','twitter:description'].includes(name)&&attributes.content?.trim())candidates.push({field:name,text:attributes.content.trim()});
 }
 candidates.sort((a,b)=>b.text.length-a.text.length);
 const best=candidates.find(x=>x.text.length>=40&&!/^(?:facebook|log in|login|sign up|登入|登录|註冊|注册)(?:\s*[|·–—-].*)?$/i.test(x.text));
 if(!best)fail('source-unreadable','No readable Reel caption was found. Keep the link and paste the caption or workout text below.',422);
 if(best.text.length>20000)fail('source-too-long','This caption is too long. Paste only the workout sessions below.',422);
 return {sourceText:best.text,field:best.field};
}
async function fetchFacebook(value,{fetchImpl=fetch,timeoutMs=20000,signal=null}={}){
 const initial=sourceLink(value);if(initial.kind!=='facebook')fail('invalid-source','Use a Facebook Reel link.');
 let current=initial.url;const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
 const externalAbort=()=>controller.abort();
 if(signal?.aborted)controller.abort();else signal?.addEventListener('abort',externalAbort,{once:true});
 try{
  for(let hop=0;hop<=5;hop++){
   if(controller.signal.aborted)throw Error('Reading stopped');
   const checked=sourceLink(current);if(checked.kind!=='facebook')fail('unsafe-redirect','This Reel redirects outside supported Facebook pages. Paste its workout text below.',422);
   const response=await fetchImpl(current,{method:'GET',redirect:'manual',signal:controller.signal,headers:{'User-Agent':'Liftally Workout Import',Accept:'text/html,application/xhtml+xml','Accept-Language':'en-US,en;q=0.8'}});
   if([301,302,303,307,308].includes(response.status)){
    const location=response.headers.get('location');await response.body?.cancel();
    if(!location||hop===5)fail('source-unreadable','The Reel could not be resolved. Keep the link and paste the workout text below.',422);
    const next=new URL(location,current).href;
    let target;try{target=sourceLink(next);}catch{fail('unsafe-redirect','The Reel did not resolve to a supported public Facebook page. Paste its workout text below.',422);}
    if(target.kind!=='facebook')fail('unsafe-redirect','The Reel redirects outside Facebook. Paste its workout text below.',422);
    current=target.url;continue;
   }
   if(!response.ok){await response.body?.cancel();fail('source-unreadable','Facebook did not provide readable content. Keep the link and paste the caption or workout text below.',422);}
   if(response.url&&response.url!==current){await response.body?.cancel();fail('unsafe-redirect','Unexpected redirect. Paste the workout text below.',422);}
   const contentType=response.headers.get('content-type')||'';
   if(!/^(text\/html|application\/xhtml\+xml)(?:;|$)/i.test(contentType)){await response.body?.cancel();fail('source-unreadable','The Reel did not return readable page text. Paste its caption below.',422);}
   if(Number(response.headers.get('content-length')||0)>2000000){await response.body?.cancel();fail('source-too-large','The Reel page is too large to read. Paste the workout text below.',422);}
   let bytes=0,html='';const decoder=new TextDecoder();
   for await(const chunk of response.body){bytes+=chunk.byteLength;if(bytes>2000000)fail('source-too-large','The Reel page is too large to read. Paste the workout text below.',422);html+=decoder.decode(chunk,{stream:true});}
   html+=decoder.decode();const caption=captionFromHTML(html);const final=new URL(current);final.search='';final.hash='';
   return {kind:'facebook',sourceURL:final.href,sourceText:caption.sourceText,extraction:'public-post-metadata',field:caption.field};
  }
 }catch(error){if(error instanceof Problem)throw error;fail('source-unreadable','The Reel could not be read. Keep the link and paste the caption or workout text below.',422);}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',externalAbort);}
}
function orderedSnapshot(snapshot){
 const ordered=(items,max)=>{if(!Array.isArray(items)||items.length>max||items.some(x=>!Number.isInteger(x?.order)||x.order<0||x.order>=max)||new Set(items.map(x=>x.order)).size!==items.length)fail('invalid-wot-plan','This WOT share has an unsupported ordering. Open it in Liftally.',422);return [...items].sort((a,b)=>a.order-b.order);};
 const exercise=ex=>{
  if(typeof ex.displayName!=='string'||typeof ex.exerciseKey!=='string'||!ex.exerciseKey||ex.exerciseKey!==key(ex.displayName.trim()))fail('invalid-wot-plan','This WOT share has an incompatible exercise name. Open it in Liftally.',422);
  const type=ex.repPrescriptionType;
  if(type!=null){
   const fixed=ex.targetReps!=null,range=ex.targetRepsMin!=null&&ex.targetRepsMax!=null;
   if(!['fixed','range','perSet'].includes(type)||(type==='fixed'&&!fixed&&!(range&&ex.targetRepsMin===ex.targetRepsMax))||(type==='range'&&(fixed||!range||ex.targetRepsMin>=ex.targetRepsMax))||(type==='perSet'&&!Array.isArray(ex.targetRepsBySet)))fail('invalid-wot-plan','This WOT share has an incompatible rep format. Open it in Liftally.',422);
  }
  return ex;
 };
 return canonicalPlan({title:snapshot.title,days:ordered(snapshot.days,7).map(day=>({...day,exercises:ordered(day.exercises,50).map(exercise)}))});
}
module.exports={sourceLink,captionFromHTML,fetchFacebook,orderedSnapshot};
