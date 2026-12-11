'use strict';
// Isolated website codebase: never imported by existing website/App Functions.
const {onRequest}=require('firebase-functions/v2/https');
const {defineSecret}=require('firebase-functions/params');
const administratorUIDs=defineSecret('ADMIN_WOT_UIDS');
const {initializeApp,getApps}=require('firebase-admin/app');
const {getAuth}=require('firebase-admin/auth');
const {getFirestore}=require('firebase-admin/firestore');
const {createService}=require('./service.cjs');
const {firestoreStore,readShare}=require('./adapters.cjs');
const {generateAI,createShare,PROJECT}=require('./upstream.cjs');
const {fetchFacebook}=require('./sources.cjs');
if(!getApps().length)initializeApp({projectId:PROJECT});
const config=()=>({adminUIDs:process.env.ADMIN_WOT_ENABLED==='false'?[]:(administratorUIDs.value()||'').split(',').map(v=>v.trim()).filter(Boolean),dailyLimit:30,globalDailyLimit:100});
exports.adminWOT=onRequest({region:'us-central1',secrets:[administratorUIDs],serviceAccount:'liftally-admin-wot-runtime@myappproject-f71fd.iam.gserviceaccount.com',invoker:'public',timeoutSeconds:120,memory:'256MiB',minInstances:0,maxInstances:2,concurrency:10,cors:['https://liftally.app','https://myappproject-f71fd.web.app']},async(req,res)=>{
 res.set('Cache-Control','no-store');
 res.set('X-Content-Type-Options','nosniff');
 if(req.method!=='POST'){res.status(405).json({error:{code:'method-not-allowed',message:'Use POST.'}});return;}
 if(!req.is('application/json')){res.status(415).json({error:{code:'content-type',message:'Use JSON.'}});return;}
 if(Buffer.byteLength(JSON.stringify(req.body||{}))>150000){res.status(413).json({error:{code:'too-large',message:'This request is too large.'}});return;}
 const sourceAbort=new AbortController();res.once('close',()=>{if(!res.writableEnded)sourceAbort.abort();});
 const db=getFirestore();const service=createService({store:firestoreStore(db),verifyToken:token=>getAuth().verifyIdToken(token,true),generateAI,createShare,readShare:id=>readShare(db,id),readFacebook:url=>fetchFacebook(url,{signal:sourceAbort.signal}),config:config()});
 const match=/^Bearer ([^\s]+)$/i.exec(req.get('Authorization')||'');const action=req.path.replace(/^\/api\/admin-wot\//,'').replace(/^\/+|\/+$/g,'');
 try{res.json({result:await service.handle(action,req.body||{},match?.[1])});}
 catch(error){res.status(error.status||500).json({error:{code:error.code||'service-unavailable',message:error.status?error.message:'The service is unavailable. Your draft is safe.'}});}
});
