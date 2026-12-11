// Same-origin presentation adapter; no authentication or editor rules change.
(()=>{
 if(window.parent===window||new URLSearchParams(location.search).get('embed')!=='plan-week')return;
 document.documentElement.dataset.embedded='true';
 const tell=value=>window.parent.postMessage(value,location.origin);
 let pendingSource=null,sourceProcessing=false;const seenSources=new Set();
 // Only the containing same-origin planner may hand off a source. Taking the
 // request never bypasses the admin controller's authorization or confirmation.
 window.liftallyAdminSourceBridge=Object.freeze({take(){const value=pendingSource;pendingSource=null;return value;},setProcessing(value){sourceProcessing=value===true;reportBusy();}});
 window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==window.parent)return;
  if(event.data?.type==='liftally-admin-source-cancel'){if(pendingSource?.requestID===event.data.requestID)pendingSource=null;return;}
  if(event.data?.type!=='liftally-admin-source')return;
  const {sourceURL,requestID}=event.data;
  if(typeof sourceURL!=='string'||sourceURL.length>2000||typeof requestID!=='string'||!/^[a-f0-9-]{36}$/i.test(requestID)||seenSources.has(requestID))return;
  let url;try{url=new URL(sourceURL);}catch{return;}
  if(url.protocol!=='https:'||url.port||url.username||url.password||!['facebook.com','www.facebook.com','m.facebook.com'].includes(url.hostname)||!/^\/(?:share\/r\/[A-Za-z0-9]+|reel\/\d+)\/?$/.test(url.pathname))return;
  seenSources.add(requestID);if(seenSources.size>100)seenSources.delete(seenSources.values().next().value);
  pendingSource={sourceURL:url.href,requestID};window.dispatchEvent(new Event('liftally-admin-source-available'));
 });
 tell({type:'liftally-admin-source-ready'});
 let scheduled=false;
 const measure=()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;const workspace=document.querySelector('.workspace');if(workspace)tell({type:'liftally-admin-size',height:workspace.getBoundingClientRect().bottom+scrollY+20});});};
 new ResizeObserver(measure).observe(document.querySelector('.workspace'));
 window.addEventListener('message',event=>{if(event.origin===location.origin&&event.source===window.parent&&event.data?.type==='liftally-admin-measure')measure();});
 const reportBusy=()=>tell({type:'liftally-admin-busy',busy:sourceProcessing||document.getElementById('reviewSection')?.inert===true||['Reading source…','Generating…'].includes(document.getElementById('generateDraft')?.textContent)||document.getElementById('publishAdmin')?.textContent==='Creating & verifying…'});
 new MutationObserver(reportBusy).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['inert']});
 reportBusy();
 window.addEventListener('liftally-admin-editor-change',measure);
 measure();
})();
