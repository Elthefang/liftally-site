'use strict';
const {Problem}=require('./domain.cjs');
function firestoreStore(db,{clock=()=>Date.now()}={}){
 const collection=db.collection('_adminWOTPrivate'),day=86400000;
 function readable(snapshot){
  if(!snapshot.exists)return null;
  const data=snapshot.data(),expiry=data.expiresAt;
  const milliseconds=expiry?.toMillis?.()??(expiry instanceof Date?expiry.getTime():Number(expiry));
  // Logical expiry also applies while Firestore's asynchronous TTL deletion is pending.
  return Number.isFinite(milliseconds)&&milliseconds<=clock()?null:data;
 }
 function expiring(id,data){
  const usage=id.startsWith('usage-')||id.startsWith('read-usage-');
  const anchor=usage?Date.parse(id.slice(id.lastIndexOf('usage-')+6)+'T00:00:00Z'):Number(data.updatedAt??data.createdAt??clock());
  return {...data,expiresAt:new Date((Number.isFinite(anchor)?anchor:clock())+(usage?7:30)*day)};
 }
 return {
 async get(id){return readable(await collection.doc(id).get());},
 async update(id,change){return db.runTransaction(async transaction=>{const ref=collection.doc(id),snapshot=await transaction.get(ref);const next=change(readable(snapshot));if(next)transaction.set(ref,expiring(id,next));return next;});}
};}
async function readShare(db,id){const snapshot=await db.collection('wotSharedPlans').doc(id).get();if(!snapshot.exists)throw new Problem(404,'share-not-found','This shared plan could not be read.');const data=snapshot.data();if(data.schemaVersion!==1)throw new Problem(422,'share-format','Unsupported shared plan.');return {title:data.title,days:data.days};}
module.exports={firestoreStore,readShare};
