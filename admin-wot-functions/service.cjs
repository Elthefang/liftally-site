'use strict';
const {randomUUID}=require('node:crypto');
const {Problem,fail,digest,sourceInput,canonicalPlan,readAI}=require('./domain.cjs');
const {sourceLink,fetchFacebook,orderedSnapshot}=require('./sources.cjs');
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const URL_FOR=id=>`https://liftally.app/wot/weekly-plan/${id}`;
function createService({store,verifyToken,generateAI,createShare,readShare,readFacebook=fetchFacebook,config,clock=()=>Date.now()}){
 async function authorized(token){
  if(!token)fail('sign-in-required','Sign in on Home to continue.',401);
  let identity;try{identity=await verifyToken(token);}catch{fail('sign-in-required','Your sign-in expired. Sign in on Home again.',401);}
  if(!identity?.uid||identity.firebase?.sign_in_provider==='anonymous')fail('sign-in-required','Sign in with a permanent account.',401);
  if(!config.adminUIDs?.includes(identity.uid))fail('admin-only','This account does not have access to this tool.',403);
  return identity.uid;
 }
 async function owned(id,uid){if(!uuid(id))fail('invalid-draft','Choose a valid draft.');const draft=await store.get('draft-'+id);if(!draft||draft.ownerUID!==uid)fail('draft-not-found','This draft is not available to this account.',404);return draft;}
 function publicDraft(draft){return {id:draft.id,version:draft.version,sourceKind:draft.sourceKind||'text',sourceText:draft.sourceText,sourceURL:draft.sourceURL,plan:draft.plan,checks:draft.checks,warnings:draft.warnings,createdAt:draft.createdAt,updatedAt:draft.updatedAt};}
 async function readSource(body,uid){
  const source=sourceLink(body.sourceURL);
  const date=new Date(clock()).toISOString().slice(0,10);
  await store.update('read-usage-'+date,old=>{
   const next=old||{count:0,users:{}};
   if((next.users[uid]||0)>=100||next.count>=500)fail('source-quota','The daily source-reading limit has been reached. Paste the workout text instead.',429);
   next.count++;next.users[uid]=(next.users[uid]||0)+1;return next;
  });
  if(source.kind==='facebook')return readFacebook(source.url);
  let plan;
  try{plan=orderedSnapshot(await readShare(source.shareID));}
  catch(error){if(error instanceof Problem)throw error;fail('wot-unreadable','This WOT share could not be read. Check the original link, or paste the workout text below.',422);}
  const now=clock(),id=randomUUID();
  const draft={id,ownerUID:uid,version:1,sourceKind:'wot',sourceShareID:source.shareID,sourceText:'',sourceURL:source.url,plan,checks:[],warnings:[],createdAt:now,updatedAt:now,publications:{}};
  await store.update('draft-'+id,()=>draft);
  return {kind:'wot',draft:publicDraft(draft)};
 }
 async function claimUsage(uid){
  const date=new Date(clock()).toISOString().slice(0,10);const now=clock();
  await store.update('usage-'+date,old=>{
   const next=old||{count:0,users:{}};const user=next.users[uid]||{count:0,busyUntil:0};
   if(user.busyUntil>now)fail('busy','A draft is already being generated. Wait for it to finish.',409);
   if(user.count>=(config.dailyLimit||30)||next.count>=(config.globalDailyLimit||100))fail('quota','The daily parsing limit has been reached. Try again tomorrow.',429);
   next.count++;next.users[uid]={count:user.count+1,busyUntil:now+120000};return next;
  });return date;
 }
 async function releaseUsage(uid,date){await store.update('usage-'+date,old=>{if(old?.users?.[uid])old.users[uid].busyUntil=0;return old;});}
 async function generate(body,uid,token){
  const input=sourceInput(body);if(!uuid(body.requestID))fail('invalid-request','Try generating the draft again.');
  const jobKey='job-'+digest([uid,body.requestID]);const hash=digest(input);
  const existing=await store.get(jobKey);
  if(existing){if(existing.hash!==hash)fail('request-changed','This request changed. Generate a new draft.',409);if(existing.draftID)return publicDraft(await owned(existing.draftID,uid));fail('busy','This request is already running or failed. Generate a new request to try again.',409);}
  await store.update(jobKey,old=>{if(old)fail('busy','This request is already running.',409);return {hash,state:'running',createdAt:clock()};});
  let date;
  try{
   date=await claimUsage(uid);const raw=await generateAI(input.sourceText,token,body.requestID);const parsed=readAI(raw,input.sourceText);
   const now=clock(),id=randomUUID();const draft={id,ownerUID:uid,version:1,sourceKind:'text',...input,...parsed,createdAt:now,updatedAt:now,publications:{}};
   await store.update('draft-'+id,()=>draft);await store.update(jobKey,old=>({...old,state:'ready',draftID:id}));return publicDraft(draft);
  }catch(error){await store.update(jobKey,old=>({...old,state:'failed'}));throw error;}
  finally{if(date)await releaseUsage(uid,date);}
 }
 async function save(body,uid){
  const draft=await owned(body.id,uid);const plan=canonicalPlan(body.plan);let result;
  await store.update('draft-'+draft.id,current=>{
   if(!current||current.ownerUID!==uid)fail('draft-not-found','This draft is unavailable.',404);
   if(current.version!==body.version)fail('draft-changed','This draft changed in another tab. Reload it before saving.',409);
   if(digest(plan)===digest(current.plan)){result=current;return current;}
   result={...current,plan,version:current.version+1,updatedAt:clock()};return result;
  });return publicDraft(result);
 }
 async function publish(body,uid,token){
  const draft=await owned(body.id,uid);
  if(body.confirmed!==true)fail('confirmation-required','Review the exercises and targets before creating a public link.');
  const plan=canonicalPlan(body.plan);
  if(draft.version!==body.version||digest(plan)!==digest(draft.plan))fail('draft-changed','Save and review the latest draft before creating a link.',409);
  const hash=digest(plan);let publication;
  await store.update('draft-'+draft.id,current=>{
   if(!current||current.ownerUID!==uid||current.version!==body.version||digest(current.plan)!==hash)fail('draft-changed','The draft changed. Review it again.',409);
   const previous=current.publications?.[hash];
   if(previous){publication={...previous,existing:true};return current;}
   if(Object.keys(current.publications||{}).length>=20)fail('publish-limit','Create a new draft before publishing more revisions.',429);
   publication={state:'creating',startedAt:clock()};return {...current,publications:{...current.publications,[hash]:publication}};
  });
  if(publication.state==='verified')return {url:URL_FOR(publication.shareID),reused:true};
  if(publication.existing&&!publication.shareID)fail('publish-pending','A previous publish request has not been confirmed. Do not retry or create another copy; check the creator share index first.',409);
  let shareID=publication.shareID;
  if(!shareID){
   try{
    shareID=await createShare(plan,token);
    await store.update('draft-'+draft.id,current=>({...current,publications:{...current.publications,[hash]:{...publication,state:'verifying',shareID}}}));
   }catch(error){await store.update('draft-'+draft.id,current=>({...current,publications:{...current.publications,[hash]:{...publication,state:'unconfirmed'}}}));throw new Problem(502,'publish-unconfirmed','The sharing request was not confirmed. Your draft is safe. Check the creator share index before retrying to avoid duplicate links.');}
  }
  let saved;try{saved=canonicalPlan(await readShare(shareID));}catch{fail('verification-pending','The link was created, but could not be verified. Try Verify link again; a second link will not be created.',502);}
  if(digest(saved)!==hash)fail('share-mismatch','The sharing service changed the plan. This link will not be presented; your draft is safe.',502);
  await store.update('draft-'+draft.id,current=>({...current,publications:{...current.publications,[hash]:{state:'verified',shareID,verifiedAt:clock()}}}));
  return {url:URL_FOR(shareID),reused:Boolean(publication.existing)};
 }
 return {async handle(action,body,token){
  const uid=await authorized(token);
  if(action==='access')return {authorized:true,ownerKey:digest(uid),dailyLimit:config.dailyLimit||30};
  if(action==='read-source')return readSource(body,uid);
  if(action==='generate')return generate(body,uid,token);
  if(action==='draft')return publicDraft(await owned(body.id,uid));
  if(action==='save')return save(body,uid);
  if(action==='publish')return publish(body,uid,token);
  fail('not-found','This action is not available.',404);
 }};
}
module.exports={createService};
