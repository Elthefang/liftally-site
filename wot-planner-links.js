/* Public WOT snapshots only. No App exercise library or training history is read. */
const SHARE_ORIGIN = 'https://liftally.app';
const SHARE_PATH = /^\/wot\/weekly-plan\/([A-Za-z0-9_-]{32})$/;
const PROJECT = 'myappproject-f71fd';
export const normalizedKey = name => name.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export function parseShareLink(text) {
  let url;
  try { url = new URL(text.trim()); } catch { throw Error('Paste a Liftally shared plan link.'); }
  const match = url.pathname.match(SHARE_PATH);
  if (url.origin !== SHARE_ORIGIN || url.username || url.password || url.search || url.hash || !match) throw Error('Use a link like https://liftally.app/wot/weekly-plan/…');
  return match[1];
}
const validInt = (n,min,max) => Number.isInteger(n) && n >= min && n <= max;
function targets(source) {
  const result = {targetSets:null,targetReps:null,targetRepsMin:null,targetRepsMax:null,repPrescriptionType:null,targetRepsBySet:null};
  for (const key of ['targetSets','targetReps','targetRepsMin','targetRepsMax']) {
    if (source[key] != null) { if (!validInt(source[key],1,key === 'targetSets' ? 20 : 100)) throw Error('This plan contains unsupported set or rep targets.'); result[key]=source[key]; }
  }
  if (source.targetRangeDescending === true) throw Error('Descending rep ranges cannot be imported on the website yet. Open this plan in Liftally.');
  if ((result.targetRepsMin === null) !== (result.targetRepsMax === null) || (result.targetRepsMin !== null && result.targetRepsMin > result.targetRepsMax)) throw Error('This plan contains an invalid rep range.');
  const modes = [result.targetReps !== null,result.targetRepsMin !== null,source.targetRepsBySet != null].filter(Boolean).length;
  if (modes > 1) throw Error('This plan contains conflicting rep targets.');
  if (source.targetRepsBySet != null) {
    if (!Array.isArray(source.targetRepsBySet) || !result.targetSets || source.targetRepsBySet.length !== result.targetSets || !source.targetRepsBySet.every(n=>validInt(n,1,100))) throw Error('This plan has invalid per-set rep targets.');
    result.targetRepsBySet=[...source.targetRepsBySet]; result.repPrescriptionType='perSet';
  } else if(result.targetRepsMin !== null) result.repPrescriptionType='range';
  else if(result.targetReps !== null) result.repPrescriptionType='fixed';
  if (result.targetRepsMin !== null && result.targetRepsMin === result.targetRepsMax) { result.targetReps=result.targetRepsMin;result.targetRepsMin=null;result.targetRepsMax=null;result.repPrescriptionType='fixed'; }
  if (source.repPrescriptionType != null && !(source.repPrescriptionType === 'range' && result.repPrescriptionType === 'fixed') && source.repPrescriptionType !== result.repPrescriptionType) throw Error('This plan uses an unsupported rep format.');
  return result;
}
function text(value,max,label) {
  if (typeof value !== 'string' || !value.trim() || [...value.trim()].length > max) throw Error(`This plan has an invalid ${label}.`);
  return value.trim();
}
function ordered(values,max,label) {
  if (!Array.isArray(values) || values.length > max || !values.every(v=>v && validInt(v.order,0,max-1)) || new Set(values.map(v=>v.order)).size !== values.length) throw Error(`This plan has invalid ${label}.`);
  return [...values].sort((a,b)=>a.order-b.order);
}
export function validateSnapshot(value) {
  if (!value || value.schemaVersion !== 1) throw Error('This shared plan format is not supported.');
  const title=text(value.title,80,'plan name');
  const days=ordered(value.days,7,'training days');
  if (!days.length) throw Error('This shared plan has no training days.');
  let count=0;
  const result=days.map(day=>({name:text(day.displayName,60,'day name'),exercises:ordered(day.exercises,50,'exercises').map(exercise=>{
    count++; const name=text(exercise.displayName,100,'exercise name');
    if (typeof exercise.exerciseKey !== 'string' || !exercise.exerciseKey || exercise.exerciseKey.length > 120 || exercise.exerciseKey !== normalizedKey(name)) throw Error('This plan has an incompatible exercise name. Open it in Liftally.');
    return {exerciseName:name,...targets(exercise)};
  })}));
  if (count < 1 || count > 100) throw Error('A shared plan must contain 1–100 exercises.');
  return {name:title,days:result,exerciseCount:count,...(value.explanation ? {hasExplanation:true} : {})};
}
function firestoreValue(value) {
  if (!value || typeof value !== 'object') throw Error('This shared plan could not be read.');
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) { const n=Number(value.integerValue);if(!Number.isSafeInteger(n))throw Error('Invalid number in shared plan.');return n; }
  if ('booleanValue' in value) return value.booleanValue;
  if ('nullValue' in value) return null;
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(firestoreValue);
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields || {}).map(([k,v])=>[k,firestoreValue(v)]));
  throw Error('This shared plan contains an unsupported value.');
}
export function decodeDocument(document) {
  return validateSnapshot(firestoreValue({mapValue:{fields:document.fields}}));
}
export function toLocalPlan(snapshot,uuid=()=>crypto.randomUUID()) {
  return {planID:uuid(),name:snapshot.name,days:snapshot.days.map((day,index)=>({id:uuid(),dayNumber:index+1,name:day.name,exercises:day.exercises.map(exercise=>({id:uuid(),...exercise,targetRepsBySet:exercise.targetRepsBySet ? [...exercise.targetRepsBySet] : null}))}))};
}
export function createPayload(plan) {
  const snapshot={schemaVersion:1,title:plan.name,days:plan.days.map((day,order)=>({displayName:day.name,order,exercises:day.exercises.map((exercise,order)=>({displayName:exercise.exerciseName,exerciseKey:normalizedKey(exercise.exerciseName),order,...targets(exercise)}))}))};
  validateSnapshot(snapshot);
  // Per-set reps use the existing v1 array extension. The App's wire enum
  // accepts only fixed/range, so do not send our local-only "perSet" label.
  return {
    title:snapshot.title,
    days:snapshot.days.map(day=>({
      ...day,
      exercises:day.exercises.map(exercise=>Object.fromEntries(
        Object.entries(exercise).filter(([key,value])=>value !== null && !(key === 'repPrescriptionType' && value === 'perSet'))
      ))
    }))
  };
}
let configPromise,clientPromise;
async function config() {
  if (!configPromise) configPromise=import('/firebase/firebase-config.production.js').then(()=>{
    const env=window.LIFTALLY_FIREBASE_ENV;
    if (env?.environment !== 'production' || env.firebaseConfig?.projectId !== PROJECT) throw Error('Plan sharing is unavailable in this environment.');
    return env.firebaseConfig;
  }).catch(error=>{configPromise=null;throw error;});
  return configPromise;
}
async function client() {
  await config();
  if (!clientPromise) clientPromise=import('/firebase/firebase-client.js').then(module=>module.getLiftallyFirebaseClient()).catch(error=>{clientPromise=null;throw error;});
  return clientPromise;
}
export async function signedInUser() {
  const current=await client();
  await new Promise((resolve,reject)=>{
    let unsubscribe;
    const timer=setTimeout(()=>{unsubscribe?.();reject(Error('Sign-in status could not be checked. Try again.'));},15000);
    unsubscribe=current.sdk.auth.onAuthStateChanged(current.auth,()=>{clearTimeout(timer);queueMicrotask(()=>unsubscribe?.());resolve();},error=>{clearTimeout(timer);queueMicrotask(()=>unsubscribe?.());reject(error);});
  });
  const user=current.auth.currentUser;
  return user && !user.isAnonymous ? user : null;
}
export async function readSharedPlan(shareID,{signal}={}) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(shareID)) throw Error('Paste a valid Liftally shared plan link.');
  const env=await config();
  const response=await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/wotSharedPlans/${shareID}?key=${encodeURIComponent(env.apiKey)}`,{signal,headers:{Accept:'application/json'}});
  if (!response.ok) throw Error(response.status === 404 ? 'This shared plan was not found. Check the link or ask the sender.' : 'Could not load this shared plan. Try again.');
  return decodeDocument(await response.json());
}
export async function createSharedPlan(payload,{signal}={}) {
  const user=await signedInUser();
  if (!user) throw Object.assign(Error('Sign in to create a share link. Importing does not require sign-in.'),{code:'sign-in-required'});
  const uid=user.uid,token=await user.getIdToken();
  if ((await client()).auth.currentUser?.uid !== uid) throw Error('Your account changed. Check sign-in and try again.');
  const response=await fetch(`https://us-central1-${PROJECT}.cloudfunctions.net/createWOTSharedPlan`,{method:'POST',signal,headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({data:payload})});
  const body=await response.json().catch(()=>({}));
  if (!response.ok || body.error) {
    if(body.error?.status === 'UNAUTHENTICATED')throw Object.assign(Error('Your sign-in expired. Sign in on Home and try again.'),{code:'sign-in-required'});
    throw Error('Could not create a share link. Your draft is still here. Try again.');
  }
  const shareID=(body.result || body.data)?.shareID;
  if (!/^[A-Za-z0-9_-]{32}$/.test(shareID)) throw Error('The sharing service did not return a valid link.');
  // Read back the immutable snapshot before claiming App/website compatibility.
  const saved=await readSharedPlan(shareID,{signal});
  const expected=validateSnapshot({schemaVersion:1,title:payload.title,days:payload.days});
  if (JSON.stringify(saved) !== JSON.stringify(expected)) throw Error('The sharing service did not preserve this plan exactly. This link will not be presented. Your draft is unchanged.');
  return `${SHARE_ORIGIN}/wot/weekly-plan/${shareID}`;
}
