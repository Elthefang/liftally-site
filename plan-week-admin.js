// The shared input routes supported video links to an independently authorized
// private workspace. Ordinary WOT import and all server-side checks stay intact.
const $=id=>document.getElementById(id);
let identity=null,allowed=false,sequence=0,controller=null,frame=null,working=false,pendingSource=null,frameReady=false;
function updateLinkInput(){
 $('workoutLink').placeholder=allowed?'Paste Liftally workout or Facebook Reel link':'Paste Liftally workout link';
 if(!$('previewLink').disabled){$('previewLink').setAttribute('aria-label',allowed?'Import link':'Import shared plan');$('previewLink').title=allowed?'Import link':'Import shared plan';}
}
function hideImporter(){
 allowed=false;working=false;pendingSource=null;frameReady=false;
 $('videoImportPanel').hidden=true;$('planner').hidden=false;
 $('backToPlanner').disabled=false;$('videoImportStatus').textContent='';
 frame?.remove();frame=null;updateLinkInput();
}
async function verifyAccess(user){
 const run=++sequence;controller?.abort();controller=null;identity=user;hideImporter();
 const named=Boolean(user&&!user.isAnonymous&&user.uid);
 $('planWeekSignIn').hidden=named;
 if(!named)return;
 const request=new AbortController();controller=request;const timer=setTimeout(()=>request.abort(),20000);
 try{
  const token=await user.getIdToken();if(run!==sequence)return;
  const response=await fetch('/api/admin-wot/access',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:'{}',signal:request.signal});
  const value=await response.json();
  if(run!==sequence||identity!==user||!response.ok||value.result?.authorized!==true)return;
  allowed=true;updateLinkInput();
 }catch{/* Fail closed; ordinary link import remains available. */}
 finally{clearTimeout(timer);if(run===sequence)controller=null;}
}
function videoSource(value){
 try{
  if(typeof value!=='string'||value.trim().length>2000)return null;
  const url=new URL(value.trim());
  if(url.protocol!=='https:'||url.port||url.username||url.password)return null;
  if(!['facebook.com','www.facebook.com','m.facebook.com'].includes(url.hostname)||!/^\/(?:share\/r\/[A-Za-z0-9]+|reel\/\d+)\/?$/.test(url.pathname))return null;
  url.hash='';return url.href;
 }catch{return null;}
}
function deliverSource(){
 if(allowed&&identity&&!identity.isAnonymous&&frame&&frameReady&&pendingSource)frame.contentWindow?.postMessage(pendingSource,location.origin);
}
function openImporter(sourceURL){
 if(!allowed||!identity||identity.isAnonymous||working)return;
 pendingSource={type:'liftally-admin-source',sourceURL,requestID:crypto.randomUUID()};
 if(!frame){
  frameReady=false;frame=document.createElement('iframe');const mounted=frame;
  frame.title='Video to plan';frame.src='/admin-wot?embed=plan-week';frame.referrerPolicy='same-origin';frame.allow='web-share';
  frame.addEventListener('load',()=>{if(frame!==mounted||!allowed)return;frameReady=true;deliverSource();});
  $('videoImportContent').append(frame);
 }
 $('planner').hidden=true;$('videoImportPanel').hidden=false;
 frame.contentWindow?.postMessage({type:'liftally-admin-measure'},location.origin);deliverSource();
 $('backToPlanner').focus({preventScroll:true});
}
$('insertLinkForm').addEventListener('submit',event=>{
 const sourceURL=videoSource($('workoutLink').value);if(!sourceURL)return;
 // Capture the video submission before the ordinary WOT-only submit handler.
 event.preventDefault();event.stopImmediatePropagation();
 if(!allowed||!identity||identity.isAnonymous){$('importLinkError').textContent='Video import is available to authorized administrators only. Paste a Liftally workout link.';$('importLinkError').hidden=false;return;}
 $('importLinkError').hidden=true;openImporter(sourceURL);
},true);
$('workoutLink').addEventListener('input',updateLinkInput);
$('backToPlanner').addEventListener('click',()=>{
 if(working)return;
 if(pendingSource)frame?.contentWindow?.postMessage({type:'liftally-admin-source-cancel',requestID:pendingSource.requestID},location.origin);pendingSource=null;
 $('videoImportPanel').hidden=true;$('planner').hidden=false;
 $('workoutLink').focus({preventScroll:true});
});
window.addEventListener('message',event=>{
 if(!allowed||!frame||event.origin!==location.origin||event.source!==frame.contentWindow)return;
 if(event.data?.type==='liftally-admin-source-ready'){frameReady=true;deliverSource();}
 if(event.data?.type==='liftally-admin-size'&&Number.isFinite(event.data.height))frame.style.height=Math.max(360,Math.min(20000,Math.ceil(event.data.height)))+'px';
 if(event.data?.type==='liftally-admin-busy'){
  working=event.data.busy===true;$('backToPlanner').disabled=working;
  $('videoImportStatus').textContent=working?'Working…':'';
 }
});
// Account changes remove the private frame and any pending source request.
import('/firebase/firebase-config.production.js').then(()=>import('/firebase/firebase-client.js')).then(module=>module.getLiftallyFirebaseClient()).then(client=>{
 client.sdk.auth.onAuthStateChanged(client.auth,user=>{verifyAccess(user);});
 window.addEventListener('pageshow',event=>{if(event.persisted)verifyAccess(client.auth.currentUser);});
}).catch(()=>{sequence++;controller?.abort();identity=null;hideImporter();});
