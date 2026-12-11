import {signedInUser,createPayload,toLocalPlan,validateSnapshot} from '/wot-planner-links.js?v=20261210-1';
const $=id=>document.getElementById(id);
const editor=window.liftallyAdminEditor;
let account=null,ownerKey=null,draft=null,authorized=false,busy=false,epoch=0,lastEditorSignature='',publishedSignature='',sourceSignature='';
let busyKind=null,readSequence=0,readController=null,incomingSourceBusy=false;
const snapshot=()=>createPayload(editor.getPlan());
const sourceValue=()=>({sourceText:$('sourceText').value,sourceURL:$('sourceURL').value});
const signature=value=>JSON.stringify(value);
const storageKey=()=>ownerKey?'liftally.adminWOT.session.v1.'+ownerKey:null;
function sessionSave(){if(!ownerKey)return;try{sessionStorage.setItem(storageKey(),JSON.stringify({...sourceValue(),textFallback:!$('textFallback').hidden,draftID:draft?.id||null}));}catch{/* Session restore is optional; server drafts remain available by ID. */}}
function errorAt(id,message){$(id).textContent=message;$(id).hidden=!message;}
function setBusy(value,kind='generate'){if(value)editor.cancelSaveFeedback?.();busy=value;busyKind=value?kind:null;$('generateDraft').disabled=value||!authorized;$('sourceText').disabled=value||!authorized;$('sourceURL').disabled=value||!authorized;$('reviewSection').inert=value;$('generateDraft').textContent=value?(kind==='read'?'Reading source…':'Generating…'):'Generate draft';$('cancelSourceRead').hidden=!(value&&kind==='read');}
function editorChanged(){
 $('confirmReviewed').checked=false;$('publishAdmin').disabled=true;
 $('storageStatus').textContent='Private admin draft';
 const current=signature(editor.getPlan());if(current!==lastEditorSignature){$('publishedResult').hidden=true;publishedSignature='';lastEditorSignature=current;}
 if(draft)$('adminReviewStatus').textContent=editor.isDirty()?'Unsaved review changes. Save draft before sharing.':'Private draft saved. Review before creating a public link.';
}
window.addEventListener('liftally-admin-editor-change',editorChanged);
function placeSourcePanel(inReview){
 $('reviewSource').open=false;
 $(inReview?'reviewSourceContent':'sourceInputMount').append($('sourcePanel'));
}
function applyDraft(value){
 const validated=validateSnapshot({schemaVersion:1,...value.plan});draft=value;
 editor.setPlan(toLocalPlan(validated));sourceSignature=signature({sourceText:value.sourceText,sourceURL:value.sourceURL});
 $('sourceText').value=value.sourceText;$('sourceURL').value=value.sourceURL||'';$('sourceChanged').hidden=true;$('textFallback').hidden=true;
 $('reviewSection').hidden=false;$('publishedResult').hidden=true;
 placeSourcePanel(true);$('pageTitle').focus({preventScroll:true});editorChanged();sessionSave();
}
async function call(action,body={},timeout=90000,externalSignal=null){
 if(!account)throw Object.assign(Error('Sign in on Home to continue.'),{status:401});
 const user=await signedInUser();if(!user||user.uid!==account?.uid){const e=Error('Your account changed. Sign in and check access again.');e.status=401;throw e;}
 const token=await user.getIdToken(),controller=new AbortController(),abort=()=>controller.abort();
 if(externalSignal?.aborted)controller.abort();else externalSignal?.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(()=>controller.abort(new DOMException('The request timed out.','TimeoutError')),timeout);
 try{
  const response=await fetch('/api/admin-wot/'+action,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(body),signal:controller.signal});
  const value=await response.json().catch(()=>({}));if(!response.ok||value.error){const e=Error(value.error?.message||'The admin service is unavailable. Your text and draft have been kept.');e.status=response.status;e.code=value.error?.code;throw e;}return value.result;
 }finally{clearTimeout(timer);externalSignal?.removeEventListener('abort',abort);}
}
function sourceChanged(){sessionSave();$('sourceChanged').hidden=!draft||signature(sourceValue())===sourceSignature;$('confirmReviewed').checked=false;$('publishAdmin').disabled=true;if(!busy)setBusy(false);}
$('sourceText').addEventListener('input',sourceChanged);$('sourceURL').addEventListener('input',()=>{$('sourceReadStatus').textContent='';$('textFallback').hidden=true;sourceChanged();});
async function checkAccess(){
 const run=++epoch;readSequence++;readController?.abort();readController=null;authorized=false;account=null;ownerKey=null;draft=null;setBusy(false);
 placeSourcePanel(false);editor.reset();$('publishedResult').hidden=true;$('createLink').disabled=false;
 $('adminWorkspace').hidden=false;$('reviewSection').hidden=true;$('accessPanel').hidden=false;$('adminSignIn').hidden=true;$('retryAccess').hidden=true;$('accessStatus').textContent='Checking access…';
 try{
  const user=await signedInUser();if(run!==epoch)return;
  if(!user){$('accessStatus').textContent='Sign in to continue.';$('adminSignIn').hidden=false;return;}
  account=user;const access=await call('access',{},20000);if(run!==epoch)return;
  ownerKey=access.ownerKey;authorized=true;setBusy(false);$('accessPanel').hidden=true;$('adminWorkspace').hidden=false;$('reviewSection').hidden=true;
  $('generateDraft').disabled=false;$('sourceText').disabled=false;$('sourceURL').disabled=false;errorAt('sourceError','');
  let saved;try{saved=JSON.parse(sessionStorage.getItem(storageKey())||'null');}catch{}
  $('sourceText').value=saved?.sourceText||'';$('sourceURL').value=saved?.sourceURL||'';$('textFallback').hidden=saved?.textFallback!==true;
  $('resumePanel').hidden=!saved?.draftID;$('resumeDraft').onclick=async()=>{try{const value=await call('draft',{id:saved.draftID});if(run===epoch){applyDraft(value);$('resumePanel').hidden=true;}}catch(e){errorAt('sourceError',e.message);}};
  await consumeLinkedSource();
 }catch(e){if(run!==epoch)return;$('accessStatus').textContent=e.status===403?'This account does not have access.':e.status===401?'Google/Email sign-in needs to be refreshed. Sign in on Home again.':e.status?'Administrator service could not verify access. Check access again; your draft is unchanged.':e.name==='TimeoutError'?'Administrator access check timed out. Your draft is unchanged.':e.message||'Could not check sign-in. Check access again.';$('adminSignIn').hidden=false;$('retryAccess').hidden=false;}
}
$('retryAccess').addEventListener('click',checkAccess);
function lockTool(){epoch++;readSequence++;readController?.abort();readController=null;authorized=false;busy=false;account=null;ownerKey=null;draft=null;setBusy(false);placeSourcePanel(false);editor.reset();$('sourceText').value='';$('sourceURL').value='';$('textFallback').hidden=true;$('sourceReadStatus').textContent='';$('publishedResult').hidden=true;$('adminWorkspace').hidden=false;$('reviewSection').hidden=true;$('accessPanel').hidden=false;$('accessStatus').textContent='Tool locked. Check access to continue.';$('retryAccess').hidden=false;$('adminSignIn').hidden=false;}
async function replaceApproved(read=false){
 if(!draft&&!(read&&$('sourceText').value.trim()))return true;
 const dialog=$('replaceConfirm');dialog.querySelector('p').textContent=read?'Reading a new source can replace the text and draft on screen. A failed read leaves them unchanged.':'A new AI result will replace the draft on screen. Your saved draft is not changed until generation succeeds.';
 dialog.querySelector('[value="replace"]').textContent='Generate new draft';dialog.showModal();return new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='replace'),{once:true}));
}
async function readSource(approved=false){
 if(busy||!authorized)return;const sourceURL=$('sourceURL').value.trim();errorAt('sourceError','');
 if(!sourceURL){errorAt('sourceError','Paste a WOT share or Facebook Reel link first.');$('sourceURL').focus();return;}
 if(!approved&&!await replaceApproved(true))return;
 const run=epoch,sequence=++readSequence;readController=new AbortController();setBusy(true,'read');$('sourceReadStatus').textContent='Reading source…';
 try{
  const result=await call('read-source',{sourceURL},35000,readController.signal);
  if(run!==epoch||sequence!==readSequence||$('sourceURL').value.trim()!==sourceURL)return;
  if(result.kind==='wot'){
   applyDraft(result.draft);$('sourceReadStatus').textContent='WOT plan loaded directly. No AI used. Review before sharing.';$('reviewSection').scrollIntoView({block:'start',behavior:'smooth'});return result;
  }else if(result.kind==='facebook'){
   if(typeof result.sourceText!=='string'||!result.sourceText.trim()||result.sourceText.length>20000||typeof result.sourceURL!=='string')throw Error('No supported source text was returned. Paste the workout text below.');
   $('sourceText').value=result.sourceText;$('sourceURL').value=result.sourceURL;$('sourceChanged').hidden=true;sessionSave();
   $('sourceReadStatus').textContent='';$('generationStatus').textContent='';return result;
  }else throw Error('This source is not supported. Paste the workout text below.');
 }catch(e){if(run===epoch&&sequence===readSequence){$('textFallback').hidden=false;$('sourceReadStatus').textContent='Paste the workout text to continue. Your draft is unchanged.';errorAt('sourceError',e.name==='TimeoutError'?'Reading timed out. Keep the link and paste the workout text below.':e.message||'Could not read this source. Paste its workout text below.');}}
 finally{if(run===epoch&&sequence===readSequence){readController=null;setBusy(false);}}
}
$('sourceURL').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();generateDraft();}});
$('cancelSourceRead').addEventListener('click',()=>{if(busyKind!=='read')return;readSequence++;readController?.abort();readController=null;setBusy(false);$('sourceReadStatus').textContent='Reading cancelled. Your text and draft are unchanged.';$('sourceURL').focus();});
async function generateDraft(sourceApproved=false){
 if(busy||!authorized)return;errorAt('sourceError','');
 const run=epoch,useText=!$('textFallback').hidden&&Boolean($('sourceText').value.trim());
 if(!useText){
  if(!$('sourceURL').value.trim()){$('textFallback').hidden=false;errorAt('sourceError','Paste a source link or workout text to generate a draft.');$('sourceURL').focus();return;}
  if((sourceApproved!==true&&!await replaceApproved(true))||run!==epoch||!authorized)return;
  const result=await readSource(true);if(!result||run!==epoch||!authorized)return;
  if(result.kind==='wot')return;
 }else if(!await replaceApproved()||run!==epoch||!authorized)return;
 const input=sourceValue();
 if(input.sourceText.trim().length<15){$('textFallback').hidden=false;errorAt('sourceError','Paste workout details including exercise names.');$('sourceText').focus();return;}
 setBusy(true);$('generationStatus').textContent='Generating draft…';
 try{const result=await call('generate',{...input,requestID:crypto.randomUUID()});if(run!==epoch)return;applyDraft(result);$('textFallback').hidden=true;$('generationStatus').textContent='';$('reviewSection').scrollIntoView({block:'start',behavior:'smooth'});}
 catch(e){if(run===epoch){$('textFallback').hidden=false;errorAt('sourceError',e.name==='TimeoutError'?'The request timed out. Your text is still here. Check the service before trying again.':e.message);$('generationStatus').textContent='No draft was replaced.';}}
 finally{if(run===epoch)setBusy(false);}
}
$('generateDraft').addEventListener('click',()=>generateDraft());
async function consumeLinkedSource(){
 if(!authorized||busy||incomingSourceBusy)return;
 const request=window.liftallyAdminSourceBridge?.take();if(!request)return;
 const run=epoch;incomingSourceBusy=true;window.liftallyAdminSourceBridge?.setProcessing(true);
 try{
  // Ask before replacing an existing private source/draft, then use the same
  // read/generate path as the standalone tool. No publication happens here.
  if(!await replaceApproved(true)||run!==epoch||!authorized)return;
  $('sourceURL').value=request.sourceURL;$('sourceText').value='';$('textFallback').hidden=true;
  $('sourceReadStatus').textContent='';$('resumePanel').hidden=true;placeSourcePanel(false);sourceChanged();
  await generateDraft(true);
 }finally{
  incomingSourceBusy=false;window.liftallyAdminSourceBridge?.setProcessing(false);
  if(authorized&&!busy)queueMicrotask(()=>consumeLinkedSource().catch(e=>errorAt('sourceError',e.message||'Could not open this source.')));
 }
}
window.addEventListener('liftally-admin-source-available',()=>{consumeLinkedSource().catch(e=>errorAt('sourceError',e.message||'Could not open this source. Paste the workout text to continue.'));});
$('reviewSource').addEventListener('toggle',()=>{
 if($('reviewSource').open&&draft)$('textFallback').hidden=!$('sourceText').value.trim();
});
async function saveReview(){
 if(!draft||busy)return;errorAt('adminReviewError','');const current=snapshot();
 const run=epoch;let savedSuccessfully=false;busy=true;$('reviewSection').inert=true;
 try{const saved=await call('save',{id:draft.id,version:draft.version,plan:current});if(run!==epoch)return;draft=saved;editor.markSaved();sessionSave();editorChanged();$('adminReviewStatus').textContent='Private review changes saved.';savedSuccessfully=true;}
 catch(e){if(run===epoch)errorAt('adminReviewError',e.message);}
 finally{if(run===epoch){busy=false;$('reviewSection').inert=false;}}
 if(savedSuccessfully&&run===epoch)editor.offerSharing?.();
}
window.addEventListener('liftally-admin-save',()=>saveReview().catch(e=>errorAt('adminReviewError',e.message)));
window.addEventListener('liftally-admin-restore',()=>{if(!draft||busy)return;if(editor.isDirty()&&!confirm('Restore the last saved review? Unsaved changes will be discarded.'))return;const input=sourceValue();applyDraft(draft);$('sourceText').value=input.sourceText;$('sourceURL').value=input.sourceURL;sourceChanged();});
window.addEventListener('liftally-admin-publish',()=>{
 if(!draft||busy)return;errorAt('adminReviewError','');
 if(editor.isDirty()||!editor.isShareReady?.()){errorAt('adminReviewError','Save draft, then review the latest changes before sharing.');$('save').focus();return;}
 if(signature(sourceValue())!==sourceSignature){errorAt('adminReviewError','Source text changed. Restore the saved source or generate a new draft before sharing.');return;}
 let plan;try{plan=snapshot();}catch(e){errorAt('adminReviewError',e.message);return;}
 $('publishSummary').textContent=`${plan.title} · ${plan.days.length} days · ${plan.days.reduce((n,d)=>n+d.exercises.length,0)} exercises`;$('confirmReviewed').checked=false;$('publishAdmin').disabled=true;errorAt('publishError','');$('adminConfirm').showModal();
});
$('confirmReviewed').addEventListener('change',()=>{$('publishAdmin').disabled=!$('confirmReviewed').checked;});
$('cancelPublish').addEventListener('click',()=>{if(!busy)$('adminConfirm').close();});
$('adminConfirm').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
$('adminConfirmForm').addEventListener('submit',async event=>{
 event.preventDefault();if(busy||!authorized||!$('confirmReviewed').checked)return;
 let plan;try{plan=snapshot();}catch(e){errorAt('publishError',e.message);return;}
 const version=draft.version,id=draft.id;const run=epoch;busy=true;$('publishAdmin').disabled=true;$('cancelPublish').disabled=true;$('publishAdmin').textContent='Creating & verifying…';
 try{const result=await call('publish',{id,version,plan,confirmed:true});if(run!==epoch)return;publishedSignature=signature(plan);$('adminShareURL').value=result.url;$('viewAdminLink').href=result.url;$('nativeShareAdminLink').hidden=!window.LiftallyPlanSharing?.supportsNativeShare();$('publishedResult').hidden=false;$('adminConfirm').close();$('adminReviewStatus').textContent='Link ready.';if(editor.showShareCard)await editor.showShareCard(result.url);}
 catch(e){if(run===epoch){errorAt('publishError',e.message);if(e.code==='verification-pending')$('publishAdmin').textContent='Verify link';else if(e.code==='publish-pending'||e.code==='publish-unconfirmed')$('confirmReviewed').checked=false;}}
 finally{if(run===epoch){busy=false;$('cancelPublish').disabled=false;$('publishAdmin').disabled=!$('confirmReviewed').checked;if($('publishAdmin').textContent!=='Verify link')$('publishAdmin').textContent='Copy link';}}
});
$('copyAdminLink').addEventListener('click',async()=>{try{await window.LiftallyPlanSharing.copy($('adminShareURL').value);$('copyAdminLink').textContent='Copied';}catch{$('adminShareURL').focus();$('adminShareURL').select();}});
$('nativeShareAdminLink').addEventListener('click',()=>{window.LiftallyPlanSharing.share($('adminShareURL').value,draft?.plan.title).catch(error=>{if(error.name!=='AbortError')$('adminReviewStatus').textContent='Use Copy link to share this plan.';});});
window.addEventListener('beforeunload',event=>{if(busy){event.preventDefault();event.returnValue='';}});
checkAccess();
// Clear private content immediately if another tab changes or signs out the account.
// Match signedInUser's configuration-first order, including when SDK modules are cached.
import('/firebase/firebase-config.production.js').then(()=>import('/firebase/firebase-client.js')).then(module=>module.getLiftallyFirebaseClient()).then(client=>{
 client.sdk.auth.onAuthStateChanged(client.auth,user=>{if(account&&(!user||user.isAnonymous||user.uid!==account.uid))lockTool();});
}).catch(()=>{});
